using System;
using System.Collections.Generic;
using System.Globalization;

// Small made-up worlds for Walker and the choice of the own figure in native/Pilot.cs, one for each way in which keys can move a figure.
// Arguments: the way, still (with six things that must not be touched) or free, exact or seen (through the pictures, which come late), and
// what an earlier round learned.
internal static class SteerWorld
{
    private static Pilot.Course At(double x, double y, double vx, double vy, double size) { return new Pilot.Course { X = x, Y = y, VX = vx, VY = vy, W = size, H = size, AtX = x, AtY = y, Known = true, Id = 1, Bar = -1 }; }

    private static void Main(string[] args)
    {
        if (args[0] == "alike") { Alike(args[1]); return; }
        string kind = args[0];
        bool seen = args[2] == "seen", wall = kind == "wall";
        var random = new Random(args.Length > 4 ? int.Parse(args[4]) : 3);
        var walker = new Walker(true, true, false, 1600);
        if (args.Length > 3 && args[3] != "-") walker.Known = args[3];
        var pilot = new Pilot(Pilot.Way.Keys, Pilot.Fire.None, 1600, 90);
        double x = 800, y = 450, vx = 0, vy = 0, head = 0, goalX = 300, goalY = 200, last = 0, gap = 0, first = 0, cost = 0, peak = 0;
        int goals = 0, hits = 0, asked = 0, early = 0, ups = 0; bool inside = false, up = false;
        var still = new List<double[]>();
        if (args[1] == "still") for (int i = 0; i < 6; i++) still.Add(new[] { random.NextDouble() * 1400 + 100, random.NextDouble() * 700 + 100 });
        var late = new Queue<double[]>();
        var next = new Walker.Keys();
        for (double now = 0; now < 120000; now += 16)
        {
            late.Enqueue(new[] { x, y });
            Pilot.Course? me = At(x, y, vx, vy, 40);
            if (seen)
            {
                me = null;
                if (late.Count > 3)
                {
                    double[] shown = late.Dequeue();
                    // A place is only known to a point.
                    pilot.Look(new List<Pilot.Seen> { new Pilot.Seen { X = Math.Round(shown[0] + random.NextDouble() - 0.5), Y = Math.Round(shown[1] + random.NextDouble() - 0.5), W = 40, H = 40, Kind = 2 } }, now - 48);
                }
                List<Pilot.Course> own = pilot.Courses(2, now);
                if (own.Count > 0) me = own[0];
            }
            var threats = new List<Pilot.Course>();
            foreach (double[] one in still) threats.Add(At(one[0], one[1], 0, 0, 40));
            var watch = System.Diagnostics.Stopwatch.StartNew();
            next = me == null ? new Walker.Keys() : walker.Decide(me.Value, new List<Pilot.Course> { At(goalX, goalY, 0, 0, 40) }, threats, 0, 0, 1600, 900, now);
            cost += watch.Elapsed.TotalMilliseconds; asked++; if (now > 1000) peak = Math.Max(peak, watch.Elapsed.TotalMilliseconds);
            if (next.Up && !up) ups++;
            up = next.Up;
            double across = (next.Right ? 1 : 0) - (next.Left ? 1 : 0), down = (next.Down ? 1 : 0) - (next.Up ? 1 : 0);
            if (kind == "walks" || wall) { vx = across * 0.5; vy = down * 0.5; }
            else if (kind == "glides") { double keep = Math.Exp(-16 / 700.0); vx = (vx + across * 0.0008 * 16) * keep; vy = (vy + down * 0.0008 * 16) * keep; }
            // Left and right turn it, and up drives on. rolls: it only turns while it drives. drifts: it goes on the way it went.
            else if (kind == "drifts") { head += across * 0.0035 * 16; double keep = Math.Exp(-16 / 900.0), push = down < 0 ? 0.0006 * 16 : 0; vx = vx * keep + Math.Cos(head) * push; vy = vy * keep + Math.Sin(head) * push; }
            else
            {
                double pace = vx * Math.Cos(head) + vy * Math.Sin(head), want = down < 0 ? 0.4 : down > 0 ? -0.2 : 0;
                pace = kind == "rolls" ? pace + (want - pace) * 0.05 : want;
                head += across * 0.0035 * 16 * (kind == "rolls" ? pace / 0.4 : 1);
                vx = Math.Cos(head) * pace; vy = Math.Sin(head) * pace;
            }
            double wasX = x;
            x = Math.Max(0, Math.Min(1600, x + vx * 16)); y = Math.Max(0, Math.Min(900, y + vy * 16));
            // Something in the middle that nobody told about, with a way around it above and below
            if (wall && Math.Abs(x - 800) < 30 && Math.Abs(y - 450) < 130 && Math.Abs(wasX - 800) >= 30) x = wasX;
            if (x == 0 || x == 1600) vx = 0; if (y == 0 || y == 900) vy = 0;
            if (Math.Abs(x - goalX) < 40 && Math.Abs(y - goalY) < 40)
            {
                goals++; gap = Math.Max(gap, now - last); last = now;
                if (goals == 1) first = now;
                if (now < 30000) early++;
                do { goalX = random.NextDouble() * 1400 + 100; goalY = random.NextDouble() * 700 + 100; if (wall) { goalX = goals % 2 == 0 ? 300 : 1300; goalY = 450 + random.NextDouble() * 80 - 40; } }
                while (still.Exists(delegate(double[] one) { return Math.Abs(one[0] - goalX) < 120 && Math.Abs(one[1] - goalY) < 120; }));
            }
            bool touches = still.Exists(delegate(double[] one) { return Math.Abs(one[0] - x) < 40 && Math.Abs(one[1] - y) < 40; });
            if (touches && !inside) hits++;
            inside = touches;
        }
        gap = Math.Max(gap, 120000 - last);
        string known = "";
        known = walker.Known;
        Console.WriteLine(string.Format(CultureInfo.InvariantCulture, "{{\"goals\":{0},\"early\":{1},\"hits\":{2},\"longest\":{3:0.0},\"first\":{4:0.0},\"ms\":{5:0.000},\"known\":\"{6}\",\"peak\":{7:0.0}}}", goals, early, hits, gap / 1000, first / 1000, cost / asked, known, peak));
    }

    // Two figures that look the same and change their size a little. Only the one on the left follows the keys, and it was the smaller one at
    // first. told: whether the keys are told, so that it can show.
    private static void Alike(string told)
    {
        var pilot = new Pilot(Pilot.Way.Keys, Pilot.Fire.None, 1600, 90);
        double x = 500, other = 1100, goes = 0;
        int looks = 0, wrong = 0, late = 0, changes = 0, last = 0;
        var random = new Random(5);
        var keys = new Walker.Keys();
        for (double now = 0; now < 20000; now += 16)
        {
            if ((int)(now / 16) % 40 == 0) { keys = new Walker.Keys { Left = random.Next(2) == 0 && x > 300 || x > 900 }; keys.Right = !keys.Left && random.Next(3) > 0; goes = (random.Next(3) - 1) * 0.3; if (other < 700) goes = 0.3; if (other > 1400) goes = -0.3; }
            x += ((keys.Right ? 1 : 0) - (keys.Left ? 1 : 0)) * 0.3 * 16; other += goes * 16;
            if (told == "told") pilot.Pressed(keys, now);
            var seen = new List<Pilot.Seen> { new Pilot.Seen { X = other, Y = 500, W = 40, H = 42 + 6 * Math.Cos(now / 370), Kind = 2 } };
            // It is out of sight for a moment.
            if (now % 5000 < 4700) seen.Add(new Pilot.Seen { X = x, Y = 500, W = 40, H = 40 + 6 * Math.Sin(now / 300), Kind = 2 });
            pilot.Look(seen, now);
            List<Pilot.Course> own = pilot.Courses(2, now);
            if (own.Count < 2) continue;
            looks++;
            if (own[0].Id != last) { changes++; last = own[0].Id; }
            if (Math.Abs(own[0].X - x) > 30) { wrong++; if (now > 3000) late++; }
        }
        Console.WriteLine("{{\"looks\":{0},\"wrong\":{1},\"late\":{2},\"changes\":{3}}}", looks, wrong, late, changes);
    }
}
