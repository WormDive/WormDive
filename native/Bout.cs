using System;
using System.Collections.Generic;

// Tells from movement alone how a fight goes, in any game and without a bar, a number, or a word: who was hit flies away from the other one faster
// than it ever goes by itself, and who was hit and then is gone was knocked out. It also finds out what each key does to the own figure. Distances are
// in sizes of a figure, and times in milliseconds. Only places go in, so test/fixtures/bout-world.cs can try it on made-up fights.
internal sealed class Bout
{
    // What one figure did lately. Fast: how fast it goes at most when nobody hits it, in sizes for each millisecond.
    private sealed class One
    {
        public readonly List<double[]> Way = new List<double[]>();
        // Free: for how long it was seen going by its own will, in milliseconds. Before that nobody knows how fast it is.
        public double Born, At, X, Y, Size = 1, Fast, Free, HitAt = -1e9, Apart, NearAt = -1e9;
    }

    private sealed class Deed { public string Name; public bool Strikes, Counted; public double At, X, Y, VX, Top, Ahead, Peak; }

    // What a key did to the own figure, added up over its uses. Ahead: to the side it went or looked to.
    // Peak: how fast it goes at most by it, as usual.
    private sealed class Effect { public int Uses, Strikes, Hits; public double Ahead, Up, Peak; }

    // Reach: how near somebody has to be to be hit. After: how soon a hit shows. Swift: the least speed that can be a hit.
    private const double Reach = 2.6, After = 450, Swift = 0.006, Rest = 350, Seen = 450, Gone = 1500, Lately = 3000, Enough = 1500;
    private readonly Dictionary<int, One> foes = new Dictionary<int, One>();
    private readonly One me = new One();
    private readonly List<Deed> deeds = new List<Deed>();
    private readonly Dictionary<string, Effect> effects = new Dictionary<string, Effect>();
    private readonly Effect usual = new Effect();
    private double lastAt = -1e9, struckAt = -1e9, takenAt = -1e9, sampledAt = -1e9, movedAt = -1e9, looks = 1;
    private bool willed;
    // The last key that moved the own figure, and how fast the others go by themselves: who is found anew is no slower than who was there before.
    private string movedBy = "";
    private double theirs, theirFree;

    public int Landed, Taken, Downs;
    // For how long both sides were seen. Without that, no hits say nothing.
    public double Watched;

    // A key was used. strikes: it is an attack.
    public void Did(string name, bool strikes, double now)
    {
        if (strikes) struckAt = now;
        if (now - me.At > 200 || deeds.Count > 20) return;
        double[] pace = Pace(me, me.At, 90);
        deeds.Add(new Deed { Name = name, Strikes = strikes, At = now, X = me.X, Y = me.Y, VX = pace[0], Top = me.Y, Ahead = looks });
        if (!strikes && name != "") { movedAt = now; movedBy = name; }
    }

    // across: which way the own keys say, -1, 0, or 1. A new picture. Gives what was gained with it: one for a hit, and three for a knockout.
    public double See(Pilot.Course? own, List<Pilot.Course> others, int across, double now)
    {
        double gain = 0, passed = Math.Min(60, now - lastAt);
        lastAt = now;
        if (own != null)
        {
            Pilot.Course it = own.Value;
            // A figure that is suddenly somewhere else began anew, or it is another one.
            if (me.Way.Count > 0 && Math.Abs(it.AtX - me.X) + Math.Abs(it.AtY - me.Y) > me.Size * 3 + (now - me.At) * me.Size * 0.05) { me.Way.Clear(); deeds.Clear(); }
            Add(me, it, now);
            double[] pace = Pace(me, now, 60);
            if (Math.Abs(pace[0]) > me.Size * 0.001) looks = Math.Sign(pace[0]);
            foreach (Deed one in deeds) { one.Top = Math.Min(one.Top, me.Y); one.Peak = Math.Max(one.Peak, Speed(pace) / me.Size); }
            // Where the own keys say it goes by its own will.
            willed = across != 0 && pace[0] * across > 0;
        }
        One nearest = null, close = null;
        foreach (Pilot.Course it in others)
        {
            if (!it.Known) continue;
            One one;
            if (!foes.TryGetValue(it.Id, out one)) foes[it.Id] = one = Again(it, now) ?? new One { Born = now, Fast = theirs, Free = theirFree };
            Add(one, it, now);
            one.Apart = own == null ? 1e9 : Apart(one, me);
            if (nearest == null || one.Apart < nearest.Apart) nearest = one;
            if (one.Apart < Reach) one.NearAt = now;
            // Both can fly apart at the same time.
            if (now - one.NearAt < 250 && (close == null || one.Apart < close.Apart)) close = one;
        }
        if (own != null && nearest != null) Watched += Math.Max(0, passed);
        if (own != null) foreach (One one in foes.Values)
        {
            if (one.At != now) continue;
            bool struck = now - struckAt < After;
            if (struck && now - one.NearAt < After && one.Apart < Reach + 2 && now - one.HitAt > Rest && Flung(one, me, now)) { one.HitAt = now; Landed++; gain += 1; Credit(now); }
            // Who is out of reach goes by itself, also while the own figure strikes all the time. So its dashes and jumps are known and count for nothing.
            // So are those with which it comes nearer, because a hit never does that.
            else if ((!struck || now - one.NearAt > After || Comes(one, me, now)) && now - one.HitAt > 900) { Usually(one, now, passed); theirs = Math.Max(one.Fast, theirs * 0.9999); theirFree = Math.Max(one.Free, theirFree); }
        }
        if (own != null && close != null && now - takenAt > Rest && Flung(me, close, now, willed ? 1.25 : 1, ByKey(now))) { takenAt = now; Taken++; deeds.Clear(); }
        // Its own jumps and dodges are known too, from when nobody is near.
        else if (own != null && (willed && across != 0 && now - movedAt > 600 || nearest == null || nearest.Apart > Reach + 1) && now - takenAt > 900) Usually(me, now, passed);
        foreach (KeyValuePair<int, One> pair in new List<KeyValuePair<int, One>>(foes))
        {
            One one = pair.Value;
            double away = now - one.At;
            if (away < Gone) continue;
            foes.Remove(pair.Key);
            if (one.At - one.HitAt > Lately || one.At - one.Born < 500) continue;
            // Who is knocked out flies out of the picture. Who only could not be told from the background for a moment was not that fast.
            if (Whole(Pace(one, one.At, 60)) / one.Size < Math.Max(Swift, one.Fast * 1.1)) continue;
            // The same figure under another number was only out of sight for a moment.
            bool back = false;
            foreach (One other in foes.Values) if (other.Born >= one.At - 200 && other.Born < one.At + 900) { back = true; other.HitAt = Math.Max(other.HitAt, one.HitAt); }
            if (!back) { Downs++; gain += 3; }
        }
        Settle(now);
        return gain;
    }

    // The same figure under another number: who stood still and is hit begins to move, and is found anew.
    private One Again(Pilot.Course it, double now)
    {
        foreach (KeyValuePair<int, One> pair in foes)
        {
            One one = pair.Value;
            if (one.At >= now || now - one.At > 350 || Math.Abs(one.X - it.AtX) + Math.Abs(one.Y - it.AtY) > one.Size * 2.5) continue;
            foes.Remove(pair.Key);
            return one;
        }
        return null;
    }

    // Nobody plays now, such as in a menu. Who is gone afterwards was not knocked out.
    public void Skip() { foes.Clear(); me.Way.Clear(); deeds.Clear(); struckAt = lastAt = -1e9; }

    private static void Add(One one, Pilot.Course it, double now)
    {
        one.Size += (one.Way.Count == 0 ? 1 : 0.1) * (Math.Max(4, (it.W + it.H) / 2) - one.Size);
        one.X = it.AtX; one.Y = it.AtY; one.At = now;
        one.Way.Add(new[] { now, it.AtX, it.AtY });
        while (one.Way.Count > 2 && now - one.Way[0][0] > 700) one.Way.RemoveAt(0);
    }

    private static double Apart(One a, One b) { return Math.Max(0, Math.Sqrt((a.X - b.X) * (a.X - b.X) + (a.Y - b.Y) * (a.Y - b.Y)) / ((a.Size + b.Size) / 2) - 1); }

    // How fast it went over the last moment before a time
    private static double[] Pace(One one, double until, double over)
    {
        double[] from = null, to = null;
        foreach (double[] at in one.Way) { if (at[0] > until) break; if (from == null || at[0] <= until - over) from = at; to = at; }
        if (from == null || to[0] - from[0] < over * 0.5) return new double[2];
        return new[] { (to[1] - from[1]) / (to[0] - from[0]), (to[2] - from[2]) / (to[0] - from[0]) };
    }

    // Faster than it ever goes by itself, all of a sudden, and away from the other one
    private static bool Flung(One one, One by, double now, double more = 1, double least = 0)
    {
        if (one.Way.Count < 6 || now - one.Way[0][0] < 220) return false;
        double[] fresh = Pace(one, now, 60), old = Pace(one, now - 120, 80);
        double speed = Speed(fresh) / one.Size, x = one.X - by.X, y = one.Y - by.Y, far = Math.Max(1, Math.Sqrt(x * x + y * y));
        double turn = ((fresh[0] - old[0]) * x + (fresh[1] - old[1]) * y) / far / one.Size;
        // As long as its own speed is not known, only what is very fast counts.
        if (one.Free < Enough) more *= 1.5;
        return speed > Math.Max(more * Math.Max(Swift, one.Fast * 1.35), least) && turn > Math.Max(Swift, one.Fast * 0.9) * 0.9;
    }

    // Falling is fast too, and it says nothing.
    private static double Speed(double[] pace) { double up = Math.Min(0, pace[1]); return Math.Sqrt(pace[0] * pace[0] + up * up); }

    // Right after a jump or a dodge only what is faster than that one usually is counts, and nothing as long as nobody knows how fast that is.
    private double ByKey(double now)
    {
        Effect by;
        if (now - movedAt > 600) return 0;
        return effects.TryGetValue(movedBy, out by) && by.Uses >= 4 ? by.Peak * 1.4 : 1e9;
    }

    private static bool Comes(One one, One to, double now) { double[] pace = Pace(one, now, 60); return pace[0] * (to.X - one.X) + pace[1] * (to.Y - one.Y) > 0; }

    private static double Whole(double[] pace) { return Math.Sqrt(pace[0] * pace[0] + pace[1] * pace[1]); }

    private static void Usually(One one, double now, double passed)
    {
        one.Free += Math.Max(0, passed);
        double[] pace = Pace(one, now, 60);
        double speed = Speed(pace) / one.Size;
        one.Fast += (speed > one.Fast ? 0.15 : 0.0001) * (speed - one.Fast);
    }

    private Effect Of(string name) { Effect one; if (!effects.TryGetValue(name, out one)) effects[name] = one = new Effect(); return one; }

    // A hit belongs to the last attack before it.
    private void Credit(double now)
    {
        for (int i = deeds.Count - 1; i >= 0; i--) if (deeds[i].Strikes && !deeds[i].Counted && now - deeds[i].At < After + 100) { deeds[i].Counted = true; Of(deeds[i].Name).Hits++; return; }
    }

    // What came of a key shows a moment later. What the figure does without any key is taken off.
    private void Settle(double now)
    {
        if (deeds.Count == 0 && now - sampledAt > 700 && now == me.At) Did("", false, sampledAt = now);
        while (deeds.Count > 0 && now - deeds[0].At > Seen)
        {
            Deed one = deeds[0];
            deeds.RemoveAt(0);
            if (now - me.At > 100) continue;
            Effect to = one.Name == "" ? usual : Of(one.Name);
            to.Uses++;
            to.Peak += (one.Peak - to.Peak) / Math.Min(to.Uses, 8);
            if (one.Strikes) to.Strikes++;
            to.Ahead += Math.Max(-8, Math.Min(8, (me.X - one.X - one.VX * Seen) * one.Ahead / me.Size));
            to.Up += Math.Max(-8, Math.Min(8, (one.Y - one.Top) / me.Size));
        }
    }

    // What each key does, in numbers: how often it was seen, how far it moves the figure ahead and up, and how often it hit.
    public List<object> Found()
    {
        var found = new List<object>();
        double ahead = usual.Uses > 0 ? usual.Ahead / usual.Uses : 0, up = usual.Uses > 0 ? usual.Up / usual.Uses : 0;
        foreach (KeyValuePair<string, Effect> pair in effects)
            if (pair.Value.Uses >= 3) found.Add(new { keys = pair.Key, uses = pair.Value.Uses, ahead = Math.Round(pair.Value.Ahead / pair.Value.Uses - ahead, 1), up = Math.Round(pair.Value.Up / pair.Value.Uses - up, 1), hits = pair.Value.Strikes > 0 ? (int?)pair.Value.Hits : null });
        return found;
    }
}

// Of everything that has a place in the picture, the color that tells the thing at one place from all the rest. So a figure that stands still can be named by
// where it stands, and is then followed wherever it goes.
internal static class Picks
{
    // at: the color at a place. x, y: the middle of the thing, and half: half its size. fits: whether a color counts as another one. Gives the color, or -1.
    public static int Color(Func<int, int, int> at, int wide, int high, int x, int y, int half, Func<int, int, bool> fits)
    {
        var bins = new Dictionary<int, long[]>();
        int step = Math.Max(1, half / 14), inside = 0;
        for (int row = Math.Max(0, y - half); row <= Math.Min(high - 1, y + half); row += step) for (int column = Math.Max(0, x - half); column <= Math.Min(wide - 1, x + half); column += step)
        {
            int value = at(column, row), r = value >> 16 & 255, g = value >> 8 & 255, b = value & 255, key = (r >> 5) << 6 | (g >> 5) << 3 | b >> 5;
            long[] bin;
            if (!bins.TryGetValue(key, out bin)) bins[key] = bin = new long[4];
            bin[0]++; bin[1] += r; bin[2] += g; bin[3] += b; inside++;
        }
        var all = new List<long[]>(bins.Values);
        all.Sort(delegate(long[] a, long[] b) { return b[0].CompareTo(a[0]); });
        double most = 0;
        int best = -1, coarse = Math.Max(2, wide / 320);
        for (int i = 0; i < all.Count && i < 14; i++)
        {
            long[] bin = all[i];
            if (bin[0] < inside * 0.04) break;
            int color = (int)(bin[1] / bin[0]) << 16 | (int)(bin[2] / bin[0]) << 8 | (int)(bin[3] / bin[0]), near = 0, whole = 0;
            for (int row = 0; row < high; row += coarse) for (int column = 0; column < wide; column += coarse)
            {
                if (!fits(color, at(column, row))) continue;
                whole++;
                if (Math.Abs(column - x) <= half * 1.6 && Math.Abs(row - y) <= half * 1.6) near++;
            }
            // Most of this color has to be there. What is also in the sky, the ground, or other figures says nothing.
            double alone = whole == 0 ? 0 : (double)near / whole, worth = alone * alone * Math.Sqrt(near);
            if (near >= 4 && alone > 0.55 && worth > most) { most = worth; best = color; }
        }
        return best;
    }
}
