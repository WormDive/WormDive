using System;
using System.Collections.Generic;
using System.Globalization;

// Two figures that look the same walk around in front of a wall, and words stand over them. Nobody presses anything for the one with the name: the other one goes
// exactly where the keys say. The words are read now and then, and what was read comes late, as from the real reader.
// Arguments: what is done with the words: "none", "mine", "target", "unread" (a target has a name that nobody can read), or "stands" (the own figure stands still all the time). One line of JSON.
internal static class NamesWorld
{
    private const int Wide = 960, High = 540, Floor = 420, Tall = 90, Broad = 36, Tag = 12;

    private static void Main(string[] args)
    {
        string way = args[0];
        var movers = new Movers(3) { ByName = way == "target" || way == "unread" };
        var random = new Random(5);
        double mine = 300, other = 640, pace = 0.2;
        int keys = 0, side = 1, looks = 0, right = 0, wrong = 0, guessed = 0, targets = 0, strange = 0;
        var late = new List<double[]>();
        for (double time = 0; time < 20000; time += 16)
        {
            if (random.NextDouble() < 0.02) keys = random.Next(3);
            if (random.NextDouble() < 0.02) side = -side;
            other += ((keys & 2) != 0 ? 1 : 0) * pace * 16 - ((keys & 1) != 0 ? 1 : 0) * pace * 16; other = Math.Max(520, Math.Min(900, other));
            if (way != "stands") mine = Math.Max(60, Math.Min(440, mine + side * pace * 16));
            movers.Pressed(keys, time);
            double a = mine, b = other;
            Func<int, int, int> at = delegate(int x, int y)
            {
                foreach (double middle in new[] { a, b })
                {
                    if (Math.Abs(x - middle) < Broad / 2 && y > Floor - Tall && y <= Floor) return y < Floor - Tall * 0.7 ? 0xE0B090 : 0x3060D0;
                    // The words move along.
                    if (Math.Abs(x - middle) < 24 && y > Floor - Tall - 20 && y < Floor - Tall - 20 + Tag && ((x - (int)middle + 100) / 4 & 1) == 0) return 0xFFFFFF;
                }
                return y > Floor ? 0x406040 : 0x202830;
            };
            var found = new List<Pilot.Seen>();
            movers.Look(at, Wide, High, time, true, true, 100, 50, found);
            if (way != "none" && way != "unread" && (int)(time / 16) % 45 == 0) late.Add(new[] { time, a });
            if (late.Count > 0 && time - late[0][0] > 250)
            {
                movers.Named(way == "target" ? 0 : 2, late[0][1], Floor - Tall - 20 + Tag, Tag, time - late[0][0], time, "RUK");
                late.RemoveAt(0);
            }
            if (time < 3000) continue;
            looks++;
            foreach (Pilot.Seen one in found)
            {
                bool first = Math.Abs(one.X - 100 - a) < 40;
                if (one.Kind == 2) { if (first) right++; else wrong++; if (one.Guessed) guessed++; if (one.H < 45 || one.H > 140) strange++; }
                else if (first) targets++; else if (way == "target") strange++;
            }
        }
        Console.WriteLine(string.Format(CultureInfo.InvariantCulture, "{{\"looks\":{0},\"right\":{1},\"wrong\":{2},\"guessed\":{3},\"targets\":{4},\"strange\":{5}}}", looks, right, wrong, guessed, targets, strange));
    }
}
