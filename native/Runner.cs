using System;
using System.Collections.Generic;

// Keeps a figure alive that runs forward into the picture by itself, as in an endless runner. Nobody has to say what an obstacle looks
// like: what the figure has run over is the ground, and whatever else stands on the way ahead is in the way. Only colors go in and only
// keys come out. Times are in milliseconds.
internal sealed class Runner
{
    // Ahead of the figure the way is looked at in this many lanes and rows, the nearest row first.
    private const int Lanes = 17, Rows = 9, Points = 3, Shades = 4096;
    private readonly double[] ground = new double[Shades];
    private readonly bool[,] blocked = new bool[Lanes, Rows];
    private readonly bool sideways, jumps, ducks;
    private double known, sideAt = -1e9, turnedAt, actAt = -1e9, from = -1, fromAt, reached, reachedAt = -1e9, pace, groundAt;
    private readonly Queue<KeyValuePair<double, int[]>> passed = new Queue<KeyValuePair<double, int[]>>();
    private double drop, crowd, crowdedAt = -1;
    private int side, lastShade;
    private bool lastDuck;
    public int Jumps, Ducks, Turns;

    public Runner(bool sideways, bool jumps, bool ducks) { this.sideways = sideways; this.jumps = jumps; this.ducks = ducks; }

    public bool Like(Runner other) { return sideways == other.sideways && jumps == other.jumps && ducks == other.ducks; }

    private static int ShadeOf(int value) { return (value >> 20 & 15) << 8 | (value >> 12 & 15) << 4 | value >> 4 & 15; }

    // How much of the ground has this color. Light and grain change it a little, so its neighbors count too.
    private double Usual(int shade)
    {
        int r = shade >> 8, g = shade >> 4 & 15, b = shade & 15;
        double sum = 0;
        for (int x = Math.Max(0, r - 1); x <= Math.Min(15, r + 1); x++)
            for (int y = Math.Max(0, g - 1); y <= Math.Min(15, g + 1); y++)
                for (int z = Math.Max(0, b - 1); z <= Math.Min(15, b + 1); z++) sum += ground[x << 8 | y << 4 | z];
        return sum / known;
    }

    // at: the color at a place of the picture. wide and high: its size. x and y: where the feet of the figure are.
    public Walker.Keys Look(Func<int, int, int> at, int wide, int high, double x, double y, double now)
    {
        var keys = new Walker.Keys();
        // Nearly everything ahead strange for seconds: then the place is not where the feet are, but on the figure, and they are further down.
        if (known >= 300)
        {
            if (crowdedAt < 0 || crowd < 0.7) crowdedAt = now;
            else if (now - crowdedAt > 1500) { drop = drop > 0.2 ? 0 : drop + 0.04; crowdedAt = now; crowd = known = 0; Array.Clear(ground, 0, Shades); Array.Clear(hidden, 0, Rows); passed.Clear(); }
        }
        y += drop * high;
        Func<double, double, int> color = delegate(double across, double down) { return ShadeOf(at((int)Math.Max(0, Math.Min(wide - 1, across)), (int)Math.Max(0, Math.Min(high - 1, down)))); };
        // What is right behind the feet was run over and did no harm. That is sure only a moment later, and not for what was jumped over.
        if (now - groundAt > 60)
        {
            groundAt = now;
            if (now - actAt > 1000)
            {
                var strip = new int[40];
                for (int i = 0; i < strip.Length; i++) strip[i] = color(x + (i % 10 - 4.5) * high * 0.009, Math.Min(high - 2, y + (0.012 + 0.01 * (i / 10)) * high));
                passed.Enqueue(new KeyValuePair<double, int[]>(now, strip));
            }
            while (passed.Count > 0 && (now - passed.Peek().Key > 700 || known < 300))
            {
                for (int i = 0; i < Shades; i++) ground[i] *= 0.985;
                known *= 0.985;
                foreach (int shade in passed.Dequeue().Value) { ground[shade]++; known++; }
            }
        }
        if (known < 300) return keys;
        // Everything ahead gets smaller toward a place above the figure, and so do the lanes.
        for (int lane = 0; lane < Lanes; lane++)
            for (int row = 0; row < Rows; row++)
            {
                double up = Up(row, high), narrow = 1 - up / (high * Sky), strange = 0;
                for (int i = 0; i < Points * Points; i++)
                {
                    double across = x + (lane - Lanes / 2 + (i % Points - 1) * 0.3) * wide * 0.036 * narrow, down = y - up + (i / Points - 1) * high * 0.008;
                    if (Usual(color(across, down)) < 0.02) strange++;
                }
                blocked[lane, row] = strange > Points * Points * 0.5;
            }
        int strangers = 0;
        foreach (bool one in blocked) if (one) strangers++;
        crowd += 0.03 * ((double)strangers / (Lanes * Rows) - crowd);
        // The figure itself hides a part of what is right ahead of it, and it must not run from itself.
        int own = Lanes / 2;
        for (int row = 0; row < Rows; row++) hidden[row] += 0.01 * ((blocked[own, row] ? 1 : 0) - hidden[row]);
        double[] free = new double[Lanes], seen = new double[Lanes];
        int first = Rows;
        for (int lane = 0; lane < Lanes; lane++)
        {
            seen[lane] = Depth(Rows);
            for (int row = Rows - 1; row >= 0; row--)
                if (Wide(lane, row) && !(Math.Abs(lane - own) <= 1 && hidden[row] > 0.8)) { seen[lane] = Depth(row); if (Math.Abs(lane - own) <= 1) first = Math.Min(first, row); }
        }
        // It needs room on both sides, and what is beside the picture nobody knows.
        for (int lane = 0; lane < Lanes; lane++) free[lane] = lane == 0 || lane == Lanes - 1 ? 0 : Math.Min(seen[lane], Math.Min(seen[lane - 1], seen[lane + 1]));
        double ahead = free[own], clear = Depth(Rows);
        // When it arrives, by how it came closer until now. It is only seen row by row, so each row that it reaches counts.
        if (first >= Rows) { if (now - reachedAt > 250) from = -1; }
        else if (from < 0 || ahead > reached + 0.02) { from = reached = ahead; fromAt = reachedAt = now; }
        else if (ahead < reached - 0.001) { reached = ahead; reachedAt = now; if (from - reached > 0.05) pace = (from - reached) / Math.Max(16, now - fromAt); }
        double arrives = first >= Rows ? 1e9 : pace > 0 ? reached / pace - (now - reachedAt) : first == 0 ? 0 : 1e9;
        bool aside = false;
        if (sideways && first < Rows)
        {
            int best = own;
            double most = ahead;
            for (int lane = 0; lane < Lanes; lane++)
            {
                // The lanes in between have to stay free for as long as it takes to cross them.
                double least = free[lane];
                for (int step = own + Math.Sign(lane - own); step != lane && lane != own; step += Math.Sign(lane - own)) if (free[step] < ahead - 0.05) least = Math.Min(least, free[step]);
                double worth = least - Math.Abs(lane - own) * 0.035 + (side != 0 && Math.Sign(lane - own) == side ? 0.12 : 0);
                if (worth > most + 0.04) { most = worth; best = lane; }
            }
            int way = Math.Sign(best - own);
            aside = way != 0 && free[best] > ahead + 0.08;
            if (!aside) side = 0;
            else if (way != side && now - turnedAt > 120) { side = way; turnedAt = sideAt = now; Turns++; }
        }
        else if (now - turnedAt > 60) side = 0;
        // In games with fixed lanes one press is one lane, so a press that lasts long begins again.
        if (side != 0) { double held = (now - sideAt) % 420; keys.Left = side < 0 && held < 370; keys.Right = side > 0 && held < 370; }
        // No way around it, or not in time: over it, or under it, by what went well with this color before.
        if ((jumps || ducks) && now - actAt > 700 && first < Rows && arrives < 480)
        {
            int shade = color(x, y - Up(first, high));
            bool duck;
            if (!under.TryGetValue(shade, out duck)) duck = false;
            duck = ducks && (!jumps || duck);
            if (arrives < (duck ? 480 : 330) && (!aside || arrives < 200))
            {
                actAt = now; lastDuck = duck; lastShade = shade;
                if (duck) Ducks++; else Jumps++;
            }
        }
        if (now - actAt < (lastDuck ? 620 : 110)) { if (lastDuck) keys.Down = true; else keys.Act = true; }
        return keys;
    }

    private const double Head = 0.05, Far = 0.33, Sky = 0.45;
    private static double Up(int row, int high) { return (Head + (Far - Head) * row / (Rows - 1)) * high; }
    // How far away a row is, in distances between the eye and the figure. What is higher in the picture is farther, and more so near the sky.
    private static double Depth(int row) { return 1 / (1 - (Head + (Far - Head) * row / (Rows - 1)) / Sky) - 1; }

    // The round was lost. What was done last against something of this color was wrong, so the other thing comes next.
    public void Lost(double now)
    {
        if (now - actAt < 4000 && jumps && ducks) { if (under.Count > 60) under.Clear(); under[lastShade] = !lastDuck; }
        Forget();
    }
    public void Forget() { passed.Clear(); from = -1; side = 0; actAt = -1e9; }

    // A figure is wider than one lane. One strange spot is only grain.
    private bool Wide(int lane, int row) { return blocked[lane, row] && (lane > 0 && blocked[lane - 1, row] || lane < Lanes - 1 && blocked[lane + 1, row]); }

    // How often a place was blocked lately. What always is belongs to the figure.
    private readonly double[] hidden = new double[Rows];
    private readonly Dictionary<int, bool> under = new Dictionary<int, bool>();
}
