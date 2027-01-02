using System;
using System.Collections.Generic;
using System.Globalization;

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
        // How well it follows the keys, when it could be the own figure
        public double Follows;
        public double OwnX, OwnY;
        // How far the view had turned up or down when it was seen last
        public double TurnY;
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
    private int next = 1, current, astray, strayOf;
    private double strayAt, surelyAt;
    private bool doubted;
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
        if (way == Way.Camera && wide > 0) { focal = middle * Math.Max(0.5, Math.Min(4, wide)); wideKnown = true; }
        if (way == Way.Camera) { this.gainX = gainX; this.gainY = gainY; }
        else { this.gainX = this.gainY = 1; trust = 1; }
        if (lag > 0) this.lag = lag;
        lagFirst = this.lag;
        if (way == Way.Camera) { knownX = this.gainX; knownY = this.gainY; checkX = checkY = knownX != 0; }
        turns.Add(new Turned { At = -1e9 });
    }

    // How far the view had turned in a picture that came on the screen then, in points
    public void TurnedThen(double shown, out double x, out double y)
    {
        Turned then = TurnedAt(shown - lag);
        x = then.X * (knownX != 0 ? knownX : gainX); y = then.Y * (knownX != 0 ? knownY : gainY);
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
    private double checkAt = -1, checkBlank;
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
        if (things.Count == 0) checkBlank = checkAt;
        double was = checkAt, wasX = Math.Abs(checkDx * gainX), wasY = Math.Abs(checkDy * gainY), x, y;
        if (Went(things, shown, -checkDx * gainX, -checkDy * gainY))
        {
            checkAt = -1;
            // When it showed is the delay of this round, whatever it was in an earlier one. After a picture in which nothing could be seen, nobody knows when that was.
            if (checkBlank != was && Math.Abs(shown - was - lag) > Math.Max(every, looked) * 1.5 + 4) { lag = lagFirst = Math.Max(8, Math.Min(200, shown - was - Math.Max(every, looked) / 2)); taken = TurnedAt(shown - lag); }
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
        // How long it takes from one look to the next. Learned objects take much longer than a picture of the game.
        if (shown - lastShown < 700) { looked += (looks < 10 ? 1.0 / (looks + 1) : 0.1) * (shown - lastShown - looked); looks++; }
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
            // Which way is up counts from when this one was seen last, because a blurred picture in between may have shown nothing.
            double sinceY = then.Y - track.TurnY;
            track.TurnY = then.Y;
            if (checkY && !cut && !grew && !odd && track.Seen > 2 && sinceY != 0) { wentY -= sinceY * gainY * (AngleY(thing.X, thing.Y) - AngleY(track.RawX, track.RawY)); sentUp += sinceY * gainY * sinceY * gainY; }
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
            tracks.Add(new Track { Id = next++, Kind = thing.Kind, Guessed = thing.Guessed, BarW = thing.BarW, X = AngleX(thing.X) / gainX + then.X, Y = AngleY(thing.X, thing.Y) / gainY + then.Y, W = thing.W, H = thing.H, At = shown, Born = shown, TurnY = then.Y, First = Joined(thing, tracks, then) ? 0 : way == Way.Camera ? Math.Sqrt(thing.X * thing.X + thing.Y * thing.Y) : 1e9, Seen = 1, RawX = thing.X, RawY = thing.Y, Off = 1e9, FirstX = thing.X, FirstY = thing.Y, Look = thing.Look == null ? null : thing.Look.Copy() });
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
        // In a blurred picture right after a long turn nothing can be seen. So it only counts when the next one does not show it either.
        // The view that was known from before was wrong. What was measured in its place in a hurry can be wrong as well: when it never fits for
        // a while, it is measured once more.
        if (trust > 0) surelyAt = shown;
        else if (Misled && !doubted && surelyAt > 0 && shown - surelyAt > 1500) { doubted = true; surelyAt = lastShown = shown; Forget(); return; }
        Track strayed = ById(strayOf);
        if (strayOf != 0 && (strayed == null || strayed.At > strayAt || proved)) strayOf = 0;
        else if (strayOf != 0 && shown - strayAt > 0.8 * looked) { strayOf = 0; if (++astray >= 2) { lastShown = shown; Forget(); return; } }
        if (way == Way.Camera && !proved && turned > 60)
        {
            Track goal = tracks.Find(delegate(Track one) { return one.Id == current; });
            if (goal != null && goal.Seen > 2)
            {
                double x = (goal.X + goal.VX * (shown - goal.At) - then.X) * gainX, y = (goal.Y + goal.VY * (shown - goal.At) - then.Y) * gainY;
                if (goal.At != shown && Math.Abs(x) < focal * 0.6 && Math.Abs(y) < focal * 0.4) { strayOf = goal.Id; strayAt = shown; }
            }
        }
        Learn(then, shown);
        for (int i = tracks.Count - 1; i >= 0; i--)
        {
            Track track = tracks[i];
            double gone = shown - track.At;
            if (gone <= (track.Seen < 3 ? 40 : Math.Max(160, 1.6 * looked))) continue;
            if (Vanished(track, things, then, gone)) { Praise(track, 1); seenOnce.RemoveAll(delegate(Once one) { return one.Id == track.Id; }); }
            Settle(track, true);
            tracks.RemoveAt(i);
            if (track.Kind == 0 && !Joined(track, things)) Doubt(track, then, shown);
        }
        foreach (Track track in tracks) if (track.At == shown && track.Shots > 0 && shown - track.ShotAt >= Rest) Settle(track, false);
        foreach (Track track in tracks) if (track.At == shown && track.Look != null && track.Kind == 0) { track.Look.Pace = PaceOf(track); track.Worth = memory.Worth(track.Look); }
        Mine(shown, shown - lastShown);
        if (way == Way.Camera) Remember(then, shown, turned);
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
        focal = best; wideKnown = true;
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
    private double Proof(double now) { return Math.Max(0, Math.Min(1, (Flickers(now) - 0.4) * 3)) * (brief * 1.1 + 10); }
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
        double least = 1e18, ring = Style.Field >= 1 ? 1e18 : Style.Field * middle, proof = Proof(now);
        // What looks like nothing that was ever hit is left alone while there may be something better, and tried again after a while.
        bool good = tracks.Exists(delegate(Track one) { return one.Kind == 0 && now - one.At < Lasts + lag && !Doubtful(one); });
        if (good || goodAt < 0) goodAt = now;
        // What is only known from an earlier round is believed for a shorter time.
        bool any = now - goodAt >= (memory.Unproved ? 1000 : 4000);
        foreach (Track track in tracks)
        {
            if (track.Kind != 0 || track.Seen < 2 || now - track.At > Lasts + lag) continue;
            // It may be hit already, and the screen does not show that yet.
            if (fire == Fire.Tap && (now - track.ShotAt < Rest || track.Shots > 0)) continue;
            double x = (track.X + track.VX * (now - track.At) - atX) * gainX, y = (track.Y + track.VY * (now - track.At) - atY) * gainY;
            double far = Math.Sqrt(x * x + y * y);
            bool doubtful = Doubtful(track);
            if (doubtful && !any) continue;
            // The figure comes before its bar, as long as shots on it do something or nobody knows, and unless the bar proved to be what counts.
            Track figure = ById(track.Owner);
            if (figure != null && now - figure.At < Lasts + lag && !Doubtful(figure) && (figure.Worth > -0.2 || track.Worth < 0.3 && (partsTried || figure.Worth > -0.35))) continue;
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
        paceX = paceY = 0;
        aimedX = track.X; aimedY = track.Y; aimedAt = track.Shots > 0 ? -1e9 : now;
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
            if (track.Seen < 3) { aimedAt = -1e9; Found(track, now, true); }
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

    // When nothing is in view any more, for example because the view ended up at the sky or the floor: first to where another target was seen,
    // then back to where the last one was, then once around, then level again and around at other heights. After each time around it walks a
    // little where it can, because from the same place the same things are seen again.
    private double emptyAt = -1, knownX, knownY, foundAt = -1, homeX, homeY, soughtAt = -1e9, stayUntil, restX, restY, paceX, paceY;
    private int seek, away = 1;
    public bool Known { get { return knownX != 0; } }
    public bool Unsure { get { return knownX != 0 && gainX == 0; } }
    public bool Searching { get { return seek > 1 && current == 0 && gainX != 0 || gainX == 0 && feltAt > 0 && lastShown - feltAt < 60; } }
    public int Refound;
    public double TurnedX { get { return sentX * (knownX != 0 ? knownX : gainX); } }
    public double TurnedY { get { return sentY * (knownX != 0 ? knownY : gainY); } }

    private void Found(Track track, double now, bool shot = false)
    {
        // Only what stays for a moment says where targets are, and ends the looking around. What was worth a shot does too.
        if (track.Seen < 3 && !shot) return;
        if (seek > 1) { Refound++; Turnable(); }
        if (seek > 1 || hinted) hintsFailed = hinted && !recalled ? 0 : Math.Max(0, hintsFailed - 1);
        if (hinted && marked) marks = Math.Min(3, marks + 1);
        hinted = circling = false; circled = leg = legs = 0; pause = 1000; pausedUntil = -1e9; dull.Clear();
        if (track.Id != placed)
        {
            placed = track.Id;
            // The third number is how long nothing was there before. What was only found by looking around says nothing about that.
            Keep(places, new[] { track.X, track.Y, seek > 1 ? 0 : Math.Min(5000, now - foundAt) }, 12);
        }
        // The time spent looking around does not count as aiming that never arrives.
        if (seek > 0) lastBad = now;
        seek = 0; restX = restY = paceX = paceY = 0; foundAt = now; fetched = false;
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
        // Once fast enough to get around with a slow mouse, it begins slowly again: with a quick mouse, everything went by as a blur.
        double since = now - emptyAt - (met ? Lost : Unseen), pace = Math.Min(3, 0.2 * Math.Pow(2, since % 9000 / 1500));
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

    // What was seen in which direction of the world, also after it left the picture. VX and VY: where it went then. Gone: how often it was not
    // there although the view was on it.
    private sealed class Once { public int Id, Gone; public double X, Y, VX, VY, At, W, H; }
    private readonly List<Once> seenOnce = new List<Once>();
    private const double Forgets = 15000;
    private double looked = 16;
    private int looks;
    // How long something counts as there after the last look at it
    private double Lasts { get { return Math.Max(120, 1.6 * looked); } }

    private void Remember(Turned then, double shown, double turned)
    {
        foreach (Track track in tracks)
        {
            if (track.At != shown || track.Kind != 0 || track.Seen < 3 || track.Owner != 0 || track.Guessed || Doubtful(track) || track.Wasted >= Math.Max(4, tough + 3)) continue;
            Once known = seenOnce.Find(delegate(Once one) { return one.Id == track.Id; });
            if (known == null)
            {
                // The same one can come back as a new one.
                seenOnce.RemoveAll(delegate(Once one) { return shown > one.At && Math.Abs(Short(track.X - one.X) * gainX) + Math.Abs((track.Y - one.Y) * gainY) < 2 * Math.Max(one.W, one.H) + Math.Min(300, 0.15 * (shown - one.At)); });
                if (seenOnce.Count >= 12) seenOnce.RemoveAt(0);
                seenOnce.Add(known = new Once { Id = track.Id });
            }
            known.X = track.X; known.Y = track.Y; known.VX = track.VX; known.VY = track.VY; known.At = shown; known.W = track.W; known.H = track.H; known.Gone = 0;
        }
        for (int i = seenOnce.Count - 1; i >= 0; i--)
        {
            Once one = seenOnce[i];
            double age = shown - one.At, x = Short(Goes(one.X, one.VX, age) - then.X) * gainX, y = (Goes(one.Y, one.VY, age) - then.Y) * gainY;
            if (age > Forgets) { seenOnce.RemoveAt(i); continue; }
            if (age < Lasts || turned > 30) continue;
            if (Math.Abs(x) < AngleX(middle) * 0.8 && Math.Abs(y) < (High > 0 ? AngleY(0, High / 2) : focal * 0.5) * 0.8 && ++one.Gone > 2) seenOnce.RemoveAt(i);
        }
    }

    // It goes on for a while as it went, but nobody knows for how long.
    private static double Goes(double from, double speed, double age) { return from + speed * 1500 * (1 - Math.Exp(-age / 1500)); }

    // A whole turn of the view, in steps of the mouse, and a way to turn taken the shorter way around
    private double Circle { get { return 2 * Math.PI * focal / Math.Abs(gainX); } }
    private double Short(double way) { double circle = Circle; return way - circle * Math.Round(way / circle); }
    // How much of the circle is in the picture
    private double InPicture { get { return 2 * Math.Atan(middle / focal); } }

    // Something may have been there for one look. hinted: it stops, turns back to it, and waits for a few looks. Without that, a target that goes by
    // while the view turns is never there long enough to count. recalled: it was seen earlier, and is looked for where it was. dull: what
    // turned out to be nothing. hintsFailed: how often that was so in a row. Then a single look is not enough any more.
    private bool hinted, recalled;
    private double hintX, hintY, hintRestX, hintRestY, hintThere = -1, hintUntil;
    private int hintsFailed;
    private readonly List<double[]> dull = new List<double[]>();

    private void Hint(double x, double y, bool known, double now)
    {
        hinted = true; marked = false; recalled = known; hintX = x; hintY = y; hintRestX = x - sentX; hintRestY = y - sentY; hintThere = -1; hintUntil = now + 4000;
    }

    private bool Dull(double x, double y, double near) { return dull.Exists(delegate(double[] one) { return Math.Abs(Short(one[0] - x) * gainX) + Math.Abs((one[1] - y) * gainY) < near; }); }

    // What it turned to last, before that was there long enough to count
    private double aimedX, aimedY, aimedAt = -1e9;
    private void Glimpse(double now)
    {
        dull.RemoveAll(delegate(double[] one) { return now - one[2] > 8000; });
        // It turned there at once, and the picture right after such a turn is often too blurred to show anything.
        if (now - aimedAt < Lasts + lag + 60 && !Dull(aimedX, aimedY, 60)) { Hint(aimedX, aimedY, false, now); aimedAt = -1e9; return; }
        foreach (Track track in tracks)
        {
            if (track.Kind != 0 || track.At != lastShown || now - track.At > Lasts + lag || track.Owner != 0 || track.Seen < 2 && hintsFailed >= 3 || Doubtful(track)) continue;
            if (Dull(track.X, track.Y, 30 + Math.Max(track.W, track.H))) continue;
            Hint(track.X, track.Y, false, now);
            return;
        }
    }

    // The best one of those that were seen before: near, and not long ago.
    private bool Recall(double now)
    {
        Once best = null;
        double least = 1e18, toX = 0, toY = 0;
        foreach (Once one in seenOnce)
        {
            double age = now - one.At, x = Short(Goes(one.X, one.VX, age) - sentX), y = Goes(one.Y, one.VY, age) - sentY;
            if (age < Lasts + lag) continue;
            // Where things come and go that are no targets, it does not turn away at once for something out of view.
            if (Style.Field < 1 && now - foundAt < 1500 && Flickers(now) > 0.4 && Math.Abs(x * gainX) > 1.2 * middle) continue;
            double cost = Math.Abs(x) / (Circle / 2) + age / 6000;
            if (cost < least) { least = cost; best = one; toX = x; toY = y; }
        }
        if (best == null) return false;
        seenOnce.Remove(best);
        // When it is not there any more, it most likely went on to the same side.
        away = toX * gainX >= 0 ? 1 : -1;
        Hint(sentX + toX, sentY + toY, true, now);
        return true;
    }

    private Act Checkup(double now, double passed, double quarter)
    {
        var act = new Act();
        double offX = Math.Abs((hintX - sentX) * gainX), offY = Math.Abs((hintY - sentY) * gainY), high = High > 0 ? High : focal;
        bool there = offX < (recalled ? 0.2 : 0.5) * Math.Min(middle, focal) && offY < 0.25 * high;
        act.Dx = Part(ref hintRestX, ref paceX, quarter / Math.Abs(gainX), passed, there, 1);
        act.Dy = Part(ref hintRestY, ref paceY, quarter / Math.Abs(gainY), passed, there, 1);
        act.Move = act.Dx != 0 || act.Dy != 0;
        Turn(act.Dx, act.Dy, now);
        if (!there || paceX != 0 || paceY != 0) hintThere = -1; else if (hintThere < 0) hintThere = now;
        bool still = hintThere >= 0 && now - hintThere > lag + 3.5 * looked + 50 + Proof(now);
        // As long as something is there, it gets the time to prove itself.
        if (still && now - hintThere < 1500 && tracks.Exists(delegate(Track one) { return one.Kind == 0 && one.Seen > 1 && now - one.At < Lasts && Math.Abs((one.X - hintX) * gainX) + Math.Abs((one.Y - hintY) * gainY) < 60 + 2 * Math.Max(one.W, one.H) && !Doubtful(one); })) still = false;
        if (!still && now < hintUntil) return act;
        if (marked) marks = Math.Max(-3, marks - 1);
        // It went further on that side, so it goes on from here and not from where the last one was.
        if (recalled && !Ahead && seek == 0) { seek = 1; stayUntil = 0; }
        if (!recalled) { dull.Add(new[] { hintX, hintY, now }); hintsFailed++; }
        hinted = false;
        return act;
    }

    // How fast the view may turn so that what goes by is still noticed, as a part of the usual speed. Blurred pictures, small targets, and slow looks
    // need a slower turn, and no measure of the picture says how slow. So it is learned: what was only found the second time around was
    // missed before. What is found at once makes it a little faster again, and less so the more often that was too fast.
    private double sweep = 0.9, sweepNow = 0.9;
    private int missed;
    public double[] KeepTurns() { return new[] { Math.Round(sweep, 3), missed, hintsFailed, marks }; }
    public void TakeTurns(double[] kept) { if (kept.Length != 4 || Array.Exists(kept, double.IsNaN)) return; sweep = Math.Max(Slowest, Math.Min(1, kept[0])); missed = (int)Math.Max(0, Math.Min(20, kept[1])); hintsFailed = (int)Math.Max(0, Math.Min(3, kept[2])); marks = (int)Math.Max(-3, Math.Min(3, kept[3])); }
    private const double Slowest = 0.1;
    private void Turnable()
    {
        if (circled == 0) { if (circling) sweep = Math.Min(1, sweep * (1 + 0.05 / (1 + missed))); }
        // After a walk it can have come into view only now.
        else if (legs > 0) sweep = Math.Max(Slowest, sweep * 0.93);
        else if (sweepNow < sweep) { missed++; sweep = Math.Max(Slowest, Math.Min(sweep * 0.85, sweepNow * 1.1)); }
    }

    // What the picture looked like from left to right when it began to turn around, and how it was least like that since. When it looks the same
    // again, the view went around once, and that tells how wide it is. Nothing else does while nothing is in view.
    private bool wideKnown, unclosed;
    private double[] firstLine;
    private double firstAt, leastAlike, closedAt, closedBest;
    private int closedTimes;
    private readonly List<double> closed = new List<double>();
    public bool Turning { get { return circling && !hinted && !wideKnown && !unclosed; } }
    public void Surround(double[] line, double shown)
    {
        double at = TurnedAt(shown - lag).X;
        if (firstLine == null) { if (Spread(line) > 4) { firstLine = line; closed.Clear(); closedTimes = 0; firstAt = at; leastAlike = 1; } return; }
        double went = (at - firstAt) * gainX, per = 2 * middle / line.Length;
        int most = line.Length / 8, shift = 0;
        double best = -1;
        for (int step = -most; step <= most; step++) { double alike = AlikeAt(firstLine, line, step); if (alike > best) { best = alike; shift = step; } }
        double circle = Math.Abs(went) - Math.Sign(went) * shift * per;
        if (Math.Abs(went) < 1.2 * middle) return;
        leastAlike = Math.Min(leastAlike, best);
        // Other places can look a little like it. The right one is very much like it, and stays so while the view goes on.
        bool again = Math.Abs(circle - closedAt) < 0.03 * circle;
        closedTimes = best < 0.88 || leastAlike > 0.7 || Math.Abs(shift) == most ? 0 : again ? closedTimes + 1 : 1;
        closedBest = closedTimes > 1 ? Math.Max(closedBest, best) : best;
        closedAt = circle;
        if (best > 0.85 && leastAlike <= 0.7 && Math.Abs(shift) < most) closed.Add(circle);
        if (closedTimes < 2 || closedBest < 0.96) return;
        // The first time it came by there, there may have been only one look at it.
        if (closed.Exists(delegate(double one) { return Math.Abs(one * 2 - circle) < 0.06 * circle; })) circle /= 2;
        double wide = circle / 2 / Math.PI;
        if (wide < middle * 0.35 || wide > middle * 4) return;
        focal = wide; wideKnown = true;
        endX = sentX; restX = 0;
    }
    private static double Spread(double[] line) { double mean = 0, off = 0; foreach (double one in line) mean += one / line.Length; foreach (double one in line) off += Math.Abs(one - mean) / line.Length; return off; }
    private static double AlikeAt(double[] one, double[] other, int step)
    {
        double a = 0, b = 0, aa = 0, bb = 0, ab = 0;
        int count = 0;
        for (int i = Math.Max(0, -step); i < other.Length && i + step < one.Length; i++, count++) { double x = one[i + step], y = other[i]; a += x; b += y; aa += x * x; bb += y * y; ab += x * y; }
        double both = (aa - a * a / count) * (bb - b * b / count);
        return both <= 0 ? 0 : (ab - a * b / count) / Math.Sqrt(both);
    }

    // Somebody hurt the own figure. mark: the direction that the screen showed for it, in radians to the right, where it showed one.
    private double struckAt = -1e9;
    // Whether it looks where a mark pointed, and how often somebody was there, less how often nobody was. What only looks like such a mark is soon ignored.
    private bool marked;
    private int marks;
    public void Struck(double now, double? mark = null)
    {
        if (way != Way.Camera || gainX == 0) return;
        struckAt = now;
        // Whoever is fought stays the one that is fought.
        if (current != 0) return;
        if (leg == 2) Block(now);
        if (mark == null || marks <= -2 || hinted) return;
        away = mark.Value >= 0 ? 1 : -1;
        Hint(sentX + mark.Value * focal / gainX, sentY, true, now);
        marked = true;
    }

    // Walking on after a look all around. MayWalk: there is a key for it, and it makes sense in this game. Onward: it should walk now.
    public bool MayWalk;
    public bool Onward { get { return leg == 2 && current == 0 && !hinted && gainX != 0; } }
    private int leg, legs, circled;
    private double legUntil, walkedX = double.NaN, pause = 1000, pausedUntil = -1e9, endX, endY;
    private bool circling;
    // Directions in which something was in the way, and until when that counts
    private readonly List<double[]> walls = new List<double[]>();
    public void Blocked(double now) { if (way == Way.Camera && gainX != 0) Block(now); }
    private void Block(double now)
    {
        walls.Add(new[] { sentX, now + 12000 });
        if (walls.Count > 12) walls.RemoveAt(0);
        if (leg == 2) { leg = 1; endX = OpenWay(now); endY = sentY; restX = endX - sentX; restY = 0; }
    }
    // Where to walk: rather ahead than behind, not into what was in the way, and not back to where it came from.
    private double OpenWay(double now)
    {
        double circle = Circle, least = 1e18, best = sentX;
        walls.RemoveAll(delegate(double[] one) { return now > one[1]; });
        for (int i = -3; i <= 4; i++)
        {
            double to = sentX + i * circle / 8, cost = Math.Abs(i) * 0.1;
            foreach (double[] wall in walls) { double off = Math.Abs(Short(to - wall[0])) / circle; if (off < 0.17) cost += 3 * (1 - off / 0.2); }
            if (!double.IsNaN(walkedX) && Math.Abs(Short(to - walkedX)) > circle * 0.35) cost += 0.8;
            if (cost < least) { least = cost; best = to; }
        }
        return best;
    }

    // A thing to walk to while there is nobody to go for. px: where it is in the picture, in points to the right of the middle. until: how long that counts.
    private double fetchX, fetchRest, fetchUntil = -1e9, fetchedAt = -1e9;
    private bool fetched;
    public void Fetch(double px, double shown, double until)
    {
        if (way != Way.Camera || gainX == 0) return;
        Turned then = TurnedAt(shown - lag);
        fetchX = AngleX(px) / gainX + then.X; fetchRest = fetchX - sentX; fetchUntil = until;
    }
    public void FetchOn(double until) { if (fetchUntil > -1e8) fetchUntil = Math.Max(fetchUntil, until); }
    public void FetchNot() { fetchUntil = -1e9; }
    // Whether it should walk ahead to such a thing now: it is in front of it.
    public bool Fetching { get { return current == 0 && !hinted && gainX != 0 && !looksBack && fetchedAt >= 0 && fetchedAt == soughtAt && Math.Abs((fetchX - sentX) * gainX) < focal * 0.4; } }

    // In which directions things lie that it may fetch, as for targets that were seen. X: where, At: when it was seen last, Gone: how often it was not there
    // although the view was on it. So after a fight it goes to them first, and does not have to find them again.
    private sealed class Lying { public double X, At; public int Gone; }
    private readonly List<Lying> lying = new List<Lying>();
    private double lookedFrom = -1e9;
    private bool looksBack;
    // px: all of them that are in the picture now, in points to the right of the middle.
    public void Lie(List<double> px, double shown)
    {
        if (way != Way.Camera || gainX == 0) return;
        Turned then = TurnedAt(shown - lag);
        double near = 0.12 * focal;
        foreach (double one in px)
        {
            double to = AngleX(one) / gainX + then.X;
            Lying known = lying.Find(delegate(Lying other) { return Math.Abs(Short(other.X - to) * gainX) < near; });
            if (known == null) { if (lying.Count >= 12) lying.RemoveAt(0); lying.Add(known = new Lying()); }
            known.X = to; known.At = shown; known.Gone = 0;
        }
        lying.RemoveAll(delegate(Lying one) { return shown - one.At > Forgets || one.At < shown && Math.Abs(Short(one.X - then.X) * gainX) < AngleX(middle) * 0.7 && ++one.Gone > 3; });
    }
    public void LieNot() { lying.Clear(); }

    // Turns to the nearest one that is not in view. Once it is seen, Fetch goes on.
    private bool LookBack(double now)
    {
        Lying best = null;
        foreach (Lying one in lying) if (now - one.At < Forgets && (best == null || Math.Abs(Short(one.X - sentX)) < Math.Abs(Short(best.X - sentX)))) best = one;
        if (best == null) return false;
        if (!looksBack) { looksBack = true; lookedFrom = now; }
        // It is not there any more, or something is in front of it.
        if (now - lookedFrom > 2500) { lying.Remove(best); looksBack = false; return false; }
        fetchRest = Short(best.X - sentX); fetchX = sentX + fetchRest;
        return true;
    }

    private Act Search(double now)
    {
        var act = new Act();
        bool hurt = now - struckAt < 5000 && struckAt > foundAt - 300;
        bool fetch = now < fetchUntil && MayWalk && !hurt && (foundAt < 0 || now - foundAt > 400);
        if (fetch) looksBack = false;
        else if (lying.Count > 0 && MayWalk && !hurt && !hinted && foundAt >= 0 && now - foundAt > 400) fetch = LookBack(now);
        else looksBack = false;
        // Nothing was there yet. A round can begin with a countdown, so it waits longer the first time.
        if (foundAt < 0 && !fetch && !fetched) { if (startedAt < 0) startedAt = now; if (!hurt && (Ahead || now - startedAt < Math.Max(Unseen, Style.Patience))) return act; foundAt = startedAt; homeX = sentX; homeY = sentY; }
        double passed = now - soughtAt, quarter = focal * Math.PI / 2;
        soughtAt = now;
        // It did something else meanwhile, such as following something that was no target. The end of the turn stays where it was.
        // A turn that was interrupted begins anew, and never makes up for lost time with a jump.
        if (passed > 20 && passed <= 100) passed = 20;
        if (passed > 100 || !hinted && (restX != 0 || restY != 0) && Math.Abs(endX - sentX - restX) + Math.Abs(endY - sentY - restY) > 2) { if (passed > 100) passed = paceX = paceY = 0; restX = restX == 0 ? 0 : endX - sentX; restY = restY == 0 ? 0 : endY - sentY; }
        // Hurt by somebody who is not in view: no waiting, and not back to where the last one was.
        bool behind = hurt && seek <= 1 && now - foundAt > 300;
        if (behind) { seek = 1; restX = restY = stayUntil = 0; }
        bool idle = restX == 0 && restY == 0;
        // What is in view right now comes first, also before it was there long enough to count.
        if (!hinted && idle && !circling && leg == 0 && seek <= 1 && now - foundAt > 2 * lag + 60 && !tracks.Exists(delegate(Track one) { return one.Kind == 0 && one.At == lastShown && now - one.At < Lasts && !Doubtful(one); })) Recall(now);
        if (!hinted && (!idle || fetch)) Glimpse(now);
        if (hinted)
        {
            act = Checkup(now, passed, quarter);
            if (!hinted) { restX = idle ? 0 : endX - sentX; restY = idle ? 0 : endY - sentY; }
            return act;
        }
        if (fetch)
        {
            if (!fetched) paceX = paceY = 0;
            fetched = true; fetchedAt = now;
            // A few points beside the middle do not matter for walking, and a view that always turns a little shows less.
            if (Math.Abs(fetchRest * gainX) > focal * 0.03 || paceX != 0) act.Dx = Part(ref fetchRest, ref paceX, quarter / Math.Abs(gainX), passed, false, 0.8);
            act.Move = act.Dx != 0;
            Turn(act.Dx, 0, now);
            return act;
        }
        // From the place where it is now, everything is in another direction.
        if (fetched) { if (foundAt < 0) foundAt = now; fetched = circling = false; restX = restY = paceX = paceY = 0; leg = circled = 0; legs = Math.Max(1, legs); seek = 1; stayUntil = 0; seenOnce.Clear(); dull.Clear(); lying.RemoveAll(delegate(Lying one) { return now - one.At > 1500; }); return act; }
        if (!behind && (now - foundAt < Style.Patience || seek == 1 && idle && (Ahead || now < stayUntil) || idle && now < pausedUntil && !hurt)) return act;
        if (leg == 2) { if (now < legUntil) return act; leg = 0; }
        if (idle)
        {
            bool around = seek >= 2;
            if (circling)
            {
                circling = false; circled++;
                if (firstLine != null && !wideKnown) unclosed = true;
                if (MayWalk) { leg = 1; endX = OpenWay(now); endY = sentY; restX = endX - sentX; restY = 0; if (Math.Abs(restX) < 1) restX = 0; }
            }
            // How far the view turns was only measured in this round, and never showed to be right. If it turns much further, it flew past everything, so that is measured anew.
            if (around && measured && !proved && trust < 0.5 && met) { seek = leg = 0; knownX = knownY = 0; gainX = 0; stage = 0; early = null; tracks.Clear(); probe = 30; emptyAt = now - Lost; return act; }
            if (leg == 1 && restX == 0)
            {
                leg = 2; legs++; walkedX = sentX; legUntil = now + Math.Min(3500, 1000 + 500 * legs);
                // From another place everything is in another direction.
                seenOnce.Clear(); dull.Clear(); lying.Clear();
                return act;
            }
        }
        if (restX == 0 && restY == 0)
        {
            // Once all around at all heights without anything: it looks ahead for a while, longer each time, and then from the beginning.
            if (seek > Turns.Count) { seek = 0; if (!MayWalk) { pausedUntil = now + pause + 500; pause = Math.Min(4000, pause * 2); } }
            if (seek == 0)
            {
                stayUntil = now + FromHere();
                restX = Short(homeX - sentX); restY = homeY - sentY;
                if (legs > 0 || Math.Abs(restX * gainX) + Math.Abs(restY * gainY) < 30) restX = restY = 0;
                seek++;
            }
            else
            {
                // After the first walk the height of the view is still right.
                double[] turn = MayWalk && circled == 1 ? Turns[0] : Turns[seek - 1];
                if (turn[0] != 0)
                {
                    circling = true; firstLine = null;
                    // What is in the picture at the beginning and at the end does not have to be turned over. Only the width of the view has to be known for that.
                    double whole = wideKnown ? 2 * Math.PI - 0.75 * InPicture : 2 * Math.PI * (unclosed ? 1.05 : 2.3);
                    // Each time the other way around: what was just behind the end of the last turn then comes first.
                    restX = (circled % 2 == 1 ? -away : away) * whole * focal / gainX;
                    // What was not found the first time around may only have gone by too fast.
                    sweepNow = Math.Max(Slowest, sweep * Math.Pow(0.55, circled));
                }
                restY = turn[1] * quarter / Math.Abs(gainY);
                if (!(MayWalk && circled == 1)) seek++;
            }
            endX = sentX + restX; endY = sentY + restY;
        }
        // Without anything to recognize the beginning by, once around is enough.
        if (circling && !wideKnown && !unclosed && firstLine == null && Math.Abs(restX) < (2.3 - 1.05) * 2 * Math.PI * focal / Math.Abs(gainX)) restX = 0;
        // Everything around has to be in several looks.
        double part = circling ? Math.Min(wideKnown || unclosed || firstLine == null ? sweepNow : Math.Min(0.6, sweepNow), InPicture / (4.5 * looked) / (Math.PI / 2 / QuarterTime)) : 1;
        act.Dx = Part(ref restX, ref paceX, quarter / Math.Abs(gainX), passed, false, part);
        act.Dy = Part(ref restY, ref paceY, quarter / Math.Abs(gainY), passed, false, 1);
        act.Move = act.Dx != 0 || act.Dy != 0;
        Turn(act.Dx, act.Dy, now);
        return act;
    }

    // It turns the way a hand would: evenly, a little with every call, and slower at both ends. A jump looks choppy, and what is in
    // between is never seen. quarter: the steps of the mouse for a quarter of a circle. slow: comes to rest. pace: to the right or down.
    // part: of the usual speed.
    private const double QuarterTime = 300, SpeedUp = 100;
    private static int Part(ref double rest, ref double pace, double quarter, double passed, bool slow, double part)
    {
        double full = quarter / QuarterTime, gain = full / SpeedUp, left = Math.Abs(rest);
        full *= part;
        if (left < 1) { rest = pace = 0; return 0; }
        double wanted = slow ? 0 : Math.Sign(rest) * Math.Min(full, Math.Sqrt(2 * gain * left));
        // To come to rest or to turn back takes less time than to get going.
        double change = gain * passed * (pace * wanted < 0 || Math.Abs(wanted) < Math.Abs(pace) ? 3 : 1);
        pace = pace < wanted ? Math.Min(wanted, pace + change) : Math.Max(wanted, pace - change);
        double before = Math.Truncate(rest), step = pace * passed;
        if (step * rest > 0 && Math.Abs(step) > left) step = rest;
        rest -= step;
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
        // Of several that could be the own figure, the one that follows the keys comes first.
        int mine = kind == 2 ? found.FindIndex(delegate(Course one) { return one.Id == own; }) : -1;
        if (mine > 0) { Course one = found[mine]; found.RemoveAt(mine); found.Insert(0, one); }
        return found;
    }

    // Which of several is the own figure: the one that moves when keys are pressed, and where they say. own: its number. Keeping it matters as
    // much as finding it, because two that look alike take turns in being the larger one.
    private int own;
    private double ownX, ownY, ownAt = -1e9, ownFollows, toldAt = -1e9;
    private readonly List<KeyValuePair<double, Walker.Keys>> told = new List<KeyValuePair<double, Walker.Keys>>();

    // The keys that are down now
    public void Pressed(Walker.Keys keys, double now)
    {
        toldAt = now;
        if (told.Count > 0) { Walker.Keys last = told[told.Count - 1].Value; if (last.Left == keys.Left && last.Right == keys.Right && last.Up == keys.Up && last.Down == keys.Down) return; }
        told.Add(new KeyValuePair<double, Walker.Keys>(now, keys));
        if (told.Count > 60) told.RemoveAt(0);
    }

    private void Mine(double shown, double passed)
    {
        // A key shows a little later, and a figure needs a moment to get going.
        int now = told.FindLastIndex(delegate(KeyValuePair<double, Walker.Keys> one) { return one.Key <= shown - 20; });
        bool clear = shown - toldAt < 500 && now >= 0 && shown - told[now].Key > 130 && passed < 200;
        double keyX = 0, keyY = 0;
        if (clear) { Walker.Keys keys = told[now].Value; keyX = (keys.Right ? 1 : 0) - (keys.Left ? 1 : 0); keyY = (keys.Down ? 1 : 0) - (keys.Up ? 1 : 0); }
        bool held = keyX != 0 || keyY != 0;
        Track mine = ById(own), best = null;
        foreach (Track track in tracks)
        {
            if (track.Kind != 2 || track.At != shown) continue;
            if (clear && track.Seen > 5)
            {
                double pace = Math.Sqrt(track.VX * track.VX + track.VY * track.VY), score = 0;
                bool moves = pace > Math.Max(track.W, track.H) * 0.0008;
                // One that turns does not go where the key says, but it still only goes while keys are down.
                if (held && moves) score = 0.3 + (track.VX * keyX + track.VY * keyY) / pace / Math.Sqrt(keyX * keyX + keyY * keyY);
                else if (held) score = -0.4;
                else if (moves) score = -0.6;
                track.Follows = track.Follows * Math.Exp(-passed / 4000) + score * passed / 100;
            }
            if (best == null || track.Follows > best.Follows) best = track;
        }
        if (best == null) return;
        // It was out of sight for a moment: what comes up where it was is most likely the same one.
        if (mine == null && shown - ownAt < 1500)
        {
            Track back = null;
            double near = 1e18;
            foreach (Track track in tracks)
            {
                double far = Math.Abs(track.RawX - ownX) + Math.Abs(track.RawY - ownY);
                if (track.Kind == 2 && track.At == shown && shown - track.Born < 200 && far < near && far < 1.5 * Math.Max(track.W, track.H) + (shown - ownAt) * 0.4) { near = far; back = track; }
            }
            if (back != null) { mine = back; back.Follows = Math.Max(back.Follows, ownFollows * 0.7); }
            // The others only take its place at once when they follow the keys themselves.
            else if (best.Follows < 1) return;
        }
        if (mine == null)
        {
            mine = best;
            foreach (Track track in tracks) if (track.Kind == 2 && track.At == shown && track.Seen > 1 && best.Follows - track.Follows < 1 && (mine.Seen < 2 || track.W * track.H > mine.W * mine.H)) mine = track;
        }
        else if (mine.At == shown)
        {
            if (best.Follows > mine.Follows + 2) mine = best;
            // A small patch beside a larger one that moves as it does is only a part of it.
            foreach (Track track in tracks) if (track.Kind == 2 && track.At == shown && track.W * track.H > 1.6 * mine.W * mine.H && track.Follows > mine.Follows - 1 && (track.Follows > -0.5 || mine.Follows < -0.5) && (Touch(track.RawX - mine.RawX, track.RawY - mine.RawY, track.W + mine.W, track.H + mine.H) || mine.Follows < 1)) mine = track;
        }
        own = mine.Id;
        if (mine.At == shown) { ownX = mine.RawX; ownY = mine.RawY; ownAt = shown; ownFollows = mine.Follows; }
    }
}

// Tells from the picture whether a figure that walks gets on, where the view turns with the mouse and nobody can say where the figure is. What the
// picture does while it walks freely and while it stands is measured in each game. When it does not get on, it tries what may help: a jump, a
// step to the side, or back first. What helped comes first the next time. Only gray points, turns, and times in milliseconds go in.
internal sealed class Headway
{
    public const int Columns = 64, Rows = 36;
    public const int Left = 1, Right = 2, Up = 4, Down = 8, Jump = 16;
    private const int Blocks = 6, Most = 60;
    private sealed class Picture { public byte[] Points; public double At, X, Y; }
    private readonly List<Picture> past = new List<Picture>();
    // Free: how much the picture changes while it walks forward or back, and sideways. Rest: while it stands. Seen: how many looks that is from.
    private readonly double[] free = new double[2], seen = new double[2];
    private double rest, rested, stillFor, lookedAt = -1e9, since = -1e9, slowest;
    private int ways;
    // Tried and helped: a jump, a step to the side, and back first
    private readonly double[] tried = new double[3], helped = new double[3];
    private int trying = -1, wanted, side = 1, failed, done;
    private double triedAt, checkFrom = -1, quietUntil = -1e9;
    private bool mute;
    private int shuts;

    // Stuck: how often it was. Freed: how often it got on again by what it did.
    public int Stuck { get; private set; }
    public int Freed { get; private set; }
    // Nothing helped here, so another direction is better.
    public bool Shut { get; private set; }
    // The last look said that it gets on, or that it does not. Null: nobody can tell.
    public bool? Moves { get; private set; }

    public double[] Keep() { var all = new List<double> { free[0], free[1], rest, seen[0], seen[1], rested }; all.AddRange(tried); all.AddRange(helped); return all.ConvertAll(delegate(double one) { return Math.Round(one, 2); }).ToArray(); }
    public void Take(double[] kept)
    {
        if (kept.Length != 12 || Array.Exists(kept, delegate(double one) { return double.IsNaN(one) || one < 0 || one > 1e6; })) return;
        free[0] = kept[0]; free[1] = kept[1]; rest = kept[2];
        // Another place can look different, so what is measured now soon counts more.
        seen[0] = Math.Min(15, kept[3]); seen[1] = Math.Min(15, kept[4]); rested = Math.Min(5, kept[5]);
        for (int i = 0; i < 3; i++) { double part = Math.Min(1, 8 / Math.Max(1, kept[6 + i])); tried[i] = kept[6 + i] * part; helped[i] = Math.Min(kept[9 + i], kept[6 + i]) * part; }
    }

    private static int Axis(int keys) { return (keys & (Up | Down)) != 0 ? 0 : 1; }
    private static int Only(int keys)
    {
        if ((keys & 3) == 3) keys &= ~3;
        if ((keys & 12) == 12) keys &= ~12;
        return keys & 15;
    }

    // The keys that are down now. A step to the side on the way ahead is still the way ahead.
    private void Press(int keys, double now)
    {
        keys = Only(keys);
        bool same = keys == ways || keys != 0 && ways != 0 && Axis(keys) == 0 && Axis(ways) == 0 && (keys & 12) == (ways & 12);
        ways = keys;
        if (!same) { since = now; stillFor = 0; Moves = null; }
    }

    // x and y: how far the view was turned until then, in points of a picture that is so wide and high.
    public void See(byte[] points, double x, double y, double width, double height, double now)
    {
        x *= Columns / width; y *= Rows / height;
        Picture before = null;
        foreach (Picture one in past) if (now - one.At >= 280 && now - one.At < 650 && one.At >= since + 180 && Math.Abs(x - one.X) < Columns * 0.12 && Math.Abs(y - one.Y) < Rows * 0.12) before = one;
        double passed = Math.Min(150, now - lookedAt);
        lookedAt = now;
        past.Add(new Picture { Points = points, At = now, X = x, Y = y });
        while (past.Count > Most || now - past[0].At > 1200) past.RemoveAt(0);
        if (before == null) return;
        double value = Changed(before.Points, points, x - before.X, y - before.Y);
        if (value < 0) { Moves = null; return; }
        if (ways == 0)
        {
            if (Math.Abs(x - before.X) + Math.Abs(y - before.Y) < 0.5) { rested = Math.Min(40, rested + 1); rest += (value - rest) / Math.Max(rested, 1); }
            return;
        }
        int axis = Axis(ways);
        double least = Least(axis);
        bool clear = seen[axis] >= 10 && free[axis] > 1.8 * least;
        // Nobody knows yet what walking looks like. When it looks like standing for long, it is most likely not getting on from the beginning.
        if (!clear && rested >= 5) slowest = value < 1.4 * rest + 0.4 ? slowest + passed : 0;
        bool still = clear ? value < least : slowest > 1600;
        Moves = clear || slowest > 1600 ? !still : (bool?)null;
        if (still) { stillFor += passed; return; }
        stillFor = Math.Max(0, stillFor - 1.5 * passed);
        if (rested >= 5 && value < 1.4 * rest + 0.4) return;
        mute = false;
        seen[axis] = Math.Min(60, seen[axis] + 1);
        free[axis] += (value - free[axis]) / Math.Min(seen[axis], value > free[axis] ? 12 : 40);
    }
    // Below this it does not get on.
    private double Least(int axis) { double stands = rested >= 5 ? rest : 0.5; return stands + 0.3 * Math.Max(0, free[axis] - stands); }

    // How much the picture changed beside the turn of the view, in most of its parts. Parts without anything in them say nothing, and a hand with a
    // weapon or the own figure covers only a few. Below 0: nobody can tell.
    private static double Changed(byte[] one, byte[] other, double x, double y)
    {
        double least = 1e9;
        int byX = (int)Math.Round(x), byY = (int)Math.Round(y), room = byX == 0 && byY == 0 && Math.Abs(x) + Math.Abs(y) < 0.1 ? 0 : 1;
        for (int alongX = byX - room; alongX <= byX + room; alongX++) for (int alongY = byY - room; alongY <= byY + room; alongY++)
        {
            var parts = new List<double>(); var all = new List<double>();
            for (int top = 0; top + Blocks <= Rows; top += Blocks) for (int left = 0; left + 8 <= Columns; left += 8)
            {
                int low = 255, high = 0, count = 0;
                double sum = 0;
                for (int j = top; j < top + Blocks; j++) for (int i = left; i < left + 8; i++)
                {
                    int fromX = i + alongX, fromY = j + alongY;
                    if (fromX < 0 || fromY < 0 || fromX >= Columns || fromY >= Rows) continue;
                    int now = other[j * Columns + i], was = one[fromY * Columns + fromX];
                    low = Math.Min(low, now); high = Math.Max(high, now); sum += Math.Abs(now - was); count++;
                }
                if (count < Blocks * 4) continue;
                all.Add(sum / count);
                if (high - low >= 8 || sum / count >= 3) parts.Add(sum / count);
            }
            // Right before a wall there is hardly anything to see, and that it stays so says enough.
            if (parts.Count < 8) parts = all;
            if (parts.Count < 8) return -1;
            parts.Sort();
            least = Math.Min(least, parts[(int)(parts.Count * 0.6)]);
        }
        return least;
    }

    // What should be down instead of what was wanted. has: the keys that there are. once: one try is enough, because it can go another way as well.
    public int Steer(int keys, int has, bool once, double now)
    {
        int want = Only(keys);
        Shut = false;
        // Standing, aiming, and another way end it.
        if (trying >= 0 && (want == 0 || Axis(want) != Axis(wanted) || (want & ~wanted & 12) != 0 && (wanted & 12) != 0)) { trying = -1; checkFrom = -1; failed = 0; done = 0; }
        if (trying >= 0 && checkFrom < 0)
        {
            int down = Way(trying, wanted, has, now - triedAt);
            if (down >= 0) { Press(down, now); return down; }
            checkFrom = now;
        }
        Press(want, now);
        if (trying >= 0)
        {
            // It goes on as before, and the picture says whether that helped.
            if (stillFor < 200 && Moves == true && now - checkFrom > 500) { helped[trying]++; tried[trying]++; Freed++; shuts = 0; Fade(trying); trying = -1; failed = 0; done = 0; checkFrom = -1; }
            else if (stillFor >= 250) { tried[trying]++; Fade(trying); failed++; trying = -1; checkFrom = -1; }
            else if (now - checkFrom > 1800) { trying = -1; checkFrom = -1; failed = 0; done = 0; }
            else return keys;
            if (failed == 0) return keys;
        }
        else if (want == 0 || mute || now < quietUntil || stillFor < 400) return keys;
        if (failed == 0) { Stuck++; done = 0; }
        int next = failed > 0 && once ? -1 : Next(want, has);
        if (next < 0)
        {
            Shut = true; shuts = Math.Min(3, shuts + 1); failed = 0; done = 0; stillFor = 0; quietUntil = now + 1200;
            // Nothing ever changes, whatever it does: then the picture does not show whether it walks.
            if (seen[0] + seen[1] < 10 && Stuck >= 3) mute = true;
            return keys;
        }
        trying = next; wanted = want; triedAt = now; checkFrom = -1; done |= 1 << next; side = -side;
        int first = Way(trying, wanted, has, 0);
        Press(first, now);
        return first;
    }
    private void Fade(int one) { if (tried[one] > 20) { tried[one] /= 2; helped[one] /= 2; } }

    // What to try next: what helped most often, and what was hardly tried yet
    private int Next(int want, int has)
    {
        int best = -1;
        double most = -1;
        for (int i = 0; i < 3; i++)
        {
            if ((done & 1 << i) != 0 || i == 0 && (has & Jump) == 0 || i > 0 && Way(i, want, has, 0) <= 0) continue;
            double worth = (helped[i] + 1 - 0.1 * i) / (tried[i] + 2);
            if (worth > most) { most = worth; best = i; }
        }
        return best;
    }

    // The keys of a try after so long, or -1 when it is over
    private int Way(int which, int want, int has, double passed)
    {
        int aside = Axis(want) == 0 ? (side > 0 ? Right : Left) : Down, other = Axis(want) == 0 ? (side > 0 ? Left : Right) : Up;
        if ((has & aside) == 0) aside = other;
        aside &= has;
        int back = ((want & Up) != 0 ? Down : 0) | ((want & Down) != 0 ? Up : 0);
        if (Axis(want) != 0) back = (want & Left) != 0 ? Right : Left;
        back &= has;
        if (which == 0) return passed < 120 ? want | Jump : passed < 550 ? want : -1;
        if (which == 1) return passed < 500 ? aside : -1;
        // Out of a corner it takes longer, and how deep that is shows only when a short way was not enough.
        double far = 300 * (1 + shuts);
        return passed < far ? back : passed < far + 600 ? aside : -1;
    }

    // Where the screen shows a mark for the direction from which the own figure was hurt: something that came up on one side around the middle right
    // then, and on no other side. In radians to the right, from straight ahead. Null: there is none.
    public double? Mark(double now)
    {
        if (past.Count < 2) return null;
        Picture last = past[past.Count - 1], before = null;
        foreach (Picture one in past) if (last.At - one.At >= 180 && last.At - one.At < 600) before = one;
        if (before == null || now - last.At > 300 || Math.Abs(last.X - before.X) + Math.Abs(last.Y - before.Y) > 1.5 || ways != 0) return null;
        var sums = new double[8]; var counts = new int[8];
        for (int j = 0; j < Rows; j++) for (int i = 0; i < Columns; i++)
        {
            double x = (i + 0.5) * 2 - Columns, y = ((j + 0.5) * 2 - Rows) * Columns / Rows * 9 / 16, far = Math.Sqrt(x * x + y * y) / Columns;
            if (far < 0.1 || far > 0.55) continue;
            int part = (int)Math.Round((Math.Atan2(x, -y) + 2 * Math.PI) / (Math.PI / 4)) % 8;
            sums[part] += Math.Abs(last.Points[j * Columns + i] - before.Points[j * Columns + i]); counts[part]++;
        }
        for (int i = 0; i < 8; i++) sums[i] /= Math.Max(1, counts[i]);
        int best = 0;
        for (int i = 1; i < 8; i++) if (sums[i] > sums[best]) best = i;
        var rest = new List<double>();
        for (int i = 0; i < 8; i++) if (i != best && i != (best + 1) % 8 && i != (best + 7) % 8) rest.Add(sums[i]);
        rest.Sort();
        if (sums[best] < 3 + 3 * rest[rest.Count - 1]) return null;
        return Math.IEEERemainder(best * Math.PI / 4, 2 * Math.PI);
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
    // For a figure that fights with keys. Stretch: from how far it strikes, 1 is normal. Beat: milliseconds more between two strikes. Backs: how much it steps
    // out of reach between them.
    public double Stretch = 1, Beat, Backs;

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
        else if (name == "stretch") Stretch = Within(value, 0.5, 1.8);
        else if (name == "beat") Beat = Within(value, 0, 800);
        else if (name == "backs") Backs = Within(value, 0, 0.9);
        else if (name == "reload") Reload = Within(value, 200, 5000);
    }
}

// What each key does to a figure, learned from how it moves while keys are down. There are figures that go where the key says, at once or
// slowly faster and slower, and figures that the keys turn and drive on.
internal sealed class Handling
{
    // Rolls: turns only while it drives. Drifts: turning does not change where it already goes.
    public enum Way { Unknown, Walks, Turns, Rolls, Drifts }
    public struct Body { public double X, Y, VX, VY, Head; }
    // What was down between two looks, in shares of the time, and how fast it went before and after
    private sealed class Row { public double Time, X0, Y0, X1, Y1, Across, Up, Down; public bool Broken; }
    private sealed class Fit { public Way Way; public double Slow, SlowY, Top, Turn, Back, Rest, Head; public int Late; public bool X, Y, Plain, Vague; }

    private const double Every = 50;
    private const int Most = 80;
    private readonly double wide;
    private readonly bool both;
    private readonly List<Row> rows = new List<Row>();
    private readonly List<KeyValuePair<double, Walker.Keys>> pressed = new List<KeyValuePair<double, Walker.Keys>>();
    private double at = -1, lastX, lastY, lastVX, lastVY, fitAt, across, up, down, mixedAt = -1, fastest, restKnown, restRival;
    private int unlike;

    // Slow: how long it takes until it goes as fast as it can, or stops. Top: how fast that is. Turn: how fast it turns. Back: how fast it goes
    // with the key for down. Late: how long it takes until a key shows, in looks.
    public Way How { get; private set; }
    public double Slow { get; private set; }
    public double SlowY { get; private set; }
    public double Top { get; private set; }
    public double Turn { get; private set; }
    public double Back { get; private set; }
    public double Head { get; private set; }
    private int late, learned, odd, behind, pinned, vain;
    // Sure: seen in this round, and not only known from an earlier one. Upright: the keys for up and down move it evenly, so they do not make it jump.
    public bool Sure { get; private set; }
    public bool Upright { get; private set; }
    public bool Heads { get; private set; }
    public bool Steers { get { return How > Way.Walks; } }
    public bool Glides { get { return How == Way.Walks && Math.Max(Slow, SlowY) > 150; } }

    public Handling(bool both, double wide) { this.both = both; this.wide = Math.Max(1, wide); }

    public string Known
    {
        get
        {
            if (How == Way.Unknown) return null;
            return string.Join(" ", new[] { How.ToString().ToLowerInvariant(), Short(Slow), Short(SlowY), Short(Top / wide * 1e6), Short(Turn * 1e6), Short(Back / wide * 1e6), late.ToString(CultureInfo.InvariantCulture) });
        }
        set
        {
            string[] parts = (value ?? "").Split(' ');
            Way way;
            var all = new double[6];
            if (parts.Length != 7 || !Enum.TryParse(parts[0], true, out way) || way < Way.Walks || way > Way.Drifts || way != Way.Walks && !both) return;
            for (int i = 0; i < 6; i++) if (!double.TryParse(parts[i + 1], NumberStyles.Float, CultureInfo.InvariantCulture, out all[i]) || double.IsNaN(all[i]) || Math.Abs(all[i]) > 20000) return;
            if (all[0] < 0 || all[1] < 0 || all[2] <= 0 || all[3] < 0 || way != Way.Walks && all[3] < 100) return;
            How = way; Slow = all[0]; SlowY = all[1]; Top = all[2] * wide / 1e6; Turn = all[3] / 1e6; Back = all[4] * wide / 1e6; late = Math.Max(0, Math.Min(2, (int)all[5]));
            Sure = Upright = Heads = false;
        }
    }
    private static string Short(double value) { return Math.Round(value).ToString(CultureInfo.InvariantCulture); }

    public void Pressed(Walker.Keys keys, double now)
    {
        Mix(now);
        if (pressed.Count == 0 || !Walker.Same(pressed[pressed.Count - 1].Value, keys)) pressed.Add(new KeyValuePair<double, Walker.Keys>(now, keys));
        while (pressed.Count > 2 && pressed[1].Key < now - 400) pressed.RemoveAt(0);
    }

    private void Mix(double now)
    {
        if (mixedAt >= 0 && pressed.Count > 0) { Walker.Keys keys = pressed[pressed.Count - 1].Value; double passed = now - mixedAt; across += passed * Side(keys); if (keys.Up) up += passed; if (keys.Down) down += passed; }
        mixedAt = now;
    }
    private static int Side(Walker.Keys keys) { return (keys.Right ? 1 : 0) - (keys.Left ? 1 : 0); }

    // edgeX and edgeY: on which edge of the field it is, below 0 for left and top. That stops it whatever is pressed.
    public void Look(Pilot.Course me, int edgeX, int edgeY, double now)
    {
        if (!me.Known) { at = -1; return; }
        double passed = now - at;
        if (at >= 0 && passed < Every) return;
        Mix(now);
        // After a gap, or when it was put somewhere else, nothing says what the keys did.
        double pace = Math.Max(Math.Sqrt(lastVX * lastVX + lastVY * lastVY), Math.Sqrt(me.VX * me.VX + me.VY * me.VY));
        bool broken = at < 0 || passed > 3 * Every || Math.Abs(me.X - lastX) + Math.Abs(me.Y - lastY) > 3 * pace * passed + Math.Max(me.W, me.H) || edgeX != 0 || edgeY != 0;
        if (at >= 0)
        {
            var row = new Row { Time = passed, X0 = lastVX, Y0 = lastVY, X1 = me.VX, Y1 = me.VY, Across = across / passed, Up = up / passed, Down = down / passed, Broken = broken };
            rows.Add(row);
            if (rows.Count > Most) rows.RemoveAt(0);
            if (!broken) fastest = Math.Max(pace, fastest * 0.999);
            if (Steers) { Follow(row); if (edgeX != 0 || edgeY != 0) Against(row, edgeX, edgeY); else pinned = 0; }
        }
        at = now; lastX = me.X; lastY = me.Y; lastVX = me.VX; lastVY = me.VY; across = up = down = 0;
        if (rows.Count >= 16 && now - fitAt >= (vain > 12 ? 1500 : 250)) { fitAt = now; Learn(); }
    }

    // Where the front is. It cannot be seen, only where it goes.
    private void Follow(Row now)
    {
        Row row = rows[Math.Max(0, rows.Count - 1 - late)];
        double pace = Math.Sqrt(now.X1 * now.X1 + now.Y1 * now.Y1);
        Head += Turn * row.Across * now.Time * (How == Way.Rolls ? Math.Min(1, pace / Top) : 1);
        double keep = Math.Exp(-now.Time / Math.Max(1, Slow)), x = now.X1, y = now.Y1;
        if (now.Broken || row.Up < 0.9) return;
        if (How == Way.Drifts) { x -= keep * now.X0; y -= keep * now.Y0; if (Math.Sqrt(x * x + y * y) < 0.5 * Top * (1 - keep)) return; }
        else if (pace < 0.3 * Top) return;
        double off = Turned(Math.Atan2(y, x) - Head);
        // It can roll backward for a moment. When that stays, the front was wrong.
        if (Heads && Math.Abs(off) > 2 && ++behind < 8) return;
        behind = 0;
        Head += (Heads ? 0.25 : 1) * off; Heads = true;
    }

    // It drives on and should leave the edge by now, but it does not. So the front points against the edge, and how fast it slides along tells how much.
    private void Against(Row now, int edgeX, int edgeY)
    {
        bool side = edgeX != 0;
        int edge = side ? edgeX : edgeY;
        double points = side ? Math.Cos(Head) : Math.Sin(Head), leaves = (side ? now.X1 : now.Y1) * -edge, along = (side ? now.Y1 : now.X1) / Top;
        if (rows[Math.Max(0, rows.Count - 1 - late)].Up < 0.9 || points * edge > -0.15 || leaves > 0.05 * Top) { pinned = 0; return; }
        if (++pinned < 8) return;
        pinned = 0; along = Math.Max(-1, Math.Min(1, along));
        double into = edge * Math.Sqrt(1 - along * along);
        Head = side ? Math.Atan2(along, into) : Math.Atan2(into, along);
    }

    // It gets nowhere with what is known, so that has to show again.
    public void Doubt() { Sure = Heads = false; rows.Clear(); }

    public static double Turned(double angle) { return Math.IEEERemainder(angle, 2 * Math.PI); }

    private void Learn()
    {
        Fit best = null, known = null;
        bool thorough = ++learned % 16 == 0;
        // What is known only has to be measured a little better, as long as it still explains what is seen.
        if (Steers)
        {
            foreach (double part in new[] { 1, 0.96, 1.04 }) { Fit one = Round(How, late, Turn * part); if (one != null && (known == null || one.Rest < known.Rest)) known = one; }
            // While it drives evenly, turning by itself and turning only while it drives look the same. The difference adds up over time.
            Way twin = How == Way.Turns ? Way.Rolls : Way.Turns;
            Fit rival = null;
            if (How != Way.Drifts) foreach (double part in new[] { 1, 0.9, 1.1, 1.2 }) { Fit one = Round(twin, late, Turn * part); if (one != null && (rival == null || one.Rest < rival.Rest)) rival = one; }
            if (rival != null && known != null)
            {
                restKnown = restKnown * 0.9 + known.Rest; restRival = restRival * 0.9 + rival.Rest;
                if (restRival < 0.9 * restKnown && Shown(rival)) { restKnown = restRival = 0; How = twin; known = rival; }
            }
            if (known != null && !Shown(known)) known = null;
        }
        else if (How == Way.Walks && Sure)
        {
            known = Straight(late);
            if (!known.Plain && !known.X && !known.Y) known = null;
            else if (!known.X && !known.Y) return;
        }
        if (known != null && (!thorough || How == Way.Walks)) { Take(known); return; }
        for (int wait = 0; wait <= 2; wait++)
        {
            Fit one = Straight(wait);
            if (best == null || (one.X ? 1 : 0) + (one.Y ? 1 : 0) > (best.X ? 1 : 0) + (best.Y ? 1 : 0) || one.X == best.X && one.Y == best.Y && one.Rest < best.Rest * 0.9) best = one;
        }
        double rest = best.Rest;
        // Nothing that moves it was found for a while, so it looks for that less often.
        vain++;
        // When right and left move it to the right and left, nothing turns.
        if (both && (!best.X || Steers))
        {
            Fit turns = null;
            for (int way = (int)Way.Turns; way <= (int)Way.Drifts; way++)
                for (int wait = 0; wait <= 2; wait++)
                {
                    Fit rough = null;
                    for (double turn = 0.0008; turn < 0.0125; turn *= 1.15) { Fit one = Round((Way)way, wait, turn); if (one != null && (rough == null || one.Rest < rough.Rest)) rough = one; }
                    if (rough == null) continue;
                    for (double step = 0.07; step > 0.005; step /= 2) foreach (int side in new[] { -1, 1 }) { Fit one = Round((Way)way, wait, rough.Turn * (1 + side * step)); if (one != null && one.Rest < rough.Rest) rough = one; }
                    if (turns == null || rough.Rest < turns.Rest * (rough.Way == turns.Way ? 0.9 : 0.85)) turns = rough;
                }
            if (turns != null && turns.Rest < 0.4 * rest && Shown(turns) && !(turns.Vague && How != Way.Unknown && turns.Way != How)) best = turns;
        }
        if (best.Way == Way.Walks && !best.X && !best.Y) return;
        if (known != null && best.Rest > 0.5 * known.Rest) best = known;
        // Without any sliding both are the same, and the simple one is easier to steer.
        if (best.Way == Way.Drifts && best.Slow < 80) best.Way = Way.Turns;
        Take(best);
    }

    private void Take(Fit best)
    {
        // Keys for up and down alone do not tell yet what those for left and right do.
        if (best.Way == Way.Walks && both && !best.X && !(How == Way.Walks && Sure)) { if (!Steers) Upright = best.Y; return; }
        vain = 0;
        // One look at it is not enough to throw away what is known.
        if (How != Way.Unknown && best.Way != How) { if (++unlike < 3) return; How = Way.Unknown; }
        unlike = 0;
        bool first = How == Way.Unknown || !Sure;
        double part = first ? 1 : 0.3;
        Sure = true;
        How = best.Way; late = best.Late;
        if (best.Way == Way.Walks)
        {
            if (best.X) Slow += part * (best.Slow - Slow);
            if (best.Y) { SlowY += (first || !Upright ? 1 : part) * (best.SlowY - SlowY); Upright = true; } else if (first) SlowY = 0;
        }
        // Too little turning or driving, or a picture that is not clear, sometimes gives a measure far from all the others.
        else if (first || Math.Abs(best.Top / Top - 1) < 0.5 || ++odd > 4) { odd = 0; Slow += part * (best.Slow - Slow); SlowY = Slow; Turn += part * (best.Turn - Turn); Back += part * (best.Back - Back); Head = best.Head; Heads = true; }
        else return;
        Top += part * (best.Top - Top);
    }

    // Every key moves it one way: how fast it goes after a look follows from how fast it went before and from the key.
    private Fit Straight(int wait)
    {
        var found = new Fit { Way = Way.Walks, Late = wait };
        double top = 0;
        found.Plain = true;
        for (int axis = 0; axis < 2; axis++)
        {
            double a = 0, b = 0, c = 0, d = 0, e = 0, all = 0, change = 0, held = 0, time = 0; int count = 0;
            for (int i = wait; i < rows.Count; i++)
            {
                Row row = rows[i]; if (row.Broken) continue;
                double before = axis == 0 ? row.X0 : row.Y0, after = axis == 0 ? row.X1 : row.Y1, key = axis == 0 ? rows[i - wait].Across : rows[i - wait].Down - rows[i - wait].Up;
                a += before * before; b += before * key; c += key * key; d += before * after; e += key * after; all += after * after; change += (after - before) * (after - before); held += Math.Abs(key); time += row.Time; count++;
            }
            double share = a * c - b * b, keep = share > 1e-12 ? (d * c - e * b) / share : 0;
            keep = Math.Max(0, Math.Min(0.995, keep));
            double push = c > 0 ? (e - keep * b) / c : 0, rest = all - 2 * (keep * d + push * e) + keep * keep * a + push * push * c + 2 * keep * push * b, fast = push / (1 - keep);
            // What it does without any key. When that says as much, the keys were not seen to do anything.
            double alone = all - (a > 1e-12 ? d * d / a : 0), most = Math.Max(0.5 * change, 0.01 * all);
            if (rest > most) found.Plain = false;
            bool good = held >= 6 && count > 0 && fast > wide * 2e-5 && rest < most && rest < 0.5 * alone && all > 0.02 * count * fast * fast * held / count;
            found.Rest += rest;
            double slow = keep < 0.01 || count == 0 ? 0 : -(time / count) / Math.Log(keep);
            if (axis == 0) { found.X = good; found.Slow = slow; if (good) top = fast; }
            else { found.Y = good; found.SlowY = slow; if (good) top = Math.Max(top, fast); }
        }
        found.Top = top;
        return found;
    }

    // Left and right turn it, and up drives it on. Seen from a seat that turns with it, it always goes the same way, so only the speed of
    // turning has to be tried out.
    private Fit Round(Way way, int wait, double turn)
    {
        double a = 0, uu = 0, dd = 0, e = 0, all = 0, bx = 0, by = 0, cx = 0, cy = 0, fx = 0, fy = 0, gx = 0, gy = 0, angle = 0, time = 0; int count = 0;
        for (int i = wait; i < rows.Count; i++)
        {
            Row row = rows[i], key = rows[i - wait];
            double before = angle;
            angle += turn * key.Across * row.Time * (way == Way.Rolls ? Math.Min(1, Math.Sqrt(row.X1 * row.X1 + row.Y1 * row.Y1) / Math.Max(1e-9, fastest)) : 1);
            if (row.Broken) continue;
            double one = way == Way.Drifts ? (before + angle) / 2 : before, two = way == Way.Drifts ? one : angle;
            double cosOne = Math.Cos(one), sinOne = Math.Sin(one), cosTwo = Math.Cos(two), sinTwo = Math.Sin(two);
            double x0 = row.X0 * cosOne + row.Y0 * sinOne, y0 = row.Y0 * cosOne - row.X0 * sinOne, x1 = row.X1 * cosTwo + row.Y1 * sinTwo, y1 = row.Y1 * cosTwo - row.X1 * sinTwo;
            a += x0 * x0 + y0 * y0; e += x0 * x1 + y0 * y1; all += x1 * x1 + y1 * y1;
            bx += key.Up * x0; by += key.Up * y0; fx += key.Up * x1; fy += key.Up * y1; uu += key.Up * key.Up;
            cx += key.Down * x0; cy += key.Down * y0; gx += key.Down * x1; gy += key.Down * y1; dd += key.Down * key.Down;
            time += row.Time; count++;
        }
        if (uu < 5 || count < 12) return null;
        double least = dd < 2 ? 1e9 : dd, share = a - (bx * bx + by * by) / uu - (cx * cx + cy * cy) / least;
        double keep = share > 1e-12 ? (e - (bx * fx + by * fy) / uu - (cx * gx + cy * gy) / least) / share : 0;
        // While it drives on evenly, nothing shows how fast it gets going or stops, so what is known about that stays.
        bool vague = share < 0.05 * a;
        if (vague) keep = way == How && Slow > 0 ? Math.Exp(-(time / count) / Slow) : 0;
        keep = Math.Max(0, Math.Min(0.995, keep));
        double px = (fx - keep * bx) / uu, py = (fy - keep * by) / uu, qx = (gx - keep * cx) / least, qy = (gy - keep * cy) / least, push = Math.Sqrt(px * px + py * py);
        double rest = all - 2 * (keep * e + px * fx + py * fy + qx * gx + qy * gy) + keep * keep * a + push * push * uu + (qx * qx + qy * qy) * dd + 2 * keep * (px * bx + py * by + qx * cx + qy * cy);
        if (push <= 0) return null;
        // Below a small share every explanation is as good as another.
        rest = Math.Max(0, rest) + 0.003 * all;
        return new Fit { Way = way, Late = wait, Turn = turn, Vague = vague, Rest = rest, Slow = keep < 0.01 ? 0 : -(time / count) / Math.Log(keep), Top = push / (1 - keep), Back = (qx * px + qy * py) / push / (1 - keep), Head = Turned(Math.Atan2(py, px) + angle) };
    }

    // Whether it really turned while it was seen, and the explanation leaves little open
    private bool Shown(Fit fit)
    {
        double all = 0, change = 0, turned = 0;
        for (int i = fit.Late; i < rows.Count; i++)
        {
            Row row = rows[i]; if (row.Broken) continue;
            double pace = row.X1 * row.X1 + row.Y1 * row.Y1;
            all += pace; change += Math.Pow(row.X1 - row.X0, 2) + Math.Pow(row.Y1 - row.Y0, 2);
            if (pace > 0.02 * fit.Top * fit.Top) turned += fit.Turn * Math.Abs(rows[i - fit.Late].Across) * row.Time;
        }
        return turned > 0.8 && fit.Top > wide * 2e-5 && fit.Rest < Math.Max(0.3 * change, 0.013 * all);
    }

    // How it stands when the keys that are down now begin to show
    public Body Now(Pilot.Course me, double now)
    {
        var body = new Body { X = me.X, Y = me.Y, VX = me.VX, VY = me.VY, Head = Head };
        double wait = late * Every;
        // Since the last look at the front it has turned further.
        if (at >= 0) for (double time = at; time < now - 1; time += 10) Move(ref body, Down(time - wait), Math.Min(10, now - time), true);
        body.X = me.X; body.Y = me.Y; body.VX = me.VX; body.VY = me.VY;
        for (double time = now - wait; time < now - 1; time += 10) Move(ref body, Down(time), Math.Min(10, now - time), false);
        body.X -= me.VX * wait; body.Y -= me.VY * wait;
        return body;
    }
    private Walker.Keys Down(double time)
    {
        for (int i = pressed.Count - 1; i >= 0; i--) if (pressed[i].Key <= time) return pressed[i].Value;
        return new Walker.Keys();
    }

    public void Move(ref Body body, Walker.Keys keys, double time, bool turnOnly)
    {
        double side = Side(keys), ahead = keys.Up ? Top : keys.Down ? Back : 0;
        if (How == Way.Walks || How == Way.Unknown)
        {
            double keepX = Slow > 0 ? Math.Exp(-time / Slow) : 0, keepY = SlowY > 0 ? Math.Exp(-time / SlowY) : 0;
            body.VX = body.VX * keepX + side * Top * (1 - keepX);
            body.VY = body.VY * keepY + ((keys.Down ? 1 : 0) - (keys.Up ? 1 : 0)) * Top * (1 - keepY);
        }
        else
        {
            double keep = Slow > 0 ? Math.Exp(-time / Slow) : 0, x = Math.Cos(body.Head), y = Math.Sin(body.Head), pace = body.VX * x + body.VY * y;
            body.Head += Turn * side * time * (How == Way.Rolls ? Math.Max(-1, Math.Min(1, pace / Top)) : 1);
            if (turnOnly) return;
            x = Math.Cos(body.Head); y = Math.Sin(body.Head);
            if (How == Way.Drifts) { body.VX = body.VX * keep + x * ahead * (1 - keep); body.VY = body.VY * keep + y * ahead * (1 - keep); }
            else { pace = pace * keep + ahead * (1 - keep); body.VX = pace * x; body.VY = pace * y; }
        }
        body.X += body.VX * time; body.Y += body.VY * time;
    }

    // The keys that bring it to a place from how it stands now. stop: it stays there, so it has to slow down in time.
    public Walker.Keys Toward(Body body, double x, double y, double near, bool stop)
    {
        double farX = x - body.X, farY = y - body.Y;
        if (How == Way.Walks || How == Way.Unknown)
        {
            double goX = farX - Stopping(body.VX, Slow) * (stop ? 1 : 0.5), goY = farY - Stopping(body.VY, SlowY) * (stop ? 1 : 0.5);
            return new Walker.Keys { Left = goX < -near, Right = goX > near, Up = goY < -near, Down = goY > near };
        }
        double far = Math.Sqrt(farX * farX + farY * farY), off;
        if (!Heads) return new Walker.Keys { Up = true };
        if (How == Way.Drifts)
        {
            // To slow down it first has to turn around.
            double gain = Top / Math.Max(1, Slow), around = 0.7 * Math.PI / Turn, left = Math.Max(0, far - near);
            double fast = Math.Min(0.8 * Top, stop ? gain * (Math.Sqrt(around * around + 2 * left / gain) - around) : Math.Sqrt(2 * gain * (left + near)));
            double needX = farX / Math.Max(1, far) * fast - body.VX, needY = farY / Math.Max(1, far) * fast - body.VY, need = Math.Sqrt(needX * needX + needY * needY);
            off = Turned(Math.Atan2(needY, needX) - body.Head);
            return new Walker.Keys { Left = off < -0.1, Right = off > 0.1, Up = Math.Abs(off) < 0.5 && need > Math.Max(0.1 * fast, gain * 60) };
        }
        if (stop && far < near) return new Walker.Keys();
        off = Turned(Math.Atan2(farY, farX) - body.Head);
        // What lies inside of the circle that it drives can only be reached by turning without driving, or from further away.
        bool inside = far < 2 * Top / Turn * Math.Abs(Math.Sin(off)) * 1.05 || Math.Abs(off) > Math.PI / 2 && far < 2 * Top / Turn;
        if (How == Way.Rolls) return new Walker.Keys { Up = true, Left = off < -0.06 && !(inside && Math.Abs(off) > 0.5), Right = off > 0.06 && !(inside && Math.Abs(off) > 0.5) };
        return new Walker.Keys { Left = off < -0.06, Right = off > 0.06, Up = Math.Abs(off) < 0.3 || !inside };
    }

    // How far it still goes with the keys against it
    private double Stopping(double pace, double slow) { return slow < 1 || Top <= 0 ? 0 : Math.Sign(pace) * slow * (Math.Abs(pace) - Top * Math.Log(1 + Math.Abs(pace) / Top)); }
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
    private readonly Handling handling;

    // speed: how far the figure goes in a millisecond. It is learned while it moves.
    public Walker(bool sideways, bool upright, bool acts, double wide) { this.sideways = sideways; this.upright = upright; this.acts = acts; speed = wide * 0.0004; handling = new Handling(sideways && upright, wide); }

    public double Speed { get { return speed; } }

    // What the keys do to the figure, as a short line for the next round, or null while nothing is known. A line that makes no sense is left out.
    public string Known { get { return handling.Known; } set { handling.Known = value; if (handling.How != Handling.Way.Unknown && handling.Top > 0) speed = handling.Top; } }

    // What was really pressed, when something else changed what Decide said. Without it, what Decide said counts.
    public void Pressed(Keys keys, double now)
    {
        if (Same(keys, held)) return;
        handling.Pressed(keys, now);
        // Who is held back by something else does not need another way.
        nearerAt = now;
    }

    private static double Apart(double x, double y, double w, double h) { return Math.Max(Math.Abs(x) - w, Math.Abs(y) - h); }

    // The place where something will cross the line on which the figure moves, with the walls taken into account.
    private static double Meets(double from, double by, double time, double low, double high)
    {
        double wide = Math.Max(1, high - low), place = (from + by * time - low) % (2 * wide);
        if (place < 0) place += 2 * wide;
        return low + (place > wide ? 2 * wide - place : place);
    }

    // Whether it gets on. nearest: as near as it came to the goal, and when that was. detour: it goes another way round. via: the place on that
    // way. tried: where that did not help, and until when that counts.
    private double nearest = 1e18, nearerAt = -1, wantX, wantY, plannedAt = -1e9, viaAt, trialAt = -1e9;
    private bool detour, straightFailed;
    private double[] via;
    private int trials, lost;
    private readonly List<double[]> tried = new List<double[]>(), places = new List<double[]>();

    private const double Patient = 1500;

    private void Progress(Pilot.Course me, double x, double y, double wideX, double wideY, double now)
    {
        double size = Math.Max(me.W, me.H), farX = Math.Abs(x - me.X), farY = Math.Abs(y - me.Y), far = Math.Sqrt(farX * farX + farY * farY);
        if (places.Count == 0 || now - places[places.Count - 1][2] >= 100) places.Add(new[] { me.X, me.Y, now });
        while (places.Count > 0 && now - places[0][2] > Patient) places.RemoveAt(0);
        bool other = Math.Abs(x - wantX) + Math.Abs(y - wantY) > 2 * size;
        wantX = x; wantY = y;
        if (other || nearerAt < 0 || far < nearest - size * 0.5 || farX <= wideX * 1.5 && farY <= wideY * 1.5)
        {
            if (other || far < nearest - 2 * size) { detour = straightFailed = false; via = null; tried.Clear(); }
            nearest = far; nearerAt = now;
            return;
        }
        double low = 1e18, high = -1e18, first = 1e18, last = -1e18;
        foreach (double[] one in places) { low = Math.Min(low, one[0]); high = Math.Max(high, one[0]); first = Math.Min(first, one[1]); last = Math.Max(last, one[1]); }
        bool stands = Math.Max(high - low, last - first) < Math.Max(size * 0.5, 0.25 * speed * Patient);
        if (now - nearerAt < (stands ? Patient : 4 * Patient)) return;
        // Up that makes it jump is no way round.
        if (!handling.Steers && !handling.Upright) return;
        if (via == null) straightFailed = true; else tried.Add(new[] { via[0], via[1], now + 12000 });
        if (handling.Steers && !stands && ++lost % 2 == 0) { handling.Doubt(); trials = 0; }
        detour = true; via = null; nearerAt = now; plannedAt = -1e9;
        tried.RemoveAll(delegate(double[] one) { return one[2] < now; });
    }

    // Goes each way in thought, to the goal and past what is in between, and takes the one that gets there soonest without touching anything.
    private Keys Plan(Pilot.Course me, bool goal, double x, double y, double paceX, double paceY, double near, List<Pilot.Course> threats, double left, double top, double right, double bottom, double now)
    {
        double size = Math.Max(me.W, me.H);
        Handling.Body body = handling.Now(me, now);
        if (!goal && threats.Count == 0) return new Keys();
        if (via != null && (Math.Abs(via[0] - me.X) + Math.Abs(via[1] - me.Y) < size * 1.2 || now - viaAt > 6000))
        {
            if (now - viaAt > 6000) tried.Add(new[] { via[0], via[1], now + 12000 });
            else if (detour) { straightFailed = false; nearerAt = now; }
            via = null;
        }
        var ways = new List<double[]> { null };
        if (via != null) ways.Add(via);
        if (sideways && upright && (handling.Steers || handling.Upright))
        {
            double aheadX = x - me.X, aheadY = y - me.Y, far = Math.Max(1, Math.Sqrt(aheadX * aheadX + aheadY * aheadY));
            aheadX /= far; aheadY /= far;
            if (detour) for (int part = 0; part < 8; part++) foreach (double step in new[] { 2.5, 5, 9 }) ways.Add(new[] { me.X + Math.Cos(part * Math.PI / 4) * step * size, me.Y + Math.Sin(part * Math.PI / 4) * step * size });
            foreach (Pilot.Course one in threats)
            {
                double along = (one.X - me.X) * aheadX + (one.Y - me.Y) * aheadY, beside = (one.Y - me.Y) * aheadX - (one.X - me.X) * aheadY, room = (Math.Max(one.W, one.H) + size) * 0.75 + size * Style.Room;
                if (!goal || along < 0 || along > far || Math.Abs(beside) > room || ways.Count > 34) continue;
                foreach (int side in new[] { -1, 1 }) ways.Add(new[] { one.X - aheadY * side * room * 1.15, one.Y + aheadX * side * room * 1.15 });
            }
        }
        var best = new Keys();
        double[] through = null;
        double least = 1e18;
        foreach (double[] way in ways)
        {
            if (way != null && (way[0] < left + size / 2 || way[0] > right - size / 2 || way[1] < top + size / 2 || way[1] > bottom - size / 2)) continue;
            double more = way == null ? straightFailed ? 80 : 0 : way == via ? -12 : 0;
            if (way != null) foreach (double[] one in tried) if (Math.Abs(one[0] - way[0]) + Math.Abs(one[1] - way[1]) < 2 * size) more += 60;
            Keys keys;
            double cost = more + Try(body, me, goal, way, null, 0, x, y, paceX, paceY, near, threats, left, top, right, bottom, least - more, out keys);
            if (cost < least) { least = cost; best = keys; through = way; }
        }
        // Something comes at it, or it cannot turn around where it is: any key for a moment, and on from there.
        foreach (double lasts in handling.Steers ? new[] { 160.0, 640, 1280 } : new[] { 160.0 })
            for (int across = sideways ? -1 : 0; across <= (sideways ? 1 : 0) && (threats.Count > 0 || handling.Steers); across++)
                for (int down = upright ? -1 : 0; down <= (upright ? 1 : 0); down++)
                {
                    var first = new Keys { Left = across < 0, Right = across > 0, Up = down < 0, Down = down > 0 };
                    Keys keys;
                    double more = Style.Calm + (Same(first, held) ? 1 : 2);
                    double cost = more + Try(body, me, goal, via, first, lasts, x, y, paceX, paceY, near, threats, left, top, right, bottom, least - more, out keys);
                    if (cost < least) { least = cost; best = first; through = via; }
                }
        if (through != via) { via = through; viaAt = now; }
        return best;
    }

    internal static bool Same(Keys one, Keys other) { return one.Left == other.Left && one.Right == other.Right && one.Up == other.Up && one.Down == other.Down; }

    // What it costs to go one way. most: as soon as it costs more than that, it does not matter how much.
    private double Try(Handling.Body body, Pilot.Course me, bool goal, double[] way, Keys? begin, double lasts, double x, double y, double paceX, double paceY, double near, List<Pilot.Course> threats, double left, double top, double right, double bottom, double most, out Keys first)
    {
        const double Step = 40, Long = 3600, Worth = 0.067;
        double cost = 0, size = Math.Max(me.W, me.H), room = size * Style.Room, end = goal ? Long : 1200, there = -1, time = 0;
        first = new Keys();
        bool passed = way == null;
        for (; time < end && cost < most; time += Step)
        {
            double goalX = goal ? Math.Max(left, Math.Min(right, x + paceX * Math.Min(time, 1200))) : (left + right) / 2, goalY = goal ? Math.Max(top, Math.Min(bottom, y + paceY * Math.Min(time, 1200))) : (top + bottom) / 2;
            if (!passed && Math.Abs(way[0] - body.X) + Math.Abs(way[1] - body.Y) < size * 1.2) passed = true;
            Keys keys = begin != null && time < lasts ? begin.Value : !goal ? new Keys() : passed ? handling.Toward(body, sideways ? goalX : body.X, upright ? goalY : body.Y, near, true) : handling.Toward(body, way[0], way[1], near, false);
            if (!sideways) keys.Left = keys.Right = false;
            if (!upright) keys.Up = keys.Down = false;
            if (time == 0) first = keys;
            handling.Move(ref body, keys, Step, false);
            if (body.X < left || body.X > right) { body.X = Math.Max(left, Math.Min(right, body.X)); body.VX = 0; }
            if (body.Y < top || body.Y > bottom) { body.Y = Math.Max(top, Math.Min(bottom, body.Y)); body.VY = 0; }
            foreach (Pilot.Course one in threats)
            {
                double apart = Apart(one.X + one.VX * (time + Step) - body.X, one.Y + one.VY * (time + Step) - body.Y, (one.W + me.W) / 2, (one.H + me.H) / 2);
                if (apart < 0) cost += 5000.0 / (time + 100); else if (apart < room) cost += 1100.0 / (time + 100) * (1 - apart / room);
            }
            if (!goal) continue;
            double farX = sideways ? Math.Abs(goalX - body.X) : 0, farY = upright ? Math.Abs(goalY - body.Y) : 0;
            if (there < 0 && passed && farX < near * 2 && farY < near * 2) { there = time; end = Math.Min(end, time + 240); }
        }
        if (!goal) return cost + (Math.Abs(body.X - (left + right) / 2) / Math.Max(1, right - left) + Math.Abs(body.Y - (top + bottom) / 2) / Math.Max(1, bottom - top)) * (sideways && upright ? 1 : 0);
        if (there >= 0) return cost + there * Worth;
        double restX = sideways ? x - body.X : 0, restY = upright ? y - body.Y : 0, rest = Math.Sqrt(restX * restX + restY * restY);
        if (!passed) rest = Math.Sqrt(Math.Pow(way[0] - body.X, 2) + Math.Pow(way[1] - body.Y, 2)) + Math.Sqrt(Math.Pow(way[0] - x, 2) + Math.Pow(way[1] - y, 2));
        return cost + (Long + rest / Math.Max(1e-3, 0.7 * handling.Top)) * Worth;
    }

    public Keys Decide(Pilot.Course me, List<Pilot.Course> goals, List<Pilot.Course> threats, double left, double top, double right, double bottom, double now)
    {
        double half = Math.Max(me.W, me.H) * 0.55;
        handling.Look(me, me.X < left + half ? -1 : me.X > right - half ? 1 : 0, me.Y < top + half ? -1 : me.Y > bottom - half ? 1 : 0, now);
        // How fast it really goes with a key held for a while
        if (me.Known && now - heldAt > 180 && (held.Left || held.Right || held.Up || held.Down))
        {
            double real = Math.Max(Math.Abs(me.VX), Math.Abs(me.VY));
            if (real > speed * 0.15) speed += 0.05 * (real - speed);
        }
        double bestCost = 1e18;
        var best = new Keys();
        // The nearest goal, by the time it takes to get there
        double goalX = me.X, goalY = me.Y, wideX = 1, wideY = 1, least = 1e18, paceX = 0, paceY = 0, placeX = 0, placeY = 0;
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
            placeX = one.X; placeY = one.Y; paceX = one.VX; paceY = one.VY;
            wideX = Math.Max(3, (one.W + me.W) * 0.2); wideY = Math.Max(3, (one.H + me.H) * 0.2);
        }
        bool free = sideways && upright;
        if (goal && free) Progress(me, placeX, placeY, wideX, wideY, now);
        if (goal && free && Trial(now)) best = held;
        else if (handling.Steers || handling.Glides || detour && goal)
        {
            if (now - plannedAt < 12) best = held;
            else if (free) best = Plan(me, goal, placeX, placeY, paceX, paceY, Math.Min(wideX, wideY), threats, left, top, right, bottom, now);
            else best = Plan(me, goal, goalX, goalY, 0, 0, sideways ? wideX : wideY, threats, left, top, right, bottom, now);
            if (now - plannedAt >= 12) plannedAt = now;
        }
        else for (int across = sideways ? -1 : 0; across <= (sideways ? 1 : 0); across++)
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
        best.Act = acts && Jump.Due(me, threats, now);
        if (!Same(best, held)) heldAt = now;
        held = best;
        handling.Pressed(best, now);
        return best;
    }

    // The keys do not bring it nearer, and what they do is not known yet: it tries them together for a moment, because a figure that has to
    // be turned first shows nothing with a single one.
    private bool Trial(double now)
    {
        const double Lasts = 450;
        if (handling.Sure) return false;
        if (now - trialAt < Lasts) return true;
        if (now - nearerAt < 900 || trials >= 8) return false;
        trialAt = now;
        int part = trials++ % 4;
        held = new Keys { Up = part != 3, Down = part == 3, Right = part == 0 || part == 3, Left = part == 1 };
        return true;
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
