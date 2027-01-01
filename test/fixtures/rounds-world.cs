using System;
using System.Collections.Generic;
using System.Globalization;

// Made-up rounds for what native/Pilot.cs and native/Referee.cs do when something goes wrong: the view is lost, bars show the health,
// a figure has to jump, and a replay or a menu comes in between. Each line that this prints is one of them.
internal static class Rounds
{
    private static readonly CultureInfo Plain = CultureInfo.InvariantCulture;
    private const double Wide = 1600, High = 900, Focal = 800;

    private static void Main()
    {
        foreach (double speed in new[] { 0.0006, 0.003 }) foreach (string kind in new[] { "plain", "sky", "behind", "floor", "bars", "onlybars", "health" }) foreach (int upside in new[] { 1, -1 }) View(kind, speed, upside);
        foreach (double air in new[] { 350.0, 550, 800 }) foreach (double pace in new[] { 0.45, 0.7, 1.0 }) foreach (double wide in new[] { 40.0, 110 }) foreach (bool fixedPlace in new[] { false, true }) Run(air, pace, wide, fixedPlace);
        Judged();
        MixedBars();
    }

    // A bar and a body from different searches share a kind, not necessarily a color or object name.
    private static void MixedBars()
    {
        var body = Box(300, 300, 36, 60);
        var bar = Box(300, 252, 50, 6);
        var own = Box(300, 252, 50, 6); own.Kind = 2;
        var avoid = Box(300, 252, 50, 6); avoid.Kind = 1;
        var alone = Box(600, 252, 50, 6);
        var things = new List<Pilot.Seen> { bar, body, own, avoid, alone };
        Pilot.WithoutBars(things, 0, High);
        Console.WriteLine("{\"kind\":\"mixedbars\",\"body\":" + things.Contains(body).ToString().ToLowerInvariant() + ",\"bar\":" + things.Contains(bar).ToString().ToLowerInvariant() + ",\"own\":" + things.Contains(own).ToString().ToLowerInvariant() + ",\"avoid\":" + things.Contains(avoid).ToString().ToLowerInvariant() + ",\"alone\":" + things.Contains(alone).ToString().ToLowerInvariant() + "}");
    }

    // Three targets around the player at the height of the eyes. Every few seconds something turns the view away.
    private static void View(string kind, double speed, int upside)
    {
        var random = new Random(7);
        double viewX = 0, viewY = 0, sum = 0;
        var spots = new List<double[]>();
        for (int i = 0; i < 3; i++) spots.Add(new[] { (i - 1) * 0.3, 0.0 });
        var pilot = new Pilot(Pilot.Way.Camera, Pilot.Fire.Tap, Wide, 90) { High = High };
        var screen = new Queue<Tuple<double, List<Pilot.Seen>>>();
        int hits = 0, shots = 0, lost = 0;
        double nextLost = 4000, lostAt = -1, jump = 0, turning = 0, rests = 0;
        for (double time = 0; time < 40000; time += 8)
        {
            if (kind != "plain" && !kind.Contains("bars") && kind != "health" && time > nextLost)
            {
                nextLost += 9000; lostAt = time; lost++;
                if (kind == "sky") viewY = 1.5; else if (kind == "floor") viewY = -1.5; else viewX += Math.PI;
            }
            if (time % 16 == 0)
            {
                var seen = new List<Pilot.Seen>();
                foreach (double[] spot in spots)
                {
                    double side = Math.IEEERemainder(spot[0] - viewX, 2 * Math.PI), up = spot[1] - viewY;
                    if (Math.Abs(side) > 0.78 || Math.Abs(up) > 0.5) continue;
                    double x = Focal * Math.Tan(side), y = -Focal * Math.Tan(up) / Math.Cos(side);
                    if (kind != "onlybars") seen.Add(Box(x, y, 36, 60));
                    if (kind.Contains("bars")) seen.Add(Box(x, y - 48, 50, 6));
                }
                // The own health at the edge of the screen
                if (kind == "health") seen.Add(Box(-600 - time / 1000, 400, 200 - time / 500, 14));
                screen.Enqueue(Tuple.Create(time + 30, seen));
            }
            List<Pilot.Seen> now = null; double at = 0;
            while (screen.Count > 0 && screen.Peek().Item1 <= time) { at = screen.Peek().Item1; now = screen.Dequeue().Item2; }
            if (now != null) pilot.Look(now, at);
            Pilot.Act act = pilot.Decide(now, time);
            // While it looks around: the largest turn at once, and how much of the time the view stands still.
            if (pilot.Searching) { turning++; jump = Math.Max(jump, Math.Max(Math.Abs(act.Dx), Math.Abs(act.Dy)) * speed); if (act.Dx == 0 && act.Dy == 0) rests++; }
            viewX += act.Dx * speed; viewY = Math.Max(-1.55, Math.Min(1.55, viewY - upside * act.Dy * speed));
            if (!act.Shoot) continue;
            shots++;
            for (int i = 0; i < spots.Count; i++)
                if (Math.Abs(Math.IEEERemainder(spots[i][0] - viewX, 2 * Math.PI)) < 0.024 && Math.Abs(spots[i][1] - viewY) < 0.04)
                {
                    hits++; spots[i] = new[] { random.NextDouble() - 0.5, random.NextDouble() * 0.2 - 0.1 };
                    if (lostAt > 0) { sum += time - lostAt; lostAt = -1; }
                    break;
                }
        }
        Console.WriteLine(string.Format(Plain, "{{\"kind\":\"{0}\",\"speed\":{1},\"upside\":{2},\"shots\":{3},\"hits\":{4},\"lost\":{5},\"back\":{6:0},\"jump\":{7:0.000},\"rests\":{8:0.00}}}", kind, speed, upside, shots, hits, lost, lost == 0 ? 0 : lostAt > 0 ? 99999 : sum / lost, jump, turning == 0 ? 0 : rests / turning));
    }

    private static Pilot.Seen Box(double x, double y, double w, double h) { return new Pilot.Seen { X = Math.Round(x / 2) * 2, Y = Math.Round(y / 2) * 2, W = Math.Round(w / 2) * 2, H = Math.Round(h / 2) * 2 }; }

    // A figure that runs, and things that come toward it. Touching one begins again.
    private static void Run(double air, double pace, double wide, bool fixedPlace)
    {
        var random = new Random(3);
        var walker = new Walker(false, false, true, Wide);
        var pilot = new Pilot(Pilot.Way.Keys, Pilot.Fire.None, Wide, 90);
        var things = new List<double>();
        double height = 0, jumpAt = -1, pressAt = -1, next = 1500, backAt = -1;
        int early = 0, late = 0, passed = 0;
        for (double time = 0; time < 60000; time += 8)
        {
            if (time > next) { things.Add(1500); next = time + Math.Max(air * 2.2, 1100) + random.Next(900); }
            if (pressAt >= 0 && time - pressAt > 40) { if (height == 0) jumpAt = time; pressAt = -1; }
            if (jumpAt >= 0) { double part = (time - jumpAt) / air; height = part >= 1 ? 0 : 4 * 150 * part * (1 - part); if (part >= 1) jumpAt = -1; }
            bool dead = false;
            for (int i = things.Count - 1; i >= 0; i--)
            {
                things[i] -= pace * 8;
                if (Math.Abs(things[i] - 300) < (wide + 40) / 2 - 3 && height < 45) dead = true;
                if (things[i] < 0) { things.RemoveAt(i); passed++; }
            }
            if (dead) { if (time < 30000) early++; else late++; things.Clear(); height = 0; jumpAt = pressAt = -1; next = time + 1500; backAt = time + 400; }
            if (time % 16 != 0) { continue; }
            var seen = new List<Pilot.Seen>();
            if (time > backAt) seen.Add(new Pilot.Seen { X = 300, Y = 700 - (fixedPlace ? 0 : height), W = 40, H = 50, Kind = 2 });
            foreach (double x in things) seen.Add(new Pilot.Seen { X = x, Y = 702, W = wide, H = 46, Kind = 1 });
            pilot.Look(seen, time);
            List<Pilot.Course> own = pilot.Courses(2, time), threats = pilot.Courses(1, time);
            walker.Jump.Watch(own.Count > 0 ? (Pilot.Course?)own[0] : null, threats, fixedPlace, false, time);
            if (own.Count > 0 && walker.Decide(own[0], new List<Pilot.Course>(), threats, 0, 0, Wide, High, time).Act) pressAt = time;
        }
        Console.WriteLine(string.Format(Plain, "{{\"kind\":\"run\",\"air\":{0},\"pace\":{1},\"wide\":{2},\"fixed\":{3},\"early\":{4},\"late\":{5},\"passed\":{6},\"learned\":{7:0},\"shift\":{8}}}", air, pace, wide, fixedPlace ? "true" : "false", early, late, passed, walker.Jump.Air, walker.Jump.Shift));
    }

    // 20 seconds of play, then something else. rest: after how long the hands rest. over: after how long it ends.
    private static void Judged()
    {
        foreach (string kind in new[] { "play", "slow", "flash", "aim", "menu", "pause", "replay", "freeze", "told" })
        {
            var referee = new Referee();
            var random = new Random(5);
            double rest = -1, over = -1, again = -1, x = 0, wrong = 0;
            for (double time = 0; time < 40000; time += 16)
            {
                bool after = time > 20000 && !(kind == "pause" && time > 25000), quiet = after && (kind == "menu" || kind == "pause" || kind == "freeze");
                if (time % 256 == 0)
                {
                    if (!after || kind != "replay") x += random.Next(-200, 200);
                    var points = new byte[576];
                    for (int i = 0; i < points.Length; i++)
                        points[i] = (byte)(quiet ? 40 + i % 7 : kind == "flash" && time % 2048 == 0 ? 255 : kind == "slow" ? 90 + (i % 40 == (int)(time / 256) % 40 ? 60 : 0) : kind == "aim" ? 80 + (i == (int)(time / 1024) ? 70 : 0) : 128 + 90 * Math.Sin(i * 0.7 + time / 900 + x / 400));
                    referee.See(points, x, 0, time);
                }
                if (kind == "told" && after && time < 20020) referee.Tell("a replay");
                string end = referee.Judge(time, kind == "freeze" || kind == "slow" ? (bool?)null : after && (kind == "menu" || kind == "pause"), !quiet, (int)(time / 300), kind == "replay" && after);
                if (referee.Hold != null) { if (!after && kind != "pause") wrong++; if (rest < 0) rest = time - 20000; }
                else if (rest >= 0 && again < 0) again = time - 25000;
                if (end != null) { over = time - 20000; break; }
            }
            Console.WriteLine(string.Format(Plain, "{{\"kind\":\"judge\",\"what\":\"{0}\",\"rest\":{1},\"over\":{2},\"again\":{3},\"wrong\":{4},\"cuts\":{5}}}", kind, rest, over, again, wrong, referee.Cuts));
        }
    }
}
