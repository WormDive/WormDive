using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Windows.Foundation;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Security.Cryptography;
using Windows.UI.Notifications;
using Windows.UI.Notifications.Management;
using Point = System.Drawing.Point;
using Size = System.Drawing.Size;

// Looks at one window, also behind others, and reads the words in its picture. Games and videos have no other text to give.
internal static partial class Desktop
{
    // What is known about a window from the last look at it.
    private sealed class Viewed
    {
        public uint Process;
        public bool Clear = true, Whole, Deep, CanRead = true;
        public int Turn;
        public ulong Print;
        public string Text;
        // The same lines with their places in the picture that was read.
        public List<Line> Lines = new List<Line>();
        public long Used;
        // The points of the last picture that was read, and when that was.
        public int[] Before;
        public long BeforeAt;
    }

    // Words and where they are, in points of the picture that was read. Parts: its single words. A line has them, a word has none.
    private sealed class Line
    {
        public string Text;
        public RectangleF Place;
        public List<Line> Parts;
        // How many ways of reading saw exactly this here.
        public int Times = 1;
    }

    private sealed class Album { public readonly List<Bitmap> Pictures = new List<Bitmap>(); public long Used; }

    // Both are guarded by the lock on Albums.
    private static readonly Dictionary<string, Viewed> Views = new Dictionary<string, Viewed>();
    private static readonly Dictionary<string, Album> Albums = new Dictionary<string, Album>();
    private static Timer albumTimer;
    private static readonly uint HelperProcess = (uint)Process.GetCurrentProcess().Id;
    private const int SignWidth = 32, SignHeight = 18;

    // The request "view":
    //   window: its number as text. Or picture: a picture in base64 with a name for what it shows.
    //   read: "deep" (also single words that are hard to read, for when something was not found), "all" (every way of reading, on several cores), "some" or any other text (two ways, cheaper), or null for no reading.
    //   area: optional { x, y, width, height } as shares from 0 to 1 of the inside of the window. Only that part is looked at, read,
    //     kept, and sent. Small parts are enlarged more. What was read is remembered for each area on its own.
    //   screen: the same part as { x, y, width, height } in pixels of the screen, for who knows only a point and not where the window is. Only for a window.
    //   places: true adds "words" and "inside" to the answer.
    // The answer has the "text" line by line, and with places:
    //   inside: { x, y, width, height } of the whole inside of the window, in pixels of the screen like the places of controls.
    //   words: [{ text, times, x, y, width, height, words: [{ text, x, y, width, height }] }], one entry for each line with its single words,
    //     in the same pixels. Several ways of reading can give one place more than one entry with different texts, so matches
    //     that lie over each other are one thing. times: how many ways read exactly that. Of a given picture, both are in pixels of that picture.
    private static object View(Dictionary<string, object> request)
    {
        string read = Choice(request, "read"), keep = Choice(request, "keep"), send = Choice(request, "send");
        // Only what was kept before. A new picture could show something that the caller has not checked yet.
        if (send == "kept") return new { image = Sheet(keep) };
        string given = Choice(request, "picture");
        RectangleF? part = PartOf(request);
        object asked;
        bool places = request.TryGetValue("places", out asked) && asked is bool && (bool)asked;
        if (given != null) return Given(given, Choice(request, "name") ?? "", read, keep, part, places);
        var window = new IntPtr(Int64.Parse((string)request["window"]));
        uint process;
        if (GetWindowThreadProcessId(window, out process) == 0) return new { gone = true };
        // WormDive never looks at itself.
        if (process == appProcess || process == HelperProcess) return new { own = true };
        if (IsIconic(window)) return new { minimized = true };
        if (part == null && request.ContainsKey("screen"))
        {
            part = ShareOf(window, (Dictionary<string, object>)request["screen"]);
            if (part == null) return new { outside = true };
        }
        Viewed viewed = ViewedOf(window.ToInt64().ToString(), process, part);
        // Two looks at one window at once would mix up what is known about it.
        if (!Monitor.TryEnter(viewed, 8000)) throw new InvalidOperationException("The window is still being read.");
        try
        {
            Rect outer, inner;
            var corner = new Point();
            if (!GetWindowRect(window, out outer) || !GetClientRect(window, out inner) || !ClientToScreen(window, ref corner)) return new { gone = true };
            var area = new Rectangle(corner.X, corner.Y, inner.right, inner.bottom);
            var answer = new Dictionary<string, object>();
            bool covered = true, stuck = IsHungAppWindow(window), clear = false;
            // Nothing can be seen in a strip that thin, and no screen is that large.
            bool sensible = area.Width >= SignWidth && area.Height >= SignHeight && (long)area.Width * area.Height <= 40000000;
            if (sensible) clear = InView(window, area, out covered);
            answer["process"] = process;
            answer["covered"] = covered;
            bool black = true;
            using (Bitmap whole = sensible ? PictureOf(window, area, Rectangle.FromLTRB(outer.left, outer.top, outer.right, outer.bottom), clear, clear && viewed.Clear, stuck, out black) : null)
            {
                viewed.Clear = clear;
                answer["black"] = black;
                if (whole == null)
                {
                    // An app that hangs cannot draw itself.
                    if (stuck) answer["stuck"] = true;
                    answer["sign"] = "";
                    if (read != null) answer["text"] = "";
                    if (places) { answer["inside"] = Bounds(area); answer["words"] = new object[0]; }
                }
                else
                {
                    Rectangle cut = Cut(part, whole.Size);
                    using (Bitmap piece = part == null ? null : whole.Clone(cut, PixelFormat.Format32bppRgb))
                    {
                        Bitmap picture = piece ?? whole;
                        answer["sign"] = Sign(picture);
                        if (read != null)
                        {
                            answer["text"] = ReadPicture(picture, viewed, read == "all" || read == "deep", whole.Height, part != null, read == "deep");
                            if (!viewed.CanRead) answer["ocr"] = false;
                        }
                        if (places) { answer["inside"] = Bounds(area); answer["words"] = Placed(read == null ? null : viewed, area.X + cut.X, area.Y + cut.Y); }
                        if (keep != null) Keep(picture, keep);
                        if (send == "one") using (Bitmap small = Shrink(picture, 960, 1200)) answer["image"] = Jpeg(small);
                    }
                }
            }
            return answer;
        }
        finally { Monitor.Exit(viewed); }
    }

    // A large picture of the inside of one window, without what lies over it. picture is null when it cannot be seen.
    private static object WindowPicture(Dictionary<string, object> request)
    {
        var window = new IntPtr(Int64.Parse((string)request["window"]));
        uint process;
        Rect outer, inner;
        var corner = new Point();
        if (GetWindowThreadProcessId(window, out process) == 0 || process == appProcess || process == HelperProcess || IsIconic(window) ||
            !GetWindowRect(window, out outer) || !GetClientRect(window, out inner) || !ClientToScreen(window, ref corner)) return new { picture = (string)null };
        var area = new Rectangle(corner.X, corner.Y, inner.right, inner.bottom);
        if (area.Width < SignWidth || area.Height < SignHeight || (long)area.Width * area.Height > 40000000) return new { picture = (string)null };
        bool covered, black, clear = InView(window, area, out covered);
        using (Bitmap whole = PictureOf(window, area, Rectangle.FromLTRB(outer.left, outer.top, outer.right, outer.bottom), clear, clear, IsHungAppWindow(window), out black))
        {
            if (whole == null || black) return new { picture = (string)null };
            using (Bitmap small = Shrink(whole, 1600, 1600)) return new { picture = Jpeg(small) };
        }
    }

    // The asked part of the window, or null for all of it.
    private static RectangleF? PartOf(Dictionary<string, object> request)
    {
        object value;
        var area = request.TryGetValue("area", out value) ? value as Dictionary<string, object> : null;
        if (area == null) return null;
        float x = Convert.ToSingle(area["x"]), y = Convert.ToSingle(area["y"]), width = Convert.ToSingle(area["width"]), height = Convert.ToSingle(area["height"]);
        if (!(x >= 0 && y >= 0 && width > 0 && height > 0 && x < 1 && y < 1)) throw new InvalidOperationException("An area needs x, y, width, and height as shares of the window, from 0 to 1.");
        return new RectangleF(x, y, Math.Min(width, 1 - x), Math.Min(height, 1 - y));
    }

    // A part of the screen as a part of the inside of a window, or null when it lies beside it.
    private static RectangleF? ShareOf(IntPtr window, Dictionary<string, object> place)
    {
        Rect inner;
        var corner = new Point();
        if (!GetClientRect(window, out inner) || !ClientToScreen(window, ref corner) || inner.right < 1 || inner.bottom < 1) return null;
        float left = Convert.ToSingle(place["x"]) - corner.X, top = Convert.ToSingle(place["y"]) - corner.Y, right = left + Convert.ToSingle(place["width"]), bottom = top + Convert.ToSingle(place["height"]);
        left = Math.Max(0, left); top = Math.Max(0, top); right = Math.Min(inner.right, right); bottom = Math.Min(inner.bottom, bottom);
        return right > left && bottom > top ? new RectangleF(left / inner.right, top / inner.bottom, (right - left) / inner.right, (bottom - top) / inner.bottom) : (RectangleF?)null;
    }

    // The points of that part. A strip that is too thin to read becomes a little larger.
    private static Rectangle Cut(RectangleF? part, Size size)
    {
        if (part == null) return new Rectangle(Point.Empty, size);
        RectangleF share = part.Value;
        int left = (int)Math.Floor(share.Left * size.Width), top = (int)Math.Floor(share.Top * size.Height);
        int right = (int)Math.Ceiling(share.Right * size.Width), bottom = (int)Math.Ceiling(share.Bottom * size.Height);
        int across = Math.Min(size.Width, Math.Max(24, right - left)), down = Math.Min(size.Height, Math.Max(24, bottom - top));
        return new Rectangle(Math.Max(0, Math.Min(size.Width - across, (left + right - across) / 2)), Math.Max(0, Math.Min(size.Height - down, (top + bottom - down) / 2)), across, down);
    }

    private static List<object> Placed(Viewed viewed, int left, int top)
    {
        var lines = new List<object>();
        if (viewed == null) return lines;
        foreach (Line line in viewed.Lines)
        {
            var words = new List<object>();
            foreach (Line word in line.Parts)
            {
                Rectangle spot = Rectangle.Round(word.Place);
                words.Add(new { text = word.Text, x = left + spot.X, y = top + spot.Y, width = spot.Width, height = spot.Height });
            }
            Rectangle place = Rectangle.Round(line.Place);
            lines.Add(new { text = line.Text, times = line.Times, x = left + place.X, y = top + place.Y, width = place.Width, height = place.Height, words = words });
        }
        return lines;
    }

    // The same for a picture that somebody else took, such as that of a video in a browser. name: what it is a picture of.
    private static object Given(string given, string name, string read, string keep, RectangleF? part, bool places)
    {
        Viewed viewed = ViewedOf("picture " + name, 0, part);
        if (!Monitor.TryEnter(viewed, 8000)) throw new InvalidOperationException("That picture is still being read.");
        try
        {
            using (var memory = new MemoryStream(Convert.FromBase64String(given)))
            using (var sent = new Bitmap(memory))
            {
                if (sent.Width < SignWidth || sent.Height < SignHeight || (long)sent.Width * sent.Height > 40000000) return new { black = true, sign = "", text = "", words = new object[0] };
                Rectangle cut = Cut(part, sent.Size);
                using (Bitmap picture = sent.Clone(cut, PixelFormat.Format32bppRgb))
                {
                    var answer = new Dictionary<string, object>();
                    answer["black"] = false;
                    answer["sign"] = Sign(picture);
                    if (read != null)
                    {
                        answer["text"] = ReadPicture(picture, viewed, read == "all" || read == "deep", sent.Height, part != null, read == "deep");
                        if (!viewed.CanRead) answer["ocr"] = false;
                    }
                    if (places) { answer["inside"] = Bounds(new Rectangle(Point.Empty, sent.Size)); answer["words"] = Placed(read == null ? null : viewed, cut.X, cut.Y); }
                    if (keep != null) Keep(picture, keep);
                    return answer;
                }
            }
        }
        finally { Monitor.Exit(viewed); }
    }

    private static string Choice(Dictionary<string, object> request, string name)
    {
        object value;
        return request.TryGetValue(name, out value) ? value as string : null;
    }

    // Every area of a window is remembered on its own, so that looking at one does not spoil the other.
    private static Viewed ViewedOf(string what, uint process, RectangleF? part)
    {
        if (part != null) what += " " + part.Value;
        lock (Albums)
        {
            Viewed viewed;
            // Windows gives the number of a closed window to a new one after a while.
            if (!Views.TryGetValue(what, out viewed) || viewed.Process != process)
            {
                while (Views.Count >= 40)
                {
                    string oldest = null;
                    foreach (KeyValuePair<string, Viewed> entry in Views) if (oldest == null || entry.Value.Used < Views[oldest].Used) oldest = entry.Key;
                    Views.Remove(oldest);
                }
                Views[what] = viewed = new Viewed { Process = process };
            }
            viewed.Used = Clock.ElapsedMilliseconds;
            KeepTidy();
            return viewed;
        }
    }

    // Called while the lock on Albums is held. What nobody asked for in three minutes is let go.
    private static void KeepTidy()
    {
        if (albumTimer == null) albumTimer = new Timer(delegate
        {
            lock (Albums)
            {
                long now = Clock.ElapsedMilliseconds;
                foreach (string id in new List<string>(Albums.Keys)) if (now - Albums[id].Used > 180000) Forget(id);
                foreach (string what in new List<string>(Views.Keys)) if (now - Views[what].Used > 180000) Views.Remove(what);
                if (Albums.Count > 0 || Views.Count > 0 || albumTimer == null) return;
                albumTimer.Dispose();
                albumTimer = null;
            }
        }, null, 30000, 30000);
    }

    // ---- The picture ----

    // Whether nothing else is in front of the area, so that the screen shows this window alone. Covered: nothing of it is left to see.
    private static bool InView(IntPtr window, Rectangle area, out bool covered)
    {
        var left = new List<Rectangle>();
        long shown = 0;
        foreach (DisplayArea display in DisplayAreas())
        {
            Rectangle part = Rectangle.Intersect(display.Bounds, area);
            if (part.Width <= 0 || part.Height <= 0) continue;
            left.Add(part);
            shown += (long)part.Width * part.Height;
        }
        covered = true;
        IntPtr above = GetAncestor(window, 2);
        if (!Showing(window) || !Showing(above)) return false;
        bool clear = shown == (long)area.Width * area.Height;
        // From this window up to the topmost one, so the many windows below it cost nothing.
        for (int i = 0; ; i++)
        {
            above = GetWindow(above, 3);
            if (above == IntPtr.Zero)
            {
                // A window that closed in the middle of this ends the way up too early.
                if (Marshal.GetLastWin32Error() != 0) clear = false;
                break;
            }
            if (i > 5000) { clear = false; break; }
            uint process;
            Rect place;
            if (!Showing(above) || IsIconic(above) || GetWindowThreadProcessId(above, out process) == 0 || process == appProcess || process == HelperProcess) continue;
            // Without the invisible border, or windows side by side would seem to overlap.
            if (DwmGetWindowAttribute(above, 9, out place, Marshal.SizeOf(typeof(Rect))) != 0 && !GetWindowRect(above, out place)) continue;
            Rectangle other = Rectangle.FromLTRB(place.left, place.top, place.right, place.bottom);
            if (other.Width <= 0 || other.Height <= 0 || !other.IntersectsWith(area)) continue;
            clear = false;
            // One can often see through these.
            if ((GetWindowLong(above, -20) & (0x20 | 0x80000)) == 0) left = Without(left, other);
            if (left.Count == 0) break;
        }
        covered = left.Count == 0;
        return clear;
    }

    private static bool Showing(IntPtr window)
    {
        uint cloaked;
        return IsWindowVisible(window) && (DwmGetWindowAttribute(window, 14, out cloaked, sizeof(uint)) != 0 || cloaked == 0);
    }

    private static List<Rectangle> Without(List<Rectangle> parts, Rectangle hole)
    {
        var left = new List<Rectangle>();
        foreach (Rectangle part in parts)
        {
            Rectangle cut = Rectangle.Intersect(part, hole);
            if (cut.Width <= 0 || cut.Height <= 0) { left.Add(part); continue; }
            if (cut.Top > part.Top) left.Add(Rectangle.FromLTRB(part.Left, part.Top, part.Right, cut.Top));
            if (cut.Bottom < part.Bottom) left.Add(Rectangle.FromLTRB(part.Left, cut.Bottom, part.Right, part.Bottom));
            if (cut.Left > part.Left) left.Add(Rectangle.FromLTRB(part.Left, cut.Top, cut.Left, cut.Bottom));
            if (cut.Right < part.Right) left.Add(Rectangle.FromLTRB(cut.Right, cut.Top, part.Right, cut.Bottom));
        }
        return left;
    }

    // From the screen where that is allowed, because it is fast. Otherwise the window draws itself, and nothing of other windows gets in.
    // screenFirst is off right after something was in front: a window that closes fades out and is still on the screen for a moment.
    private static Bitmap PictureOf(IntPtr window, Rectangle area, Rectangle outer, bool clear, bool screenFirst, bool stuck, out bool black)
    {
        Bitmap best = null;
        black = true;
        for (int i = 0; i < 2 && black; i++)
        {
            bool screen = screenFirst == (i == 0);
            if (screen ? !clear : stuck) continue;
            Bitmap next = screen ? FromScreen(window, area) : Drawn(window, area, outer);
            if (next == null) continue;
            if (best != null) best.Dispose();
            best = next;
            black = OneColor(best);
        }
        return best;
    }

    private static Bitmap FromScreen(IntPtr window, Rectangle area)
    {
        var image = new Bitmap(area.Width, area.Height, PixelFormat.Format32bppRgb);
        bool good = false, covered;
        try
        {
            using (Graphics reader = Graphics.FromImage(image)) Grab(reader, image, area.Location, area.Size);
            // Something may have opened in front, or the window may have moved, while the picture was taken.
            var corner = new Point();
            good = ClientToScreen(window, ref corner) && corner == area.Location && InView(window, area, out covered);
        }
        catch (System.ComponentModel.Win32Exception) { /* Nothing can be taken while the PC is locked. */ }
        finally { if (!good) image.Dispose(); }
        return good ? image : null;
    }

    private static Bitmap Drawn(IntPtr window, Rectangle area, Rectangle outer)
    {
        if (outer.Width <= 0 || outer.Height <= 0 || (long)outer.Width * outer.Height > 40000000) return null;
        var image = new Bitmap(outer.Width, outer.Height, PixelFormat.Format32bppRgb);
        bool drawn = false;
        try
        {
            using (Graphics graphics = Graphics.FromImage(image))
            {
                IntPtr context = graphics.GetHdc();
                try { drawn = PrintWindow(window, context, 2); }
                finally { graphics.ReleaseHdc(context); }
            }
            if (!drawn || outer == area) return drawn ? image : null;
            // Without the title bar and the border.
            Rectangle inside = Rectangle.Intersect(new Rectangle(Point.Empty, image.Size), new Rectangle(area.X - outer.X, area.Y - outer.Y, area.Width, area.Height));
            drawn = false;
            return inside.Width < SignWidth || inside.Height < SignHeight ? null : image.Clone(inside, PixelFormat.Format32bppRgb);
        }
        finally { if (!drawn) image.Dispose(); }
    }

    // A few words on an empty background are enough to make it a picture. Mostly the first line already tells.
    private static bool OneColor(Bitmap image)
    {
        BitmapData data = image.LockBits(new Rectangle(Point.Empty, image.Size), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
        try
        {
            var line = new int[image.Width];
            int first = 0, other = 0, enough = Math.Max(20, image.Width * image.Height / 20000);
            for (int y = 0; y < image.Height; y++)
            {
                Marshal.Copy(new IntPtr(data.Scan0.ToInt64() + (long)y * data.Stride), line, 0, line.Length);
                if (y == 0) first = line[0];
                foreach (int color in line)
                    if (((color ^ first) & 0xFFFFFF) != 0 && (Math.Abs((color & 255) - (first & 255)) > 16 || Math.Abs((color >> 8 & 255) - (first >> 8 & 255)) > 16 || Math.Abs((color >> 16 & 255) - (first >> 16 & 255)) > 16) && ++other > enough) return false;
            }
            return true;
        }
        finally { image.UnlockBits(data); }
    }

    // The picture as a tiny gray one. Comparing two of them tells cheaply how much has changed.
    // This runs all the time, so of a large picture only some of the points are looked at.
    private static string Sign(Bitmap picture)
    {
        int width = picture.Width, height = picture.Height, across = Math.Max(1, width / 640), down = Math.Max(1, height / 270);
        long[] sums = new long[SignWidth * SignHeight], counts = new long[sums.Length];
        BitmapData data = picture.LockBits(new Rectangle(Point.Empty, picture.Size), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
        try
        {
            var line = new int[width];
            for (int y = 0; y < height; y += down)
            {
                Marshal.Copy(new IntPtr(data.Scan0.ToInt64() + (long)y * data.Stride), line, 0, width);
                int row = y * SignHeight / height * SignWidth;
                for (int x = 0; x < width; x += across)
                {
                    int color = line[x], cell = row + x * SignWidth / width;
                    sums[cell] += (color & 255) * 29 + (color >> 8 & 255) * 150 + (color >> 16 & 255) * 77;
                    counts[cell]++;
                }
            }
        }
        finally { picture.UnlockBits(data); }
        var gray = new byte[sums.Length];
        for (int i = 0; i < gray.Length; i++) gray[i] = (byte)(sums[i] / Math.Max(1, counts[i]) >> 8);
        return Convert.ToBase64String(gray);
    }

    private static Bitmap Shrink(Bitmap picture, int width, int height)
    {
        double scale = Math.Min(1, Math.Min((double)width / picture.Width, (double)height / picture.Height));
        var small = new Bitmap(Math.Max(1, (int)Math.Round(picture.Width * scale)), Math.Max(1, (int)Math.Round(picture.Height * scale)), PixelFormat.Format24bppRgb);
        Scale(picture, small);
        return small;
    }

    private static string Jpeg(Bitmap picture)
    {
        using (var memory = new MemoryStream())
        using (var settings = new EncoderParameters(1))
        {
            settings.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 70L);
            picture.Save(memory, Array.Find(ImageCodecInfo.GetImageEncoders(), delegate(ImageCodecInfo codec) { return codec.FormatID == ImageFormat.Jpeg.Guid; }), settings);
            return Convert.ToBase64String(memory.ToArray());
        }
    }

    // ---- The last few pictures ----

    private static void Keep(Bitmap picture, string id)
    {
        Bitmap small = Shrink(picture, 400, 500);
        lock (Albums)
        {
            Album album;
            if (!Albums.TryGetValue(id, out album))
            {
                while (Albums.Count >= 12)
                {
                    string oldest = null;
                    foreach (KeyValuePair<string, Album> entry in Albums) if (oldest == null || entry.Value.Used < Albums[oldest].Used) oldest = entry.Key;
                    Forget(oldest);
                }
                Albums[id] = album = new Album();
            }
            album.Used = Clock.ElapsedMilliseconds;
            album.Pictures.Add(small);
            if (album.Pictures.Count > 9) { album.Pictures[0].Dispose(); album.Pictures.RemoveAt(0); }
            KeepTidy();
        }
    }

    private static void Forget(string id)
    {
        Album album;
        if (!Albums.TryGetValue(id, out album)) return;
        foreach (Bitmap picture in album.Pictures) picture.Dispose();
        Albums.Remove(id);
    }

    private static bool EndView(Dictionary<string, object> request)
    {
        lock (Albums) Forget((string)request["keep"]);
        return true;
    }

    // The kept pictures side by side with their numbers, so that one picture shows what happened.
    private static string Sheet(string id)
    {
        lock (Albums)
        {
            Album album;
            if (id == null || !Albums.TryGetValue(id, out album)) return null;
            album.Used = Clock.ElapsedMilliseconds;
            int width = 0, height = 0, count = album.Pictures.Count;
            foreach (Bitmap picture in album.Pictures) { width = Math.Max(width, picture.Width); height = Math.Max(height, picture.Height); }
            int across = count > 4 ? 3 : Math.Min(2, count);
            using (var sheet = new Bitmap(width * across, height * ((count + across - 1) / across), PixelFormat.Format24bppRgb))
            {
                using (Graphics graphics = Graphics.FromImage(sheet))
                using (var font = new Font("Segoe UI", 16, FontStyle.Bold, GraphicsUnit.Pixel))
                {
                    graphics.Clear(Color.Black);
                    for (int i = 0; i < count; i++)
                    {
                        int x = i % across * width, y = i / across * height;
                        graphics.DrawImage(album.Pictures[i], new Rectangle(new Point(x, y), album.Pictures[i].Size));
                        graphics.FillRectangle(Brushes.Black, x, y, 20, 22);
                        graphics.DrawString((i + 1).ToString(), font, Brushes.White, x + 2, y);
                    }
                }
                return Jpeg(sheet);
            }
        }
    }

    // ---- The words ----

    // Everything: all ways of reading, on several cores. Otherwise the best one and one of the others in turn, which is much cheaper.
    // tall: the height of the whole window, which tells how large its letters can be. part: only a piece of it, which can be enlarged more.
    private static string ReadPicture(Bitmap picture, Viewed viewed, bool everything, int tall, bool part, bool deep)
    {
        int width = picture.Width, height = picture.Height;
        var points = new int[width * height];
        BitmapData data = picture.LockBits(new Rectangle(Point.Empty, picture.Size), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
        try { Marshal.Copy(data.Scan0, points, 0, points.Length); }
        finally { picture.UnlockBits(data); }
        // The sign is too coarse for this: another number in a corner does not change it.
        ulong print = 14695981039346656037;
        unchecked { foreach (int point in points) print = (print ^ (uint)point & 0xFFFFFF) * 1099511628211; print = print * 31 + (ulong)width; }
        if (viewed.Text != null && viewed.Print == print && (viewed.Whole || !everything) && (viewed.Deep || !deep)) return viewed.Text;
        List<Line> lines;
        int[] before = everything && viewed.Before != null && viewed.Before.Length == points.Length && Clock.ElapsedMilliseconds - viewed.BeforeAt < 6000 ? viewed.Before : null;
        try { lines = Words(points, before, width, height, everything, viewed.Turn, tall, part ? 3 : 2, deep); viewed.CanRead = true; }
        // Also a Windows without this reader, or one that has no language for it.
        catch (Exception) { viewed.CanRead = false; lines = new List<Line>(); }
        if (!everything) viewed.Turn++;
        viewed.Before = everything ? points : null;
        viewed.BeforeAt = Clock.ElapsedMilliseconds;
        viewed.Print = print;
        viewed.Whole = everything;
        viewed.Deep = deep;
        viewed.Lines = lines;
        var known = new HashSet<string>();
        var text = new StringBuilder();
        foreach (Line line in lines) if (known.Add(line.Text)) text.Append(text.Length > 0 ? "\n" : "").Append(line.Text);
        viewed.Text = viewed.CanRead ? text.ToString() : null;
        return text.ToString();
    }

    // Kept apart, so that a Windows where these parts are missing only fails here.
    [MethodImpl(MethodImplOptions.NoInlining)]
    private static List<Line> Words(int[] points, int[] before, int width, int height, bool everything, int turn, int tall, int most, bool deep)
    {
        List<Line> lines = Reader.Read(points, before, width, height, everything, turn, tall, most);
        if (deep) lines.AddRange(Reader.Single(points, width, height));
        return lines;
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static object ReadNotices() { return Notifications.Read(); }

    // The notifications that Windows still shows in its list.
    private static object Notices()
    {
        try { return ReadNotices(); }
        catch (Exception) { return new { allowed = false, items = new object[0] }; }
    }

    // The answers of these parts of Windows come later. This waits for one.
    private static class Later
    {
        public static T Wait<T>(IAsyncOperation<T> work, int limit)
        {
            try
            {
                long end = Clock.ElapsedMilliseconds + limit;
                while (work.Status == AsyncStatus.Started)
                {
                    if (Clock.ElapsedMilliseconds > end) { work.Cancel(); throw new TimeoutException(); }
                    Thread.Sleep(2);
                }
                return work.GetResults();
            }
            finally { if (work.Status != AsyncStatus.Started) work.Close(); }
        }
    }

    private static class Notifications
    {
        public static object Read()
        {
            var items = new List<object>();
            UserNotificationListener listener = UserNotificationListener.Current;
            if (listener.GetAccessStatus() != UserNotificationListenerAccessStatus.Allowed) return new { allowed = false, items = items };
            foreach (UserNotification notice in Later.Wait(listener.GetNotificationsAsync(NotificationKinds.Toast), 4000))
            {
                string app = "";
                var text = new StringBuilder();
                // An app that was removed meanwhile has no name any more.
                try { app = notice.AppInfo.DisplayInfo.DisplayName ?? ""; } catch (Exception) { }
                try
                {
                    foreach (NotificationBinding binding in notice.Notification.Visual.Bindings)
                        foreach (AdaptiveNotificationText line in binding.GetTextElements()) if (!string.IsNullOrEmpty(line.Text)) text.Append(text.Length > 0 ? "\n" : "").Append(line.Text);
                }
                catch (Exception) { }
                items.Add(new { id = notice.Id, app = app, text = text.ToString() });
            }
            return new { allowed = true, items = items };
        }
    }

    // Reads words with the reader that comes with Windows. It was made for paper, so a busy game picture is first turned into black letters on white.
    private static partial class Reader
    {
        // What makes a point part of a letter. Untouched is for plain text and very large letters. Still is for words that stay
        // in place while everything behind them moves, whatever their color. Large is Dark for titles with a
        // dark edge, which are read worse when enlarged.
        private enum Way { Bright, Light, Dark, Untouched, Large, Still }

        // A reader does one picture at a time, so each way has its own.
        private static readonly OcrEngine[] Engines = new OcrEngine[6];
        private static readonly object[] Turns = { new object(), new object(), new object(), new object(), new object(), new object() };

        // most: how many times its size the picture may become.
        public static List<Line> Read(int[] points, int[] before, int width, int height, bool everything, int turn, int tall, int most)
        {
            // Twice the size reads small text much better.
            double scale = Math.Min(most, Math.Min(Math.Max(1, 3840.0 / width), (double)OcrEngine.MaxImageDimension / Math.Max(width, height)));
            var size = new Size((int)(width * scale), (int)(height * scale));
            Way[] ways = everything ? new[] { Way.Bright, Way.Light, Way.Dark, Way.Untouched, Way.Large } : new[] { Way.Bright, (Way)(1 + turn % 3) };
            int[] still = before == null ? null : Unmoved(points, before);
            if (still != null) ways = new[] { Way.Bright, Way.Light, Way.Dark, Way.Untouched, Way.Large, Way.Still };
            var found = new List<Line>[ways.Length];
            double less = Math.Min(1, (double)OcrEngine.MaxImageDimension / Math.Max(width, height));
            var usual = new Size((int)(width * less), (int)(height * less));
            Action<int> read = delegate(int i)
            {
                Size own = ways[i] == Way.Large ? usual : size;
                found[i] = Lines(Letters(ways[i] == Way.Still ? still : points, width, height, own, ways[i], tall), own, (int)ways[i], (float)width / own.Width, (float)height / own.Height);
            };
            if (everything) Parallel.For(0, ways.Length, read);
            else for (int i = 0; i < ways.Length; i++) read(i);
            // The same words in the same place were only read in two ways. In another place they are there twice.
            var all = new List<Line>();
            foreach (List<Line> lines in found) foreach (Line line in lines)
            {
                Line known = all.Find(delegate(Line old) { return old.Text == line.Text && old.Place.IntersectsWith(line.Place); });
                if (known == null) all.Add(line);
                else known.Times++;
            }
            return all;
        }

        // across and down: how much of a point of the window one point of this picture is.
        private static List<Line> Lines(byte[] gray, Size size, int turn, float across, float down)
        {
            var lines = new List<Line>();
            Windows.Storage.Streams.IBuffer memory = CryptographicBuffer.CreateFromByteArray(gray);
            try
            {
                OcrResult result;
                lock (Turns[turn])
                {
                    OcrEngine engine = Engines[turn] ?? (Engines[turn] = OcrEngine.TryCreateFromUserProfileLanguages());
                    if (engine == null) throw new InvalidOperationException("Windows has no language to read with.");
                    using (SoftwareBitmap image = SoftwareBitmap.CreateCopyFromBuffer(memory, BitmapPixelFormat.Gray8, size.Width, size.Height))
                        result = Later.Wait(engine.RecognizeAsync(image), 9000);
                }
                // The reader turns a picture that looks askew to it, also by mistake, and then gives the places in the turned picture.
                double turned = (result.TextAngle ?? 0) * Math.PI / 180;
                foreach (OcrLine line in result.Lines)
                {
                    Line words = Together(line, across, down);
                    if (turned != 0)
                    {
                        words.Place = Back(words.Place, turned, size.Width * across / 2, size.Height * down / 2);
                        foreach (Line part in words.Parts) part.Place = Back(part.Place, turned, size.Width * across / 2, size.Height * down / 2);
                    }
                    // Patterns in the background are often taken for dots and dashes.
                    foreach (char letter in words.Text) if (char.IsLetterOrDigit(letter)) { lines.Add(words); break; }
                }
            }
            // Several megabytes that would otherwise stay until the next cleanup.
            finally { Marshal.ReleaseComObject(memory); }
            return lines;
        }

        // Where a place in the turned picture is in the picture as it was
        private static RectangleF Back(RectangleF place, double turned, float middleX, float middleY)
        {
            double x = place.X + place.Width / 2 - middleX, y = place.Y + place.Height / 2 - middleY, sine = Math.Sin(turned), cosine = Math.Cos(turned);
            return new RectangleF((float)(middleX + x * cosine - y * sine - place.Width / 2), (float)(middleY + x * sine + y * cosine - place.Height / 2), place.Width, place.Height);
        }

        // Titles are often written as V I C T O R Y. The gaps tell where one word ends.
        private static Line Together(OcrLine line, float across, float down)
        {
            var words = new List<Line>();
            int letters = 0;
            bool only = true;
            foreach (OcrWord word in line.Words)
            {
                Windows.Foundation.Rect place = word.BoundingRect;
                words.Add(new Line { Text = word.Text, Place = new RectangleF((float)place.X * across, (float)place.Y * down, (float)place.Width * across, (float)place.Height * down) });
                letters += word.Text.Length;
                foreach (char letter in word.Text) if (!char.IsLetter(letter)) only = false;
            }
            var whole = new Line { Text = line.Text, Parts = words };
            if (only && words.Count >= 3 && letters <= words.Count * 1.5)
            {
                var gaps = new List<float>();
                for (int i = 1; i < words.Count; i++) gaps.Add(words[i].Place.X - words[i - 1].Place.Right);
                var sorted = new List<float>(gaps);
                sorted.Sort();
                double usual = Math.Max(across, sorted[sorted.Count / 2]);
                whole.Parts = new List<Line> { words[0] };
                for (int i = 1; i < words.Count; i++)
                {
                    Line last = whole.Parts[whole.Parts.Count - 1];
                    if (gaps[i - 1] > usual * 1.8) { whole.Parts.Add(words[i]); continue; }
                    last.Text += words[i].Text;
                    last.Place = RectangleF.Union(last.Place, words[i].Place);
                }
                whole.Text = String.Join(" ", whole.Parts.ConvertAll(delegate(Line part) { return part.Text; }));
            }
            if (words.Count > 0) whole.Place = words[0].Place;
            foreach (Line part in whole.Parts) whole.Place = RectangleF.Union(whole.Place, part.Place);
            return whole;
        }

        // The picture in gray and larger, with the letters in black on white.
        // How far around a letter to look goes by the whole window, because a small part of it can have letters as large.
        private static byte[] Letters(int[] points, int width, int height, Size size, Way way, int tall)
        {
            byte[] gray;
            // How soft the edges of the letters are. 0 is hard.
            int edge = 0;
            if (way == Way.Bright)
            {
                // Letters stand out by their brightness or by their color. A gold title on a bright sky only does by its color.
                gray = Outstanding(points, width, height, 0, 170, Math.Max(6, tall / 40));
                byte[] colored = Outstanding(points, width, height, 1, 90, Math.Max(6, tall / 40));
                for (int i = 0; i < gray.Length; i++) if (colored[i] < gray[i]) gray[i] = colored[i];
            }
            else if (way == Way.Light) { gray = Outstanding(points, width, height, 2, 150, Math.Max(6, tall / 20)); edge = 8; }
            else if (way == Way.Dark || way == Way.Large) { gray = Outstanding(points, width, height, 3, 140, Math.Max(6, tall / 20)); edge = 2; }
            else if (way == Way.Still) gray = Outstanding(points, width, height, 0, 140, Math.Max(6, tall / 20));
            else gray = Values(points, 4);
            return Enlarge(gray, width, height, size, way == Way.Untouched ? 1 : edge);
        }

        // Only what looks as it did before, and the rest in black. Nothing when the picture stands still.
        private static int[] Unmoved(int[] points, int[] before)
        {
            var still = new int[points.Length];
            int moved = 0;
            for (int i = 0; i < points.Length; i++)
            {
                int now = points[i], old = before[i];
                if (Math.Abs((now & 255) - (old & 255)) + Math.Abs((now >> 8 & 255) - (old >> 8 & 255)) + Math.Abs((now >> 16 & 255) - (old >> 16 & 255)) > 24) moved++;
                else still[i] = now;
            }
            return moved < points.Length / 10 ? null : still;
        }

        // One number per point: its brightest part, how colorful it is, its darkest part, how dark it is, or plain gray.
        private static byte[] Values(int[] points, int kind)
        {
            var values = new byte[points.Length];
            for (int i = 0; i < points.Length; i++)
            {
                int color = points[i], blue = color & 255, green = color >> 8 & 255, red = color >> 16 & 255;
                int most = red > green ? red : green, least = red < green ? red : green;
                if (blue > most) most = blue;
                if (blue < least) least = blue;
                values[i] = (byte)(kind == 0 ? most : kind == 1 ? most - least : kind == 2 ? least : kind == 3 ? 255 - most : (blue * 29 + green * 150 + red * 77) >> 8);
            }
            return values;
        }

        // Below 128 where the value is high and clearly above the average around it.
        private static byte[] Outstanding(int[] points, int width, int height, int kind, int least, int radius)
        {
            byte[] values = Values(points, kind), result = new byte[values.Length];
            // The sum of each column around the current row. Moving it along costs the same for every radius.
            var columns = new int[width];
            for (int y = 0; y < Math.Min(height, radius); y++) for (int x = 0; x < width; x++) columns[x] += values[y * width + x];
            for (int y = 0; y < height; y++)
            {
                if (y + radius < height) for (int x = 0, at = (y + radius) * width; x < width; x++) columns[x] += values[at + x];
                if (y > radius) for (int x = 0, at = (y - radius - 1) * width; x < width; x++) columns[x] -= values[at + x];
                int rows = Math.Min(height, y + radius + 1) - Math.Max(0, y - radius), sum = 0;
                for (int x = 0; x < Math.Min(width, radius); x++) sum += columns[x];
                for (int x = 0, at = y * width; x < width; x++, at++)
                {
                    if (x + radius < width) sum += columns[x + radius];
                    if (x > radius) sum -= columns[x - radius - 1];
                    int value = values[at];
                    // Most points end here, without the slow division.
                    if (value < least - 127) { result[at] = 255; continue; }
                    int average = sum / (rows * (Math.Min(width, x + radius + 1) - Math.Max(0, x - radius)));
                    int below = 128 - value + Math.Max(least, average + 35);
                    result[at] = (byte)(below < 0 ? 0 : below > 255 ? 255 : below);
                }
            }
            return result;
        }

        private static byte[] Enlarge(byte[] gray, int width, int height, Size size, int edge)
        {
            // What each value becomes, so the loop below has nothing to decide.
            var tone = new byte[256];
            for (int i = 0; i < 256; i++) tone[i] = (byte)(edge == 0 ? (i < 128 ? 0 : 255) : Math.Max(0, Math.Min(255, 128 + (i - 128) * edge)));
            int[] left = new int[size.Width], part = new int[size.Width], upper = new int[size.Width], lower = new int[size.Width];
            for (int x = 0; x < size.Width; x++) Between(x, width, size.Width, out left[x], out part[x]);
            var result = new byte[size.Width * size.Height];
            int last = -2;
            for (int y = 0; y < size.Height; y++)
            {
                int row, share;
                Between(y, height, size.Height, out row, out share);
                if (row != last)
                {
                    if (row == last + 1) { int[] old = upper; upper = lower; lower = old; }
                    else Stretch(gray, row * width, left, part, upper);
                    Stretch(gray, (row + 1) * width, left, part, lower);
                    last = row;
                }
                for (int x = 0, at = y * size.Width; x < upper.Length; x++, at++) result[at] = tone[(upper[x] * (256 - share) + lower[x] * share) >> 16];
            }
            return result;
        }

        // The old point that a new one starts from, and how much of the next one belongs to it, of 256.
        private static void Between(int at, int from, int to, out int first, out int share)
        {
            double place = Math.Max(0, Math.Min(from - 1.001, (at + 0.5) * from / to - 0.5));
            first = (int)place;
            share = (int)((place - first) * 256);
        }

        private static void Stretch(byte[] gray, int start, int[] left, int[] part, int[] row)
        {
            for (int x = 0; x < row.Length; x++)
            {
                int at = start + left[x];
                row[x] = gray[at] * (256 - part[x]) + gray[at + 1] * part[x];
            }
        }
    }

    [DllImport("user32.dll", SetLastError = true)] private static extern IntPtr GetWindow(IntPtr window, uint relation);
    [DllImport("user32.dll")] private static extern bool PrintWindow(IntPtr window, IntPtr context, uint flags);
}
