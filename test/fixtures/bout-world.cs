using System;
using System.Collections.Generic;

// Made-up fights for native/Bout.cs: two figures walk, jump, and hit each other, and what is found out is compared with what happened.
internal static class BoutWorld
{
    private static Pilot.Course Course(int id, double x, double y) { return new Pilot.Course { Id = id, X = x, Y = y, AtX = x, AtY = y, W = 50, H = 90, Known = true, Bar = -1 }; }

    private static void Main(string[] words)
    {
        string way = words[0];
        var bout = new Bout();
        var random = new Random(3);
        double x = 400, y = 500, vx = 0, vy = 0, fx = 700, fy = 500, fvx = 0, fvy = 0, next = 1500, away = -1, gain = 0;
        bool lively = way == "lively";
        double dash = 0, dashUntil = 0;
        int hits = 0, taken = 0, downs = 0, id = 1, turn = 0;
        for (double now = 0; now < 60000; now += 8)
        {
            bool stunned = !lively && Math.Abs(fvx) > 0.5, flung = Math.Abs(vx) > 0.5;
            // They walk about, and the other one jumps now and then.
            if (!stunned) fvx = (Math.Sin(now / 900) + (fx < 300 ? 1 : fx > 1300 ? -1 : 0)) * 0.3;
            if (!stunned && fy >= 500 && random.Next(150) == 0) fvy = -0.9;
            // Somebody who plays well dashes and jumps away all the time, and is lost from sight now and then.
            if (lively) { if (now > dashUntil && random.Next(90) == 0) { dashUntil = now + 220; dash = (random.Next(2) * 2 - 1) * 1.0; if (random.Next(2) == 0) fvy = -1.1; } if (now < dashUntil) fvx = dash; }
            if (!flung) vx = way == "air" ? 0 : Math.Max(-0.35, Math.Min(0.35, (fx - x) * 0.01));
            if (now >= next && away < 0)
            {
                next = now + (lively ? 300 : 900); turn++;
                if (turn % 5 == 0 && y >= 500) { bout.Did("J", false, now); vy = -1.3; }
                else
                {
                    bout.Did("K", true, now);
                    bool near = Math.Abs(fx - x) < 110 && Math.Abs(fy - y) < 90;
                    if (near && way != "air" && way != "miss" && !lively) { double to = Math.Sign(fx - x + 0.01); fvx = to * 1.4; fvy = -0.8; hits++; if (hits % 6 == 0) away = now + 120; }
                }
            }
            if (way == "hurt" && now % 2500 < 8 && Math.Abs(fx - x) < 130 && Math.Abs(fy - y) < 90) { vx = -Math.Sign(fx - x + 0.01) * 1.4; vy = -0.7; taken++; }
            vx *= flung ? 0.985 : 1; fvx *= stunned ? 0.985 : 1;
            x += vx * 8; fx += fvx * 8; y += vy * 8; fy += fvy * 8;
            if (y < 500) vy += 0.0025 * 8; else { y = 500; vy = Math.Min(0, vy); }
            if (fy < 500) fvy += 0.0025 * 8; else { fy = 500; fvy = Math.Min(0, fvy); }
            x = Math.Max(100, Math.Min(1500, x)); fx = Math.Max(100, Math.Min(1500, fx));
            var others = new List<Pilot.Course>();
            if (away > 0 && now > away)
            {
                // Out of the picture, and back in the middle after a while
                if (now <= away + 8) downs++;
                if (now > away + 2500) { away = -1; id++; fx = 900; fy = 200; fvx = fvy = 0; }
            }
            else if (lively && now % 7000 > 5000) { if (now % 7000 > 6900) id++; }
            else others.Add(Course(id, fx + random.NextDouble() * 3, fy + random.NextDouble() * 3));
            gain += bout.See(Course(1000, x + random.NextDouble() * 3, y + random.NextDouble() * 3), others, flung ? 0 : Math.Sign(vx), now);
        }
        string found = "";
        foreach (object one in bout.Found()) found += (found == "" ? "" : ",") + "\"" + one.ToString().Replace("\"", "") + "\"";
        Console.WriteLine("{\"hits\":" + hits + ",\"landed\":" + bout.Landed + ",\"gaveTaken\":" + taken + ",\"taken\":" + bout.Taken + ",\"out\":" + downs + ",\"downs\":" + bout.Downs + ",\"gain\":" + gain + ",\"found\":[" + found + "],\"picks\":" + Picked() + "}");
    }

    // A figure with a red scarf in front of a sky, a ground, and another figure in the same gray
    private static string Picked()
    {
        Func<int, int, int> at = delegate(int x, int y)
        {
            if (x > 300 && x < 340 && y > 200 && y < 280) return y < 225 ? 0xd02020 : 0x707070;
            if (x > 500 && x < 540 && y > 200 && y < 280) return 0x707070;
            return y > 280 ? 0x305030 : 0x80a0e0;
        };
        Func<int, int, bool> fits = delegate(int a, int b) { return Math.Abs((a >> 16 & 255) - (b >> 16 & 255)) + Math.Abs((a >> 8 & 255) - (b >> 8 & 255)) + Math.Abs((a & 255) - (b & 255)) < 60; };
        return "[" + Picks.Color(at, 800, 450, 320, 240, 35, fits) + "," + Picks.Color(at, 800, 450, 650, 120, 35, fits) + "]";
    }
}
