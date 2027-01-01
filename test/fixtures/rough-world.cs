using System;
using System.Collections.Generic;
using System.Globalization;

// Made-up games for native/Pilot.cs in which one thing at a time is as rough as in real ones. Each line that this prints is one game.
// Arguments: all, or names of games and roughnesses, and trace to see one step by step.
internal static class Rough
{
    private sealed class Thing { public double X, Y, VX, VY, R, Tall = 1, Until = 1e18, From, Flip, Life, Seed; public bool There; }
    private sealed class Shown { public double At; public List<Pilot.Seen> Things; }
    private static readonly CultureInfo Plain = CultureInfo.InvariantCulture;
    private static readonly string[] Games = { "grid", "pop", "walk", "fight" };
    private static readonly string[] Roughs = { "none", "frames", "drops", "slow30", "delay", "lagjump", "accel", "zoom", "zoomhold", "recoil", "shrink", "cover", "level", "countdown", "late", "fov50", "fov70", "fov110", "fov120", "small", "wide", "sight", "split", "merge", "vanish", "step", "tremble", "specks", "squash", "invert", "wall" };
    private static bool trace;
    private static double off = 1;
    private static bool upsideNow;

    private static void Main(string[] args)
    {
        var wanted = new HashSet<string>(args);
        trace = wanted.Remove("trace");
        var known = wanted.Remove("known");
        double only = -1, onlySpeed = -1;
        foreach (string arg in args) { if (arg.StartsWith("seed=")) { only = double.Parse(arg.Substring(5), Plain); wanted.Remove(arg); } if (arg.StartsWith("off=")) { off = double.Parse(arg.Substring(4), Plain); wanted.Remove(arg); } if (arg == "upside") { upsideNow = true; wanted.Remove(arg); } if (arg.StartsWith("speed=")) { onlySpeed = double.Parse(arg.Substring(6), Plain); wanted.Remove(arg); } }
        bool anyGame = false, anyRough = false;
        foreach (string one in Games) if (wanted.Contains(one)) anyGame = true;
        foreach (string one in Roughs) if (wanted.Contains(one)) anyRough = true;
        foreach (string game in Games) if (!anyGame || wanted.Contains(game))
            foreach (string rough in Roughs) if (!anyRough || wanted.Contains(rough))
                foreach (double speed in new[] { 0.0004, 0.0015, 0.006 }) if (onlySpeed < 0 || onlySpeed == speed)
                    for (int seed = 0; seed < 8; seed++) if (only < 0 || only == seed) Play(game, rough, speed, seed, known);
    }

    private static void Play(string game, string rough, double speed, int seed, bool known)
    {
        var random = new Random(seed * 131 + 9);
        double wide = rough == "small" ? 1024 : rough == "wide" ? 3440 : 1600, high = rough == "small" ? 768 : rough == "wide" ? 1440 : 900;
        double field = rough == "fov50" ? 50 : rough == "fov70" ? 70 : rough == "fov110" ? 110 : rough == "fov120" ? 120 : 90;
        double focal = wide / 2 / Math.Tan(field * Math.PI / 360), usual = focal;
        double fps = rough == "slow30" ? 30 : new double[] { 60, 60, 90, 144 }[seed % 4], step = 1000 / fps, delay = new double[] { 25, 45, 60, 35 }[seed / 2 % 4];
        int upside = rough == "invert" || seed % 4 == 3 ? -1 : 1;
        bool hold = game == "fight";
        double viewX = 0, viewY = 0, kickX = 0, kickY = 0, top = rough == "level" ? 0.12 : 1.5, meV = 0, meFlip = 0;
        var things = new List<Thing>();
        int count = game == "grid" || game == "walk" ? 3 : 1;
        double begins = rough == "countdown" ? 3500 : 0;
        for (int i = 0; i < count; i++) things.Add(New(game, rough, random, things, begins, true));
        var pilot = new Pilot(Pilot.Way.Camera, hold ? Pilot.Fire.Hold : Pilot.Fire.Tap, wide, 90, known ? focal * speed * off : 0, known ? focal * speed * upside * off * (upsideNow ? -1 : 1) : 0, known ? delay + step : 0, known ? focal / wide * 2 : 0) { High = high };
        var screen = new Queue<Shown>();
        var inputs = new Queue<double[]>();
        double tick = 0, fired = 0, firedOn = 0, onTime = 0, inView = 0, wrongWay = 0, last = 0, longest = 0, lastGood = 0, turned = 0, measured = -1, firstRatio = 0, zoomUntil = -1, nextZoom = 6000, unmeasured = 0, wasGain = 0, wildest = 0;
        int shots = 0, hits = 0, again = 0, spins = 0, spinning = 0;
        double until = 30000, fifth = 30000;
        bool down = false;
        Shown now = null;
        for (double time = 0; time < until; time += 1)
        {
            if (time >= tick)
            {
                double passed = time - last; last = time;
                double next = step;
                if (rough == "frames") next = step * (0.5 + 1.2 * random.NextDouble());
                if (rough == "drops") { next = step * (random.NextDouble() < 0.12 ? 2 + random.Next(4) : 1); }
                if (rough == "vanish" || rough == "drops") { if (random.NextDouble() < 0.004) next += 120; }
                tick = time + next;
                double wasX = viewX, wasY = viewY;
                double mx = 0, my = 0; int shotNow = 0; bool hurry = false;
                while (inputs.Count > 0 && inputs.Peek()[0] <= time)
                {
                    double[] input = inputs.Dequeue();
                    // Half of the games turn by everything that came in since the last picture and shoot then, so a turn after a shot counts for the shot.
                    if (input[3] == 1) { shotNow++; if (seed % 2 == 1 && inputs.Count > 0) { hurry = true; break; } } else if (input[3] == 2) down = true; else if (input[3] == 3) down = false; else { mx += input[1]; my += input[2]; }
                }
                if (hurry) tick = time + 1;
                bool fired0 = shotNow > 0;
                double sense = speed * (rough == "accel" ? Math.Min(3, 0.6 + Math.Sqrt(mx * mx + my * my) * speed / Math.Max(1, passed) * 400) : 1) * (rough.StartsWith("zoom") && seed / 2 % 2 == 0 ? usual / focal : 1);
                viewX += mx * sense; viewY = Math.Max(-top, Math.Min(top, viewY - upside * my * sense));
                double far = Nearest(things, viewX, viewY, time), before = Nearest(things, wasX, wasY, time);
                if (before < 0.6 && far > before) wrongWay += far - before;
                turned += Math.Abs(viewX - wasX);
                if (rough == "step")
                {
                    if (time > meFlip) { meV = (random.Next(3) - 1) * 0.35; meFlip = time + 300 + random.Next(600); }
                    foreach (Thing thing in things) thing.X -= meV * passed / 1000;
                }
                if (rough == "zoom") { if (time > nextZoom) { zoomUntil = time + 3000; nextZoom = time + 6000; } }
                if (rough == "zoomhold") { if (down || shotNow > 0) zoomUntil = time + 1200; }
                // Zoomed in, the same mouse turns the view less, but the picture moves as far. Half of the games keep the speed of the view.
                if (rough.StartsWith("zoom")) { double to = time < zoomUntil ? usual * 2.2 : usual; focal += (to - focal) * (1 - Math.Exp(-passed / 60)); }
                for (int i = 0; i < things.Count; i++)
                {
                    Thing thing = things[i];
                    if (time > thing.Until) { things[i] = New(game, rough, random, things, time, false); continue; }
                    if (time < thing.From) continue;
                    thing.There = true;
                    if (game == "walk" || game == "fight")
                    {
                        thing.X += thing.VX * passed / 1000;
                        if (time > thing.Flip) { thing.VX = (random.Next(5) - 2) * 0.16; thing.Flip = time + 350 + random.Next(1100); }
                    }
                    if (rough == "shrink") thing.R = Math.Max(0.006, thing.R * (1 - passed / 2500));
                    bool hit = Hit(thing, viewX, viewY);
                    if (i == 0 || hit) { }
                    if (hold) { if (hit) { onTime += passed; if (down) { thing.Life -= passed; firedOn += passed; } } }
                    else if (hit && shotNow > 0) { hits++; if (hits == 5) fifth = time; shotNow--; shots++; lastGood = time; things[i] = New(game, rough, random, things, time, false); continue; }
                    if (hold && thing.Life <= 0) { hits++; if (hits == 5) fifth = time; things[i] = New(game, rough, random, things, time, false); }
                }
                shots += shotNow;
                // The sight goes up with each shot and comes back.
                if (rough == "recoil")
                {
                    if (fired0) { viewY += 0.035; kickY += 0.035; double side = (random.NextDouble() - 0.5) * 0.02; viewX += side; kickX += side; }
                    if (down) { double up = 0.10 * passed / 1000; viewY += up; viewX += (random.NextDouble() - 0.5) * 0.004; }
                    double back = 1 - Math.Exp(-passed / 120); viewY -= kickY * back; viewX -= kickX * back; kickY *= 1 - back; kickX *= 1 - back;
                }
                if (hold && down) { fired += passed; if (Nearest(things, viewX, viewY, time) < 0.05) lastGood = time; }
                bool view = false;
                foreach (Thing thing in things) if (thing.There && Math.Abs(Math.IEEERemainder(thing.X - viewX, 2 * Math.PI)) < 0.6 && Math.Abs(thing.Y - viewY) < 0.4) view = true;
                if (view) inView += passed; else lastGood = Math.Max(lastGood, time - 1);
                longest = Math.Max(longest, time - lastGood);
                double late = delay + (rough == "delay" ? 30 * Math.Sin(time / 700) + 15 * random.NextDouble() : rough == "lagjump" ? (time > 8000 ? 50 : 0) : 0);
                var drawn = Draw(rough, things, viewX, viewY, focal, wide, high, time, random);
                screen.Enqueue(new Shown { At = time + late, Things = drawn });
            }
            if (time % 3 != 0) continue;
            bool isNew = false;
            while (screen.Count > 0 && screen.Peek().At <= time) { now = screen.Dequeue(); isNew = true; }
            if (now == null) continue;
            if (isNew) pilot.Look(now.Things, now.At);
            Pilot.Act act = pilot.Decide(isNew ? now.Things : null, time);
            if (pilot.GainX == 0) unmeasured += 3;
            if (wasGain == 0 && pilot.GainX != 0) { double ratio = pilot.GainX / (focal * speed * (rough.StartsWith("zoom") && seed / 2 % 2 == 0 ? usual / focal : 1)); if (measured < 0) { measured = time; firstRatio = ratio; } else again++; if (Math.Abs(ratio - 1) > 0.25 && trace) Console.Error.WriteLine(time + " measured " + ratio); wildest = Math.Max(wildest, Math.Abs(Math.Log(Math.Max(0.01, ratio)))); }
            wasGain = pilot.GainX;
            if (pilot.Searching && spinning == 0) spins++; spinning = pilot.Searching ? 1 : 0;
            if (trace && isNew) Console.Error.WriteLine(string.Format(Plain, "{0} view {1:0.000},{2:0.000} dx {3},{4} gain {5:0.00},{6:0.00} lag {7:0} near {8:0.000} {9}{10}{11} n={12} rel={13:0.000}", time, viewX, viewY, act.Dx, act.Dy, pilot.GainX / (usual * speed), pilot.GainY / (usual * speed) * upside, pilot.Lag, Nearest(things, viewX, viewY, time), act.Shoot ? "SHOT " : "", act.Down ? "DOWN " : "", pilot.Searching ? "SEARCH" : "", now.Things.Count, now.Things.Count > 0 ? now.Things[0].X : 0));
            if (act.Dx != 0 || act.Dy != 0) inputs.Enqueue(new[] { time + 1, act.Dx, (double)act.Dy, 0 });
            if (act.Shoot) inputs.Enqueue(new[] { time + 1.2, 0, 0, 1.0 });
            if (hold && act.Down != wasDown) inputs.Enqueue(new[] { time + 1.2, 0, 0, act.Down ? 2.0 : 3 });
            wasDown = act.Down;
        }
        wasDown = false;
        Console.WriteLine(string.Format(Plain, "{{\"game\":\"{0}\",\"rough\":\"{1}\",\"speed\":{2},\"seed\":{3},\"shots\":{4},\"hits\":{5},\"clean\":{6:0.00},\"on\":{7:0.00},\"longest\":{8:0},\"wrong\":{9:0.0},\"turned\":{10:0.0},\"measured\":{11:0},\"ratio\":{12:0.00},\"ratioY\":{13:0.00},\"again\":{14},\"unmeasured\":{15:0},\"spins\":{16},\"said\":[{17},{18}],\"end\":{19:0.00},\"lag\":{20:0},\"fifth\":{21:0}}}",
            game, rough, speed, seed, shots, hits, hold ? (fired > 0 ? firedOn / fired : 0) : shots > 0 ? (double)hits / shots : 0, inView > 0 ? onTime / inView : 0, longest, wrongWay, turned, measured, firstRatio, pilot.GainY * upside / (usual * speed), again, unmeasured, spins, pilot.Hits, pilot.Misses, pilot.GainX / (usual * speed), pilot.Lag - delay, fifth));
    }
    private static bool wasDown;

    private static double Nearest(List<Thing> things, double x, double y, double time)
    {
        double least = 9;
        foreach (Thing thing in things) if (thing.There) least = Math.Min(least, Math.Sqrt(Math.Pow(Math.IEEERemainder(thing.X - x, 2 * Math.PI), 2) + Math.Pow(thing.Y - y, 2)));
        return least;
    }

    private static Thing New(string game, string rough, Random random, List<Thing> others, double time, bool first)
    {
        for (;;)
        {
            var made = new Thing { X = (random.NextDouble() - 0.5) * 1.1, Y = (random.NextDouble() - 0.5) * (rough == "level" ? 0.2 : 0.3), R = 0.022, From = time, Seed = random.NextDouble(), Life = 350 };
            if (game == "pop") { made.From = time + (first ? 0 : random.Next(700)); made.Until = made.From + 1500; }
            if (game == "walk" || game == "fight") { made.Y *= 0.3; made.Tall = 2; made.VX = (random.Next(5) - 2) * 0.16; made.Flip = time + 500; }
            if (game == "fight") made.From = time + (first ? 0 : 500);
            if (rough == "shrink") made.R = 0.05;
            if (rough == "wall" && random.NextDouble() < 0.3) made.X += random.NextDouble() < 0.5 ? -1.6 : 1.6;
            if (rough == "late") made.X += first ? 2.5 : 0;
            bool free = true;
            foreach (Thing other in others) if (Math.Abs(other.X - made.X) + Math.Abs(other.Y - made.Y) < 0.09) free = false;
            if (free) return made;
        }
    }

    private static bool Hit(Thing thing, double viewX, double viewY)
    {
        return Math.Abs(Math.IEEERemainder(thing.X - viewX, 2 * Math.PI)) < thing.R && Math.Abs(thing.Y - viewY) < thing.R * thing.Tall;
    }

    private static List<Pilot.Seen> Draw(string rough, List<Thing> things, double viewX, double viewY, double focal, double wide, double high, double time, Random random)
    {
        var seen = new List<Pilot.Seen>();
        foreach (Thing thing in things)
        {
            if (!thing.There) continue;
            if (rough == "vanish" && random.NextDouble() < 0.06) continue;
            double side = Math.IEEERemainder(thing.X - viewX, 2 * Math.PI);
            // A real view: the point in space, turned sideways and then up or down.
            double px = Math.Cos(thing.Y) * Math.Sin(side), pz = Math.Cos(thing.Y) * Math.Cos(side), py = Math.Sin(thing.Y);
            double depth = pz * Math.Cos(viewY) + py * Math.Sin(viewY), up = py * Math.Cos(viewY) - pz * Math.Sin(viewY);
            if (depth < 0.1) continue;
            double x = focal * px / depth, y = -focal * up / depth, w = 2 * thing.R * focal / depth, h = w * thing.Tall;
            double left = x - w / 2, right = x + w / 2, upper = y - h / 2, lower = y + h / 2;
            // Something in front of it hides a part now and then.
            if (rough == "cover" && Math.Sin(time / 260 + thing.Seed * 6) > 0.3) { if (thing.Seed > 0.5) left += w * 0.5; else lower -= h * 0.5; }
            // The outline of a figure changes while it walks.
            if (rough == "tremble") { left -= random.NextDouble() * w * 0.35; right += random.NextDouble() * w * 0.35; upper += random.NextDouble() * h * 0.15; }
            if (rough == "squash") { double turn = 0.35 + 0.65 * Math.Abs(Math.Cos(time / 300 + thing.Seed * 6)); double middle = (left + right) / 2; left = middle - w / 2 * turn; right = middle + w / 2 * turn; }
            left = Math.Max(-wide / 2, left); right = Math.Min(wide / 2, right); upper = Math.Max(-high / 2, upper); lower = Math.Min(high / 2, lower);
            if (right - left < 2 || lower - upper < 2) continue;
            if (rough == "split" && random.NextDouble() < 0.35) { double cut = upper + (lower - upper) * (0.3 + 0.2 * random.NextDouble()); seen.Add(Box(left, upper, right, cut)); seen.Add(Box(left, cut + 4, right, lower)); }
            else seen.Add(Box(left, upper, right, lower));
        }
        if (rough == "merge") for (int i = seen.Count - 1; i > 0; i--) for (int k = 0; k < i; k++)
        {
            Pilot.Seen a = seen[i], b = seen[k];
            if (Math.Abs(a.X - b.X) - (a.W + b.W) / 2 > 60 || Math.Abs(a.Y - b.Y) - (a.H + b.H) / 2 > 60) continue;
            seen[k] = Join(a, b); seen.RemoveAt(i); break;
        }
        if (rough == "sight")
        {
            Pilot.Seen sight = Box(-6, -6, 6, 6);
            for (int i = seen.Count - 1; i >= 0; i--) if (Math.Abs(seen[i].X) < seen[i].W / 2 + 8 && Math.Abs(seen[i].Y) < seen[i].H / 2 + 8) { sight = Join(sight, seen[i]); seen.RemoveAt(i); }
            seen.Add(sight);
        }
        if (rough == "specks") for (int i = 0; i < 3; i++) if (random.NextDouble() < 0.3) { double x = (random.NextDouble() - 0.5) * wide, y = (random.NextDouble() - 0.5) * high; seen.Add(Box(x, y, x + 8 + random.Next(20), y + 8 + random.Next(20))); }
        return seen;
    }

    private static Pilot.Seen Join(Pilot.Seen a, Pilot.Seen b)
    {
        return Box(Math.Min(a.X - a.W / 2, b.X - b.W / 2), Math.Min(a.Y - a.H / 2, b.Y - b.H / 2), Math.Max(a.X + a.W / 2, b.X + b.W / 2), Math.Max(a.Y + a.H / 2, b.Y + b.H / 2));
    }

    private static Pilot.Seen Box(double left, double top, double right, double bottom)
    {
        left = Math.Round(left / 2) * 2; top = Math.Round(top / 2) * 2; right = Math.Round(right / 2) * 2; bottom = Math.Round(bottom / 2) * 2;
        return new Pilot.Seen { X = (left + right) / 2, Y = (top + bottom) / 2, W = Math.Max(2, right - left), H = Math.Max(2, bottom - top) };
    }
}
