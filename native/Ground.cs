using System;
using System.Collections.Generic;

// Keeps a figure on what it stands on. In a game seen from the side the figure falls by itself, and then the ground matters more than any
// opponent: where it ends, going on means to be lost. Nobody has to say what the ground looks like. Where the figure stands still, its feet are
// on it, and from there its upper edge is followed to both sides. That is done again with each look, so the view may move too.
// Places are in points of the picture that is looked at.
internal sealed class Ground
{
    // Whether the figure falls by itself. Null: not known yet. What was said, kept, or found out can be wrong, so it can change.
    public bool? Side;
    public int Falls;
    // How much room it keeps to the end of the ground, 1 at first. Each fall makes it more careful, and a long time without one a little bolder,
    // because too much room keeps it from its targets. It is kept for the next time.
    public double Care = 1;
    public bool Known { get { return known; } }
    // Whether the ground ends near the figure, with nothing below to land on
    public bool AtEdge { get { return Side == true && (Out || known && Beside(lastW * 1.5) != 0 && !Lands(Beside(lastW * 1.5))); } }
    // Whether it is in the air now with nothing below it. What holds it up there, such as an attack, can cost it the way back.
    public bool Out { get { return Side == true && isOut; } }
    // All ground in view that is known, each as left, right, and top
    public List<double[]> Surfaces { get { return all.ConvertAll(delegate(Surface one) { return new[] { one.From, one.To, one.Top }; }); } }
    // What a jump in the air does, measured in heights of the figure: how many there are until it lands, how high each takes it, and how fast it is
    // pulled down, for each millisecond twice. Nothing is said about them before. They are found out and kept for the next time.
    public double Lifts = 1, Rise, Weight;
    public double From { get { return from; } }
    public double To { get { return to; } }

    private readonly bool across, up, act, given;
    private bool known, openLeft, openRight, standing, gone;
    private double from, to, top, foundAt = -1e9, lookedAt = -1e9, restedAt = -1, roseAt = -1e9, sankAt = -1, downAt = -1e9, jumpAt = -1e9, jumpUntil = -1e9, metAt = -1e9, heldAt = -1, higherAt, lastX, lastY, lastW, lastH;
    private int tries, way;
    private double[] stay;
    private double seenAt = -1, sinks, tall;
    // What speaks for a pull down: more each time it came down by itself onto an edge, less each time it went up and simply stayed there.
    private double pull, restY = double.NaN, upAt = -1;
    private bool rose, fell, settled, onEdge;
    // How well each of the two keys makes it jump, from 0 to 1. Which one does it differs from game to game. A key that is there only for jumping
    // is tried first, because up often only looks up.
    public double ByUp = 0.5, ByAct = 0.6;
    private bool withAct, fromGround;
    private double leapAt = -1;
    // Other ground, where the nearest goal stands: from, to, and top. Cross: how well it went to jump over to it, from 0 to 1.
    public double Cross = Usual;
    private const double Usual = 0.6;
    private double otherFrom, otherTo, otherTop, otherAt = -1e9, goalY, goalAt = -1, crossAt, pace, air;
    private int crossing, goalId;
    private sealed class Surface { public double From, To, Top, At; public bool Left, Right; public int Missed; }
    private readonly List<Surface> all = new List<Surface>();
    // How ground looks that somebody stood on. What looks the same is taken for ground too, before anybody was there.
    private readonly List<int[]> looks = new List<int[]>();
    // Where the figure fell through although it looked like ground: the top is measured from the ground, so that the view may move.
    private readonly List<double[]> wrong = new List<double[]>();
    private readonly Dictionary<int, double[]> still = new Dictionary<int, double[]>();
    private bool isOut, knocked, left;
    private double unitNow, feetWas = double.NaN, leapFrom, leapTop, pullFrom, pullAt = -1;
    private int column, turn, lifted, failed, backs, walks;
    private double walksAt, backAt, wentBack;
    private bool rises;

    // across, up, act: which keys there are. act is a key of its own that jumps or dodges.
    public Ground(bool across, bool up, bool act, bool? side) { this.across = across; this.up = up; this.act = act; Side = side; given = side != null; }

    // A place that the figure must not leave, as left, top, right, and bottom, or null.
    public void Stay(double[] place) { stay = place; }

    public void Pressed(Walker.Keys keys, double now) { if (keys.Down) downAt = now; int goes = (keys.Right ? 1 : 0) - (keys.Left ? 1 : 0); if (goes != walks) { walks = goes; walksAt = now; } if (!keys.Up) upAt = -1; else if (upAt < 0) upAt = now; }

    // me: where the figure is. goals: what it goes for, if there is anything. Call it with each new picture in which the figure was found.
    public void Look(Func<int, int, int> at, int wide, int high, Pilot.Course me, double now, List<Pilot.Course> goals = null)
    {
        metAt = now; gone = false;
        lastX = me.X; lastY = me.Y; lastW = me.W; lastH = me.H; tall = high;
        // Its height changes with each pose, and what was measured in it must not.
        unitNow = unitNow == 0 ? Math.Max(8, me.H) : unitNow + 0.03 * (Math.Max(8, me.H) - unitNow);
        double unit = Math.Max(8, me.H), speed = me.VY / unit * 1000, passed = seenAt < 0 ? 0 : Math.Max(0, Math.Min(100, now - seenAt));
        seenAt = now;
        // Where it is known that it falls by itself, the key for down explains nothing.
        sinks = Side == true || now - downAt > 300 ? speed : 0;
        // A little with each moment, so that many short rounds count as much as a long one.
        Care = Math.Max(1, Care * Math.Exp(-passed * 0.0000018));
        if (Cross < Usual) Cross += (Usual - Cross) * passed / 60000;
        // Up and then down again without a key for it: something pulls it down.
        if (speed < -0.8) { roseAt = now; sankAt = -1; rose = true; }
        else if (speed > 0.8 && now - downAt > 300 && now - roseAt < 1500) { if (sankAt < 0) sankAt = now; else if (now - sankAt > 90) { fell = true; rose = false; } }
        else { if (speed > 0.8) rose = false; sankAt = -1; }
        // A jump is over sooner. Who goes up for so long walks there.
        if (speed < -0.3 && upAt >= 0 && now - upAt > 900) { upAt = now; rose = false; pull = Math.Max(-4, pull - 1); }
        if (Math.Abs(speed) < 0.35) { if (restedAt < 0) restedAt = now; } else { restedAt = -1; settled = false; }
        standing = restedAt >= 0 && now - restedAt > 110;
        Judge(at, wide, high, me, unit, now);
        if (Side != true) { known = isOut = false; crossing = 0; all.Clear(); return; }
        if (leapAt >= 0 && (roseAt > leapAt || now - leapAt > (fromGround ? 350 : 200)))
        {
            // In the air there may be no jump left, so only from the ground it says something when nothing happens.
            bool good = roseAt > leapAt;
            if (good || fromGround) { if (withAct) ByAct += 0.3 * ((good ? 1 : 0) - ByAct); else ByUp += 0.3 * ((good ? 1 : 0) - ByUp); }
            // Who is thrown up by others at that moment did not jump.
            if (!fromGround && !(good && Math.Abs(me.VX) > Math.Max(pace, me.W * 0.006) * 1.5)) { if (good) { lifted++; failed = 0; rises = true; leapTop = leapFrom; } else failed++; }
            leapAt = -1;
        }
        Measure(me, now);
        if (standing)
        {
            Landed();
            if (tries == 1 && known && Math.Abs(me.Y + me.H / 2 - top) < unit * 0.3 && restedAt - jumpAt > 150 && restedAt - jumpAt < 2500) air = air == 0 ? restedAt - jumpAt : air + 0.3 * (restedAt - jumpAt - air);
            tries = 0;
            // Only what its own keys do: who is hit flies faster than it can walk.
            double goes = me.VX * walks; if (walks != 0 && now - walksAt > 150) pace += (goes > pace ? 0.2 : goes > pace * 0.7 ? 0.02 : 0) * (goes - pace);
        }
        if (Touches(me)) Landed();
        Through(me, now);
        if (now - lookedAt < 45) return;
        lookedAt = now;
        double begin, end, line;
        bool left, right;
        if (standing && Follow(at, wide, high, me.X, me.Y + me.H / 2, Math.Max(4, unit * 0.16), me.W, out begin, out end, out line, out left, out right)) Take(begin, end, line, left, right, now);
        // While it is in the air the ground is looked for where it was, because the view can have moved a little. It follows a figure that flies far.
        else if (known && !standing && (Again(at, wide, high, unit * 0.14, me.W, out begin, out end, out line, out left, out right) || Again(at, wide, high, unit * 0.5, me.W, out begin, out end, out line, out left, out right))) Take(begin, end, line, left, right, now);
        if (now - foundAt > 4000) known = false;
        if (standing && foundAt == now) Learn(at, wide, high);
        Others(at, wide, high, goals, now);
        Check(at, wide, high, me.W, now);
        Search(at, wide, high, me.W, now);
        if (known && goals != null) Seek(at, wide, high, me, goals, now);
    }

    private bool Again(Func<int, int, int> at, int wide, int high, double reach, double body, out double begin, out double end, out double line, out bool left, out bool right)
    {
        return Follow(at, wide, high, (from + to) / 2, top, Math.Max(4, reach), body, out begin, out end, out line, out left, out right) && end - begin > (to - from) * 0.6 && end - begin < (to - from) * 1.5;
    }

    // It is on the ground again or lost, so all jumps are there again. How many there were is believed bit by bit, because a hit can look like a
    // jump. Who pressed in vain at the end has fewer than it was thought.
    private void Landed()
    {
        if (lifted > Lifts || failed > 0 && lifted > 0) Lifts = Math.Max(1, Lifts + 0.5 * (lifted - Lifts));
        lifted = failed = 0; rises = false; pullAt = -1;
    }

    // Whether it fell and now stays at the height of some ground. That gives the jumps back too, even if it is hit again before it stands.
    private bool Touches(Pilot.Course me)
    {
        double feet = me.Y + me.H / 2, slow = unitNow * 0.0004;
        if (me.VY > unitNow * 0.001) { came = true; held = 0; return false; }
        if (Math.Abs(me.VY) > slow) { held = 0; if (me.VY < 0) came = false; return false; }
        if (!came || ++held < 2 || !all.Exists(delegate(Surface one) { return Math.Abs(feet - one.Top) < unitNow * 0.2 && me.X > one.From - me.W * 0.5 && me.X < one.To + me.W * 0.5; })) return false;
        came = false;
        return true;
    }
    private bool came;
    private int held;

    // How high a jump in the air takes it, and how fast it is pulled down
    private void Measure(Pilot.Course me, double now)
    {
        double feet = me.Y + me.H / 2;
        if (rises) { leapTop = Math.Min(leapTop, feet); if (me.VY > 0) { rises = false; double high = (leapFrom - leapTop) / unitNow; if (high > 0.2) Rise = Rise == 0 ? high : Rise + 0.3 * (high - Rise); } }
        // Only from where it turns: later the air holds many back, and a jump or a hit in between says nothing.
        if (standing || leapAt >= 0 || me.VY < 0 && pullAt >= 0) pullAt = -1;
        else if (pullAt < 0) { if (me.VY >= 0 && me.VY < unitNow * 0.003) { pullAt = now; pullFrom = me.VY; } }
        else if (now - pullAt >= 110) { double by = (me.VY - pullFrom) / (now - pullAt) / unitNow; pullAt = -1; if (by > 0) Weight = Weight == 0 ? by : Weight + 0.2 * (by - Weight); }
    }

    // What it falls through is no ground, whatever it looks like. With the key for down many games let it through.
    private void Through(Pilot.Course me, double now)
    {
        double feet = me.Y + me.H / 2;
        for (int i = all.Count - 1; i >= 0 && !standing && me.VY > 0 && now - downAt > 500 && known; i--)
        {
            Surface one = all[i];
            if (now - one.At > 400 || me.X < one.From + me.W || me.X > one.To - me.W || feet < one.Top + unitNow * 0.5 || double.IsNaN(feetWas) || feetWas > one.Top + unitNow * 0.5) continue;
            // Only if it came from above it
            if (highest > one.Top - unitNow * 0.3) continue;
            wrong.Add(new[] { (one.From + one.To) / 2 - from, one.Top - top, now }); if (wrong.Count > 12) wrong.RemoveAt(0);
            all.RemoveAt(i);
        }
        highest = standing || me.VY <= 0 || double.IsNaN(feetWas) ? feet : Math.Min(highest, feet);
        feetWas = feet;
    }
    private double highest;

    // The color right below the upper edge that it stands on, from nine places, and how much those differ. Where they differ a lot, figures are in
    // the way or it is ground with a picture of its own, and then nothing else can be told by it.
    private void Learn(Func<int, int, int> at, int wide, int high)
    {
        var all = new int[9];
        int row = (int)Math.Min(high - 1, top + 3), color = 0, apart = 0;
        for (int i = 0; i < 9; i++) all[i] = at((int)Math.Max(0, Math.Min(wide - 1, from + (to - from) * (i + 0.5) / 9)), row);
        long least = long.MaxValue;
        foreach (int one in all) { long sum = 0; foreach (int other in all) sum += Apart(one, other); if (sum < least) { least = sum; color = one; } }
        Array.Sort(all, delegate(int a, int b) { return Apart(a, color).CompareTo(Apart(b, color)); });
        apart = Apart(all[6], color);
        if (apart > 24 || looks.Exists(delegate(int[] one) { return Apart(one[0], color) < 8; })) return;
        looks.Add(new[] { color, Math.Max(14, apart * 3 / 2) }); if (looks.Count > 6) looks.RemoveAt(0);
    }

    // Nearly all of it has to look like one kind of ground. Half of it is what is seen where two other things meet.
    private bool Alike(Func<int, int, int> at, int wide, int high, double begin, double end, double line)
    {
        int row = (int)Math.Min(high - 1, line + 3);
        foreach (int[] one in looks)
        {
            int same = 0;
            for (int i = 0; i < 9; i++) if (Apart(at((int)Math.Max(0, Math.Min(wide - 1, begin + (end - begin) * (i + 0.5) / 9)), row), one[0]) <= one[1]) same++;
            if (same >= 7) return true;
        }
        return false;
    }

    // Puts ground into the list, or brings up to date what is there
    private Surface Meet(double begin, double end, double line, bool left, bool right, double now)
    {
        Surface found = null;
        foreach (Surface one in all) if (Math.Abs(one.Top - line) < unitNow * 0.3 && one.From < end && one.To > begin && (found == null || Math.Abs(one.Top - line) < Math.Abs(found.Top - line))) found = one;
        if (found == null) { found = new Surface(); all.Add(found); if (all.Count > 12) all.RemoveAt(0); }
        found.From = begin; found.To = end; found.Top = line; found.Left = left; found.Right = right; found.At = now; found.Missed = 0;
        return found;
    }

    // Where others stand is ground too. In the air nobody stays at one height for so long.
    private void Others(Func<int, int, int> at, int wide, int high, List<Pilot.Course> goals, double now)
    {
        if (goals == null) return;
        if (still.Count > 40) still.Clear();
        int looked = 0;
        foreach (Pilot.Course one in goals)
        {
            double[] since;
            if (!still.TryGetValue(one.Id, out since)) still[one.Id] = since = new[] { now, -1e9 };
            if (Math.Abs(one.VY) > one.H * 0.00035) { since[0] = now; continue; }
            if (now - since[0] < 220 || now - since[1] < 500 || looked++ > 0) continue;
            since[1] = now;
            double begin, end, line;
            bool left, right;
            if (!Follow(at, wide, high, one.X, one.Y + one.H / 2, Math.Max(4, one.H * 0.16), one.W, out begin, out end, out line, out left, out right)) continue;
            // How it looks is only learned where the own figure stands, because others also fly and hang.
            Meet(begin, end, line, left, right, now);
        }
    }

    // One after another it is looked for again where it was. What is beyond the picture now stays known for a while.
    private void Check(Func<int, int, int> at, int wide, int high, double body, double now)
    {
        if (all.Count == 0) return;
        Surface one = all[turn = (turn + 1) % all.Count];
        if (now - one.At < 100) return;
        double begin, end, line, long1 = one.To - one.From;
        bool left, right, inside = one.Top > 10 && one.Top < high - 8 && one.To > body && one.From < wide - body;
        if (inside && Follow(at, wide, high, (Math.Max(0, one.From) + Math.Min(wide, one.To)) / 2, one.Top, Math.Max(4, unitNow * 0.22), body, out begin, out end, out line, out left, out right) && (left || right || end - begin > long1 * 0.6 && end - begin < long1 * 1.5))
        { one.From = begin; one.To = end; one.Top = line; one.Left = left; one.Right = right; one.At = now; one.Missed = 0; }
        else if (inside ? ++one.Missed > 5 : now - one.At > 8000) all.Remove(one);
    }

    // Looks through the picture bit by bit, a few columns each time, for upper edges that look like ground somebody stood on. So it knows its ways
    // back before it needs one.
    private void Search(Func<int, int, int> at, int wide, int high, double body, double now)
    {
        if (looks.Count == 0 || !known) return;
        int step = (int)Math.Max(16, body * 1.3), tried = 0;
        for (int i = 0; i < 2; i++)
        {
            column += step; if (column >= wide) column = column % step;
            for (int row = 10; row < high - 8 && tried < 4; row += 2)
            {
                int above = at(column, row - 2), below = at(column, row + 3);
                if (Apart(below, above) <= 9 || !looks.Exists(delegate(int[] one) { return Apart(one[0], below) <= one[1]; }) || all.Exists(delegate(Surface one) { return Math.Abs(one.Top - row) < 8 && column > one.From - 8 && column < one.To + 8; })) continue;
                double begin, end, line;
                bool left, right;
                tried++;
                if (!Follow(at, wide, high, column, row, 4, body, out begin, out end, out line, out left, out right)) continue;
                row += 6;
                if (end - begin < body * 1.5 || !Alike(at, wide, high, begin, end, line)) continue;
                double middle = (begin + end) / 2 - from, height = line - top;
                if (wrong.Exists(delegate(double[] one) { return now - one[2] < 30000 && Math.Abs(one[0] - middle) < body * 2 && Math.Abs(one[1] - height) < unitNow * 0.4; })) continue;
                Meet(begin, end, line, left, right, now);
            }
        }
    }

    // The next ground below a place, or null
    private Surface Below(double x, double feet, double inset)
    {
        Surface best = null;
        foreach (Surface one in all) if ((one.Left || x >= one.From + inset) && (one.Right || x <= one.To - inset) && one.Top > feet - unitNow * 0.2 && (best == null || one.Top < best.Top)) best = one;
        return best;
    }

    // Whether there is other ground below, right beyond an end of this one, and enough of it
    private bool Lands(int side)
    {
        double near = side > 0 ? to : from - lastW * 2.5, far = near + lastW * 2.5;
        return side != 0 && all.Exists(delegate(Surface one) { return one.Top > top + unitNow * 0.3 && (one.Left || one.From < near) && (one.Right || one.To > far); });
    }

    // How long it takes to get onto some ground, in thought, or -1. wait: when it may jump first. late: it lets itself fall a little before each
    // jump. That way it stays in the air for longer, and gets further, but not as high.
    private double Arrives(Pilot.Course me, Surface one, int jumps, double wait, bool late)
    {
        const double step = 32;
        double weight = (Weight > 0 ? Weight : 0.00004) * unitNow, rise = (Rise > 0 ? Rise : 2) * unitNow, go = pace > 0 ? pace : me.W * 0.008;
        double x = me.X, y = me.Y + me.H / 2, vx = me.VX, vy = me.VY, turned = y, near = one.From + me.W * 0.2, far = one.To - me.W * 0.2, room = unitNow * 0.3;
        for (double time = 0; time < 2600; time += step)
        {
            bool over = x >= near && x <= far;
            if (over && y <= one.Top - room) return time;
            if (y > tall) return -1;
            if (vy <= 0) turned = y;
            if (jumps > 0 && time >= wait && vy >= 0 && (!late || y - turned > rise * 0.4)) { vy = -Math.Sqrt(2 * weight * rise); jumps--; turned = y; }
            int way = x < near ? 1 : x > far ? -1 : 0;
            vx += (way * go - vx) * step / 260;
            double next = x + vx * step;
            // Beside the ground and below its top it only gets as far as its side.
            if (y > one.Top && !over) next = way > 0 ? Math.Min(near - 1, next) : Math.Max(far + 1, next);
            x = next; vy += weight * step; y += vy * step;
        }
        return -1;
    }

    // Brings it back when there is nothing below it: to the ground it reaches the soonest, with a jump only when it would not get there without one
    // now. So the last jump is still there when it is needed. True when it has to jump.
    private bool Return(ref Walker.Keys next, Pilot.Course me, double now)
    {
        double feet = me.Y + me.H / 2, least = 1e18, nearest = 1e18;
        int jumps = (int)Math.Max(0, Math.Round(Lifts) - lifted);
        Surface goal = null, close = null;
        foreach (Surface one in all)
        {
            double apart = Math.Max(0, Math.Max(one.From - me.X, me.X - one.To)) + Math.Max(0, feet - one.Top), time = Arrives(me, one, jumps, 0, false);
            if (time < 0) time = Arrives(me, one, jumps, 0, true);
            if (apart < nearest) { nearest = apart; close = one; }
            // A short one is missed more easily. Who wanted to get over to other ground goes on, if it can.
            if (time < 0) continue;
            time += (one.To - one.From < me.W * 4 ? 200 : 0) - (crossing != 0 && !knocked && Math.Abs(one.Top - otherTop) < me.H * 0.4 && one.From < otherTo && one.To > otherFrom ? 600 : 0);
            if (time < least) { least = time; goal = one; }
        }
        bool sure = goal != null;
        // It does not get over there this time, so the way back is all that counts.
        if (crossing != 0 && !(sure && Math.Abs(goal.Top - otherTop) < me.H * 0.4 && goal.From < otherTo && goal.To > otherFrom)) crossing = 0;
        // One is kept back for what goes wrong, as long as there are several: how many there are is only a guess, and another hit can come.
        int counted = Math.Max(Math.Min(1, jumps), Math.Min(2, jumps - 1));
        goal = goal ?? close;
        if (goal == null) return false;
        double left = goal.From + me.W * 0.6, right = goal.To - me.W * 0.6;
        int way = me.X < left ? 1 : me.X > right ? -1 : 0;
        // Below it, the ground itself is in the way, so it goes up beside it.
        if (me.X > goal.From - me.W * 0.8 && me.X < goal.To + me.W * 0.8 && feet > goal.Top + unitNow * 0.3) way = me.X < (goal.From + goal.To) / 2 ? (me.X > goal.From - me.W * 0.4 ? -1 : 0) : me.X < goal.To + me.W * 0.4 ? 1 : 0;
        next.Left = way < 0; next.Right = way > 0;
        // How fast it gets in the air by its own keys counts as much as on the ground.
        if (way != backs) { backs = way; backAt = now; } else if (way != 0 && now - backAt > 300 && me.VX * way > pace && me.VX * way > wentBack) pace += 0.2 * (me.VX * way - pace);
        wentBack = me.VX * way;
        // While it goes up a jump would waste what is left of the last one. One that did nothing is tried again soon: after a hit many games take no
        // keys for a moment.
        if (me.VY <= 0 || leapAt >= 0 || now - jumpAt < 200) return false;
        return !sure || Arrives(me, goal, counted, 90, false) < 0 && Arrives(me, goal, counted, 90, true) < 0;
    }

    // Each time it comes to rest: what that says about a pull down
    private void Judge(Func<int, int, int> at, int wide, int high, Pilot.Course me, double unit, double now)
    {
        if (standing && !settled)
        {
            double begin, end, line;
            bool left, right;
            settled = true;
            onEdge = Follow(at, wide, high, me.X, me.Y + me.H / 2, Math.Max(4, unit * 0.16), me.W, out begin, out end, out line, out left, out right);
            // It can also be pushed down where there is nothing to land on.
            if (fell) { if (onEdge) pull = Math.Min(4, pull + 1); }
            else if (!rose && !given && !onEdge && Math.Abs(me.Y - restY) > unit * 0.5) pull = Math.Max(-4, pull - 0.5);
            fell = false; restY = me.Y;
        }
        if (rose && standing && now - restedAt > 500) { rose = false; pull = Math.Max(-4, pull - (onEdge ? 0.5 : 1)); }
        // To change it takes more than to find it out.
        if (Side == null && pull >= 2 || Side == false && pull >= 4) { Side = true; pull = 0; }
        else if (Side == true && pull <= -3) { Side = false; pull = 0; }
    }

    // Whether the nearest goal stands on other ground. One that is in the air shows no ground that could be trusted.
    private void Seek(Func<int, int, int> at, int wide, int high, Pilot.Course me, List<Pilot.Course> goals, double now)
    {
        int best = -1;
        double least = 1e18;
        for (int i = 0; i < goals.Count; i++) { double far = Math.Abs(goals[i].X - me.X) + Math.Abs(goals[i].Y - me.Y); if (far < least) { least = far; best = i; } }
        if (best < 0) return;
        Pilot.Course one = goals[best];
        // Measured from the ground, so that the view may move
        if (goalAt < 0 || one.Id != goalId || Math.Abs(one.Y - top - goalY) > one.H * 0.1) { goalAt = now; goalId = one.Id; goalY = one.Y - top; return; }
        if (now - goalAt < 350) return;
        double begin, end, line;
        bool left, right;
        if (!Follow(at, wide, high, one.X, one.Y + one.H / 2, Math.Max(4, one.H * 0.16), one.W, out begin, out end, out line, out left, out right)) return;
        if (Math.Abs(line - top) < me.H * 0.3 && begin < to && end > from) { otherAt = -1e9; return; }
        // Too far for one jump: first to what lies between, when there is something.
        int side = begin > to ? 1 : end < from ? -1 : 0;
        if (side != 0 && !(crossing != 0 && !standing) && (side > 0 ? begin - to : from - end) > Reaches(me))
            foreach (Surface next in all)
            {
                double gap = side > 0 ? next.From - to : from - next.To, left1 = side > 0 ? begin - next.To : next.From - end;
                if (gap > -me.W && gap <= Reaches(me) && left1 < (side > 0 ? begin - to : from - end) && (side > 0 ? next.To > to + me.W : next.From < from - me.W)) { begin = next.From; end = next.To; line = next.Top; break; }
            }
        otherFrom = begin; otherTo = end; otherTop = line; otherAt = now;
    }

    // How far it gets with one jump from the ground
    private double Reaches(Pilot.Course me) { return air > 0 && pace > 0 ? Math.Max(me.W, pace * air * 0.8) : me.W * 4; }

    // Which way it leaves its ground now to get to other ground: -1 left, 1 right, 0 not at all
    private int Crosses(Pilot.Course me, double now)
    {
        if (crossing != 0)
        {
            if (standing && now - jumpAt > 250 && me.X > otherFrom - me.W / 2 && me.X < otherTo + me.W / 2 && Math.Abs(me.Y + me.H / 2 - otherTop) < me.H * 0.4) { Cross += 0.3 * (1 - Cross); crossing = 0; otherAt = -1e9; left = false; }
            else if (now - crossAt > 5000 || standing && now - otherAt > 800) crossing = 0;
            return crossing;
        }
        // It had to turn back on the way.
        if (left && standing) { left = false; Cross *= 0.9; }
        if (!standing || now - otherAt > 300 || Cross < 0.3) return 0;
        int side = otherTo > to + me.W ? 1 : otherFrom < from - me.W ? -1 : 0;
        if (side == 0 || (side > 0 ? openRight : openLeft)) return 0;
        // Further than it jumps is no way, and neither is much higher.
        double gap = side > 0 ? otherFrom - to : from - otherTo, reach = Reaches(me);
        if (gap > reach || otherTop < top - me.H * 2) return 0;
        crossAt = now; left = true;
        return crossing = side;
    }

    private void Take(double begin, double end, double line, bool left, bool right, double now)
    {
        // What moved is the view, so the rest went the same way.
        double low = begin - from, far = end - to, down = line - top;
        if (known && now - foundAt < 400 && Math.Abs(down) < unitNow * 0.6 && Math.Abs(low) < lastW * 2 && Math.Abs(far) < lastW * 2)
        {
            double by = low * far <= 0 ? 0 : Math.Abs(low) < Math.Abs(far) ? low : far;
            foreach (Surface one in all) { one.From += by; one.To += by; one.Top += down; }
        }
        Meet(begin, end, line, left, right, now);
        from = begin; to = end; top = line; openLeft = left; openRight = right; known = true; foundAt = now;
    }

    // How different two places are, by the color that differs the most
    private static int Apart(int a, int b) { return Math.Max(Math.Abs((a >> 16 & 255) - (b >> 16 & 255)), Math.Max(Math.Abs((a >> 8 & 255) - (b >> 8 & 255)), Math.Abs((a & 255) - (b & 255)))); }

    // The longest upper edge near a height that goes through a place. open: it goes on beyond the picture, so nobody knows where it ends.
    private static bool Follow(Func<int, int, int> at, int wide, int high, double x, double y, double reach, double body, out double begin, out double end, out double line, out bool left, out bool right)
    {
        begin = end = line = 0; left = right = false;
        const int step = 4;
        int middle = (int)Math.Max(0, Math.Min(wide - 1, x));
        double longest = 0, near = 1e9;
        for (int row = (int)(y - reach); row <= y + reach; row++)
        {
            if (row < 6 || row > high - 4) continue;
            double low = middle, top = middle;
            int found = 0;
            for (int side = -1; side <= 1; side += 2)
                for (int column = middle, missed = 0; column >= 0 && column < wide; column += side * step)
                {
                    int here = at(column, row - 2);
                    // An edge, and not only something that gets darker slowly: above it, it stays the same.
                    bool edge = Apart(at(column, row + 2), here) > 9 + Apart(here, at(column, row - 5)) / 2;
                    if (edge) { found++; missed = 0; if (side < 0) low = column; else top = column; }
                    // Figures, weapons, and effects can hide a part of it.
                    else if ((missed += step) > Math.Max(24, body * 1.1)) break;
                }
            double length = top - low, off = Math.Abs(row - y);
            if (found * step < length * 0.5 || length < body * 1.2) continue;
            if (length > longest * 1.1 || length > longest * 0.9 && off < near) { longest = length; near = off; begin = low; end = top; line = row; }
        }
        left = begin <= step * 2; right = end >= wide - 1 - step * 2;
        return longest > 0;
    }

    // The figure is not to be seen now. Under the ground and beside it, that means that it fell.
    public void Missing(double now)
    {
        if (gone || now - metAt < 450 || Side == false) return;
        gone = true;
        // It went out below, and no key took it there. That also shows that a figure can fall here.
        bool below = sinks > 1.5 && lastY + lastH > tall * 0.85;
        if (!below && !(Side == true && (isOut || known && Beside(0) != 0) && lastY > top - lastH * 2)) return;
        Side = true;
        Falls++;
        // Who jumped over on purpose learns about that, and not that the edge needs more room.
        if (crossing != 0 || left) { Cross *= 0.6; crossing = 0; left = false; otherAt = -1e9; }
        // Nor who was thrown out by others.
        else if (!knocked) Care = Math.Min(3, Care * 1.35);
        isOut = false; Landed();
    }

    // -1: left of it, 1: right of it, 0: over it. spare: how much earlier it counts.
    private int Beside(double spare) { return !openLeft && lastX < from + spare ? -1 : !openRight && lastX > to - spare ? 1 : 0; }

    // Takes out the ways that lead over an edge, while nobody sees where the figure is now
    public Walker.Keys Guard(Walker.Keys next)
    {
        if (Side != true || !known) return next;
        if (!openLeft && lastX < from + lastW * 2 && !Lands(-1)) next.Left = false;
        if (!openRight && lastX > to - lastW * 2 && !Lands(1)) next.Right = false;
        return next;
    }

    // Changes the keys so that the figure stays. goals: where it wants to go. steers: an ability or a learned action holds the directions now, and
    // it may aim with them, so only the end of the ground counts.
    public Walker.Keys Keep(Walker.Keys next, Pilot.Course me, List<Pilot.Course> goals, bool steers, double now)
    {
        if (stay != null) next = Inside(next, me);
        if (Side != true) return next;
        lastX = me.X; lastY = me.Y;
        bool over = true, jump = false;
        Surface under = standing ? null : Below(me.X, me.Y + me.H / 2, me.W * 0.15);
        bool wasOut = isOut;
        isOut = !standing && under == null && all.Count > 0;
        // Faster than it walks: that was not its own doing.
        if (isOut && !wasOut) { knocked = pace > 0 && Math.Abs(me.VX) > pace * 1.25; if (knocked) { crossing = 0; left = false; } }
        int side = known && across && !steers && stay == null ? Crosses(me, now) : 0;
        if (side != 0)
        {
            over = false;
            next.Left = side < 0; next.Right = side > 0; next.Up = next.Down = false;
            double lip = side > 0 ? to - me.X - me.VX * 60 : me.X + me.VX * 60 - from;
            bool there = me.X > otherFrom && me.X < otherTo;
            // Onto something below it only has to walk over the edge. In the air it jumps again when it begins to fall too early.
            if (standing) jump = lip < me.W * 0.4 && now - jumpAt > 400 && !(otherTop > top + me.H * 0.5 && otherFrom < to + me.W * 0.3 && otherTo > from - me.W * 0.3);
            else jump = !there && me.VY > 0 && me.Y + me.H / 2 > Math.Min(top, otherTop) - me.H * 0.5 && now - jumpAt > (tries < 3 ? 380 : 900);
            if (jump) tries++;
            // Nothing is below it, so any ground that it still reaches will do.
            if (isOut) jump = Return(ref next, me, now);
        }
        else if (isOut && across)
        {
            over = false;
            // Down would only make it fall faster.
            next.Down = false; if (!steers) next.Up = false;
            jump = Return(ref next, me, now);
        }
        else if (known && across)
        {
            // In the air what counts is the ground that it comes down on.
            double from = this.from, to = this.to, top = this.top;
            bool openLeft = this.openLeft, openRight = this.openRight;
            if (under != null) { from = under.From; to = under.To; top = under.Top; openLeft = under.Left; openRight = under.Right; }
            // What it needs to stop
            double spare = Math.Min((to - from) * 0.3, me.W * 0.7 * Care), slide = me.VX * 170 * Care;
            int out1 = under != null ? 0 : Beside(me.W * 0.15);
            over = out1 == 0;
            if (!over)
            {
                // Back at once. In the air it jumps again when it begins to fall, but not all at once, because most games allow only a few.
                next.Left = out1 > 0; next.Right = out1 < 0;
                // A key that is down already would make no new jump.
                if (!steers) next.Up = next.Down = false;
                jump = me.VY > 0 && me.Y + me.H / 2 > top - me.H && now - jumpAt > (tries < 3 ? 380 : 900);
                if (jump) tries++;
            }
            else
            {
                if (!openRight && me.X + Math.Max(0, slide) > to - spare && !(under == null && Lands(1))) { next.Right = false; if (me.X + Math.Max(0, slide) > to - spare * 0.5) next.Left = true; }
                if (!openLeft && me.X + Math.Min(0, slide) < from + spare && !(under == null && Lands(-1))) { next.Left = false; if (me.X + Math.Min(0, slide) < from + spare * 0.5) next.Right = true; }
            }
        }
        if (!steers && over)
        {
            // Up is a jump here. It only helps to get to something higher that is near, or over something that is in the way.
            bool higher = false, lower = false;
            foreach (Pilot.Course one in goals)
            {
                double x = Math.Abs(one.X - me.X);
                if (me.Y - one.Y > me.H * 1.3 && x < me.W * 5) higher = true;
                if (one.Y - me.Y > me.H * 1.3 && x < me.W * 4) lower = true;
            }
            // Who only hops comes down again by itself.
            if (!higher) higherAt = now;
            higher = now - higherAt > 1100;
            int goes = next.Left ? -1 : next.Right ? 1 : 0;
            if (goes == 0 || goes != way || Math.Abs(me.VX) > me.W * 0.0006) { way = goes; heldAt = now; }
            bool stuck = goes != 0 && standing && now - heldAt > 450;
            jump = standing && now - jumpAt > 900 && (next.Up && higher || stuck);
            if (jump) tries = 1;
            if (stuck && jump) heldAt = now;
            next.Up = false;
            if (!lower) next.Down = false;
        }
        if (jump) { jumpAt = leapAt = now; jumpUntil = now + 130; withAct = act && (!up || ByAct > ByUp != (!standing && failed % 2 == 1)); fromGround = standing; leapFrom = me.Y + me.H / 2; }
        // The key of its own is pressed for its time by who presses it, so it is only said once.
        if (jump && withAct) next.Act = true; else if (now < jumpUntil && !withAct && up) next.Up = true;
        return next;
    }

    // As long as only a place was named and nobody found the figure, it is followed in thought from there, so that it does not leave what it must
    // not leave. wide: how wide the picture is.
    public Walker.Keys Blind(Walker.Keys next, Pilot.Course named, int wide, double now)
    {
        if (stay == null) return next;
        double passed = blindAt < 0 ? 0 : Math.Max(0, Math.Min(100, now - blindAt));
        blindAt = now;
        // The last place where it was really seen is better than the named one.
        if (metAt > guessAt) { guessX = lastX; guessY = lastY; guessAt = metAt; } else if (guessAt < 0) { guessX = named.X; guessY = named.Y; guessAt = 0; }
        guessX += ((went.Right ? 1 : 0) - (went.Left ? 1 : 0)) * passed * wide * 0.0004; guessY += ((went.Down ? 1 : 0) - (went.Up ? 1 : 0)) * passed * wide * 0.0004;
        named.X = guessX; named.Y = guessY; named.VX = named.VY = 0;
        return went = Inside(next, named);
    }
    private double blindAt = -1, guessX, guessY, guessAt = -1;
    private Walker.Keys went;

    private Walker.Keys Inside(Walker.Keys next, Pilot.Course me)
    {
        double x = me.X + me.VX * 170, y = me.Y + me.VY * 170, spareX = Math.Min((stay[2] - stay[0]) * 0.2, me.W * 0.5), spareY = Math.Min((stay[3] - stay[1]) * 0.2, me.H * 0.5);
        if (x < stay[0] + spareX) { next.Left = false; if (me.X < stay[0] + spareX) next.Right = true; }
        if (x > stay[2] - spareX) { next.Right = false; if (me.X > stay[2] - spareX) next.Left = true; }
        // A figure that falls comes back down by itself.
        if (Side == true) return next;
        if (y < stay[1] + spareY) { next.Up = false; if (me.Y < stay[1] + spareY) next.Down = true; }
        if (y > stay[3] - spareY) { next.Down = false; if (me.Y > stay[3] - spareY) next.Up = true; }
        return next;
    }
}

// What a play finds out and the next one begins with. Learned gives it under the same names under which Recall reads it, because
// src/play-learning.cjs keeps each name as it is and puts it into the request of the next play. Each name must be free in that request.
internal static class Findings
{
    private static double Number(Dictionary<string, object> source, string name, double other) { return Recalled.Number(source, name, other); }
    private static Dictionary<string, object> Part(Dictionary<string, object> source, string name) { return source.ContainsKey(name) ? source[name] as Dictionary<string, object> : null; }
    // A part of the way back to what it begins with, so that an old mistake does not stay for ever
    private static double Again(Dictionary<string, object> source, string name, double first) { return first + 0.9 * (Math.Max(0, Math.Min(1, Number(source, name, first))) - first); }

    // Whether the game is seen from the side, as it was said or kept
    public static bool? SideOf(Dictionary<string, object> request) { return request.ContainsKey("side") && request["side"] is bool ? (bool?)request["side"] : null; }

    public static Jumper JumpOf(Dictionary<string, object> request)
    {
        Dictionary<string, object> known = Part(request, "jump");
        return known == null ? new Jumper() : new Jumper(Number(known, "air", 0), Number(known, "delay", 0), Number(known, "shift", 0));
    }

    // Any of them can be null. kit: after its abilities are there.
    public static void Recall(Dictionary<string, object> request, Kit kit, Ground ground, Movers movers, Actor actor)
    {
        if (kit != null) { kit.Recall(Part(request, "kit"), Part(request, "fight")); kit.RecallMoments(Part(request, "moments")); }
        if (ground != null)
        {
            ground.Care = Math.Max(1, Math.Min(3, Number(request, "care", 1)));
            Dictionary<string, object> leap = Part(request, "leap");
            if (leap != null) { ground.ByUp = Again(leap, "up", ground.ByUp); ground.ByAct = Again(leap, "act", ground.ByAct); ground.Cross = Again(leap, "cross", ground.Cross); ground.Lifts = Math.Max(1, Math.Min(9, Number(leap, "lifts", 1))); ground.Rise = Math.Max(0, Math.Min(20, Number(leap, "rise", 0))); ground.Weight = Math.Max(0, Math.Min(0.001, Number(leap, "weight", 0))); }
        }
        string figure = request.ContainsKey("figure") ? request["figure"] as string : null;
        if (figure != null) { if (movers != null) movers.Figure = figure; if (actor != null) actor.Figure = figure; }
    }

    // What is null stays as it was.
    public static void Learned(Dictionary<string, object> into, Kit kit, Ground ground, Movers movers, Actor actor, Jumper jump)
    {
        if (kit != null) { into["kit"] = kit.Learned(); into["fight"] = kit.Hurting(); into["moments"] = kit.Moments(); }
        if (ground != null && ground.Side != null) into["side"] = ground.Side;
        if (ground != null && ground.Side == true)
        {
            into["care"] = Math.Round(ground.Care, 3);
            into["leap"] = new Dictionary<string, object> { { "up", Math.Round(ground.ByUp, 2) }, { "act", Math.Round(ground.ByAct, 2) }, { "cross", Math.Round(ground.Cross, 2) }, { "lifts", Math.Round(ground.Lifts, 2) }, { "rise", Math.Round(ground.Rise, 2) }, { "weight", Math.Round(ground.Weight, 7) } };
        }
        into["figure"] = movers != null && movers.Figure != null ? movers.Figure : actor != null ? actor.Figure : null;
        if (jump != null && (jump.Air > 0 || jump.Shift != 0)) into["jump"] = new Dictionary<string, object> { { "air", jump.Air }, { "delay", jump.Delay }, { "shift", jump.Shift } };
    }
}
