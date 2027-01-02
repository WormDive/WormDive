using System;
using System.Collections.Generic;

// Thinks for the hands between two looks of the AI. It follows everything it is told to look for, works out where each thing will
// be when an input arrives, and decides on the input. Only numbers go in and out, so test/pilot.test.cjs can try it on made-up games.
// Times are in milliseconds. Places are in points of the screen, with a camera counted from the middle of the view.
internal sealed class Pilot
{
    public enum Way { Camera, Cursor, Keys }
    public enum Fire { None, Tap, Hold }

    // Look: what it looks like, or null where only its place is known.
    // Guessed: not seen itself, only its bar.
    public struct Seen { public double X, Y, W, H; public int Kind; public Look Look; public bool Guessed, Fixed; public double BarW; }

    // Dx and Dy: how far the mouse turns the view. X and Y: where the cursor goes. Down: whether the button of the weapon is down.
    public struct Act { public int Dx, Dy; public double X, Y; public bool Move, Shoot, Down; }

    private sealed class Track
    {
        public int Id, Kind, Seen, Shots;
        // Position and speed where it does not matter how the view is turned. With a camera that is in steps of the mouse.
        public double X, Y, VX, VY, W, H, At, Born, First, RawX, RawY, Off, ShotAt = -1e9, ShotW, ShotLead, ShotOff, ShotPace;
        // Shots in a row that changed nothing
        public int Wasted;
        // What it looks like, smoothed. Worth: from -1, like what shots never change, to 1, like what they hit. Blamed: how much was held
        // against it. Went: how far it moved over the screen. Usual: how much its look changes from picture to picture. Fired: how long
        // the weapon was held down on it.
        public Look Look;
        public double Worth, Blamed, FirstX, FirstY, Went, Usual = 0.05, Fired;
        public bool Reacted, Guessed;
        // BarW: how wide the bar of a guessed figure is now. Spent: how long it was fired on lately.
        public double BarW, Spent;
        // Where it was lately: when, and how far to the side and down
        public readonly List<double[]> Path = new List<double[]>();
        public int BarSeen;
        // How far beside the expected place it was lately, and how much of that is only trembling
        public double WideX, WideY, Trembles = 1;
        // Owner: the figure that this small patch belongs to, such as its bar, and where it is from there. FreeOf: it only came near that one.
        public int Owner, FreeOf, Strayed;
        public double OwnX, OwnY;
        // How far it went by itself, and from where
        public double Roams, FromX, FromY;
        // What its bar tells. BarOver: how far the bar reaches above it. BarAt: when the bar was seen. BarFull: as full as it ever was. BarNow:
        // now. BarMark: when it last counted as a hit. All of them for the height of the figure. HurtAt: when it last got shorter under fire.
        public double BarOver, BarAt = -1e9, BarFull, BarNow, BarMark, HurtAt = -1e9, FiredAt = -1e9, SeenItself;
    }

    private struct Turned { public double At, X, Y; }

    private readonly Way way;
    private readonly Fire fire;
    private readonly double cooldown, middle;
    private double focal;
    private readonly List<Track> tracks = new List<Track>();
    private readonly List<Turned> turns = new List<Turned>();
    private double sentX, sentY, gainX, gainY, lag = 45, lastShown = -1e9, every = 16;
    private int next = 1, current, astray;
    private bool proved, deaf;
    private double forgotAt;
    private bool down;
    private double trust;

    // How far the view turns for one step of the mouse, in points at the middle of the screen. 0 until it is known.
    public double GainX { get { return gainX; } }
    public double GainY { get { return gainY; } }
    public double Lag { get { return lag; } }
    // Half of the width of the picture to the distance at which it is seen, as the same number in every size of the window. 1 is 90 degrees.
    public double Wide { get { return focal / middle; } }
    // Known from before, but not seen to be right yet
    public bool Unchecked { get { return checkX || checkY; } }
    public int Shots, Hits, Misses, Frames, Tries;
    public double OnTarget, Aiming, SeenLast = -1e9, Error;
    public bool Stuck;

    // How it plays, within what is safe. The app tries small changes while it plays and keeps those that do better.
    public PlayStyle Style = new PlayStyle();

    // Each shot with what it was like, so that the best way to aim shows after many of them. Lead: how much further ahead it aimed, in
    // milliseconds. Off: how far beside the middle, in halves of the target. Pace: how many halves of itself the target goes in 100 milliseconds.
    public struct Shot { public double Lead, Off, Pace; public bool Hit; }
    public readonly List<Shot> Log = new List<Shot>();
    // How much further ahead the middle of a moving target would have been, by what the screen showed afterwards
    public readonly List<double> Leads = new List<double>();
    // How everything moved, to try other ways on it later
    public readonly List<Rehearsal.Step> Film = new List<Rehearsal.Step>();
    private double varied, usedLead;
    private int turnOf;
    private static readonly double[] Varies = { 0, 1, -1, 0, -1, 1 };

    // Which target it goes for, and one that should come before all others because it is close to the own figure. 0: none.
    public int Current { get { return current; } }
    public int Prefer;

    // What it goes for right now
    public bool Aim(double now, out double x, out double y, out double w, out double h)
    {
        x = y = w = h = 0;
        foreach (Track track in tracks) if (track.Id == current && now - track.At < 160) { x = track.RawX; y = track.RawY; w = track.W; h = track.H; return true; }
        return false;
    }

    private static void Keep<T>(List<T> list, T one, int most) { if (list.Count >= most) list.RemoveRange(0, most / 4); list.Add(one); }

    public Pilot(Way way, Fire fire, double width, double cooldown, double gainX = 0, double gainY = 0, double lag = 0, double wide = 0)
    {
        this.way = way; this.fire = fire; this.cooldown = cooldown;
        // Most games show about 90 degrees from side to side. Learn() finds out how it really is.
        focal = middle = Math.Max(1, width / 2);
        if (way == Way.Camera && wide > 0) focal = middle * Math.Max(0.5, Math.Min(4, wide));
        if (way == Way.Camera) { this.gainX = gainX; this.gainY = gainY; }
        else { this.gainX = this.gainY = 1; trust = 1; }
        if (lag > 0) this.lag = lag;
        lagFirst = this.lag;
        if (way == Way.Camera) { knownX = this.gainX; knownY = this.gainY; checkX = checkY = knownX != 0; }
        turns.Add(new Turned { At = -1e9 });
    }

    private double AngleX(double x) { return way == Way.Camera ? focal * Math.Atan(x / focal) : x; }
    private double AngleY(double x, double y) { return way == Way.Camera ? focal * Math.Atan(y / Math.Sqrt(focal * focal + x * x)) : y; }

    private Turned TurnedAt(double time)
    {
        for (int i = turns.Count - 1; i > 0; i--) if (turns[i].At <= time) return turns[i];
        return turns[0];
    }

    // Which turns a new picture shows. A picture takes in the turns at its own moment and not always after the same time, so near that
    // time it is the one with which the things that are known already are where they should be.
    private Turned taken;
    private double lagFirst;
    private Turned Taken(List<Seen> things, double shown)
    {
        double usual = shown - lag, room = Math.Max(20, Math.Min(60, every * 1.2)), least = 1e18, plain = 1e18, when = usual;
        Turned nominal = TurnedAt(usual), best = nominal;
        if (way != Way.Camera || things.Count == 0) return nominal;
        // Only a turn made at once shows when it came. In an even one, a target that goes another way looks the same as a late picture.
        double whole = 0, single = 0;
        for (int i = turns.Count - 1; i > 0 && turns[i].At >= usual - room; i--)
        {
            if (turns[i].At > usual + room) continue;
            double step = Math.Abs((turns[i].X - turns[i - 1].X) * gainX) + Math.Abs((turns[i].Y - turns[i - 1].Y) * gainY);
            whole += step; single = Math.Max(single, step);
        }
        // In small ones, what trembles in the outline of a target would count for more than the turn.
        if (single < 0.5 * whole || single < 12) return nominal;
        for (int i = turns.Count - 1; i >= 0; i--)
        {
            double from = turns[i].At, to = i + 1 < turns.Count ? turns[i + 1].At : 1e18;
            if (from > usual + room) continue;
            if (to < usual - room || turns[i].At < taken.At) break;
            double at = Math.Max(from, Math.Min(to, usual)), sum = 0;
            int count = 0;
            foreach (Track track in tracks)
            {
                if (track.Seen < 3) continue;
                double passed = shown - track.At, x = (track.X + track.VX * passed - turns[i].X) * gainX, y = (track.Y + track.VY * passed - turns[i].Y) * gainY, near = 2 * Math.Max(24, Math.Max(track.W, track.H));
                foreach (Seen thing in things) if (thing.Kind == track.Kind) near = Math.Min(near, Math.Abs(AngleX(thing.X) - x) + Math.Abs(AngleY(thing.X, thing.Y) - y));
                sum += near; count++;
            }
            if (count == 0) return nominal;
            sum = sum / count + Math.Abs(at - usual) * 0.15;
            if (at == usual) plain = sum;
            if (sum < least) { least = sum; best = turns[i]; when = at; }
        }
        // It is clear only after a turn that can be seen. With a mouse that speeds up by itself the best is still wrong, so it stays near the measure.
        if (least < plain - 8) lag = Math.Max(8, Math.Min(Math.Min(200, lagFirst + 70), lag + 0.15 * (usual - when)));
        return best;
    }

    private void Turn(int x, int y, double now)
    {
        if (x == 0 && y == 0) return;
        sentX += x; sentY += y;
        turns.Add(new Turned { At = now, X = sentX, Y = sentY });
        if (turns.Count > 400) turns.RemoveRange(1, 200);
    }

    // The first turns only measure: how far the view goes, and how long it takes until the screen shows it.
    private sealed class Spot { public Seen At; public double VX, VY; }
    private List<Seen> early;
    private List<Spot> before = new List<Spot>();
    private double earlyAt = -1e9, beforeAt, probeAt, half, foundX, foundY, foundLag, waitUntil = -1e9, sameX, sameY;
    private int mirrored, probe = 30, stage, aside = 1, upward = 1;

    private static bool Alike(Seen one, Seen other)
    {
        return one.Kind == other.Kind && Math.Abs(one.W - other.W) <= 4 + 0.4 * Math.Max(one.W, other.W) && Math.Abs(one.H - other.H) <= 4 + 0.4 * Math.Max(one.H, other.H);
    }

    // What there is and how it moves by itself while the view stands still.
    private bool Ready(List<Seen> things, double shown)
    {
        if (things.Count == 0) { early = null; return false; }
        if (early == null || shown - earlyAt > 160) { early = things; earlyAt = shown; return false; }
        double passed = shown - earlyAt;
        if (passed < 45) return false;
        before.Clear();
        beforeAt = shown;
        foreach (Seen thing in things)
        {
            var spot = new Spot { At = thing };
            double least = 4 + passed * 0.8;
            foreach (Seen was in early)
            {
                double far = Math.Abs(thing.X - was.X) + Math.Abs(thing.Y - was.Y);
                if (!Alike(was, thing) || far >= least) continue;
                least = far; spot.VX = (thing.X - was.X) / passed; spot.VY = (thing.Y - was.Y) / passed;
            }
            before.Add(spot);
        }
        early = null;
        return true;
    }

    // By how much everything moved since the turn, apart from its own movement: the shift that brings most things onto each other.
    // 0: the picture is as before. -1: nothing fits, as when the targets went away.
    private double rough;
    // How far one thing went to become the other, as a turn: at the side of the picture the same turn moves things further.
    private double AcrossX(Spot from, Seen to, double passed) { return AngleX(to.X) - AngleX(from.At.X + from.VX * passed); }
    private double AcrossY(Spot from, Seen to, double passed) { return AngleY(to.X, to.Y) - AngleY(from.At.X + from.VX * passed, from.At.Y + from.VY * passed); }
    private int Shift(List<Seen> to, double shown, out double x, out double y)
    {
        x = y = 0;
        // The outline of a figure changes by itself, and more the larger it is.
        double large = 0;
        foreach (Spot a in before) large = Math.Max(large, Math.Min(a.At.W, a.At.H));
        rough = Math.Max(7, 0.25 * large);
        double best = 0, passed = shown - beforeAt;
        int stayed = 0;
        var all = new List<double[]>();
        foreach (Spot a in before)
        {
            double stay = 1e9;
            foreach (Seen d in to) if (Alike(a.At, d)) stay = Math.Min(stay, Math.Abs(AcrossX(a, d, passed)) + Math.Abs(AcrossY(a, d, passed)));
            if (stay < rough) stayed++;
        }
        foreach (Spot a in before) foreach (Seen b in to)
        {
            if (!Alike(a.At, b)) continue;
            double dx = AcrossX(a, b, passed), dy = AcrossY(a, b, passed), votes = 0;
            if (Math.Abs(dx) + Math.Abs(dy) < rough) continue;
            foreach (Spot c in before)
            {
                double least = 1e9;
                foreach (Seen d in to) if (Alike(c.At, d)) least = Math.Min(least, Math.Abs(AcrossX(c, d, passed) - dx) + Math.Abs(AcrossY(c, d, passed) - dy));
                if (least < rough + 0.1 * (Math.Abs(dx) + Math.Abs(dy))) votes++;
            }
            votes -= (Math.Abs(dx) + Math.Abs(dy)) * 1e-4;
            all.Add(new[] { votes, dx, dy });
            if (votes > best) { best = votes; x = dx; y = dy; }
        }
        // Things that look the same can be taken for each other. When two ways fit equally well, a smaller turn tells them apart.
        if (Tries < 6) foreach (double[] one in all) if (one[0] > best - 0.5 && Math.Abs(one[1] - x) + Math.Abs(one[2] - y) > 2 * rough + 0.2 * (Math.Abs(x) + Math.Abs(y))) return -1;
        // A sight stays where it is while one target moves.
        return best > 0 && best + 0.5 >= stayed ? 1 : stayed > 0 ? 0 : -1;
    }

    // What the last tries said that did not fit together there and back
    private readonly List<double[]> unsure = new List<double[]>();

    private Act Push(int side, double now)
    {
        var act = new Act { Dx = side * aside * probe, Dy = -side * upward * probe / 2, Move = true };
        probeAt = now; half = -1; sameX = sameY = 1e9;
        Turn(act.Dx, act.Dy, now);
        return act;
    }

    // An arm or a shadow can cut a figure in two for a moment. Two parts right above each other are measured as one.
    private static List<Seen> Joined(List<Seen> things)
    {
        var all = new List<Seen>(things);
        for (int i = all.Count - 1; i > 0; i--) for (int k = 0; k < i; k++)
        {
            Seen a = all[i], b = all[k];
            double left = Math.Min(a.X - a.W / 2, b.X - b.W / 2), right = Math.Max(a.X + a.W / 2, b.X + b.W / 2), top = Math.Min(a.Y - a.H / 2, b.Y - b.H / 2), bottom = Math.Max(a.Y + a.H / 2, b.Y + b.H / 2);
            if (a.Kind != b.Kind || a.W + b.W - (right - left) < 0.6 * Math.Max(a.W, b.W) || bottom - top - a.H - b.H > Math.Max(8, 0.1 * (a.H + b.H))) continue;
            b.X = (left + right) / 2; b.Y = (top + bottom) / 2; b.W = right - left; b.H = bottom - top;
            all[k] = b; all.RemoveAt(i); break;
        }
        return all;
    }

    private Act Measure(List<Seen> things, double shown, double now)
    {
        var act = new Act();
        if (now < waitUntil) return act;
        // A bar goes where its figure goes, so it only adds more that can be taken for each other.
        things = Joined(things);
        WithoutBars(things, 0, High);
        if (stage == 0)
        {
            if (!Ready(things, shown)) return act;
            stage = 1;
            // Toward the side where they are, or they would leave the picture
            double middleX = 0, middleY = 0;
            foreach (Seen thing in things) if (thing.Kind == 0) { middleX += thing.X; middleY += thing.Y; }
            aside = middleX < 0 ? -1 : 1; upward = middleY > 0 ? -1 : 1;
            return Push(1, now);
        }
        if (stage == 2)
        {
            // Back again, so that the own movement of the target cancels out.
            if (!Ready(things, shown))
            {
                // The turn went so far that they left the picture. Without turning back it would stand there and wait for them.
                if (now - probeAt > 400) { act = Push(-1, now); stage = 0; early = null; waitUntil = now + 90; probe = Math.Max(20, probe / 3); }
                return act;
            }
            stage = 3;
            return Push(-1, now);
        }
        if (shown <= probeAt) return act;
        int side = stage == 1 ? 1 : -1;
        double x, y;
        int moved = Shift(things, shown, out x, out y);
        if (moved > 0)
        {
            if (half < 0) half = shown;
            // A turn can be spread over two pictures. It is over when the next one shows the same.
            bool still = Math.Abs(x - sameX) + Math.Abs(y - sameY) < rough * 0.6 + 0.05 * (Math.Abs(x) + Math.Abs(y));
            sameX = x; sameY = y;
            if (!still) return act;
            double gx = -side * aside * x / probe, gy = side * upward * y / (probe / 2);
            if (stage == 1) { foundX = gx; foundY = gy; foundLag = half - probeAt; Judge(things); stage = 2; early = null; return act; }
            stage = 0;
            double wide = (foundX + gx) / 2, high = (foundY + gy) / 2, ratio = gx / foundX;
            // Too short a way to measure well
            double enough = Math.Max(60, 4 * rough);
            if (Math.Abs(wide) * probe < enough && probe < 700) { probe = (int)Math.Min(900, Math.Max(probe * 1.6, Math.Min(probe * 9, 1.6 * enough / Math.Max(0.05, Math.Abs(wide))))); return act; }
            if (!(ratio > 0.6 && ratio < 1.7))
            {
                Tries++;
                // It can be that each picture shows the turn before the last one, and that only ends with a rest.
                waitUntil = now + 200;
                // A fast target moves as much by itself as a turn does. But there and back together it counts for little, so when several tries
                // say about the same, that is the measure.
                unsure.Add(new[] { wide, high });
                if (unsure.Count > 5) unsure.RemoveAt(0);
                double[] usual = null;
                foreach (double[] one in unsure) if (one[0] > 0 && unsure.FindAll(delegate(double[] other) { return Math.Abs(other[0] - one[0]) < 0.2 * one[0]; }).Count > 2) usual = one;
                if (usual == null) return act;
                wide = usual[0]; high = usual[1]; foundY = gy = high;
            }
            // The other way around is so rare that it was most likely the target that moved. Only when it comes out like that again, it is so.
            if (wide < 0 && ++mirrored < 6) { Tries++; probe = Math.Min(900, probe * 3 / 2); waitUntil = now + 200; return act; }
            unsure.Clear();
            mirrored = 0;
            gainX = wide; measured = true;
            // Up and down can be turned around in the settings of a game, and a thing that moves can blur it. Then it is taken as wide as sideways.
            gainY = Math.Sign(foundY) == Math.Sign(gy) && Math.Abs(high / wide) > 0.3 && Math.Abs(high / wide) < 3 ? high : Math.Abs(wide);
            lag = lagFirst = Math.Max(8, Math.Min(200, Math.Min(foundLag, half - probeAt)));
            Stuck = checkX = checkY = false;
            tracks.Clear(); swings.Clear();
            taken = TurnedAt(shown - lag);
            return act;
        }
        if (now - probeAt <= 260) return act;
        // Nothing moved. A small turn may be too small to see, and in a menu or before the start no turn counts.
        Tries++;
        int back = stage == 1 ? -1 : 1, was = probe;
        stage = 0; early = null;
        act = Push(back, now);
        waitUntil = now + 90;
        // How far the view turns was known, and this turn would have shown. So what is in view belongs to the screen, such as the own health,
        // and the targets are somewhere else.
        if (moved == 0 && knownX != 0 && was * Math.Abs(knownX) > Math.Max(120, 3 * rough))
        {
            foreach (Seen thing in things) if (before.Exists(delegate(Spot one) { return Same(one.At, thing); })) still.Add(thing);
            gainX = knownX; gainY = knownY; trust = 0; probe = 30;
            return act;
        }
        if (moved == 0) { deaf = true; if (was < 300) probe *= 3; else { probe = 30; Stuck = true; waitUntil = now + 400; } }
        else probe = Math.Max(20, probe * 2 / 3);
        return act;
    }

    // What is known from an earlier round is only believed for the first turn, which goes to a target anyway. If the picture then shows
    // something else, such as after another speed of the mouse, another size, or a zoom, that turn is the new measure.
    private bool checkX, checkY;
    private double checkAt = -1;
    private double metY, wentY, sentUp;
    private int checkDx, checkDy, went, corrected;
    // Whether the view of the earlier round was wrong
    public bool Misled;

    // True when this turn has to wait, because the picture does not stand still yet.
    private bool Check(Track goal, int dx, int dy, double now)
    {
        double large = 0, x = Math.Abs(dx * gainX), y = Math.Abs(dy * gainY);
        foreach (Track track in tracks) if (track.At == lastShown) large = Math.Max(large, Math.Min(track.W, track.H));
        // Too short a way shows nothing, and neither does what the edge cuts.
        double least = Math.Max(40, 2.5 * Math.Max(7, 0.25 * large));
        if (Cut(goal.RawX, goal.RawY, goal.W, goal.H) || !checkX || Math.Max(x, y) < least) return false;
        if (goal.Seen < 3 || goal.At != lastShown || Math.Abs((sentX - taken.X) * gainX) + Math.Abs((sentY - taken.Y) * gainY) > 8) return true;
        before.Clear();
        foreach (Track track in tracks) if (track.At == lastShown && !Cut(track.RawX, track.RawY, track.W, track.H)) before.Add(new Spot { At = new Seen { X = track.RawX, Y = track.RawY, W = track.W, H = track.H, Kind = track.Kind }, VX = track.Seen < 3 ? 0 : track.VX * gainX, VY = track.Seen < 3 ? 0 : track.VY * gainY });
        beforeAt = lastShown; checkAt = now; checkDx = dx; checkDy = dy; went = -1; half = -1; sameX = sameY = 1e9;
        return false;
    }

    // Whether most things are where a turn would have brought them that moves the picture so far
    private bool Went(List<Seen> things, double shown, double x, double y)
    {
        double passed = shown - beforeAt, large = 0;
        int inside = 0, there = 0;
        metY = 0;
        foreach (Spot a in before) large = Math.Max(large, Math.Min(a.At.W, a.At.H));
        double near = Math.Max(7, 0.25 * large) + 0.12 * (Math.Abs(x) + Math.Abs(y)) + 0.08 * passed;
        foreach (Spot a in before)
        {
            double toX = AngleX(a.At.X + a.VX * passed) + x, toY = AngleY(a.At.X + a.VX * passed, a.At.Y + a.VY * passed) + y;
            if (Math.Abs(toX) > AngleX(middle * 0.9) || High > 0 && Math.Abs(toY) > AngleY(0, High * 0.45)) continue;
            inside++;
            int i = things.FindIndex(delegate(Seen b) { return Alike(a.At, b) && Math.Abs(AngleX(b.X) - toX) + Math.Abs(AngleY(b.X, b.Y) - toY) < near; });
            if (i >= 0) { there++; metY += AngleY(things[i].X, things[i].Y) - toY + y; }
        }
        metY /= Math.Max(1, there);
        return there > 0 && there * 2 > inside;
    }

    // What a picture after that turn says. False while it is not clear yet.
    private bool Checked(List<Seen> things, double shown)
    {
        double was = checkAt, wasX = Math.Abs(checkDx * gainX), wasY = Math.Abs(checkDy * gainY), x, y;
        if (Went(things, shown, -checkDx * gainX, -checkDy * gainY))
        {
            checkAt = -1;
            // When it showed is the delay of this round, whatever it was in an earlier one.
            if (Math.Abs(shown - was - lag) > every * 1.5 + 4) { lag = lagFirst = Math.Max(8, Math.Min(200, shown - was - every / 2)); taken = TurnedAt(shown - lag); }
            Stayed(things, shown, -checkDx * gainX, -checkDy * gainY);
            if (wasX >= 30) checkX = false;
            // In a shorter one it is the outline of the target that went up or down.
            double tall = 0;
            foreach (Spot one in before) tall = Math.Max(tall, one.At.H);
            if (wasY < Math.Max(8, 0.2 * tall)) return true;
            checkY = false;
            // Up and down was turned around in the settings of the game. That shows already in a short way.
            if (metY * checkDy * gainY <= 0.3 * wasY * wasY) return true;
            Upside(TurnedAt(shown - lag));
            return true;
        }
        // The screen does not show the turn yet. Things that look the same could be taken for each other here.
        if (Went(things, shown, 0, 0)) { went = 0; return false; }
        went = Shift(things, shown, out x, out y);
        if (went <= 0) return false;
        if (half < 0) half = shown;
        bool still = Math.Abs(x - sameX) + Math.Abs(y - sameY) < rough * 0.6 + 0.05 * (Math.Abs(x) + Math.Abs(y));
        sameX = x; sameY = y;
        if (!still || Math.Abs(x) + Math.Abs(y) < 3 * rough) return false;
        double byX = wasX >= 30 ? -x / (checkDx * gainX) : 0, byY = wasY >= 30 ? -y / (checkDy * gainY) : 0;
        // Only one of them was long enough. The other one most likely changed as much.
        if (byX == 0) byX = Math.Abs(byY);
        // Which way is up shows already in a short one.
        if (byY == 0) byY = Math.Abs(byX) * (wasY >= 10 && Math.Abs(y) >= 10 && y * checkDy * gainY > 0 ? -1 : 1);
        // The other way around or hardly at all: that was the target itself, or a part of it that was taken for the whole.
        if (byX < 0.08 || Math.Abs(byY) < 0.08) return false;
        // The next turn checks the new measure the same way. If that is wrong too, it is measured from the beginning.
        if (++corrected > 2) return false;
        checkAt = -1; Misled = true; trust = 0; proved = false;
        Stayed(things, shown, x, y);
        measured = true;
        gainX *= byX; gainY *= byY; knownX = gainX; knownY = gainY;
        lag = lagFirst = Math.Max(8, Math.Min(200, half - was));
        tracks.Clear(); swings.Clear();
        taken = TurnedAt(shown - lag);
        return true;
    }

    // What is where it was belongs to the screen, as in Judge(). One target can also have come to where another one was.
    private void Stayed(List<Seen> things, double shown, double x, double y)
    {
        double passed = shown - beforeAt;
        foreach (Spot a in before) foreach (Seen b in things)
        {
            if (!Alike(a.At, b) || Math.Abs(a.At.X - b.X) >= 1.5 || Math.Abs(a.At.Y - b.Y) >= 1.5) continue;
            double near = Math.Max(12, 0.5 * Math.Max(b.W, b.H)) + 0.12 * (Math.Abs(x) + Math.Abs(y));
            if (!before.Exists(delegate(Spot c) { return Alike(c.At, b) && Math.Abs(AcrossX(c, b, passed) - x) + Math.Abs(AcrossY(c, b, passed) - y) < near; })) still.Add(b);
            break;
        }
    }

    private void Upside(Turned then)
    {
        gainY = -gainY; knownY = gainY; Misled = true; checkY = false; trust = 0;
        tracks.Clear(); swings.Clear();
        taken = then;
    }

    // Nothing in the picture explained the turn, so it is taken back and measured like the first time.
    private Act Recheck(double now)
    {
        var act = new Act { Dx = -checkDx, Dy = -checkDy, Move = true };
        Turn(act.Dx, act.Dy, now);
        int far = Math.Max(Math.Abs(checkDx), Math.Abs(checkDy));
        checkAt = -1; corrected = 0;
        // Nothing moved: the round may not have begun. Otherwise everything went out of the picture, so the turn was much too long.
        if (went != 0) { Misled = true; knownX = knownY = 0; probe = Math.Max(8, Math.Min(30, far / 6)); }
        else probe = Math.Max(30, Math.Min(600, far * 3));
        gainX = 0; trust = 0; proved = false; stage = 0; early = null; tracks.Clear(); forgotAt = now; deaf = false;
        waitUntil = now + 90;
        return act;
    }

    // What stayed where it was while the view turned belongs to the screen, such as the sight or a sign.
    private readonly List<Seen> still = new List<Seen>();
    private void Judge(List<Seen> to)
    {
        still.Clear();
        foreach (Spot a in before) foreach (Seen b in to)
            if (Alike(a.At, b) && Math.Abs(a.At.X - b.X) < 1.5 && Math.Abs(a.At.Y - b.Y) < 1.5) { still.Add(b); break; }
        // If nothing went along, the picture had not changed yet.
        if (still.Count >= to.Count) still.Clear();
    }

    // The same for everything that is noticed later: it stays at one place while the view turns. What is near the middle can be the target
    // that the view follows.
    private sealed class Fixed { public Seen At; public int Times; }
    private readonly List<Fixed> fixedThings = new List<Fixed>();
    private double fixedX, fixedY;
    private void Notice(List<Seen> things)
    {
        if (way != Way.Camera || Math.Abs((sentX - fixedX) * gainX) + Math.Abs((sentY - fixedY) * gainY) < 40) return;
        fixedX = sentX; fixedY = sentY;
        for (int i = fixedThings.Count - 1; i >= 0; i--)
        {
            Fixed one = fixedThings[i];
            bool there = things.Exists(delegate(Seen thing) { return thing.Kind == one.At.Kind && Math.Abs(thing.Y - one.At.Y) < 1.5 && Math.Abs(thing.H - one.At.H) < 3 && (Math.Abs(thing.X - one.At.X) < 1.5 || Math.Abs(thing.X - thing.W / 2 - one.At.X + one.At.W / 2) < 1.5); });
            if (!there) { fixedThings.RemoveAt(i); continue; }
            // The own health gets shorter from one side, so it is met by its edge too.
            if (++one.Times == 3) still.Add(one.At);
        }
        foreach (Seen thing in things)
            if (fixedThings.Count < 40 && Math.Abs(thing.X) + Math.Abs(thing.Y) > middle * 0.3 && !fixedThings.Exists(delegate(Fixed one) { return Math.Abs(thing.Y - one.At.Y) < 1.5 && Math.Abs(thing.X - one.At.X) < 1.5; })) fixedThings.Add(new Fixed { At = thing });
    }

    // What stands exactly in the middle can be a target that is aimed at well, or the sight of the game in the same color. After a while a
    // small turn there and back tells which: only the sight stays. sightAt: since when it stands there.
    private double sightAt = -1, testedAt = -1e9;
    private int test;
    private void Sight(List<Seen> things, double shown)
    {
        if (way != Way.Camera) return;
        Seen now = things.Find(delegate(Seen one) { return one.Kind == 0 && Math.Abs(one.X) < 3 && Math.Abs(one.Y) < 3; });
        bool same = now.W > 0 && Math.Abs(now.X - sight.X) < 1.5 && Math.Abs(now.Y - sight.Y) < 1.5 && Math.Abs(now.W - sight.W) < 1.5 && Math.Abs(now.H - sight.H) < 1.5;
        if (test > 0)
        {
            // Long enough ago that the picture has to show it
            if (shown - testedAt < 2 * lag + 60) return;
            if (same) still.Add(now);
            test = -1;
            return;
        }
        if (!same) { sight = now; sightAt = shown; }
    }
    private Seen sight;
    // How far beside the target it aims for that, and which one was tested already
    private double asideX;
    private int passedId;

    // Flat and wide, as the bar over a figure that shows its health
    public static bool IsBar(Seen one, double high) { return one.W >= one.H * 4 && one.H <= Math.Max(7, high * 0.028); }

    // Whether a bar is where one over this figure would be
    private static bool Wears(Seen body, Seen bar, double high)
    {
        return body.Kind == bar.Kind && IsBar(bar, high) && !IsBar(body, high) && body.H >= bar.H * 1.5 && Math.Abs(body.X - bar.X) <= (body.W + bar.W) / 2 && Math.Abs(body.Y - bar.Y) - (body.H + bar.H) / 2 < Math.Max(12, body.H * 1.2);
    }

    // Leaves out bars next to a figure of the same kind, even if they came from different colors or object names.
    public static void WithoutBars(List<Seen> found, int from, double high)
    {
        for (int i = found.Count - 1; i >= from; i--)
            if (found[i].Kind != 2 && found.FindIndex(from, delegate(Seen body) { return Wears(body, found[i], high); }) >= 0) found.RemoveAt(i);
    }

    // A small patch beside a larger one is most likely a part of it: its bar, also one that is almost empty, or an arm. It stays in the list,
    // because it tells how the figure is, and because only the shots show what counts. Whether it goes where the figure goes shows soon.
    private bool PartOf(Track small, Track large)
    {
        if (small == large || small.Kind != large.Kind || small.Kind == 2 || small.FreeOf == large.Id || large.Owner != 0) return false;
        Seen one = BoxOf(small), body = BoxOf(large);
        if (Wears(body, one, High)) return true;
        // Something new in the middle of what was there before is a piece of it.
        if (fire != Fire.Tap && small.Seen < 4 && large.Seen > 6 && Math.Abs(one.X - body.X) < body.W / 2 && Math.Abs(one.Y - body.Y) < body.H / 2 && one.W * one.H < 0.9 * body.W * body.H) return true;
        double apartX = Math.Abs(one.X - body.X) - (one.W + body.W) / 2, apartY = Math.Abs(one.Y - body.Y) - (one.H + body.H) / 2;
        return way != Way.Keys && !IsBar(body, High) && one.W * one.H < 0.2 * body.W * body.H && apartX < 0.3 * body.W && apartY < 0.5 * body.H && one.W < body.W * 1.6;
    }
    private static Seen BoxOf(Track track) { return new Seen { X = track.RawX, Y = track.RawY, W = track.W, H = track.H, Kind = track.Kind }; }
    private Track ById(int id) { return id == 0 ? null : tracks.Find(delegate(Track one) { return one.Id == id; }); }

    private void Belong(double shown)
    {
        foreach (Track small in tracks)
        {
            if (small.At != shown || small.Kind == 2) continue;
            Track large = ById(small.Owner);
            if (large == null)
            {
                small.Owner = small.Strayed = 0;
                double least = 1e18;
                foreach (Track one in tracks)
                {
                    if (one.At != shown || !PartOf(small, one)) continue;
                    double far = Math.Abs(one.RawX - small.RawX) + Math.Abs(one.RawY - small.RawY);
                    if (far < least) { least = far; large = one; }
                }
                if (large == null) continue;
                // What belongs to another one cannot have something of its own.
                foreach (Track one in tracks) if (one.Owner == small.Id) one.Owner = 0;
                small.Owner = large.Id; small.OwnX = small.RawX - large.RawX; small.OwnY = small.RawY - large.RawY;
            }
            if (large.SeenItself != shown) continue;
            double x = small.RawX - large.RawX, y = small.RawY - large.RawY;
            if (Math.Abs(x - small.OwnX) + Math.Abs(y - small.OwnY) > Math.Max(12, 0.8 * Math.Max(large.W, large.H))) { if (++small.Strayed > 3) { small.FreeOf = large.Id; small.Owner = 0; } continue; }
            small.Strayed = 0;
            small.OwnX += 0.02 * (x - small.OwnX); small.OwnY += 0.02 * (y - small.OwnY);
            if (small.RawY < large.RawY - large.H / 2 && small.W > small.H) Gauge(large, small, shown);
        }
        // Where only the bar can be seen, it is its own measure.
        foreach (Track one in tracks) if (one.At == shown && one.Kind == 0 && one.Owner == 0 && one.Seen > 3 && one.BarAt < shown - 1000 && (BarsOnly || IsBar(BoxOf(one), High))) Gauge(one, one, shown);
    }

    // A bar that gets shorter while the weapon is on its figure: that was a hit, also when nothing else shows it.
    private void Gauge(Track figure, Track bar, double shown)
    {
        double wide = bar == figure ? bar.BarW > 0 ? bar.BarW : bar.W : bar.W / Math.Max(1, figure.H), passed = Math.Min(200, shown - figure.BarAt);
        if (bar != figure) { figure.BarOver = figure.RawY - figure.H / 2 - bar.RawY + bar.H / 2; figure.BarAt = shown; }
        if (figure.BarNow == 0) { figure.BarNow = figure.BarMark = figure.BarFull = wide; return; }
        figure.BarNow += (1 - Math.Exp(-(bar == figure ? every : passed) / 200)) * (wide - figure.BarNow);
        // The first pictures only say how wide it is.
        if (++figure.BarSeen < 12) { figure.BarFull = figure.BarMark = figure.BarNow; return; }
        figure.BarFull = Math.Max(figure.BarFull, figure.BarNow);
        if (figure.BarNow > figure.BarMark) figure.BarMark = figure.BarNow;
        // Which of them was fired on lately
        figure.Spent *= Math.Exp(-passed / 500); if (bar != figure) bar.Spent *= Math.Exp(-passed / 500);
        // A small one changes by a few points all the time.
        if (figure.BarNow > figure.BarMark - 0.06 * figure.BarFull - 3 / (bar == figure ? 1 : Math.Max(1, figure.H)) || Cut(bar.RawX, bar.RawY, bar.W, bar.H)) return;
        figure.BarMark = figure.BarNow;
        // The part that the shots went to is what counts, and that can be the bar itself.
        Track aimed = bar.Spent > figure.Spent ? bar : figure;
        figure.Spent = bar.Spent = 0;
        if (shown - Math.Max(aimed.FiredAt, aimed.ShotAt) > 2 * lag + 400) return;
        aimed.HurtAt = shown; aimed.Fired = 0; wastedBars = 0;
        if (BarsOnly && aimed.Guessed) underWorks++;
        if (aimed == bar) partsTried = false;
        if (fire == Fire.Hold) Praise(aimed, 0.5);
    }

    // How full the bar of what it aims at is, from 0 to 1, or below 0 when it has none
    public double BarShare { get { Track one = ById(current); return one == null || one.BarFull <= 0 || !one.Guessed && one.BarAt > 0 && lastShown - one.BarAt > 600 ? -1 : Math.Min(1, one.BarNow / one.BarFull); } }

    // Where only the bars have the color of the target, the figure is under them. How far is found out by trying.
    private static readonly double[] Under = { 0.7, 1.3, 0 };
    private int under, wastedBars;
    // Shots under the bar already made it shorter. Then the bar itself is not what has to be hit.
    private int underWorks;
    private bool fromLeft;
    private double barLooks;
    public double High;
    public bool BarsOnly { get { return barLooks > 0.7; } }
    // A bar gets shorter from one side, and the figure stays where it is. So it is measured by how wide the bar was, and it is still the bar
    // when it is almost empty. 0: no bar that was known before.
    private double Shrunk(Seen one, out double middleX)
    {
        middleX = one.X;
        if (one.Kind != 0 || one.H > 1.4 * Math.Max(7, High * 0.028)) return 0;
        Turned then = TurnedAt(lastShown + every - lag);
        double least = 1e9, full = 0;
        foreach (Track was in tracks)
        {
            if (!was.Guessed || was.BarFull <= 0 || one.W > was.BarFull * 1.3) continue;
            double x = Flat(was.X + was.VX * every - then.X), y = FlatY(was.X + was.VX * every - then.X, was.Y + was.VY * every - then.Y);
            double left = one.X - one.W / 2 - x + was.BarFull / 2, right = one.X + one.W / 2 - x - was.BarFull / 2, off = Math.Min(Math.Abs(left), Math.Abs(right));
            if (off > Math.Max(12, 0.35 * was.BarFull) || Math.Abs(one.Y + was.BarFull * Under[under] - y) > Math.Max(12, 0.5 * was.BarFull) || off >= least) continue;
            least = off; full = was.BarFull;
            // While only a little is gone, both sides look the same. So one side is taken until the other one is clear, or until shots do nothing.
            double clear = Math.Max(3, 0.08 * full);
            middleX = one.X + (full - one.W) / 2 * (Math.Abs(left) <= Math.Abs(right) + (fromLeft ? -clear : clear) ? 1 : -1);
        }
        return full;
    }

    private List<Seen> Figures(List<Seen> things)
    {
        if (High <= 0 || way == Way.Keys) return things;
        bool bars = false, others = false;
        double ignored;
        foreach (Seen one in things) if (one.Kind == 0) { if (IsBar(one, High) || Shrunk(one, out ignored) > 0) bars = true; else others = true; }
        if (bars || others) barLooks += 0.05 * ((bars && !others ? 1 : 0) - barLooks);
        if (!BarsOnly) return things;
        return things.ConvertAll(delegate(Seen one)
        {
            // When the figure itself shows up, its bar is only a bar again.
            double middleX, full = Shrunk(one, out middleX);
            if (one.Kind != 0 || full == 0 && !IsBar(one, High) || Under[under] == 0 || tracks.Exists(delegate(Track figure) { return lastShown - figure.BarAt < 1000 && figure.BarOver > 0; }) || things.Exists(delegate(Seen body) { return Wears(body, one, High); })) return one;
            one.BarW = one.W;
            if (full > one.W) { one.X = middleX; one.W = full; }
            one.Y += one.W * Under[under]; one.H = one.W * 0.6; one.Guessed = true;
            return one;
        });
    }

    private bool OfScreen(Seen thing)
    {
        foreach (Seen one in still) if (Alike(one, thing) && (Math.Abs(one.X - thing.X) < 2.5 || Math.Abs(one.X - one.W / 2 - thing.X + thing.W / 2) < 2.5) && Math.Abs(one.Y - thing.Y) < 2.5) return true;
        return false;
    }

    // A new picture. shown: when it came on the screen.
    public void Look(List<Seen> all, double shown)
    {
        if (shown <= lastShown) return;
        // How long one picture of the game takes
        if (shown - lastShown < 120) every += 0.1 * (shown - lastShown - every);
        List<Seen> things = still.Count == 0 ? all : all.FindAll(delegate(Seen thing) { return !OfScreen(thing); });
        if (gainX != 0) Notice(things);
        things = Figures(things);
        if (things.Exists(delegate(Seen one) { return one.Kind == 0 && !one.Guessed; })) tracks.RemoveAll(delegate(Track one) { return one.Guessed; });
        Frames++;
        if (things.Count > 0) SeenLast = shown;
        if (gainX == 0 || checkAt >= 0 && shown > checkAt && !Checked(things, shown)) { lastShown = shown; return; }
        Turned was = taken, then = taken = Taken(things, shown);
        Sight(things, shown);
        // Only a target that is followed has to stay the same one through all that. After a single shot, what is there can be the next one.
        if (fire != Fire.Tap) things = Whole(things, then, shown);
        double turnedX = (then.X - was.X) * gainX, turnedY = (then.Y - was.Y) * gainY, turned = Math.Abs(turnedX) + Math.Abs(turnedY);
        var pairs = new List<Tuple<double, Track, int>>();
        foreach (Track track in tracks)
        {
            double passed = shown - track.At, x = (track.X + track.VX * passed - then.X) * gainX, y = (track.Y + track.VY * passed - then.Y) * gainY;
            Track whole = track.Owner == 0 || IsBar(BoxOf(track), High) ? null : ById(track.Owner);
            double held = whole == null ? 0 : Math.Max(whole.W, whole.H);
            for (int i = 0; i < things.Count; i++)
            {
                Seen thing = things[i];
                double unlike = Math.Abs(Math.Log(thing.W / Math.Max(1, track.W))) + Math.Abs(Math.Log(thing.H / Math.Max(1, track.H)));
                // A thing seen once has to look the same the next time, or two specks would become a target.
                if (thing.Kind != track.Kind || thing.Guessed != track.Guessed || track.Seen < 3 && !Alike(new Seen { Kind = track.Kind, W = track.W, H = track.H }, thing)) continue;
                // Where the figure went away, its bar does not take its place.
                if (way != Way.Keys && High > 0 && (IsBar(thing, High) && track.H > 3 * thing.H || IsBar(BoxOf(track), High) && thing.H > 3 * track.H)) continue;
                double far = Math.Sqrt(Math.Pow(AngleX(thing.X) - x, 2) + Math.Pow(AngleY(thing.X, thing.Y) - y, 2)), size = Math.Max(track.W, track.H);
                // Once the measure has proved right, a turn moves nothing far from where it is expected. What is there then is another target,
                // and the one that was shot is gone.
                double most = Math.Max(24, size) + (track.Seen < 3 ? size * 0.5 : 0) + turned * (proved ? 0.12 : 0.35) + passed * 0.25;
                if (far >= most) continue;
                // Of two that are near, it is the one that looks as before. What looks like something else is something else.
                double other = thing.Look == null || track.Look == null ? 0 : track.Look.From(thing.Look);
                // A piece that was there for a moment must not take the place of the whole.
                if (other < 4) pairs.Add(Tuple.Create(far + size * 0.5 * Math.Min(2, other) + (track.Seen < 6 && fire != Fire.Tap ? size * 0.4 : 0) + (fire != Fire.Tap ? size * 0.4 * Math.Min(1.5, unlike) : 0) + held, track, i));
            }
        }
        pairs.Sort(delegate(Tuple<double, Track, int> a, Tuple<double, Track, int> b) { return a.Item1.CompareTo(b.Item1); });
        var used = new bool[things.Count];
        var met = new HashSet<Track>();
        double wrongX = 0, wrongWeight = 0, wrongY = 0, weightY = 0;
        var explained = new bool[things.Count];
        int changed = 0;
        Track reacted = null;
        if (fire != Fire.Tap) Rejoin(things, pairs, then, shown);
        foreach (var pair in pairs)
        {
            Track track = pair.Item2;
            if (used[pair.Item3] || !met.Add(track)) continue;
            used[pair.Item3] = true;
            Seen thing = things[pair.Item3];
            double passed = Math.Max(1, shown - track.At);
            double x = AngleX(thing.X) / gainX + then.X, y = AngleY(thing.X, thing.Y) / gainY + then.Y;
            double aheadX = track.X + track.VX * passed, aheadY = track.Y + track.VY * passed, offX = x - aheadX, offY = y - aheadY;
            // Where its edges are, tells more than the middle: what hides a part of it or grows together with it moves only one of two edges.
            bool odd = false;
            // A single shot goes to what can be seen of it now.
            if (track.Seen > 3 && fire != Fire.Tap)
            {
                offX = Edges(offX * gainX, thing.W - track.W, track.W, ref odd) / gainX; offY = Edges(offY * gainY, thing.H - track.H, track.H, ref odd) / gainY;
                x = aheadX + offX; y = aheadY + offY;
            }
            track.Off = Math.Sqrt(Math.Pow(offX * gainX, 2) + Math.Pow(offY * gainY, 2));
            // The middle of what the edge cuts, or of what just grew together with something else, moves without the thing itself.
            bool cut = thing.Look != null && Cut(thing.X, thing.Y, thing.W, thing.H), grew = thing.Look != null && track.Seen > 2 && Math.Abs(thing.W - track.W) + Math.Abs(thing.H - track.H) > 8 + 0.6 * Math.Max(track.W, track.H);
            // How far the view really went, from things whose movement is known already
            if (way == Way.Camera && !cut && !grew && Math.Abs(turnedX) > 24 && track.Seen > 2) { wrongX += -offX / (then.X - was.X); wrongWeight++; }
            if (way == Way.Camera && !cut && !grew && Math.Abs(turnedY) > 24 && track.Seen > 2) { wrongY += -offY / (then.Y - was.Y); weightY++; if (Math.Abs(offY / (then.Y - was.Y)) > 0.15) trust = 0; }
            if (checkY && !cut && !grew && !odd && track.Seen > 2 && turnedY != 0) { wentY -= turnedY * (AngleY(thing.X, thing.Y) - AngleY(track.RawX, track.RawY)); sentUp += turnedY * turnedY; }
            double size = Math.Max(track.W, track.H);
            // The first sights give the speed. Later ones correct it slowly, because a place is only known to a point or two, and quickly
            // when the target has turned around.
            // A single shot goes to where the last pictures say, and nobody sees the view tremble there. But a measure that is still checked, or was wrong before, needs calm.
            double steady = Steady(track, offX * gainX, offY * gainY, passed), keep = Math.Exp(-passed / (fire != Fire.Tap || checkX || checkY || Misled ? steady : track.Off > Math.Max(3, 0.2 * size) ? 16 : 48)), n = track.Seen + 1;
            double pull = Math.Max((1 - keep) * (1 - keep), 6 / (n * (n + 1))), near = Math.Max(1 - keep * keep, 2 * (2 * n - 1) / (n * (n + 1)));
            if (way == Way.Camera && Math.Abs(turnedX) > 40 && track.Seen > 2 && Math.Abs(thing.Y) < middle * 0.35 && passed < 120) Keep(swings, new[] { track.RawX + track.VX * gainX * passed, thing.X, then.X - was.X }, 40);
            track.X = aheadX + near * offX; track.Y = aheadY + near * offY;
            // Right after a long turn a wrong idea of the turn would look like speed.
            if (cut) track.VX = track.VY = 0;
            else if (!grew && (way != Way.Camera || turned < 30)) { if (odd) pull *= 0.3; track.VX += pull * offX / passed; track.VY += pull * offY / passed; }
            // While it still turns to a new one, a delay that is not known well would be taken for speed, and the view would swing.
            if (fire != Fire.Tap && way != Way.Keys && track.Id == current && shown - chosenAt > 2 * lag + 200) Straight(track, x, y, shown, cut || grew);
            // A bar that touches it makes it no larger.
            bool worn = shown - track.BarAt < 3000 && track.BarOver > 0 && thing.H > track.H + 0.4 * track.BarOver && Math.Abs(thing.H - track.H - track.BarOver) < 6 + 0.25 * track.H;
            double grows = worn ? 0 : 1 - Math.Exp(-passed / (odd ? 150 : 32));
            track.W += grows * (thing.W - track.W); track.H += grows * (thing.H - track.H);
            explained[pair.Item3] = track.Off < Math.Max(3, 0.3 * turned);
            if (thing.Look != null && track.Look != null)
            {
                // A shot that did not make it go away can still show on it, for example when it lights up.
                double change = track.Look.Changed(thing.Look);
                if (change > Math.Max(0.25, 4 * track.Usual))
                {
                    changed++;
                    if (track.Shots > 0 && track.Went > 12 && shown > track.ShotAt + lag * 0.5 && shown < track.ShotAt + 2 * lag + 120) reacted = track;
                }
                track.Usual += 0.1 * (change - track.Usual);
                track.Look.Follow(thing.Look, 0.25);
            }
            else if (thing.Look != null) track.Look = thing.Look.Copy();
            track.Went = way == Way.Camera ? Math.Max(track.Went, Math.Abs(thing.X - track.FirstX) + Math.Abs(thing.Y - track.FirstY)) : 1e9;
            track.At = track.SeenItself = shown; track.Seen++; track.BarW = thing.BarW;
            if (odd) { track.RawX = Flat(aheadX + offX - then.X); track.RawY = FlatY(aheadX + offX - then.X, aheadY + offY - then.Y); } else { track.RawX = thing.X; track.RawY = thing.Y; }
            if (way == Way.Camera && track.Id == current && !cut && !odd) Compare(thing, shown);
            if (track.Seen == 8) { track.FromX = track.X; track.FromY = track.Y; }
            else if (track.Seen > 8 && turned < 30) track.Roams = Math.Max(track.Roams, Math.Abs((track.X - track.FromX) * gainX) + Math.Abs((track.Y - track.FromY) * gainY));
            if (way != Way.Keys && track.Kind == 0 && track.Owner == 0) Keep(Film, new Rehearsal.Step { Id = track.Id, At = shown, X = x * gainX, Y = y * gainY, W = thing.W, H = thing.H }, 24000);
            if (way == Way.Camera && track.Id == current && track.Seen > 6)
            {
                // Beside the middle in the direction in which it goes: it was aimed too far behind, or too far ahead.
                double vx = track.VX * gainX, vy = track.VY * gainY, pace = vx * vx + vy * vy, small = Math.Min(track.W, track.H) / 2;
                double late = pace > 0 ? (thing.X * vx + thing.Y * vy) / pace : 0;
                if (Math.Sqrt(pace) * 100 > 0.3 * small && Math.Sqrt(thing.X * thing.X + thing.Y * thing.Y) < 2.5 * small && Math.Abs(late) < 150) Keep(Leads, usedLead + late, 2000);
            }
        }
        for (int i = 0; i < things.Count; i++)
        {
            if (used[i]) continue;
            Seen thing = things[i];
            if (tracks.Count >= 48) break;
            tracks.Add(new Track { Id = next++, Kind = thing.Kind, Guessed = thing.Guessed, BarW = thing.BarW, X = AngleX(thing.X) / gainX + then.X, Y = AngleY(thing.X, thing.Y) / gainY + then.Y, W = thing.W, H = thing.H, At = shown, Born = shown, First = Joined(thing, tracks, then) ? 0 : way == Way.Camera ? Math.Sqrt(thing.X * thing.X + thing.Y * thing.Y) : 1e9, Seen = 1, RawX = thing.X, RawY = thing.Y, Off = 1e9, FirstX = thing.X, FirstY = thing.Y, Look = thing.Look == null ? null : thing.Look.Copy() });
        }
        Belong(shown);
        Carry(shown, then);
        // When everything changes at once, that was the light of the shot.
        if (reacted != null && !reacted.Reacted && changed * 2 <= Math.Max(2, met.Count)) { reacted.Reacted = true; Praise(reacted, 0.5); }
        if (way == Way.Camera && turned >= 24) Held(things, explained);
        shownBefore = things;
        if (wrongWeight > 0)
        {
            double part = wrongX / wrongWeight;
            // The turn went a little further or less far than believed. The rest is noise or the target itself.
            if (Math.Abs(part) < 0.4) { checkX = false; double better = 1 + 0.2 * part; Rescale(better, 1, then); trust = Math.Min(1, trust + (Math.Abs(part) < 0.06 ? 0.34 : -0.2)); }
            trust = Math.Max(0, trust);
        }
        // Up and down has a measure of its own. A game can have another speed there, and the first measure is often rough.
        if (weightY > 0 && Math.Abs(wrongY / weightY) < 0.4) Rescale(1, 1 + 0.2 * wrongY / weightY, then);
        // Many short ways up and down also show which way is up. Turned around, it would run away from every target.
        // A target that goes up and down itself blurs that, so it has to be as clear as a real turn.
        if (checkY && sentUp > 150 && wentY < -0.5 * sentUp) { Upside(then); lastShown = shown; return; }
        if (checkY && sentUp > 150 && wentY > 0.3 * sentUp) checkY = false;
        if (sentUp > 4000) { sentUp *= 0.5; wentY *= 0.5; }
        // It turned toward the target right after measuring, and that was gone each time: the measure was wrong, or even the wrong way around.
        if (trust > 0.6) proved = true;
        if (way == Way.Camera && !proved && turned > 60)
        {
            Track goal = tracks.Find(delegate(Track one) { return one.Id == current; });
            if (goal != null && goal.Seen > 2)
            {
                double x = (goal.X + goal.VX * (shown - goal.At) - then.X) * gainX, y = (goal.Y + goal.VY * (shown - goal.At) - then.Y) * gainY;
                if (goal.At != shown && Math.Abs(x) < focal * 0.6 && Math.Abs(y) < focal * 0.4 && ++astray >= 2) { lastShown = shown; Forget(); return; }
            }
        }
        Learn(then, shown);
        for (int i = tracks.Count - 1; i >= 0; i--)
        {
            Track track = tracks[i];
            double gone = shown - track.At;
            if (gone <= (track.Seen < 3 ? 40 : 160)) continue;
            if (Vanished(track, things, then, gone)) Praise(track, 1);
            Settle(track, true);
            tracks.RemoveAt(i);
            if (track.Kind == 0 && !Joined(track, things)) Doubt(track, then, shown);
        }
        foreach (Track track in tracks) if (track.At == shown && track.Shots > 0 && shown - track.ShotAt >= Rest) Settle(track, false);
        foreach (Track track in tracks) if (track.At == shown && track.Look != null && track.Kind == 0) { track.Look.Pace = PaceOf(track); track.Worth = memory.Worth(track.Look); }
        lastShown = shown;
    }

    // An arm, a shadow, or something thin in front can cut a figure in pieces for a moment. Pieces that together are where it was expected, and
    // as large as it was, are still the one figure.
    private List<Seen> Whole(List<Seen> things, Turned then, double shown)
    {
        if (things.Count < 2 || way == Way.Keys) return things;
        foreach (Track track in tracks)
        {
            if (track.Seen < 6 || track.Kind != 0 || track.Owner != 0 || shown - track.At > 120) continue;
            double passed = shown - track.At, x = (track.X + track.VX * passed - then.X) * gainX, y = (track.Y + track.VY * passed - then.Y) * gainY;
            var parts = new List<int>();
            double left = 1e9, right = -1e9, top = 1e9, bottom = -1e9, least = 1e9;
            for (int i = 0; i < things.Count; i++)
            {
                Seen thing = things[i];
                double atX = AngleX(thing.X), atY = AngleY(thing.X, thing.Y);
                if (thing.Kind != track.Kind || thing.Guessed || Math.Abs(atX - x) > track.W * 0.55 || Math.Abs(atY - y) > track.H * 0.55) continue;
                // Another target that comes by is no piece of this one.
                if (tracks.Exists(delegate(Track one) { return one != track && one.Seen > 5 && one.Owner == 0 && one.Kind == track.Kind && Math.Abs(AngleX(one.RawX) - atX) + Math.Abs(AngleY(one.RawX, one.RawY) - atY) < 0.5 * Math.Max(one.W, one.H); })) continue;
                parts.Add(i);
                left = Math.Min(left, thing.X - thing.W / 2); right = Math.Max(right, thing.X + thing.W / 2); top = Math.Min(top, thing.Y - thing.H / 2); bottom = Math.Max(bottom, thing.Y + thing.H / 2);
                least = Math.Min(least, Math.Abs(thing.W - track.W) / track.W + Math.Abs(thing.H - track.H) / track.H);
            }
            if (parts.Count < 2 || Math.Abs(right - left - track.W) / track.W + Math.Abs(bottom - top - track.H) / track.H > Math.Min(0.5, least)) continue;
            things = new List<Seen>(things);
            Seen all = things[parts[0]];
            foreach (int i in parts) if (things[i].W * things[i].H > all.W * all.H) all = things[i];
            // What it looks like did not change, only what is in front of it.
            all.X = (left + right) / 2; all.Y = (top + bottom) / 2; all.W = right - left; all.H = bottom - top; if (track.Look != null) all.Look = track.Look.Copy();
            for (int i = parts.Count - 1; i >= 0; i--) things.RemoveAt(parts[i]);
            things.Add(all);
        }
        return things;
    }

    // What is where a target was expected is that target, also when it looks different: it lights up when it is hit, or something is in front
    // of it. After a single shot it can be the next one instead.
    private void Rejoin(List<Seen> things, List<Tuple<double, Track, int>> pairs, Turned then, double shown)
    {
        foreach (Track track in tracks)
        {
            if (track.Seen < 4 || track.Kind != 0 || track.Shots > 0 || track.Owner != 0 || pairs.Exists(delegate(Tuple<double, Track, int> one) { return one.Item2 == track; })) continue;
            double passed = shown - track.At, x = (track.X + track.VX * passed - then.X) * gainX, y = (track.Y + track.VY * passed - then.Y) * gainY, least = 1e18;
            int best = -1;
            for (int i = 0; i < things.Count; i++)
            {
                Seen thing = things[i];
                double area = thing.W * thing.H / Math.Max(1, track.W * track.H), farX = Math.Abs(AngleX(thing.X) - x), farY = Math.Abs(AngleY(thing.X, thing.Y) - y);
                if (thing.Kind != track.Kind || area < 0.35 || area > 3 || farX > 0.6 * track.W + 4 || farY > 0.6 * track.H + 4 || farX + farY >= least || pairs.Exists(delegate(Tuple<double, Track, int> one) { return one.Item3 == i; })) continue;
                least = farX + farY; best = i;
            }
            if (best >= 0) pairs.Add(Tuple.Create(least, track, best));
        }
    }

    // By how much a thing moved, from its two edges. off: how far its middle is from where it was expected. more: how much larger it is.
    private static double Edges(double off, double more, double size, ref bool odd)
    {
        double one = off - more / 2, other = off + more / 2, rough = Math.Max(2, 0.05 * size), first = 1 / (one * one + rough * rough), second = 1 / (other * other + rough * rough);
        if (Math.Abs(more) > 6 + 0.25 * size) odd = true;
        return (one * first + other * second) / (first + second);
    }
    private double Flat(double turn) { double x = turn * gainX; return way == Way.Camera ? focal * Math.Tan(Math.Max(-1.4, Math.Min(1.4, x / focal))) : x; }
    private double FlatY(double turnX, double turnY) { double x = Flat(turnX), y = turnY * gainY; return way == Way.Camera ? Math.Tan(Math.Max(-1.4, Math.Min(1.4, y / focal))) * Math.Sqrt(focal * focal + x * x) : y; }

    // Where a target was lately is laid along a straight line, and that gives its place and its speed. The line goes back as far as the last places
    // still fit to it: long while it goes on evenly, so that a trembling outline hardly counts, and short right after it turned around.
    private static readonly double[] Backs = { 300, 220, 160, 120, 90, 65, 45, 30, 18 };
    private void Straight(Track track, double x, double y, double shown, bool broken)
    {
        if (broken) { track.Path.Clear(); return; }
        if (track.Path.Count > 0 && shown - track.Path[track.Path.Count - 1][0] > 120) track.Path.Clear();
        track.Path.Add(new[] { shown, x, y });
        while (shown - track.Path[0][0] > Backs[0]) track.Path.RemoveAt(0);
        int count = track.Path.Count;
        if (count < 4) return;
        double rough = Math.Max(1.2, 1.2 * track.Trembles);
        foreach (double back in Backs)
        {
            int from = 0;
            while (from < count - 3 && shown - track.Path[from][0] > back) from++;
            double n = count - from, mt = 0, mx = 0, my = 0, tt = 0, tx = 0, ty = 0;
            for (int i = from; i < count; i++) { double[] one = track.Path[i]; mt += (one[0] - shown) / n; mx += one[1] / n; my += one[2] / n; }
            for (int i = from; i < count; i++) { double[] one = track.Path[i]; double t = one[0] - shown - mt; tt += t * t; tx += t * (one[1] - mx); ty += t * (one[2] - my); }
            if (tt <= 0) return;
            double vx = tx / tt, vy = ty / tt, endX = mx - vx * mt, endY = my - vy * mt, offX = 0, offY = 0, late = 0;
            // How far beside the line the last places are, all to the same side
            for (int i = count - 1; i >= from && (shown - track.Path[i][0] < 5 || late < 1); i--) { double[] one = track.Path[i]; offX += one[1] - endX - vx * (one[0] - shown); offY += one[2] - endY - vy * (one[0] - shown); late++; }
            double off = Math.Sqrt(Math.Pow(offX * gainX / late, 2) + Math.Pow(offY * gainY / late, 2));
            if (off > rough && from < count - 4 && back != Backs[Backs.Length - 1]) continue;
            track.X = endX; track.Y = endY; track.VX = vx; track.VY = vy;
            return;
        }
    }

    // For how long the speed of a target is taken together, in milliseconds. An outline trembles to both sides. Only what stays on one side
    // is a target that goes another way, and then the old speed is worth nothing.
    private static double Steady(Track track, double offX, double offY, double passed)
    {
        double part = 1 - Math.Exp(-passed / 30);
        track.WideX += part * (offX - track.WideX); track.WideY += part * (offY - track.WideY);
        double rest = Math.Sqrt(Math.Pow(offX - track.WideX, 2) + Math.Pow(offY - track.WideY, 2)), wide = Math.Sqrt(track.WideX * track.WideX + track.WideY * track.WideY);
        double turns = Math.Max(0, Math.Min(1, (wide - Math.Max(1.5, 1.2 * track.Trembles)) / Math.Max(1.5, track.Trembles)));
        track.Trembles += (1 - Math.Exp(-passed / 250)) * (rest - track.Trembles);
        return 70 - 48 * turns;
    }

    // While the figure is hidden or lights up, its bar still shows where it goes.
    private void Carry(double shown, Turned then)
    {
        foreach (Track bar in tracks)
        {
            if (bar.Owner == 0 || bar.At != shown || bar.Seen < 4) continue;
            Track figure = ById(bar.Owner);
            if (figure == null || figure.At == shown || figure.Shots > 0 || figure.Seen < 4 || shown - figure.SeenItself > 400 || shown - figure.BarAt > 1000) continue;
            figure.RawX = bar.RawX - bar.OwnX; figure.RawY = bar.RawY - bar.OwnY;
            double passed = shown - figure.At, x = AngleX(figure.RawX) / gainX + then.X, y = AngleY(figure.RawX, figure.RawY) / gainY + then.Y;
            // The end of a bar moves when it gets shorter, so it only corrects.
            figure.X += figure.VX * passed; figure.Y += figure.VY * passed;
            figure.X += 0.4 * (x - figure.X); figure.Y += 0.4 * (y - figure.Y);
            figure.VX += 0.2 * (bar.VX - figure.VX); figure.VY += 0.2 * (bar.VY - figure.VY);
            figure.At = shown;
        }
    }

    // How late the picture is, from following itself. A hand that follows never turns quite evenly, and each change of its speed comes back in
    // the picture after the same time. The delay with which both fit best is the right one, and how large it comes back says whether the
    // measure of the view is right.
    private const int Delays = 44;
    private const double DelayStep = 4;
    private sealed class Echo { public double At, X, Y; public double[] TurnX = new double[Delays], TurnY = new double[Delays]; }
    private readonly List<Echo> echoes = new List<Echo>();
    private readonly double[] both = new double[Delays], turnsOnly = new double[Delays];
    private double seenOnly, compared;
    private int echoOf;
    private void Compare(Seen thing, double shown)
    {
        if (echoOf != current || echoes.Count > 0 && shown - echoes[echoes.Count - 1].At > 60) { echoes.Clear(); echoOf = current; }
        var next = new Echo { At = shown, X = AngleX(thing.X), Y = AngleY(thing.X, thing.Y) };
        for (int i = 0; i < Delays; i++) { Turned turn = TurnedAt(shown - (i + 1) * DelayStep); next.TurnX[i] = turn.X; next.TurnY[i] = turn.Y; }
        echoes.Add(next);
        if (echoes.Count < 3) return;
        if (echoes.Count > 3) echoes.RemoveAt(0);
        Echo a = echoes[0], b = echoes[1], c = echoes[2];
        double first = b.At - a.At, second = c.At - b.At, part = first / (first + second);
        if (first < 2 || second < 2) return;
        double x = b.X - a.X - (c.X - a.X) * part, y = b.Y - a.Y - (c.Y - a.Y) * part;
        // A jump of the outline that no turn explains says nothing.
        double largest = 0, all = first + second;
        for (int i = 0; i < Delays; i++) largest = Math.Max(largest, Math.Abs(b.TurnX[i] - a.TurnX[i] - (c.TurnX[i] - a.TurnX[i]) * part) * Math.Abs(gainX) + Math.Abs(b.TurnY[i] - a.TurnY[i] - (c.TurnY[i] - a.TurnY[i]) * part) * Math.Abs(gainY));
        if (Math.Abs(x) + Math.Abs(y) > Math.Max(20, 1.5 * largest)) return;
        double fades = Math.Exp(-all / 2 / 2500);
        seenOnly = seenOnly * fades + x * x + y * y; compared += all / 2; if (Math.Abs(x) + Math.Abs(y) > 4) heard++;
        for (int i = 0; i < Delays; i++)
        {
            double tx = (b.TurnX[i] - a.TurnX[i] - (c.TurnX[i] - a.TurnX[i]) * part) * gainX, ty = (b.TurnY[i] - a.TurnY[i] - (c.TurnY[i] - a.TurnY[i]) * part) * gainY;
            both[i] = both[i] * fades - x * tx - y * ty; turnsOnly[i] = turnsOnly[i] * fades + tx * tx + ty * ty;
        }
        int best = 0;
        for (int i = 1; i < Delays; i++) if (Fit(i) > Fit(best)) best = i;
        double fit = Fit(best), now = Fit((int)Math.Max(0, Math.Min(Delays - 1, Math.Round(lag / DelayStep) - 1)));
        // A few large turns say as much as many small ones.
        bool clear = fit > 0.6 && compared > 60 && heard > 3 || fit > 0.25 && compared > 500 && heard > 10;
        echoing = clear ? both[best] / turnsOnly[best] : 0;
        bestFor = clear && Math.Abs(best - bestWas) <= 1 && fit > now * 1.15 + 0.03 && best < Delays - 1 ? bestFor + second : 0;
        bestWas = best;
        if (bestFor > (fit > 0.6 ? 20 : 120)) { lag = Math.Max(8, lag + (1 - Math.Exp(-second / (fit > 0.6 ? 40 : 200))) * ((best + 1) * DelayStep - lag)); lagFirst = lag; }
    }
    private double bestFor;
    private int bestWas, heard;
    // How much of what the picture did is explained by the turns with this delay, from 0 to 1. A turn that the picture does not show counts against it.
    private double Fit(int i) { return seenOnly <= 0 ? 0 : Math.Max(0, (2 * both[i] - turnsOnly[i]) / seenOnly); }
    // How far the picture went for each turn, for what was expected. 0: not known.
    private double echoing;
    private void Unheard() { echoes.Clear(); Array.Clear(both, 0, Delays); Array.Clear(turnsOnly, 0, Delays); seenOnly = compared = echoing = bestFor = 0; heard = 0; }

    // The measure is wrong and is taken again. For looking around it is still good enough, or nothing would ever come into view again.
    private void Forget()
    {
        // Never seen to be right in this round, so not even good enough for that
        if (checkX || checkY) { Misled = true; checkX = checkY = false; knownX = knownY = 0; }
        else if (knownX == 0) { knownX = gainX; knownY = gainY; }
        astray = 0; proved = false;
        forgotAt = lastShown; deaf = false;
        lastBad = -1; trust = 0; gainX = 0; stage = 0; early = null; tracks.Clear(); Unheard();
    }

    // What the targets of this game look like is learned from what the shots do. Until they did something, every look is as good as another.
    private readonly LookMemory memory = new LookMemory();
    public List<double[]> KeepLooks() { return memory.Keep(); }
    // What belongs to the screen is at the same place in the next round.
    public List<double[]> KeepStill()
    {
        var rows = new List<double[]>();
        for (int i = 0; i < still.Count && rows.Count < 16; i++)
        {
            Seen one = still[i];
            if (still.FindIndex(delegate(Seen other) { return Same(one, other); }) == i) rows.Add(new[] { one.Kind, one.X, one.Y, one.W, one.H });
        }
        return rows;
    }
    public void TakeStill(List<double[]> rows)
    {
        // What is in the middle is told from the sight again, or a target that the view turns to would not be seen.
        foreach (double[] row in rows) if (row.Length == 5 && still.Count < 16 && Math.Abs(row[1]) + Math.Abs(row[2]) > middle * 0.3) still.Add(new Seen { Kind = (int)row[0], X = row[1], Y = row[2], W = row[3], H = row[4] });
    }
    public void TakeLooks(List<double[]> looks) { memory.Take(looks); }
    private List<Seen> shownBefore = new List<Seen>();
    private double accuracy = 0.3, goodAt = -1e9;
    private double PaceOf(Track track) { return track.Seen < 6 ? 0 : Math.Min(1, Math.Sqrt(Math.Pow(track.VX * gainX, 2) + Math.Pow(track.VY * gainY, 2)) / 0.15); }

    private void Praise(Track track, double weight)
    {
        // What a guessed figure looks like is not known, only what its bar does.
        if (track.Look == null || track.Kind != 0 || track.Guessed) return;
        if (weight >= 1) memory.Prove(track.Look, true);
        // The shots before this one were not wasted: it only takes several.
        memory.Learn(track.Look, weight + track.Blamed, 0);
        accuracy += 0.1 * (1 - accuracy);
        track.Blamed = 0;
    }

    private void Blame(Track track)
    {
        if (track.Look == null || track.Kind != 0 || track.Guessed) return;
        if (track.Worth >= 0) accuracy -= 0.1 * accuracy;
        // Who misses often cannot tell much from a miss.
        double weight = Math.Min(1, -Math.Log(1 - Math.Min(0.63, accuracy)));
        memory.Learn(track.Look, 0, weight);
        if (track.Blamed == 0) memory.Prove(track.Look, false);
        track.Blamed += weight;
    }

    // Whether it went away because of a shot, and not out of the view, behind the edge, or only from where it was expected.
    private bool Vanished(Track track, List<Seen> things, Turned then, double gone)
    {
        if (track.Look == null || track.Shots == 0 && track.Fired < 30 || track.Went <= 12 || track.Seen < 3) return false;
        double x = track.RawX, y = track.RawY, size = Math.Max(track.W, track.H);
        if (way == Way.Camera)
        {
            x = (track.X + track.VX * gone - then.X) * gainX; y = (track.Y + track.VY * gone - then.Y) * gainY;
            if (Math.Abs(x) + track.W / 2 > AngleX(focal) || High > 0 && Math.Abs(y) + track.H / 2 > AngleY(0, High / 2)) return false;
            // It was cut by the edge already, so nobody knows where the rest of it is.
            if (Cut(track.RawX, track.RawY, track.W, track.H)) return false;
        }
        foreach (Seen thing in things)
        {
            if (thing.Kind != track.Kind) continue;
            double farX = Math.Abs(way == Way.Camera ? AngleX(thing.X) - x : thing.X - x), farY = Math.Abs(way == Way.Camera ? AngleY(thing.X, thing.Y) - y : thing.Y - y);
            // Something is still there. It can look different, because something else is in front of it now.
            if (farX < thing.W / 2 && farY < thing.H / 2) return false;
            if (Alike(thing, new Seen { W = track.W, H = track.H, Kind = track.Kind }) && (farX + farY < size || Math.Abs(thing.X - track.RawX) + Math.Abs(thing.Y - track.RawY) < 4)) return false;
            // It is only taken for the bar of a figure now.
            if (thing.Guessed && !track.Guessed && IsBar(BoxOf(track), High)) return false;
            // A figure still wears it, in the same place. Then only the trace of it was lost, and no shot took it away.
            if (track.Owner != 0 && Alike(thing, BoxOf(track))) foreach (Seen body in things)
                if (body.Kind == 0 && body.W * body.H > 1.5 * thing.W * thing.H && Math.Abs(thing.X - body.X - track.OwnX) + Math.Abs(thing.Y - body.Y - track.OwnY) < Math.Max(12, size)) return false;
        }
        return true;
    }

    // Things that are where they were although the view turned, while others went along: they belong to the screen, also in its middle.
    // A target that the view turned to can be at the same place as the one before, but it was expected there.
    private readonly List<Fixed> heldThings = new List<Fixed>();
    private void Held(List<Seen> things, bool[] explained)
    {
        if (Array.IndexOf(explained, true) < 0) return;
        for (int i = 0; i < things.Count; i++)
        {
            Seen thing = things[i];
            if (explained[i] || thing.Look == null || !shownBefore.Exists(delegate(Seen one) { return Same(one, thing); })) continue;
            Fixed held = heldThings.Find(delegate(Fixed one) { return Same(one.At, thing); });
            if (held == null) { if (heldThings.Count >= 24) heldThings.RemoveAt(0); heldThings.Add(held = new Fixed { At = thing }); }
            if (++held.Times == 3) still.Add(thing);
            if (thing.Kind == 0) memory.Learn(thing.Look, 0, 0.5);
        }
    }

    private bool Cut(double x, double y, double w, double h) { return way == Way.Camera && (Math.Abs(x) + w / 2 > focal - 4 || High > 0 && Math.Abs(y) + h / 2 > High / 2 - 4); }

    private static bool Same(Seen one, Seen other)
    {
        return one.Kind == other.Kind && Math.Abs(one.X - other.X) < 1.5 && Math.Abs(one.Y - other.Y) < 1.5 && Math.Abs(one.W - other.W) < 3 && Math.Abs(one.H - other.H) < 3;
    }

    // How many shots in a row it took at most until one went away
    private int tough = 1;

    // A shot that made its target go away was a hit.
    private void Settle(Track track, bool gone)
    {
        if (track.Shots == 0 || fire != Fire.Tap) return;
        // A bar that got shorter was hit too.
        bool hit = gone || BarsOnly && track.ShotW > 0 && track.W < track.ShotW * 0.94 || track.HurtAt > track.ShotAt;
        if (hit) { Hits++; if (track.Wasted > 0) tough = Math.Max(tough, Math.Min(8, track.Wasted + 1)); track.Wasted = 0; wastedBars = 0; }
        else
        {
            Misses++; track.Wasted++;
            // Where some take several hits, the first ones without a sign say nothing against a target.
            if (track.Reacted) track.Wasted = 0; else if (track.Wasted >= tough) Blame(track);
            if (BarsOnly && ++wastedBars >= 3) { wastedBars = 0; under = (under + 1) % Under.Length; }
        }
        if (track.Shots == 1) Keep(Log, new Shot { Lead = track.ShotLead, Off = track.ShotOff, Pace = track.ShotPace, Hit = hit }, 800);
        track.Shots = 0; track.Reacted = false;
    }

    // How wide the view is. The same turn moves a thing further at the side of the picture than in the middle, and how much further depends
    // on that. So it is the width with which all of the last turns come out alike. It also changes when a game zooms in.
    private readonly List<double[]> swings = new List<double[]>();
    private int learned;
    private double Uneven(double wide, out double gain)
    {
        double off = 0, all = 0;
        // The middle one of all counts, because now and then two targets are mixed up.
        var each = new List<double>();
        foreach (double[] one in swings) each.Add(wide * (Math.Atan(one[0] / wide) - Math.Atan(one[1] / wide)) / one[2]);
        var sorted = new List<double>(each);
        sorted.Sort();
        gain = sorted[sorted.Count / 2];
        for (int i = 0; i < each.Count; i++) { double went = Math.Abs(gain * swings[i][2]); off += Math.Min(0.25 * went, Math.Abs((each[i] - gain) * swings[i][2])); all += went; }
        return off / Math.Max(1, all);
    }
    private void Learn(Turned then, double shown)
    {
        if (swings.Count < 12 || ++learned % 8 != 0) return;
        double gain, best = focal, bestGain = 0, usual = Uneven(focal, out gain), least = usual;
        for (double wide = middle * 0.5; wide < middle * 4; wide *= 1.1) { double off = Uneven(wide, out gain); if (off < least) { least = off; best = wide; bestGain = gain; } }
        if (bestGain == 0 || least > 0.6 * usual || least > 0.08 || usual < 0.03) return;
        double by = bestGain / gainX;
        if (by < 0.3 || by > 3) return;
        focal = best;
        Rescale(by, by, then);
        foreach (Track track in tracks) if (track.At == shown) { track.X = AngleX(track.RawX) / gainX + then.X; track.Y = AngleY(track.RawX, track.RawY) / gainY + then.Y; }
    }

    // Something that is gone again at once, in the middle of the view and without a shot, was no target. How many of them there are in a
    // second, and how long they stay at most, says how long something far away has to be there before it counts.
    private bool InView(Track track, Turned view) { return way != Way.Camera || Math.Abs((track.X - view.X) * gainX) < focal * 0.7 && Math.Abs((track.Y - view.Y) * gainY) < focal * 0.42; }
    // Two things that touch are seen as one. That one comes and goes with them, and is no flicker.
    private static bool Touch(double x, double y, double w, double h) { return Math.Abs(x) < w / 2 + 6 && Math.Abs(y) < h / 2 + 6; }
    private static bool Joined(Track track, List<Seen> things) { return things.Exists(delegate(Seen one) { return one.Kind == track.Kind && Touch(one.X - track.RawX, one.Y - track.RawY, one.W + track.W, one.H + track.H); }); }
    private bool Joined(Seen thing, List<Track> all, Turned then)
    {
        double x = AngleX(thing.X), y = AngleY(thing.X, thing.Y);
        return all.Exists(delegate(Track one) { return one.Kind == thing.Kind && Touch(x - (one.X - then.X) * gainX, y - (one.Y - then.Y) * gainY, one.W + thing.W, one.H + thing.H); });
    }
    private double flickers, brief = 60, flickeredAt = -1e9;
    private void Doubt(Track track, Turned then, double now)
    {
        // A bar comes and goes with its figure. That says nothing more than the figure does.
        if (track.Owner != 0) return;
        double stayed = track.At - track.Born;
        // What only came into view or left it because the view turned says nothing. In the middle it can be the same thing that goes on as a new one.
        if (track.ShotAt > 0 || stayed < 30 || stayed > 400 || track.First < focal * 0.1) return;
        if (!InView(track, then) || !InView(track, TurnedAt(track.Born - lag - 60)) || !InView(track, TurnedAt(track.Born - lag - 400))) return;
        flickers = Flickers(now) + 1000 / Memory;
        flickeredAt = now;
        brief += (stayed > brief ? 0.3 : 0.03) * (stayed - brief);
    }

    private const double Memory = 4000;
    private double Flickers(double now) { return flickers * Math.Exp(-Math.Max(0, now - flickeredAt) / Memory); }

    private void Rescale(double byX, double byY, Turned then)
    {
        gainX *= byX; gainY *= byY;
        foreach (Track track in tracks) { track.X = then.X + (track.X - then.X) / byX; track.Y = then.Y + (track.Y - then.Y) / byY; track.VX /= byX; track.VY /= byY; }
    }

    // How long after a shot the screen shows what it did. Until then the next shot waits, or no shot would ever count as a miss.
    private double Rest { get { return Math.Max(cooldown, 2 * lag + 60); } }

    // Whether targets only ever come up in front. Then it goes back to where the last one was and waits there, instead of looking around.
    public bool Ahead;

    private Track Choose(double now, double atX, double atY)
    {
        Track best = null;
        double least = 1e18, ring = Style.Field >= 1 ? 1e18 : Style.Field * middle, proof = Math.Max(0, Math.Min(1, (Flickers(now) - 0.4) * 3)) * (brief * 1.1 + 10);
        // What looks like nothing that was ever hit is left alone while there may be something better, and tried again after a while.
        bool good = tracks.Exists(delegate(Track one) { return one.Kind == 0 && now - one.At < 120 + lag && !Doubtful(one); });
        if (good || goodAt < 0) goodAt = now;
        // What is only known from an earlier round is believed for a shorter time.
        bool any = now - goodAt >= (memory.Unproved ? 1000 : 4000);
        foreach (Track track in tracks)
        {
            if (track.Kind != 0 || track.Seen < 2 || now - track.At > 120 + lag) continue;
            // It may be hit already, and the screen does not show that yet.
            if (fire == Fire.Tap && (now - track.ShotAt < Rest || track.Shots > 0)) continue;
            double x = (track.X + track.VX * (now - track.At) - atX) * gainX, y = (track.Y + track.VY * (now - track.At) - atY) * gainY;
            double far = Math.Sqrt(x * x + y * y);
            bool doubtful = Doubtful(track);
            if (doubtful && !any) continue;
            // The figure comes before its bar, as long as shots on it do something or nobody knows, and unless the bar proved to be what counts.
            Track figure = ById(track.Owner);
            if (figure != null && now - figure.At < 120 + lag && !Doubtful(figure) && (figure.Worth > -0.2 || track.Worth < 0.3 && (partsTried || figure.Worth > -0.35))) continue;
            // The area in which it takes targets grows with the time that something has been there.
            if (track.Id != current && far > ring && track.At - track.Born < proof) continue;
            // It stays with one until that is gone, instead of jumping between two that are equally near.
            if (track.Id == current) far = far * 0.4 - 20;
            // The large ones are the close ones.
            far -= Style.Big * middle * Math.Min(1, Math.Max(track.W, track.H) / middle);
            // The user wants the nearest first, whatever it costs to turn there.
            far -= Style.Closest * 8 * Math.Max(track.W, track.H);
            if (track.Id == Prefer) far -= 1e5;
            // What does not react to shots comes last. It may only have the color of a target.
            if (track.Wasted >= Math.Max(4, tough + 3)) far += 1e6;
            // What was held on for long without any effect makes room for something else, and sooner when it never moves by itself. What looks
            // the same is worth the same, so this never makes it change between two that are alike.
            double worth = fire == Fire.Tap ? track.Worth : Math.Min(track.Worth, -track.Blamed / (1 + track.Blamed));
            far += focal * (doubtful ? 4 : fire == Fire.Tap || worth >= -0.1 ? 1 - worth : 1 - 4 * worth + (track.Roams < 0.5 * Math.Max(track.W, track.H) ? 3 : 0));
            // Where the middle of it is shows only when all of it is in view.
            if (track.Look != null && Cut(track.RawX, track.RawY, track.W, track.H)) far += focal * 0.5;
            if (far < least) { least = far; best = track; }
        }
        // A part of a figure gets a short try only, whether it can be hit or not.
        if (best != null && best.Id == current && best.Owner != 0 && now - chosenAt > 1500 && best.Worth < 0.3) partsTried = true;
        int was = current;
        current = best == null ? 0 : best.Id;
        if (current != was) chosenAt = now;
        // A little more or less for each target. Which of them are hit shows where the best place is.
        if (current != was && current != 0) varied = Varies[turnOf++ % Varies.Length];
        return best;
    }

    // Only what was hit before makes something else doubtful. Who never hit anything has to try everything.
    private bool Doubtful(Track track) { return track.Worth < -0.5 && memory.Hits >= 2; }

    // What to do now. Called more often than there are new pictures.
    public Act Decide(double now, double cursorX = 0, double cursorY = 0) { return Decide(null, now, cursorX, cursorY); }

    public Act Decide(List<Seen> fresh, double now, double cursorX = 0, double cursorY = 0)
    {
        var act = new Act();
        if (!met && fresh != null) met = fresh.Exists(delegate(Seen one) { return one.Kind == 0; });
        if (way == Way.Camera && gainX == 0)
        {
            if (fresh != null && fresh.Exists(delegate(Seen one) { return one.Kind == 0; })) emptyAt = -1;
            else if (emptyAt < 0) emptyAt = now;
            // The view turns, but too much goes on in the picture to measure it. What was known before is better than nothing.
            bool blurred = knownX != 0 && !deaf && now - forgotAt > 2000;
            // Nothing to measure with is in view, but how far it turns was known before. That is enough to look around.
            if (knownX == 0 && !Ahead && emptyAt > 0 && now - emptyAt > (met ? Lost : Unseen)) return Feel(now);
            if (!blurred && (knownX == 0 || emptyAt < 0 || now - emptyAt < 700)) return fresh == null ? act : Measure(fresh, lastShown, now);
            gainX = knownX; gainY = knownY; trust = 0; stage = 0; early = null;
        }
        if (way == Way.Camera && trust > 0.6) { knownX = gainX; knownY = gainY; }
        // The first turn by what was known before is still on its way to the screen.
        if (checkAt >= 0) { act.Down = down = false; lastBad = lastDecided = now; return now - checkAt > 200 + lag ? Recheck(now) : act; }
        double atX = way == Way.Camera ? sentX : cursorX, atY = way == Way.Camera ? sentY : cursorY;
        // Many games first turn by all that came in since the last picture and shoot then. A turn right after a shot would take it along.
        if (way == Way.Camera && fire == Fire.Tap && now - lastShot < Math.Min(50, every * 1.1 + 2)) { lastDecided = now; return act; }
        Track track = Choose(now, atX, atY);
        if (track == null && test != 0) { test = 0; asideX = 0; }
        if (lastDecided > 0 && now - lastDecided < 100) { if (track != null) Aiming += now - lastDecided; }
        double step = lastDecided > 0 ? Math.Min(100, now - lastDecided) : 0;
        lastDecided = now;
        if (track == null) { act.Down = down = false; carryX = carryY = 0; lastBad = now; return way == Way.Camera ? Search(now) : act; }
        Found(track, now);
        if (test < 0) { test = 0; asideX = 0; sightAt = now + 4000; }
        if (way == Way.Camera && test == 0 && sightAt > 0 && now - sightAt > 2000 && track.Id != passedId && track.At == lastShown && Math.Abs(track.RawX) < 3 && Math.Abs(track.RawY) < 3)
        {
            // So little that it stays on a target meanwhile
            asideX = aside * Math.Max(5, 0.3 * track.W / 2) / Math.Abs(gainX);
            test = 1; testedAt = now; passedId = track.Id;
        }
        // The picture is old by the time it is seen, and the input takes a moment to count.
        double ahead = Math.Max(0, Math.Min(260, now - track.At + lag + (usedLead = Style.Ahead + varied * Style.Vary))), behind = 0, part = 1, goX, goY;
        // The longer it was not seen, the less its last speed says. Without that, the view would run away with it.
        double blind = now - track.At - every * 1.5 - 20, known = blind <= 0 ? ahead : Math.Max(0, ahead - blind) + 80 * (1 - Math.Exp(-blind / 80));
        goX = track.X + track.VX * known + asideX; goY = track.Y + track.VY * known;
        // What the last picture does not show yet of the turn. A long one can end a little beside the target.
        Turned then = track.At == lastShown ? taken : TurnedAt(track.At - lag);
        double open = way == Way.Camera ? Math.Abs((sentX - then.X - track.VX * lag) * gainX) + Math.Abs((sentY - then.Y - track.VY * lag) * gainY) : 0;
        double half = Math.Max(2, Math.Min(track.W, track.H) / 2), shownOff = Math.Sqrt(Math.Pow(track.RawX - (way == Way.Camera ? 0 : cursorX), 2) + Math.Pow(track.RawY - (way == Way.Camera ? 0 : cursorY), 2));
        double leftX = goX, leftY = goY;
        // The way to a new target is gone at once. The hand gets soft when it has followed one for a while and is close to it, and softer still
        // when it swings from side to side.
        Swing(track, half, step, cursorX, cursorY);
        double gapX = (goX - atX) * gainX, gapY = (goY - atY) * gainY, gap = Math.Sqrt(gapX * gapX + gapY * gapY);
        behind = now - chosenAt < 2 * lag + 200 ? 0 : Style.Smooth * (0.5 + 2.5 * swing) * Math.Max(0, Math.Min(1, (2.5 - 2 * gap / half) / 2));
        bool follows = fire != Fire.Tap && Style.Smooth > 0 && now - chosenAt >= 2 * lag + 200 && gap < 6 * half;
        if (!follows) handOn = 0;
        if (follows)
        {
            // A hand that follows goes at the speed of the target, and brings back what is missing beside that: hardly anything while it is well
            // inside the target, and quickly near the edge. So neither a trembling outline nor each new picture jerks the view.
            double time = step > 0 ? step : 8, soft = Style.Smooth / 20 * (way == Way.Cursor ? 1.25 : 1);
            if (handOn != track.Id) { handOn = track.Id; handX = track.VX; handY = track.VY; handAtX = atX; handAtY = atY; }
            // Where the cursor is said to be can be a moment old. What was sent to it last is newer, unless something else moved it.
            if (way == Way.Cursor && Math.Abs(handAtX - atX) + Math.Abs(handAtY - atY) < half + 60 * (Math.Abs(handX) + Math.Abs(handY))) { atX = handAtX; atY = handAtY; gap = Math.Sqrt(Math.Pow(goX - atX, 2) + Math.Pow(goY - atY, 2)); }
            double apart = Math.Sqrt(Math.Pow((track.VX - handX) * gainX, 2) + Math.Pow((track.VY - handY) * gainY, 2)) * 100 / half;
            double turn = 1 - Math.Exp(-time / (soft * Blend(apart, 0.1, 0.8, 30, 5)));
            // A slow or large target leaves time for a soft hand. What crosses its own size in a moment does not.
            double pace = Math.Sqrt(Math.Pow(track.VX * gainX, 2) + Math.Pow(track.VY * gainY, 2)) * 100 / half, slow = soft * Blend(pace, 0.6, 2.5, 120, 80);
            part = 1 - Math.Exp(-time / Blend(gap / half, 0.3, 2, slow, soft * Blend(pace, 0.6, 2.5, 50, 25)));
            // It goes a little slower than the target, and so a little behind its middle. Most turns come back from there, so the way back is short.
            double trail = Blend(pace, 1, 2.5, 0.5, 0.7);
            handX += turn * (track.VX - handX); handY += turn * (track.VY - handY);
            goX = atX + (goX - atX) * part + trail * handX * time + carryX; goY = atY + (goY - atY) * part + trail * handY * time + carryY;
            handAtX = goX; handAtY = goY;
            carryX = way == Way.Camera ? goX - atX - Math.Round(goX - atX) : 0; carryY = way == Way.Camera ? goY - atY - Math.Round(goY - atY) : 0;
        }
        else if (behind > 1)
        {
            // A part of the way each time. It goes for a place a little further ahead, or it would always trail behind what moves.
            part = 1 - Math.Exp(-(step > 0 ? step : 8) / behind);
            goX += track.VX * behind; goY += track.VY * behind;
            goX = atX + (goX - atX) * part + carryX; goY = atY + (goY - atY) * part + carryY;
            // What is less than one step of the mouse waits for the next time.
            carryX = way == Way.Camera ? goX - atX - Math.Round(goX - atX) : 0; carryY = way == Way.Camera ? goY - atY - Math.Round(goY - atY) : 0;
        }
        else carryX = carryY = 0;
        double offX = goX - atX, offY = goY - atY, off = Math.Sqrt(Math.Pow(offX * gainX, 2) + Math.Pow(offY * gainY, 2));
        if (way == Way.Camera)
        {
            // Less than one point is not worth a movement and only trembles.
            if (off > (part < 1 ? 0 : 0.7))
            {
                act.Dx = (int)Math.Max(-3000, Math.Min(3000, Math.Round(offX))); act.Dy = (int)Math.Max(-3000, Math.Min(3000, Math.Round(offY)));
                if ((checkX || checkY) && Check(track, act.Dx, act.Dy, now)) return new Act();
                act.Move = act.Dx != 0 || act.Dy != 0;
                Turn(act.Dx, act.Dy, now);
                if (checkAt == now) return act;
            }
        }
        else if (way == Way.Cursor) { act.X = goX; act.Y = goY; act.Move = off > (part < 1 ? 0.2 : 0.7); }
        // How far it still is from where it should be after this move
        double left = part < 1 ? Math.Sqrt(Math.Pow((leftX - goX) * gainX, 2) + Math.Pow((leftY - goY) * gainY, 2)) : 0;
        // On it: the last picture was where it was expected, and either the way of the view is well known or the picture itself shows it in the middle.
        bool sure = track.Off < Math.Max(2, 0.55 * half), seenOn = shownOff < 0.75 * half * Style.Near + 1, on = sure && left < 0.6 * half * Style.Near && (seenOn && open < half * Style.Near || trust >= 0.99 && track.Seen > 2 && (open + off) * 0.05 < 0.4 * half * Style.Near);
        // If it does not get there, the measure is wrong, for example because the game zoomed in.
        // A target that is hard to stay on is no reason for that, as long as each turn still shows in the picture as far as it should.
        if (seenOn || lastBad < 0 || now - lastBad > 3000 || echoing > 0.7 && echoing < 1.4) lastBad = now;
        else if (way == Way.Camera && now - lastBad > (checkX || checkY ? 600 : 1200) + 4 * lag) { Forget(); act.Down = down = false; return act; }
        Error = Error == 0 ? shownOff : Error + 0.05 * (shownOff - Error);
        if (shownOff < half) OnTarget += step;
        if (fire == Fire.Hold)
        {
            // While it stays on the target it keeps shooting, and one bad picture does not stop it.
            if (on || down && shownOff < 1.15 * half) lastOn = now;
            act.Down = down = now - lastOn < 50;
            // Held down on it for long without any effect
            if (down && shownOff < half)
            {
                track.Fired += step; track.Spent += step; track.FiredAt = now;
                if (track.Owner != 0 && track.Fired > 1000) { partsTried = true; track.Fired = 0; }
                else if (track.Fired > enough)
                {
                    Blame(track); track.Fired = 0;
                    // The time until this happens grows, so its parts get another short try now and then.
                    if (enough > 10000) partsTried = false;
                    // Nothing that was tried did anything. Then it may take longer, or never show, and changing all the time helps nobody.
                    if (BarsOnly)
                    {
                        double before = Under[under];
                        under = (under + 1) % (underWorks > 1 ? 2 : Under.Length);
                        // Shots did something, and now they do not in any place: then it is the other end of the bar that stays.
                        if (underWorks > 1 && under == 0)
                        {
                            fromLeft = !fromLeft;
                            foreach (Track one in tracks) if (one.Guessed && one.BarW > 0)
                            {
                                double other = (fromLeft ? -1 : 1) * Math.Max(0, one.W - one.BarW);
                                one.Path.Clear(); one.RawX += other; one.X += other / (way == Way.Camera ? gainX : 1);
                            }
                        }
                        // What is known of the bar goes along, or a bar that is half empty would not be taken for the same one.
                        if (way == Way.Camera) foreach (Track one in tracks) if (one.Guessed) { one.Path.Clear(); one.Y += (Under[under] - before) * one.W / gainY; one.RawY += (Under[under] - before) * one.W; }
                    }
                    if (!BarsOnly || under == 0) enough = Math.Min(60000, enough * 2);
                }
            }
        }
        else if (fire == Fire.Tap && on && now - lastShot >= Math.Min(cooldown, 60) + Style.Pause)
        {
            act.Shoot = true;
            if (track.Look != null)
            {
                // The last shot had its time, and it is still there.
                if (track.Shots > 0 && !track.Reacted) Blame(track);
                track.Reacted = false;
                if (Doubtful(track)) goodAt = now;
            }
            track.ShotAt = lastShot = now; track.ShotW = track.W; track.Shots++; Shots++; track.Spent += 50;
            track.ShotLead = usedLead; track.ShotOff = shownOff / half; track.ShotPace = Math.Sqrt(Math.Pow(track.VX * gainX, 2) + Math.Pow(track.VY * gainY, 2)) * 100 / half;
        }
        return act;
    }

    // When nothing is in view any more, for example because the view ended up at the sky or the floor: first back to where something was
    // seen last, then once around, then level again and around at other heights.
    private double emptyAt = -1, knownX, knownY, foundAt = -1, homeX, homeY, soughtAt = -1e9, stayUntil, restX, restY, paceX, paceY;
    private int seek, away = 1;
    public bool Known { get { return knownX != 0; } }
    public bool Unsure { get { return knownX != 0 && gainX == 0; } }
    public bool Searching { get { return seek > 1 && current == 0 && gainX != 0 || gainX == 0 && feltAt > 0 && lastShown - feltAt < 60; } }
    public int Refound;
    public double TurnedX { get { return sentX * (knownX != 0 ? knownX : gainX); } }
    public double TurnedY { get { return sentY * (knownX != 0 ? knownY : gainY); } }

    private void Found(Track track, double now)
    {
        // Only what stays for a moment says where targets are, and ends the looking around.
        if (track.Seen < 3) return;
        if (seek > 1) Refound++;
        if (track.Id != placed)
        {
            placed = track.Id;
            // The third number is how long nothing was there before. What was only found by looking around says nothing about that.
            Keep(places, new[] { track.X, track.Y, seek > 1 ? 0 : Math.Min(5000, now - foundAt) }, 12);
        }
        // The time spent looking around does not count as aiming that never arrives.
        if (seek > 0) lastBad = now;
        seek = 0; restX = restY = paceX = paceY = 0; foundAt = now;
        homeX = track.X; homeY = track.Y;
        // It is looked for first on the side to which it went.
        double goes = track.VX * gainX * 300 + track.RawX;
        away = goes * gainX >= 0 ? 1 : -1;
    }

    // Where the last targets came up. If that was always in one part of the world, as at a shooting range, the next one will most likely
    // come up there too, so it goes back to the middle of them and waits a little longer than it took before. If they were all around,
    // it does not wait.
    private readonly List<double[]> places = new List<double[]>();
    private int placed;
    private double FromHere()
    {
        if (places.Count < 2) return 0;
        double x = 0, y = 0, gap = 0;
        foreach (double[] place in places) { x += place[0] / places.Count; y += place[1] / places.Count; gap = Math.Max(gap, place[2]); }
        foreach (double[] place in places) if (Math.Abs((place[0] - x) * gainX) > focal * 0.75 || Math.Abs((place[1] - y) * gainY) > focal * 0.5) return 0;
        homeX = x; homeY = y;
        return Math.Max(400, 1.5 * gap + 150 - Style.Patience);
    }

    // Nothing to measure with has come into view, and how far the mouse turns the view is not known. So it turns slowly and then faster,
    // until something is there.
    private const double Unseen = 6000, Lost = 1500;
    private bool met, measured;
    private double startedAt = -1, feltAt = -1e9, feel, feelUp;
    private Act Feel(double now)
    {
        double passed = now - feltAt;
        feltAt = now;
        if (passed > 100) { feel = feelUp = 0; return new Act(); }
        double since = now - emptyAt - (met ? Lost : Unseen), pace = Math.Min(3, 0.2 * Math.Pow(2, since / 1500));
        feel += passed * pace;
        // Something was in view before, so the turns to measure lost it, and that can be up or down as well. Then it also goes up and down, further each time.
        if (met) feelUp += passed * pace * Math.Cos(2 * Math.PI * since / 5000);
        var act = new Act { Dx = (int)feel, Dy = (int)feelUp };
        feel -= act.Dx; feelUp -= act.Dy;
        act.Move = act.Dx != 0 || act.Dy != 0;
        // What comes into view only seems to move until the view stands still again.
        waitUntil = now + 250; early = null;
        Turn(act.Dx, act.Dy, now);
        return act;
    }

    private Act Search(double now)
    {
        var act = new Act();
        // Nothing was there yet. A round can begin with a countdown, so it waits longer the first time.
        if (foundAt < 0) { if (startedAt < 0) startedAt = now; if (Ahead || now - startedAt < Math.Max(Unseen, Style.Patience)) return act; foundAt = startedAt; homeX = sentX; homeY = sentY; }
        double passed = now - soughtAt, quarter = focal * Math.PI / 2;
        soughtAt = now;
        if (passed > 100) passed = paceX = paceY = 0;
        if (now - foundAt < Style.Patience || seek == 1 && restX == 0 && restY == 0 && (Ahead || now < stayUntil)) return act;
        // Once all around without anything: back to where they were, and again from there.
        if (restX == 0 && restY == 0)
        {
            bool around = seek >= 2;
            if (seek > Turns.Count) seek = 0;
            // How far the view turns was only measured in this round, and never showed to be right. If it turns much further, it flew past everything, so that is measured anew.
            if (around && measured && !proved && trust < 0.5 && met) { seek = 0; knownX = knownY = 0; gainX = 0; stage = 0; early = null; tracks.Clear(); probe = 30; emptyAt = now - Lost; return act; }
        }
        if (restX == 0 && restY == 0)
        {
            if (seek == 0)
            {
                stayUntil = now + FromHere();
                restX = homeX - sentX; restY = homeY - sentY;
                if (Math.Abs(restX * gainX) + Math.Abs(restY * gainY) < 30) restX = restY = 0;
            }
            else { double[] turn = Turns[seek - 1]; restX = away * turn[0] * quarter / gainX; restY = turn[1] * quarter / Math.Abs(gainY); }
            seek++;
        }
        // Something has come into view. What is there in one picture only is an effect or a speck, and would stop it all the time.
        bool seen = tracks.Exists(delegate(Track track) { return track.Kind == 0 && track.Seen > 1 && now - track.At < 120 && !Doubtful(track); });
        act.Dx = Part(ref restX, ref paceX, quarter / Math.Abs(gainX), passed, seen);
        act.Dy = Part(ref restY, ref paceY, quarter / Math.Abs(gainY), passed, seen);
        act.Move = act.Dx != 0 || act.Dy != 0;
        Turn(act.Dx, act.Dy, now);
        return act;
    }

    // It turns the way a hand would: evenly, a little with every call, and slower at both ends. A jump looks choppy, and what is in
    // between is never seen. quarter: the steps of the mouse for a quarter of a circle. slow: comes to rest.
    private const double QuarterTime = 300, SpeedUp = 100;
    private static int Part(ref double rest, ref double pace, double quarter, double passed, bool slow)
    {
        double full = quarter / QuarterTime, gain = full / SpeedUp, left = Math.Abs(rest);
        if (left < 1) { rest = pace = 0; return 0; }
        double wanted = slow ? 0 : Math.Min(full, Math.Sqrt(2 * gain * left));
        pace = pace < wanted ? Math.Min(wanted, pace + gain * passed) : Math.Max(wanted, pace - 3 * gain * passed);
        double before = Math.Truncate(rest);
        rest -= Math.Sign(rest) * Math.Min(left, pace * passed);
        return (int)(before - Math.Truncate(rest));
    }

    // Each turn sideways and up or down, in quarters of a circle. At the end of the way up or down every game stops, so from there the
    // height is known again.
    private static readonly List<double[]> Turns = Around();
    private static List<double[]> Around()
    {
        var all = new List<double[]>();
        foreach (double[] height in new[] { null, new[] { -2.3, 1 }, new[] { 0.3 }, new[] { -0.6 } })
        {
            if (height != null) foreach (double part in height) all.Add(new[] { 0, part });
            all.Add(new[] { 4.2, 0.0 });
        }
        return all;
    }
    private double carryX, carryY, chosenAt;
    // How fast the hand goes while it follows, where it is, and which target it follows
    private double handX, handY, handAtX, handAtY;
    private int handOn;
    // From first to last, while at goes from low to high
    private static double Blend(double at, double low, double high, double first, double last) { double part = Math.Max(0, Math.Min(1, (at - low) / (high - low))); return first * Math.Pow(last / first, part); }
    // How long the weapon is held on something without any effect before that counts against it
    private double enough = 1500;
    // Shots on the small parts of a figure did no more than those on the figure itself.
    private bool partsTried;

    // How much the aim swings from one side of the target to the other. 0: not at all. 1: all the time.
    private double swing, sideX, sideY, swungAt = -1e9;
    private int swungOn;
    private void Swing(Track track, double half, double passed, double cursorX, double cursorY)
    {
        double x = track.RawX - (way == Way.Camera ? 0 : cursorX), y = track.RawY - (way == Way.Camera ? 0 : cursorY), far = Math.Sqrt(x * x + y * y);
        swing *= Math.Exp(-passed / 1500);
        if (track.Id != swungOn) { swungOn = track.Id; sideX = sideY = 0; }
        if (far < Math.Max(3, 0.3 * half)) return;
        if (sideX * x + sideY * y < 0) { if (track.At - swungAt < 300) swing += 0.25 * (1 - swing); swungAt = track.At; }
        else if (sideX == 0 && sideY == 0) swungAt = track.At;
        sideX = x / far; sideY = y / far;
    }
    private double lastBad = -1, lastDecided, lastOn = -1e9, lastShot = -1e9;

    // Where things of one kind are now and will be. For moving a figure with keys.
    // At: where it is in the picture. Bar: how full the bar over it is, or below 0. Id stays the same as long as it is followed.
    public struct Course { public double X, Y, VX, VY, W, H, AtX, AtY, Bar; public int Id; public bool Known; }
    public List<Course> Courses(int kind, double now)
    {
        var found = new List<Course>();
        foreach (Track track in tracks)
            // The bar of a figure is no thing of its own to run to or away from.
            if (track.Kind == kind && track.Seen > 1 && now - track.At < 200 && !(track.Owner != 0 && IsBar(BoxOf(track), High)))
                found.Add(new Course { X = track.X + track.VX * (now - track.At + lag), Y = track.Y + track.VY * (now - track.At + lag), VX = track.VX, VY = track.VY, W = track.W, H = track.H, Known = track.Seen > 3, Id = track.Id, AtX = track.RawX, AtY = track.RawY, Bar = track.BarFull <= 0 || track.BarSeen < 12 ? -1 : Math.Min(1, track.BarNow / track.BarFull) });
        // The largest first: small patches beside a figure are parts of it.
        found.Sort(delegate(Course a, Course b) { return (b.W * b.H).CompareTo(a.W * a.H); });
        return found;
    }
}

// The dials of a play. Each has a range in which nothing can go wrong, whatever is asked for.
internal sealed class PlayStyle
{
    // Ahead: how much further ahead it aims, in milliseconds. Near: how close to the middle is close enough to shoot. Pause: between shots.
    public double Ahead, Near = 1, Pause;
    // Room: how far it stays away from what must not touch it, in sizes of the figure. Calm: how slowly it changes its mind. Early: jumps earlier.
    public double Room = 0.4, Calm = 0.5, Early;
    // Vary: how much the aim changes from target to target, to learn from it. Big: takes the large targets first, or the small ones below 0.
    // Closest: the nearest always comes first.
    public double Vary, Big, Closest;
    // Field: the circle around the aim, as a part of half the width of the picture. When things come and go at once, what is outside of it
    // has to be there for a while before it counts. 1 turns that off. Smooth: how softly it follows what is close to the aim, in milliseconds.
    // 0 is at once. Patience: how long nothing has to be there before it looks elsewhere.
    public double Field = 0.35, Smooth = 20, Patience = 600;
    // Strafe: how much of the time it steps sideways. Close: how high the target should stand in the picture, 0 for anyhow. Retreat: the health
    // below which it backs off. Reload: how long nobody has to be there before it reloads, in milliseconds.
    public double Strafe, Close, Retreat, Reload = 1200;

    private static double Within(double value, double least, double most) { return double.IsNaN(value) ? least : Math.Max(least, Math.Min(most, value)); }

    public void Set(string name, double value)
    {
        if (name == "ahead") Ahead = Within(value, -60, 120);
        else if (name == "near") Near = Within(value, 0.4, 1.5);
        else if (name == "pause") Pause = Within(value, 0, 400);
        else if (name == "room") Room = Within(value, 0.05, 2);
        else if (name == "calm") Calm = Within(value, 0.05, 3);
        else if (name == "early") Early = Within(value, -150, 250);
        else if (name == "vary") Vary = Within(value, 0, 40);
        else if (name == "big") Big = Within(value, -1, 1);
        else if (name == "closest") Closest = Within(value, 0, 1);
        else if (name == "field") Field = Within(value, 0.1, 1);
        else if (name == "smooth") Smooth = Within(value, 0, 120);
        else if (name == "patience") Patience = Within(value, 300, 8000);
        else if (name == "strafe") Strafe = Within(value, 0, 1);
        else if (name == "close") Close = Within(value, 0, 0.7);
        else if (name == "retreat") Retreat = Within(value, 0, 0.9);
        else if (name == "reload") Reload = Within(value, 200, 5000);
    }
}

// Moves a figure with keys: to what is wanted, away from what is not. It tries out in thought where each key would lead.
internal sealed class Walker
{
    public struct Keys { public bool Left, Right, Up, Down, Act; }

    private readonly bool sideways, upright, acts;
    private double speed;
    public Jumper Jump = new Jumper();
    public PlayStyle Style = new PlayStyle();
    private Keys held;
    private double heldAt;

    // speed: how far the figure goes in a millisecond. It is learned while it moves.
    public Walker(bool sideways, bool upright, bool acts, double wide) { this.sideways = sideways; this.upright = upright; this.acts = acts; speed = wide * 0.0004; }

    public double Speed { get { return speed; } }

    private static double Apart(double x, double y, double w, double h) { return Math.Max(Math.Abs(x) - w, Math.Abs(y) - h); }

    // The place where something will cross the line on which the figure moves, with the walls taken into account.
    private static double Meets(double from, double by, double time, double low, double high)
    {
        double wide = Math.Max(1, high - low), place = (from + by * time - low) % (2 * wide);
        if (place < 0) place += 2 * wide;
        return low + (place > wide ? 2 * wide - place : place);
    }

    public Keys Decide(Pilot.Course me, List<Pilot.Course> goals, List<Pilot.Course> threats, double left, double top, double right, double bottom, double now)
    {
        // How fast it really goes with a key held for a while
        if (me.Known && now - heldAt > 180 && (held.Left || held.Right || held.Up || held.Down))
        {
            double real = Math.Max(Math.Abs(me.VX), Math.Abs(me.VY));
            if (real > speed * 0.15) speed += 0.05 * (real - speed);
        }
        double bestCost = 1e18;
        var best = new Keys();
        // The nearest goal, by the time it takes to get there
        double goalX = me.X, goalY = me.Y, wideX = 1, wideY = 1, least = 1e18;
        bool goal = false;
        foreach (Pilot.Course one in goals)
        {
            double x = one.X, y = one.Y, far;
            // With keys for one direction only, a thing that comes closer is awaited where it will arrive.
            if (sideways && !upright)
            {
                double toward = me.Y - one.Y, time = Math.Abs(one.VY) > 0.02 && toward / one.VY > 0 ? toward / one.VY : -1;
                if (time > 0 && time < 4000) x = Meets(one.X, one.VX, time, left, right);
                far = time > 0 ? time : 1e5 + Math.Abs(x - me.X);
            }
            else if (upright && !sideways)
            {
                double toward = me.X - one.X, time = Math.Abs(one.VX) > 0.02 && toward / one.VX > 0 ? toward / one.VX : -1;
                if (time > 0 && time < 4000) y = Meets(one.Y, one.VY, time, top, bottom);
                far = time > 0 ? time : 1e5 + Math.Abs(y - me.Y);
            }
            else
            {
                double time = Math.Min(1200, Math.Sqrt(Math.Pow(x - me.X, 2) + Math.Pow(y - me.Y, 2)) / Math.Max(0.02, speed));
                x += one.VX * time; y += one.VY * time;
                far = Math.Abs(x - me.X) + Math.Abs(y - me.Y);
            }
            if (far >= least) continue;
            least = far; goalX = x; goalY = y; goal = true;
            wideX = Math.Max(3, (one.W + me.W) * 0.2); wideY = Math.Max(3, (one.H + me.H) * 0.2);
        }
        for (int across = sideways ? -1 : 0; across <= (sideways ? 1 : 0); across++)
            for (int down = upright ? -1 : 0; down <= (upright ? 1 : 0); down++)
            {
                double cost = 0;
                double pace = speed * (across != 0 && down != 0 ? 0.75 : 1);
                for (int time = 30; time <= 900; time += 30)
                {
                    double x = Math.Max(left, Math.Min(right, me.X + across * pace * time)), y = Math.Max(top, Math.Min(bottom, me.Y + down * pace * time));
                    foreach (Pilot.Course one in threats)
                    {
                        double apart = Apart(one.X + one.VX * time - x, one.Y + one.VY * time - y, (one.W + me.W) / 2, (one.H + me.H) / 2), room = Math.Max(me.W, me.H) * Style.Room;
                        // What comes soon counts more than what is far off.
                        if (apart < 0) cost += 4000.0 / (time + 60); else if (apart < room) cost += 900.0 / (time + 60) * (1 - apart / room);
                    }
                }
                if (goal)
                {
                    // Only so far as it can go in a moment, so that it stops in time.
                    double reach = pace * 90;
                    double x = me.X + across * reach, y = me.Y + down * reach;
                    double farX = sideways ? Math.Max(0, Math.Abs(goalX - x) - wideX) : 0, farY = upright ? Math.Max(0, Math.Abs(goalY - y) - wideY) : 0;
                    cost += (farX + farY) / Math.Max(1, reach) * 6;
                }
                else if (threats.Count > 0) cost += (Math.Abs(me.X + across * 60 - (left + right) / 2) / Math.Max(1, right - left) + Math.Abs(me.Y + down * 60 - (top + bottom) / 2) / Math.Max(1, bottom - top)) * (sideways && upright ? 1 : 0);
                if (across != 0 || down != 0) cost += 0.2;
                // Changing its mind all the time would make it tremble.
                if ((across < 0) != held.Left || (across > 0) != held.Right || (down < 0) != held.Up || (down > 0) != held.Down) cost += Style.Calm;
                if (cost < bestCost) { bestCost = cost; best = new Keys { Left = across < 0, Right = across > 0, Up = down < 0, Down = down > 0 }; }
            }
        Jump.Early = Style.Early;
        if (acts) best.Act = Jump.Due(me, threats, now);
        if (best.Left != held.Left || best.Right != held.Right || best.Up != held.Up || best.Down != held.Down) heldAt = now;
        held = best;
        return best;
    }
}

// What something looks like as a whole, in shares, so that it hardly matters how far away it is.
internal sealed class Look
{
    // Across: how wide it is for its height. Size: how large in the picture. Both as logarithms. Full: how much of its box has the color
    // that is looked for. Pace: how fast it moves by itself, up to 1.
    public double Across, Size, Full, Pace;
    // Parts: how full each ninth of the box is. Colors: how much of each color is in the box. Around: the same for what is around it.
    public float[] Parts = new float[9], Colors = new float[Shades], Around = new float[Shades];
    public const int Shades = 9;

    // Six colors, and dark, gray, and light
    public static int ShadeOf(int value)
    {
        int r = value >> 16 & 255, g = value >> 8 & 255, b = value & 255, high = Math.Max(r, Math.Max(g, b)), low = Math.Min(r, Math.Min(g, b)), range = high - low;
        if (high < 48) return 6;
        if (range * 4 < high) return high < 110 ? 6 : high < 190 ? 7 : 8;
        int hue = high == r ? (g - b) * 256 / range : high == g ? 512 + (b - r) * 256 / range : 1024 + (r - g) * 256 / range;
        return (hue + 1536 + 128) / 256 % 6;
    }

    public Look Copy()
    {
        var copy = (Look)MemberwiseClone();
        copy.Parts = (float[])Parts.Clone(); copy.Colors = (float[])Colors.Clone(); copy.Around = (float[])Around.Clone();
        return copy;
    }

    public void Follow(Look to, double part)
    {
        Across += part * (to.Across - Across); Size += part * (to.Size - Size); Full += part * (to.Full - Full); Pace += part * (to.Pace - Pace);
        for (int i = 0; i < 9; i++) Parts[i] += (float)part * (to.Parts[i] - Parts[i]);
        for (int i = 0; i < Shades; i++) { Colors[i] += (float)part * (to.Colors[i] - Colors[i]); Around[i] += (float)part * (to.Around[i] - Around[i]); }
    }

    private static double Apart(float[] one, float[] other)
    {
        double sum = 0;
        for (int i = 0; i < one.Length; i++) sum += Math.Abs(one[i] - other[i]);
        return sum;
    }

    // How much of its colors is not as before
    public double Changed(Look other) { return Math.Max(Apart(Colors, other.Colors) / 2, Math.Abs(Full - other.Full)); }

    // How different two are. What cover, distance, and movement change counts less.
    public double From(Look other)
    {
        double across = (Across - other.Across) / 0.7, full = (Full - other.Full) / 0.3, parts = Apart(Parts, other.Parts) / 9 / 0.3, colors = Apart(Colors, other.Colors) / 2 / 0.3,
            around = Apart(Around, other.Around) / 2 / 0.9, size = (Size - other.Size) / 1.6, pace = Pace - other.Pace;
        return across * across + full * full + parts * parts + colors * colors + around * around + size * size + pace * pace;
    }
}

// Looks that were hit, and looks that shots did not change. What is like neither of them counts as neither, such as the figures of the next level.
internal sealed class LookMemory
{
    // Old: from an earlier round
    private sealed class Known { public Look Look; public double Right, Wrong; public int Used; public bool Old; }
    private readonly List<Known> all = new List<Known>();
    private const double Sharp = 1.5;
    private int turn;
    public double Hits;

    public void Learn(Look look, double right, double wrong)
    {
        Known best = null;
        double least = 0.25;
        foreach (Known one in all) { double far = one.Look.From(look); if (far < least) { least = far; best = one; } }
        if (best == null)
        {
            if (all.Count >= 24) { best = all[0]; foreach (Known one in all) if (one.Used < best.Used) best = one; all.Remove(best); }
            all.Add(best = new Known { Look = look.Copy() });
        }
        else best.Look.Follow(look, 0.15);
        best.Used = ++turn; best.Right += right; best.Wrong += wrong; Hits += right;
        // Only the last few count, so that it can change its mind.
        double sum = best.Right + best.Wrong;
        if (sum > 5) { best.Right *= 5 / sum; best.Wrong *= 5 / sum; }
    }

    // For the next round: what counts most, each as numbers in a row
    public List<double[]> Keep()
    {
        var best = all.FindAll(delegate(Known one) { return one.Right + one.Wrong >= 0.5; });
        best.Sort(delegate(Known a, Known b) { return (b.Right + b.Wrong).CompareTo(a.Right + a.Wrong); });
        if (best.Count > 12) best.RemoveRange(12, best.Count - 12);
        return best.ConvertAll(delegate(Known one)
        {
            var row = new List<double> { one.Right, one.Wrong, one.Look.Across, one.Look.Size, one.Look.Full, one.Look.Pace };
            foreach (float[] part in new[] { one.Look.Parts, one.Look.Colors, one.Look.Around }) foreach (float value in part) row.Add(value);
            return row.ConvertAll(delegate(double value) { return Math.Round(value, 3); }).ToArray();
        });
    }

    public void Take(List<double[]> rows)
    {
        foreach (double[] row in rows)
        {
            if (row.Length != Row || all.Count >= 12 || Array.Exists(row, delegate(double value) { return double.IsNaN(value) || Math.Abs(value) > 100; }) || row[0] < 0 || row[1] < 0) continue;
            var look = new Look { Across = row[2], Size = row[3], Full = row[4], Pace = row[5] };
            for (int i = 0; i < 9; i++) look.Parts[i] = (float)row[6 + i];
            for (int i = 0; i < Look.Shades; i++) { look.Colors[i] = (float)row[15 + i]; look.Around[i] = (float)row[15 + Look.Shades + i]; }
            // It counts less than what this round shows, so that a few shots can change it.
            double less = Math.Min(1, 2.5 / Math.Max(0.01, row[0] + row[1]));
            all.Add(new Known { Look = look, Right = row[0] * less, Wrong = row[1] * less, Old = true });
            Hits += row[0] * less;
        }
    }
    private const int Row = 15 + 2 * Look.Shades;

    // Whether what a shot did fits the earlier round. Another level or other figures: then all of it is forgotten at once.
    private int fits, against;
    public bool Unproved { get { return fits == 0 && all.Exists(delegate(Known one) { return one.Old; }); } }
    public void Prove(Look look, bool hit)
    {
        if (!all.Exists(delegate(Known one) { return one.Old; })) return;
        double worth = Worth(look, true);
        if (hit && worth > 0.3) { fits++; against = Math.Max(0, against - 1); }
        // A hit on what looks like nothing that was hit before says a little, and one on what never was a target says it clearly.
        else if (hit || worth > 0.4) against += hit && worth < -0.1 ? 3 : 1;
        if (against < 3 + Math.Min(3, fits)) return;
        all.RemoveAll(delegate(Known one) { return one.Old; });
        Hits = 0;
        foreach (Known one in all) Hits += one.Right;
    }

    public double Worth(Look look, bool old = false)
    {
        double right = 0, wrong = 0;
        foreach (Known one in all) if (!old || one.Old) { double like = Math.Exp(-Sharp * one.Look.From(look)); right += one.Right * like; wrong += one.Wrong * like; }
        return (right - wrong) / (right + wrong + 1);
    }
}
