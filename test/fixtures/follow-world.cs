using System;
using System.Collections.Generic;
using System.Globalization;

// Made-up games for native/Pilot.cs in which a target is followed with the button held down. It steps from side to side, takes many hits or
// never goes away, and wears a bar that can have its color. Each kind adds one thing that real pictures do. The rest of a game is mixed
// anew for each seed: how late the picture is, how often it comes, how far the mouse turns, how fast and large the target is.
// Each line that this prints is one game. Arguments: names of kinds, seeds=40, from=0, trace. Only parts: what becomes of single bars.
internal static class Follow
{
    private sealed class Body { public double X, Y, VX, VY, R, Tall, Flip, Life, Full, HideAt, HideUntil, FlashUntil, JoinUntil, NextJoin, Seed, From, Turned; public double[] Edge = new double[4]; }
    private sealed class Shown { public double At; public List<Pilot.Seen> Things; }
    private static readonly CultureInfo Plain = CultureInfo.InvariantCulture;
    // bar: over the figure and apart from it. joined: both are one patch now and then. early: the bar is there before the figure. short: the
    // bar is almost empty. flash: another color while it is hit, so that it is not found. barflash: the same with a bar that stays.
    // onlybar: the figure is never found, only its bar. onlyright: the same, and the bar gets shorter from its left end. barself: a bar without a figure is the target. barcounts: only shots on the bar do something.
    // stale: a much too short delay is known from before. decoy: something else in the same color that nothing ever changes.
    private static readonly string[] Kinds = { "plain", "noise", "bar", "joined", "early", "short", "flash", "barflash", "cover", "split", "stale", "fast", "two", "decoy", "dies", "all", "onlybar", "onlyright", "barself", "barcounts", "cursor", "cursorall" };
    private static bool trace;

    private static void Main(string[] args)
    {
#if !BEFORE
        if (args.Length == 1 && args[0] == "parts") { Parts(); return; }
#endif
        int seeds = 24, from = 0;
        var wanted = new List<string>();
        foreach (string arg in args)
        {
            if (arg == "trace") trace = true;
            else if (arg.StartsWith("seeds=")) seeds = int.Parse(arg.Substring(6));
            else if (arg.StartsWith("from=")) from = int.Parse(arg.Substring(5));
            else wanted.Add(arg);
        }
        foreach (string kind in Kinds) if (wanted.Count == 0 || wanted.Contains(kind)) for (int seed = from; seed < from + seeds; seed++) Play(kind, seed);
    }

    private static Pilot.Seen Box(double x, double y, double w, double h, int kind) { return new Pilot.Seen { X = x, Y = y, W = w, H = h, Kind = kind }; }

#if !BEFORE
    // A figure that walks, and something flat near it. What the pilot goes for after two seconds, and what it knows of the bar.
    private static void Parts()
    {
        foreach (string what in new[] { "worn", "passing", "own", "other" }) foreach (bool keys in new[] { false, true })
        {
            var pilot = new Pilot(keys ? Pilot.Way.Keys : Pilot.Way.Cursor, keys ? Pilot.Fire.None : Pilot.Fire.Hold, 1600, 90) { High = 900 };
            double x = 800, y = 450;
            for (double time = 0; time < 2000; time += 16)
            {
                double atX = 600 + time * 0.1, full = what == "worn" ? 1 - time / 4000 : 1;
                var things = new List<Pilot.Seen> { Box(atX, 450, 60, 110, what == "other" ? 1 : 0) };
                if (what == "passing") things.Add(Box(100 + time * 0.6, 380, 80, 10, 0));
                else things.Add(Box(atX - 40 * (1 - full), 380, 80 * full, 10, what == "own" ? 2 : 0));
                pilot.Look(things, time);
                Pilot.Act act = pilot.Decide(things, time + 1, x, y);
                if (act.Move) { x = act.X; y = act.Y; }
            }
            Console.WriteLine(string.Format(Plain, "{{\"what\":\"{0}\",\"keys\":{1},\"aimY\":{2:0},\"share\":{3:0.00},\"wanted\":{4},\"avoided\":{5},\"own\":{6}}}", what, keys ? "true" : "false", y, pilot.BarShare, pilot.Courses(0, 2000).Count, pilot.Courses(1, 2000).Count, pilot.Courses(2, 2000).Count));
        }
    }
#endif

    private static T Pick<T>(Random random, params T[] from) { return from[random.Next(from.Length)]; }

    private static void Play(string kind, int seed)
    {
        var random = new Random(seed * 7919 + 13);
        bool counts = kind == "barself" || kind == "barcounts", all = kind.EndsWith("all"), camera = !kind.StartsWith("cursor"), barred = all || kind == "bar" || kind == "joined" || kind == "early" || kind == "short" || kind == "barflash" || kind == "two" || kind == "dies" || kind.StartsWith("only") || counts;
        double wide = Pick(random, 1280.0, 1600, 1920, 2560), high = wide * 9 / 16, focal = wide / 2 * Pick(random, 0.55, 0.75, 1, 1.3);
        double step = 1000 / Pick(random, 60.0, 90, 144, 240), delay = 8 + random.NextDouble() * 82, speed = Pick(random, 0.134, 0.3, 1, 2.5) / focal * (camera ? 1 : focal), pace = (kind == "fast" ? 0.6 : 0.25) + 0.3 * random.NextDouble(), size = 0.018 + 0.03 * random.NextDouble();
        double grain = kind == "noise" || all ? 0.12 : 0.02;
        bool known = seed % 3 != 0, old = kind == "stale" || seed % 5 == 1;
        int upside = seed % 7 == 3 ? -1 : 1;
        if (!camera) { upside = -1; speed = 1; }
        double viewX = camera ? 0 : 0.1, viewY = 0;
        var bodies = new List<Body>();
        for (int i = 0; i < (kind == "two" ? 3 : 1); i++) bodies.Add(New(random, size, pace, kind, i));
        var pilot = new Pilot(camera ? Pilot.Way.Camera : Pilot.Way.Cursor, Pilot.Fire.Hold, wide, 90, known && camera ? focal * speed : 0, known && camera ? focal * speed * upside : 0, known ? old ? 8 : delay + step / 2 : 0, known ? focal / wide * 2 : 0) { High = high };
        pilot.Style.Set("ahead", Pick(random, 0.0, 8)); pilot.Style.Set("smooth", 20);
        var screen = new Queue<Shown>();
        var inputs = new Queue<double[]>();
        double tick = 0, last = 0, on = 0, counted = 0, fired = 0, clean = 0, onBar = 0, goodFor = 0, firstOn = -1, offFor = 0, longest = 0, next = 0, unmeasured = 0, shaken = 0, turnedBy = 0, followed = 0;
        int lose = 0, switches = 0, aimedAt = -1, kills = 0, until = 24000;
        bool down = false, sent = false;
        var relX = new List<double>(); var relY = new List<double>(); var at = new List<double>(); var near = new List<bool>(); var even = new List<bool>();
        Shown now = null;
        // Where the view and the target were in the two moments before, for how much each of them changes its speed.
        double[] ago = null, before = null;
        for (double time = 0; time < until; time += 0.5)
        {
            if (time >= tick)
            {
                double passed = time - last; last = time; tick += step;
                while (inputs.Count > 0 && inputs.Peek()[0] <= time)
                {
                    double[] input = inputs.Dequeue();
                    if (input[3] == 2) down = true; else if (input[3] == 3) down = false;
                    else if (camera) { viewX += input[1] * speed; viewY = Math.Max(-1.4, Math.Min(1.4, viewY - upside * input[2] * speed)); }
                    else { viewX = (input[1] - wide / 2) / focal; viewY = -(input[2] - high / 2) / focal; }
                }
                int aims = -1; double best = 1e9;
                for (int i = 0; i < bodies.Count; i++)
                {
                    Body body = bodies[i];
                    if (time > body.Flip)
                    {
                        body.VX = (body.VX > 0 && random.NextDouble() < 0.75 ? -1 : 1) * pace * (0.5 + 0.5 * random.NextDouble()); body.Flip = time + 250 + random.Next(1000); body.Turned = time;
                        body.VY = random.NextDouble() < 0.3 ? (random.NextDouble() - 0.5) * pace : -body.Y * 0.8;
                    }
                    if (Math.Abs(body.X) > 0.5) body.VX = -Math.Sign(body.X) * Math.Abs(body.VX);
                    if (Math.Abs(body.Y) > 0.15) body.VY = -Math.Sign(body.Y) * Math.Abs(body.VY);
                    body.X += body.VX * passed / 1000; body.Y += body.VY * passed / 1000;
                    // The outline swings with the steps, and trembles.
                    for (int e = 0; e < 4; e++) body.Edge[e] += (1 - Math.Exp(-passed / 30)) * ((random.NextDouble() - 0.5) * 2 * grain * 3 - body.Edge[e]);
                    if ((kind == "cover" || all) && time > body.HideAt) { body.HideUntil = time + 40 + random.Next(100); body.HideAt = time + 1500 + random.Next(2500); }
                    if ((kind == "joined" || all) && time > body.NextJoin) { body.JoinUntil = time + 30 + random.Next(400); body.NextJoin = time + 500 + random.Next(1200); }
                    double far = Math.Sqrt(Math.Pow((Around(body.X - viewX)) / body.R, 2) + Math.Pow((body.Y + (counts ? body.R * (body.Tall + Over) : 0) - viewY) / body.R / (counts ? 0.35 : body.Tall), 2));
                    if (far < best) { best = far; aims = i; }
                }
                Body it = bodies[aims];
                bool over = barred && Math.Abs(Around(viewX - it.X)) < it.R * 1.6 && Math.Abs(viewY - it.Y - it.R * it.Tall - Over * it.R) < it.R * 0.35, hit = (counts ? over : On(it, viewX, viewY)) && time > it.From, bar = over && !counts;
                if (hit && down)
                {
                    it.Life -= passed;
                    if ((kind == "flash" || kind == "barflash" || all) && random.NextDouble() < passed / 500) it.FlashUntil = time + 20 + random.Next(70);
                    if (it.Life <= 0) { if (kind == "dies") { kills++; bodies[aims] = New(random, size, pace, kind, 0); bodies[aims].From = time + 300; aimedAt = -1; } else it.Life = it.Full; }
                }
                if (firstOn < 0 && hit) firstOn = time;
                if (bar) onBar += time < 3000 ? passed : 0;
                if (firstOn >= 0 && time > firstOn + 300)
                {
                    counted += passed;
                    if (hit) { on += passed; offFor = 0; } else { offFor += passed; longest = Math.Max(longest, offFor); }
                    if (down) { fired += passed; if (hit) clean += passed; }
                    // It was on it for a while, and then it is far away.
                    if (best < 1.5) goodFor += passed; else if (best > 4 && goodFor > 300 && it.From + 600 < time) { lose++; goodFor = 0; }
                    if (best < 1 && aims != aimedAt) { if (aimedAt >= 0 && aimedAt < bodies.Count) switches++; aimedAt = aims; }
                    bool close = best < 2.5 && it.From + 600 < time;
                    if (!close || before != null && before[4] != aims) ago = before = null;
                    // Over a thirtieth of a second, however often the game draws. In less than that, it is mostly the steps of the mouse that count.
                    if (close && (before == null || time - before[5] >= 31.9))
                    {
                        double[] here = { viewX, viewY, it.X, it.Y, aims, time };
                        if (ago != null) { shaken += Turns(ago, before, here, 0); turnedBy += Turns(ago, before, here, 2); followed += time - before[5]; }
                        ago = before; before = here;
                    }
                    relX.Add(Around(viewX - it.X) / it.R); relY.Add((viewY - it.Y) / it.R); at.Add(time); near.Add(best < 2.5 && it.From + 600 < time); even.Add(best < 2.5 && time > it.Turned + delay + 220 && it.From + 600 < time);
                }
                screen.Enqueue(new Shown { At = time + delay, Things = Draw(kind, all, barred, bodies, camera ? viewX : 0, camera ? viewY : 0, focal, wide, high, time, random, camera) });
            }
            if (time < next) continue;
            next = time + 2.5 + random.NextDouble() * 1.5;
            bool isNew = false;
            // Reading a picture takes a moment too.
            while (screen.Count > 0 && screen.Peek().At <= time - 3) { now = screen.Dequeue(); isNew = true; }
            if (now == null) continue;
            if (isNew)
            {
#if BEFORE
                Pilot.WithoutBars(now.Things, 0, high);
#endif
                pilot.Look(now.Things, now.At);
            }
            double cursorX = wide / 2 + viewX * focal, cursorY = high / 2 - viewY * focal;
            Pilot.Act act = pilot.Decide(isNew ? now.Things : null, time, cursorX, cursorY);
            if (pilot.GainX == 0) unmeasured += 3;
            if (trace && isNew) { double ax, ay, aw, ah; bool aim = pilot.Aim(time, out ax, out ay, out aw, out ah); Console.Error.WriteLine(string.Format(Plain, "{0} rel {1:0.00},{2:0.00} d {3},{4} gain {5:0.00} lag {6:0} ({7:0}) n={8} {9} aim {10} {11:0}x{12:0} at {13:0},{14:0}", time, Around(viewX - bodies[0].X) / bodies[0].R, (viewY - bodies[0].Y) / bodies[0].R, act.Dx, act.Dy, camera ? pilot.GainX / (focal * speed) : 1, pilot.Lag, delay, now.Things.Count, act.Down ? "DOWN" : "", aim, aw, ah, ax, ay)); }
            if (camera) { if (act.Dx != 0 || act.Dy != 0) inputs.Enqueue(new[] { time + 1, act.Dx, (double)act.Dy, 0 }); }
            else if (act.Move) inputs.Enqueue(new[] { time + 1, act.X, act.Y, 0 });
            if (act.Down != sent) { inputs.Enqueue(new[] { time + 1.2, 0, 0, act.Down ? 2.0 : 3 }); sent = act.Down; }
        }
        Console.WriteLine(string.Format(Plain, "{{\"kind\":\"{0}\",\"seed\":{1},\"on\":{2:0.000},\"clean\":{3:0.000},\"jitter\":{4:0.000},\"calm\":{17:0.000},\"shake\":{18:0.00},\"own\":{19:0.00},\"lost\":{5:0.00},\"switches\":{6:0.00},\"longest\":{7:0},\"first\":{8:0},\"onBar\":{9:0.000},\"lag\":{10:0},\"delay\":{11:0},\"gain\":{12:0.00},\"kills\":{13},\"unmeasured\":{14:0},\"fps\":{15:0},\"fired\":{16:0.000}}}",
            kind, seed, counted > 0 ? on / counted : 0, fired > 0 ? clean / fired : 0, (Shake(relX, at, near) + Shake(relY, at, near)) / 2, lose * 60000 / Math.Max(1, counted), switches * 60000 / Math.Max(1, counted), longest, firstOn < 0 ? until : firstOn, onBar / 3000, pilot.Lag, delay, camera ? pilot.GainX / (focal * speed) : 1, kills, unmeasured, 1000 / step, counted > 0 ? fired / counted : 0, (Shake(relX, at, even) + Shake(relY, at, even)) / 2, followed > 0 ? shaken * 1000 / followed / pace : 0, followed > 0 ? turnedBy * 1000 / followed / pace : 0));
    }

    // How much the speed changed, added up for each second, in speeds of the target. For the view that is how much the whole screen shakes, and for
    // the target itself it is what a perfect hand would need.
    private static double Turns(double[] ago, double[] before, double[] here, int from)
    {
        double x = Around(here[from] - before[from]) / (here[5] - before[5]) * 1000 - Around(before[from] - ago[from]) / (before[5] - ago[5]) * 1000, y = (here[from + 1] - before[from + 1]) / (here[5] - before[5]) * 1000 - (before[from + 1] - ago[from + 1]) / (before[5] - ago[5]) * 1000;
        return Math.Sqrt(x * x + y * y);
    }

    // How much the aim trembles against the target: what is left without the slow part, in halves of its width.
    private static double Shake(List<double> rel, List<double> at, List<bool> near)
    {
        double sum = 0, count = 0, part = 0;
        int from = 0, to = 0;
        for (int i = 0; i < rel.Count; i++)
        {
            while (to < rel.Count && at[to] <= at[i] + 60) part += rel[to++];
            while (at[from] < at[i] - 60) part -= rel[from++];
            bool whole = true;
            for (int k = from; k < to; k++) if (!near[k]) whole = false;
            if (!whole) continue;
            sum += Math.Pow(rel[i] - part / (to - from), 2); count++;
        }
        return count == 0 ? 1 : Math.Sqrt(sum / count);
    }

    private const double Over = 0.8;
    // Once around is the same place again.
    private static double Around(double turn) { return Math.IEEERemainder(turn, 2 * Math.PI); }

    private static Body New(Random random, double size, double pace, string kind, int number)
    {
        double life = kind == "dies" ? 700 + random.Next(1500) : 9000;
        return new Body { X = (random.NextDouble() - 0.5) * 0.8, Y = (random.NextDouble() - 0.5) * 0.2, VX = pace, R = size, Tall = 1.6 + random.NextDouble() * 0.8, Flip = 400, Full = life, Life = life, HideAt = 2500 + random.Next(1000), NextJoin = number * 100 + random.Next(600), Seed = random.NextDouble() };
    }

    private static bool On(Body body, double x, double y) { return Math.Abs(Around(x - body.X)) < body.R && Math.Abs(y - body.Y) < body.R * body.Tall; }

    private static List<Pilot.Seen> Draw(string kind, bool all, bool barred, List<Body> bodies, double viewX, double viewY, double focal, double wide, double high, double time, Random random, bool camera)
    {
        var seen = new List<Pilot.Seen>();
        foreach (Body body in bodies)
        {
            if (time < body.From) continue;
            double side = Around(body.X - viewX), up = body.Y - viewY;
            if (Math.Abs(side) > 1.3 || Math.Abs(up) > 1.2) continue;
            double x = camera ? focal * Math.Tan(side) : side * focal, y = camera ? -focal * Math.Tan(up) / Math.Cos(side) : -up * focal, half = body.R * focal / (camera ? Math.Cos(side) * Math.Cos(side) : 1), tall = body.R * body.Tall * focal / (camera ? Math.Cos(side) : 1), offX = camera ? 0 : wide / 2, offY = camera ? 0 : high / 2;
            double left = x - half * (1 + body.Edge[0]), right = x + half * (1 + body.Edge[1]), top = y - tall * (1 + body.Edge[2] * 0.5), bottom = y + tall * (1 + body.Edge[3] * 0.5);
            double share = kind == "short" ? 0.25 : Math.Max(0.05, body.Life / body.Full), barLeft = x - half * 1.5, barRight = barLeft + half * 3 * share, barMiddle = y - tall - half * Over, barHalf = Math.Min(Math.Max(2, half * 0.22), high * 0.012);
            if (kind == "onlyright") { barRight = x + half * 1.5; barLeft = barRight - half * 3 * share; }
            bool figure = !kind.StartsWith("only") && kind != "barself" && !(kind == "early" && time < 700) && time > body.FlashUntil && time > body.HideUntil, bar = barred && time > body.HideUntil && !(time < body.FlashUntil && kind != "barflash" && !(all && body.Seed > 0.5));
            if (figure && bar && time < body.JoinUntil) { Add(seen, Math.Min(left, barLeft) + offX, barMiddle - barHalf + offY, Math.Max(right, barRight) + offX, bottom + offY, wide, high, camera, 0.5, body, random); continue; }
            // An arm or a shadow cuts the figure in two.
            if (figure && (kind == "split" || all) && random.NextDouble() < 0.12) { double cut = top + (bottom - top) * (0.3 + 0.3 * random.NextDouble()); Add(seen, left + offX, top + offY, right + offX, cut + offY, wide, high, camera, 0.7, body, random); Add(seen, left + offX, cut + 4 + offY, right + offX, bottom + offY, wide, high, camera, 0.7, body, random); }
            else if (figure) Add(seen, left + offX, top + offY, right + offX, bottom + offY, wide, high, camera, 0.7, body, random);
            if (bar) Add(seen, barLeft + offX, barMiddle - barHalf + offY, barRight + offX, barMiddle + barHalf + offY, wide, high, camera, 0.98, body, random);
        }
        if (kind == "decoy")
        {
            double side = Around(0.55 - viewX), up = 0.1 - viewY;
            if (Math.Abs(side) < 1.2) Add(seen, focal * Math.Tan(side) - 60, -focal * Math.Tan(up) - 40, focal * Math.Tan(side) + 60, -focal * Math.Tan(up) + 40, wide, high, camera, 0.95, null, random);
        }
        // The patches come by size, not by what they belong to.
        seen.Sort(delegate(Pilot.Seen a, Pilot.Seen b) { return (b.W * b.H).CompareTo(a.W * a.H); });
        return seen;
    }

    private static void Add(List<Pilot.Seen> seen, double left, double top, double right, double bottom, double wide, double high, bool camera, double full, Body body, Random random)
    {
        double x0 = camera ? -wide / 2 : 0, y0 = camera ? -high / 2 : 0;
        left = Math.Max(x0, Math.Round(left / 2) * 2); right = Math.Min(x0 + wide, Math.Round(right / 2) * 2); top = Math.Max(y0, Math.Round(top / 2) * 2); bottom = Math.Min(y0 + high, Math.Round(bottom / 2) * 2);
        if (right - left < 2 || bottom - top < 2) return;
        var look = new Look { Across = Math.Log((right - left) / (bottom - top)), Size = Math.Log(Math.Sqrt((right - left) * (bottom - top)) / high), Full = full + 0.05 * (random.NextDouble() - 0.5) };
        for (int i = 0; i < 9; i++) look.Parts[i] = (float)(full * (0.9 + 0.2 * random.NextDouble()));
        float main = (float)look.Full;
        look.Colors[0] = main; look.Colors[7] = 1 - main; look.Around[7] = 0.6f; look.Around[8] = 0.4f;
        seen.Add(new Pilot.Seen { X = (left + right) / 2, Y = (top + bottom) / 2, W = right - left, H = bottom - top, Look = look });
    }
}
