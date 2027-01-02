using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;

// Learns in any game which of the named actions helps in which situation. An action is a key, a hold, a short sequence, or a way to go. The
// situation is where the things that move are, whether they come closer or reach out, and how full the gauges are. What counts as good
// comes only from outside: gauges, points, and the end of a round. Nothing here knows what kind of game it is. Only colors and numbers go
// in and only keys come out, so test/fixtures/actions-world.cs can try it on made-up games. Times are in milliseconds.
internal sealed class Actor
{
    // Keys as flags. The keys of the actions follow from Button on. Toward and Away go by the nearest thing.
    public const int Left = 1, Right = 2, Up = 4, Down = 8, Button = 16, Buttons = 255 * Button, Toward = 1 << 20, Away = 1 << 21;
    private const int Ways = 15;

    // From: where it was when it was seen first
    // Known: somebody who was recognized, and not only something that moves
    public struct Thing { public double X, Y, VX, VY, W, H, FromX, FromY; public int Kind, Id; public bool Reaches, Known; }
    private sealed class Arm { public string Name; public List<Hands.Step> Steps; public int Keys, Kind = -1; public bool Goal; }
    // One choice, and what came of it in the time after it
    private sealed class Try { public double At, Gain, Effect, Sure; public List<string> Traits; }

    private const double Window = 700, Hold = 170, Kept = 0.75, Trust = 0.8;
    // How many of the next choices count for one
    private const int Ahead = 8;
    private readonly List<Arm> arms = new List<Arm>();
    private readonly int has;
    private readonly bool goal;
    private readonly Random random;
    private readonly Scene scene = new Scene();
    private readonly Values values;
    private readonly List<Gauge> gauges;
    public readonly Hands Hands = new Hands();
    private readonly List<Try> open = new List<Try>();
    private readonly List<double[]> pressed = new List<double[]>();
    private Arm arm;
    private double armAt, seenAt = -1, lateness;
    private string situation = "";
    private Thing? me;
    private Thing[] near = new Thing[Scene.Kinds];
    private bool[] there = new bool[Scene.Kinds];
    private int nearest = -1, wide = 1, high = 1;
    // Chance: picks by chance and learns nothing, to compare with.
    public bool Chance = false;
    // What is down since the last choice
    public int Held { get; private set; }
    public int Done, Gains, Looks, WithOwn;
    public double Total;

    // has: which of Left, Right, Up, and Down there are. goal: whether the way it is played without this can be chosen too.
    public Actor(int has, List<Hands.Named> actions, bool goal, string known, List<Gauge> gauges, int seed)
    {
        this.has = has; this.goal = goal; this.gauges = gauges ?? new List<Gauge>(); random = new Random(seed);
        // First which looks are which kind, and then what was learned about each
        int cut = known == null ? -1 : known.IndexOf('\n');
        if (cut > 0) scene.Looks = known.Substring(0, cut);
        values = new Values(cut > 0 ? known.Substring(cut + 1) : null, random);
        arms.Add(new Arm { Name = "wait" });
        if (goal) arms.Add(new Arm { Name = "goal", Goal = true });
        foreach (Hands.Named one in actions) arms.Add(new Arm { Name = one.Name, Steps = one.Steps });
        for (int i = 0; i < 4; i++) if ((has & 1 << i) != 0) arms.Add(new Arm { Name = new[] { "left", "right", "up", "down" }[i], Keys = 1 << i });
        if (has != 0) for (int kind = 0; kind < Scene.Kinds; kind++)
        {
            arms.Add(new Arm { Name = "toward " + kind, Keys = Toward, Kind = kind });
            arms.Add(new Arm { Name = "away " + kind, Keys = Away, Kind = kind });
        }
    }

    public string Known { get { string text = values.Text(); return text == null ? null : scene.Looks + "\n" + text; } }
    // What the own figure looks like, for the next time
    public string Figure { get { return scene.Figure; } set { scene.Figure = value; } }
    public bool Sees { get { return nearest >= 0 || me != null; } }
    public Thing? Me { get { return me; } }

    // The round is over. lost: when nothing else says how it went, its end is what there is to learn from.
    public void End(bool lost, double now) { End(lost ? -1 : 0, now); }

    // result: 1 for a round that was won, -1 for one that was lost, and 0 when nobody knows
    public void End(int result, double now)
    {
        if (result != 0 && gauges.Count == 0 && lateness == 0) Gain(result, 0, armAt + Hold);
        Settle(double.MaxValue);
        scene.Forget(); foreach (Gauge one in gauges) one.Again();
        arm = null; me = null; nearest = -1; seenAt = -1; pressed.Clear(); Hands.Clear();
    }

    // Something got better or worse. late: how long ago that may have been.
    public void Gain(double gain, double late, double now)
    {
        if (gain == 0) return;
        Gains++; Total += gain; lateness = Math.Max(lateness, late);
        // Which of the last choices did it? Most likely one that did the same before, and rather a late one than an early one.
        var parts = new double[open.Count];
        double sum = 0;
        for (int i = 0; i < parts.Length; i++)
        {
            double since = now - open[i].At;
            if (since < 0 || since > Window + late) continue;
            sum += parts[i] = (0.03 * Math.Abs(gain) + Math.Max(0, open[i].Effect * Math.Sign(gain))) * Math.Exp(-Math.Max(0, since - late) / 350);
        }
        for (int i = 0; i < parts.Length && sum > 0; i++) open[i].Gain += gain * parts[i] / sum;
    }

    // A new picture. told: what the play already follows, or null. own: the figure, if it is known.
    public void Look(Func<int, int, int> at, int wide, int high, double now, List<Thing> told, Thing? own)
    {
        this.wide = wide; this.high = high; Looks++;
        double passed = seenAt < 0 ? 0 : Math.Min(60, now - seenAt);
        seenAt = now;
        foreach (Gauge one in gauges) Gain(one.See(at, wide, high, now), 0, now);
        List<Thing> things;
        {
            // Whatever goes where the keys say is the own figure. The picture is a little behind the keys.
            int keys = 0;
            while (pressed.Count > 1 && pressed[1][0] <= now - 90) pressed.RemoveAt(0);
            if (pressed.Count > 0 && pressed[0][0] <= now - 90) keys = (int)pressed[0][1];
            things = scene.See(at, wide, high, now, has == 0 ? -1 : keys & Ways, passed, gauges);
            if (own == null) own = scene.Own;
            else { Thing one = own.Value; one.Reaches = scene.Reaching(one); own = one; }
            if (told != null)
            {
                // The places are known better, but not whether a part of it suddenly comes out.
                things = new List<Thing>();
                foreach (Thing one in told) { Thing seen = one; seen.Reaches = scene.Reaching(one); things.Add(seen); }
            }
        }
        me = own;
        if (me != null) WithOwn++;
        there = new bool[Scene.Kinds];
        nearest = -1;
        double least = 1e18;
        var closest = new double[Scene.Kinds];
        foreach (Thing one in things)
        {
            // Without a figure, what moves most is what matters.
            double far = me != null ? Gap(one) : 1e6 - Math.Abs(one.VX) - Math.Abs(one.VY);
            if (one.Kind < 0 || one.Kind >= Scene.Kinds) continue;
            if (!there[one.Kind] || far < closest[one.Kind]) { there[one.Kind] = true; near[one.Kind] = one; closest[one.Kind] = far; }
            if (far < least) { least = far; nearest = one.Kind; }
        }
    }

    // How far two things are apart, from edge to edge, in sizes of the own figure
    private double Gap(Thing one)
    {
        Thing own = me.Value;
        double x = Math.Abs(one.X - own.X) - (one.W + own.W) / 2, y = Math.Abs(one.Y - own.Y) - (one.H + own.H) / 2;
        return (x > 0 && y > 0 ? Math.Sqrt(x * x + y * y) : Math.Max(x, y)) / Math.Max(high * 0.03, (own.W + own.H) / 2);
    }

    private static readonly double[] Edges = { 0, 0.3, 0.7, 1.2, 2, 3.5 };
    private static int BinOf(double gap) { for (int i = 0; i < Edges.Length; i++) if (gap < Edges[i]) return i; return Edges.Length; }

    // What can be said about now, in a few rough words. Each of them has its own share in the worth of an action.
    private List<string> Situation()
    {
        var all = new List<string> { "" };
        string full = "";
        for (int i = 0; i < gauges.Count && i < 3; i++) if (gauges[i].Share >= 0) { string level = "l" + i + (int)Math.Min(3, gauges[i].Share * 4); all.Add(level); full += level; }
        for (int kind = 0; kind < Scene.Kinds; kind++)
        {
            if (!there[kind]) continue;
            Thing one = near[kind];
            if (me == null)
            {
                int x = (int)Math.Max(0, Math.Min(15, one.X * 16 / wide)), y = (int)Math.Max(0, Math.Min(11, one.Y * 12 / high));
                string way = (one.VX > 0.02 ? ">" : one.VX < -0.02 ? "<" : "") + (one.VY > 0.02 ? "v" : one.VY < -0.02 ? "^" : "");
                all.Add("p" + kind + x + "," + y); all.Add("m" + kind + x + "," + y + way); all.Add("q" + kind + x / 2 + "," + y / 2 + full);
                continue;
            }
            Thing own = me.Value;
            double gap = Gap(one), dx = one.X - own.X, dy = one.Y - own.Y, closing = -(dx * (one.VX - own.VX) + dy * (one.VY - own.VY)) / Math.Max(1, Math.Sqrt(dx * dx + dy * dy)) / high;
            string bin = "g" + kind + BinOf(gap), level = dy < -(one.H + own.H) / 3 ? "u" : dy > (one.H + own.H) / 3 ? "d" : "=", moves = (closing > 0.0001 ? "+" : closing < -0.0001 ? "-" : "") + (one.Reaches ? "!" : "") + (own.Reaches ? "o" : "");
            all.Add(bin + level); all.Add("c" + bin + moves);
            if (kind == nearest) { all.Add("s" + bin + level + (dx > 0 ? "r" : "l")); if (full != "") all.Add("n" + bin + full); }
        }
        return all;
    }

    // Which keys are down now. goalKeys: what would be done without this.
    public int Decide(double now, int goalKeys)
    {
        int keys = Held = Choose(now, goalKeys);
        if (pressed.Count == 0 || (int)pressed[pressed.Count - 1][1] != keys) pressed.Add(new[] { now, keys });
        return keys;
    }

    private int Choose(double now, int goalKeys)
    {
        if (Hands.Busy) { int down = Hands.At(now); if (Hands.Busy) return Turned(down, nearest); }
        List<string> traits = Situation();
        string here = string.Join(" ", traits.ToArray());
        bool same = arm != null && arm.Steps == null && now - armAt < (here == situation ? Hold : Hold / 2);
        if (same) return KeysOf(arm, goalKeys);
        Arm best = null;
        double most = -1e18, sure = -1e18;
        foreach (Arm one in arms)
        {
            if (one.Kind >= 0 && (!there[one.Kind] || me == null)) continue;
            double mean, pick = values.Draw(one.Name, traits, out mean) + (one.Goal ? 0.3 * values.Scale : 0);
            if (Chance) pick = random.NextDouble();
            sure = Math.Max(sure, mean);
            if (pick > most) { most = pick; best = one; }
        }
        Settle(now);
        arm = best; armAt = now; situation = here; Done++;
        var made = new Try { At = now, Traits = new List<string>(), Sure = Chance ? 0 : sure };
        foreach (string trait in traits) made.Traits.Add(best.Name + "|" + trait);
        made.Effect = values.Effect(made.Traits);
        open.Add(made);
        if (best.Steps == null) return KeysOf(best, goalKeys);
        Hands.Play(best.Steps, now);
        return Turned(Hands.At(now), nearest);
    }

    // What came of a choice is known after a while: its own share, and what the next choices made of the situation that it left.
    private void Settle(double now)
    {
        bool end = now == double.MaxValue;
        while (open.Count > 0 && (end || open.Count > Ahead && now - open[Ahead].At > Window + lateness))
        {
            int last = Math.Min(Ahead, open.Count - 1);
            double worth = end && last == open.Count - 1 ? open[last].Gain : open[last].Sure;
            for (int i = last - 1; i >= 0; i--) worth = open[i].Gain + Math.Pow(Kept, (open[i + 1].At - open[i].At) / 1000) * ((1 - Trust) * open[i + 1].Sure + Trust * worth);
            // Without anything that says what is good there is nothing to learn.
            if (!Chance && Gains > 0) values.Learn(open[0].Traits, worth, open[0].Gain);
            open.RemoveAt(0);
        }
    }

    private int KeysOf(Arm one, int goalKeys) { return one.Goal ? goalKeys : Turned(one.Keys, one.Kind >= 0 ? one.Kind : nearest); }

    // Toward and away as the keys of the game
    private int Turned(int keys, int kind)
    {
        int plain = keys & ~(Toward | Away);
        if ((keys & (Toward | Away)) == 0 || kind < 0 || !there[kind] || me == null) return plain;
        double x = (has & 3) == 0 ? 0 : near[kind].X - me.Value.X, y = (has & 12) == 0 || (plain & 12) != 0 || keys >= Button && plain != 0 ? 0 : near[kind].Y - me.Value.Y, far = Math.Sqrt(x * x + y * y);
        if (far < 1) return plain;
        if ((keys & Away) != 0) { x = -x; y = -y; }
        return plain | ((x / far > 0.38 ? Right : x / far < -0.38 ? Left : 0) | (y / far > 0.38 ? Down : y / far < -0.38 ? Up : 0)) & has;
    }

    public string Best() { return values.Best(arms.ConvertAll(delegate(Arm one) { return one.Name; })); }
}

// The worth of an action as a sum of shares, one for each thing that can be said about the situation. Each share knows how sure it is, so
// what was hardly tried is tried more, and what was tried long ago counts less and less.
internal sealed class Values
{
    // Worth: with all that follows. Effect: only what it does by itself.
    private sealed class Share { public double Worth, Effect, Doubt; public int Used; }
    private readonly Dictionary<string, Share> shares = new Dictionary<string, Share>();
    private readonly Random random;
    private double spread, seen;
    // What is kept for a game must not be larger than src/play-learning.cjs takes. What was used most comes first. The
    // looks of the kinds and the names of the actions come on top of it.
    private const int Longest = 15500;

    // How much what comes of a choice goes up and down in this game
    public double Scale { get { return seen > 0 ? Math.Sqrt(spread) : 0; } }

    public Values(string known, Random random)
    {
        this.random = random;
        if (string.IsNullOrEmpty(known)) return;
        string[] lines = known.Split('\n');
        double value;
        if (!double.TryParse(lines[0], NumberStyles.Float, CultureInfo.InvariantCulture, out value) || !(value > 0)) return;
        spread = value; seen = 30;
        string arm = "";
        for (int i = 1; i < lines.Length; i++)
        {
            if (lines[i].StartsWith("|")) { arm = lines[i].Substring(1); continue; }
            string[] parts = lines[i].Split(' ');
            double worth, doubt, effect;
            // Another day it can be different, so it is a little less sure than it was.
            if (parts.Length == 4 && Read(parts[1], out worth) && Read(parts[2], out doubt) && Read(parts[3], out effect))
                shares[arm + "|" + parts[0]] = new Share { Worth = worth, Effect = effect, Doubt = Math.Max(0.06, Math.Min(First, doubt * 1.5)), Used = 3 };
        }
    }

    private static bool Read(string text, out double value) { return double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out value); }
    private static string Short(double value) { return Math.Abs(value) < 0.0005 ? "0" : value.ToString("G2", CultureInfo.InvariantCulture); }

    public string Text()
    {
        if (seen < 1) return null;
        var list = new List<KeyValuePair<string, Share>>();
        foreach (var one in shares) if (one.Value.Used >= 3) list.Add(one);
        list.Sort(delegate(KeyValuePair<string, Share> a, KeyValuePair<string, Share> b) { return b.Value.Used.CompareTo(a.Value.Used); });
        // By action, so that its name is there only once
        var byArm = new SortedDictionary<string, StringBuilder>(StringComparer.Ordinal);
        int length = 0;
        foreach (var one in list)
        {
            int cut = one.Key.IndexOf('|');
            string arm = one.Key.Substring(0, cut), line = "\n" + one.Key.Substring(cut + 1) + " " + Short(one.Value.Worth) + " " + Short(one.Value.Doubt) + " " + Short(one.Value.Effect);
            if ((length += line.Length + 1) > Longest) break;
            StringBuilder lines;
            if (!byArm.TryGetValue(arm, out lines)) byArm[arm] = lines = new StringBuilder();
            lines.Append(line);
        }
        var text = new StringBuilder(spread.ToString("G4", CultureInfo.InvariantCulture));
        foreach (var one in byArm) text.Append("\n|").Append(one.Key).Append(one.Value);
        return text.ToString();
    }

    // Doubt is in parts of the spread, so that it does not matter how many points a game gives.
    private const double First = 0.35, Drift = 0.0015;

    public double Draw(string arm, List<string> traits, out double mean)
    {
        double doubt = 0;
        mean = 0;
        foreach (string trait in traits) { Share one; if (shares.TryGetValue(arm + "|" + trait, out one)) { mean += one.Worth; doubt += one.Doubt; } else doubt += First; }
        // Two numbers by chance make one that is mostly near the middle.
        double chance = Math.Sqrt(-2 * Math.Log(1 - random.NextDouble())) * Math.Cos(2 * Math.PI * random.NextDouble());
        return mean + chance * 0.6 * Math.Sqrt(doubt) * (seen > 0 ? Scale : 1);
    }

    public double Effect(List<string> traits) { double sum = 0; foreach (string trait in traits) { Share one; if (shares.TryGetValue(trait, out one)) sum += one.Effect; } return sum; }

    public void Learn(List<string> traits, double gain, double effect)
    {
        double mean = 0, doubt = 1, known = Effect(traits);
        var all = new List<Share>();
        foreach (string trait in traits) { Share one; if (!shares.TryGetValue(trait, out one)) shares[trait] = one = new Share { Doubt = First }; all.Add(one); mean += one.Worth; doubt += one.Doubt; }
        double off = gain - mean;
        seen++;
        spread += (off * off - spread) * Math.Max(0.01, 1 / seen);
        foreach (Share one in all) { double part = one.Doubt / doubt; one.Worth += part * off; one.Effect += part * (effect - known); one.Doubt = Math.Min(First, one.Doubt * (1 - part) + Drift); one.Used++; }
    }

    // What does best on the whole, once that is known
    public string Best(List<string> arms)
    {
        string best = null;
        double most = -1e18;
        foreach (string arm in arms) { Share one; if (shares.TryGetValue(arm + "|", out one) && one.Used >= 10 && one.Worth > most) { most = one.Worth; best = arm; } }
        return best;
    }
}

// Presses short sequences. A step that begins late moves everything after it instead of getting shorter, so a game that looks at the keys
// once in each of its pictures sees every one of them.
internal sealed class Hands
{
    public struct Step { public int Keys; public double Time; public Step(int keys, double time) { Keys = keys; Time = time; } }
    public sealed class Named { public string Name; public List<Step> Steps; }
    public const double Least = 36;
    private readonly List<Step> steps = new List<Step>();
    private int at;
    private double since;
    public bool Busy { get { return at < steps.Count; } }

    public void Clear() { steps.Clear(); at = 0; }

    public void Play(List<Step> list, double now)
    {
        Clear();
        foreach (Step one in list)
        {
            // The same key twice in a row has to come up in between.
            if (steps.Count > 0)
            {
                int last = steps[steps.Count - 1].Keys, again = last & one.Keys;
                if ((again & Actor.Buttons) != 0 || again != 0 && last == one.Keys) steps.Add(new Step(one.Keys & ~again, Least));
            }
            steps.Add(new Step(one.Keys, Math.Max(Least, one.Time)));
        }
        // And up at the end, so that the next one is a new press.
        steps.Add(new Step(0, Least));
        since = now;
    }

    // What is down now. Each step is given out at least once and then stays for its whole time.
    public int At(double now)
    {
        if (Busy && now - since >= steps[at].Time) { at++; since = now; }
        return Busy ? steps[at].Keys : 0;
    }
}

// How full something is that shows how it goes, such as a bar for health, energy, or time. better: 1 when more is good, -1 when less is
// good, and 0 when it only says what is possible. The place is given in parts of the picture.
internal sealed class Gauge
{
    public readonly double Left, Top, Right, Bottom;
    private readonly int better;
    private int[] first;
    private Bar bar;
    // Which end stays as it was: 1 the first one, -1 the last one, 0 not known yet
    private int anchor, doubt;
    private bool fills;
    private double steady = -1, changedAt;
    public double Share = -1;

    public Gauge(double left, double top, double right, double bottom, int better) { Left = left; Top = top; Right = right; Bottom = bottom; this.better = better; }

    public void Again() { first = null; steady = -1; }

    private static int Off(int a, int b) { return Math.Abs((a >> 16 & 255) - (b >> 16 & 255)) + Math.Abs((a >> 8 & 255) - (b >> 8 & 255)) + Math.Abs((a & 255) - (b & 255)); }
    private static double Strong(int color) { int r = color >> 16 & 255, g = color >> 8 & 255, b = color & 255, high = Math.Max(r, Math.Max(g, b)); return (high - Math.Min(r, Math.Min(g, b))) / 255.0 + high / 255.0; }

    // Gives what was gained since the last look.
    public double See(Func<int, int, int> at, int wide, int high, double now)
    {
        int left = (int)(Left * wide), right = Math.Min(wide, (int)(Right * wide)), top = (int)(Top * high), bottom = Math.Min(high, (int)(Bottom * high));
        bool upright = bottom - top > right - left;
        int length = upright ? bottom - top : right - left;
        if (length < 12) return 0;
        var row = new int[length];
        // An upright one is read from below.
        for (int i = 0; i < length; i++) row[i] = upright ? at((left + right) / 2, bottom - 1 - i) : at(left + i, (top + bottom) / 2);
        if (first == null || first.Length != length) { first = row; if (anchor != 0) { bar = new Bar(); bar.See(Turned(fills ? null : row)); } return 0; }
        int edge = Math.Max(1, length / 20);
        if (anchor == 0)
        {
            bool one = Off(row[edge], first[edge]) > 110, other = Off(row[length - 1 - edge], first[length - 1 - edge]) > 110;
            if (one == other) { doubt = 0; return 0; }
            if (++doubt < 3) return 0;
            anchor = one ? -1 : 1;
            // It was empty and begins to fill when what comes in is the stronger color.
            int place = one ? edge : length - 1 - edge;
            fills = Strong(row[place]) > Strong(first[place]) + 0.1;
            bar = new Bar(); bar.See(Turned(first));
            steady = fills ? 0 : bar.Share; changedAt = now;
        }
        bar.See(Turned(row));
        double share = fills ? 1 - bar.Share : bar.Share, gain = 0;
        // Flashes are over quickly.
        if (Math.Abs(share - steady) < 0.012) changedAt = now;
        else if (now - changedAt > 50) { gain = share - steady; steady = share; changedAt = now; }
        Share = share;
        // Filled again at once is the next round, and nothing that was done well.
        return Math.Abs(gain) > 0.7 ? 0 : gain * better;
    }

    private int[] Turned(int[] row) { var turned = (int[])(row ?? first).Clone(); if (anchor < 0) Array.Reverse(turned); return turned; }
}

// Tells what moves from what stands still behind it, also when the whole picture scrolls sideways, and follows each of them.
internal sealed class Scene
{
    public const int Kinds = 3;
    private sealed class Track
    {
        // X and Y: the middle of the body. Front and Rear: how far it goes to the right and to the left now.
        public double X, Y, VX, VY, Half, H, Front, Rear, At, Born, BornX, BornY, UsualRight, UsualLeft, MostRight, MostLeft, ReachAt = -1e9, Obeys, World, Count;
        public float[] Shades = new float[512];
        public double Known;
        public int Kind = -1, Seen, Id;
        public bool Went, Compared;
        // How long it has moved together with something larger that it touches
        public double Joined;
        // Where it was a moment ago: time, middle, top, bottom, and half of the width. Words are read more slowly than it moves.
        public readonly List<double[]> Was = new List<double[]>();
        // When the name of a target was last read over it
        public double NamedAt = -1e9;
        public string Name;
        // When it last touched something else that moves: what it does then says little about it.
        public double Touched = -1e9, Strange;
        // How much its size jumps about, as a share of it
        public double Wobble;
        // Where it was, ten times a second, and when it began, stopped, or turned
        public readonly List<double[]> Path = new List<double[]>();
        public readonly List<double> Turns = new List<double>();
        public int Across, Upright;
        // It does the same over and over, as what belongs to the scene does.
        public bool Repeats;
        public double CheckedAt;
        public int Again;
        // What it looked like when that was found out, and since when its way is noted
        public float[] Looked;
        public double PathFrom;
        public int Jumped;
        // It goes where the cursor goes, so it is only a pointer that the game draws.
        public bool Points;
        public double PointedAt;
        public int Pointed;
        // Where it stood last, and when it left that
        public double StoodX, StoodY, StirredAt = -1e9;
    }

    // Somebody who is worth a fight, and who stays the same one when the track is lost, such as behind somebody else or while standing still.
    private sealed class Foe { public float[] Look; public double X, Y, VX, VY, W, H, World, At, Off, Follows, Known; public bool Hidden; public Track On; public int Id; }
    private readonly List<Foe> foes = new List<Foe>();
    // What was found to repeat itself: its look, and between which places. Its next track is known right away.
    private sealed class Prop { public float[] Look; public double Left, Right, Top, Bottom; }
    private readonly List<Prop> props = new List<Prop>();
    // The size of the own figure, to compare others with
    private double ownTall, ownBroad, mixedUp, trust, ownFollows;
    private int foeCount;
    // Where the cursor was in the last time: when, and where in the picture
    private readonly List<double[]> cursor = new List<double[]>();
    // What the pointer of the game looks like, how far beside the cursor it is, and how long after it
    private float[] pointer;
    private double pointerX, pointerY, pointerLate, pointerWide, pointerTall;
    // Somebody asks for the opponents.
    private bool judges;

    private const int Columns = 192, Room = Columns * 5, Most = 14, Least = 60;
    private readonly List<Track> tracks = new List<Track>();
    private readonly float[][] looks = new float[Kinds][];
    private Track own, measured;
    private float[] figure;
    private int rows, wide, high, shift, count;
    private double size;
    private int[] now, back, maybe;
    private double[] since;
    private bool[] known;

    public Actor.Thing? Own { get { return own == null || lastAt - own.At > 400 ? (Actor.Thing?)null : Of(own); } }
    private double lastAt;

    // A name that was read over a figure says more than what follows the keys: somebody else can happen to go the same way.
    private const double NameHolds = 2500;
    private Track named;
    private double namedAt = -1e9;

    // The words that stand over a figure. x: their middle, y: their lower edge, tall: their height, in points of the picture. at: when the picture was taken in
    // which they were read. mine: it is the own figure, and otherwise a target. name: what was read. Gives whether a figure stood below them.
    public bool Named(double x, double y, double tall, double at, double now, bool mine, string name = null)
    {
        tall = Math.Max(tall, size);
        Track best = null;
        double least = 1e18;
        foreach (Track one in tracks)
        {
            double[] then = null;
            foreach (double[] was in one.Was) if (then == null || Math.Abs(was[0] - at) < Math.Abs(then[0] - at)) then = was;
            if (then == null || Math.Abs(then[0] - at) > 200) continue;
            double aside = Math.Abs(then[1] - x), below = then[2] - y;
            // Its box may begin above the words, when they move along with it. But it has to go on below them, or it is only the words.
            if (aside > then[4] + tall * 1.5 || below > Math.Max(tall * 3, (then[3] - then[2]) * 0.5) || then[3] < y + tall) continue;
            // Something that has not gone anywhere can be a light. Of two that touch, it stays with the one it was.
            double off = aside / (then[4] + tall) + Math.Max(0, below) / tall * 0.3 + (one.Went ? 0 : 0.6) - ((mine ? one == own : now - one.NamedAt < 4000) ? 0.2 : 0);
            if (off < least) { least = off; best = one; }
        }
        if (!mine)
        {
            if (best == null) return false;
            // Nobody else has the same name. Who had it was something else, such as the place where the figure stood.
            if (name != null) foreach (Track one in tracks) if (one != best && one.Name == name) one.NamedAt = -1e9;
            best.NamedAt = now; best.Name = name;
            return true;
        }
        namedAt = now; named = best;
        if (best == null)
        {
            // What stands still is not seen, and keeps its place below the name. Otherwise what followed the keys was somebody else.
            if (own != null && lastAt - own.At >= 200 && Math.Abs(own.X - x) < own.Half * 2 + tall * 2 && own.Y > y && own.Y - y < own.H + tall * 3) named = own;
            else if (own != null) { own.Obeys = Math.Min(own.Obeys, 0); own = null; }
            return false;
        }
        foreach (Track one in tracks) if (one != best) one.Obeys = Math.Min(one.Obeys, 0);
        best.Obeys = 4; own = best;
        return true;
    }

    // Whether the name of a target was read over it in the last time
    public bool Marked(int id, double now) { foreach (Track one in tracks) if (one.Id == id) return now - one.NamedAt < 4000; return false; }

    // What begins to move where somebody with this name stood is that one.
    public void Mark(int id, string name, double now) { foreach (Track one in tracks) if (one.Id == id) { one.NamedAt = now; one.Name = name; } else if (one.Name == name) one.NamedAt = -1e9; }

    public bool Reaching(Actor.Thing thing)
    {
        foreach (Track one in tracks) if (lastAt - one.ReachAt < 50 && one.H > thing.H * 0.5 && Math.Abs(one.X - thing.X) < (one.Half + thing.W / 2) * 0.7 && Math.Abs(one.Y - thing.Y) < (one.H + thing.H) * 0.35) return true;
        return false;
    }

    public void Forget() { now = null; tracks.Clear(); own = named = null; namedAt = -1e9; foes.Clear(); props.Clear(); cursor.Clear(); }

    // Who can be fought, out of everything that moves. Sparks, things that fly by, and what belongs to the scene are left out as soon as somebody is known.
    // Until then everything counts, because in some games simple things are all there is. Somebody known who cannot be seen for a moment is where they were.
    public List<Actor.Thing> Opponents(List<Actor.Thing> things)
    {
        judges = true;
        Recognize();
        var found = new List<Actor.Thing>();
        foreach (Foe one in foes)
        {
            if (one.On != null && lastAt - one.On.At < 120) { Actor.Thing it = Of(one.On); it.Known = true; found.Add(it); continue; }
            // In front of somebody or behind them: they are one for as long as that one stays there.
            bool behind = one.Hidden && lastAt - one.At < 4000 && tracks.Exists(delegate(Track it) { return it.At == lastAt && it.Went && it != one.On && it.H > one.H * 0.5 && Math.Abs(it.World - one.World) < it.Half + one.W / 2 && Math.Abs(it.Y - one.Y) < (it.H + one.H) * 0.4; });
            if (behind || lastAt - one.At < (one.Hidden ? 700 : 250)) found.Add(new Actor.Thing { X = one.World - shift * size, Y = one.Y, W = one.W, H = one.H, Kind = 0, Id = -one.Id, Known = true, FromX = one.World - shift * size, FromY = one.Y });
        }
        // Who was there a moment ago comes back, and nothing else is worth it until then.
        if (found.Count > 0 || foes.Exists(delegate(Foe one) { return lastAt - one.At < 3000; })) return found;
        foreach (Actor.Thing one in things) { Track track = ById(one.Id); if (track == null || !track.Repeats) found.Add(one); }
        return found.Count > 0 ? found : things;
    }

    // Where the cursor of Windows is, in points of the picture. A game can draw its own pointer there, and that moves like somebody.
    public void Cursor(double x, double y, double time)
    {
        cursor.Add(new[] { time, x, y });
        while (time - cursor[0][0] > 1200) cursor.RemoveAt(0);
    }

    private bool CursorAt(double time, out double x, out double y)
    {
        x = y = 0;
        for (int i = cursor.Count - 1; i > 0; i--)
        {
            double[] a = cursor[i - 1], b = cursor[i];
            if (time < a[0] || time > b[0]) continue;
            double part = b[0] > a[0] ? (time - a[0]) / (b[0] - a[0]) : 1;
            x = a[1] + part * (b[1] - a[1]); y = a[2] + part * (b[2] - a[2]);
            return true;
        }
        return false;
    }

    // Finds out whether something small goes exactly where the cursor goes. An aim that follows somebody comes near to that, but it is behind them, and it
    // gets to them from somewhere else. So only a way of the cursor that is not straight and even says something, and the thing has to come after it.
    private void Point(Track one)
    {
        if (one.At != lastAt || one.Seen > 4 && lastAt - one.PointedAt < 60) return;
        one.PointedAt = lastAt;
        double broad = one.Half * 2, x, y, soonX, soonY, laterX, laterY;
        if (Math.Max(broad, one.H) > high * 0.13) { one.Points = false; return; }
        // While it jumps, the next picture is enough to be far off.
        if (pointer != null && !one.Points && CursorAt(lastAt - pointerLate, out x, out y) && CursorAt(lastAt - pointerLate - 20, out soonX, out soonY) && CursorAt(Math.Min(cursor[cursor.Count - 1][0], lastAt - pointerLate + 20), out laterX, out laterY)
            && Math.Abs(one.X - x - pointerX) < size * 3 + Math.Max(Math.Abs(soonX - x), Math.Abs(laterX - x)) && Math.Abs(one.Y - y - pointerY) < size * 3 + Math.Max(Math.Abs(soonY - y), Math.Abs(laterY - y))
            && broad < pointerWide * 1.7 && one.H < pointerTall * 1.7 && Alike(one.Shades, Math.Max(1, one.Known), pointer, 1) > 0.7) { one.Points = true; return; }
        if (one.Was.Count < 8 || lastAt - one.Was[0][0] < 250) return;
        double[] first = one.Was[0], last = one.Was[one.Was.Count - 1];
        bool against = false;
        for (double late = 0; late <= 125; late += 12.5)
        {
            double left = 1e18, right = -1e18, top = 1e18, bottom = -1e18, bend = 0, fromX, fromY, toX, toY;
            if (!CursorAt(first[0] - late, out fromX, out fromY) || !CursorAt(last[0] - late, out toX, out toY)) continue;
            foreach (double[] was in one.Was)
            {
                if (!CursorAt(was[0] - late, out x, out y)) continue;
                double part = (was[0] - first[0]) / (last[0] - first[0]), aside = was[1] - x, below = (was[2] + was[3]) / 2 - y;
                bend = Math.Max(bend, Math.Abs(fromX + part * (toX - fromX) - x) + Math.Abs(fromY + part * (toY - fromY) - y));
                left = Math.Min(left, aside); right = Math.Max(right, aside); top = Math.Min(top, below); bottom = Math.Max(bottom, below);
            }
            if (bend < size * 5) continue;
            double offX = (left + right) / 2, offY = (top + bottom) / 2;
            if (right - left > size * 2.2 || bottom - top > size * 2.2 || Math.Abs(offX) > broad + size * 2 || Math.Abs(offY) > one.H + size * 2) { against = true; continue; }
            // What looks unlike the pointer that is known is rather what the cursor is after.
            if (++one.Pointed < (pointer == null || Alike(one.Shades, Math.Max(1, one.Known), pointer, 1) > 0.3 ? 2 : 12)) return;
            one.Points = true;
            if (pointer == null) pointer = new float[512];
            Learn(pointer, one, pointerWide == 0 ? 1 : 0.2f);
            pointerX = offX; pointerY = offY; pointerLate = late; pointerWide = Math.Max(broad, size * 2); pointerTall = Math.Max(one.H, size * 2);
            return;
        }
        if (against) { one.Points = false; one.Pointed = 0; }
    }

    private Track ById(int id) { foreach (Track one in tracks) if (one.Id == id) return one; return null; }

    private void Recognize()
    {
        if (own != null && own.At == lastAt && own.Obeys > 1.5 && lastAt - own.Touched > 200)
        {
            // The size of who was taken for it before says nothing about this one.
            double part = ownTall == 0 || measured != own && trust < 1500 ? 1 : 0.02;
            measured = own;
            ownTall += part * (own.H - ownTall); ownBroad += part * (own.Half * 2 - ownBroad);
        }
        foreach (Track one in tracks) if (one.At == lastAt) Watch(one);
        // A track that only rides along on somebody who already has one, after the two touched
        tracks.RemoveAll(delegate(Track one)
        {
            if (one == own || lastAt - one.Touched > 50 || foes.Exists(delegate(Foe foe) { return foe.On == one; })) return false;
            foreach (Track other in tracks)
                if (other != one && other.At == lastAt && Math.Abs(one.X - other.X) < other.Half && Math.Abs(one.Y - other.Y) < other.H * 0.4 && one.Half < other.Half * 2 && (other == own || foes.Exists(delegate(Foe foe) { return foe.On == other; }))
                    && Alike(one.Shades, Math.Max(1, one.Known), other.Shades, Math.Max(1, other.Known)) > 0.5) return true;
            return false;
        });
        foreach (Foe one in foes)
        {
            if (one.On != null && (one.On == own || one.On.Repeats || one.On.Points || !tracks.Contains(one.On))) { if (one.On == own || one.On.Repeats || one.On.Points) one.At = -1e9; one.On = null; }
            if (one.On == null) continue;
            double like = Alike(one.On.Shades, Math.Max(1, one.On.Known), one.Look, 1);
            one.Off = like < 0.25 ? one.Off + 1 : 0;
            // The track went over to something else that was near.
            if (one.Off > 25) { one.On = null; one.Off = 0; continue; }
            Track other = lastAt - one.On.At > 30 || like < 0.5 ? Search(one, lastAt - one.On.At > 30 ? 0.5 : Math.Max(0.5, like + 0.2)) : null;
            if (other != null) { one.On = other; one.Off = 0; }
            if (one.On.At != lastAt) { one.Hidden = one.On.Touched > one.On.At - 100; continue; }
            one.X = one.On.X; one.Y = one.On.Y; one.World = one.On.World; one.VX = one.On.VX; one.VY = one.On.VY; one.W = one.On.Half * 2; one.H = one.On.H; one.At = lastAt; one.Hidden = lastAt - one.On.Touched < 100;
            if (lastAt - one.On.Touched > 200 && like > 0.5) Learn(one.Look, one.On, 0.005f);
        }
        // Whoever looks just like the own figure was the own figure, taken for somebody else while that was not known.
        foes.RemoveAll(delegate(Foe one) { return lastAt - one.At > 20000 || trust > 1500 && Alike(one.Look, 1, figure, 1) > 0.8; });
        // Who comes out again looks the same, and cannot have gone far.
        foreach (Foe one in foes)
        {
            if (one.On != null) continue;
            Track best = Search(one, 0.5);
            if (best != null) { one.On = best; one.At = lastAt; one.Off = 0; }
        }
        foreach (Track one in tracks)
        {
            if (one == own || one.At != lastAt || foes.Count >= 8 || foes.Exists(delegate(Foe foe) { return foe.On == one; }) || !Fights(one) || trust > 1500 && own == null && Like(one) > 0.5) continue;
            var look = new float[512];
            Learn(look, one, 1);
            foes.Add(new Foe { Look = look, On = one, Id = ++foeCount, At = lastAt, X = one.X, Y = one.Y, World = one.World, W = one.Half * 2, H = one.H });
        }
    }

    // The track near the last place of somebody that looks more like them than this
    private Track Search(Foe who, double most)
    {
        Track best = null;
        foreach (Track track in tracks)
        {
            if (track == own || track == who.On || track.Repeats || track.Points || track.Seen < 3 || track.At != lastAt || track.H < who.H * 0.5 || track.H > who.H * 1.8 || Math.Abs(track.World - who.World) + Math.Abs(track.Y - who.Y) > who.H * 1.5 + (lastAt - who.At) * high * 0.0012 || foes.Exists(delegate(Foe other) { return other.On == track; })) continue;
            double like = Alike(track.Shades, Math.Max(1, track.Known), who.Look, 1);
            if (like > most) { most = like; best = track; }
        }
        return best;
    }

    private static void Learn(float[] look, Track from, float part) { for (int i = 0; i < 512; i++) look[i] += part * ((float)(from.Shades[i] / Math.Max(1, from.Known)) - look[i]); }

    // Whether it behaves like somebody. What is about as large as the own figure needs less to show it than something much smaller, larger, or flatter.
    private bool Fights(Track one)
    {
        double age = lastAt - one.Born, broad = one.Half * 2;
        if (!one.Went || one.Points || one.Repeats || ownTall == 0 || age < 600 || one.Wobble > 0.35 || lastAt - one.Touched < 100 && (age < 1500 || one.Wobble > 0.15)) return false;
        double least = 1e18, most = -1e18, low = 1e18, top = -1e18;
        // Where it was lately. A jump is another part of it that is seen now, and no way that it went.
        for (int i = one.Path.Count - 1, last = Math.Max(one.Jumped, i - 30); i >= last; i--)
        {
            double[] at = one.Path[i];
            least = Math.Min(least, at[0]); most = Math.Max(most, at[0]); low = Math.Min(low, at[1]); top = Math.Max(top, at[1]);
        }
        // A light or a flag moves, but stays in its place.
        if (Math.Max(most - least, top - low) < Math.Max(ownTall, Math.Max(broad, one.H)) * 1.1) return false;
        double tall = one.H / ownTall, shape = broad / one.H / (ownBroad / ownTall), area = broad * one.H / (ownBroad * ownTall);
        if (tall > 0.55 && tall < 2 && shape > 0.3 && shape < 3 && area > 0.35 && area < 5) return true;
        if (age < 1500 || shape > 4) return false;
        // Something large that only passes by, such as a cloud or a train, never changes its mind.
        if (tall >= 2 && tall < 6 && shape > 0.3 && shape < 3 && one.Turns.Count > 0) return true;
        // Nobody turns after equal times.
        if (one.Turns.Count < 4) return false;
        double quick = 1e18, slow = 0;
        for (int i = 1; i < one.Turns.Count; i++) { double between = one.Turns[i] - one.Turns[i - 1]; quick = Math.Min(quick, between); slow = Math.Max(slow, between); }
        return quick < slow * 0.65;
    }

    // Notes where something goes and when it changes its mind, and finds out whether it does the same over and over.
    private void Watch(Track one)
    {
        bool alone = lastAt - one.Touched > 150;
        double pace = high * 0.0004;
        int across = Math.Abs(one.VX) > pace * 0.25 ? Math.Sign(one.VX) : Math.Abs(one.VX) < pace * 0.08 ? 0 : one.Across, upright = Math.Abs(one.VY) > pace * 0.25 ? Math.Sign(one.VY) : Math.Abs(one.VY) < pace * 0.08 ? 0 : one.Upright;
        if ((across != one.Across || upright != one.Upright) && alone && one.Seen > 12 && (one.Turns.Count == 0 || lastAt - one.Turns[one.Turns.Count - 1] > 250)) { one.Turns.Add(lastAt); if (one.Turns.Count > 6) one.Turns.RemoveAt(0); }
        one.Across = across; one.Upright = upright;
        if (one.CheckedAt == 0) one.CheckedAt = lastAt;
        while (one.Path.Count == 0 || (one.PathFrom > 0 ? one.PathFrom : one.Born) + one.Path.Count * 100 <= lastAt + 1e-6 && one.Path.Count < 2000)
            one.Path.Add(new[] { one.World, one.Y });
        // By now the track belongs to somebody who was in front of it.
        if (one.Looked != null && lastAt - one.Touched > 100 && Alike(one.Shades, Math.Max(1, one.Known), one.Looked, 1) < 0.4) { one.Looked = null; one.Repeats = false; one.Again = 0; one.PathFrom = lastAt; one.Path.Clear(); one.Jumped = 0; one.Turns.Clear(); return; }
        if (lastAt - one.CheckedAt < 400) return;
        one.CheckedAt = lastAt;
        if (one.Again == 0 && one.Seen > 15 && one.Seen < 200 && alone)
            foreach (Prop prop in props)
                if (one.World > prop.Left - size * 3 && one.World < prop.Right + size * 3 && one.Y > prop.Top - size * 3 && one.Y < prop.Bottom + size * 3 && Alike(one.Shades, Math.Max(1, one.Known), prop.Look, 1) > 0.6) { one.Again = 6; break; }
        // A fighter can go the same way twice by chance, and then does something else. What belongs to the scene goes on with it.
        one.Again = Math.Max(0, Math.Min(12, one.Again + (Again(one.Path, size * 2, Math.Max(size * 6, Math.Max(one.H, one.Half * 2) * 0.8)) ? 2 : -1)));
        if (!one.Repeats && one.Again >= 12) Note(one);
        one.Repeats = one.Again > 3 && (one.Repeats || one.Again >= 6);
        if (!one.Repeats) one.Looked = null; else if (one.Looked == null) Learn(one.Looked = new float[512], one, 1);
    }

    private void Note(Track one)
    {
        var prop = new Prop { Look = new float[512], Left = 1e18, Right = -1e18, Top = 1e18, Bottom = -1e18 };
        Learn(prop.Look, one, 1);
        foreach (double[] at in one.Path) { prop.Left = Math.Min(prop.Left, at[0]); prop.Right = Math.Max(prop.Right, at[0]); prop.Top = Math.Min(prop.Top, at[1]); prop.Bottom = Math.Max(prop.Bottom, at[1]); }
        props.Add(prop);
        if (props.Count > 8) props.RemoveAt(0);
    }

    // Whether the last part of a way is the same as the part before it, and goes far enough. Who is hit again and again in a corner only hops in place.
    private static bool Again(List<double[]> path, double near, double far)
    {
        int end = path.Count;
        for (int lag = 6; lag < 120 && lag + 16 <= end; lag++)
        {
            int window = Math.Max(16, (int)(lag * 0.8)), off = 0;
            if (lag + window > end) break;
            double least = 1e18, most = -1e18, low = 1e18, top = -1e18;
            for (int i = end - window; i < end && off <= window * 0.15; i++)
            {
                double[] a = path[i], b = path[i - lag];
                if (Math.Abs(a[0] - b[0]) > near || Math.Abs(a[1] - b[1]) > near) { off++; continue; }
                least = Math.Min(least, a[0]); most = Math.Max(most, a[0]); low = Math.Min(low, a[1]); top = Math.Max(top, a[1]);
            }
            if (off <= window * 0.15 && Math.Max(most - least, top - low) > far) return true;
        }
        return false;
    }

    private Actor.Thing Of(Track one) { return new Actor.Thing { X = one.X, Y = one.Y, VX = one.VX, VY = one.VY, W = one.Half * 2, H = one.H, Kind = one.Kind, Reaches = lastAt - one.ReachAt < 50, FromX = one.BornX - shift * size, FromY = one.BornY, Id = one.Id }; }

    private static int Off(int a, int b) { return Math.Abs((a >> 16 & 255) - (b >> 16 & 255)) + Math.Abs((a >> 8 & 255) - (b >> 8 & 255)) + Math.Abs((a & 255) - (b & 255)); }
    private static int ShadeOf(int value) { return (value >> 21 & 7) << 6 | (value >> 13 & 7) << 3 | value >> 5 & 7; }
    private int World(int column) { int at = (column + shift) % Room; return at < 0 ? at + Room : at; }

    // keys: which way the own figure should go, or -1 when there are no keys for that.
    public List<Actor.Thing> See(Func<int, int, int> at, int wide, int high, double time, int keys, double passed, List<Gauge> gauges)
    {
        bool first = now == null || this.wide != wide || this.high != high;
        if (first)
        {
            tracks.Clear(); own = named = null; namedAt = -1e9;
            this.wide = wide; this.high = high; size = wide / (double)Columns; rows = Math.Max(20, (int)(high / size)); shift = 0;
            now = new int[rows * Columns];
            back = new int[rows * Room]; maybe = new int[rows * Room]; since = new double[rows * Room]; known = new bool[rows * Room];
        }
        lastAt = time;
        for (int row = 0; row < rows; row++) for (int column = 0; column < Columns; column++) now[row * Columns + column] = at((int)((column + 0.5) * size), Math.Min(high - 1, (int)((row + 0.5) * size)));
        if (!first) Scroll();
        var differs = new bool[now.Length];
        for (int row = 0; row < rows; row++)
            for (int column = 0; column < Columns; column++)
            {
                int i = row * Columns + column, color = now[i], place = row * Room + World(column);
                if (!known[place]) { known[place] = true; back[place] = maybe[place] = color; since[place] = time; continue; }
                if (Off(back[place], color) < Least) { back[place] = Mix(back[place], color); maybe[place] = color; since[place] = time; continue; }
                // Between two points of the grid
                int one = row * Room + World(column - 1), other = row * Room + World(column + 1);
                differs[i] = !(column > 0 && known[one] && Off(back[one], color) < Least || column < Columns - 1 && known[other] && Off(back[other], color) < Least);
                // What stays the same for a while belongs to what is behind. Where something stands that moved before, that takes much longer.
                if (Off(maybe[place], color) >= Least) { maybe[place] = color; since[place] = time; }
                else if (time - since[place] > 450 && time - since[place] > Rests(column, row, color)) { back[place] = color; since[place] = time; }
            }
        // The gauges change, but they are nothing that moves.
        foreach (Gauge one in gauges)
            for (int row = Math.Max(0, (int)(one.Top * rows) - 1); row <= Math.Min(rows - 1, (int)(one.Bottom * rows) + 1); row++)
                for (int column = Math.Max(0, (int)(one.Left * Columns) - 1); column <= Math.Min(Columns - 1, (int)(one.Right * Columns) + 1); column++) differs[row * Columns + column] = false;
        Follow(differs, time);
        if (cursor.Count > 3) foreach (Track one in tracks) Point(one);
        if (keys >= 0) Obey(keys, passed);
        var found = new List<Actor.Thing>();
        foreach (Track one in tracks) if (one != own && !one.Points && one.Went && one.Seen > 3 && time - one.At < 120) { Sort(one); found.Add(Of(one)); }
        return found;
    }

    private void Obey(int keys, double passed)
    {
        double x = ((keys & 2) != 0 ? 1 : 0) - ((keys & 1) != 0 ? 1 : 0), y = ((keys & 8) != 0 ? 1 : 0) - ((keys & 4) != 0 ? 1 : 0), pace = high * 0.0004, second = 0;
        Track best = null;
        // What looks like the figure from an earlier play is taken for it right away. If it does not follow the keys, it loses that again.
        if (figure != null && own == null) foreach (Track one in tracks)
        {
            if (one.Compared || one.Seen < 6 || !one.Went) continue;
            one.Compared = true;
            double like = Like(one), other = 0;
            foreach (Track two in tracks) if (two != one) other = Math.Max(other, Like(two));
            if (like > 0.6 && like > other + 0.1) one.Obeys = Math.Max(one.Obeys, 0) + 1;
        }
        if (own != null && own.Points) own = null;
        foreach (Track one in tracks)
        {
            // What does the same over and over goes the way of the keys only by chance.
            if (one.Points || one.Repeats) { if (one == own) own = null; continue; }
            double vx = Math.Max(-1, Math.Min(1, one.VX / pace)), vy = Math.Max(-1, Math.Min(1, one.VY / pace)), speed = Math.Min(1, Math.Abs(vx) + Math.Abs(vy));
            // Going where no key says speaks against it, and standing still while a key is down a little.
            double follows = (x == 0 && y == 0 ? -0.4 * speed : Math.Max(-1, Math.Min(1, vx * x + vy * y)) - 0.1);
            if (lastAt - one.At < 50) one.Obeys += passed / 250 * follows;
            one.Obeys = Math.Max(-4, Math.Min(4, one.Obeys));
            if (best == null || one.Obeys > best.Obeys) { second = best == null ? 0 : Math.Max(0, best.Obeys); best = one; } else second = Math.Max(second, one.Obeys);
            // The same over a longer time, for whoever it is, whichever track that has
            if (one.At != lastAt) continue;
            if (one == own) ownFollows += passed / 4000 * (follows - ownFollows);
            else foreach (Foe foe in foes) if (foe.On == one) { foe.Follows += passed / 4000 * (follows - foe.Follows); foe.Known += passed; }
        }
        if (own != null && !tracks.Contains(own)) own = null;
        if (lastAt - namedAt < NameHolds)
        {
            // Nobody else becomes the own figure for a while, also when it is out of view.
            own = best = named != null && tracks.Contains(named) ? named : null;
            if (own != null) own.Obeys = Math.Max(own.Obeys, 2.6);
        }
        // What it looks like is known well by now. That tells who it is when two have touched, when it was out of view, and when somebody else goes the same way.
        bool sure = figure != null && trust > 1500 && lastAt - namedAt >= NameHolds;
        if (sure)
        {
            if (own == null)
            {
                double most = 0.5, next = 0;
                foreach (Track one in tracks)
                {
                    if (one.Seen < 4 || lastAt - one.At > 50 || one.Repeats || one.Points || one.H < ownTall * 0.5) continue;
                    double like = Like(one);
                    if (like > most) next = own == null ? 0 : most; else next = Math.Max(next, like);
                    if (like > most && !foes.Exists(delegate(Foe foe) { return foe.On != own && Alike(one.Shades, Math.Max(1, one.Known), foe.Look, 1) > like; })) { most = like; own = one; }
                }
                // Two that look nearly the same are told apart by what they do.
                if (own != null && next > most - 0.15) own = null;
                if (own != null) own.Obeys = Math.Max(own.Obeys, 0.5);
            }
            else
            {
                // After sparks the old track can go on with those, while the figure has a new one.
                double mine = lastAt - own.At > 30 ? 0.1 : Like(own), gain = 0.25;
                Track other = null;
                foreach (Track one in tracks)
                {
                    if (one == own || one.Points || one.H < ownTall * 0.5 || one.Seen < 4 || lastAt - one.At > 50) continue;
                    Foe foe = foes.Find(delegate(Foe it) { return it.On == one; });
                    double better = Like(one) - mine;
                    if (foe != null) better += Alike(own.Shades, Math.Max(1, own.Known), foe.Look, 1) - Alike(one.Shades, Math.Max(1, one.Known), foe.Look, 1);
                    else if (mine > 0.5 || Like(one) < 0.5 || Math.Abs(one.World - own.World) + Math.Abs(one.Y - own.Y) > own.H * 1.5 + (lastAt - own.At) * high * 0.0012) continue;
                    if (better > gain) { gain = better; other = one; }
                }
                mixedUp = other == null ? 0 : mixedUp + passed;
                if (mixedUp > 60)
                {
                    foreach (Foe foe in foes) if (foe.On == other) { foe.On = own; foe.Off = 0; }
                    double obeys = own.Obeys; own.Obeys = other.Obeys; other.Obeys = obeys;
                    own = other; mixedUp = 0;
                }
            }
            // At the start somebody else can go the same way by chance for a while, and is then taken for the own figure. Over a longer time that shows.
            Foe real = foes.Find(delegate(Foe foe) { return foe.On != null && foe.Known > 3000 && foe.Follows > 0.3 && foe.Follows > ownFollows + 0.3; });
            if (real != null)
            {
                float[] look = figure; figure = real.Look; real.Look = look;
                Track track = own; own = real.On; real.On = track;
                double longer = ownFollows; ownFollows = real.Follows; real.Follows = longer;
                own.Obeys = Math.Max(own.Obeys, 1); if (track != null) track.Obeys = Math.Min(track.Obeys, 0);
                best = null; mixedUp = 0; ownTall = 0;
            }
            if (best != null && best != own && (own == null || Like(best) < Like(own) + 0.1)) best = null;
        }
        if (own != null) trust = Math.Max(0, Math.Min(6000, trust + (own.Obeys > 2 ? passed : own.Obeys < -0.5 ? -passed : 0)));
        // It changes its mind only for something that is clearly better.
        if (best != null && best != own && best.Obeys > 0.7 && best.Obeys > second + 0.25 && (own == null || best.Obeys > own.Obeys + 0.6)) own = best;
        if (own != null && own.Obeys < -1) own = null;
        if (own == null || own.Obeys < 2.5 || own.At != lastAt || own.Strange > 0 || trust > 1500 && lastAt - own.Touched < 200) return;
        if (figure == null || trust <= 1500 && Like(own) < 0.4) figure = new float[512];
        // Once it is known well, a mistake of a moment must not change it.
        float part = trust > 1500 ? 0.003f : 0.05f;
        for (int i = 0; i < 512; i++) figure[i] += part * ((float)(own.Shades[i] / Math.Max(1, own.Known)) - figure[i]);
    }

    private double Like(Track one)
    {
        double whole = 0;
        foreach (float share in figure) whole += share;
        return whole > 0 ? Alike(one.Shades, Math.Max(1, one.Known), figure, whole) : 0;
    }

    public string Figure
    {
        get
        {
            double whole = 0;
            if (figure != null) foreach (float share in figure) whole += share;
            // Too few pictures say nothing yet.
            return whole < 0.5 ? null : Written(figure).Trim();
        }
        set { figure = string.IsNullOrEmpty(value) ? null : Read(value, null); }
    }

    private static string Written(float[] look)
    {
        var text = new StringBuilder();
        for (int shade = 0; shade < 512; shade++) if (look[shade] > 0.01) text.Append(shade).Append(':').Append(look[shade].ToString("0.##", CultureInfo.InvariantCulture)).Append(' ');
        return text.ToString();
    }

    private static float[] Read(string text, float[] look)
    {
        foreach (string one in text.Split(' '))
        {
            string[] parts = one.Split(':');
            int shade;
            float share;
            if (parts.Length != 2 || !int.TryParse(parts[0], out shade) || shade < 0 || shade > 511 || !float.TryParse(parts[1], NumberStyles.Float, CultureInfo.InvariantCulture, out share)) continue;
            if (look == null) look = new float[512];
            look[shade] = share;
        }
        return look;
    }

    // The colors of each kind, so that it is the same kind again next time
    public string Looks
    {
        get
        {
            var text = new StringBuilder();
            for (int i = 0; i < Kinds; i++)
            {
                if (i > 0) text.Append(';');
                if (looks[i] != null) text.Append(Written(looks[i]));
            }
            return text.ToString();
        }
        set
        {
            string[] kinds = value.Split(';');
            for (int i = 0; i < Kinds && i < kinds.Length; i++) looks[i] = Read(kinds[i], looks[i]);
        }
    }

    private static double Alike(float[] a, double wholeA, float[] b, double wholeB) { double same = 0; for (int i = 0; i < a.Length; i++) if (a[i] > 0 && b[i] > 0) same += Math.Min(a[i] / wholeA, b[i] / wholeB); return same; }

    // Things that look alike are one kind, and each kind is learned about on its own.
    private void Sort(Track one)
    {
        if (one.Kind >= 0) return;
        double most = 0;
        int best = -1, free = -1;
        for (int i = 0; i < Kinds; i++)
        {
            if (looks[i] == null) { if (free < 0) free = i; continue; }
            double like = Alike(one.Shades, Math.Max(1, one.Known), looks[i], 1);
            if (like > most || best < 0) { most = like; best = i; }
        }
        if (most < 0.4 && free >= 0) { looks[free] = new float[512]; for (int i = 0; i < 512; i++) looks[free][i] = (float)(one.Shades[i] / Math.Max(1, one.Known)); best = free; }
        one.Kind = best;
    }

    private static int Mix(int a, int b) { return ((a >> 16 & 255) * 15 + (b >> 16 & 255) + 8 >> 4) << 16 | ((a >> 8 & 255) * 15 + (b >> 8 & 255) + 8 >> 4) << 8 | (a & 255) * 15 + (b & 255) + 8 >> 4; }

    // How long something has to stay the same here before it belongs to what is behind
    private double Rests(int column, int row, int color)
    {
        double x = (column + 0.5) * size, y = (row + 0.5) * size, rests = 450;
        foreach (Track one in tracks)
        {
            if (!one.Went || x <= one.X - one.Rear - size || x >= one.X + one.Front + size || Math.Abs(y - one.Y) >= one.H * 0.55) continue;
            if (!judges) return 4000;
            // The place where something stood from the start is empty now. It looks like what is beside it, and is never somebody.
            if (Beside(row, one.X - one.Rear, -3, color) || Beside(row, one.X + one.Front, 3, color)) continue;
            // Somebody known can stand still for long, and is still there.
            if (one == own && figure != null) { if (figure[ShadeOf(color)] > 0.02) return 30000; rests = 4000; }
            else
            {
                Foe foe = foes.Find(delegate(Foe it) { return it.On == one; });
                if (foe != null && foe.Look[ShadeOf(color)] > 0.02) return 30000;
                if (foe != null || lastAt - one.StirredAt < 1000) rests = 4000;
            }
        }
        return rests;
    }

    private bool Beside(int row, double edge, int step, int color)
    {
        int column = (int)(edge / size) + step;
        if (column < 0 || column >= Columns) return false;
        int place = row * Room + World(column);
        return known[place] && Off(back[place], color) < Least / 2;
    }

    // How far the picture went sideways since the last one: the step for which most of it fits again.
    private void Scroll()
    {
        int best = 0;
        double least = Apart(0) * 0.8 - 1;
        if (least < 8) return;
        for (int step = 1; step <= 7; step++) foreach (int side in new[] { -step, step }) { double apart = Apart(side); if (apart < least) { least = apart; best = side; } }
        if (best == 0) return;
        // What comes in at the edge was perhaps there long ago, when the picture went around once.
        for (int i = 0; i < Math.Abs(best); i++) for (int row = 0; row < rows; row++) known[row * Room + World(best > 0 ? Columns + i + Room / 2 : -1 - i - Room / 2)] = false;
        shift += best;
    }

    private double Apart(int step)
    {
        double sum = 0;
        int count = 0;
        for (int row = rows / 8; row < rows - 2; row += 3)
            for (int column = 8 + row % 3; column < Columns - 8; column += 3)
            {
                int place = row * Room + World(column + step);
                if (!known[place]) continue;
                sum += Math.Min(90, Off(back[place], now[row * Columns + column])); count++;
            }
        return count < 200 ? 1e9 : sum / count;
    }

    private sealed class Part { public int Left = int.MaxValue, Right, Top = int.MaxValue, Bottom; public List<int> Cells = new List<int>(); }

    private void Follow(bool[] differs, double time)
    {
        var parts = new List<Part>();
        var seen = new bool[differs.Length];
        var open = new Stack<int>();
        for (int i = 0; i < differs.Length; i++)
        {
            if (!differs[i] || seen[i]) continue;
            var part = new Part();
            seen[i] = true; open.Push(i);
            while (open.Count > 0)
            {
                int cell = open.Pop(), row = cell / Columns, column = cell % Columns;
                part.Cells.Add(cell);
                part.Left = Math.Min(part.Left, column); part.Right = Math.Max(part.Right, column); part.Top = Math.Min(part.Top, row); part.Bottom = Math.Max(part.Bottom, row);
                for (int y = Math.Max(0, row - 2); y <= Math.Min(rows - 1, row + 2); y++) for (int x = Math.Max(0, column - 2); x <= Math.Min(Columns - 1, column + 2); x++)
                { int next = y * Columns + x; if (differs[next] && !seen[next]) { seen[next] = true; open.Push(next); } }
            }
            // Single points are grain.
            if (part.Cells.Count >= 5) parts.Add(part);
        }
        parts.Sort(delegate(Part a, Part b) { return b.Cells.Count.CompareTo(a.Cells.Count); });
        // Small pieces beside something large are its parts or sparks.
        if (parts.Count > Most) parts.RemoveRange(Most, parts.Count - Most);
        var cells = new Dictionary<Track, List<int>>();
        foreach (Part part in parts)
        {
            double wide = (part.Right - part.Left + 1) * size, tall = (part.Bottom - part.Top + 1) * size, middle = (part.Left + part.Right + 1) * size / 2, level = (part.Top + part.Bottom + 1) * size / 2;
            // Who is in it, by where each should be by now
            var inside = new List<Track>();
            foreach (Track one in tracks)
            {
                double ahead = Math.Min(100, time - one.At), x = one.X + one.VX * ahead, y = one.Y + one.VY * ahead;
                if (time - one.At < 600 && Math.Abs(x - middle) < wide / 2 + one.Half * 0.6 + size && Math.Abs(y - level) < tall / 2 + one.H * 0.3 + size) inside.Add(one);
            }
            if (inside.Count > 1)
            {
                // What one of them alone explains is not two of them: then only the one that fits best is there.
                double area = 0;
                foreach (Track one in inside) area += one.Count;
                if (part.Cells.Count < area * 0.55)
                {
                    Track best = null;
                    double least = 1e18;
                    foreach (Track one in inside) one.Touched = time;
                    foreach (Track one in inside) { double off = Math.Abs(Math.Log(part.Cells.Count / Math.Max(1, one.Count))) + (Math.Abs(one.X - middle) + Math.Abs(one.Y - level)) / (one.H + one.Half * 2); if (off < least) { least = off; best = one; } }
                    inside.Clear(); inside.Add(best);
                }
            }
            if (inside.Count > 1)
            {
                // They touch or cross. The colors tell which point belongs to whom, and where those are the same, the place does.
                foreach (Track one in inside) one.Touched = time;
                foreach (int cell in part.Cells)
                {
                    double x = (cell % Columns + 0.5) * size, y = (cell / Columns + 0.5) * size, most = -1e18;
                    Track to = null;
                    foreach (Track one in inside) { double likes = Likes(now[cell], x, y, one, time); if (likes > most) { most = likes; to = one; } }
                    Give(cells, to, cell);
                }
                continue;
            }
            Track fits = inside.Count == 1 ? inside[0] : null;
            if (fits == null)
            {
                if (tracks.Count >= Most * 2) continue;
                fits = new Track { Id = ++count, X = middle, Y = level, At = time, Born = time, BornX = middle + shift * size, BornY = level };
                tracks.Add(fits);
            }
            List<int> had;
            // The larger part is the thing itself.
            if (!cells.TryGetValue(fits, out had)) cells[fits] = part.Cells;
            else if (part.Cells.Count > had.Count) cells[fits] = part.Cells;
        }
        foreach (var one in cells) Place(one.Key, one.Value, time);
        Join(time);
        tracks.RemoveAll(delegate(Track one) { return time - one.At > (one == own ? 1500 : one.Went ? 600 : 200) || one.X < -size || one.X > this.wide + size; });
    }

    // Pieces that always move together are one thing, such as a head and a body.
    private void Join(double time)
    {
        double pace = high * 0.0001;
        foreach (Track one in tracks)
        {
            bool joined = false;
            if (one.At == time && Math.Abs(one.VX) + Math.Abs(one.VY) > pace) foreach (Track other in tracks)
                if (other != one && other.At == time && other.Count >= one.Count && (other.Count > one.Count || other.Born < one.Born) && Math.Abs(one.VX - other.VX) < pace && Math.Abs(one.VY - other.VY) < pace
                    && Math.Abs(one.X - other.X) < one.Half + other.Half + size * 2 && Math.Abs(one.Y - other.Y) < (one.H + other.H) / 2 + size * 2) joined = true;
            one.Joined = joined ? one.Joined + 1 : Math.Max(0, one.Joined - 1);
        }
        tracks.RemoveAll(delegate(Track one) { return one.Joined > 15; });
    }

    private static void Give(Dictionary<Track, List<int>> cells, Track to, int cell) { List<int> list; if (!cells.TryGetValue(to, out list)) cells[to] = list = new List<int>(); list.Add(cell); }

    // How well a point fits something, by its color and by how far it is away
    private static double Likes(int color, double x, double y, Track one, double time)
    {
        double ahead = Math.Min(100, time - one.At), far = (x - one.X - one.VX * ahead) / Math.Max(4, one.Half * 1.8), up = (y - one.Y - one.VY * ahead) / Math.Max(4, one.H * 0.5);
        return Math.Log(one.Shades[ShadeOf(color)] / Math.Max(1, one.Known) + 0.004) - Math.Min(4, (far * far + up * up) * 0.5);
    }

    private void Place(Track one, List<int> cells, double time)
    {
        if (cells.Count < 4) return;
        var across = new int[Columns];
        int top = rows, bottom = 0;
        foreach (int cell in cells) { across[cell % Columns]++; top = Math.Min(top, cell / Columns); bottom = Math.Max(bottom, cell / Columns); }
        // The middle by what most of the body is: an arm is long but thin.
        int most = 0, half = 0, gap = 0;
        foreach (int count in across) most = Math.Max(most, count);
        double sum = 0, weight = 0;
        for (int i = 0; i < Columns; i++) if (across[i] > most * 0.45) { sum += (i + 0.5) * across[i]; weight += across[i]; }
        int column = (int)(sum / weight), right = column, left = column;
        double x = sum / weight * size, y = (top + bottom + 1) * size / 2, tall = (bottom - top + 1) * size;
        for (int i = column; i < Columns && gap < 3; i++) if (across[i] > 0) { right = i; gap = 0; } else gap++;
        gap = 0;
        for (int i = column; i >= 0 && gap < 3; i--) if (across[i] > 0) { left = i; gap = 0; } else gap++;
        for (int i = left; i <= right; i++) if (across[i] > most * 0.45) half++;
        double passed = Math.Max(1, time - one.At), world = x + shift * size, soft = Math.Min(1, passed / 50), part = one.Seen == 0 ? 1 : 0.06;
        if (one.Seen > 0 && passed < 400) { one.VX += soft * ((world - one.World) / passed - one.VX); one.VY += soft * ((y - one.Y) / passed - one.VY); }
        if (one.Seen > 0 && passed < 60 && Math.Abs(world - one.World) + Math.Abs(y - one.Y) > Math.Max(one.H, one.Half * 2) * 0.5) one.Jumped = one.Path.Count;
        one.X = x; one.Y = y; one.World = world; one.At = time; one.Seen++;
        if (Math.Abs(world - one.StoodX) + Math.Abs(y - one.StoodY) > size * 2) { one.StoodX = world; one.StoodY = y; one.StirredAt = time; }
        one.Was.Add(new[] { time, x, top * size, (bottom + 1) * size, half * size / 2 });
        while (time - one.Was[0][0] > 700) one.Was.RemoveAt(0);
        // Digits and lights change, but they never go anywhere.
        if (!one.Went && Math.Abs(world - one.BornX) + Math.Abs(y - one.BornY) > Math.Max(size * 2, Math.Min(one.Half * 2, one.H) * 0.5)) one.Went = true;
        one.Front = (right + 1) * size - x; one.Rear = x - left * size;
        if (one.Seen > 1) one.Wobble += 0.06 * (Math.Min(1, Math.Abs(cells.Count - one.Count) / Math.Max(1, one.Count)) - one.Wobble);
        one.H += part * (tall - one.H); one.Half += part * (half * size / 2 - one.Half); one.Count += part * (cells.Count - one.Count);
        if (one.Seen == 1) { one.UsualRight = one.Front; one.UsualLeft = one.Rear; }
        // A part of it is suddenly further out than usual, and not yet on its way back.
        double sudden = Math.Max(size * 1.5, one.H * 0.09);
        one.MostRight = one.Front > one.UsualRight + sudden ? Math.Max(one.MostRight, one.Front - one.UsualRight) : 0;
        one.MostLeft = one.Rear > one.UsualLeft + sudden ? Math.Max(one.MostLeft, one.Rear - one.UsualLeft) : 0;
        if (one.MostRight > 0 && one.Front - one.UsualRight > one.MostRight * 0.7 || one.MostLeft > 0 && one.Rear - one.UsualLeft > one.MostLeft * 0.7) one.ReachAt = time;
        one.UsualRight += (one.Front > one.UsualRight ? 0.015 : 0.15) * (one.Front - one.UsualRight);
        one.UsualLeft += (one.Rear > one.UsualLeft ? 0.015 : 0.15) * (one.Rear - one.UsualLeft);
        // Who is hit often flashes in another color for a moment. That is not what they look like.
        int usual = 0;
        foreach (int cell in cells) if (one.Shades[ShadeOf(now[cell])] > one.Known * 0.01) usual++;
        one.Strange = one.Seen > 20 && usual < cells.Count * 0.4 ? one.Strange + Math.Min(60, passed) : 0;
        if (one.Strange > 0 && one.Strange < 300) return;
        for (int i = 0; i < one.Shades.Length; i++) one.Shades[i] *= 0.95f;
        one.Known = one.Known * 0.95 + cells.Count;
        foreach (int cell in cells) one.Shades[ShadeOf(now[cell])]++;
    }
}
