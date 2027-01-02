using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;

// Figures that fight in front of a scene that moves too, seen from the side: sparks at every hit, figures that flash white when hit, things that are thrown, a
// platform that goes to and fro, and something in the background that goes around all the time. Counts how often what Movers gives as a target is an opponent,
// and how often what it gives as the own figure is that.
// Arguments: scene, seeds, seconds. Scenes: "fight" one opponent, "twins" one with nearly the same colors, "many" three opponents, "late" a second one that comes
// later, "waits" one that often stands still for seconds, "swarm" only small things that come at the figure, "big" an opponent three times as tall, "pointer" one opponent
// and a pointer that the game draws where the cursor is, a moment late, "hunt" the same pointer after small things, without keys. "blind" after that: nobody tells
// where the cursor is. One line of JSON.
internal static class FiguresWorld
{
    private const int Wide = 960, High = 540, Floor = 430, Least = 60;
    private sealed class Body { public double X, Y = Floor, VX, VY, Pushed, FlashUntil, Goes, Until, StrikeUntil, HitReady, From; public int Broad, Tall, Head, Trunk, Legs, Faces = 1; public bool Small; }
    private sealed class Bit { public double X, Y, VX, VY, Born, Until, Size; public int Color; public bool Thrown; }

    private static int looks, given, good, possible, found, near, chosen, right, wrong, swaps;
    private static double worst, spent;
    // What was taken for a target or for the own figure, and was not
    private static readonly SortedDictionary<string, int> mistaken = new SortedDictionary<string, int>();

    private static void Main(string[] args)
    {
        for (int seed = 0; seed < int.Parse(args[1]); seed++) Play(args[0], seed, double.Parse(args[2], CultureInfo.InvariantCulture) * 1000, args.Length > 3);
        Console.WriteLine(string.Format(CultureInfo.InvariantCulture, "{{\"looks\":{0},\"targetsRight\":{1:0.000},\"opponentsFound\":{2:0.000},\"nearestRight\":{3:0.000},\"ownRight\":{4:0.000},\"ownWrong\":{5:0.000},\"swaps\":{6},\"slowestFound\":{7:0},\"perLook\":{8:0.00},\"mistaken\":\"{9}\"}}",
            looks, good / Math.Max(1.0, given), found / Math.Max(1.0, possible), near / Math.Max(1.0, chosen), right / (double)looks, wrong / (double)looks, swaps, worst, spent / looks, string.Join(" ", new List<string>(Told()).ToArray())));
    }

    private static IEnumerable<string> Told() { foreach (var one in mistaken) yield return one.Key + ":" + one.Value; }
    private static void Mistake(string what) { int count; mistaken.TryGetValue(what, out count); mistaken[what] = count + 1; }

    private static int Noise(int x, int y) { int n = x * 374761393 + y * 668265263; n = (n ^ n >> 13) * 1274126177; return (n ^ n >> 16) & 255; }

    private static void Play(string scene, int seed, double end, bool blind)
    {
        var random = new Random(seed * 7919 + 5);
        bool hunt = scene == "hunt", points = hunt || scene == "pointer";
        var movers = new Movers(hunt ? 0 : 3);
        if (hunt) scene = "swarm";
        double cursorX = 480, cursorY = 200, goX = 480, goY = 200, goesAt = 0;
        var way = new List<double[]>();
        var me = new Body { X = 300, Broad = 34, Tall = 88, Head = 0xE8B890, Trunk = 0x2858D0, Legs = 0x303848 };
        var others = new List<Body>();
        int count = scene == "many" ? 3 : scene == "swarm" ? 0 : 1;
        int[] trunks = { 0xC83030, 0xD0A020, 0x8030B0 };
        for (int i = 0; i < count; i++) others.Add(new Body { X = 560 + i * 130, Broad = 38, Tall = 94, Head = 0xC89060, Trunk = trunks[i], Legs = 0x502818 });
        if (scene == "twins") { others[0].Head = me.Head; others[0].Legs = me.Legs; others[0].Trunk = 0x2890D0; others[0].Tall = me.Tall; others[0].Broad = me.Broad; }
        if (scene == "big") { others[0].Tall = 260; others[0].Broad = 110; }
        var bits = new List<Bit>();
        int keys = 0; double keysUntil = 0, thrownAt = 1500, comes = 0;
        bool wasWrong = false;
        var watch = new Stopwatch();
        for (double time = 0; time < end; time += 16)
        {
            // Who goes where
            if (time > keysUntil) { keysUntil = time + 150 + random.Next(600); double to = others.Count > 0 ? others[0].X - me.X : random.Next(-1, 2); keys = random.NextDouble() < 0.2 ? 0 : random.NextDouble() < 0.7 == to > 0 ? 2 : 1; }
            movers.Pressed(keys, time);
            me.Goes = ((keys & 2) != 0 ? 1 : 0) - ((keys & 1) != 0 ? 1 : 0);
            if (scene == "late" && others.Count == 1 && time > 12000) others.Add(new Body { X = -20, From = time, Broad = 38, Tall = 94, Head = 0xC89060, Trunk = trunks[1], Legs = 0x502818, Goes = 1, Until = time + 900 });
            if (scene == "swarm" && time > comes) { comes = time + 900 + random.Next(900); int side = random.Next(2) * 2 - 1; others.Add(new Body { Small = true, X = side > 0 ? -10 : Wide + 10, Y = Floor - random.Next(60), From = time, Broad = 22, Tall = 22, Head = 0x40D060, Trunk = 0x40D060, Legs = 0x40D060, Goes = side, VX = side * 0.16 }); }
            foreach (Body one in others)
            {
                if (one.Small) { one.X += one.VX * 16; continue; }
                if (time < one.Until) continue;
                bool waits = random.NextDouble() < (scene == "waits" ? 0.35 : 0.12);
                one.Until = time + (waits ? scene == "waits" ? 2500 : 500 : 200 + random.Next(700));
                one.Goes = waits ? 0 : (random.NextDouble() < 0.65 ? 1 : -1) * Math.Sign(me.X - one.X);
            }
            if (others.RemoveAll(delegate(Body one) { return one.Small && (one.X < -20 || one.X > Wide + 20 || Math.Abs(one.X - me.X) < 14); }) > 0) Burst(bits, random, me.X, me.Y - 40, time);
            var all = new List<Body>(others); all.Add(me);
            foreach (Body one in all)
            {
                if (one.Small) continue;
                one.VX += ((one.Goes * (one == me ? 0.24 : 0.2)) - one.VX) * 0.25;
                if (one.Goes != 0) one.Faces = Math.Sign(one.Goes);
                if (one.Y >= Floor && one.Goes != 0 && random.NextDouble() < 0.012) one.VY = -0.72;
                one.VY += 0.0019 * 16; one.Y += one.VY * 16; if (one.Y >= Floor) { one.Y = Floor; one.VY = 0; }
                one.Pushed *= 0.9;
                one.X += (one.VX + one.Pushed) * 16;
                if (one.From == 0 || time - one.From > 1500) one.X = Math.Max(30, Math.Min(Wide - 30, one.X));
            }
            foreach (Body one in others)
            {
                if (one.Small || Math.Abs(one.X - me.X) > 60 + one.Broad / 2 || Math.Abs(one.Y - me.Y) > 70 || random.NextDouble() > 0.06) continue;
                bool mine = random.Next(2) == 0;
                Body by = mine ? me : one, hit = mine ? one : me;
                if (time < by.HitReady) continue;
                by.HitReady = time + 350; by.StrikeUntil = time + 130; by.Faces = Math.Sign(hit.X - by.X + 0.01);
                hit.FlashUntil = time + 110; hit.Pushed = by.Faces * (random.NextDouble() < 0.25 ? 1.3 : 0.35); if (random.NextDouble() < 0.25) hit.VY = -0.6;
                Burst(bits, random, (one.X + me.X) / 2, me.Y - 50, time);
            }
            if (time > thrownAt && others.Count > 0 && !others[0].Small)
            {
                thrownAt = time + 1500 + random.Next(2500);
                Body by = random.Next(2) == 0 ? me : others[random.Next(others.Count)];
                bits.Add(new Bit { X = by.X, Y = by.Y - 55, VX = by.Faces * 0.55, VY = -0.2, Born = time, Until = time + 1100, Size = 18, Color = 0x50E0E0, Thrown = true });
            }
            foreach (Bit one in bits) { one.X += one.VX * 16; one.Y += one.VY * 16; one.VY += one.Thrown ? 0.006 : 0.01; }
            bits.RemoveAll(delegate(Bit one) { return time > one.Until || one.Y > Floor && one.Thrown; });
            // The cursor jumps to somebody and stays on them for a while, as an aim does.
            if (time > goesAt) { goesAt = time + 500 + random.Next(1500); goX = random.Next(Wide); goY = random.Next(60, Floor); }
            Body aimed = others.Count > 0 && (int)(time / 1700) % 3 != 0 ? others[0] : null;
            cursorX += Math.Max(-60, Math.Min(60, ((aimed != null ? aimed.X : goX) - cursorX) * 0.35)); cursorY += Math.Max(-60, Math.Min(60, ((aimed != null ? aimed.Y - aimed.Tall / 2 : goY) - cursorY) * 0.35));
            way.Add(new[] { cursorX, cursorY });
            double pointX = points ? way[Math.Max(0, way.Count - 3)][0] + 6 : -999, pointY = points ? way[Math.Max(0, way.Count - 3)][1] + 9 : -999;
            if (points && !blind) movers.Cursor(cursorX, cursorY, time);
            // What there is to see
            double platform = 480 + 200 * Tri(time / 5200), bird = time / 6000 % 1 * (Wide + 160) - 80, wheel = time / 900, walker = 700 + 90 * Tri(time / 3100);
            Func<int, int, int> at = delegate(int x, int y)
            {
                if (Math.Abs(x - pointX) < 8 && Math.Abs(y - pointY) < 11) return 0xF050C0;
                foreach (Bit one in bits) { double size = one.Thrown ? one.Size : one.Size * (one.Until - time) / (one.Until - one.Born); if (Math.Abs(x - one.X) < size / 2 && Math.Abs(y - one.Y) < size / 2) return one.Color; }
                for (int i = -1; i < others.Count; i++)
                {
                    Body one = i < 0 ? me : others[i];
                    double up = one.Y - y, aside = x - one.X;
                    if (up < 0 || up >= one.Tall || Math.Abs(aside) > one.Broad * 2) continue;
                    bool inside;
                    if (one.Small) inside = Math.Abs(aside) < one.Broad / 2;
                    else if (up > one.Tall * 0.75) inside = Math.Abs(aside) < one.Broad * 0.3;
                    else if (up > one.Tall * 0.35) inside = Math.Abs(aside) < one.Broad * 0.5 || time < one.StrikeUntil && up > one.Tall * 0.55 && up < one.Tall * 0.68 && aside * one.Faces > 0 && Math.Abs(aside) < one.Broad * 1.6;
                    else { double step = Math.Sin(one.X / 14) * one.Broad * 0.35 * (1 - up / (one.Tall * 0.35)); inside = Math.Abs(aside - step) < one.Broad * 0.2 || Math.Abs(aside + step) < one.Broad * 0.2; }
                    if (!inside) continue;
                    if (time < one.FlashUntil) return 0xFFFFFF;
                    return up > one.Tall * 0.75 ? one.Head : up > one.Tall * 0.35 ? one.Trunk : one.Legs;
                }
                if (Math.Abs(x - platform) < 75 && y > 290 && y < 306) return 0x907040;
                // Somebody small who walks to and fro behind it all
                if (Math.Abs(x - walker) < 9 && y > 215 && y < 262) return 0x60A070;
                if (Math.Abs(x - bird) < 20 && Math.Abs(y - 90 - 12 * Math.Sin(time / 200)) < 7) return 0x181818;
                double wx = x - 130, wy = y - 190;
                if (wx * wx + wy * wy < 70 * 70 && Math.Abs(wx * Math.Sin(wheel) - wy * Math.Cos(wheel)) < 7) return 0xE0E0E8;
                int grain = Noise(x / 24, y / 24) >> 4;
                return y > Floor ? 0x405838 + grain * 0x010101 : 0x7090B0 + grain * 0x010101;
            };
            var seen = new List<Pilot.Seen>();
            watch.Restart();
            movers.Look(at, Wide, High, time, true, true, 0, 0, seen);
            spent += watch.Elapsed.TotalMilliseconds;
            if (time < 4000) continue;
            looks++;
            Pilot.Seen? closest = null, own = null;
            Func<Pilot.Seen, string> what = delegate(Pilot.Seen one)
            {
                if (On(one, me)) return "self";
                foreach (Body body in others) if (On(one, body)) return "opponent";
                if (Math.Abs(one.X - pointX) < 14 && Math.Abs(one.Y - pointY) < 14) return "pointer";
                if (Math.Abs(one.X - platform) < 50 && Math.Abs(one.Y - 298) < 20) return "platform";
                if (Math.Abs(one.X - walker) < 25 && Math.Abs(one.Y - 238) < 30) return "walker";
                if (Math.Abs(one.X - bird) < 30 && Math.Abs(one.Y - 90) < 30) return "bird";
                if (Math.Abs(one.X - 130) < 75 && Math.Abs(one.Y - 190) < 75) return "wheel";
                foreach (Bit bit in bits) if (Math.Abs(one.X - bit.X) < 40 && Math.Abs(one.Y - bit.Y) < 40) return bit.Thrown ? "thrown" : "spark";
                foreach (Body body in others) if (Math.Abs(one.X - body.X) < body.Broad * 2 && Math.Abs(one.Y - body.Y + body.Tall / 2) < body.Tall) return "besideOpponent";
                return Math.Abs(one.X - me.X) < 70 && Math.Abs(one.Y - me.Y + 44) < 90 ? "besideSelf" : "nothing";
            };
            foreach (Pilot.Seen one in seen)
            {
                if (one.Kind == 2) { own = one; continue; }
                given++;
                if (others.Exists(delegate(Body body) { return On(one, body); })) good++; else Mistake(what(one));
                if (closest == null || Math.Abs(one.X - me.X) < Math.Abs(closest.Value.X - me.X)) closest = one;
            }
            if (closest != null) { chosen++; if (others.Exists(delegate(Body body) { return On(closest.Value, body); })) near++; }
            foreach (Body body in others)
            {
                // Who only comes in at the edge is not there yet.
                if (body.From > 0 && time - body.From < 1000) continue;
                possible++;
                if (seen.Exists(delegate(Pilot.Seen one) { return one.Kind == 0 && On(one, body); })) found++;
            }
            foreach (Body body in others) if (body.From > 0 && !body.Small && body.Broad > 0 && seen.Exists(delegate(Pilot.Seen one) { return one.Kind == 0 && On(one, body); })) { worst = Math.Max(worst, time - body.From); body.From = 0; }
            if (own == null) Mistake("own=none");
            else if (On(own.Value, me)) { right++; wasWrong = false; }
            else { wrong++; Mistake("own=" + what(own.Value)); if (!wasWrong) swaps++; wasWrong = true; }
        }
    }

    private static void Burst(List<Bit> bits, Random random, double x, double y, double time)
    {
        for (int i = 0; i < 9; i++)
        {
            double way = random.NextDouble() * 6.28, fast = 0.1 + random.NextDouble() * 0.35;
            bits.Add(new Bit { X = x, Y = y, VX = Math.Cos(way) * fast, VY = Math.Sin(way) * fast - 0.1, Born = time, Until = time + 180 + random.Next(350), Size = 12 + random.Next(20), Color = random.Next(2) == 0 ? 0xFFE040 : 0xFF9020 });
        }
    }

    private static double Tri(double t) { t -= Math.Floor(t); return t < 0.5 ? t * 4 - 1 : 3 - t * 4; }
    private static bool On(Pilot.Seen one, Body body) { return Math.Abs(one.X - body.X) < Math.Max(18, body.Broad * 0.7) && Math.Abs(one.Y - (body.Y - body.Tall / 2)) < Math.Max(18, body.Tall * 0.45) && one.H > body.Tall * 0.35 && one.H < body.Tall * 2; }
}
