using System;
using System.Collections.Generic;

// A made-up game seen from the side, for native/Ground.cs: a large platform over an abyss, smaller ones above it, and a figure that is knocked out
// over the edge again and again. The code only sees the picture and where the figures are. Clouds and hills have upper edges too, but nobody can
// stand on them. The view moves and comes closer a little.
// "checks" tries one thing each. Otherwise the arguments are how many jumps there are in the air, which key jumps (up or act), and near or wide (where the smaller platforms are).
// It tells how often the figure fell in a minute, how often that was after it went out by itself (own), how often it was out, how often it came back, and for how many of them there was any way back at all.
internal static class EdgeWorld
{
    private const int Wide = 640, High = 360, Tall = 32;
    private const double Pull = 0.0012, Lift = 0.43, Pace = 0.2;
    private static double[][] places;

    private struct Body { public double X, Y, VX, VY; public int Left; public bool On; }

    // One step of the game. way: -1, 0, or 1. Everything but the first platform can be jumped through from below.
    private static void Step(ref Body b, int way, bool jump, int jumps, double time)
    {
        if (time > 0) b.VX += (way * Pace - b.VX) * (b.On ? 0.2 : 0.06);
        b.VY = Math.Min(0.55, b.VY + Pull * 16);
        if (jump && b.Left > 0) { b.VY = -Lift; if (!b.On) b.Left--; }
        double x = b.X, y = b.Y;
        b.X += b.VX * 16; b.Y += b.VY * 16; b.On = false;
        foreach (double[] one in places) if (y <= one[2] + 0.01 && b.Y >= one[2] && b.X > one[0] - 4 && b.X < one[1] + 4) { b.Y = one[2]; b.VY = 0; b.Left = jumps; b.On = true; }
        double[] main = places[0];
        if (b.Y > main[2] + 1 && b.Y - Tall < main[2] + 44 && b.X > main[0] - 9 && b.X < main[1] + 9)
        {
            if (x <= main[0] - 9) { b.X = main[0] - 9; b.VX = 0; } else if (x >= main[1] + 9) { b.X = main[1] + 9; b.VX = 0; } else { b.Y = main[2] + 44 + Tall; b.VY = Math.Max(0, b.VY); }
        }
    }

    // Whether any way back was there: always toward the middle, with each jump at any time
    private static bool Possible(Body b, int jumps, int depth)
    {
        for (int i = 0; i < 260; i++)
        {
            if (b.On) return true;
            if (b.Y > High + 50) return false;
            if (i % 6 == 0 && b.Left > 0 && depth < 4) { Body other = b; Step(ref other, other.X < 320 ? 1 : -1, true, jumps, 1); if (Possible(other, jumps, depth + 1)) return true; }
            Step(ref b, b.X < 320 ? 1 : -1, false, jumps, 1);
        }
        return false;
    }

    private static bool Above(double x, double y) { foreach (double[] one in places) if (x > one[0] - 4 && x < one[1] + 4 && y <= one[2] + 1) return true; return false; }

    private static Pilot.Course At(double x, double y, double vx = 0, double vy = 0) { return new Pilot.Course { X = x, Y = y, VX = vx, VY = vy, W = 20, H = Tall, Known = true, Id = 1, Bar = -1 }; }

    // What must stay as it is where nothing ends or nothing falls, and what an attack that steers must not do over the edge
    private static string Checks()
    {
        var said = new List<string>();
        var none = new List<Pilot.Course>();
        Func<int, int, int> endless = delegate(int x, int y) { return y > 230 ? 0x604030 : 0xA0A0B0; }, ends = delegate(int x, int y) { return y > 230 && y < 270 && x > 170 && x < 470 ? 0x604030 : 0xA0A0B0; };
        foreach (bool? side in new bool?[] { true, false })
        {
            var ground = new Ground(true, true, false, side);
            bool same = true, known = false;
            for (int i = 0; i < 200; i++)
            {
                // It walks out of the picture nearly, and then it is in the air.
                double x = 320 + i * 1.5, y = i < 150 ? 214 : 214 - (i - 150); Pilot.Course me = At(x, y, 0.09, i < 150 ? 0 : -0.06);
                ground.Look(side == true ? endless : ends, Wide, High, me, 1000 + i * 16);
                Walker.Keys next = ground.Keep(new Walker.Keys { Right = true }, me, none, false, 1000 + i * 16);
                // Where it stands still against its key it hops, which is not asked here.
                same &= next.Right && !next.Left && !ground.Out; known |= ground.Surfaces.Count > 0;
            }
            said.Add((same ? "true" : "false") + "," + (known ? "true" : "false"));
        }
        var edge = new Ground(true, true, false, true);
        for (int i = 0; i < 40; i++) edge.Look(ends, Wide, High, At(440, 214), 1000 + i * 16);
        bool inside = edge.Out;
        // Thrown out and still going up: toward the ground, no jump yet, and no key for down although something else steers.
        Walker.Keys keys = new Walker.Keys { Right = true, Down = true }; bool early = false;
        for (int i = 0; i < 20; i++) { Pilot.Course me = At(500 + i, 180 - i, 0.1, -0.1); edge.Look(ends, Wide, High, me, 1700 + i * 16); keys = edge.Keep(new Walker.Keys { Right = true, Down = true }, me, none, true, 1700 + i * 16); early |= keys.Up; }
        said.Add((!inside && edge.Out && keys.Left && !keys.Right && !keys.Down && !early) ? "true" : "false");
        return "[" + string.Join(",", said.ToArray()) + "]";
    }

    private static void Main(string[] args)
    {
        if (args[0] == "checks") { Console.WriteLine(Checks()); return; }
        int jumps = int.Parse(args[0]); bool byUp = args[1] == "up", near = args[2] == "near";
        places = near ? new[] { new double[] { 170, 470, 230 }, new double[] { 205, 285, 172 }, new double[] { 355, 435, 172 } }
            : new[] { new double[] { 210, 430, 230 }, new double[] { 110, 175, 200 }, new double[] { 465, 530, 200 } };
        int falls = 0, outs = 0, backs = 0, could = 0, own = 0, ownFalls = 0, early = 0, wrong = 0; double minutes = 0, closeBy = 0, all = 0, ticks = 0, most = 0, looks = 0; Ground ground = null;
        for (int seed = 0; seed < 6; seed++)
        {
            var random = new Random(seed * 7 + 3);
            var shade = new int[97]; for (int i = 0; i < shade.Length; i++) shade[i] = random.Next(22);
            double care = ground == null ? 1 : ground.Care;
            ground = new Ground(true, true, !byUp, true) { Care = care };
            var walker = new Walker(true, true, !byUp, Wide);
            var me = new Body { X = 320, Y = 230, Left = jumps }; var foe = new Body { X = 400, Y = 230 };
            int foeOn = 0; double foeGoal = 400, foeUntil = 0, knockAt = 4500, stunned = 0, lost = 0, wasX = 320, wasY = 214, vx = 0, vy = 0;
            bool was = false, out1 = false, hit = false, possible = false; Walker.Keys next = new Walker.Keys(), sent = next, late = next;
            for (double now = 1000; now < 61000; now += 16)
            {
                minutes += 16 / 60000.0;
                double view = Math.Sin(now / 2900) * 30, high = Math.Sin(now / 2100) * 12, zoom = 1 + 0.05 * Math.Sin(now / 3700);
                // The other one goes from platform to platform, and now and then out over the edge.
                if (now > foeUntil) { foeUntil = now + 1200 + random.Next(2200); foeOn = near || random.Next(2) == 0 ? random.Next(places.Length) : 0; double[] one = places[foeOn]; foeGoal = random.Next(4) == 0 ? (random.Next(2) == 0 ? one[0] - 50 : one[1] + 50) : one[0] + 8 + random.NextDouble() * (one[1] - one[0] - 16); }
                double foeX = foe.X, foeY = foe.Y;
                foe.X += Math.Max(-2.6, Math.Min(2.6, foeGoal - foe.X));
                double stand = places[foeOn][2] - (foe.X < places[foeOn][0] || foe.X > places[foeOn][1] ? 30 + 20 * Math.Sin(now / 150) : 0);
                foe.Y += Math.Max(-4, Math.Min(4, stand - foe.Y));
                if (now < lost) { ground.Missing(now); continue; }
                // The keys arrive a little later.
                Walker.Keys keys = late; late = sent; sent = next;
                bool pressed = byUp ? keys.Up : keys.Act;
                if (now > knockAt && me.On)
                {
                    // Knocked out over the nearer edge, or over the other one now and then
                    int way = random.Next(5) == 0 ? (me.X < 320 ? 1 : -1) : me.X < 320 ? -1 : 1;
                    double far = way < 0 ? me.X - places[0][0] : places[0][1] - me.X;
                    me.VX = way * (0.24 + 0.001 * far + random.NextDouble() * 0.14); me.VY = -0.25 - random.NextDouble() * 0.3; me.On = false; me.Y -= 2;
                    stunned = now + 250 + random.Next(450); hit = true; knockAt = now + 3800 + random.Next(2500);
                }
                bool held = now < stunned;
                Step(ref me, held ? 0 : (keys.Right ? 1 : 0) - (keys.Left ? 1 : 0), pressed && !was && !held, jumps, held ? 0 : 1);
                was = pressed;
                if (!held && !me.On && !out1 && !Above(me.X, me.Y)) { out1 = true; outs++; if (!hit) own++; possible = Possible(me, jumps, 0); if (possible) could++; }
                if (me.On) { if (out1) backs++; out1 = false; if (!held) hit = false; }
                if (me.Y > High + 60) { falls++; if (!hit) ownFalls++; out1 = hit = false; me = new Body { X = 320, Y = 230, Left = jumps }; lost = now + 1200; next = sent = late = new Walker.Keys(); knockAt = Math.Max(knockAt, now + 3200); wasX = 320; wasY = 214; continue; }
                all += 16; if (Math.Abs(me.X - foe.X) < 40 && Math.Abs(me.Y - foe.Y) < 30) closeBy += 16;
                double seenX = (me.X - view) * zoom, seenY = (me.Y - 16 - high) * zoom, otherX = (foe.X - view) * zoom, otherY = (foe.Y - 16 - high) * zoom;
                Func<int, int, int> at = delegate(int px, int py)
                {
                    double wx = px / zoom + view, wy = py / zoom + high; int light = 160 - py / 6, blue = 20;
                    if (wy > 250 + 24 * Math.Sin(wx / 70)) { light -= 16; blue = 8; }
                    foreach (double cloud in new[] { 60.0, 330, 560 }) if (Math.Abs(wx - cloud) < 45 && wy > 90 + cloud / 12 && wy < 108 + cloud / 12) { light = 205; blue = 30; }
                    for (int i = 0; i < places.Length; i++) { double[] one = places[i]; if (wx > one[0] && wx < one[1] && wy > one[2] && wy < one[2] + (i == 0 ? 44 : 9)) { light = (wy < one[2] + 5 ? 92 : 62) + shade[((int)wx / 7 + (int)(wy / 9) * 13) % 97] / (wy < one[2] + 5 ? 3 : 1); blue = -20; } }
                    if (Math.Abs(px - otherX) < 10 && Math.Abs(py - otherY) < 16) { light = 220; blue = 0; }
                    if (Math.Abs(px - seenX) < 10 && Math.Abs(py - seenY) < 16) { light = 30; blue = 0; }
                    return light << 16 | light << 8 | Math.Min(255, light + blue);
                };
                // What was found is never quite exact, and it is followed like native/Pilot.cs does it: what comes next is expected from the speed.
                double offX = seenX + random.NextDouble() - 0.5 - wasX - vx * 16, offY = seenY + random.NextDouble() - 0.5 - wasY - vy * 16;
                double x = wasX + vx * 16 + 0.6 * offX, y = wasY + vy * 16 + 0.6 * offY;
                vx += 0.25 * offX / 16; vy += 0.25 * offY / 16; wasX = x; wasY = y;
                var it = new Pilot.Course { X = x, Y = y, VX = vx, VY = vy, W = 20 * zoom, H = Tall * zoom, Known = true, Id = 1, Bar = -1 };
                var goals = new List<Pilot.Course> { new Pilot.Course { X = otherX, Y = otherY, VX = (foe.X - foeX) * zoom / 16, VY = (foe.Y - foeY) * zoom / 16, W = 20 * zoom, H = Tall * zoom, Known = true, Id = 7, Bar = -1 } };
                next = walker.Decide(it, goals, new List<Pilot.Course>(), 0, 0, Wide, High, now);
                long began = System.Diagnostics.Stopwatch.GetTimestamp();
                ground.Look(at, Wide, High, it, now, goals);
                double took = (System.Diagnostics.Stopwatch.GetTimestamp() - began) * 1000.0 / System.Diagnostics.Stopwatch.Frequency;
                ticks += took; most = Math.Max(most, took); looks++;
                next = ground.Keep(next, it, goals, false, now);
                ground.Pressed(next, now);
                Seen(ground, view, high, zoom, now, ref early, ref wrong);
            }
        }
        Console.WriteLine(string.Format(System.Globalization.CultureInfo.InvariantCulture, "{{\"falls\":{0:0.00},\"outs\":{1},\"possible\":{2},\"back\":{3:0.00},\"ownOuts\":{4},\"ownFalls\":{10},\"near\":{5:0.00},\"early\":{6},\"wrong\":{7},\"each\":{8:0.000},\"most\":{9:0.0}}}", falls / minutes, outs, could, outs == 0 ? 0 : backs / (double)outs, own, closeBy / all, early, wrong, ticks / looks, most, ownFalls));
    }

    // early: how many of the platforms it knows after three seconds. wrong: how many places it takes for ground that are none.
    private static void Seen(Ground ground, double view, double high, double zoom, double now, ref int early, ref int wrong)
    {
        bool first = now > 3990 && now < 4007;
        if (!first && (int)now % 1600 >= 16) return;
        foreach (double[] one in ground.Surfaces)
        {
            double from = one[0] / zoom + view, to = one[1] / zoom + view, top = one[2] / zoom + high;
            bool right = false;
            foreach (double[] real in places) if (Math.Abs(real[2] - top) < 7 && Math.Abs(real[0] - from) < 16 && Math.Abs(real[1] - to) < 16) right = true;
            if (!right) wrong++; else if (first) early++;
        }
    }
}
