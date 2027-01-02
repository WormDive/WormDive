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
    public struct Thing { public double X, Y, VX, VY, W, H, FromX, FromY; public int Kind, Id; public bool Reaches; }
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
    public bool Sees { get { return nearest >= 0 || me != null; } }
    public Thing? Me { get { return me; } }

    // The round is over. lost: when nothing else says how it went, its end is what there is to learn from.
    public void End(bool lost, double now)
    {
        if (lost && gauges.Count == 0 && lateness == 0) Gain(-1, 0, armAt + Hold);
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
    // What is kept for a game must not be larger than src/play-learning.cjs takes. What was used most comes first.
    private const int Longest = 18000;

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
        public bool Went;
        // How long it has moved together with something larger that it touches
        public double Joined;
    }

    private const int Columns = 192, Room = Columns * 5, Most = 14, Least = 60;
    private readonly List<Track> tracks = new List<Track>();
    private readonly float[][] looks = new float[Kinds][];
    private Track own;
    private int rows, wide, high, shift, count;
    private double size;
    private int[] now, back, maybe;
    private double[] since;
    private bool[] known;

    public Actor.Thing? Own { get { return own == null || lastAt - own.At > 400 ? (Actor.Thing?)null : Of(own); } }
    private double lastAt;

    public bool Reaching(Actor.Thing thing)
    {
        foreach (Track one in tracks) if (lastAt - one.ReachAt < 50 && one.H > thing.H * 0.5 && Math.Abs(one.X - thing.X) < (one.Half + thing.W / 2) * 0.7 && Math.Abs(one.Y - thing.Y) < (one.H + thing.H) * 0.35) return true;
        return false;
    }

    public void Forget() { now = null; tracks.Clear(); own = null; }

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
            tracks.Clear(); own = null;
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
                else if (time - since[place] > (Inside(column, row) ? 4000 : 450)) { back[place] = color; since[place] = time; }
            }
        // The gauges change, but they are nothing that moves.
        foreach (Gauge one in gauges)
            for (int row = Math.Max(0, (int)(one.Top * rows) - 1); row <= Math.Min(rows - 1, (int)(one.Bottom * rows) + 1); row++)
                for (int column = Math.Max(0, (int)(one.Left * Columns) - 1); column <= Math.Min(Columns - 1, (int)(one.Right * Columns) + 1); column++) differs[row * Columns + column] = false;
        Follow(differs, time);
        if (keys >= 0) Obey(keys, passed);
        var found = new List<Actor.Thing>();
        foreach (Track one in tracks) if (one != own && one.Went && one.Seen > 3 && time - one.At < 120) { Sort(one); found.Add(Of(one)); }
        return found;
    }

    private void Obey(int keys, double passed)
    {
        double x = ((keys & 2) != 0 ? 1 : 0) - ((keys & 1) != 0 ? 1 : 0), y = ((keys & 8) != 0 ? 1 : 0) - ((keys & 4) != 0 ? 1 : 0), pace = high * 0.0004, second = 0;
        Track best = null;
        foreach (Track one in tracks)
        {
            double vx = Math.Max(-1, Math.Min(1, one.VX / pace)), vy = Math.Max(-1, Math.Min(1, one.VY / pace)), speed = Math.Min(1, Math.Abs(vx) + Math.Abs(vy));
            // Going where no key says speaks against it, and standing still while a key is down a little.
            if (lastAt - one.At < 50) one.Obeys += passed / 250 * (x == 0 && y == 0 ? -0.4 * speed : Math.Max(-1, Math.Min(1, vx * x + vy * y)) - 0.1);
            one.Obeys = Math.Max(-4, Math.Min(4, one.Obeys));
            if (best == null || one.Obeys > best.Obeys) { second = best == null ? 0 : Math.Max(0, best.Obeys); best = one; } else second = Math.Max(second, one.Obeys);
        }
        if (own != null && !tracks.Contains(own)) own = null;
        // It changes its mind only for something that is clearly better.
        if (best != null && best != own && best.Obeys > 0.7 && best.Obeys > second + 0.25 && (own == null || best.Obeys > own.Obeys + 0.6)) own = best;
        if (own != null && own.Obeys < -1) own = null;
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
                if (looks[i] != null) for (int shade = 0; shade < 512; shade++) if (looks[i][shade] > 0.01) text.Append(shade).Append(':').Append(looks[i][shade].ToString("0.##", CultureInfo.InvariantCulture)).Append(' ');
            }
            return text.ToString();
        }
        set
        {
            string[] kinds = value.Split(';');
            for (int i = 0; i < Kinds && i < kinds.Length; i++) foreach (string one in kinds[i].Split(' '))
            {
                string[] parts = one.Split(':');
                int shade;
                float share;
                if (parts.Length != 2 || !int.TryParse(parts[0], out shade) || shade < 0 || shade > 511 || !float.TryParse(parts[1], NumberStyles.Float, CultureInfo.InvariantCulture, out share)) continue;
                if (looks[i] == null) looks[i] = new float[512];
                looks[i][shade] = share;
            }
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

    private bool Inside(int column, int row)
    {
        double x = (column + 0.5) * size, y = (row + 0.5) * size;
        foreach (Track one in tracks) if (one.Went && x > one.X - one.Rear - size && x < one.X + one.Front + size && Math.Abs(y - one.Y) < one.H * 0.55) return true;
        return false;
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
                    foreach (Track one in inside) { double off = Math.Abs(Math.Log(part.Cells.Count / Math.Max(1, one.Count))) + (Math.Abs(one.X - middle) + Math.Abs(one.Y - level)) / (one.H + one.Half * 2); if (off < least) { least = off; best = one; } }
                    inside.Clear(); inside.Add(best);
                }
            }
            if (inside.Count > 1)
            {
                // They touch or cross. The colors tell which point belongs to whom, and where those are the same, the place does.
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
        one.X = x; one.Y = y; one.World = world; one.At = time; one.Seen++;
        // Digits and lights change, but they never go anywhere.
        if (!one.Went && Math.Abs(world - one.BornX) + Math.Abs(y - one.BornY) > Math.Max(size * 2, Math.Min(one.Half * 2, one.H) * 0.5)) one.Went = true;
        one.Front = (right + 1) * size - x; one.Rear = x - left * size;
        one.H += part * (tall - one.H); one.Half += part * (half * size / 2 - one.Half); one.Count += part * (cells.Count - one.Count);
        if (one.Seen == 1) { one.UsualRight = one.Front; one.UsualLeft = one.Rear; }
        // A part of it is suddenly further out than usual, and not yet on its way back.
        double sudden = Math.Max(size * 1.5, one.H * 0.09);
        one.MostRight = one.Front > one.UsualRight + sudden ? Math.Max(one.MostRight, one.Front - one.UsualRight) : 0;
        one.MostLeft = one.Rear > one.UsualLeft + sudden ? Math.Max(one.MostLeft, one.Rear - one.UsualLeft) : 0;
        if (one.MostRight > 0 && one.Front - one.UsualRight > one.MostRight * 0.7 || one.MostLeft > 0 && one.Rear - one.UsualLeft > one.MostLeft * 0.7) one.ReachAt = time;
        one.UsualRight += (one.Front > one.UsualRight ? 0.015 : 0.15) * (one.Front - one.UsualRight);
        one.UsualLeft += (one.Rear > one.UsualLeft ? 0.015 : 0.15) * (one.Rear - one.UsualLeft);
        for (int i = 0; i < one.Shades.Length; i++) one.Shades[i] *= 0.95f;
        one.Known = one.Known * 0.95 + cells.Count;
        foreach (int cell in cells) one.Shades[ShadeOf(now[cell])]++;
    }
}
