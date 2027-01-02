using System;
using System.Collections.Generic;

// Where to stand while the mouse aims: sideways steps, the distance to the target, and backing off when the own health is low.
// Only numbers go in and out, as in Pilot.cs.
internal sealed class Feet
{
    private readonly PlayStyle style;
    private readonly Random random;
    private double legUntil, backUntil = -1e9, backFrom, firedFor, emptySince = -1, lastAt, firedAt = -1e9;
    private int side = 1;
    private bool steps, loaded = true;
    public int Backed, Reloads;
    // How far it stays from what comes, in sizes of a figure
    public double Room = 0.5;

    public Feet(PlayStyle style, int seed) { this.style = style; random = new Random(seed); }

    // size: how high the target stands in the picture, from 0 to 1. awayX and awayY: from the target to the own figure, where that is known
    // because the game is seen from above. health: from 0 to 1, or below 0 if nobody knows it.
    public Walker.Keys Decide(bool seen, double size, bool above, double awayX, double awayY, double health, double now)
    {
        var keys = new Walker.Keys();
        if (style.Retreat > 0 && health >= 0 && health < style.Retreat && now > backUntil + 4000) { backUntil = now + 1500; backFrom = now; Backed++; }
        // It goes on backing off until it has recovered, but not forever: with a wall behind, standing there helps nobody.
        bool back = now < backUntil;
        if (back && health >= 0 && health < Math.Min(0.95, style.Retreat + 0.1) && now - backFrom < 5000) backUntil = Math.Max(backUntil, now + 100);
        if (!seen && !back) return keys;
        if (now >= legUntil)
        {
            // Steps of changing length, so that nobody can count on them.
            legUntil = now + 280 + random.NextDouble() * 620;
            side = -side;
            steps = random.NextDouble() < (back ? 1 : style.Strafe);
        }
        int near = back ? -1 : style.Close <= 0 || size <= 0 ? 0 : size < style.Close * 0.75 ? 1 : size > style.Close * 1.35 ? -1 : 0;
        if (!above)
        {
            keys.Left = steps && side < 0; keys.Right = steps && side > 0;
            keys.Up = near > 0; keys.Down = near < 0;
            return keys;
        }
        // From above, the keys are directions of the screen.
        double far = Math.Sqrt(awayX * awayX + awayY * awayY), x = 0, y = 0;
        if (far > 1) { x = -near * awayX / far + (steps ? side * -awayY / far : 0); y = -near * awayY / far + (steps ? side * awayX / far : 0); }
        else if (steps) { if (((int)(legUntil / 10) & 1) == 0) x = side; else y = side; }
        keys.Left = x < -0.38; keys.Right = x > 0.38; keys.Up = y < -0.38; keys.Down = y > 0.38;
        return keys;
    }

    private Walker.Keys held;
    private double weakUntil = -1e9, weakFrom, pace, heldAt;

    // It backs off while the health is low, but not forever: who cannot get away has to go on fighting.
    private bool Weak(double health, double now)
    {
        double low = style.Retreat > 0 ? style.Retreat : 0.35;
        if (health >= 0 && health < low && now > weakUntil + 2500) { weakFrom = now; weakUntil = now + 1000; Backed++; }
        else if (now < weakUntil && health >= 0 && health < Math.Min(0.95, low + 0.1) && now - weakFrom < 6000) weakUntil = Math.Max(weakUntil, now + 100);
        return now < weakUntil;
    }

    private void Leg(double now, double share)
    {
        if (now < legUntil) return;
        legUntil = now + 280 + random.NextDouble() * 620;
        side = -side;
        steps = random.NextDouble() < share;
    }

    // In a fight seen through the own eyes. far: how far the target is, and least and most: how far it should be, in sizes of a figure.
    public Walker.Keys Fight(bool seen, double far, double least, double most, bool danger, double health, double now)
    {
        bool weak = Weak(health, now);
        if (!seen && !weak) return new Walker.Keys();
        Leg(now, weak || danger ? 1 : Math.Max(style.Strafe, 0.6));
        if (danger) steps = true;
        int near = weak ? -1 : far > most ? 1 : far < least ? -1 : 0;
        return new Walker.Keys { Left = steps && side < 0, Right = steps && side > 0, Up = near > 0, Down = near < 0 };
    }

    // In a fight where the own figure can be seen: it tries in thought where each way leads, keeps the distance that was asked for, goes around
    // the target, and gets out of the way of what comes. standing: the figure is always in the same place of the screen, and the world moves.
    // around: how much it goes around, from 0 to 1. unit: the size of a figure in points.
    public Walker.Keys Around(Pilot.Course me, bool standing, List<Pilot.Course> goals, List<Pilot.Course> threats, int aim, double unit, double least, double most, int has, double around, double health, double left, double top, double right, double bottom, double now)
    {
        if (pace == 0) pace = (right - left) * 0.0003;
        if (!standing && me.Known && now - heldAt > 180 && (held.Left || held.Right || held.Up || held.Down))
        {
            double real = Math.Max(Math.Abs(me.VX), Math.Abs(me.VY));
            if (real > pace * 0.15) pace += 0.05 * (real - pace);
        }
        bool weak = Weak(health, now);
        if (goals.Count + threats.Count == 0) { held = new Walker.Keys(); return held; }
        Leg(now, Math.Max(style.Strafe, 0.75));
        int target = -1;
        double nearest = 1e18;
        for (int i = 0; i < goals.Count; i++)
        {
            double far = goals[i].Id == aim && aim != 0 ? -1 : Math.Abs(goals[i].X - me.X) + Math.Abs(goals[i].Y - me.Y);
            if (far < nearest) { nearest = far; target = i; }
        }
        // Where the figure stands still, the speed of everything else has its own in it.
        double ownX = standing ? ((held.Right ? 1 : 0) - (held.Left ? 1 : 0)) * pace : 0, ownY = standing ? ((held.Down ? 1 : 0) - (held.Up ? 1 : 0)) * pace : 0, cheapest = 1e18;
        var best = new Walker.Keys();
        for (int across = -1; across <= 1; across++) for (int down = -1; down <= 1; down++)
        {
            if (across < 0 && (has & 1) == 0 || across > 0 && (has & 2) == 0 || down < 0 && (has & 4) == 0 || down > 0 && (has & 8) == 0) continue;
            double by = across != 0 && down != 0 ? pace * 0.71 : pace, cost = across == 0 && down == 0 ? 0.3 : 0;
            foreach (int time in new[] { 80, 180, 320, 500, 750 })
            {
                double goX = me.X + across * by * time, goY = me.Y + down * by * time;
                // The edge stops the figure.
                if (!standing) { goX = Math.Max(left + me.W / 2, Math.Min(right - me.W / 2, goX)); goY = Math.Max(top + me.H / 2, Math.Min(bottom - me.H / 2, goY)); }
                double soon = 1 - time / 1100.0;
                foreach (Pilot.Course one in threats)
                {
                    double gap = GapAt(one, goX, goY, me, ownX, ownY, time) / unit;
                    if (gap < Room) cost += (gap <= 0 ? 9 : 4) * soon;
                }
                for (int i = 0; i < goals.Count; i++)
                {
                    double gap = GapAt(goals[i], goX, goY, me, ownX, ownY, time) / unit;
                    if (weak) { cost += 0.7 * Math.Max(0, 6 - gap) * soon; continue; }
                    // Not into the others on the way to one
                    if (i != target) { if (gap < Math.Max(0.4, least)) cost += (Math.Max(0.4, least) - gap) * soon; continue; }
                    if (gap > most) cost += Math.Min(6, gap - most) * 1.2; else if (gap < least) cost += (least - gap) * 1.2;
                }
            }
            if (!weak && steps && target >= 0 && around > 0)
            {
                double x = goals[target].X - me.X, y = goals[target].Y - me.Y, whole = Math.Max(1, Math.Sqrt(x * x + y * y)), length = across != 0 && down != 0 ? 0.71 : 1;
                // With keys for one line only, going around is going there and back.
                cost -= 1.2 * around * side * ((has & 12) == 0 ? across : (has & 3) == 0 ? down : (across * y - down * x) / whole * length);
            }
            if (!standing)
            {
                double edge = unit * 1.5, x = me.X + across * by * 300, y = me.Y + down * by * 300;
                if ((has & 3) != 0 && (x < left + edge || x > right - edge)) cost += 1.5;
                if ((has & 12) != 0 && (y < top + edge || y > bottom - edge)) cost += 1.5;
            }
            if ((across < 0) != held.Left || (across > 0) != held.Right || (down < 0) != held.Up || (down > 0) != held.Down) cost += 0.3;
            if (cost < cheapest) { cheapest = cost; best = new Walker.Keys { Left = across < 0, Right = across > 0, Up = down < 0, Down = down > 0 }; }
        }
        if (best.Left != held.Left || best.Right != held.Right || best.Up != held.Up || best.Down != held.Down) heldAt = now;
        held = best;
        return best;
    }

    // From edge to edge, after a time in which the figure went to a place
    private static double GapAt(Pilot.Course one, double x, double y, Pilot.Course me, double ownX, double ownY, double time)
    {
        double apartX = Math.Abs(one.X + (one.VX + ownX) * time - x) - (one.W + me.W) / 2, apartY = Math.Abs(one.Y + (one.VY + ownY) * time - y) - (one.H + me.H) / 2;
        return apartX > 0 && apartY > 0 ? Math.Sqrt(apartX * apartX + apartY * apartY) : Math.Max(apartX, apartY);
    }

    // Whether this is the moment to reload: it has shot, and nobody has been there for a while.
    public bool Reload(bool seen, bool fired, double now)
    {
        double passed = lastAt > 0 ? Math.Min(100, now - lastAt) : 0;
        lastAt = now;
        if (fired) { firedFor += passed; firedAt = now; loaded = false; }
        if (seen) { emptySince = -1; return false; }
        if (emptySince < 0) emptySince = now;
        if (loaded || now - emptySince < style.Reload || now - firedAt < 200) return false;
        loaded = true; firedFor = 0; Reloads++;
        return true;
    }
}

// How full a bar is, such as the one for the own health. It looks along the middle of it.
internal sealed class Bar
{
    private readonly List<int> known = new List<int>();
    public double Share = -1, Lost;
    private readonly List<double[]> drops = new List<double[]>();

    // How much was lost in the last ten seconds, as a part of all of it. Call it after See.
    public double Recent(double now)
    {
        double sum = 0;
        if (Lost > noted + 0.001) { drops.Add(new[] { now, Lost - noted }); noted = Lost; if (drops.Count > 200) drops.RemoveRange(0, 100); }
        foreach (double[] one in drops) if (now - one[0] < 10000) sum += one[1];
        return sum;
    }
    private double noted;

    private static int Off(int a, int b) { return Math.Abs((a >> 16 & 255) - (b >> 16 & 255)) + Math.Abs((a >> 8 & 255) - (b >> 8 & 255)) + Math.Abs((a & 255) - (b & 255)); }
    private bool Knows(int color) { foreach (int one in known) if (Off(one, color) < 90) return true; return false; }

    // row: the colors from left to right.
    public void See(int[] row)
    {
        if (row.Length < 8) return;
        // The edge can be a frame around the bar.
        int from = Math.Max(1, row.Length / 25), first = row[from], count = 0, gap = 0, reach = from;
        for (int i = from; i < row.Length; i++)
        {
            // A color can change along the way, and a number can stand on the bar.
            if (Off(row[i], first) < 110) { count++; gap = 0; reach = i + 1; }
            else if (++gap > Math.Max(3, row.Length / 6)) break;
        }
        double share = Math.Min(1, reach / (double)(row.Length - from));
        if (Share < 0) { known.Add(first); Share = share; return; }
        if (!Knows(first))
        {
            // Green turns yellow and red as it gets less. When the whole bar has a new color at once, it is what lies behind an empty one.
            if (share > Share + 0.25) share = 0;
            else if (known.Count < 12) known.Add(first);
        }
        if (share < Share - 0.02) Lost += Share - share;
        Share = share;
    }
}

// Tries ways to aim on movement that was recorded while it played, many times faster than a game goes.
internal static class Rehearsal
{
    public struct Step { public int Id; public double At, X, Y, W, H; }

    private sealed class Course { public List<Step> Steps = new List<Step>(); public double Shown = -1, Gone = -1; public int At; }

    private static bool Place(Course course, double time, out double x, out double y, out Step near)
    {
        List<Step> steps = course.Steps;
        x = y = 0; near = steps[0];
        if (time < steps[0].At || time > steps[steps.Count - 1].At) return false;
        int at = course.At;
        while (at > 0 && steps[at].At > time) at--;
        while (at + 1 < steps.Count && steps[at + 1].At <= time) at++;
        course.At = at;
        near = steps[at];
        x = near.X; y = near.Y;
        if (at + 1 >= steps.Count) return true;
        Step next = steps[at + 1];
        double part = (time - near.At) / Math.Max(0.001, next.At - near.At);
        x += (next.X - near.X) * part; y += (next.Y - near.Y) * part;
        return true;
    }

    // lead: how much later a shot arrives than it is fired, as the real shots have shown. Gives points for hits, more for quick ones, or with
    // a held button the part of the time on the target.
    public static double Try(List<Step> film, Pilot.Way way, Pilot.Fire fire, double wide, double high, double lag, double cooldown, double lead, PlayStyle style)
    {
        var byId = new Dictionary<int, Course>();
        foreach (Step step in film)
        {
            Course course;
            if (!byId.TryGetValue(step.Id, out course)) byId[step.Id] = course = new Course();
            course.Steps.Add(step);
        }
        var courses = new List<Course>();
        foreach (Course course in byId.Values) if (course.Steps.Count > 4) courses.Add(course);
        if (courses.Count == 0) return 0;
        bool camera = way == Pilot.Way.Camera;
        double focal = wide / 2, viewX = 0, viewY = 0, score = 0, on = 0, seen = 0, shown = -1, first = film[0].At, last = film[film.Count - 1].At;
        var pilot = new Pilot(way, fire, wide, cooldown, camera ? 1 : 0, camera ? 1 : 0, lag) { High = high, Style = style };
        var turns = new Queue<double[]>();
        double pastX = 0, pastY = 0;
        var frames = new List<double>();
        foreach (Step step in film) if (frames.Count == 0 || step.At > frames[frames.Count - 1]) frames.Add(step.At);
        int frame = 0;
        for (double time = first; time < last; time += 4)
        {
            List<Pilot.Seen> things = null;
            while (frame < frames.Count && frames[frame] <= time) shown = frames[frame++];
            if (shown >= 0)
            {
                while (turns.Count > 0 && turns.Peek()[0] <= shown - lag) { double[] turn = turns.Dequeue(); pastX = turn[1]; pastY = turn[2]; }
                things = new List<Pilot.Seen>();
                foreach (Course course in courses)
                {
                    double x, y; Step near;
                    if (course.Gone >= 0 && shown > course.Gone + lag || !Place(course, shown, out x, out y, out near)) continue;
                    if (camera)
                    {
                        x -= pastX; y -= pastY;
                        if (Math.Abs(x) > focal * 0.78 || Math.Abs(y) > focal * 0.6) continue;
                        x = focal * Math.Tan(x / focal); y = Math.Tan(y / focal) * Math.Sqrt(focal * focal + x * x);
                    }
                    if (course.Shown < 0) course.Shown = shown;
                    things.Add(new Pilot.Seen { X = x, Y = y, W = near.W, H = near.H });
                }
                pilot.Look(things, shown);
                shown = -1;
            }
            Pilot.Act act = pilot.Decide(things, time, viewX, viewY);
            if (camera) { if (act.Dx != 0 || act.Dy != 0) { viewX += act.Dx; viewY += act.Dy; turns.Enqueue(new[] { time, viewX, viewY }); } }
            else if (act.Move) { viewX = act.X; viewY = act.Y; }
            if (!act.Shoot && fire == Pilot.Fire.Tap) continue;
            bool hit = false, any = false;
            foreach (Course course in courses)
            {
                double x, y; Step near;
                if (course.Gone >= 0 || !Place(course, time + lag + lead, out x, out y, out near)) continue;
                any = true;
                if (Math.Abs(x - viewX) > near.W / 2 || Math.Abs(y - viewY) > near.H / 2) continue;
                hit = true;
                if (fire != Pilot.Fire.Tap) break;
                course.Gone = time;
                score += 1 - 0.5 * Math.Min(1, (time - course.Shown) / 2000);
                break;
            }
            if (fire == Pilot.Fire.Tap) { if (!hit) score -= 0.3; }
            else if (any) { seen++; if (hit && (act.Down || fire == Pilot.Fire.None)) on++; }
        }
        return fire == Pilot.Fire.Tap ? score : seen > 0 ? on * 100 / seen : 0;
    }
}

// Whether the keys for walking move anything: the own figure, or the whole picture where the view follows it. Ways are flags: 1 left, 2 right,
// 4 up, and 8 down.
internal sealed class Footing
{
    private const int Parts = 320, Most = 40;
    private int ways, hadId;
    private double since, firstAt, hadX, hadY, down, with;
    private bool had;
    private double[] columns, rows;

    public void Press(int flags, double now) { if (flags == ways) return; ways = flags; since = now; columns = null; }

    // Whether it is worth looking now. A picture shows a key a moment later.
    public bool Due(double now) { return ways != 0 && now - since > 120 && (columns == null || now - firstAt > 200); }

    // me: the own figure, or null when nobody sees it
    public void Look(Func<int, int, int> at, int wide, int high, Pilot.Course? me, double now)
    {
        double[] across = Along(at, wide, high, true), along = Along(at, wide, high, false);
        double passed = now - firstAt;
        if (columns != null && passed < 700)
        {
            int x = (ways >> 1 & 1) - (ways & 1), y = (ways >> 3 & 1) - (ways >> 2 & 1);
            bool moved = me != null && had && me.Value.Id == hadId && ((me.Value.X - hadX) * x > me.Value.W * 0.1 || (me.Value.Y - hadY) * y > me.Value.H * 0.1);
            // When the view goes right, everything in it goes left.
            moved = moved || x != 0 && Shift(columns, across) * x < 0 || y != 0 && Shift(rows, along) * y < 0;
            if (x != 0 || y != 0) { down += passed; if (moved) with += passed; }
            if (down > 10000) { down /= 2; with /= 2; }
        }
        columns = across; rows = along; firstAt = now; had = me != null;
        if (had) { hadX = me.Value.X; hadY = me.Value.Y; hadId = me.Value.Id; }
    }

    // Null: nobody knows yet.
    public bool? Moves { get { return with >= 400 && with >= down * 0.25 ? true : down >= 3000 && with < down * 0.1 ? (bool?)false : null; } }

    private static double[] Along(Func<int, int, int> at, int wide, int high, bool across)
    {
        var line = new double[Parts];
        for (int i = 0; i < Parts; i++) for (int k = 0; k < 12; k++)
        {
            double one = (i + 0.5) / Parts, other = 0.15 + 0.7 * k / 11;
            int color = across ? at((int)(one * wide), (int)(other * high)) : at((int)(other * wide), (int)(one * high));
            line[i] += ((color >> 16 & 255) + (color >> 8 & 255) + (color & 255)) / 36.0;
        }
        return line;
    }

    private static double Apart(double[] one, double[] other, int step)
    {
        double sum = 0;
        for (int i = Most; i < Parts - Most; i++) sum += Math.Abs(one[i] - other[i + step]);
        return sum / (Parts - 2 * Most);
    }

    // How far the picture went, or 0 when it only changed
    private static int Shift(double[] one, double[] other)
    {
        double still = Apart(one, other, 0), least = still * 0.6;
        int best = 0;
        if (still < 1) return 0;
        for (int step = -Most; step <= Most; step++) { double apart = Apart(one, other, step); if (apart < least) { least = apart; best = step; } }
        return best;
    }
}
