using System;
using System.Collections.Generic;
using System.Web.Script.Serialization;

// The real code of native/Bars.cs in front of drawn pictures of a made-up game: ground with a pattern, words, panels, and bars.
internal static class BarsWorld
{
    private const int Wide = 960, High = 540;
    private static int[] points;
    private static Random random;

    private static void Fill(int left, int top, int right, int bottom, int color) { for (int y = Math.Max(0, top); y < Math.Min(High, bottom); y++) for (int x = Math.Max(0, left); x < Math.Min(Wide, right); x++) points[y * Wide + x] = color; }

    private static void Ground(int seed, bool plain)
    {
        random = new Random(seed); points = new int[Wide * High];
        Fill(0, 0, Wide, High, 0x6FA8DC);
        Fill(0, 300, Wide, High, 0x4C7A34);
        if (plain) return;
        for (int i = 0; i < 260; i++) { int x = random.Next(Wide), y = random.Next(High), w = 4 + random.Next(90), h = 4 + random.Next(70); Fill(x, y, x + w, y + h, random.Next(0x1000000)); }
        // Words: many short strokes
        for (int i = 0; i < 400; i++) { int x = 600 + random.Next(300), y = 20 + random.Next(6) * 18 + random.Next(10); Fill(x, y, x + 2, y + 2 + random.Next(6), 0xFFFFFF); }
    }

    private static void Draw(int left, int top, int length, int thick, double share, int color, bool number)
    {
        Fill(left - 2, top - 2, left + length + 2, top + thick + 2, 0x101010);
        Fill(left, top, left + length, top + thick, 0x404040);
        // A little lighter toward the top, as in many games
        for (int y = 0; y < thick; y++) Fill(left, top + y, left + (int)(length * share), top + y + 1, y < thick / 3 ? color | 0x181818 : color);
        if (number) for (int i = 0; i < 4; i++) Fill(left + length / 2 - 12 + i * 7, top + 2, left + length / 2 - 9 + i * 7, top + thick - 2, 0xFFFFFF);
    }

    private static Bars.Box Box(double left, double top, double right, double bottom) { return new Bars.Box { Left = left, Top = top, Right = right, Bottom = bottom }; }

    private static object Look(Bars.Box real, params Bars.Box[] places)
    {
        int which;
        Bars.Box? found = new Bars(delegate(int x, int y) { return points[y * Wide + x]; }, Wide, High).Find(places, out which);
        if (found == null) return null;
        Bars.Box one = found.Value;
        return new { which = which, off = Math.Max(Math.Max(Math.Abs(one.Left - real.Left), Math.Abs(one.Right - real.Right)), Math.Max(Math.Abs(one.Top - real.Top), Math.Abs(one.Bottom - real.Bottom))) };
    }

    private static void Main()
    {
        var all = new Dictionary<string, object>();
        var said = new Dictionary<string, List<object>>();
        foreach (string name in new[] { "display", "window", "upright", "low", "nothing", "plain", "moved", "two", "full", "colored", "other" }) said[name] = new List<object>();
        Bars.Box none = Box(0, 0, 0, 0), real = Box(40, 30, 240, 44), far = Box(420, 410, 600, 424);
        for (int seed = 1; seed <= 20; seed++)
        {
            Ground(seed, false);
            said["nothing"].Add(Look(none, real, far));
            Draw(40, 30, 200, 14, 0.7, 0xC81E1E, seed % 2 == 0);
            // What somebody said is never exact.
            said["display"].Add(Look(real, Box(36, 28, 245, 47), far));
            said["window"].Add(Look(real, far, Box(44, 32, 236, 43)));
            Draw(40, 30, 200, 14, 0.04, 0xC81E1E, false);
            said["low"].Add(Look(real, Box(38, 29, 243, 45), far));
            Ground(seed, false); Draw(40, 30, 200, 14, 0.7, 0xC81E1E, false);
            // At another place, which only counts while there is one of them.
            said["moved"].Add(Look(real, Box(300, 480, 500, 494), Box(500, 200, 700, 214)));
            Draw(500, 460, 200, 14, 0.7, 0x1E50C8, false);
            said["two"].Add(Look(real, Box(300, 380, 500, 394), Box(500, 200, 700, 214)));
            Ground(seed, false);
            Fill(898, 198, 916, 402, 0x101010); Fill(900, 200, 914, 400, 0x404040); Fill(900, 280, 914, 400, 0x20B040);
            said["upright"].Add(Look(Box(900, 200, 914, 400), Box(897, 196, 917, 404), Box(700, 200, 714, 400)));
            // Full and without a frame: only at its place, and only in its color when that is known
            Ground(seed, false); Fill(40, 30, 240, 44, 0xC81E1E);
            said["full"].Add(Look(real, Box(38, 29, 243, 45), far));
            Bars.Box known = Box(34, 29, 248, 45); known.Color = 0xC81E1E; said["colored"].Add(Look(real, known, far));
            known.Color = 0x20B040; said["other"].Add(Look(none, known)); said["other"].Add(Look(none, Box(60, 29, 290, 45)));
            // Sky and ground without anything on them
            Ground(seed, true);
            said["plain"].Add(Look(none, Box(40, 294, 240, 306), Box(0, 30, 200, 44)));
        }
        foreach (var one in said) all[one.Key] = one.Value;
        Console.WriteLine(new JavaScriptSerializer().Serialize(all));
    }
}
