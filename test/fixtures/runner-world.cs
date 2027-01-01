using System;
using System.Collections.Generic;
using System.Globalization;

// A made-up endless runner for native/Runner.cs: a road with grain and changing light into the depth, grass beside it, and obstacles in
// colors that nobody told. Each line is a minute of play with or without the help: how often it was lost.
// In "center" the place of the figure was given and not that of its feet.
internal static class World
{
    private sealed class Block { public double Z, From, To; public int Kind, Color; }
    private const int Wide = 1280, High = 720;
    private const double Horizon = 250, Feet = 560, Near = 4;

    private static void Main()
    {
        foreach (bool helped in new[] { true, false })
            foreach (string kind in new[] { "aside", "mixed", "center" })
                for (int seed = 0; seed < 8; seed++) Run(kind, seed, helped);
    }

    private static void Run(string kind, int seed, bool helped)
    {
        var random = new Random(seed * 31 + 7);
        int road = random.Next(70, 190) << 16 | random.Next(70, 190) << 8 | random.Next(70, 190), grass = 0x2f8f3a;
        var blocks = new List<Block>();
        double x = 0, speed = 0.011 + seed * 0.0006, nextBlock = 2500, jumpAt = -1e9, duckAt = -1e9, lostAt = -1e9;
        int lost = 0;
        // Each kind of obstacle has its color in a game.
        var colors = new int[3];
        for (int i = 0; i < 3; i++) do colors[i] = random.Next(0x1000000); while (Apart(colors[i], road) < 110);
        var path = new Runner(true, true, true);
        var delayed = new Queue<Walker.Keys>();
        for (double time = 0; time < 60000; time += 16)
        {
            if (time > nextBlock)
            {
                nextBlock = time + 1100 + random.Next(700);
                int type = kind != "mixed" ? 0 : random.Next(3);
                double from = type == 0 ? -3 + random.NextDouble() * 3.4 : -3;
                blocks.Add(new Block { Z = 34, From = from, To = type == 0 ? from + 2.4 : 3, Kind = type, Color = colors[type] });
            }
            foreach (Block one in blocks) one.Z -= speed * 16;
            Walker.Keys keys = new Walker.Keys();
            if (helped)
            {
                double light = 1 + 0.06 * Math.Sin(time / 1700), at = time, own = x;
                keys = path.Look(delegate(int px, int py) { return Seen(px, py, own, blocks, road, grass, light, at * speed, seed, time - jumpAt < 600); }, Wide, High, Wide / 2, kind == "center" ? Feet - 60 : Feet, time);
            }
            delayed.Enqueue(keys);
            if (delayed.Count > 4) keys = delayed.Dequeue(); else keys = new Walker.Keys();
            x += (keys.Right ? 1 : 0) * 0.006 * 16 - (keys.Left ? 1 : 0) * 0.006 * 16;
            if (keys.Act && time - jumpAt > 650) jumpAt = time;
            if (keys.Down) duckAt = time;
            bool dead = Math.Abs(x) > 3.1;
            foreach (Block one in blocks)
                if (Math.Abs(one.Z - Near) < 0.35 && x + 0.35 > one.From && x - 0.35 < one.To && !(one.Kind == 1 && time - jumpAt < 600 && time - jumpAt > 60) && !(one.Kind == 2 && time - duckAt < 200)) dead = true;
            blocks.RemoveAll(delegate(Block one) { return one.Z < 1; });
            if (dead && time - lostAt > 1000) { lost++; lostAt = time; path.Lost(time); x = 0; blocks.Clear(); nextBlock = time + 1500; }
        }
        Console.WriteLine(string.Format(CultureInfo.InvariantCulture, "{{\"kind\":\"{0}\",\"helped\":{1},\"lost\":{2},\"turns\":{3},\"jumps\":{4},\"ducks\":{5}}}", kind, helped ? "true" : "false", lost, path.Turns, path.Jumps, path.Ducks));
    }

    private static int Apart(int a, int b) { return Math.Abs((a >> 16 & 255) - (b >> 16 & 255)) + Math.Abs((a >> 8 & 255) - (b >> 8 & 255)) + Math.Abs((a & 255) - (b & 255)); }

    private static int Lit(int color, double light)
    {
        return (int)Math.Min(255, (color >> 16 & 255) * light) << 16 | (int)Math.Min(255, (color >> 8 & 255) * light) << 8 | (int)Math.Min(255, (color & 255) * light);
    }

    // The color of one point, from the nearest thing to the farthest
    private static int Seen(int px, int py, double own, List<Block> blocks, int road, int grass, double light, double gone, int seed, bool up)
    {
        double lift = up ? 60 : 0;
        // The figure, seen from behind
        if (Math.Abs(px - Wide / 2) < 22 && py > Feet - 110 - lift && py < Feet - lift) return 0x3355dd;
        double scale = (Feet - Horizon) * Near;
        Block best = null;
        foreach (Block one in blocks)
        {
            if (one.Z < 1.2 || best != null && best.Z < one.Z) continue;
            double size = scale / one.Z, left = Wide / 2 + (one.From - own) * size * 0.45, right = Wide / 2 + (one.To - own) * size * 0.45, foot = Horizon + size;
            double low = one.Kind == 2 ? foot - size * 0.35 : foot, top = foot - size * (one.Kind == 1 ? 0.2 : one.Kind == 2 ? 0.6 : 0.7);
            if (px >= left && px <= right && py >= top && py <= low) best = one;
        }
        if (best != null) return Lit(best.Color, light);
        if (py <= Horizon) return 0x88bbee;
        double z = scale / (py - Horizon), x = own + (px - Wide / 2) / (scale / z * 0.45);
        int grain = (((int)Math.Floor(x * 3) * 73 + (int)Math.Floor((z + gone) * 2) * 151 + seed) % 7 + 7) % 7;
        return Lit(Math.Abs(x) > 3.4 ? grass : road, light * (0.94 + grain * 0.02));
    }
}
