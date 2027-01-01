using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

// What reacts to the screen while the AI thinks. It goes on until it is told to stop, takes new rules without a gap,
// and lets single inputs of the AI in between. When the user takes the mouse or the keys, it lets go and waits.
internal static partial class Desktop
{
    private sealed class Game
    {
        public List<Rule> Rules;
        public Rectangle Bounds;
        public IntPtr Window;
        public long Began, Checks;
        public string Quit;
        // How a game played by a goal goes. Rules have their own counts.
        public Func<object> Say;
        // What the words on the screen say it is, or null when it goes on
        public Action<string> Tell;
        public PlayStyle Style;
        // Points that were read from the screen: how many, and how long ago they may have come
        public Action<double, double> Gain;
        // The pilot of a play with the mouse, for what is learned from its shots
        public Pilot Aims;
        public Rectangle Whole;
        public Pilot.Way Way;
        public Pilot.Fire Fire;
        // New duration, idle time, and limit
        public long[] Next;
    }

    // Only touched by whoever holds the lock of the inputs.
    private static Game game;
    // The task went on under this new number, so what runs beside it goes on too.
    private static volatile int carried = -1;
    private static volatile bool resting;

    private const int Kept = 14, Every = 600;
    private sealed class Moment { public long At; public Bitmap Picture; }
    private static readonly List<Moment> Moments = new List<Moment>();

    private static Game NowPlaying()
    {
        if (game == null) throw new InvalidOperationException("Nothing is playing any more. Look at the screen and start again.");
        return game;
    }

    private static object HowItGoes(Game now)
    {
        if (now.Say != null) return now.Say();
        var counts = new List<int>();
        foreach (Rule rule in now.Rules) counts.Add(rule.Fired);
        double seconds = Math.Max(1, Clock.ElapsedMilliseconds - now.Began) / 1000.0;
        return new { reactions = counts, checksPerSecond = (int)Math.Round(now.Checks / seconds), seconds = Math.Round(seconds, 1) };
    }

    // New rules for a game that goes on. If one of them is wrong, the old ones stay.
    private static object Tune(Dictionary<string, object> request)
    {
        Game now = NowPlaying();
        if (now.Say != null) throw new InvalidOperationException("That plays by a goal and takes no single rules.");
        CheckControl(Int(request, "generation"));
        if (GetForegroundWindow() != now.Window) throw new InvalidOperationException("The focused window changed. Observe again.");
        CheckLayout(request, now.Bounds);
        List<Rule> next = RulesOf(request, now.Bounds, now.Window), old = now.Rules;
        object before = HowItGoes(now);
        foreach (Rule rule in next) foreach (Rule was in old)
        {
            if (rule.Do != was.Do || !SameKeys(rule, was)) continue;
            // A key that stays down must not be let go for a moment.
            if (was.Down) { rule.Down = true; rule.Release = was.Release; was.Down = false; }
            rule.Next = Math.Max(rule.Next, Math.Min(was.Next, Clock.ElapsedMilliseconds + rule.Cooldown));
        }
        now.Rules = next;
        now.Next = new long[] { Int(request, "duration"), Int(request, "idle"), Int(request, "limit") };
        Forget(old);
        return before;
    }

    private static bool SameKeys(Rule one, Rule other)
    {
        if (one.Keys.Count != other.Keys.Count) return false;
        for (int i = 0; i < one.Keys.Count; i++) if (one.Keys[i] != other.Keys[i]) return false;
        return true;
    }

    private static void Release(List<Rule> rules) { foreach (Rule rule in rules) if (rule.Down) Press(rule, false); }

    private static void Forget(List<Rule> rules)
    {
        Release(rules);
        foreach (Rule rule in rules) { if (rule.Reader != null) rule.Reader.Dispose(); if (rule.Image != null) rule.Image.Dispose(); }
    }

    // Whether the inputs have to wait: the user has the PC, or another window passes by.
    private static bool Rests(Game now, ref int version, ref long away)
    {
        if (version != generation && carried == generation) version = generation;
        // The bar of WormDive has the focus while the user types. Another window may only pass by.
        IntPtr front = GetForegroundWindow();
        uint owner = 0;
        if (front != now.Window) GetWindowThreadProcessId(front, out owner);
        if (front == now.Window || owner == appProcess) away = 0;
        else if (away == 0) away = Clock.ElapsedMilliseconds;
        return armed && version == generation && (UserHasIt() || front != now.Window && (away == 0 || Clock.ElapsedMilliseconds - away < 4000));
    }

    // Why a click there must not be made by a rule, or null.
    private static string Blocked(Point target, IntPtr window, Dictionary<string, object> request, HashSet<long> cleared)
    {
        IntPtr under = GetAncestor(WindowFromPoint(target), 2);
        if (under != window || Protected(request, under)) return "another window covers the target";
        // A named button needs the ordinary click, which can ask the user first.
        long cell = ((long)(target.X / 40) << 32) | (uint)(target.Y / 40);
        if (cleared.Contains(cell)) return null;
        string named = Pressable(target);
        if (named != null) return "the target is the control “" + named + "”. Use an ordinary click";
        cleared.Add(cell);
        return null;
    }

    // The user has the PC, or asked for a pause.
    private static bool UserHasIt()
    {
        if (resting || Held(1) && Interlocked.Read(ref lastHumanInput) > Interlocked.Read(ref forgiven)) return true;
        long recent = Interlocked.Read(ref lastHumanInput);
        return recent != long.MinValue && recent > Interlocked.Read(ref forgiven) && DateTime.UtcNow.Ticks - recent < TimeSpan.FromMilliseconds(1200).Ticks;
    }

    // Small pictures of the last seconds, so that the AI sees what went on while it was thinking.
    private static void Film(Game now)
    {
        try
        {
            using (var source = new Bitmap(now.Bounds.Width, now.Bounds.Height, PixelFormat.Format32bppRgb))
            using (Graphics reader = Graphics.FromImage(source))
                while (game == now)
                {
                    long began = Clock.ElapsedMilliseconds;
                    try
                    {
                        Grab(reader, source, now.Bounds.Location, now.Bounds.Size);
                        var small = new Bitmap(400, Math.Max(1, now.Bounds.Height * 400 / now.Bounds.Width), PixelFormat.Format24bppRgb);
                        using (Graphics output = Graphics.FromImage(small))
                        {
                            output.InterpolationMode = InterpolationMode.Low;
                            output.DrawImage(source, new Rectangle(Point.Empty, small.Size));
                        }
                        lock (Moments)
                        {
                            Moments.Add(new Moment { At = began, Picture = small });
                            if (Moments.Count > Kept) { Moments[0].Picture.Dispose(); Moments.RemoveAt(0); }
                        }
                    }
                    // A display can be busy for a moment, for example while its layout changes.
                    catch (Exception) { }
                    Thread.Sleep((int)Math.Max(60, Every - (Clock.ElapsedMilliseconds - began)));
                }
        }
        finally { ClearMoments(); }
    }

    private static void ClearMoments() { lock (Moments) { foreach (Moment moment in Moments) moment.Picture.Dispose(); Moments.Clear(); } }

    // Four of them side by side, spread over the time since the last look.
    private static object Recent(Dictionary<string, object> request)
    {
        lock (Moments)
        {
            long now = Clock.ElapsedMilliseconds, since = now - Int(request, "since");
            List<Moment> found = Moments.FindAll(delegate(Moment moment) { return moment.At >= since; });
            if (found.Count < 2) return null;
            int count = Math.Min(4, found.Count), width = found[0].Picture.Width, height = found[0].Picture.Height;
            using (var sheet = new Bitmap(width * count, height, PixelFormat.Format24bppRgb))
            using (var memory = new MemoryStream())
            using (Graphics output = Graphics.FromImage(sheet))
            using (var font = new Font("Segoe UI", 12f, FontStyle.Bold))
            {
                for (int i = 0; i < count; i++)
                {
                    Moment moment = found[i * (found.Count - 1) / (count - 1)];
                    output.DrawImage(moment.Picture, i * width, 0, width, height);
                    output.FillRectangle(Brushes.Black, i * width, 0, 74, 24);
                    output.DrawString("-" + ((now - moment.At) / 1000.0).ToString("0.0", System.Globalization.CultureInfo.InvariantCulture) + " s", font, Brushes.Yellow, i * width + 3, 1);
                }
                sheet.Save(memory, ImageFormat.Jpeg);
                return Convert.ToBase64String(memory.ToArray());
            }
        }
    }

    // Whether a place still looks as it did in the picture that the AI had.
    private static object SamePlace(Dictionary<string, object> request)
    {
        Rectangle bounds = Display((string)request["display"]).Bounds;
        Point point = PointAt(bounds, request, "x", "y");
        return !Moved(request, bounds, Around(bounds, point));
    }

    private static Rectangle Around(Rectangle bounds, Point point)
    {
        int side = Math.Max(24, bounds.Width / 40);
        return Rectangle.Intersect(bounds, new Rectangle(point.X - side / 2, point.Y - side / 2, side, side));
    }

    // A part of the picture that the AI had, as large as it was on the screen.
    private static void FromPicture(Dictionary<string, object> request, Rectangle bounds, Rectangle box, Bitmap target)
    {
        using (var memory = new MemoryStream(Convert.FromBase64String((string)request["picture"])))
        using (var picture = new Bitmap(memory))
        using (Graphics output = Graphics.FromImage(target))
        {
            double across = picture.Width / (double)bounds.Width, down = picture.Height / (double)bounds.Height;
            output.InterpolationMode = InterpolationMode.HighQualityBilinear;
            output.PixelOffsetMode = PixelOffsetMode.Half;
            output.DrawImage(picture, new RectangleF(0, 0, target.Width, target.Height),
                new RectangleF((float)((box.X - bounds.X) * across), (float)((box.Y - bounds.Y) * down), (float)(box.Width * across), (float)(box.Height * down)), GraphicsUnit.Pixel);
        }
    }

    private static bool Moved(Dictionary<string, object> request, Rectangle bounds, Rectangle box)
    {
        if (!request.ContainsKey("picture") || request["picture"] == null || box.Width < 1 || box.Height < 1) return false;
        const int cells = 12;
        using (var now = new Bitmap(box.Width, box.Height, PixelFormat.Format32bppRgb))
        using (Graphics reader = Graphics.FromImage(now))
        using (var one = new Bitmap(cells, cells, PixelFormat.Format32bppRgb))
        using (var other = new Bitmap(cells, cells, PixelFormat.Format32bppRgb))
        using (var before = new Bitmap(box.Width, box.Height, PixelFormat.Format32bppRgb))
        {
            Grab(reader, now, box.Location, box.Size);
            FromPicture(request, bounds, box, before);
            Fit(now, one);
            Fit(before, other);
            long sum = 0;
            for (int y = 0; y < cells; y++) for (int x = 0; x < cells; x++)
            {
                Color a = one.GetPixel(x, y), b = other.GetPixel(x, y);
                sum += Math.Abs(a.R - b.R) + Math.Abs(a.G - b.G) + Math.Abs(a.B - b.B);
            }
            return sum / (3 * cells * cells) >= 18;
        }
    }

    private static void Fit(Bitmap source, Bitmap target)
    {
        using (Graphics output = Graphics.FromImage(target))
        {
            output.InterpolationMode = InterpolationMode.HighQualityBilinear;
            output.PixelOffsetMode = PixelOffsetMode.Half;
            output.DrawImage(source, new Rectangle(0, 0, target.Width, target.Height));
        }
    }

    private static Color SeenColor(Dictionary<string, object> request, Rectangle bounds, Point point)
    {
        if (!Moved(request, bounds, Around(bounds, point))) return ColorAt(point);
        using (var spot = new Bitmap(3, 3, PixelFormat.Format32bppRgb))
        {
            FromPicture(request, bounds, new Rectangle(point.X - 1, point.Y - 1, 3, 3), spot);
            return spot.GetPixel(1, 1);
        }
    }
}
