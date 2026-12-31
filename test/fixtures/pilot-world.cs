using System;
using System.Collections.Generic;
using System.Globalization;

// Made-up games for native/Pilot.cs. They have what makes real ones hard: a picture that is old by the time it is seen, an unknown
// mouse speed, targets that turn around, and a sight in the color of the target. In "flicker", "flickertrack", and "flickerflick" things in the color of
// the target come and go far from the aim. In "zoom" and "zoomtrack" the mouse turns the view by up to a fifth more or less than was
// measured, and that changes. Each line that this prints is one game.
internal static class World
{
    private sealed class Thing { public double X, Y, VX, VY, R, Until = 1e18, Flip; public bool False; }
    private sealed class Shown { public double At; public List<Pilot.Seen> Things; }

    private static readonly CultureInfo Plain = CultureInfo.InvariantCulture;
    private const double Wide = 1600, High = 900, Focal = 800;

    // How long a shot is on its way
    private static double fly;
    private static int seeds = 2;
    private static readonly List<string[]> dials = new List<string[]>();

    private static void Main(string[] args)
    {
        // name=value: one dial of how it plays
        foreach (string arg in args) if (arg.Contains("=")) dials.Add(arg.Split('='));
        foreach (string[] dial in dials) if (dial[0] == "fly") fly = double.Parse(dial[1], Plain);
        foreach (string[] dial in dials) if (dial[0] == "seeds") seeds = int.Parse(dial[1]);
        bool old = args.Length > 0 && args[0] == "old";
        string[] kinds = { "grid", "track", "flick", "sight", "cursor", "flicker", "flickertrack", "flickerflick", "zoom", "zoomtrack" };
        foreach (string kind in kinds)
            foreach (double fps in new double[] { 60, 144, 240 })
                foreach (double delay in new double[] { 12, 30, 60 })
                    foreach (double speed in kind == "cursor" ? new double[] { 1 } : new double[] { 0.0004, 0.002, 0.008 })
                        for (int seed = 0; seed < seeds; seed++) Play(kind, fps, delay, speed, seed, old);
    }

    private static void Play(string kind, double fps, double delay, double speed, int seed, bool old)
    {
        var random = new Random(seed * 77 + 5);
        bool camera = kind != "cursor", hold = kind.Contains("track") || kind == "sight", zooms = kind.StartsWith("zoom"), flickers = kind.StartsWith("flicker");
        double real = speed, nextZoom = 3000, nextFalse = 1500, turned = 0, swung = 0, peak = 0, swings = 0;
        double viewX = 0, viewY = 0, upside = seed % 2 == 1 && camera ? -1 : 1, cursorX = 800, cursorY = 450;
        var things = new List<Thing>();
        int count = kind == "grid" || kind == "flicker" || kind == "zoom" ? 3 : 1;
        for (int i = 0; i < (kind == "cursor" ? 3 : count); i++) things.Add(New(kind, random, things, 0));
        var pilot = new Pilot(camera ? Pilot.Way.Camera : Pilot.Way.Cursor, hold ? Pilot.Fire.Hold : Pilot.Fire.Tap, Wide, 90);
        foreach (string[] dial in dials) pilot.Style.Set(dial[0], double.Parse(dial[1], Plain));
        var screen = new Queue<Shown>();
        var inputs = new Queue<Tuple<double, double, double, int>>();
        // Where a shot goes is decided when it is fired, and it hits what is there when it arrives.
        var flying = new Queue<double[]>();
        double tick = 0, step = 1000 / fps, until = 20000, on = 0, fired = 0, firedOn = 0, nextOld = 0, nextClick = 0;
        int shots = 0, hits = 0, gone = 0;
        bool down = false;
        Shown now = null;
        for (double time = 0; time < until; time += 0.5)
        {
            if (time >= tick)
            {
                tick += step;
                if (zooms && time >= nextZoom) { real = speed * (0.8 + 0.4 * random.NextDouble()); nextZoom = time + 3000; }
                double from = viewX;
                // The game takes the inputs that arrived, then moves, then draws.
                while (inputs.Count > 0 && inputs.Peek().Item1 <= time)
                {
                    var input = inputs.Dequeue();
                    if (camera) { viewX += input.Item2 * real; viewY = Math.Max(-1.5, Math.Min(1.5, viewY - upside * input.Item3 * real)); }
                    else if (input.Item4 != 2 && input.Item4 != 3 && input.Item4 != 1 || input.Item4 == 1) { if (!double.IsNaN(input.Item2)) { cursorX = input.Item2; cursorY = input.Item3; } }
                    if (input.Item4 == 1) { shots++; flying.Enqueue(new[] { time + fly, viewX, viewY, cursorX, cursorY }); }
                    if (input.Item4 == 2) down = true;
                    if (input.Item4 == 3) down = false;
                }
                if (camera && time > 1500)
                {
                    // How often the view turns back again
                    turned += Math.Abs(viewX - from);
                    if (swung == 0) { swung = 1; peak = viewX; }
                    if ((viewX - peak) * swung > 0) peak = viewX;
                    else if ((peak - viewX) * swung > 0.01) { swings++; swung = -swung; peak = viewX; }
                }
                while (flying.Count > 0 && flying.Peek()[0] <= time)
                {
                    double[] shot = flying.Dequeue();
                    for (int i = 0; i < things.Count; i++) if (!things[i].False && Hit(things[i], camera, shot[1], shot[2], shot[3], shot[4])) { hits++; things[i] = New(kind, random, things, time); break; }
                }
                for (int i = 0; i < things.Count; i++)
                {
                    Thing thing = things[i];
                    if (time > thing.Until && thing.False) { things.RemoveAt(i--); continue; }
                    if (time > thing.Until) { gone++; things[i] = New(kind, random, things, time); continue; }
                    thing.X += thing.VX * step / 1000; thing.Y += thing.VY * step / 1000;
                    if (hold && time > thing.Flip) { thing.VX = (random.NextDouble() < 0.5 ? -1 : 1) * (0.25 + 0.45 * random.NextDouble()); thing.Flip = time + 350 + random.Next(900); }
                    if (hold && !thing.False && Math.Abs(thing.X) > 0.9) thing.VX = -Math.Sign(thing.X) * Math.Abs(thing.VX);
                    if (!camera) { if (thing.X < 40 || thing.X > Wide - 40) thing.VX *= -1; if (thing.Y < 40 || thing.Y > High - 40) thing.VY *= -1; }
                }
                if (flickers && time >= nextFalse)
                {
                    // Up to 0.7 to each side of where it looks, and never near
                    double side = (random.NextDouble() < 0.5 ? -1 : 1) * (0.35 + 0.35 * random.NextDouble());
                    things.Add(new Thing { X = viewX + side, Y = viewY + random.NextDouble() * 0.7 - 0.35, R = 0.015 + 0.03 * random.NextDouble(), Until = time + 50 + random.Next(200), Flip = 1e18, False = true });
                    nextFalse = time + 60 + random.Next(240);
                }
                if (hold && time > 1500)
                {
                    bool good = Hit(things[0], camera, viewX, viewY, 0, 0);
                    if (good) on += step;
                    if (down) { fired += step; if (good) firedOn += step; }
                }
                screen.Enqueue(new Shown { At = time + delay, Things = Draw(kind, things, camera, viewX, viewY) });
            }
            if (time % 8 != 0) continue;
            bool isNew = false;
            while (screen.Count > 0 && screen.Peek().At <= time) { now = screen.Dequeue(); isNew = true; }
            if (now == null) continue;
            if (old)
            {
                // As before: the middle of everything in that color, a part of the way, and a click whenever the color is seen.
                double sum = 0, x = 0, y = 0;
                foreach (Pilot.Seen seen in now.Things) { double size = seen.W * seen.H; sum += size; x += (seen.X) * size; y += (seen.Y) * size; }
                if (sum == 0) continue;
                x /= sum; y /= sum;
                if (camera && time >= nextOld && (Math.Abs(x) > 2 || Math.Abs(y) > 2))
                {
                    inputs.Enqueue(Tuple.Create(time + 1, (double)Math.Max(-120, Math.Min(120, (int)Math.Round(x * 0.4))), (double)Math.Max(-120, Math.Min(120, (int)Math.Round(y * 0.4))), 0));
                    nextOld = time + 16;
                }
                if (hold) { if (!down) inputs.Enqueue(Tuple.Create(time + 1, camera ? 0.0 : double.NaN, 0.0, 2)); }
                else if (time >= nextClick) { inputs.Enqueue(Tuple.Create(time + 1, camera ? 0 : x, camera ? 0 : y, 1)); nextClick = time + 250; }
                continue;
            }
            if (isNew) pilot.Look(now.Things, now.At);
            Pilot.Act act = pilot.Decide(isNew ? now.Things : null, time, cursorX, cursorY);
            double goX = camera ? act.Dx : act.Move ? act.X : double.NaN, goY = camera ? act.Dy : act.Y;
            if (act.Dx != 0 || act.Dy != 0 || act.Move) inputs.Enqueue(Tuple.Create(time + 1, goX, goY, 0));
            if (act.Shoot) inputs.Enqueue(Tuple.Create(time + 1.2, camera ? 0 : double.NaN, 0.0, 1));
            if (act.Down != down && hold) inputs.Enqueue(Tuple.Create(time + 1.2, camera ? 0 : double.NaN, 0.0, act.Down ? 2 : 3));
        }
        var log = new List<string>();
        if (fly > 0) foreach (Pilot.Shot one in pilot.Log) log.Add(string.Format(Plain, "[{0:0.0},{1:0.00},{2:0.00},{3}]", one.Lead, one.Off, one.Pace, one.Hit ? 1 : 0));
        Console.WriteLine(string.Format(Plain, "{{\"kind\":\"{0}\",\"fps\":{1},\"delay\":{2},\"speed\":{3},\"seed\":{4},\"shots\":{5},\"hits\":{6},\"missed\":{7},\"on\":{8:0.000},\"clean\":{9:0.000},\"gain\":{10:0.000},\"lag\":{11:0},\"swings\":{16:0.00},\"turned\":{17:0.00},\"said\":[{12},{13},{14}],\"log\":[{15}]}}",
            kind, fps, delay, speed, seed, shots, hits, gone, on / (until - 1500), fired > 0 ? firedOn / fired : 0, pilot.GainX / (Focal * speed), pilot.Lag, pilot.Shots, pilot.Hits, pilot.Misses, string.Join(",", log), swings / (until - 1500) * 1000, turned / (until - 1500) * 1000));
    }

    private static Thing New(string kind, Random random, List<Thing> others, double time)
    {
        if (kind == "cursor") return new Thing { X = 100 + random.Next(1400), Y = 100 + random.Next(700), VX = random.Next(-500, 500), VY = random.Next(-400, 400), R = 22 };
        if (kind.Contains("track") || kind == "sight") return new Thing { X = 0.3, Y = 0.02, VX = 0.4, R = 0.035, Flip = 600 };
        for (;;)
        {
            var made = new Thing { X = (random.Next(5) - 2) * 0.13, Y = (random.Next(5) - 2) * 0.1, R = kind.EndsWith("flick") ? 0.018 : 0.03 };
            if (kind.EndsWith("flick")) { made.X = random.NextDouble() * 1.2 - 0.6; made.Y = random.NextDouble() * 0.5 - 0.25; made.Until = time + 900; }
            bool free = true;
            foreach (Thing other in others) if (Math.Abs(other.X - made.X) + Math.Abs(other.Y - made.Y) < 0.08) free = false;
            if (free) return made;
        }
    }

    private static bool Hit(Thing thing, bool camera, double viewX, double viewY, double cursorX, double cursorY)
    {
        double x = camera ? viewX : cursorX, y = camera ? viewY : cursorY;
        return Math.Sqrt(Math.Pow(camera ? Math.IEEERemainder(thing.X - x, 2 * Math.PI) : thing.X - x, 2) + Math.Pow(thing.Y - y, 2)) < thing.R;
    }

    // What a search for the color finds: boxes, a few points rough.
    private static List<Pilot.Seen> Draw(string kind, List<Thing> things, bool camera, double viewX, double viewY)
    {
        var seen = new List<Pilot.Seen>();
        foreach (Thing thing in things)
        {
            double x = thing.X, y = thing.Y, w = thing.R * 2, h = w;
            if (camera)
            {
                double side = Math.IEEERemainder(thing.X - viewX, 2 * Math.PI), up = thing.Y - viewY;
                if (Math.Abs(side) > 0.78 || Math.Abs(up) > 0.5) continue;
                x = Focal * Math.Tan(side); y = -Focal * Math.Tan(up) / Math.Cos(side); w = 2 * thing.R * Focal / Math.Pow(Math.Cos(side), 2); h = 2 * thing.R * Focal / Math.Cos(side);
            }
            seen.Add(Box(x - w / 2, y - h / 2, x + w / 2, y + h / 2));
        }
        if (kind == "sight")
        {
            Pilot.Seen sight = Box(-6, -6, 6, 6);
            for (int i = seen.Count - 1; i >= 0; i--)
                if (Math.Abs(seen[i].X) < seen[i].W / 2 + 8 && Math.Abs(seen[i].Y) < seen[i].H / 2 + 8)
                {
                    sight = Box(Math.Min(-6, seen[i].X - seen[i].W / 2), Math.Min(-6, seen[i].Y - seen[i].H / 2), Math.Max(6, seen[i].X + seen[i].W / 2), Math.Max(6, seen[i].Y + seen[i].H / 2));
                    seen.RemoveAt(i);
                }
            seen.Add(sight);
        }
        return seen;
    }

    private static Pilot.Seen Box(double left, double top, double right, double bottom)
    {
        left = Math.Round(left / 2) * 2; top = Math.Round(top / 2) * 2; right = Math.Round(right / 2) * 2; bottom = Math.Round(bottom / 2) * 2;
        return new Pilot.Seen { X = (left + right) / 2, Y = (top + bottom) / 2, W = Math.Max(2, right - left), H = Math.Max(2, bottom - top) };
    }
}
