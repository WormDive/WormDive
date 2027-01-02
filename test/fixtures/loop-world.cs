using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;

// The real play loop of native/Skills.cs in a made-up world that is seen through the own eyes. Everything that reaches Windows is made up here: the
// pictures, the keys, the mouse, and the time, which goes on only when the loop waits. Nothing here presses a real key or looks at a real window.
internal static partial class Desktop
{
    // ---- What the loop asks of Windows and of the rest of the helper ----

    private struct Rect { public int left, top, right, bottom; }
    private sealed class Small { public int Width, Height; }
    private sealed class Thing { public string Name; public Point At; public Rectangle Box; }
    private sealed class Sight { public long At; public List<Thing> Things; }
    private sealed class Moment { }
    private sealed class Rule { public string When; public Rectangle Area; public int Tolerance; public bool Down, Stays; public List<ushort> Keys = new List<ushort>(); public long Release; public Bitmap Image; public Small Look; public int Step; }
    private sealed class Game
    {
        public List<Rule> Rules; public Rectangle Bounds, Whole; public IntPtr Window; public long Began, Checks; public string Quit; public Func<object> Say; public Action<string> Tell; public PlayStyle Style;
        public Action<Dictionary<string, object>> Change; public Func<Dictionary<string, object>, object> Around; public Action<double, double> Gain; public Action<List<string>> Hold;
        public Pilot Aims; public Pilot.Way Way; public Pilot.Fire Fire; public long[] Next;
    }
    private static class Clock
    {
        public static double Now;
        public static long ElapsedMilliseconds { get { return (long)Now; } }
        public static TimeSpan Elapsed { get { return TimeSpan.FromTicks((long)(Now * 10000)); } }
    }
    private static class Monitor { public static bool Wait(object queue, int time) { Pass(time); return true; } }
    private static class Environment { public const int TickCount = 1; }
    private static class Fingers
    {
        public static void Down(object who, List<ushort> keys) { Hit(who, keys); }
        // now: also what was to go down only now
        public static void Up(object who, bool now = false)
        {
            var rule = who as Rule;
            List<ushort> keys = rule != null ? rule.Keys : who == Weapon ? RuleOf(2).Keys : null;
            if (keys == null) return;
            if (now) soon.RemoveAll(delegate(Late one) { return one.Who == who; }); else foreach (Late one in soon) if (one.Who == who) one.Who = null;
            Press(keys, false);
        }
        public static void Tap(List<ushort> keys) { Hit(null, keys); if (!leaves) Press(keys, false); }
        public static void Settle() { soon.RemoveAll(delegate(Late one) { return one.Who == null; }); }
        // In the scenes about leaving, every press goes down only a moment later, as after one that just ended. Nobody may press anything after the play was left.
        private static void Hit(object who, List<ushort> keys) { if (leaves) soon.Add(new Late { Who = who, Keys = keys, At = Clock.Now + 20 }); else Press(keys, true); }
    }
    private sealed class Late { public object Who; public List<ushort> Keys; public double At; }
    private static readonly List<Late> soon = new List<Late>();
    private static bool leaves;
    private static double leftAt = -1;
    private static int after;
    private static bool OnDisplays(Rectangle place) { return Rectangle.Intersect(place, new Rectangle(-2000, -2000, 4000, 4000)) == place; }
    private static readonly object Queue = new object();
    private static volatile Game game;
    private static volatile Sight sight;
    private static volatile int generation = 1, carried = -1;
    private static volatile bool armed = true;
    private static readonly IntPtr Front = new IntPtr(1);
    private static IntPtr GetForegroundWindow() { return leftAt >= 0 && scene == "leavewindow" ? new IntPtr(2) : Front; }
    private static bool GetClientRect(IntPtr window, out Rect inner) { inner = new Rect { right = Wide, bottom = scene == "resized" && Clock.Now > 3000 ? High - 40 : High }; return true; }
    private static bool ClientToScreen(IntPtr window, ref Point corner) { corner = new Point(placeX, placeY); return true; }
    // Where the window is now. It is moved in the middle of a play, far to the left and a little up.
    private static int placeX, placeY;
    private static bool GetCursorPos(out Point at) { at = new Point(placeX + Wide / 2, placeY + High / 2); return true; }
    private static bool CursorShown() { return false; }
    private sealed class Shows { public Rectangle Bounds = new Rectangle(0, 0, Wide, High); }
    private static Shows Display(string name) { return new Shows(); }
    private static void CheckControl(int version) { }
    private static void CheckLayout(Dictionary<string, object> request, Rectangle bounds) { }
    private static bool Protected(Dictionary<string, object> request, IntPtr window) { return false; }
    private static bool UserHasIt() { return false; }
    private static bool Rests(Game now, ref int version, ref long away) { return leftAt >= 0 && scene == "leaveuser"; }
    private static string Blocked(Point target, IntPtr window, Dictionary<string, object> request, HashSet<long> cleared) { return null; }
    private static Game NowPlaying() { return game; }
    private static void ClearMoments(Game now) { }
    private static void Remember(Game now, Bitmap image, long at) { }
    private static void timeBeginPeriod(int time) { }
    private static void timeEndPeriod(int time) { }
    private static void Move(Point point, int time, int version) { }
    private static int Int(Dictionary<string, object> source, string name) { return source.ContainsKey(name) && source[name] != null ? Convert.ToInt32(source[name]) : 0; }
    private static int[] Mouse(int x, int y, int data, uint flags) { return new[] { x, y }; }
    private static void Send(int[] turn) { turns.Enqueue(new[] { Clock.Now + 30, turn[0] * 0.0025, turn[1] * 0.0025 }); }
    private static void Push(Rule rule, bool down) { rule.Down = down; if (down) Fingers.Down(rule, rule.Keys); else Fingers.Up(rule); }
    private static void Drop(Rule rule) { rule.Down = false; Fingers.Up(rule, true); }
    private static bool Fresh(Rectangle area, double last, out double shown) { shown = pictureAt; return pictureAt > last; }
    private static Point PointAt(Rectangle bounds, Dictionary<string, object> source, string across, string along) { return new Point(Int(source, across), Int(source, along)); }
    private static void SeenBefore(Dictionary<string, object> shown, Rectangle bounds, Rectangle box, Bitmap target) { Grab(null, target, box.Location, box.Size); }
    private static Color SeenColor(Dictionary<string, object> shown, Rectangle bounds, Point at) { return Color.Red; }
    private static void LearnLook(Rule rule, Rectangle place, Dictionary<string, object> shown, Rectangle bounds) { }
    private static bool FindLook(Rule rule, out Point match) { match = Point.Empty; return false; }
    private static bool SameKeys(Rule one, Rule other) { return one.Keys.Count == other.Keys.Count && one.Keys.TrueForAll(other.Keys.Contains); }

    // ---- The world ----

    private const int Wide = 640, High = 360, W = 87, A = 65, S = 83, D = 68, Jump = 32, Shot = 1;
    private const double Eyes = 1.6, Steps = 16;
    private static readonly HashSet<int> down = new HashSet<int>();
    private static readonly Queue<double[]> turns = new Queue<double[]>();
    private static readonly List<double[]> enemies = new List<double[]>(), things = new List<double[]>();
    private static string scene, kind;
    private static double x, y, head, tilt, pictureAt, worldAt, health, stuck, walked, firstShot, firstTake;
    private static int shots, hits, taken, used;
    private static bool prompted;

    private static void Press(List<ushort> keys, bool on)
    {
        foreach (ushort key in keys)
        {
            if (!on) { down.Remove(key); continue; }
            down.Add(key);
            if (leftAt >= 0 && Clock.Now > leftAt + 3) after++;
            if (key == Shot) Shoot();
            if (key == 69 && prompted) { used++; prompted = false; things.RemoveAll(delegate(double[] one) { return one[2] == 2; }); }
        }
    }

    private static void Shoot()
    {
        shots++;
        if (firstShot < 0) firstShot = Clock.Now;
        foreach (double[] one in enemies.ToArray())
        {
            double far = Far(one), off = Math.IEEERemainder(Math.Atan2(one[0] - x, one[1] - y) - head, 2 * Math.PI);
            if (Math.Abs(off) * far < 0.45) { hits++; if (scene != "behindwall" && scene != "teach" && scene != "moved" && !leaves) enemies.Remove(one); return; }
        }
    }

    private static double Far(double[] one) { return Math.Sqrt((one[0] - x) * (one[0] - x) + (one[1] - y) * (one[1] - y)); }

    private static bool Solid(double px, double py)
    {
        if (Math.Abs(px) > 40 || Math.Abs(py) > 40) return true;
        if (scene == "behindwall") return Math.Abs(px) < 1.3 && py > 5 && py < 5.6;
        return scene == "itemwall" && px > 2 && px < 2.6 && Math.Abs(py - 3) < 1.1;
    }

    // Time goes on, and so does the world.
    private static void Pass(int time)
    {
        Clock.Now += time;
        foreach (Late one in soon.ToArray()) if (one.At <= Clock.Now) { soon.Remove(one); Press(one.Keys, true); if (one.Who == null) Press(one.Keys, false); }
        // The play is left right when a press is on its way.
        if (leaves && leftAt < 0 && (kind == "hold" || Clock.Now > 1500) && soon.Exists(delegate(Late one) { return kind == "key" ? one.Keys.Contains('F') : kind == "hold" ? one.Who == Weapon : one.Who == null; }))
        {
            leftAt = Clock.Now;
            if (scene == "leavequit") game.Quit = "the user stopped it";
            if (scene == "leavemenu") game.Tell("away: a menu");
        }
        if (scene == "leavemenu" && leftAt >= 0 && Clock.Now > leftAt + 300 && game != null) game.Quit = "the menu stayed";
        if (scene == "moved" && Clock.Now > 1000) { placeX = -700; placeY = -45; }
        while (turns.Count > 0 && turns.Peek()[0] <= Clock.Now) { double[] turn = turns.Dequeue(); head += turn[1]; tilt = Math.Max(-1.4, Math.Min(1.4, tilt - turn[2])); }
        if (Clock.Now - worldAt < Steps) return;
        worldAt = Clock.Now;
        if (scene.StartsWith("arena")) { Arena(); pictureAt = Clock.Now; return; }
        double across = (down.Contains(D) ? 1 : 0) - (down.Contains(A) ? 1 : 0), along = (down.Contains(W) ? 1 : 0) - (down.Contains(S) ? 1 : 0), by = 0.004 * Steps;
        double nx = x + by * (across * Math.Cos(head) + along * Math.Sin(head)), ny = y + by * (along * Math.Cos(head) - across * Math.Sin(head));
        if (across != 0 || along != 0) { if (Solid(nx, ny)) stuck += Steps; else { walked += by; x = nx; y = ny; } }
        foreach (double[] one in things.ToArray()) if (one[2] == 0 && Far(one) < 0.7)
        {
            things.Remove(one); taken++;
            if (firstTake < 0) firstTake = Clock.Now;
            if (game != null) game.Gain(1, 100);
        }
        // Somebody behind hurts it again and again.
        if (scene == "hurt" && Clock.Now > 2500 && Clock.Now % 1000 < Steps && enemies.Count > 0) health = Math.Max(0.2, health - 0.06);
        prompted = scene == "prompt" && things.Exists(delegate(double[] one) { return one[2] == 2 && Far(one) < 2.5; });
        // What the loop is asked by the part that reads the screen: here a prompt is there, and its key is pressed.
        if (prompted && Clock.Now % 400 < Steps && game != null && game.Around != null) game.Around(new Dictionary<string, object> { { "use", new Dictionary<string, object> { { "keys", new object[] { "E" } }, { "ms", 90 } } } });
        pictureAt = Clock.Now;
    }

    // ---- A fight seen from the side: the own figure is blue, the other one is red, and both have gray arms and legs ----

    private static double ownX = 180, ownY = 250, ownVY, ownVX, foeX = 430, foeY = 250, foeVX, foeVY;
    private static int flung, ways;
    private static double lastWalk;
    private static readonly int[] Fists = { 75, 90, 88, 67 };
    private static double strikeAt = -1e9;

    private static void Arena()
    {
        double walk = (down.Contains(D) ? 1 : 0) - (down.Contains(A) ? 1 : 0);
        ownVX = walk * 0.16;
        // How often it sets out in a direction
        if (walk != lastWalk && walk != 0) ways++;
        lastWalk = walk;
        if (down.Contains(W) && ownY >= 250) ownVY = -0.5;
        bool kit = scene == "arenakit", strikes = Array.Exists(Fists, down.Contains) && Clock.Now - strikeAt > (kit ? 150 : 400);
        if (strikes)
        {
            strikeAt = Clock.Now; shots++;
            if (Math.Abs(foeX - ownX) < 50 && Math.Abs(foeY - ownY) < 45) { flung++; foeVX = (foeX >= ownX ? 1 : -1) * 0.75; foeVY = -0.3; }
        }
        // Both look the same here, and only the names that are read over them tell them apart. They come late, as from reading.
        if (scene.StartsWith("arenanames") && Clock.Now % 600 < Steps && game != null && game.Around != null)
        {
            Func<string, int, double, double, Dictionary<string, object>> tag = delegate(string name, int sort, double px, double py) { return new Dictionary<string, object> { { "name", name }, { "kind", sort }, { "x", (px - 20) / Wide }, { "y", (py - 42) / High }, { "width", 40.0 / Wide }, { "height", 12.0 / High }, { "age", 120 } }; };
            double late = 120;
            game.Around(new Dictionary<string, object> { { "names", new object[] { tag("me", 2, ownX - ownVX * late, ownY), tag("them", 0, foeX - foeVX * late, foeY) } } });
        }
        // It stands still until somebody hits it, and walks about in the other scene.
        if (Math.Abs(foeVX) < 0.12) foeVX = scene == "arenawalks" || kit || scene == "arenanames" ? Math.Sin(Clock.Now / 1300) * 0.1 : 0; else foeVX *= 0.95;
        ownX = Math.Max(40, Math.Min(600, ownX + ownVX * Steps)); foeX = Math.Max(40, Math.Min(600, foeX + foeVX * Steps));
        // Who is pushed out at the side comes back in the middle.
        if ((kit || scene == "arenawalks" || scene.StartsWith("arenanames")) && (foeX < 60 || foeX > 580)) { foeX = ownX > 320 ? 200 : 440; foeVX = 0; }
        ownY += ownVY * Steps; foeY += foeVY * Steps;
        if (ownY < 250) ownVY += 0.0016 * Steps; else { ownY = 250; ownVY = 0; }
        if (foeY < 250) foeVY += 0.0016 * Steps; else { foeY = 250; foeVY = 0; }
    }

    private static void DrawArena(Bitmap image, Point from, Size size)
    {
        using (Graphics on = Graphics.FromImage(image))
        {
            on.Clear(Color.FromArgb(150, 180, 210));
            on.TranslateTransform(-from.X, -from.Y);
            on.FillRectangle(Brushes.SaddleBrown, 20, 275, 600, 60);
            foreach (bool own in new[] { true, false })
            {
                float px = (float)(own ? ownX : foeX), py = (float)(own ? ownY : foeY);
                on.FillRectangle(Brushes.Gray, px - 11, py - 25, 22, 50);
                on.FillRectangle(own || scene.StartsWith("arenanames") ? Brushes.Blue : Brushes.Red, px - 11, py - 12, 22, 20);
            }
        }
    }

    private static int Gray(double value) { int v = (int)Math.Max(0, Math.Min(255, value)); return v << 16 | v << 8 | v; }

    private static void Grab(Graphics reader, Bitmap image, Point from, Size size)
    {
        if (scene.StartsWith("arena")) { DrawArena(image, from, size); return; }
        double focal = Wide / 2.0, level = High / 2.0 + Math.Tan(tilt) * focal;
        var points = new int[size.Width * size.Height];
        // Beside the window there is something else.
        from = new Point(from.X - placeX, from.Y - placeY);
        if (from.X < 0 || from.Y < 0 || from.X + size.Width > Wide || from.Y + size.Height > High) { using (Graphics empty = Graphics.FromImage(image)) empty.Clear(Color.DarkGreen); return; }
        var depth = new double[Wide];
        for (int i = 0; i < size.Width; i++)
        {
            int column = i + from.X;
            // Two points are as good as one here, and four times as fast.
            if (i % 2 == 1) { for (int j = 0; j < size.Height; j++) points[j * size.Width + i] = points[j * size.Width + i - 1]; depth[column] = depth[column - 1]; continue; }
            double side = Math.Atan((column + 0.5 - Wide / 2.0) / focal), dx = Math.Sin(head + side), dy = Math.Cos(head + side), far = 0.05;
            while (far < 60 && !Solid(x + dx * far, y + dy * far)) far += far < 10 ? 0.05 : 0.4;
            double flat = far * Math.Cos(side), spot = x + dx * far + y + dy * far, tall = scene == "behindwall" && far < 30 || scene == "itemwall" && far < 20 ? 1.2 : 4;
            depth[column] = flat;
            for (int j = 0; j < size.Height; j++)
            {
                if (j % 2 == 1) { points[j * size.Width + i] = points[(j - 1) * size.Width + i]; continue; }
                double up = (level - (j + from.Y) - 0.5) / focal, high = Eyes + up * flat, value;
                if (high > tall) value = 190 + 10 * Math.Sin((head + side) * 9) + 8 * Math.Sin(up * 11);
                else if (high < 0) { double near = Eyes / -up / Math.Cos(side), px = x + dx * near, py = y + dy * near; value = 90 + (near > 25 ? 0 : 24 * Math.Sin(px * 2.1) * Math.Cos(py * 1.7) + 12 * Math.Sin(px * 5 + py * 4)); }
                else value = 130 + 30 * Math.Sin(spot * 3) + 20 * Math.Sin(high * 6 + spot);
                points[j * size.Width + i] = Gray(value);
            }
        }
        // Enemies are red and as tall as a person. Things lie on the ground.
        foreach (double[] one in enemies) Stand(points, from, size, depth, level, focal, one, 0.7, 0, 1.8, 0xE02020);
        foreach (double[] one in things) Stand(points, from, size, depth, level, focal, one, 0.5, 0, 0.5, one[2] == 1 ? 0x2060F0 : one[2] == 2 ? 0x909090 : 0xF0C020);
        // The bar for the health, and a hand that never turns
        for (int j = 0; j < size.Height; j++) for (int i = 0; i < size.Width; i++)
        {
            int px = i + from.X, py = j + from.Y;
            if (py >= 340 && py < 348 && px >= 20 && px < 180) points[j * size.Width + i] = px < 20 + 160 * health ? 0x30C040 : 0x202020;
            else if (py > 270 && px > 430 && px < 540) points[j * size.Width + i] = Gray(60 + (px / 9 + py / 7) % 5 * 9);
        }
        BitmapData data = image.LockBits(new Rectangle(Point.Empty, size), ImageLockMode.WriteOnly, PixelFormat.Format32bppRgb);
        try { for (int j = 0; j < size.Height; j++) Marshal.Copy(points, j * size.Width, new IntPtr(data.Scan0.ToInt64() + j * data.Stride), size.Width); } finally { image.UnlockBits(data); }
    }

    private static void Stand(int[] points, Point from, Size size, double[] depth, double level, double focal, double[] one, double wide, double low, double high, int color)
    {
        double ahead = (one[0] - x) * Math.Sin(head) + (one[1] - y) * Math.Cos(head), side = (one[0] - x) * Math.Cos(head) - (one[1] - y) * Math.Sin(head);
        if (ahead < 0.2) return;
        int left = (int)(Wide / 2.0 + (side - wide / 2) / ahead * focal), right = (int)(Wide / 2.0 + (side + wide / 2) / ahead * focal), top = (int)(level - (high - Eyes) / ahead * focal), bottom = (int)(level - (low - Eyes) / ahead * focal);
        for (int i = Math.Max(left, from.X); i < Math.Min(right, from.X + size.Width); i++) for (int j = Math.Max(top, from.Y); j < Math.Min(bottom, from.Y + size.Height); j++)
        {
            // Only what is lower than the wall is behind it.
            if (depth[i] < ahead && (level - j) / focal * depth[i] + Eyes < (scene == "behindwall" || scene == "itemwall" ? 1.2 : 4)) continue;
            points[(j - from.Y) * size.Width + i - from.X] = color;
        }
    }

    private static void Main(string[] args)
    {
        scene = args[0];
        int time = int.Parse(args[1]);
        var json = new JavaScriptSerializer();
        if (scene.StartsWith("leave")) { leaves = true; kind = args[2]; args = new[] { scene, args[1] }; }
        x = y = head = tilt = stuck = walked = 0; health = 1; firstShot = firstTake = -1;
        if (scene == "behindwall") enemies.Add(new[] { 0.3, 14.0 });
        if (scene == "hurt") enemies.Add(new[] { 0.5, -9.0 });
        // Somebody far ahead, and things on the way there
        if (scene == "teach") { enemies.Add(new[] { 0.0, 36.0 }); for (int i = 0; i < 5; i++) { things.Add(new[] { 0.1, 5.0 + 4 * i, 0 }); things.Add(new[] { 2.5, 4.0 + 4 * i, 1 }); } }
        if (scene == "items" || scene == "fight" || scene == "danger") { things.Add(new[] { 4.0, 5.0, 0 }); things.Add(new[] { -3.0, 9.0, 0 }); things.Add(new[] { 2.0, 7.0, 1 }); }
        if (leaves || scene == "moved" || scene == "resized") enemies.Add(new[] { 3.0, 9.0 });
        if (scene == "fight") enemies.Add(new[] { -3.0, 8.0 });
        if (scene == "itemwall") things.Add(new[] { 6.0, 7.0, 0 });
        if (scene == "prompt") { things.Add(new[] { 0.0, 9.0, 0 }); things.Add(new[] { 1.2, 4.5, 2 }); }
        bool shoots = scene != "behindwall" && scene != "teach";
        var request = new Dictionary<string, object> {
            { "generation", 1 }, { "foreground", "1" }, { "display", "" }, { "how", "camera" }, { "fire", shoots ? "tap" : "none" }, { "duration", time }, { "idle", 0 }, { "cooldownMs", 120 },
            { "up", new object[] { "W" } }, { "down", new object[] { "S" } }, { "left", new object[] { "A" } }, { "right", new object[] { "D" } }, { "act", new object[] { "Space" } },
            { "targets", new object[] { new Dictionary<string, object> { { "kind", 0 }, { "color", "#E02020" } } } },
            { "view", new Dictionary<string, object> { { "x", 0.8 }, { "y", 0.8 }, { "lag", 46 }, { "wide", 1 }, { "width", Wide }, { "height", High } } },
            { "health", new Dictionary<string, object> { { "x", 20 }, { "y", 344 }, { "toX", 179 }, { "toY", 344 } } },
        };
        if (scene.StartsWith("arena"))
        {
            foreach (string name in new[] { "view", "health" }) request.Remove(name);
            request["how"] = "keys"; request["act"] = new object[0]; request["fire"] = "tap"; request["fireKeys"] = new object[] { "K" }; request["moving"] = true; request["side"] = true;
            Func<int, int, int, string, Dictionary<string, object>> at = delegate(int sort, int px, int py, string more) { var one = new Dictionary<string, object> { { "kind", sort }, { "atX", px }, { "atY", py } }; if (more != null) one[more] = true; return one; };
            // arenaspot: as it was before, when only the place counted.
            request["targets"] = new object[] { at(0, 430, 248, scene == "arenaspot" ? null : "pick"), at(2, 180, 248, null) };
            // Only keys that are known by what they do, and no ordinary attack
            if (scene == "arenakit")
            {
                request["fire"] = "none";
                Func<string, string, int, Dictionary<string, object>> able = delegate(string name, string when, int flag) { return new Dictionary<string, object> { { "name", name }, { "when", when }, { "every", 0 }, { "steps", new object[] { new object[] { flag, 50 } } } }; };
                request["abilities"] = new Dictionary<string, object> { { "buttons", new object[] { new object[] { "Z" }, new object[] { "X" }, new object[] { "C" } } }, { "list", new object[] { able("Z", "danger", Actor.Button), able("X", "close", Actor.Button * 2), able("C", "close", Actor.Button * 4) } } };
            }
            if (scene.StartsWith("arenanames")) request["targets"] = new object[] { new Dictionary<string, object> { { "kind", 0 }, { "name", "them" } }, new Dictionary<string, object> { { "kind", 2 }, { "name", "me" } } };
        }
        if (!shoots) request["style"] = new Dictionary<string, object> { { "close", 1 } };
        if (leaves && kind == "key") request["fireKeys"] = new object[] { "F" };
        if (leaves && kind == "hold") request["fire"] = "hold";
        if (args.Length > 2) request["finds"] = json.DeserializeObject(args[2]);
        if (args.Length > 3) request["pickUp"] = args[3];
        var played = new Dictionary<string, object>();
        string ended = "", error = null;
        try { var over = json.Deserialize<Dictionary<string, object>>(json.Serialize(PlayFor(request))); ended = (string)over["ended"]; played = (Dictionary<string, object>)over["played"]; }
        catch (Exception wrong) { error = wrong.ToString(); }
        // Whatever was still on its way arrives now.
        if (leaves) for (int i = 0; i < 50; i++) Pass(2);
        var learned = played.ContainsKey("learned") && played["learned"] != null ? (Dictionary<string, object>)played["learned"] : new Dictionary<string, object>();
        Func<Dictionary<string, object>, string, object> of = delegate(Dictionary<string, object> from, string name) { return from.ContainsKey(name) ? from[name] : null; };
        Console.WriteLine(json.Serialize(new { scene = scene, error = error, ended = ended, x = Math.Round(x, 1), y = Math.Round(y, 1), head = Math.Round(head, 2), walked = Math.Round(walked, 1), stuck = stuck, shots = shots, hits = hits, firstShot = firstShot, taken = taken, firstTake = firstTake, used = used, leftAt = leftAt, after = after, health = of(played, "health"), inside = of(learned, "inside"), began = of(learned, "began"), left = down.Count,
            flung = flung, ways = ways, landed = of(played, "landed"), hurtBy = of(played, "taken"), fought = of(played, "foughtSeconds"), keysDo = of(played, "keysDo"), colors = of(learned, "colors"), gotStuck = of(played, "gotStuck"), gotFree = of(played, "gotFree"), finds = of(learned, "finds"), headway = of(learned, "headway"), turning = of(learned, "turning") }));
    }
}
