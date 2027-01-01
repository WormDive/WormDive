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
    public struct Seen { public double X, Y, W, H; public int Kind; public Look Look; }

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
        public bool Reacted;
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
        if (single < 0.5 * whole) return nominal;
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
    private int probe = 30, stage, aside = 1, upward = 1;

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

    private Act Push(int side, double now)
    {
        var act = new Act { Dx = side * aside * probe, Dy = -side * upward * probe / 2, Move = true };
        probeAt = now; half = -1; sameX = sameY = 1e9;
        Turn(act.Dx, act.Dy, now);
        return act;
    }

    private Act Measure(List<Seen> things, double shown, double now)
    {
        var act = new Act();
        if (now < waitUntil) return act;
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
            if (!(ratio > 0.6 && ratio < 1.7)) { Tries++; return act; }
            gainX = wide;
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
            Stayed(things, shown, -checkDx * gainX, -checkDy * gainY);
            if (wasX >= 30) checkX = false;
            if (wasY < 8) return true;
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
        if (Math.Abs(byX) < 0.02 || Math.Abs(byY) < 0.02) return false;
        // The next turn checks the new measure the same way. If that is wrong too, it is measured from the beginning.
        if (++corrected > 2) return false;
        checkAt = -1; Misled = true; trust = 0; proved = false;
        Stayed(things, shown, x, y);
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
    private int testStep;

    // Flat and wide, as the bar over a figure that shows its health
    public static bool IsBar(Seen one, double high) { return one.W >= one.H * 4 && one.H <= Math.Max(7, high * 0.028); }

    // Leaves out the bars that belong to a figure of the same color, and only them: a thing can be flat and wide itself.
    public static void WithoutBars(List<Seen> found, int from, double high)
    {
        for (int i = found.Count - 1; i >= from; i--)
        {
            Seen bar = found[i];
            if (!IsBar(bar, high)) continue;
            for (int k = from; k < found.Count; k++)
            {
                Seen body = found[k];
                if (k == i || IsBar(body, high) || body.H < bar.H * 1.5 || Math.Abs(body.X - bar.X) > (body.W + bar.W) / 2) continue;
                if (Math.Abs(body.Y - bar.Y) - (body.H + bar.H) / 2 < Math.Max(12, body.H * 1.2)) { found.RemoveAt(i); break; }
            }
        }
    }

    // Where only the bars have the color of the target, the figure is under them. How far is found out by trying.
    private static readonly double[] Under = { 0.7, 1.3, 0 };
    private int under, wastedBars;
    private double barLooks;
    public double High;
    public bool BarsOnly { get { return barLooks > 0.7; } }
    private List<Seen> Figures(List<Seen> things)
    {
        if (High <= 0 || way == Way.Keys) return things;
        bool bars = false, others = false;
        foreach (Seen one in things) if (one.Kind == 0) { if (IsBar(one, High)) bars = true; else others = true; }
        if (bars || others) barLooks += 0.05 * ((bars && !others ? 1 : 0) - barLooks);
        if (!BarsOnly) return things;
        return things.ConvertAll(delegate(Seen one)
        {
            if (one.Kind != 0 || !IsBar(one, High) || Under[under] == 0) return one;
            one.Y += one.W * Under[under]; one.H = one.W * 0.6;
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
        Frames++;
        if (things.Count > 0) SeenLast = shown;
        if (gainX == 0 || checkAt >= 0 && shown > checkAt && !Checked(things, shown)) { lastShown = shown; return; }
        Turned was = taken, then = taken = Taken(things, shown);
        Sight(things, shown);
        double turnedX = (then.X - was.X) * gainX, turnedY = (then.Y - was.Y) * gainY, turned = Math.Abs(turnedX) + Math.Abs(turnedY);
        var pairs = new List<Tuple<double, Track, int>>();
        foreach (Track track in tracks)
        {
            double passed = shown - track.At, x = (track.X + track.VX * passed - then.X) * gainX, y = (track.Y + track.VY * passed - then.Y) * gainY;
            for (int i = 0; i < things.Count; i++)
            {
                Seen thing = things[i];
                // A thing seen once has to look the same the next time, or two specks would become a target.
                if (thing.Kind != track.Kind || track.Seen < 3 && !Alike(new Seen { Kind = track.Kind, W = track.W, H = track.H }, thing)) continue;
                double far = Math.Sqrt(Math.Pow(AngleX(thing.X) - x, 2) + Math.Pow(AngleY(thing.X, thing.Y) - y, 2)), size = Math.Max(track.W, track.H);
                // Once the measure has proved right, a turn moves nothing far from where it is expected. What is there then is another target,
                // and the one that was shot is gone.
                double most = Math.Max(24, size) + (track.Seen < 3 ? size * 0.5 : 0) + turned * (proved ? 0.12 : 0.35) + passed * 0.25;
                if (far >= most) continue;
                // Of two that are near, it is the one that looks as before. What looks like something else is something else.
                double other = thing.Look == null || track.Look == null ? 0 : track.Look.From(thing.Look);
                if (other < 4) pairs.Add(Tuple.Create(far + size * 0.5 * Math.Min(2, other), track, i));
            }
        }
        pairs.Sort(delegate(Tuple<double, Track, int> a, Tuple<double, Track, int> b) { return a.Item1.CompareTo(b.Item1); });
        var used = new bool[things.Count];
        var met = new HashSet<Track>();
        double wrongX = 0, wrongWeight = 0, wrongY = 0, weightY = 0;
        var explained = new bool[things.Count];
        int changed = 0;
        Track reacted = null;
        foreach (var pair in pairs)
        {
            Track track = pair.Item2;
            if (used[pair.Item3] || !met.Add(track)) continue;
            used[pair.Item3] = true;
            Seen thing = things[pair.Item3];
            double passed = Math.Max(1, shown - track.At);
            double x = AngleX(thing.X) / gainX + then.X, y = AngleY(thing.X, thing.Y) / gainY + then.Y;
            double aheadX = track.X + track.VX * passed, aheadY = track.Y + track.VY * passed, offX = x - aheadX, offY = y - aheadY;
            track.Off = Math.Sqrt(Math.Pow(offX * gainX, 2) + Math.Pow(offY * gainY, 2));
            // The middle of what the edge cuts, or of what just grew together with something else, moves without the thing itself.
            bool cut = thing.Look != null && Cut(thing.X, thing.Y, thing.W, thing.H), grew = thing.Look != null && track.Seen > 2 && Math.Abs(thing.W - track.W) + Math.Abs(thing.H - track.H) > 8 + 0.6 * Math.Max(track.W, track.H);
            // How far the view really went, from things whose movement is known already
            if (way == Way.Camera && !cut && !grew && Math.Abs(turnedX) > 24 && track.Seen > 2) { wrongX += -offX / (then.X - was.X); wrongWeight++; }
            if (way == Way.Camera && !cut && !grew && Math.Abs(turnedY) > 24 && track.Seen > 2) { wrongY += -offY / (then.Y - was.Y); weightY++; if (Math.Abs(offY / (then.Y - was.Y)) > 0.15) trust = 0; }
            if (checkY && !cut && !grew && track.Seen > 2 && turnedY != 0) { wentY -= turnedY * (AngleY(thing.X, thing.Y) - AngleY(track.RawX, track.RawY)); sentUp += turnedY * turnedY; }
            double size = Math.Max(track.W, track.H);
            // The first sights give the speed. Later ones correct it slowly, because a place is only known to a point or two, and quickly
            // when the target has turned around.
            double keep = Math.Exp(-passed / (track.Off > Math.Max(3, 0.2 * size) ? 16 : 48)), n = track.Seen + 1;
            double pull = Math.Max((1 - keep) * (1 - keep), 6 / (n * (n + 1))), near = Math.Max(1 - keep * keep, 2 * (2 * n - 1) / (n * (n + 1)));
            if (way == Way.Camera && Math.Abs(turnedX) > 40 && track.Seen > 2 && Math.Abs(thing.Y) < middle * 0.35 && passed < 120) Keep(swings, new[] { track.RawX + track.VX * gainX * passed, thing.X, then.X - was.X }, 40);
            track.X = aheadX + near * offX; track.Y = aheadY + near * offY;
            // Right after a long turn a wrong idea of the turn would look like speed.
            if (cut) track.VX = track.VY = 0;
            else if (!grew && (way != Way.Camera || turned < 30)) { track.VX += pull * offX / passed; track.VY += pull * offY / passed; }
            track.W += 0.4 * (thing.W - track.W); track.H += 0.4 * (thing.H - track.H);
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
            track.At = shown; track.Seen++; track.RawX = thing.X; track.RawY = thing.Y;
            if (way != Way.Keys && track.Kind == 0) Keep(Film, new Rehearsal.Step { Id = track.Id, At = shown, X = x * gainX, Y = y * gainY, W = thing.W, H = thing.H }, 24000);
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
            tracks.Add(new Track { Id = next++, Kind = thing.Kind, X = AngleX(thing.X) / gainX + then.X, Y = AngleY(thing.X, thing.Y) / gainY + then.Y, W = thing.W, H = thing.H, At = shown, Born = shown, First = Joined(thing, tracks, then) ? 0 : way == Way.Camera ? Math.Sqrt(thing.X * thing.X + thing.Y * thing.Y) : 1e9, Seen = 1, RawX = thing.X, RawY = thing.Y, Off = 1e9, FirstX = thing.X, FirstY = thing.Y, Look = thing.Look == null ? null : thing.Look.Copy() });
        }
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
        if (checkY && sentUp > 150 && Math.Abs(wentY) > 0.3 * sentUp) { if (wentY < 0) { Upside(then); lastShown = shown; return; } checkY = false; }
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

    // The measure is wrong and is taken again. For looking around it is still good enough, or nothing would ever come into view again.
    private void Forget()
    {
        // Never seen to be right in this round, so not even good enough for that
        if (checkX || checkY) { Misled = true; checkX = checkY = false; knownX = knownY = 0; }
        else if (knownX == 0) { knownX = gainX; knownY = gainY; }
        astray = 0; proved = false;
        forgotAt = lastShown; deaf = false;
        lastBad = -1; trust = 0; gainX = 0; stage = 0; early = null; tracks.Clear();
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
        if (track.Look == null || track.Kind != 0) return;
        if (weight >= 1) memory.Prove(track.Look, true);
        // The shots before this one were not wasted: it only takes several.
        memory.Learn(track.Look, weight + track.Blamed, 0);
        accuracy += 0.1 * (1 - accuracy);
        track.Blamed = 0;
    }

    private void Blame(Track track)
    {
        if (track.Look == null || track.Kind != 0) return;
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
        bool hit = gone || BarsOnly && track.ShotW > 0 && track.W < track.ShotW * 0.94;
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
            // The area in which it takes targets grows with the time that something has been there.
            if (track.Id != current && far > ring && track.At - track.Born < proof) continue;
            // It stays with one until that is gone, instead of jumping between two that are equally near.
            if (track.Id == current) far = far * 0.4 - 20;
            // The large ones are the close ones.
            far -= Style.Big * middle * Math.Min(1, Math.Max(track.W, track.H) / middle);
            // The user wants the nearest first, whatever it costs to turn there.
            far -= Style.Closest * 8 * Math.Max(track.W, track.H);
            // What does not react to shots comes last. It may only have the color of a target.
            if (track.Wasted >= Math.Max(4, tough + 3)) far += 1e6;
            far += focal * (doubtful ? 4 : 1 - track.Worth);
            // Where the middle of it is shows only when all of it is in view.
            if (track.Look != null && Cut(track.RawX, track.RawY, track.W, track.H)) far += focal * 0.5;
            if (far < least) { least = far; best = track; }
        }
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
        if (way == Way.Camera && gainX == 0)
        {
            if (fresh != null && fresh.Exists(delegate(Seen one) { return one.Kind == 0; })) emptyAt = -1;
            else if (emptyAt < 0) emptyAt = now;
            // The view turns, but too much goes on in the picture to measure it. What was known before is better than nothing.
            bool blurred = knownX != 0 && !deaf && now - forgotAt > 2000;
            // Nothing to measure with is in view, but how far it turns was known before. That is enough to look around.
            if (knownX == 0 && !Ahead && emptyAt > 0 && now - emptyAt > Unseen) return Feel(now);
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
        if (track == null && test < 0) test = 0;
        if (lastDecided > 0 && now - lastDecided < 100) { if (track != null) Aiming += now - lastDecided; }
        double step = lastDecided > 0 ? Math.Min(100, now - lastDecided) : 0;
        lastDecided = now;
        if (track == null) { act.Down = down = false; carryX = carryY = 0; lastBad = now; return way == Way.Camera ? Search(now) : act; }
        Found(track, now);
        if (way == Way.Camera && test != 0)
        {
            // Away for a moment, then back
            if (test < 0) { act.Dx = -aside * testStep; test = 0; sightAt = now + 4000; Turn(act.Dx, 0, now); act.Move = true; }
            act.Down = down = false; lastBad = now;
            return act;
        }
        if (way == Way.Camera && sightAt > 0 && now - sightAt > 2000 && track.At == lastShown && Math.Abs(track.RawX) < 3 && Math.Abs(track.RawY) < 3)
        {
            testStep = (int)Math.Max(1, Math.Round((Math.Max(24, track.W) + 16) / Math.Abs(gainX)));
            test = 1; testedAt = now; act.Dx = aside * testStep; act.Move = true; act.Down = down = false;
            Turn(act.Dx, 0, now);
            return act;
        }
        // The picture is old by the time it is seen, and the input takes a moment to count.
        double ahead = Math.Max(0, Math.Min(260, now - track.At + lag + (usedLead = Style.Ahead + varied * Style.Vary))), behind = 0, part = 1, goX = track.X + track.VX * ahead, goY = track.Y + track.VY * ahead;
        // What the last picture does not show yet of the turn. A long one can end a little beside the target.
        Turned then = track.At == lastShown ? taken : TurnedAt(track.At - lag);
        double open = way == Way.Camera ? Math.Abs((sentX - then.X - track.VX * lag) * gainX) + Math.Abs((sentY - then.Y - track.VY * lag) * gainY) : 0;
        double half = Math.Max(2, Math.Min(track.W, track.H) / 2), shownOff = Math.Sqrt(Math.Pow(track.RawX - (way == Way.Camera ? 0 : cursorX), 2) + Math.Pow(track.RawY - (way == Way.Camera ? 0 : cursorY), 2));
        double leftX = goX, leftY = goY;
        // The way to a new target is gone at once. The hand gets soft when it has followed one for a while and is close to it, and softer still
        // when it swings from side to side.
        Swing(track, half, step, cursorX, cursorY);
        double gapX = (goX - atX) * gainX, gapY = (goY - atY) * gainY, gap = Math.Sqrt(gapX * gapX + gapY * gapY);
        behind = now - chosenAt < 2 * lag + 200 ? 0 : Style.Smooth * (0.5 + 2.5 * swing) * Math.Max(0, Math.Min(1, (3 - gap / half) / 2));
        if (behind > 1)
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
        if (seenOn || lastBad < 0 || now - lastBad > 3000) lastBad = now;
        else if (way == Way.Camera && now - lastBad > (checkX || checkY ? 600 : 1200) + 4 * lag) { Forget(); act.Down = down = false; return act; }
        Error = Error == 0 ? shownOff : Error + 0.05 * (shownOff - Error);
        if (shownOff < half) OnTarget += step;
        if (fire == Fire.Hold)
        {
            // While it stays on the target it keeps shooting, and one bad picture does not stop it.
            if (on || down && shownOff < 1.15 * half) lastOn = now;
            act.Down = down = now - lastOn < 50;
            // Held down on it for long without any effect
            if (down && shownOff < half) { track.Fired += step; if (track.Fired > 1200) { Blame(track); track.Fired = 0; } }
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
            track.ShotAt = lastShot = now; track.ShotW = track.W; track.Shots++; Shots++;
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
    private const double Unseen = 6000;
    private double startedAt = -1, feltAt = -1e9, feel;
    private Act Feel(double now)
    {
        double passed = now - feltAt;
        feltAt = now;
        if (passed > 100) { feel = 0; return new Act(); }
        double since = now - emptyAt - Unseen;
        feel += passed * Math.Min(3, 0.2 * Math.Pow(2, since / 1500));
        var act = new Act { Dx = (int)feel };
        feel -= act.Dx;
        act.Move = act.Dx != 0;
        // What comes into view only seems to move until the view stands still again.
        waitUntil = now + 250; early = null;
        Turn(act.Dx, 0, now);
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
        if (seek > Turns.Count && restX == 0 && restY == 0) seek = 0;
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
    public struct Course { public double X, Y, VX, VY, W, H; public bool Known; }
    public List<Course> Courses(int kind, double now)
    {
        var found = new List<Course>();
        foreach (Track track in tracks)
            if (track.Kind == kind && track.Seen > 1 && now - track.At < 200)
                found.Add(new Course { X = track.X + track.VX * (now - track.At + lag), Y = track.Y + track.VY * (now - track.At + lag), VX = track.VX, VY = track.VY, W = track.W, H = track.H, Known = track.Seen > 3 });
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
