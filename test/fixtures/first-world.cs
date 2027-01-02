using System;
using System.Collections.Generic;
using System.Globalization;

// Made-up games seen through the own eyes, for what native/Pilot.cs does when nothing is in view. Each line that this prints is one of them.
// clear: a new target comes up somewhere out of view. behind: the same, and what moves is smeared. specks: with something that lights up for
// one picture. health: with the own health in the color of the targets. kept: another target
// walks out of the picture while one is fought. struck: hurt by somebody who is not in view. empty: nothing is there at all. width: the same,
// with a view that is wider or narrower than believed. marked: the screen shows from where it was hurt. wall: walking in a room.
internal static class First
{
    private static readonly CultureInfo Plain = CultureInfo.InvariantCulture;
    private const double Wide = 1600, High = 900, Speed = 0.0015, Delay = 40, Whole = 2 * Math.PI;
    private sealed class Thing { public double X, Y, VX, R = 0.02, Life = 1; public bool Mine; }

    private static void Main(string[] args)
    {
        Func<string, bool> wanted = delegate(string name) { return args.Length == 0 || Array.IndexOf(args, name) >= 0; };
        foreach (string kind in new[] { "clear", "behind", "specks", "health", "struck", "marked" }) if (wanted(kind))
            foreach (double look in new[] { 16.0, 48, 96, 180 }) foreach (double size in new[] { 0.012, 0.03 }) Seek(kind, look, size);
        if (wanted("kept")) foreach (double look in new[] { 16.0, 96 }) foreach (int side in new[] { -1, 1 }) Kept(look, side);
        if (wanted("empty")) foreach (double look in new[] { 16.0, 96 }) Empty("empty", look, 90, true);
        if (wanted("width")) foreach (double field in new[] { 50.0, 70, 90, 120 }) Empty("width", 32, field, false);
        if (wanted("mark")) Marks();
        if (wanted("wall")) foreach (string kind in new[] { "post", "corner", "low", "open", "aim" }) for (int seed = 0; seed < 3; seed++) Walls(kind, seed);
    }

    // What the pilot is told and what it does, with the delay of a real screen. Blur: how long one picture is exposed, in milliseconds. What goes
    // on meanwhile smears the edges, and what is smeared over all of its width has no color of its own any more.
    private sealed class Eye
    {
        public Pilot Pilot;
        public double X, Y, Time, Look, Focal, Turned, Moved;
        public double Blur;
        public bool Specks, Shows, Down, Shot, Health;
        public List<Thing> Things = new List<Thing>();
        private readonly Queue<Tuple<double, List<Pilot.Seen>, double>> screen = new Queue<Tuple<double, List<Pilot.Seen>, double>>();
        private readonly Random random = new Random(11);
        private double drawn, lastX, lastDrawn;
        public readonly double[] Clear = new double[360];
        public readonly int[] Since = new int[360];

        public Eye(double look, double field, bool known, Pilot.Fire fire)
        {
            Look = look; Focal = Wide / 2 / Math.Tan(field * Math.PI / 360);
            Pilot = new Pilot(Pilot.Way.Camera, fire, Wide, 90, Focal * Speed, Focal * Speed, Delay + 8, known ? Focal / Wide * 2 : 0) { High = High };
        }

        // One step of 4 milliseconds
        public void Step()
        {
            Time += 4; Shot = false;
            List<Pilot.Seen> fresh = null;
            if (Time >= drawn)
            {
                // How far the view goes while one picture of the game is taken
                double smear = lastDrawn == 0 ? 0 : Math.Abs(X - lastX) / (Time - lastDrawn) * Blur * Focal;
                drawn += Look;
                var seen = new List<Pilot.Seen>();
                foreach (Thing one in Things)
                {
                    double side = Math.IEEERemainder(one.X - X, Whole), up = one.Y - Y;
                    if (Math.Abs(side) > 1.4 || Math.Abs(up) > 0.9) continue;
                    double x = Focal * Math.Tan(side), y = -Focal * Math.Tan(up) / Math.Cos(side), w = 2 * one.R * Focal / Math.Cos(side), h = w * 1.8;
                    if (Math.Abs(x) > Wide / 2 - w / 4 || Math.Abs(y) > High / 2 - h / 4 || smear > 0.8 * w) continue;
                    seen.Add(Box(x, y, w - smear, h));
                }
                if (Specks && random.NextDouble() < 0.05) seen.Add(Box((random.NextDouble() - 0.5) * 1400, (random.NextDouble() - 0.5) * 700, 30, 50));
                // The own health in the same color, which never moves
                if (Health) seen.Add(new Pilot.Seen { X = -600, Y = 400, W = 160, H = 24 });
                double half = Math.Atan(Wide / 2 / Focal) * 0.94;
                if (smear < 0.8 * 2 * 0.02 * Focal) for (int i = 0; i < 360; i++) if (Math.Abs(Math.IEEERemainder(i * Math.PI / 180 - X, Whole)) < half) Since[i]++;
                screen.Enqueue(Tuple.Create(Time + Delay, seen, X));
                lastX = X; lastDrawn = Time;
            }
            while (screen.Count > 0 && screen.Peek().Item1 <= Time)
            {
                var next = screen.Dequeue();
                fresh = next.Item2;
                if (Shows && Pilot.Turning) Pilot.Surround(Profile(next.Item3), next.Item1);
                Pilot.Look(fresh, next.Item1);
            }
            Pilot.Act act = Pilot.Decide(fresh, Time);
            X += act.Dx * Speed; Y = Math.Max(-1.5, Math.Min(1.5, Y - act.Dy * Speed)); Turned += Math.Abs(act.Dx) * Speed;
            Shot = act.Shoot; Down = act.Down;
            foreach (Thing one in Things) one.X += one.VX * 4;
            if (Pilot.Onward) { Moved += 4; }
        }

        // Brightness from left to right, of a world that looks different in each direction
        private double[] Profile(double at)
        {
            var line = new double[320];
            for (int i = 0; i < line.Length; i++)
            {
                double angle = at + Math.Atan((i + 0.5 - 160) / 160 * Wide / 2 / Focal);
                line[i] = 120 + 25 * Math.Sin(angle * 3 + 1) + 20 * Math.Sin(angle * 7 + 2) + 15 * Math.Sin(angle * 17) + 10 * Math.Sin(angle * 31 + 0.5);
            }
            return line;
        }

        public Thing On() { foreach (Thing one in Things) if (Math.Abs(Math.IEEERemainder(one.X - X, Whole)) < one.R && Math.Abs(one.Y - Y) < one.R * 1.8) return one; return null; }
    }

    // One target after the other, each of them out of view
    private static void Seek(string kind, double look, double size)
    {
        var random = new Random(3);
        var eye = new Eye(look, 90, true, Pilot.Fire.Tap) { Specks = kind == "specks", Health = kind == "health", Blur = kind == "clear" ? 0 : 8 };
        double sum = 0, worst = 0;
        int passed = 0, circles = 0, rounds = 14;
        for (int i = 0; i < 4; i++) { eye.Things.Add(new Thing { X = eye.X + (i % 2 == 0 ? 0.3 : -0.3), Y = 0, R = size }); Until(eye, 4000); eye.Things.Clear(); }
        for (int round = 0; round < rounds; round++)
        {
            double away = (1.75 + random.NextDouble() * 1.39) * (random.Next(2) * 2 - 1);
            var thing = new Thing { X = eye.X + away, Y = (random.NextDouble() - 0.5) * 0.2, R = size, VX = (random.Next(3) - 1) * 0.00008 };
            eye.Things.Add(thing);
            double from = eye.Time, turned = eye.Turned;
            bool inside = false, taken = false;
            if (kind == "struck") eye.Pilot.Struck(eye.Time);
            if (kind == "marked") eye.Pilot.Struck(eye.Time, Math.IEEERemainder(away, Whole));
            while (eye.Time - from < 20000)
            {
                eye.Step();
                // It came into the picture and went out of it again, and nobody cared.
                bool now = Math.Abs(Math.IEEERemainder(thing.X - eye.X, Whole)) < 0.7;
                if (now && eye.Pilot.Current != 0) taken = true;
                if (inside && !now) { if (!taken) passed++; taken = false; }
                inside = now;
                if (eye.Shot && eye.On() == thing) break;
            }
            double time = eye.Time - from;
            sum += time; worst = Math.Max(worst, time); circles += (int)((eye.Turned - turned) / Whole);
            eye.Things.Clear();
            // The screen still shows it for a moment.
            for (int i = 0; i < 20; i++) eye.Step();
        }
        Console.WriteLine(string.Format(Plain, "{{\"kind\":\"{0}\",\"look\":{1},\"size\":{2},\"mean\":{3:0},\"worst\":{4:0},\"passed\":{5},\"circles\":{6}}}", kind, look, size, sum / rounds, worst, passed, circles));
    }

    private static void Until(Eye eye, double most) { double from = eye.Time; while (eye.Time - from < most) { eye.Step(); if (eye.Shot && eye.On() != null) return; } }

    // One is fought in front. Another one that was in the picture walks out of it, and is the next.
    private static void Kept(double look, int side)
    {
        double sum = 0; int long_ = 0; double turned = 0;
        for (int round = 0; round < 6; round++)
        {
            var eye = new Eye(look, 90, true, Pilot.Fire.Hold);
            Thing one = new Thing { X = -side * 0.1, R = 0.03, Life = 2500 }, other = new Thing { X = side * 0.55, R = 0.02, VX = side * 0.0005, Life = 200 };
            eye.Things.Add(one); eye.Things.Add(other);
            double from = -1, stop = side * (1.3 + round * 0.25), at = 0;
            while (eye.Time < 25000)
            {
                eye.Step();
                if (Math.Abs(other.X) > Math.Abs(stop)) other.VX = 0;
                Thing on = eye.On();
                if (eye.Down && on != null) on.Life -= 4;
                if (from < 0 && one.Life <= 0) { from = eye.Time; at = eye.Turned; eye.Things.Remove(one); }
                if (other.Life <= 0) break;
            }
            if (from < 0) from = 0;
            sum += eye.Time - from; turned += eye.Turned - at; if (eye.Turned - at > 3.3) long_++;
        }
        Console.WriteLine(string.Format(Plain, "{{\"kind\":\"kept\",\"look\":{0},\"side\":{1},\"mean\":{2:0},\"turned\":{3:0.00},\"longWay\":{4}}}", look, side, sum / 6, turned / 6, long_));
    }

    // Nothing at all for half a minute. gap: how many degrees of the first circle nobody looked at. circle: how far it turned until then.
    private static void Empty(string kind, double look, double field, bool known)
    {
        var eye = new Eye(look, field, known, Pilot.Fire.Tap) { Shows = true };
        eye.Things.Add(new Thing { X = 0.2 }); Until(eye, 4000); eye.Things.Clear();
        double from = eye.Time, began = eye.Turned, circle = 0, up = eye.Y, still = 0;
        Array.Clear(eye.Since, 0, 360);
        int gap = -1;
        eye.Pilot.MayWalk = known;
        while (eye.Time - from < 30000)
        {
            double was = eye.Turned;
            eye.Step();
            if (eye.Turned == was) still += 4;
            if (circle == 0 && (Math.Abs(eye.Y - up) > 0.3 || eye.Moved > 0 || eye.Time - from > 29000)) { circle = eye.Turned - began; gap = 0; foreach (int times in eye.Since) if (times < 2) gap++; }
        }
        Console.WriteLine(string.Format(Plain, "{{\"kind\":\"{0}\",\"look\":{1},\"field\":{2},\"circles\":{3:0.00},\"first\":{4:0.00},\"gap\":{5},\"walked\":{6:0},\"still\":{7:0.00}}}", kind, look, field, (eye.Turned - began) / Whole, circle / Whole, gap, eye.Moved, still / 30000));
    }

    // Something lights up on one side of the middle, everywhere at once, or nowhere. Only the first is a direction.
    private static void Marks()
    {
        foreach (int degrees in new[] { 0, 90, 180, -90, 999, -999 })
        {
            var way = new Headway();
            for (int i = 0; i < 12; i++)
            {
                var points = new byte[Headway.Columns * Headway.Rows];
                for (int j = 0; j < points.Length; j++)
                {
                    double x = j % Headway.Columns - 31.5, y = (j / Headway.Columns - 17.5) * 1.0, angle = Math.Atan2(x, -y) * 180 / Math.PI, far = Math.Sqrt(x * x + y * y);
                    bool lit = i > 8 && (degrees == 999 || degrees != -999 && far > 9 && far < 15 && Math.Abs(Math.IEEERemainder(angle - degrees, 360)) < 20);
                    points[j] = (byte)(80 + j % 7 + (lit ? 90 : 0));
                }
                way.See(points, 0, 0, Wide, High, i * 50);
            }
            double? told = way.Mark(560);
            Console.WriteLine("{\"kind\":\"mark\",\"degrees\":" + degrees + ",\"told\":" + (told == null ? "null" : Math.Round(told.Value * 180 / Math.PI).ToString(Plain)) + "}");
        }
    }

    // Walking in a world of walls with a pattern and a floor. stuck: for how long it pressed keys and did not get on. got: how far it came. first:
    // the same without any help.
    private static void Walls(string kind, int seed)
    {
        double none = 0, least = 0, gone = 0;
        Headway way = null;
        foreach (bool helps in new[] { false, true }) least = helps ? Walk(kind, seed, way = new Headway(), true, out gone) : none = Walk(kind, seed, new Headway(), false, out gone);
        Console.WriteLine(string.Format(Plain, "{{\"kind\":\"wall\",\"what\":\"{0}\",\"seed\":{1},\"before\":{2:0},\"stuck\":{3:0},\"times\":{4},\"freed\":{5},\"got\":{6:0.0}}}", kind, seed, none, least, way.Stuck, way.Freed, gone));
    }

    private static bool Solid(string kind, double x, double y)
    {
        if (Math.Abs(x) > 60 || Math.Abs(y) > 60) return true;
        if (kind == "open" || kind == "aim") return false;
        if (kind == "post") return Math.Abs(x) < 1.2 && y > 6 && y < 7 || Math.Abs(x + 2) < 0.8 && y > 16 && y < 17;
        // In "low" the wall can be jumped over, and nothing else helps.
        if (kind == "low") return y > 6 && y < 6.6;
        // A corner, out of which only a step back leads
        return y > 6 && y < 7 && Math.Abs(x) < 1.6 || Math.Abs(Math.Abs(x) - 1.4) < 0.3 && y > 4.6 && y < 7;
    }

    private static double Walk(string kind, int seed, Headway way, bool helps, out double gone)
    {
        var random = new Random(seed);
        double x = (random.NextDouble() - 0.5) * 0.8, y = 0, head = 0, stuck = 0, jumped = -1e9, turned = 0;
        int keys = 0;
        for (double time = 0; time < 24000; time += 16)
        {
            // It stands for a moment at first and walks then. In "aim" it only stands and turns.
            int want = time < 1500 || kind == "aim" ? 0 : Headway.Up;
            // Who fights turns a little all the time.
            double to = (kind == "aim" ? 0.5 : seed == 2 ? 0.03 : 0) * Math.Sin(time / 700);
            turned += to - head; head = to;
            if (helps) keys = way.Steer(want, 31, false, time); else keys = want;
            if ((keys & Headway.Jump) != 0 && time - jumped > 600) jumped = time;
            double across = ((keys & 2) != 0 ? 1 : 0) - ((keys & 1) != 0 ? 1 : 0), along = ((keys & 4) != 0 ? 1 : 0) - ((keys & 8) != 0 ? 1 : 0), by = 0.004 * 16;
            double goX = x + by * (across * Math.Cos(head) + along * Math.Sin(head)), goY = y + by * (along * Math.Cos(head) - across * Math.Sin(head));
            bool over = kind == "low" && time - jumped < 600, free = over || !Solid(kind, goX, goY);
            if (free) { x = goX; y = goY; }
            if (keys != 0 && !free) stuck += 16;
            if (time % 48 == 0) way.See(View(kind, x, y, head, random, seed == 1), turned * Wide / 2, 0, Wide, High, time);
        }
        gone = y;
        return stuck;
    }

    // Gray points of what stands there. figure: the own figure is in the middle, as it is when it is seen from behind.
    private static byte[] View(string kind, double x, double y, double head, Random random, bool figure)
    {
        var points = new byte[Headway.Columns * Headway.Rows];
        for (int i = 0; i < Headway.Columns; i++)
        {
            double side = Math.Atan(((i + 0.5) / Headway.Columns - 0.5) * 2), dx = Math.Sin(head + side), dy = Math.Cos(head + side), far = 0.05;
            while (far < 90 && !Solid(kind, x + dx * far, y + dy * far)) far += far < 12 ? 0.04 : 0.3;
            double flat = far * Math.Cos(side), spot = x + dx * far + y + dy * far;
            for (int j = 0; j < Headway.Rows; j++)
            {
                double up = ((Headway.Rows - 1) / 2.0 - j) / Headway.Rows * 9 / 16 * 2, high = up * flat;
                double value;
                if (high > 2) value = 200;
                else if (high < -1.6) { double near = 1.6 / -up, px = x + dx * near / Math.Cos(side), py = y + dy * near / Math.Cos(side); value = 90 + 25 * Math.Sin(px * 2.1) * Math.Cos(py * 1.7) + 12 * Math.Sin(px * 5 + py * 4); }
                else value = 130 + 30 * Math.Sin(spot * 3) + 20 * Math.Sin(high * 6 + spot);
                if (figure && Math.Abs(i - Headway.Columns / 2) < 4 && j > 14 && j < 32) value = 40 + (j % 5) * 8;
                points[j * Headway.Columns + i] = (byte)Math.Max(0, Math.Min(255, value + random.NextDouble() * 2 - 1));
            }
        }
        return points;
    }

    private static Pilot.Seen Box(double x, double y, double w, double h) { return new Pilot.Seen { X = Math.Round(x / 2) * 2, Y = Math.Round(y / 2) * 2, W = Math.Max(2, Math.Round(w / 2) * 2), H = Math.Max(2, Math.Round(h / 2) * 2) }; }
}
