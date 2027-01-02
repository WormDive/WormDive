using System;
using System.Collections.Generic;

// Notices when something like words comes up in the picture, so that the screen is only read when there is a reason. It knows nothing about what stands
// there. Words have many sharp changes between light and dark along several lines below each other. Times are in milliseconds.
internal sealed class Prompts
{
    private const int Columns = 24, Rows = 18, Lines = 8, Sharp = 100;
    private readonly int[] lit = new int[Columns * Rows], dark = new int[Columns * Rows];
    private readonly double[] litAt = new double[Columns * Rows];
    // When something came up last, and where: left, top, right, and bottom as shares of the picture
    public double CameAt = -1e9;
    public double[] Where;

    public Prompts() { for (int i = 0; i < litAt.Length; i++) { litAt[i] = -1e9; dark[i] = 9; } }

    private static int Light(int color) { return ((color >> 16 & 255) * 2 + (color >> 8 & 255) * 5 + (color & 255)) / 8; }

    public void See(Func<int, int, int> at, int wide, int high, double now)
    {
        var came = new List<int>();
        for (int row = 0, cell = 0; row < Rows; row++) for (int column = 0; column < Columns; column++, cell++)
        {
            int left = column * wide / Columns, right = (column + 1) * wide / Columns, top = row * high / Rows, tall = Math.Max(Lines, high / Rows), busy = 0, step = Math.Max(1, (right - left) / 48);
            for (int line = 0; line < Lines; line++)
            {
                int y = Math.Min(high - 1, top + tall * line / Lines), before = Light(at(left, y)), changes = 0;
                for (int x = left + step; x < right; x += step) { int light = Light(at(x, y)); if (Math.Abs(light - before) > Sharp) changes++; before = light; }
                if (changes >= 4) busy++;
            }
            if (busy >= 2)
            {
                // Twice, because a flash or an edge that passes by is no word.
                if (++lit[cell] == 2 && dark[cell] >= 2) came.Add(cell);
                if (lit[cell] >= 2) dark[cell] = 0;
                litAt[cell] = now;
            }
            else { lit[cell] = 0; dark[cell]++; }
        }
        // When all of it is new, the view has turned or another scene is there.
        if (came.Count == 0 || came.Count > lit.Length / 8) return;
        CameAt = now;
        Where = new[] { 1.0, 1, 0, 0 };
        foreach (int cell in came)
        {
            int column = cell % Columns, row = cell / Columns;
            Where[0] = Math.Min(Where[0], (double)column / Columns); Where[1] = Math.Min(Where[1], (double)row / Rows);
            Where[2] = Math.Max(Where[2], (column + 1.0) / Columns); Where[3] = Math.Max(Where[3], (row + 1.0) / Rows);
        }
    }

    // How many parts of a place show something like words right now, or showed it in the last time. box: as Where.
    public int Lit(double[] box, double now, double within)
    {
        int count = 0;
        for (int cell = 0; cell < lit.Length; cell++)
        {
            double column = cell % Columns, row = cell / Columns;
            if ((column + 1) / Columns > box[0] && column / Columns < box[2] && (row + 1) / Rows > box[1] && row / Rows < box[3] && (within > 0 ? now - litAt[cell] < within : lit[cell] > 0)) count++;
        }
        return count;
    }
}

// Learns what the things look like that give something when the own figure touches them: a small patch of one color is gone after the figure was there, and
// right then a number, a bar, or the health goes up. Later it goes to such things. What a game calls them or what they are for, nobody has to say.
internal sealed class Finds
{
    public struct Box { public double X, Y, W, H; }
    private sealed class Kind { public int Color; public double Size, Gave, Nothing; public bool Good { get { return Gave >= 2 && Gave >= Nothing * 0.6; } } }
    // Fixed: how often it stayed in its place on the screen while the view turned. First: how high it was when it was seen first, with a camera.
    private sealed class Patch { public int Color, Seen, Fixed; public double X, Y, W, H, At, First, FirstY; }
    private sealed class Touch { public Kind Kind; public double At; }

    private const int Near = 60, Most = 16;
    private readonly List<Kind> kinds = new List<Kind>();
    private List<Patch> around = new List<Patch>();
    private readonly List<Touch> touched = new List<Touch>();
    private readonly List<double[]> shunned = new List<double[]>();
    private double sweptAt = -1e9, towardAt = -1e9, closest;
    private Box? goal;
    public int Gains;
    // ahead: the view goes with the mouse, and SeeAhead is used. A thing is then gone from the picture a moment before the figure reaches it.
    private readonly bool ahead;
    public Finds(bool ahead = false) { this.ahead = ahead; }

    private static int Off(int a, int b) { return Math.Abs((a >> 16 & 255) - (b >> 16 & 255)) + Math.Abs((a >> 8 & 255) - (b >> 8 & 255)) + Math.Abs((a & 255) - (b & 255)); }
    private static int Strong(int color) { int r = color >> 16 & 255, g = color >> 8 & 255, b = color & 255; return Math.Max(r, Math.Max(g, b)) - Math.Min(r, Math.Min(g, b)); }
    private static double Gap(double x, double y, double w, double h, Box other) { return Math.Max(Math.Abs(x - other.X) - (w + other.W) / 2, Math.Abs(y - other.Y) - (h + other.H) / 2); }

    // Patches of one color that are small enough, in a part of the picture
    private static List<Patch> Patches(Func<int, int, int> at, int left, int top, int right, int bottom, int step, double least, double most, Predicate<int> fits)
    {
        int columns = (right - left) / step, rows = (bottom - top) / step;
        var found = new List<Patch>();
        if (columns < 3 || rows < 3) return found;
        var colors = new int[columns * rows];
        for (int y = 0, i = 0; y < rows; y++) for (int x = 0; x < columns; x++, i++) colors[i] = at(left + x * step, top + y * step) & 0xFFFFFF;
        var done = new bool[colors.Length];
        int asked = -1;
        bool fit = false;
        var open = new Stack<int>();
        for (int start = 0; start < colors.Length && found.Count < 60; start++)
        {
            if (done[start]) continue;
            // Neighbors are often the same.
            if (colors[start] != asked) { asked = colors[start]; fit = fits(asked); }
            if (!fit) continue;
            int color = colors[start], count = 0, x0 = columns, y0 = rows, x1 = 0, y1 = 0;
            open.Push(start); done[start] = true;
            while (open.Count > 0)
            {
                int one = open.Pop(), x = one % columns, y = one / columns;
                count++; x0 = Math.Min(x0, x); x1 = Math.Max(x1, x); y0 = Math.Min(y0, y); y1 = Math.Max(y1, y);
                for (int way = 0; way < 4; way++)
                {
                    int nx = x + (way == 0 ? 1 : way == 1 ? -1 : 0), ny = y + (way == 2 ? 1 : way == 3 ? -1 : 0), next = ny * columns + nx;
                    if (nx < 0 || ny < 0 || nx >= columns || ny >= rows || done[next] || Off(colors[next], color) > Near) continue;
                    done[next] = true; open.Push(next);
                }
            }
            double w = (x1 - x0 + 1) * step, h = (y1 - y0 + 1) * step;
            // What reaches the edge goes on behind it, and what is mostly empty is a line or a frame.
            if (count < 4 || x0 == 0 || y0 == 0 || x1 == columns - 1 || y1 == rows - 1 || Math.Max(w, h) < least || Math.Max(w, h) > most || Math.Max(w, h) > Math.Min(w, h) * 4 || count * step * step < w * h * 0.4) continue;
            found.Add(new Patch { Color = color, X = left + (x0 + x1 + 1) * step / 2.0, Y = top + (y0 + y1 + 1) * step / 2.0, W = w, H = h });
        }
        return found;
    }

    private Kind KindOf(Patch one, double size, bool add)
    {
        double share = Math.Max(one.W, one.H) / size;
        foreach (Kind kind in kinds) if (Off(kind.Color, one.Color) < Near && share < kind.Size * 1.7 && share > kind.Size / 1.7) return kind;
        if (!add) return null;
        // The one that says least makes room.
        if (kinds.Count >= Most) { kinds.Sort(delegate(Kind a, Kind b) { return (b.Gave * 3 + b.Nothing).CompareTo(a.Gave * 3 + a.Nothing); }); kinds.RemoveAt(kinds.Count - 1); }
        var made = new Kind { Color = one.Color, Size = share };
        kinds.Add(made);
        return made;
    }

    // me: the own figure. others: what it fights or avoids, because parts of those are nothing to pick up.
    public void See(Func<int, int, int> at, int wide, int high, Box me, List<Box> others, double now)
    {
        double size = Math.Max(me.W, me.H), reach = size * 2.5;
        if (size < 8 || size > high * 0.6) return;
        Predicate<Patch> ofOther = delegate(Patch one) { return others.Exists(delegate(Box other) { return Gap(one.X, one.Y, 0, 0, other) < 0; }); };
        List<Patch> next = Patches(at, Math.Max(0, (int)(me.X - reach)), Math.Max(0, (int)(me.Y - reach)), Math.Min(wide, (int)(me.X + reach)), Math.Min(high, (int)(me.Y + reach)), Math.Max(1, (int)(size / 14)), size * 0.12, size * 1.2,
            delegate(int color) { return Strong(color) > 70 || (color & 255) > 215; });
        next.RemoveAll(delegate(Patch one) { return Gap(one.X, one.Y, 0, 0, me) < 0 || ofOther(one); });
        foreach (Patch one in next)
        {
            one.Seen = 1; one.At = now;
            Patch was = null;
            double least = size * 0.6;
            foreach (Patch old in around) { double apart = Math.Abs(old.X - one.X) + Math.Abs(old.Y - one.Y); if (Off(old.Color, one.Color) < Near && apart < least) { least = apart; was = old; } }
            if (was != null) { one.Seen = was.Seen + 1; around.Remove(was); }
        }
        foreach (Patch gone in around)
        {
            if (gone.Seen < 2) continue;
            // It was beside the figure and is not there any more. Whether that gave anything shows in the next moment.
            if (Gap(gone.X, gone.Y, gone.W, gone.H, me) < size * 0.35) touched.Add(new Touch { Kind = KindOf(gone, size, true), At = now });
        }
        around = next;
        for (int i = touched.Count - 1; i >= 0; i--) if (now - touched[i].At > 1600) { touched[i].Kind.Nothing++; touched.RemoveAt(i); }
        Seek(at, wide, high, me, size, ofOther, now);
    }

    // The same for a view that goes with the mouse. There the own figure is not in the picture or always in the same place of it, so what it reaches grows,
    // goes down in the picture, and is gone below. others: as above. walks: whether it walks forward. turned: how far the view has turned, in points to the right.
    // focal: how many points of the picture a turn of one radian is. Where such a thing is, Goal says.
    private Patch toward;
    // All good ones that are in the picture now
    public readonly List<Box> InView = new List<Box>();
    private double turnedBefore, walkedAt = -1e9, passing = -1e9;
    public void SeeAhead(Func<int, int, int> at, int wide, int high, List<Box> others, bool walks, double turned, double focal, double now)
    {
        if (walks) walkedAt = now;
        double shift = turned - turnedBefore;
        turnedBefore = turned;
        List<Patch> next = Patches(at, 0, 0, wide, high, Math.Max(2, high / 120), high * 0.022, high * 0.6, delegate(int color) { return Strong(color) > 70 || (color & 255) > 215; });
        next.RemoveAll(delegate(Patch one) { return others.Exists(delegate(Box other) { return Gap(one.X, one.Y, 0, 0, other) < 0; }); });
        foreach (Patch one in next)
        {
            one.Seen = 1; one.At = now; one.First = one.H; one.FirstY = one.Y;
            Patch was = null;
            bool still = false;
            double least = Math.Max(high * 0.11, Math.Max(one.W, one.H) * 1.2);
            foreach (Patch old in around)
            {
                if (Off(old.Color, one.Color) >= Near || one.H > old.H * 2 || one.H < old.H / 2) continue;
                double moved = Math.Abs(old.X - shift - one.X) + Math.Abs(old.Y - one.Y), same = Math.Abs(old.X - one.X) + Math.Abs(old.Y - one.Y);
                bool stays = Math.Abs(shift) > 12 && same < 4;
                if (!stays && moved >= least) continue;
                least = stays ? 0 : moved; was = old; still = stays;
            }
            if (was == null) continue;
            one.Seen = was.Seen + 1; one.First = was.First; one.FirstY = was.FirstY;
            one.Fixed = still ? was.Fixed + 1 : Math.Abs(shift) > 12 ? 0 : was.Fixed;
            around.Remove(was);
            if (toward == was) toward = one;
        }
        foreach (Patch gone in around)
        {
            // Below the picture is what the figure reaches in a moment.
            bool under = gone.Seen >= 3 && gone.Fixed < 2 && gone.Y + gone.H / 2 > high * 0.7 && Math.Abs(gone.X - wide / 2.0) < wide * 0.2 && now - walkedAt < 600 && (gone.H > gone.First * 1.15 || gone.Y > gone.FirstY + high * 0.05);
            if (under) touched.Add(new Touch { Kind = KindOf(gone, high, true), At = now });
            if (gone != toward) continue;
            toward = null;
            passing = now + (under ? 1200 : 400);
        }
        around = next;
        InView.Clear();
        for (int i = touched.Count - 1; i >= 0; i--) if (now - touched[i].At > 2600) { touched[i].Kind.Nothing++; touched.RemoveAt(i); }
        shunned.RemoveAll(delegate(double[] one) { return now - one[2] > 12000; });
        if (toward != null && (toward.Fixed >= 2 || !Wanted(toward, high))) { toward = null; goal = null; passing = -1e9; }
        foreach (Patch one in next)
        {
            double to = turned + Math.Atan((one.X - wide / 2.0) / focal) * focal;
            if (one.Seen > 1 && one.Fixed < 2 && Wanted(one, high) && !shunned.Exists(delegate(double[] bad) { return Math.Abs(bad[0] - to) < focal * 0.15; })) InView.Add(new Box { X = one.X, Y = one.Y, W = one.W, H = one.H });
        }
        // What is below the picture already is reached first.
        if (toward == null && now < passing) return;
        Patch best = toward;
        foreach (Patch one in next)
        {
            if (one == toward || one.Seen < 2 || one.Fixed >= 2 || best != null && one.H <= best.H * (best == toward ? 1.4 : 1) || !Wanted(one, high)) continue;
            double way = turned + Math.Atan((one.X - wide / 2.0) / focal) * focal;
            if (!shunned.Exists(delegate(double[] bad) { return Math.Abs(bad[0] - way) < focal * 0.15; })) best = one;
        }
        if (best == null) { goal = null; toward = null; return; }
        if (best != toward || best.H > closest * 1.08) { towardAt = now; closest = best.H; }
        toward = best;
        goal = new Box { X = best.X, Y = best.Y, W = best.W, H = best.H };
        // What does not grow for a while cannot be reached.
        if (now - towardAt > 4000) { Shun(turned + Math.Atan((best.X - wide / 2.0) / focal) * focal, now); }
    }
    private bool Wanted(Patch one, double high) { return kinds.Exists(delegate(Kind kind) { return kind.Good && Off(kind.Color, one.Color) < Near && one.H < kind.Size * high * 1.7; }); }
    // way: the direction in which something cannot be reached, as turned.
    public void Shun(double way, double now) { shunned.Add(new[] { way, 0, now }); goal = null; toward = null; passing = -1e9; }

    // Something went up. late: how long ago that may have been.
    public void Gain(double late, double now)
    {
        Gains++;
        int last = -1;
        for (int i = 0; i < touched.Count; i++) if (now - touched[i].At <= (ahead ? 2500 : 1500) + late && (last < 0 || touched[i].At >= touched[last].At)) last = i;
        if (last < 0) return;
        touched[last].Kind.Gave++;
        touched.RemoveAt(last);
    }

    // What is too small for a quick look at all of the picture is looked for in parts of it, a few with each call and the near ones more often. What was found
    // there is looked at again each time, so that it stays known while the other parts have their turn.
    private double[] partsAt;
    private int partsWide;
    private List<Patch> tiny = new List<Patch>();
    private List<Patch> Around(Func<int, int, int> at, int wide, int high, Box me, List<Kind> good, double small, double large, double now)
    {
        Predicate<int> fits = delegate(int color) { foreach (Kind kind in good) if (Off(kind.Color, color) < Near) return true; return false; };
        int fine = Math.Max(2, (int)(small / 4)), coarse = Math.Max(fine, high / 270);
        List<Patch> all = Patches(at, 0, 0, wide, high, coarse, small * 0.5, large * 1.8, fits);
        if (fine == coarse) return all;
        // Larger ones were seen already.
        double most = Math.Min(large, coarse * 4) * 1.8, room = most + fine * 2;
        var next = new List<Patch>();
        foreach (Patch was in tiny)
        {
            Patch best = null;
            double least = room * 2;
            foreach (Patch one in Patches(at, (int)Math.Max(0, was.X - room * 1.5), (int)Math.Max(0, was.Y - room * 1.5), (int)Math.Min(wide, was.X + room * 1.5), (int)Math.Min(high, was.Y + room * 1.5), fine, small * 0.5, most, fits))
            {
                double apart = Math.Abs(one.X - was.X) + Math.Abs(one.Y - was.Y);
                if (apart < least && Off(one.Color, was.Color) < Near) { least = apart; best = one; }
            }
            if (best != null) Add(next, best);
        }
        int side = fine * 200, columns = (wide + side - 1) / side, rows = (high + side - 1) / side;
        if (partsAt == null || partsAt.Length != columns * rows || partsWide != columns) { partsAt = new double[columns * rows]; partsWide = columns; for (int i = 0; i < partsAt.Length; i++) partsAt[i] = now - 1000; }
        for (int turn = 0; turn < 2; turn++)
        {
            int part = 0;
            double worth = -1;
            for (int i = 0; i < partsAt.Length; i++)
            {
                double far = Math.Abs((i % columns + 0.5) * side - me.X) + Math.Abs((i / columns + 0.5) * side - me.Y), one = (now - partsAt[i]) / (1 + far / high);
                if (one > worth) { worth = one; part = i; }
            }
            partsAt[part] = now;
            int left = part % columns * side, top = part / columns * side;
            foreach (Patch one in Patches(at, (int)Math.Max(0, left - room), (int)Math.Max(0, top - room), (int)Math.Min(wide, left + side + room), (int)Math.Min(high, top + side + room), fine, small * 0.5, most, fits)) Add(next, one);
        }
        // The near ones are the ones it goes to.
        next.Sort(delegate(Patch a, Patch b) { return (Math.Abs(a.X - me.X) + Math.Abs(a.Y - me.Y)).CompareTo(Math.Abs(b.X - me.X) + Math.Abs(b.Y - me.Y)); });
        if (next.Count > 8) next.RemoveRange(8, next.Count - 8);
        tiny = next;
        foreach (Patch one in tiny) Add(all, one);
        return all;
    }
    private static void Add(List<Patch> list, Patch one)
    {
        if (!list.Exists(delegate(Patch other) { return Math.Abs(other.X - one.X) < (other.W + one.W) / 2 && Math.Abs(other.Y - one.Y) < (other.H + one.H) / 2 && Off(other.Color, one.Color) < Near; })) list.Add(one);
    }

    private void Seek(Func<int, int, int> at, int wide, int high, Box me, double size, Predicate<Patch> ofOther, double now)
    {
        if (now - sweptAt < 150) return;
        sweptAt = now;
        List<Kind> good = kinds.FindAll(delegate(Kind one) { return one.Good; });
        if (good.Count == 0) { goal = null; return; }
        double small = 1e9, large = 0;
        foreach (Kind one in good) { small = Math.Min(small, one.Size * size); large = Math.Max(large, one.Size * size); }
        shunned.RemoveAll(delegate(double[] one) { return now - one[2] > 12000; });
        Box? best = null;
        double least = double.MaxValue;
        foreach (Patch one in Around(at, wide, high, me, good, small, large, now))
        {
            Kind kind = KindOf(one, size, false);
            double apart = Math.Max(0, Gap(one.X, one.Y, one.W, one.H, me));
            if (kind == null || !kind.Good || apart >= least || ofOther(one) || Gap(one.X, one.Y, 0, 0, me) < 0 || shunned.Exists(delegate(double[] bad) { return Math.Abs(bad[0] - one.X) + Math.Abs(bad[1] - one.Y) < size; })) continue;
            least = apart; best = new Box { X = one.X, Y = one.Y, W = one.W, H = one.H };
        }
        // Another place is another try. What comes no closer for a while cannot be reached, or is a part of the screen and not of the world.
        bool same = best != null && goal != null && Math.Abs(best.Value.X - goal.Value.X) + Math.Abs(best.Value.Y - goal.Value.Y) < size * 1.5;
        if (!same || least < closest - size * 0.2) { towardAt = now; closest = least; }
        else if (now - towardAt > 4000) { shunned.Add(new[] { best.Value.X, best.Value.Y, now }); best = null; }
        goal = best;
    }

    // Where the nearest of them is, or null. Nobody has to go there.
    public Box? Goal { get { return goal; } }
    // With a camera: whether it is still in the picture, and not below it already
    public bool Sees { get { return toward != null; } }
    // While it does not go there, no time passes for it.
    public void Wait(double now) { towardAt = now; }

    public List<double[]> Keep()
    {
        var rows = new List<double[]>();
        foreach (Kind one in kinds) if (one.Gave > 0) rows.Add(new[] { one.Color, Math.Round(one.Size, 3), Math.Round(Math.Min(one.Gave, 20), 2), Math.Round(Math.Min(one.Nothing, 20), 2) });
        return rows;
    }

    // Old things count less, so that a look that gives nothing any more is found out soon.
    public void Recall(List<double[]> rows)
    {
        foreach (double[] row in rows) if (row.Length == 4 && row[1] > 0.02 && row[1] < 4 && row[2] >= 0 && row[3] >= 0 && kinds.Count < Most) kinds.Add(new Kind { Color = (int)row[0] & 0xFFFFFF, Size = row[1], Gave = Math.Min(4, row[2]), Nothing = Math.Min(4, row[3]) });
    }
}
