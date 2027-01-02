using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Threading;

// Reads the screen from the graphics card (desktop duplication), which is much faster than asking Windows to draw it again.
// Where that is not possible, for example on a turned display or over remote desktop, the ordinary way is used.
internal static partial class Desktop
{
    private static readonly object ScreenLock = new object();
    private static readonly Dictionary<string, Feed> Feeds = new Dictionary<string, Feed>();
    private static readonly bool Direct = Environment.GetEnvironmentVariable("WORMDIVE_PLAIN_CAPTURE") == null;
    private static Timer feedTimer;
    private static long feedRevision;

    // Fills the picture with what is on the screen from this point on.
    private static void Grab(Graphics reader, Bitmap image, Point from, Size size)
    {
        if (Direct && size.Width * size.Height > 1 && FromFeed(image, new Rectangle(from, size))) return;
        reader.CopyFromScreen(from, Point.Empty, size, CopyPixelOperation.SourceCopy);
    }

    private static bool FromFeed(Bitmap image, Rectangle area)
    {
        long revision;
        return FromFeed(image, area, 0, out revision);
    }

    private static bool FromFeed(Bitmap image, Rectangle area, long known, out long revision)
    {
        revision = 0;
        if (image.PixelFormat != PixelFormat.Format32bppRgb) return false;
        System.Windows.Forms.Screen screen = System.Windows.Forms.Screen.FromRectangle(area);
        if (!screen.Bounds.Contains(area)) return false;
        lock (ScreenLock)
        {
            Feed feed = FeedOf(screen);
            return feed != null && feed.Read(image, area, known, out revision);
        }
    }

    // The caller owns this bitmap and its revision, for a single unchanging area. A fallback read is always new.
    private static bool GrabChanged(Graphics reader, Bitmap image, Rectangle area, ref long known)
    {
        long revision;
        if (Direct && area.Width * area.Height > 1 && FromFeed(image, area, known, out revision))
        {
            bool changed = revision == 0 || revision != known;
            known = revision;
            return changed;
        }
        known = 0;
        reader.CopyFromScreen(area.Location, Point.Empty, area.Size, CopyPixelOperation.SourceCopy);
        return true;
    }

    // Whether there is a newer picture than the one from that time. Without the feed nobody can tell, so 60 times a second counts as new.
    private static bool Fresh(Rectangle area, double last, out double shown)
    {
        shown = Clock.Elapsed.TotalMilliseconds;
        if (!Direct) return shown - last > 15;
        System.Windows.Forms.Screen screen = System.Windows.Forms.Screen.FromRectangle(area);
        lock (ScreenLock)
        {
            Feed feed = screen.Bounds.Contains(area) ? FeedOf(screen) : null;
            bool changed;
            if (feed == null || !feed.Update(0, out changed)) return shown - last > 15;
            shown = feed.Shown;
            return shown > last;
        }
    }

    // Called while the lock is held.
    private static Feed FeedOf(System.Windows.Forms.Screen screen)
    {
        Feed feed;
        if (!Feeds.TryGetValue(screen.DeviceName, out feed)) Feeds[screen.DeviceName] = feed = new Feed(screen.DeviceName);
        feed.Used = Clock.ElapsedMilliseconds;
        // Nothing is kept open while WormDive does not look.
        if (feedTimer == null) feedTimer = new Timer(delegate
        {
            if (sessionActive) return;
            lock (ScreenLock)
                foreach (Feed old in Feeds.Values) if (Clock.ElapsedMilliseconds - old.Used > 5000) old.Close();
            lock (Shot) if (Shot.Now != null && Clock.ElapsedMilliseconds - Shot.Used > 5000) Shot.Free();
            lock (Looked) if (Looked.Now != null && Clock.ElapsedMilliseconds - Looked.Used > 15000) Looked.Free();
            lock (Answer) if (Answer.Now != null && Clock.ElapsedMilliseconds - Answer.Used > 15000) Answer.Free();
        }, null, 2000, 2000);
        return feed.Open(screen.Bounds) ? feed : null;
    }

    // Opening the feed takes a moment, so that is done while the AI is still thinking.
    private static void Warm()
    {
        ThreadPool.QueueUserWorkItem(delegate
        {
            try { lock (ScreenLock) if (Direct) FeedOf(System.Windows.Forms.Screen.FromHandle(GetForegroundWindow())); }
            catch (Exception) { /* The ordinary way is still there. */ }
        });
    }

    // Two pictures of the same place, to tell whether anything moved between them.
    private sealed class Pair
    {
        public Bitmap Now;
        private Bitmap before;
        private Rectangle place;
        private bool filled;
        public string Data, Stamp;
        public int Width, Height;
        public long Used;

        // Whether the picture is the same as the last time.
        public bool Take(Rectangle area)
        {
            if (Now == null || Now.Size != area.Size) { Free(); Now = new Bitmap(area.Width, area.Height, PixelFormat.Format32bppRgb); before = new Bitmap(area.Width, area.Height, PixelFormat.Format32bppRgb); }
            Bitmap old = Now; Now = before; before = old;
            bool compare = filled && place == area;
            filled = false;
            using (Graphics reader = Graphics.FromImage(Now)) Grab(reader, Now, area.Location, area.Size);
            filled = true;
            place = area;
            return compare && Same(Now, before);
        }

        // Begins with what another one saw last.
        public void Follow(Pair other)
        {
            if (other.Now == null || !other.filled) return;
            Free();
            Now = other.Now.Clone(new Rectangle(Point.Empty, other.Now.Size), PixelFormat.Format32bppRgb);
            before = new Bitmap(Now.Width, Now.Height, PixelFormat.Format32bppRgb);
            place = other.place; filled = true;
        }

        // Nothing stands in the middle of the window, like in a page that has not been drawn yet. What is around it, such as a toolbar, does not count.
        public bool Empty()
        {
            const int Across = 16, Down = 12;
            int left = Now.Width / 10, top = Now.Height / 5, wide = Now.Width * 8 / 10 / Across, high = Now.Height * 7 / 10 / Down, filled = 0;
            if (wide < 4 || high < 4) return false;
            var row = new int[wide];
            BitmapData data = Now.LockBits(new Rectangle(Point.Empty, Now.Size), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
            try
            {
                for (int cell = 0; cell < Across * Down; cell++)
                {
                    int x = left + cell % Across * wide, y = top + cell / Across * high, first = 0;
                    bool plain = true;
                    for (int line = 0; line < high && plain; line += 2)
                    {
                        Marshal.Copy(new IntPtr(data.Scan0.ToInt64() + (long)(y + line) * data.Stride + x * 4), row, 0, wide);
                        if (line == 0) first = row[0] & 0xFFFFFF;
                        for (int i = 0; i < wide && plain; i++) plain = (row[i] & 0xFFFFFF) == first;
                    }
                    if (!plain) filled++;
                }
            }
            finally { Now.UnlockBits(data); }
            return filled < 3;
        }

        public void Free()
        {
            if (Now != null) { Now.Dispose(); before.Dispose(); }
            Now = before = null; filled = false; Data = null; Width = 0;
        }
    }

    // Tells a picture that moves all the time, and is ready as it is, from one in which something new happens.
    private sealed class Lively
    {
        private const int Across = 32, Down = 18, Few = 6;
        private readonly double[] usual = new double[Across * Down];
        private int[] last;
        // flicker: how many places do something new in one look where that goes on all the time, as sparks in the menu of a game do
        private double since = -1, flicker;

        public void Begin(double now) { since = now; last = null; flicker = 0; Array.Clear(usual, 0, usual.Length); }

        public void See(Bitmap picture, double now)
        {
            if (since < 0) since = now;
            var cells = new int[Across * Down];
            BitmapData data = picture.LockBits(new Rectangle(Point.Empty, picture.Size), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
            try
            {
                for (int i = 0; i < cells.Length; i++)
                {
                    int sum = 0;
                    for (int k = 0; k < 36; k++)
                    {
                        int x = (int)((i % Across + (k % 6 + 0.5) / 6) * picture.Width / Across), y = (int)((i / Across + (k / 6 + 0.5) / 6) * picture.Height / Down);
                        int color = Marshal.ReadInt32(data.Scan0, y * data.Stride + x * 4);
                        sum += (color & 255) + (color >> 8 & 255) + (color >> 16 & 255);
                    }
                    cells[i] = sum;
                }
            }
            finally { picture.UnlockBits(data); }
            if (last != null)
            {
                int fresh = 0;
                for (int i = 0; i < cells.Length; i++)
                {
                    bool moved = Math.Abs(cells[i] - last[i]) > 36;
                    if (moved && usual[i] < 0.25) fresh++;
                    usual[i] += 0.1 * ((moved ? 1 : 0) - usual[i]);
                }
                if (fresh > Few + 2.5 * flicker) since = now;
                flicker += 0.04 * (Math.Min(fresh, 2 * flicker + 2 * Few) - flicker);
            }
            last = cells;
        }

        // A small part that moves can be the sign that something still loads, so that gets more time than a whole scene.
        public bool Settled(double now, int quiet)
        {
            int moving = 0;
            foreach (double one in usual) if (one > 0.25) moving++;
            return now - since > (moving > usual.Length / 4 || flicker > 2 * Few ? quiet : Math.Max(4000, quiet));
        }
    }

    private static readonly Pair Shot = new Pair(), Answer = new Pair();
    private static long remembered = -10000;
    // When the window had last answered and stood still, and since when. Nothing was put in after that.
    private static long rested = -10000, still, watched = -10000;

    private static Rectangle AreaInFront(IntPtr window)
    {
        Rect outer;
        if (window == IntPtr.Zero || !GetWindowRect(window, out outer)) return Rectangle.Empty;
        return Rectangle.Intersect(System.Windows.Forms.Screen.FromHandle(window).Bounds, Rectangle.FromLTRB(outer.left, outer.top, outer.right, outer.bottom));
    }

    // How the window looked before an input. Many apps answer before anyone can ask whether they did.
    private static void Remember()
    {
        try
        {
            lock (Answer)
            {
                Rectangle area = AreaInFront(GetForegroundWindow());
                if (area.Width <= 0 || area.Height <= 0) return;
                rested = -10000;
                Answer.Take(area);
                Answer.Used = remembered = Clock.ElapsedMilliseconds;
            }
        }
        catch (Exception) { /* Then the wait takes its full time. */ }
    }

    private static bool Same(Bitmap one, Bitmap two)
    {
        var area = new Rectangle(Point.Empty, one.Size);
        BitmapData a = one.LockBits(area, ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb), b = two.LockBits(area, ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
        try { return memcmp(a.Scan0, b.Scan0, new UIntPtr((ulong)a.Stride * (ulong)a.Height)) == 0; }
        finally { one.UnlockBits(a); two.UnlockBits(b); }
    }

    // Each point is the average of what it covers, so small text stays readable.
    private static void Scale(Bitmap from, Bitmap to)
    {
        int width = to.Width, height = to.Height, wide = from.Width;
        BitmapData source = from.LockBits(new Rectangle(Point.Empty, from.Size), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
        BitmapData target = to.LockBits(new Rectangle(Point.Empty, to.Size), ImageLockMode.WriteOnly, PixelFormat.Format24bppRgb);
        try
        {
            int[] first, share; int most;
            Shares(wide, width, out first, out share, out most);
            int[] top, part; int rows;
            Shares(from.Height, height, out top, out part, out rows);
            System.Threading.Tasks.Parallel.For(0, height, delegate(int y)
            {
                var line = new int[wide];
                var sums = new int[wide * 3];
                for (int r = 0; r < rows; r++)
                {
                    int weight = part[y * rows + r];
                    if (weight == 0) continue;
                    Marshal.Copy(new IntPtr(source.Scan0.ToInt64() + (long)(top[y] + r) * source.Stride), line, 0, wide);
                    for (int x = 0, i = 0; x < wide; x++, i += 3)
                    {
                        int color = line[x];
                        sums[i] += (color & 255) * weight; sums[i + 1] += (color >> 8 & 255) * weight; sums[i + 2] += (color >> 16 & 255) * weight;
                    }
                }
                var row = new byte[width * 3];
                for (int x = 0; x < width; x++)
                {
                    int blue = 0, green = 0, red = 0;
                    for (int c = 0; c < most; c++)
                    {
                        int weight = share[x * most + c];
                        if (weight == 0) continue;
                        int i = (first[x] + c) * 3;
                        blue += (sums[i] >> 8) * weight; green += (sums[i + 1] >> 8) * weight; red += (sums[i + 2] >> 8) * weight;
                    }
                    row[x * 3] = (byte)(blue + 32768 >> 16); row[x * 3 + 1] = (byte)(green + 32768 >> 16); row[x * 3 + 2] = (byte)(red + 32768 >> 16);
                }
                Marshal.Copy(row, 0, new IntPtr(target.Scan0.ToInt64() + (long)y * target.Stride), row.Length);
            });
        }
        finally { from.UnlockBits(source); to.UnlockBits(target); }
    }

    // How much of each old point belongs to each new one. The shares of one new point add up to 4096.
    private static void Shares(int from, int to, out int[] first, out int[] share, out int most)
    {
        double step = (double)from / to;
        most = (int)Math.Ceiling(step) + 1;
        first = new int[to]; share = new int[to * most];
        for (int i = 0; i < to; i++)
        {
            double begin = i * step, end = Math.Min(from, begin + step);
            first[i] = Math.Min((int)begin, from - 1);
            int left = 4096, largest = i * most;
            for (int k = 0; k < most && first[i] + k < from; k++)
            {
                double covered = Math.Min(end, first[i] + k + 1) - Math.Max(begin, first[i] + k);
                int amount = covered <= 0 ? 0 : Math.Min(left, (int)Math.Round(covered / step * 4096));
                share[i * most + k] = amount;
                left -= amount;
                if (amount > share[largest]) largest = i * most + k;
            }
            share[largest] += left;
        }
    }

    // Waits for something that takes its time, such as a page that loads: until the window in front looks different from the last
    // time somebody waited for it, stands still, and is not empty. The limit is what the AI thought it would take at most.
    // A game or a video never stands still. What moves all the time does not count after a moment, so only something new is waited for.
    private static object Ready(Dictionary<string, object> request)
    {
        int limit = Int(request, "limit"), quiet = Int(request, "quiet");
        long began = Clock.ElapsedMilliseconds, moved = began;
        bool changed = false, ready = false;
        var pair = new Pair();
        var lively = new Lively();
        IntPtr front = GetForegroundWindow();
        try
        {
            lock (Answer) pair.Follow(Answer);
            bool first = pair.Now == null;
            for (; Clock.ElapsedMilliseconds - began < limit; Thread.Sleep(50))
            {
                IntPtr window = GetForegroundWindow(), nothing;
                if (window != front) { front = window; changed = true; moved = Clock.ElapsedMilliseconds; lively.Begin(moved); }
                Rectangle area = AreaInFront(window);
                if (area.Width <= 0 || area.Height <= 0) continue;
                if (!pair.Take(area) && !first) { changed = true; moved = Clock.ElapsedMilliseconds; }
                first = false;
                lively.See(pair.Now, Clock.ElapsedMilliseconds);
                if (!changed || Clock.ElapsedMilliseconds - moved < quiet && !lively.Settled(Clock.ElapsedMilliseconds, quiet)) continue;
                if (pair.Empty() || SendMessageTimeout(window, 0, IntPtr.Zero, IntPtr.Zero, 2, 200, out nothing) == IntPtr.Zero) continue;
                ready = true;
                break;
            }
        }
        finally { pair.Free(); }
        return new { ready = ready, changed = changed, waited = Clock.ElapsedMilliseconds - began };
    }

    // Waits until the window in front has answered to an input and has stopped moving, but never longer than the limit.
    // again: somebody has waited for the same input before. Unless something moves since, only the rest of the quiet time is left.
    // change: waits for anything new since the last such call instead, so that nobody has to read a window again that looks the same.
    private static object Calm(Dictionary<string, object> request)
    {
        int limit = Int(request, "limit"), quiet = Int(request, "quiet");
        long began = Clock.ElapsedMilliseconds, moved = began;
        bool change = request.ContainsKey("change"), again = request.ContainsKey("again"), answered = false;
        IntPtr front = IntPtr.Zero;
        timeBeginPeriod(1);
        lock (Answer) try
        {
            Pair pair = Answer;
            // Only right after an input is the picture from before it a fair comparison.
            bool first = pair.Now == null || began - remembered > 1500;
            if (first && again && pair.Now != null && began - rested < 1500) { first = false; answered = true; moved = still; }
            if (change) first = pair.Now == null || began - watched > 3000;
            remembered = rested = -10000;
            while (true)
            {
                pair.Used = Clock.ElapsedMilliseconds;
                long now = Clock.ElapsedMilliseconds;
                int left = (int)(began + limit - now);
                if (left <= 0) break;
                IntPtr window = GetForegroundWindow(), nothing;
                // Another window in front is the answer itself, and it still has to be drawn.
                if (window != front) { if (front != IntPtr.Zero) { answered = true; moved = now; } front = window; }
                Rectangle area = AreaInFront(window);
                if (area.Width > 0 && area.Height > 0)
                {
                    if (!pair.Take(area) && !first) { answered = true; moved = Clock.ElapsedMilliseconds; }
                    first = false;
                }
                // An app that is still busy with the click has not answered yet, even when nothing moves.
                now = Clock.ElapsedMilliseconds;
                if (answered && now - moved >= quiet)
                {
                    left = (int)(began + limit - now);
                    if (left <= 0 || SendMessageTimeout(window, 0, IntPtr.Zero, IntPtr.Zero, 2, (uint)left, out nothing) == IntPtr.Zero) break;
                    if (Clock.ElapsedMilliseconds - now < 15 && GetForegroundWindow() == window)
                    {
                        if (change) watched = Clock.ElapsedMilliseconds;
                        else { rested = Clock.ElapsedMilliseconds; still = moved; }
                        return new { calm = true, changed = true, waited = Clock.ElapsedMilliseconds - began };
                    }
                    moved = Clock.ElapsedMilliseconds;
                }
                Thread.Sleep(12);
            }
            if (change) watched = Clock.ElapsedMilliseconds;
            return new { calm = false, changed = answered, waited = Clock.ElapsedMilliseconds - began };
        }
        finally { timeEndPeriod(1); }
    }

    private sealed class Feed
    {
        private readonly string name;
        private Rectangle bounds;
        private IntPtr device, context, copy, latest, staging;
        private Size stagingSize;
        private bool filled;
        private long retry, wait = 1000;
        public long Used;
        // When the newest picture came on the screen, on the clock of this program
        public double Shown;
        private long revision;

        public Feed(string name) { this.name = name; }

        public bool Open(Rectangle now)
        {
            if (copy != IntPtr.Zero && now == bounds) return true;
            Close();
            if (Clock.ElapsedMilliseconds < retry) return false;
            bounds = now;
            try { if (Start()) { wait = 1000; return true; } }
            catch (Exception error) { if (!(error is DllNotFoundException || error is EntryPointNotFoundException || error is COMException || error is ArgumentException)) throw; }
            Close();
            // Some screens never allow it, so do not ask for every picture.
            retry = Clock.ElapsedMilliseconds + wait;
            wait = Math.Min(60000, wait * 2);
            return false;
        }

        private bool Start()
        {
            Guid factoryId = new Guid("770aae78-f26f-4dba-a829-253c83d1b387"), outputId = new Guid("00cddea8-939b-4b83-a340-a685226666cc");
            IntPtr factory, adapter, output, output1;
            if (CreateDXGIFactory1(ref factoryId, out factory) < 0) return false;
            try
            {
                for (uint a = 0; Call<EnumCall>(factory, 12)(factory, a, out adapter) >= 0; a++)
                {
                    try
                    {
                        for (uint o = 0; Call<EnumCall>(adapter, 7)(adapter, o, out output) >= 0; o++)
                        {
                            try
                            {
                                var about = new OutputAbout();
                                if (Call<OutputCall>(output, 7)(output, out about) < 0 || about.Name != name) continue;
                                // 0 and 1 mean that the display is not turned.
                                if (about.Rotation > 1) return false;
                                uint level;
                                if (D3D11CreateDevice(adapter, 0, IntPtr.Zero, 0, IntPtr.Zero, 0, 7, out device, out level, out context) < 0) return false;
                                if (Marshal.QueryInterface(output, ref outputId, out output1) < 0) return false;
                                try { if (Call<DuplicateCall>(output1, 22)(output1, device, out copy) < 0) return false; }
                                finally { Marshal.Release(output1); }
                                latest = Texture(bounds.Size, false);
                                return latest != IntPtr.Zero;
                            }
                            finally { Marshal.Release(output); }
                        }
                    }
                    finally { Marshal.Release(adapter); }
                }
            }
            finally { Marshal.Release(factory); }
            return false;
        }

        private IntPtr Texture(Size size, bool readable)
        {
            var about = new TextureAbout { Width = (uint)size.Width, Height = (uint)size.Height, Mips = 1, Layers = 1, Format = 87, Samples = 1, Usage = readable ? 3u : 0u, Access = readable ? 0x20000u : 0u };
            IntPtr texture;
            return Call<TextureCall>(device, 5)(device, ref about, IntPtr.Zero, out texture) < 0 ? IntPtr.Zero : texture;
        }

        // Takes over what is new since the last look. False when the feed ended, as after a change of the resolution.
        // Changed: whether the picture itself is new. A moved mouse pointer alone is not.
        public bool Update(uint patience, out bool changed)
        {
            changed = false;
            FrameAbout about;
            IntPtr resource;
            int result = Call<AcquireCall>(copy, 8)(copy, patience, out about, out resource);
            if (result == unchecked((int)0x887A0027)) return true;
            if (result < 0) { Close(); return false; }
            try
            {
                if (about.Presented == 0 && filled) return true;
                Guid textureId = new Guid("6f15aaf2-d208-4e89-9ab4-489535d34f9c");
                IntPtr texture;
                if (Marshal.QueryInterface(resource, ref textureId, out texture) < 0) return false;
                try
                {
                    var size = new TextureAbout();
                    Call<DescribeCall>(texture, 10)(texture, out size);
                    if (size.Width != bounds.Width || size.Height != bounds.Height || size.Format != 87) { Close(); return false; }
                    Call<CopyCall>(context, 47)(context, latest, texture);
                }
                finally { Marshal.Release(texture); }
                // The very first picture can still be empty.
                if (about.Presented != 0)
                {
                    filled = changed = true;
                    revision = ++feedRevision;
                    Shown = Clock.Elapsed.TotalMilliseconds - Math.Max(0, Math.Min(500, (Stopwatch.GetTimestamp() - about.Presented) * 1000.0 / Stopwatch.Frequency));
                }
                return true;
            }
            finally
            {
                Marshal.Release(resource);
                if (copy != IntPtr.Zero) Call<ReleaseCall>(copy, 14)(copy);
            }
        }

        public bool Read(Bitmap image, Rectangle area, long known, out long current)
        {
            current = 0;
            bool changed;
            for (int i = 0; i < 3; i++)
            {
                if (!Update(filled ? 0u : 40u, out changed)) return false;
                if (filled) break;
            }
            if (!filled) return false;
            if (known != 0 && known == revision) { current = revision; return true; }
            if (staging == IntPtr.Zero || stagingSize != area.Size)
            {
                Free(ref staging);
                staging = Texture(area.Size, true);
                stagingSize = area.Size;
                if (staging == IntPtr.Zero) return false;
            }
            var box = new Box { Left = (uint)(area.X - bounds.X), Top = (uint)(area.Y - bounds.Y), Front = 0, Right = (uint)(area.Right - bounds.X), Bottom = (uint)(area.Bottom - bounds.Y), Back = 1 };
            Call<RegionCall>(context, 46)(context, staging, 0, 0, 0, 0, latest, 0, ref box);
            Mapped mapped;
            if (Call<MapCall>(context, 14)(context, staging, 0, 1, 0, out mapped) < 0) { Close(); return false; }
            try
            {
                BitmapData data = image.LockBits(new Rectangle(Point.Empty, area.Size), ImageLockMode.WriteOnly, PixelFormat.Format32bppRgb);
                try
                {
                    for (int y = 0; y < area.Height; y++)
                        CopyMemory(new IntPtr(data.Scan0.ToInt64() + (long)y * data.Stride), new IntPtr(mapped.Data.ToInt64() + (long)y * mapped.Row), new UIntPtr((uint)area.Width * 4));
                }
                finally { image.UnlockBits(data); }
            }
            finally { Call<UnmapCall>(context, 15)(context, staging, 0); }
            current = revision;
            return true;
        }

        public void Close()
        {
            filled = false;
            revision = 0;
            Shown = 0;
            Free(ref staging); Free(ref latest); Free(ref copy); Free(ref context); Free(ref device);
        }

        private static void Free(ref IntPtr item)
        {
            if (item != IntPtr.Zero) Marshal.Release(item);
            item = IntPtr.Zero;
        }
    }

    // The functions of a graphics object are a list of addresses, in the order of Microsoft's header files.
    private static readonly Dictionary<IntPtr, Delegate> Calls = new Dictionary<IntPtr, Delegate>();
    private static T Call<T>(IntPtr item, int index) where T : class
    {
        IntPtr address = Marshal.ReadIntPtr(Marshal.ReadIntPtr(item), index * IntPtr.Size);
        Delegate call;
        if (!Calls.TryGetValue(address, out call) || !(call is T)) Calls[address] = call = Marshal.GetDelegateForFunctionPointer(address, typeof(T));
        return (T)(object)call;
    }

    private delegate int EnumCall(IntPtr self, uint index, out IntPtr item);
    private delegate int OutputCall(IntPtr self, out OutputAbout about);
    private delegate int DuplicateCall(IntPtr self, IntPtr device, out IntPtr copy);
    private delegate int AcquireCall(IntPtr self, uint timeout, out FrameAbout about, out IntPtr resource);
    private delegate int ReleaseCall(IntPtr self);
    private delegate int TextureCall(IntPtr self, ref TextureAbout about, IntPtr data, out IntPtr texture);
    private delegate void DescribeCall(IntPtr self, out TextureAbout about);
    private delegate void CopyCall(IntPtr self, IntPtr to, IntPtr from);
    private delegate void RegionCall(IntPtr self, IntPtr to, uint part, uint x, uint y, uint z, IntPtr from, uint source, ref Box box);
    private delegate int MapCall(IntPtr self, IntPtr item, uint part, uint kind, uint flags, out Mapped mapped);
    private delegate void UnmapCall(IntPtr self, IntPtr item, uint part);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] private struct OutputAbout
    {
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Name;
        public Rect Bounds; public int Attached; public uint Rotation; public IntPtr Monitor;
    }
    [StructLayout(LayoutKind.Sequential)] private struct FrameAbout
    {
        public long Presented, MouseMoved; public uint Count; public int Merged, Protected, PointerX, PointerY, PointerVisible; public uint Details, Shape;
    }
    [StructLayout(LayoutKind.Sequential)] private struct TextureAbout { public uint Width, Height, Mips, Layers, Format, Samples, Quality, Usage, Bind, Access, Misc; }
    [StructLayout(LayoutKind.Sequential)] private struct Box { public uint Left, Top, Front, Right, Bottom, Back; }
    [StructLayout(LayoutKind.Sequential)] private struct Mapped { public IntPtr Data; public uint Row, Depth; }

    [DllImport("dxgi.dll")] private static extern int CreateDXGIFactory1(ref Guid id, out IntPtr factory);
    [DllImport("d3d11.dll")] private static extern int D3D11CreateDevice(IntPtr adapter, int driver, IntPtr software, uint flags, IntPtr levels, uint count, uint version, out IntPtr device, out uint level, out IntPtr context);
    [DllImport("msvcrt.dll", CallingConvention = CallingConvention.Cdecl)] private static extern int memcmp(IntPtr one, IntPtr two, UIntPtr size);
    [DllImport("kernel32.dll", EntryPoint = "RtlMoveMemory")] private static extern void CopyMemory(IntPtr to, IntPtr from, UIntPtr size);
}
