using System;
using System.Collections.Generic;
using System.Web.Script.Serialization;

// The real code of native/Finds.cs in a made-up world: a figure walks over ground with small things on it. Some give something, and others only disappear.
internal static class FindsWorld
{
    private const int Wide = 640, High = 360;
    private static readonly int[] points = new int[Wide * High];
    private static void Fill(double x, double y, double w, double h, int color) { for (int r = Math.Max(0, (int)(y - h / 2)); r < Math.Min(High, (int)(y + h / 2)); r++) for (int c = Math.Max(0, (int)(x - w / 2)); c < Math.Min(Wide, (int)(x + w / 2)); c++) points[r * Wide + c] = color; }
    private static int At(int x, int y) { return points[y * Wide + x]; }
    private static void Words(int x, int y) { for (int i = 0; i < 24; i++) Fill(x + i * 6, y, 3, 12, 0xFFFFFF); }

    private static object Walk(bool gives, Finds finds, int seed, double from)
    {
        var random = new Random(seed);
        var things = new List<double[]>();
        for (int i = 0; i < 8; i++) things.Add(new[] { 100 + i * 60.0, 180 + random.Next(-6, 7), 0 });
        // Something of another color that stands there and gives nothing
        double x = 40, now = from;
        for (; x < 600; x += 2, now += 33)
        {
            Fill(Wide / 2, High / 2, Wide, High, 0x506050);
            Fill(300, 90, 14, 14, 0x3060FF);
            foreach (double[] one in things)
            {
                if (one[2] == 0 && Math.Abs(one[0] - x) < 20) { one[2] = now; }
                if (one[2] > 0 && one[2] < now - 250 && one[2] > now - 290 && gives) finds.Gain(0, now);
                if (one[2] == 0) Fill(one[0], one[1], 12, 12, gives ? 0xFFD020 : 0xE04090);
            }
            Fill(x, 180, 20, 36, 0xC8C8C8);
            finds.See(At, Wide, High, new Finds.Box { X = x, Y = 180, W = 20, H = 36 }, new List<Finds.Box>(), now);
        }
        return finds.Keep();
    }

    // Where it wants to go in a picture with both kinds
    private static object Goal(Finds finds, double now, bool foe)
    {
        Fill(Wide / 2, High / 2, Wide, High, 0x506050);
        Fill(150, 250, 12, 12, 0xE04090);
        Fill(450, 200, 12, 12, 0xFFD020);
        var others = new List<Finds.Box>();
        if (foe) others.Add(new Finds.Box { X = 450, Y = 200, W = 30, H = 40 });
        Finds.Box me = new Finds.Box { X = 200, Y = 180, W = 20, H = 36 };
        finds.See(At, Wide, High, me, others, now);
        Finds.Box? first = finds.Goal;
        // It never gets there.
        for (int i = 0; i < 40; i++) finds.See(At, Wide, High, me, others, now += 160);
        return new { first = first == null ? null : (object)new { x = first.Value.X, y = first.Value.Y }, given = finds.Goal == null };
    }

    // A small thing in a very large picture that is drawn only where somebody looks. read: how many points one call reads at most.
    private static object Large()
    {
        const int wide = 3840, high = 2160;
        long count = 0, most = 0;
        double x = 2600, y = 700, now = 1000;
        Func<int, int, int> at = delegate(int px, int py) { count++; return Math.Abs(px - x) < 6.5 && Math.Abs(py - y) < 6.5 ? 0xFFD020 : Math.Abs(px - 500) < 30 && Math.Abs(py - 1500) < 60 ? 0xC8C8C8 : 0x506050; };
        var finds = new Finds(); finds.Recall(new List<double[]> { new[] { 0xFFD020, 0.11, 3, 0.0 } });
        var me = new Finds.Box { X = 500, Y = 1500, W = 60, H = 120 };
        int found = -1, kept = 0;
        for (int i = 0; i < 90; i++)
        {
            count = 0;
            finds.See(at, wide, high, me, new List<Finds.Box>(), now += 110);
            most = Math.Max(most, count);
            bool there = finds.Goal != null && Math.Abs(finds.Goal.Value.X - x) < 12 && Math.Abs(finds.Goal.Value.Y - y) < 12;
            if (there && found < 0) found = i;
            if (found >= 0 && i < found + 20 && there) kept++;
        }
        return new { read = most, found = found, kept = kept };
    }

    private static void Main()
    {
        var good = new Finds(); var bad = new Finds();
        object kept = Walk(true, good, 1, 0), nothing = Walk(false, bad, 2, 0);
        var later = new Finds(); later.Recall(good.Keep());
        object goal = Goal(later, 1000, false);
        var again = new Finds(); again.Recall(good.Keep());
        object foe = Goal(again, 1000, true), none = Goal(bad, 90000, false);

        var prompts = new Prompts();
        var said = new List<object>();
        double now = 0;
        Action<bool, int> look = delegate(bool words, int shift) { Fill(Wide / 2, High / 2, Wide, High, 0x506050); Fill(200 + shift, 120, 90, 90, 0x904020); if (words) Words(300, 250); prompts.See(At, Wide, High, now += 120); };
        for (int i = 0; i < 6; i++) look(false, i * 8);
        bool before = prompts.CameAt > 0;
        for (int i = 0; i < 3; i++) look(true, 48);
        double[] box = { 290.0 / Wide, 240.0 / High, 460.0 / Wide, 260.0 / High };
        double came = now - prompts.CameAt;
        int lit = prompts.Lit(box, now, 0);
        for (int i = 0; i < 10; i++) look(true, 48);
        double stays = now - prompts.CameAt;
        look(false, 48);
        Console.WriteLine(new JavaScriptSerializer().Serialize(new { large = Large(), kept = kept, nothing = nothing, goal = goal, foe = foe, none = none, before = before, came = came, where = prompts.Where, lit = lit, stays = stays, gone = prompts.Lit(box, now, 0), was = prompts.Lit(box, now, 2500) }));
    }
}
