using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Forms;

// Keeps its eyes on the app in front while a task runs. Windows tells when something in it changes, so nobody has to ask again and again,
// a window in which nothing has changed is not read twice, and a message that comes and goes between two looks is not missed.
// It follows only the app that the task is working in. What other apps show is none of its business.
internal static partial class Desktop
{
    private sealed class Notice
    {
        public IntPtr Window;
        public string Text;
        public long Came, Gone;
    }

    private static readonly ForegroundHook Followed = OnFollowed;
    private static readonly List<Notice> Messages = new List<Notice>();
    private static readonly BlockingQueue Shown = new BlockingQueue();
    private static Thread followThread;
    private static uint followedProcess;
    private static IntPtr followHook;
    // Goes up with every change in the app that is followed.
    private static int changes;
    private static volatile bool following;
    // The window that the task works in when that is not the one in front.
    private static long followedWindow;
    private static IntPtr Front() { long window = Interlocked.Read(ref followedWindow); return window != 0 ? new IntPtr(window) : GetForegroundWindow(); }
    private const int MostMessages = 20, LongestMessage = 300;

    private sealed class BlockingQueue
    {
        private readonly Queue<KeyValuePair<IntPtr, int[]>> items = new Queue<KeyValuePair<IntPtr, int[]>>();
        public void Add(IntPtr window, int what, int part, int kind) { lock (items) { if (items.Count < 50) items.Enqueue(new KeyValuePair<IntPtr, int[]>(window, new[] { what, part, kind })); Monitor.Pulse(items); } }
        public KeyValuePair<IntPtr, int[]> Take() { lock (items) { while (items.Count == 0) Monitor.Wait(items); return items.Dequeue(); } }
    }

    // Called when a task begins and when another window comes to the front.
    private static void FollowFront()
    {
        if (!sessionActive) { following = false; return; }
        if (followThread == null)
        {
            var ready = new ManualResetEvent(false);
            followThread = new Thread(delegate()
            {
                // The window for messages of this thread has to be there before anybody writes to it.
                Application.DoEvents();
                var pump = new System.Windows.Forms.Timer { Interval = 100 };
                pump.Tick += delegate { Refollow(); };
                pump.Start();
                ready.Set();
                Application.Run();
            }) { IsBackground = true };
            followThread.SetApartmentState(ApartmentState.STA);
            followThread.Start();
            new Thread(ReadShown) { IsBackground = true }.Start();
            ready.WaitOne(1000);
        }
    }

    // On its own thread, so that a busy app never holds up the mouse of the user.
    private static void Refollow()
    {
        uint process = 0;
        if (sessionActive) GetWindowThreadProcessId(Front(), out process);
        if (process == appProcess) process = 0;
        if (process == followedProcess && (process == 0) == (followHook == IntPtr.Zero)) return;
        if (followHook != IntPtr.Zero) UnhookWinEvent(followHook);
        followHook = IntPtr.Zero;
        following = false;
        Interlocked.Increment(ref changes);
        followedProcess = process;
        if (process == 0) return;
        // From an alert to a changed value, without a hook inside the app.
        followHook = SetWinEventHook(0x0002, 0x8019, IntPtr.Zero, Followed, process, 0, 0);
        following = followHook != IntPtr.Zero;
    }

    private static void OnFollowed(IntPtr hook, uint kind, IntPtr window, int what, int part, uint thread, uint time)
    {
        // The caret and the mouse pointer move all the time and say nothing.
        if (what == -8 || what == -9) return;
        Interlocked.Increment(ref changes);
        // A window of the app came up, something in it calls for attention, or a place for news has changed.
        if (kind == 0x8002 && what == 0 && part == 0 || kind == 0x0002 || kind == 0x8019) Shown.Add(window, what, part, (int)kind);
        if ((kind == 0x8001 || kind == 0x8003) && what == 0 && part == 0) lock (Messages) foreach (Notice message in Messages) if (message.Window == window && message.Gone == 0) message.Gone = Clock.ElapsedMilliseconds;
    }

    private static void ReadShown()
    {
        while (true)
        {
            KeyValuePair<IntPtr, int[]> next = Shown.Take();
            try
            {
                long came = Clock.ElapsedMilliseconds;
                bool whole = next.Value[2] == 0x8002;
                string text = null;
                if (whole)
                {
                    // Only windows of their own. What is in front is read anyway, and menus and tips are no messages.
                    if (GetAncestor(next.Key, 2) != next.Key || next.Key == Front()) continue;
                    var kind = new StringBuilder(64);
                    GetClassName(next.Key, kind, kind.Capacity);
                    string name = kind.ToString();
                    if (name == "#32768" || name.IndexOf("tooltip", StringComparison.OrdinalIgnoreCase) >= 0 || name.IndexOf("IME", StringComparison.Ordinal) >= 0 || name.IndexOf("DropShadow", StringComparison.OrdinalIgnoreCase) >= 0) continue;
                    // It is often shown before its words are there.
                    Thread.Sleep(30);
                    if (!IsHungAppWindow(next.Key)) text = CaptionsIn(next.Key);
                    if (String.IsNullOrWhiteSpace(text) && !IsSlow(next.Key) && !IsHungAppWindow(next.Key)) { Thread.Sleep(50); text = WordsOf(next.Key); }
                }
                else text = Accessible(next.Key, next.Value[0], next.Value[1]);
                text = text == null ? "" : System.Text.RegularExpressions.Regex.Replace(text, @"\s+", " ").Trim();
                if (text.Length < 3) continue;
                if (text.Length > LongestMessage) text = text.Substring(0, LongestMessage);
                lock (Messages)
                {
                    Notice last = Messages.Count > 0 ? Messages[Messages.Count - 1] : null;
                    if (last != null && last.Text == text && came - last.Came < 3000) continue;
                    Messages.Add(new Notice { Window = whole ? next.Key : IntPtr.Zero, Text = text, Came = came, Gone = whole && !IsWindowVisible(next.Key) ? Clock.ElapsedMilliseconds : 0 });
                    if (Messages.Count > MostMessages) Messages.RemoveAt(0);
                }
            }
            catch (Exception) { /* It was gone before it could be read. */ }
        }
    }

    // The labels of an app made of ordinary windows. This takes no time at all, and a message can be gone before the slower way has begun.
    private static string CaptionsIn(IntPtr window)
    {
        var words = new StringBuilder();
        EnumChildWindows(window, delegate(IntPtr part, IntPtr data)
        {
            var kind = new StringBuilder(64);
            GetClassName(part, kind, kind.Capacity);
            // Only labels. What is in a field can be a password.
            if (!IsWindowVisible(part) || kind.ToString().IndexOf("static", StringComparison.OrdinalIgnoreCase) < 0) return true;
            var text = new StringBuilder(LongestMessage);
            GetWindowText(part, text, text.Capacity);
            // That only knows the labels of this program and the title of others, so the app itself is asked too.
            if (text.Length == 0) { IntPtr got; SendMessageTimeout(part, 13, new IntPtr(text.Capacity), text, 2, 100, out got); }
            words.Append(text.ToString().Trim()).Append(' ');
            return words.Length < LongestMessage;
        }, IntPtr.Zero);
        return words.ToString();
    }

    private static string WordsOf(IntPtr window)
    {
        var words = new StringBuilder();
        var cache = new CacheRequest { TreeScope = TreeScope.Element, AutomationElementMode = AutomationElementMode.None };
        cache.Add(AutomationElement.NameProperty);
        cache.Add(AutomationElement.IsPasswordProperty);
        using (cache.Activate())
            foreach (AutomationElement part in AutomationElement.FromHandle(window).FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Text)))
            {
                if (part.Cached.IsPassword || String.IsNullOrWhiteSpace(part.Cached.Name)) continue;
                words.Append(part.Cached.Name.Trim()).Append(' ');
                if (words.Length > LongestMessage) break;
            }
        return words.ToString();
    }

    private static string Accessible(IntPtr window, int what, int part)
    {
        object found, child;
        if (AccessibleObjectFromEvent(window, unchecked((uint)what), unchecked((uint)part), out found, out child) != 0 || found == null) return null;
        dynamic item = found;
        string name = null;
        try { name = item.accName[child] as string; } catch (Exception) { }
        if (!String.IsNullOrWhiteSpace(name)) return name;
        var words = new StringBuilder();
        int count = 0;
        try { count = item.accChildCount; } catch (Exception) { }
        for (int i = 1; i <= Math.Min(count, 12) && words.Length < LongestMessage; i++)
            try { words.Append(item.accName[i] as string).Append(' '); } catch (Exception) { }
        return words.ToString();
    }

    // What the app has shown since then, in milliseconds of this helper, and how often something in it has changed.
    private static object Noticed(Dictionary<string, object> request)
    {
        long since = request.ContainsKey("since") ? Convert.ToInt64(request["since"]) : 0, now = Clock.ElapsedMilliseconds;
        var shown = new List<object>();
        lock (Messages) foreach (Notice message in Messages) if (message.Came >= since) shown.Add(new { text = message.Text, ago = now - message.Came, lasted = message.Gone > 0 ? message.Gone - message.Came : 0, gone = message.Gone > 0 });
        return new { now = now, following = following, changes = Thread.VolatileRead(ref changes), messages = shown };
    }

    // The last time a window was read. Another look at it is given from here when neither Windows nor its picture tells of any change since.
    private sealed class ReadBefore { public IntPtr Window; public string Display; public bool Text, Links; public int Changes; public long At; public object Result; }
    private static ReadBefore lastRead;
    private static readonly Pair Looked = new Pair();
    private const int ReadKept = 20000;

    // Begins a reading. Gives what was read before when it still holds, and else what has to be known to keep the new one.
    private static object ReadAgain(Dictionary<string, object> request, IntPtr window, out ReadBefore mark)
    {
        mark = null;
        if (!following || window != Front()) return null;
        bool text = request.ContainsKey("text") && (bool)request["text"], links = request.ContainsKey("links") && (bool)request["links"];
        lock (Looked)
        {
            int before = Thread.VolatileRead(ref changes);
            Rectangle area = AreaInFront(window);
            if (area.Width <= 0 || area.Height <= 0) return null;
            bool same = Looked.Take(area);
            Looked.Used = Clock.ElapsedMilliseconds;
            ReadBefore last = lastRead;
            // Used once. Who asks again at once waits for something that an app can add without telling anybody.
            lastRead = null;
            if (same && last != null && last.Window == window && last.Changes == before && last.Links == links && (last.Text || !text) && last.Display == (string)request["display"] && Clock.ElapsedMilliseconds - last.At < ReadKept) return last.Result;
            mark = new ReadBefore { Window = window, Display = (string)request["display"], Text = text, Links = links, Changes = before };
            return null;
        }
    }

    private static void KeepRead(ReadBefore mark, object result)
    {
        if (mark == null) return;
        mark.Result = result;
        mark.At = Clock.ElapsedMilliseconds;
        // It changed while it was read, so the next one has to look for itself.
        lock (Looked) if (mark.Changes == Thread.VolatileRead(ref changes)) lastRead = mark;
    }

    // Where the thing is now that was at a place of an older picture: { same }, { x, y, across, down } with its speed in thousandths a second, or { lost }.
    private const int Coarse = 4, Reach = 360, PatchWide = 168, PatchHigh = 56;
    private static object Track(Dictionary<string, object> request)
    {
        Rectangle bounds = Display((string)request["display"]).Bounds;
        Point point = PointAt(bounds, request, "x", "y");
        if (!request.ContainsKey("picture") || request["picture"] == null || !Moved(request, bounds, Around(bounds, point))) return new { same = true };
        Rectangle patch = Rectangle.Intersect(bounds, new Rectangle(point.X - PatchWide / 2, point.Y - PatchHigh / 2, PatchWide, PatchHigh));
        if (patch.Width < 40 || patch.Height < 24) return new { lost = true };
        int[,] wanted;
        using (var picture = new Bitmap(patch.Width, patch.Height, PixelFormat.Format32bppRgb)) { FromPicture(request, bounds, patch, picture); wanted = Grays(picture, 1); }
        if (Flat(wanted)) return new { lost = true };
        long first = Clock.ElapsedMilliseconds;
        Point? found = FindPatch(wanted, bounds, patch);
        if (found == null) return new { lost = true };
        // A second look tells whether it is still on its way.
        Thread.Sleep(40);
        long second = Clock.ElapsedMilliseconds;
        Point? later = FindPatch(wanted, bounds, patch);
        double across = 0, down = 0;
        if (later != null && second > first)
        {
            across = (later.Value.X - found.Value.X) * 1000.0 / (second - first);
            down = (later.Value.Y - found.Value.Y) * 1000.0 / (second - first);
            // One point is the size of the error.
            if (Math.Abs(later.Value.X - found.Value.X) < 2) across = 0;
            if (Math.Abs(later.Value.Y - found.Value.Y) < 2) down = 0;
            found = later;
        }
        double wide = Math.Max(1, bounds.Width - 1), high = Math.Max(1, bounds.Height - 1);
        return new { x = (point.X + found.Value.X - bounds.X) * 1000 / wide, y = (point.Y + found.Value.Y - bounds.Y) * 1000 / high, across = across * 1000 / wide, down = down * 1000 / high, at = second };
    }

    // Where something on its way will be when the mouse has got there. The button goes down a moment after that.
    private static Point Ahead(Dictionary<string, object> drift, Rectangle bounds, Point target, int glide)
    {
        double time = Math.Min(1000, Clock.ElapsedMilliseconds - Convert.ToInt64(drift["at"]) + glide + 25) / 1000.0;
        int x = target.X + (int)Math.Round(Convert.ToDouble(drift["across"]) * time * (bounds.Width - 1) / 1000), y = target.Y + (int)Math.Round(Convert.ToDouble(drift["down"]) * time * (bounds.Height - 1) / 1000);
        return new Point(Math.Max(bounds.Left, Math.Min(bounds.Right - 1, x)), Math.Max(bounds.Top, Math.Min(bounds.Bottom - 1, y)));
    }

    // How far the patch has gone, or null when it is nowhere, or in several places.
    private static Point? FindPatch(int[,] wanted, Rectangle bounds, Rectangle patch)
    {
        Rectangle around = Rectangle.Intersect(bounds, Rectangle.Inflate(patch, Reach, Reach));
        int[,] now;
        using (var picture = new Bitmap(around.Width, around.Height, PixelFormat.Format32bppRgb))
        {
            using (Graphics reader = Graphics.FromImage(picture)) Grab(reader, picture, around.Location, around.Size);
            now = Grays(picture, 1);
        }
        int[,] small = Smaller(wanted), field = Smaller(now);
        int rows = field.GetLength(0) - small.GetLength(0) + 1, columns = field.GetLength(1) - small.GetLength(1) + 1;
        if (rows < 1 || columns < 1) return null;
        var scores = new double[rows * columns];
        System.Threading.Tasks.Parallel.For(0, rows, delegate(int y) { for (int x = 0; x < columns; x++) scores[y * columns + x] = Differs(small, field, x, y, 255); });
        int best = 0;
        for (int i = 1; i < scores.Length; i++) if (scores[i] < scores[best]) best = i;
        // Somewhere else there is another one that looks just like it. Then nobody can say which one was meant.
        double next = 255;
        for (int i = 0; i < scores.Length; i++) if (scores[i] < next && (Math.Abs(i % columns - best % columns) > 3 || Math.Abs(i / columns - best / columns) > 3)) next = scores[i];
        if (scores[best] > 22 || next < scores[best] * 1.35 + 4) return null;
        int left = best % columns * Coarse, top = best / columns * Coarse, atX = left, atY = top;
        double least = 255;
        for (int y = Math.Max(0, top - Coarse); y <= Math.Min(now.GetLength(0) - wanted.GetLength(0), top + Coarse); y++)
            for (int x = Math.Max(0, left - Coarse); x <= Math.Min(now.GetLength(1) - wanted.GetLength(1), left + Coarse); x++)
            {
                double differs = Differs(wanted, now, x, y, least);
                if (differs < least) { least = differs; atX = x; atY = y; }
            }
        return least > 20 ? (Point?)null : new Point(around.X + atX - patch.X, around.Y + atY - patch.Y);
    }

    private static double Differs(int[,] part, int[,] whole, int left, int top, double least)
    {
        int high = part.GetLength(0), wide = part.GetLength(1);
        long sum = 0, most = least >= 255 ? Int64.MaxValue : (long)(least * high * wide);
        for (int y = 0; y < high && sum <= most; y++) for (int x = 0; x < wide; x++) sum += Math.Abs(part[y, x] - whole[top + y, left + x]);
        return (double)sum / (high * wide);
    }

    private static bool Flat(int[,] gray)
    {
        double sum = 0, squares = 0;
        foreach (int value in gray) { sum += value; squares += value * value; }
        double mean = sum / gray.Length;
        return squares / gray.Length - mean * mean < 60;
    }

    private static int[,] Smaller(int[,] gray)
    {
        int high = gray.GetLength(0) / Coarse, wide = gray.GetLength(1) / Coarse;
        var small = new int[high, wide];
        for (int y = 0; y < high; y++) for (int x = 0; x < wide; x++)
        {
            int sum = 0;
            for (int b = 0; b < Coarse; b++) for (int a = 0; a < Coarse; a++) sum += gray[y * Coarse + b, x * Coarse + a];
            small[y, x] = sum / (Coarse * Coarse);
        }
        return small;
    }

    private static int[,] Grays(Bitmap picture, int step)
    {
        int wide = picture.Width, high = picture.Height;
        var gray = new int[high, wide];
        var line = new int[wide];
        BitmapData data = picture.LockBits(new Rectangle(Point.Empty, picture.Size), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
        try
        {
            for (int y = 0; y < high; y += step)
            {
                Marshal.Copy(new IntPtr(data.Scan0.ToInt64() + (long)y * data.Stride), line, 0, wide);
                for (int x = 0; x < wide; x += step) gray[y, x] = ((line[x] & 255) * 29 + (line[x] >> 8 & 255) * 150 + (line[x] >> 16 & 255) * 77) >> 8;
            }
        }
        finally { picture.UnlockBits(data); }
        return gray;
    }

    private delegate bool EachPart(IntPtr window, IntPtr data);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr window, EachPart each, IntPtr data);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr first, StringBuilder second, uint flags, uint limit, out IntPtr result);
    [DllImport("oleacc.dll")] private static extern int AccessibleObjectFromEvent(IntPtr window, uint what, uint part, [MarshalAs(UnmanagedType.IDispatch)] out object found, [MarshalAs(UnmanagedType.Struct)] out object child);
}
