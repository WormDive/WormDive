using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;

// Route.cs with a made-up Windows and a made-up time around it, and two tiny worlds to walk in: one seen through the eyes of the player, with
// walls, a floor, and a hand in the picture, and one seen from the side. Nothing here looks at the real screen or touches the real mouse and keyboard.
internal sealed class Pilot
{
    public enum Way { Camera, Cursor, Keys }
    public enum Fire { None, Tap, Hold }
    public struct Course { public double X, Y, W, H, VX, VY; }
}
internal sealed class PlayStyle { }

internal static class World
{
    public const int Wide = 640, High = 360;
    public static string Map;
    public static double Time, Delay, Rate, Lens, X, Y, Z, Up, Yaw, Pitch, Turned, MostTurn;
    public static int Upside, Seed, Frame;
    public static bool Side, Scrolls, Paused, Cursor;
    public static readonly HashSet<int> Down = new HashSet<int>();
    public static double[] Shown;
    private static readonly List<double[]> history = new List<double[]>();
    private static readonly byte[] noise = Noise();
    private static string[] rows;
    public static Action At;

    public static void Begin(string map, double x, double y, double yaw)
    {
        Map = map; rows = map.Split('/'); Time = 0; Delay = 50; Rate = 0.002; Lens = 1; X = x; Y = y; Z = Up = 0; Yaw = yaw; Pitch = 0; Turned = MostTurn = 0; Upside = 1; Seed = 0; Frame = 0;
        Side = Scrolls = Paused = Cursor = false; Down.Clear(); history.Clear(); At = null; Shown = State();
    }

    public static void Now() { Shown = State(); }
    private static byte[] Noise() { var all = new byte[65536]; new Random(3).NextBytes(all); return all; }
    private static double[] State() { return new[] { Time, X, Y, Z, Yaw, Pitch, Seed, Frame++ }; }

    // . free, # wall, o a box that one can jump over
    private static char Of(double x, double y) { int row = (int)Math.Floor(y), column = (int)Math.Floor(x); return row < 0 || row >= rows.Length || column < 0 || column >= rows[row].Length ? '#' : rows[row][column]; }
    private static bool Free(double x, double y)
    {
        foreach (double a in new[] { -0.2, 0.2 }) foreach (double b in new[] { -0.2, 0.2 }) { char at = Of(x + a, y + b); if (at == '#' || at == 'o' && Z < 0.35) return false; }
        return true;
    }

    public static void Turn(int dx, int dy)
    {
        if (Paused) return;
        double by = dx * Rate; Yaw += by; Turned += Math.Abs(by); MostTurn = Math.Max(MostTurn, Math.Abs(by)); Pitch = Math.Max(-1.3, Math.Min(1.3, Pitch - dy * Rate * Upside));
    }

    public static void Pass(double until)
    {
        while (Time < until)
        {
            Time += 2;
            if (At != null) At();
            if (!Paused)
            {
                double ahead = (Down.Contains('W') ? 1 : 0) - (Down.Contains('S') ? 1 : 0), aside = (Down.Contains('D') ? 1 : 0) - (Down.Contains('A') ? 1 : 0), pace = 0.0045 * 2, size = Math.Max(1, Math.Sqrt(ahead * ahead + aside * aside));
                double dx, dy;
                if (Side) { dx = aside * pace; dy = 0; }
                else { dx = (Math.Cos(Yaw) * ahead - Math.Sin(Yaw) * aside) * pace / size; dy = (Math.Sin(Yaw) * ahead + Math.Cos(Yaw) * aside) * pace / size; }
                if (Free(X + dx, Y)) X += dx;
                if (Free(X, Y + dy)) Y += dy;
                double ground = Of(X - 0.2, Y) == 'o' || Of(X + 0.2, Y) == 'o' || Of(X, Y - 0.2) == 'o' || Of(X, Y + 0.2) == 'o' ? 0.4 : 0;
                if (Z <= ground && Down.Contains(' ')) Up = 0.0042;
                Z += Up * 2; Up -= 0.000014 * 2;
                if (Z <= ground && Up <= 0) { Z = ground; Up = 0; }
            }
            if (Time % 16 == 0 && !Paused) history.Add(State());
            while (history.Count > 0 && history[0][0] <= Time - Delay) { Shown = history[0]; history.RemoveAt(0); }
        }
    }

    private static int Dot(double u, double v, int kind)
    {
        // Large and small patches, as most walls have
        int a = (int)Math.Floor(u * 3), b = (int)Math.Floor(v * 3), c = (int)Math.Floor(u * 11), d = (int)Math.Floor(v * 11);
        return noise[a * 71 + b * 1237 + kind * 7919 & 65535] * 3 / 5 + noise[c * 131 + d * 2221 + kind * 104729 & 65535] * 2 / 5;
    }

    public static void Draw(double[] state, int[] points)
    {
        if (Side) { DrawSide(state, points); return; }
        double x = state[1], y = state[2], eye = 0.5 + state[3], yaw = state[4], half = Wide / 2.0, focal = Lens * half, tilt = Math.Tan(state[5]);
        int seed = (int)state[6];
        System.Threading.Tasks.Parallel.For(0, Wide, delegate(int column)
        {
            double side = (column + 0.5 - half) / focal, dx = Math.Cos(yaw) - Math.Sin(yaw) * side, dy = Math.Sin(yaw) + Math.Cos(yaw) * side;
            // Each square that the ray goes through, until a wall: where a box begins and ends, and where the wall is
            double near = 0, box = -1, boxU = 0, wall = 60, wallU = 0;
            int cellX = (int)Math.Floor(x), cellY = (int)Math.Floor(y), stepX = dx > 0 ? 1 : -1, stepY = dy > 0 ? 1 : -1;
            double nextX = dx == 0 ? 1e9 : ((dx > 0 ? cellX + 1 : cellX) - x) / dx, nextY = dy == 0 ? 1e9 : ((dy > 0 ? cellY + 1 : cellY) - y) / dy, perX = Math.Abs(1 / dx), perY = Math.Abs(1 / dy);
            for (int i = 0; i < 60; i++)
            {
                bool across = nextX < nextY;
                near = across ? nextX : nextY;
                if (across) { cellX += stepX; nextX += perX; } else { cellY += stepY; nextY += perY; }
                char at = Of(cellX + 0.5, cellY + 0.5);
                double u = across ? y + near * dy + cellX * 5 : x + near * dx + cellY * 9;
                if (at == 'o' && box < 0) { box = near; boxU = u; }
                if (at == '#') { wall = near; wallU = u; break; }
            }
            double lower = 0;
            for (int row = 0; row < High; row++)
            {
                double down = (row + 0.5 - High / 2.0) / focal - tilt, far = wall, v = eye - down * wall;
                int gray;
                if (v >= 0 && v <= 1.3) gray = 40 + Dot(wallU, v, 1 + seed) * 3 / 5;
                else { far = down > 0 ? eye / down : (eye - 1.3) / down; gray = (down > 0 ? 20 : 90) + Dot(x + dx * far, y + dy * far, (down > 0 ? 2 : 3) + seed) / 2; }
                if (box > 0 && box < far) { double at = eye - down * box; if (at >= 0 && at < 0.4) gray = 120 + Dot(boxU, at, 4 + seed) / 2; }
                lower = gray;
                // A mark in the middle, and a hand that moves a little
                int mx = column - Wide / 2, my = row - High / 2;
                if (Math.Abs(mx) < 2 && Math.Abs(my) < 7 || Math.Abs(my) < 2 && Math.Abs(mx) < 7) lower = 255;
                double hand = 6 * Math.Sin(state[0] / 120);
                if (column > 420 && column < 520 && row > 290 + hand) lower = 60 + (row - (int)hand + column) % 24 * 4;
                points[row * Wide + column] = (int)lower * 0x10101;
            }
        });
    }

    private static void DrawSide(double[] state, int[] points)
    {
        double from = Scrolls ? state[1] - 8 : 0, size = Wide / 16.0;
        for (int row = 0; row < High; row++) for (int column = 0; column < Wide; column++)
        {
            double x = column / size + from, up = (300 - row) / size;
            char at = Of(x, Y);
            int gray = up < 0 ? 60 + Dot(x, up, 5) / 3 : at == '#' || at == 'o' && up < 0.4 * 2 ? 30 + Dot(x, up, 6) / 3 : 170 + Dot(x / 3, up / 3, 7) / 4;
            points[row * Wide + column] = gray * 0x10101;
        }
        // A figure whose legs move, also when it does not get on
        int left = (int)((state[1] - from - 0.3) * size), feet = (int)(300 - state[3] * 2 * size), swing = (int)state[7] / 6 % 2 * 6;
        for (int row = feet - 44; row < feet; row++) for (int column = left; column < left + 24; column++)
            if (row >= 0 && column >= 0 && column < Wide && (row < feet - 14 || (column - left + swing) % 12 < 6)) points[row * Wide + column] = row < feet - 30 ? 0xe0e0e0 : 0x101010;
    }
}

internal static partial class Desktop
{
    private static class Clock { public static TimeSpan Elapsed { get { return TimeSpan.FromTicks((long)(World.Time * 10000)); } } public static long ElapsedMilliseconds { get { return (long)World.Time; } } }
    // Waiting takes no time here.
    private static class Monitor { public static void Wait(object on, int time) { World.Pass(World.Time + Math.Max(2, time)); } }

    private static readonly object Queue = new object();
    private static readonly IntPtr GameWindow = new IntPtr(100), Other = new IntPtr(200);
    private static Rectangle Whole = new Rectangle(100, 50, 800, 450), Inside = new Rectangle(160, 90, World.Wide, World.High);
    private static int generation = 1, refuse = -1;
    private static bool armed = true;
    private static uint appProcess = 7;
    private static long lastHumanInput = long.MinValue, forgiven = long.MinValue;
    private static IntPtr front = GameWindow;
    private static int presses;
    private static readonly List<string> log = new List<string>();

    [StructLayout(LayoutKind.Sequential)] private struct Rect { public int left, top, right, bottom; }
    private struct Input { public ushort Key; public bool Up; public int X, Y; }
    private sealed class Place { public Rectangle Bounds; }
    private sealed class Rule
    {
        public string When, Do; public Rectangle Area; public Color Wanted; public int Tolerance, Cooldown, Hold, Fired, Speed; public double Share; public bool AtMatch, Down, Stays; public Point Target;
        public List<ushort> Keys = new List<ushort>(); public long Next, Release; public Bitmap Image; public Graphics Reader;
    }
    private static double Instant { get { return World.Time; } }
    private static List<Rule> RulesOf(Dictionary<string, object> request, Rectangle bounds, IntPtr window) { return null; }
    private static string Pressable(Point at) { return null; }
    private static Color ColorAt(Point at) { return Color.Black; }
    private static IntPtr WindowFromPoint(Point at) { return front; }
    private static IntPtr GetAncestor(IntPtr window, uint flags) { return window; }
    private static int Int(Dictionary<string, object> from, string name) { return Convert.ToInt32(from[name]); }
    private static double Number(Dictionary<string, object> from, string name) { return from.ContainsKey(name) && from[name] != null ? Convert.ToDouble(from[name], CultureInfo.InvariantCulture) : 0; }
    private static List<ushort> KeysOf(Dictionary<string, object> from, string name) { var keys = new List<ushort>(); if (from.ContainsKey(name) && from[name] != null) foreach (object one in (System.Collections.IEnumerable)from[name]) keys.Add((string)one == "Space" ? (ushort)32 : (string)one == "Shift" ? (ushort)16 : (ushort)((string)one)[0]); return keys; }
    private static Place Display(string name) { return new Place { Bounds = Whole }; }
    private static void CheckLayout(Dictionary<string, object> request, Rectangle bounds) { }
    private static bool Protected(Dictionary<string, object> request, IntPtr window) { return false; }
    private static Point PointAt(Rectangle bounds, Dictionary<string, object> from, string x, string y) { return new Point(bounds.X + (int)Math.Round((bounds.Width - 1) * Int(from, x) / 1000.0), bounds.Y + (int)Math.Round((bounds.Height - 1) * Int(from, y) / 1000.0)); }
    private static IntPtr GetForegroundWindow() { return front; }
    private static uint GetWindowThreadProcessId(IntPtr window, out uint process) { process = 9; return 1; }
    private static bool GetClientRect(IntPtr window, out Rect area) { area = new Rect { right = Inside.Width, bottom = Inside.Height }; return true; }
    private static bool ClientToScreen(IntPtr window, ref Point at) { at = Inside.Location; return true; }
    private static bool CursorShown() { return World.Cursor; }
    private static bool Held(int key) { return false; }
    private static uint timeBeginPeriod(uint period) { return 0; }
    private static uint timeEndPeriod(uint period) { return 0; }
    private static void CheckControl(int version)
    {
        if (!armed || version != generation) throw new InvalidOperationException("Desktop control was stopped.");
        if (UserHasIt()) throw new InvalidOperationException("Paused for user input.");
    }
    private static Input Mouse(int x, int y, int data, uint flags) { return new Input { X = x, Y = y }; }
    private static void Send(params Input[] all)
    {
        foreach (Input one in all)
        {
            if (one.Key == 0) { World.Turn(one.X, one.Y); continue; }
            if (one.Up && refuse > 0 && refuse-- > 0) throw new InvalidOperationException("Windows rejected the input.");
            if (one.Up) World.Down.Remove(one.Key); else { World.Down.Add(one.Key); presses++; }
            log.Add((one.Up ? "-" : "+") + (char)one.Key + "@" + World.Time);
        }
    }
    private static void Push(Rule rule, bool down) { rule.Down = false; if (!down) { Fingers.Up(rule); return; } Fingers.Down(rule, rule.Keys, !rule.Stays); rule.Down = true; }
    private static void Drop(Rule rule) { rule.Down = false; Fingers.Up(rule, true); }
    private static bool OnDisplays(Rectangle place) { return Whole.Contains(place); }
    // How often it looked beside the window after that had been moved
    private static int beside;
    private static int Strokes(List<Fingers.Stroke> all)
    {
        int taken = 0;
        foreach (Fingers.Stroke one in all) try { Send(new Input { Key = (ushort)one.Key, Up = !one.Down }); taken++; } catch (InvalidOperationException) { break; }
        return taken;
    }
    private static bool Fresh(Rectangle area, double last, out double shown) { shown = World.Time; bool is_new = World.Shown[7] != seen; seen = World.Shown[7]; return is_new; }
    private static double seen = -1;
    private static void Grab(Graphics reader, Bitmap image, Point from, Size size)
    {
        if (reader != null && from != Inside.Location && World.Time > 850) beside++;
        var points = new int[World.Wide * World.High];
        World.Draw(World.Shown, points);
        BitmapData data = image.LockBits(new Rectangle(0, 0, World.Wide, World.High), ImageLockMode.WriteOnly, PixelFormat.Format32bppRgb);
        for (int y = 0; y < World.High; y++) Marshal.Copy(points, y * World.Wide, new IntPtr(data.Scan0.ToInt64() + (long)y * data.Stride), World.Wide);
        image.UnlockBits(data);
    }

    // What the AI had: a smaller JPEG of the whole display
    private static string Picture()
    {
        using (var window = new Bitmap(World.Wide, World.High, PixelFormat.Format32bppRgb)) using (var all = new Bitmap(600, 338, PixelFormat.Format24bppRgb)) using (Graphics output = Graphics.FromImage(all)) using (var memory = new MemoryStream())
        {
            Grab(null, window, Point.Empty, window.Size);
            output.Clear(Color.DimGray);
            output.DrawImage(window, new RectangleF((Inside.X - Whole.X) * 0.75f, (Inside.Y - Whole.Y) * 0.75f, Inside.Width * 0.75f, Inside.Height * 0.75f));
            all.Save(memory, ImageFormat.Jpeg);
            return Convert.ToBase64String(memory.ToArray());
        }
    }

    // Where something in the world is in the picture of the AI
    private static string At(double x, double y, double up)
    {
        double dx = x - World.X, dy = y - World.Y, ahead = dx * Math.Cos(World.Yaw) + dy * Math.Sin(World.Yaw), side = -dx * Math.Sin(World.Yaw) + dy * Math.Cos(World.Yaw), focal = World.Lens * World.Wide / 2;
        double px = Inside.X + World.Wide / 2 + focal * side / ahead, py = Inside.Y + World.High / 2 + focal * ((0.5 - up) / ahead + Math.Tan(World.Pitch));
        return "toX:" + (int)Math.Round((px - Whole.X) * 1000 / (Whole.Width - 1)) + ",toY:" + (int)Math.Round((py - Whole.Y) * 1000 / (Whole.Height - 1));
    }

    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 50000000 };
    private static object Walk(string how, string steps, string picture, string view = null)
    {
        armed = true; generation = 1; front = GameWindow; lastHumanInput = long.MinValue; seen = -1; presses = 0; log.Clear(); game = null;
        var request = (Dictionary<string, object>)Json.DeserializeObject("{generation:1,foreground:'100',display:'a',bounds:{},protectedWindows:[],how:'" + how + "',keys:{up:['W'],down:['S'],left:['A'],right:['D'],jump:['Space']},steps:[" + steps + "]" + (view == null ? "" : ",view:" + view) + "}");
        request["picture"] = picture;
        object result; string error = null;
        try { result = WalkRoute(request); } catch (InvalidOperationException problem) { result = null; error = problem.Message; }
        for (int i = 0; i < 300 && Fingers.Left > 0; i++) System.Threading.Thread.Sleep(10);
        refuse = -1;
        return new { result = result, error = error, down = World.Down.Count, playing = game != null, x = Math.Round(World.X, 2), y = Math.Round(World.Y, 2), yaw = Math.Round(World.Yaw / Math.PI * 180, 1), pitch = Math.Round(World.Pitch / Math.PI * 180, 1), turned = Math.Round(World.Turned / Math.PI * 180, 1), jerk = Math.Round(World.MostTurn / Math.PI * 180, 1), time = World.Time, presses = presses, log = log.Count < 60 ? string.Join(" ", log) : null };
    }
    private static void Say(string name, object what) { Console.WriteLine(Json.Serialize(new { name = name, what = what })); }

    // A room, a wall with an opening one square wide, and behind it a way that goes to the right
    private const string Opening = "##############/#......#.....#/#......#.....#/#............#/#......#.....#/#......#.....#/#......#.....#/#......#.....#/#......#.....#/##############";
    private const string Hall = "##########/#........#/#........#/#........#/##########", Box = "############/#....o.....#/#....o.....#/#....o.....#/############", Post = "############/#..........#/#....#.....#/#..........#/#..........#/############";

    private static void Main(string[] only)
    {
        Fingers.Send = Strokes;
        string part = only[0];
        if (part == "opening")
        {
            foreach (double[] one in new[] { new[] { 0.0006, 20, 1, 1 }, new[] { 0.002, 120, 0.75, 1 }, new[] { 0.006, 60, 1.3, -1 } })
            {
                World.Begin(Opening, 2, 6, -0.1); World.Rate = one[0]; World.Delay = one[1]; World.Lens = one[2]; World.Upside = (int)one[3];
                Say("rate " + one[0] + " delay " + one[1] + " lens " + one[2], Walk("camera", "{" + At(7.5, 3.5, 0.5) + ",go:['forward'],ms:5000,until:'near'},{go:['forward'],ms:650},{turn:118,go:['forward'],ms:4000,until:'stuck'}", Picture()));
            }
        }
        if (part == "turn") foreach (double lens in new[] { 0.7, 1 }) foreach (double rate in new[] { 0.003 })
        {
            World.Begin(Opening, 3, 5, 0); World.Lens = lens; World.Rate = rate;
            Say("lens " + lens + " rate " + rate, Walk("camera", "{turn:90,ms:500},{turn:-135,ms:500}", null));
        }
        if (part == "known")
        {
            // The view from another time, and one that is wrong by half
            foreach (double by in new[] { 1, 1.5 }) { World.Begin(Opening, 2, 6, -0.1); Say("known " + by, Walk("camera", "{" + At(7.5, 3.5, 0.5) + ",go:['forward'],ms:5000,until:'near'},{go:['forward'],ms:650}", Picture(), "{x:" + (0.64 * by).ToString(CultureInfo.InvariantCulture) + ",y:0.64,lag:50,wide:1,width:640,height:360}")); }
        }
        if (part == "places")
        {
            // High on the wall, with a mouse that looks up when it goes up, and with one that looks down then. From here it is at 31 degrees to the left and 6 up.
            foreach (int upside in new[] { 1, -1 }) { World.Begin(Opening, 2, 6, 0.1); World.Upside = upside; World.Pitch = -0.25; World.Now(); Say("high " + upside, Walk("camera", "{" + At(7, 3, 1.1) + ",ms:1000}", Picture())); }
            // Both places come from the same picture, and the second one looks different from where the first one is.
            World.Begin(Opening, 2, 2, 0.5); Say("two", Walk("camera", "{" + At(6, 4, 0) + ",go:['forward'],ms:700},{" + At(7, 7.5, 0.6) + ",go:['forward'],ms:3000,until:'near'}", Picture()));
        }
        if (part == "lost")
        {
            World.Begin(Opening, 2, 6, -0.1); string place = At(7.5, 3.5, 0.5);
            // A picture of another place: nothing of it is here.
            World.Seed = 50; World.Pass(100); string picture = Picture(); World.Seed = 0; World.Pass(300);
            Say("never", Walk("camera", "{" + place + ",go:['forward'],ms:1500}", picture));
            World.Begin(Opening, 2, 6, -0.1); picture = Picture();
            World.At = delegate { if (World.Time == 1300) World.Seed = 50; };
            Say("midway", Walk("camera", "{" + place + ",go:['forward'],ms:2200}", picture));
        }
        if (part == "stuck")
        {
            World.Begin(Hall, 7, 2.5, 0); Say("wall", Walk("camera", "{go:['forward'],ms:6000},{go:['back'],ms:500}", null));
            World.Begin(Hall, 2, 2.5, 0); Say("until", Walk("camera", "{go:['forward'],ms:6000,until:'stuck'},{go:['back'],ms:600}", null));
            World.Begin(Hall, 7, 2.5, 0); Say("jumping", Walk("camera", "{go:['forward'],jump:'repeat',ms:6000}", null));
            World.Begin(Hall, 1.5, 2.5, 0); Say("hopping", Walk("camera", "{go:['forward'],jump:'repeat',ms:1500}", null));
            World.Begin(Box, 3, 2.5, 0); Say("box", Walk("camera", "{go:['forward'],ms:2700}", null));
            World.Begin(Post, 3, 2.75, 0); Say("post", Walk("camera", "{go:['forward'],ms:3300}", null));
            World.Begin(Hall, 2, 2.5, 0); World.At = delegate { if (World.Time == 300) World.Paused = true; }; Say("paused", Walk("camera", "{go:['forward'],ms:6000}", null));
            World.Begin(Hall, 1.5, 2.5, 0); Say("free", Walk("camera", "{go:['forward'],ms:1400}", null));
        }
        if (part == "side") foreach (bool scrolls in new[] { false, true })
        {
            string flat = "################################", way = "#..............................#", box = "#.......o......................#", wall = "#.........#....................#";
            string name = scrolls ? "scrolls " : "fixed ";
            World.Begin(flat + "/" + way + "/" + flat, 2, 1.5, 0); World.Side = true; World.Scrolls = scrolls; World.Shown = new double[] { 0, 2, 1.5, 0, 0, 0, 0, 0 }; Say(name + "free", Walk("keys", "{go:['right'],ms:2500},{go:['left'],ms:500}", null));
            World.Begin(flat + "/" + box + "/" + flat, 2, 1.5, 0); World.Side = true; World.Scrolls = scrolls; Say(name + "box", Walk("keys", "{go:['right'],ms:4500}", null));
            World.Begin(flat + "/" + wall + "/" + flat, 2, 1.5, 0); World.Side = true; World.Scrolls = scrolls; Say(name + "wall", Walk("keys", "{go:['right'],ms:8000}", null));
            World.Begin(flat + "/" + wall + "/" + flat, 2, 1.5, 0); World.Side = true; World.Scrolls = scrolls; Say(name + "until", Walk("keys", "{go:['right'],jump:'repeat',ms:8000,until:'stuck'}", null));
        }
        if (part == "ends")
        {
            const string long_way = "{go:['forward'],press:['Shift'],jump:'repeat',ms:900},{go:['forward','left'],press:['Shift'],ms:900}";
            Action<string, Action> end = delegate(string name, Action what) { World.Begin(Hall, 1.5, 2.5, 0); World.At = delegate { if (World.Time == 600) what(); }; Say(name, Walk("camera", long_way, null)); };
            end("whole", delegate { });
            end("quit", delegate { game.Quit = "told to stop"; });
            end("user", delegate { lastHumanInput = DateTime.UtcNow.Ticks; });
            end("stop", delegate { armed = false; });
            end("window", delegate { front = Other; });
            Rectangle stood = Inside;
            end("resized", delegate { Inside.Height -= 20; }); Inside = stood;
            beside = 0; end("moved", delegate { Inside.Offset(-12, 7); }); Inside = stood; Say("beside", new { walk = new { down = 0, playing = false }, count = beside });
            end("menu", delegate { game.Tell("a menu"); });
            end("refused", delegate { refuse = 4; });
            // Another window passes by, and it goes on.
            World.Begin(Hall, 1.5, 2.5, 0); int most = -1;
            World.At = delegate { if (World.Time == 600) front = Other; if (World.Time == 900) most = World.Down.Count; if (World.Time == 1100) front = GameWindow; };
            object rested = Walk("camera", long_way, null);
            Say("passes", new { rested = most, walk = rested });
        }
    }
}
