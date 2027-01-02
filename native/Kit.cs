using System;
using System.Collections.Generic;

// Uses the abilities of a game from the first second on: the AI read from the screen what each key does, and this decides when. It is the
// same for a figure that walks with keys, a mouse that aims, and a view that turns. Distances are in sizes of a figure, from edge to edge,
// so that one number fits every size of the window. Only numbers go in and flags of keys come out, so test/fixtures/kit-world.cs can try it on
// made-up fights. Times are in milliseconds. Which flag is which key is the same as in Actions.cs.
internal sealed class Kit
{
    public sealed class Ability
    {
        public string Name, When = "often";
        public List<Hands.Step> Steps;
        // Every: its waiting time as it was said, 0 for unknown. Reach: how far it goes.
        public double Every, Reach = double.PositiveInfinity, At = -1e9;
        public int Used, Gained;
        // How often it was used and worked in earlier plays
        public int UsedBefore, GainedBefore;
        // The waiting time as it showed, 0 as long as nobody knows
        internal double Real, GoodAt = -1e9;
        internal readonly List<double[]> Places = new List<double[]>(), Waits = new List<double[]>();
        public double Wait { get { return Every > 0 ? Every : Real > 0 ? Real : When == "hurt" ? 6000 : When == "often" ? 3000 : When == "far" ? 2000 : 1500; } }
        internal bool Attacks { get { return When == "close" || When == "far"; } }
        internal bool Ready(double now) { return now - At >= Wait; }
    }

    private sealed class Use { public Ability By; public double At, Far, Credit, Health, Lost; public bool Healed; }
    private sealed class Met { public double At, X, Y, Far, Mark = -1; public int Times; public bool Edge, Gone; public readonly List<double[]> Tallness = new List<double[]>(); }

    // Window: how long after a use something can come from it. Gap: the rest between two abilities, so that one is over before the next.
    private const double Window = 1200, Gap = 350, Quick = 60, Low = 0.4, Usual = 1.2;
    private readonly bool camera, mouse, strikes;
    private readonly int has;
    private readonly Hands hands = new Hands();
    private readonly Ability basic = new Ability { Name = Attack };
    private readonly List<Use> open = new List<Use>();
    private readonly Dictionary<int, Met> met = new Dictionary<int, Met>();
    private readonly List<double[]> drops = new List<double[]>();
    private List<Gauge> gauges = new List<Gauge>();
    private Ability busy;
    private double lookedAt = -1e9, endedAt = -1e9, dangerAt = -1e9, droppedAt = -1e9, startedAt = -1e9, usual, toX, toY, fromX, fromY, lostBefore;
    private double far = double.NaN;
    private bool seen, paused;
    private int gains;
    // The ordinary attack in what is kept
    public const string Attack = "(attack)";

    public List<Ability> Abilities = new List<Ability>();
    public double High = 1, Health = -1;
    // The aim is on or near the target. Always so where there is none.
    public bool Aimed = true;
    public int Held, Struck, Dangers;
    public int? Close;
    // The target that something within reach is, for a mouse that should not aim at one further away
    public int Near;

    // camera: the game is seen through the own eyes. mouse: the mouse aims. has: which of the keys left, right, up, and down there are, as
    // flags 1, 2, 4, and 8. strikes: there is an ordinary attack too.
    public Kit(bool camera, bool mouse, int has, bool strikes, double high)
    {
        this.camera = camera; this.mouse = mouse; this.has = has; this.strikes = strikes; High = high;
        if (!mouse) basic.Reach = Usual;
    }

    // Other abilities or gauges in the middle of a play. What is known about those that stay is kept, so that none is used twice at once.
    public void Take(List<Ability> next, List<Gauge> gauges)
    {
        if (gauges != null) this.gauges = gauges;
        if (next == null) return;
        foreach (Ability one in next)
        {
            Ability was = Abilities.Find(delegate(Ability other) { return other.Name == one.Name; });
            if (double.IsPositiveInfinity(one.Reach) && one.When == "close") one.Reach = Usual;
            if (was == null) continue;
            one.At = was.At; one.Used = was.Used; one.Gained = was.Gained; one.UsedBefore = was.UsedBefore; one.GainedBefore = was.GainedBefore; one.Real = was.Real; one.GoodAt = was.GoodAt;
            one.Waits.AddRange(was.Waits);
            if (one.When == was.When) { one.Places.AddRange(was.Places); if (was.Gained + was.GainedBefore > 2) one.Reach = was.Reach; }
        }
        Abilities = next;
        Rest();
    }

    // What an earlier play found out about one of them
    public void Known(string name, double reach, double wait, int used, int gained)
    {
        foreach (Ability one in Named(name))
        {
            one.UsedBefore = Math.Max(0, used); one.GainedBefore = Math.Max(0, gained);
            if (reach > 0 && gained > 2) one.Reach = Math.Max(0.3, Math.Min(60, reach));
            if (wait > 0) one.Real = Math.Max(300, Math.Min(120000, wait));
        }
    }
    private IEnumerable<Ability> Named(string name) { if (name == Attack) yield return basic; else foreach (Ability one in Abilities) if (one.Name == name) yield return one; }

    public Dictionary<string, object> Learned()
    {
        var all = new Dictionary<string, object>();
        foreach (Ability one in new List<Ability>(Abilities) { basic })
            if (one.Used + one.UsedBefore > 0) all[one.Name] = new Dictionary<string, object> {
                { "reach", double.IsInfinity(one.Reach) ? null : (object)Math.Round(one.Reach, 2) }, { "wait", one.Real > 0 ? (object)Math.Round(one.Real) : null },
                { "used", Math.Min(9999, one.Used + one.UsedBefore) }, { "gained", Math.Min(9999, one.Gained + one.GainedBefore) } };
        return all;
    }

    // How much health was lost in the last ten seconds, as a part of all of it, or below 0 when nobody knows
    public double Hurt(double now) { if (Health < 0) return -1; double sum = 0; foreach (double[] one in drops) if (now - one[0] < 10000) sum += one[1]; return sum; }

    // lost: all that was lost until now
    public void Feel(double share, double lost, double now)
    {
        Health = share;
        if (lost > lostBefore + 0.001) { drops.Add(new[] { now, lost - lostBefore }); if (drops.Count > 200) drops.RemoveRange(0, 100); if (lost > lostBefore + 0.02) droppedAt = now; }
        lostBefore = lost;
        foreach (Use one in open) if (share > one.Health + 0.03) one.Healed = true;
    }

    // Something got better: points, a gauge, the bar of a target, or a target that is gone.
    public void Gain(double gain, double late, double now)
    {
        if (gain <= 0) return;
        gains++;
        double sum = 0;
        foreach (Use one in open) sum += Share(one, late, now);
        if (sum > 0) foreach (Use one in open) one.Credit += Share(one, late, now) / sum;
    }
    private static double Share(Use one, double late, double now) { double since = now - one.At; return since < 0 || since > Window + late ? 0 : Math.Exp(-Math.Max(0, since - late) / 400); }

    public void Read(Func<int, int, int> at, int wide, int high, double now) { foreach (Gauge one in gauges) Gain(one.See(at, wide, high, now), 0, now); }

    private double Unit(Pilot.Course? own, Pilot.Course one) { Pilot.Course by = own ?? one; return Math.Max(High * 0.03, (by.W + by.H) / 2); }

    // How far something is away, from edge to edge in sizes of a figure. With a camera the height says it: what is near is large.
    private double FarOf(Pilot.Course? own, Pilot.Course one)
    {
        if (camera) return Math.Max(0, 0.87 * High / Math.Max(1, one.H) - 0.5);
        if (own == null) return double.NaN;
        double x = Math.Abs(one.X - own.Value.X) - (one.W + own.Value.W) / 2, y = Math.Abs(one.Y - own.Value.Y) - (one.H + own.Value.H) / 2;
        return Math.Max(0, x > 0 && y > 0 ? Math.Sqrt(x * x + y * y) : Math.Max(x, y)) / Unit(own, one);
    }

    // The border between close and far
    private double Border { get { double most = 0; foreach (Ability one in Abilities) if (one.When == "close") most = Math.Max(most, one.Reach); return most > 0 ? most : double.IsInfinity(basic.Reach) ? Usual : basic.Reach; } }

    // A new picture. aim: what the mouse goes for, or 0. left to bottom: the part of the picture in which something can vanish.
    public void Look(Pilot.Course? own, List<Pilot.Course> goals, List<Pilot.Course> threats, int aim, bool forward, double left, double top, double right, double bottom, double now)
    {
        lookedAt = now;
        seen = goals.Count > 0;
        int within = 0, nearest = 0;
        double least = 1e18, closest = 1e18, border = Border;
        bool aims = mouse && aim != 0 && goals.Exists(delegate(Pilot.Course one) { return one.Id == aim; });
        foreach (Pilot.Course one in goals)
        {
            double away = FarOf(own, one), rank = double.IsNaN(away) ? 0 : away;
            if (rank <= border) within++;
            if (rank < closest) { closest = rank; nearest = one.Id; }
            if (aims ? one.Id == aim : rank < least) { least = rank; far = away; if (own != null) { toX = one.X - own.Value.X; toY = one.Y - own.Value.Y; } }
        }
        Close = camera || own != null ? (int?)within : null;
        Near = !camera && own != null && closest < border * 2 ? nearest : 0;
        foreach (Pilot.Course one in goals) Meet(own, one, false, forward, left, top, right, bottom, now);
        foreach (Pilot.Course one in threats) Meet(own, one, true, forward, left, top, right, bottom, now);
        if (now - droppedAt < 350) { if (now - dangerAt > 400) Dangers++; dangerAt = now; fromX = toX; fromY = toY; }
        // What was there and is not any more, with nothing new in its place, did not just look different.
        var old = new List<int>();
        foreach (KeyValuePair<int, Met> pair in met)
        {
            Met one = pair.Value;
            if (now - one.At > 1500) { old.Add(pair.Key); continue; }
            if (one.Gone || now - one.At < 80) continue;
            one.Gone = true;
            if (one.Times < 6 || one.Edge) continue;
            bool again = false;
            foreach (Met other in met.Values) if (other != one && other.At == now && other.Times < 20 && Math.Abs(other.X - one.X) + Math.Abs(other.Y - one.Y) < High * 0.12) again = true;
            if (!again) Gain(1, 200, now);
        }
        foreach (int id in old) met.Remove(id);
    }

    // What one thing does from picture to picture: its bar gets shorter, or it comes quickly.
    private void Meet(Pilot.Course? own, Pilot.Course one, bool avoid, bool forward, double left, double top, double right, double bottom, double now)
    {
        Met it;
        if (!met.TryGetValue(one.Id, out it)) met[one.Id] = it = new Met();
        it.At = now; it.X = one.AtX; it.Y = one.AtY; it.Far = FarOf(own, one); it.Times++; it.Gone = avoid;
        double side = one.W / 2 + (camera ? (right - left) * 0.1 : 4), edge = camera ? (bottom - top) * 0.12 : one.H / 2 + 4;
        // Seen through the own eyes, what is near reaches from the top to the bottom and is still there.
        it.Edge = one.AtX < left + side || one.AtX > right - side || one.AtY < top + edge || one.AtY > bottom - edge;
        if (!avoid && one.Bar >= 0) { if (it.Mark >= 0 && one.Bar < it.Mark - 0.05) { Gain(it.Mark - one.Bar, 100, now); it.Mark = one.Bar; } else it.Mark = Math.Max(it.Mark, one.Bar); }
        bool comes = false;
        if (camera)
        {
            // How long until it is here, by how quickly it grows. Walking there makes everything grow.
            it.Tallness.Add(new[] { now, Math.Log(Math.Max(1, one.H)) });
            while (it.Tallness.Count > 2 && now - it.Tallness[1][0] > 220) it.Tallness.RemoveAt(0);
            double passed = now - it.Tallness[0][0], grows = passed < 120 ? 0 : (it.Tallness[it.Tallness.Count - 1][1] - it.Tallness[0][1]) / passed;
            comes = grows > 1 / (forward ? 450.0 : 900) && one.H > High * (avoid ? 0.02 : 0.12) && grows * passed > 3 / Math.Max(1, one.H);
        }
        else if (own != null && one.Known)
        {
            Pilot.Course me = own.Value;
            double x = one.X - me.X, y = one.Y - me.Y, away = Math.Max(1, Math.Sqrt(x * x + y * y)), unit = Unit(own, one), vx = one.VX - me.VX, vy = one.VY - me.VY, toward = -(x * vx + y * vy) / away;
            bool hits = false;
            for (int time = 0; time <= (avoid ? 450 : 350); time += 50) if (Math.Abs(x + vx * time) < (one.W + me.W) / 2 + unit * 0.15 && Math.Abs(y + vy * time) < (one.H + me.H) / 2 + unit * 0.15) hits = true;
            // Most of them come closer all the time. Danger is one that does so much faster than usual.
            if (!avoid) { double pace = Math.Sqrt(one.VX * one.VX + one.VY * one.VY) / unit; usual = usual == 0 ? pace : usual + 0.002 * (pace - usual); }
            comes = hits && toward > 0 && (avoid || toward / unit > Math.Max(0.003, usual * 1.7));
        }
        if (!comes) return;
        if (now - dangerAt > 400) Dangers++;
        dangerAt = now;
        if (own != null) { fromX = one.X - own.Value.X; fromY = one.Y - own.Value.Y; }
    }

    // The ordinary attack was made.
    public void Strike(double now)
    {
        if (!seen || far > basic.Reach * 1.1) return;
        Struck++; struckAt = now; Begin(basic, now);
    }

    private void Begin(Ability one, double now)
    {
        one.Used++;
        open.Add(new Use { By = one, At = now, Far = far, Health = Health, Lost = lostBefore });
    }

    // Everything is let go, for example in a menu. What was begun is not finished later.
    public void Rest() { paused = true; hands.Clear(); Held = 0; busy = null; Steers = false; }

    // Whether the keys of a step with a way of its own are down, so that walking must not change them
    public bool Steers { get; private set; }

    // Which keys of the abilities are down now. Ways are given as the flags of the keys for walking. barred: abilities that cannot be used now.
    public int Decide(double now, Predicate<Ability> barred = null)
    {
        Settle(now);
        // After a pause nothing goes off in the same moment.
        if (paused) { paused = false; endedAt = now + Gap - Quick; }
        if (busy != null)
        {
            int down = hands.At(now);
            if (hands.Busy) return Held = Turned(down);
            busy = null; endedAt = now;
        }
        Held = 0; Steers = false;
        Ability best = null;
        bool fresh = now - lookedAt < 250;
        int rank = 0;
        foreach (Ability one in Abilities)
        {
            if (!one.Ready(now) || barred != null && barred(one)) continue;
            int level = one.When == "hurt" ? 3 : one.When == "danger" ? 2 : 1;
            if (now - endedAt < (level > 1 ? Quick : Gap) || level < rank || !Fits(one, fresh, now)) continue;
            // The one with the longest wait is the strongest, so it goes first and the others fill the time until it is back.
            if (level > rank || one.Wait > best.Wait) { best = one; rank = level; }
        }
        if (best == null) return 0;
        best.At = startedAt = now;
        busy = best;
        if (best.Attacks && seen) Struck++;
        Begin(best, now);
        hands.Play(best.Steps, now);
        return Held = Turned(hands.At(now));
    }

    private bool Fits(Ability one, bool fresh, double now)
    {
        if (one.When == "hurt") return Health >= 0 && Health < Low;
        if (!fresh) return false;
        if (one.When == "danger") return now - dangerAt < 150;
        if (!seen) return false;
        // Without a place of the own figure nobody knows the distance, so only the aim counts.
        if (double.IsNaN(far)) return one.When == "often" || Aimed;
        if (one.When == "close") return Aimed && far <= one.Reach * 1.1;
        if (one.When == "far") return Aimed && far > Border && far <= one.Reach * 1.1;
        return far <= one.Reach * 1.1;
    }

    private int Turned(int keys)
    {
        int ways = keys & 15, plain = keys & Actor.Buttons;
        Steers = (keys & (15 | Actor.Toward | Actor.Away)) != 0;
        if ((keys & (Actor.Toward | Actor.Away)) == 0) return plain | ways;
        bool away = (keys & Actor.Away) != 0;
        if (camera) return plain | (ways | (away ? 8 : 4)) & has;
        bool danger = busy != null && busy.When == "danger";
        return plain | (ways | WayTo(danger ? fromX : toX, danger ? fromY : toY, away)) & has;
    }

    private int WayTo(double x, double y, bool away)
    {
        if ((has & 3) == 0) x = 0;
        if ((has & 12) == 0) y = 0;
        double whole = Math.Sqrt(x * x + y * y);
        if (whole < 1) return 0;
        if (away) { x = -x; y = -y; }
        return (x / whole > 0.38 ? 2 : x / whole < -0.38 ? 1 : 0) | (y / whole > 0.38 ? 8 : y / whole < -0.38 ? 4 : 0);
    }

    private void Settle(double now)
    {
        while (open.Count > 0 && now - open[0].At > Window + 200)
        {
            Use use = open[0];
            Ability one = use.By;
            open.RemoveAt(0);
            // To get through a danger without harm is what such an ability is for, and that shows only in a bar.
            bool good = one.When == "hurt" ? use.Healed : one.When == "danger" ? Health >= 0 && lostBefore - use.Lost < 0.02 : use.Credit > 0.25;
            if (good) one.Gained++;
            if (one.When == "hurt" || one.When == "danger") continue;
            // Pressed before it was ready again, it says nothing about the distance.
            bool early = !good && one != basic && one.Every <= 0 && one.GoodAt > 0 && use.At - one.GoodAt < Math.Max(one.Real, Shortest(one));
            if (!double.IsNaN(use.Far) && !early) Keep(one.Places, new[] { use.Far, good ? 1.0 : 0 });
            if (one != basic && one.GoodAt > 0) Keep(one.Waits, new[] { use.At - one.GoodAt, good ? 1.0 : 0 });
            if (good) one.GoodAt = use.At;
            // Where nothing ever shows a gain, its absence says nothing.
            if (gains < 4) continue;
            Measure(one);
            Time(one);
        }
    }
    private static double Shortest(Ability one) { double least = 1e18; foreach (double[] use in one.Waits) if (use[1] > 0) least = Math.Min(least, use[0]); return least > 1e17 ? 30000 : least; }
    private static void Keep(List<double[]> list, double[] one) { list.Add(one); if (list.Count > 24) list.RemoveAt(0); }

    // The distance up to which it mostly worked. A little more is tried each time, so it also grows.
    private static void Measure(Ability one)
    {
        int good = one.Places.FindAll(delegate(double[] use) { return use[1] > 0; }).Count;
        if (one.Places.Count < 6) return;
        if (good == 0) { if (one.When == "close") { one.Reach = Math.Max(0.3, one.Reach * 0.8); one.Places.RemoveRange(0, 3); } return; }
        if (good < 3) return;
        double best = -1e9, reach = 0;
        foreach (double[] to in one.Places)
        {
            double worth = 0;
            foreach (double[] use in one.Places) if (use[0] <= to[0]) worth += use[1] > 0 ? 1 : -0.6;
            if (worth > best || worth == best && to[0] > reach) { best = worth; reach = to[0]; }
        }
        // Far beyond what was tried nothing is known, so nothing is ruled out there.
        bool beyond = one.Places.Exists(delegate(double[] use) { return use[0] > reach; });
        if (beyond || !double.IsInfinity(one.Reach)) one.Reach = Math.Max(0.3, reach * 1.1);
    }

    // Where it did nothing soon after it had worked and worked again later, the time between is its real wait. Nobody said it, or this is not asked.
    private static void Time(Ability one)
    {
        if (one.Every > 0 || one.Waits.Count < 5) return;
        double longest = 0, shortest = 1e18;
        int early = 0, late = 0;
        foreach (double[] use in one.Waits) if (use[1] > 0) { shortest = Math.Min(shortest, use[0]); late++; }
        foreach (double[] use in one.Waits) if (use[1] == 0 && use[0] < shortest) { longest = Math.Max(longest, use[0]); early++; }
        if (late > 1 && early > 2 && longest > 0) one.Real = Math.Max(300, Math.Min(120000, (longest + shortest) / 2));
    }

    // Whether there is something to fight, and not only to collect. Through the own eyes nobody knows how far an ordinary shot goes, so without
    // an ability for some distance it walks as it was told.
    public bool Fights { get { return strikes && !camera || Abilities.Exists(delegate(Ability one) { return one.Attacks; }); } }

    // Where to walk in a fight. Something for close up that is ready is worth going near. Meanwhile it stays where the others do not reach it.
    public Walker.Keys Walk(Feet feet, Pilot.Course? own, bool standing, List<Pilot.Course> goals, List<Pilot.Course> threats, int aim, double left, double top, double right, double bottom, double now)
    {
        double most = 1e18, border = Border;
        bool near = false, any = false;
        foreach (Ability one in Abilities) if (one.When == "close") { any = true; if (now - one.At > one.Wait - 500) { near = true; most = Math.Min(most, one.Reach * 0.8); } }
        double least = 0;
        if (!near)
        {
            if (strikes && !mouse) most = 0.5;
            else if (any) { least = border * 1.5; most = least + 2.5; }
            else { least = 3; most = 9; foreach (Ability one in Abilities) if (one.When == "far") most = Math.Min(most, one.Reach * 0.8); most = Math.Min(most, basic.Reach * 0.8); least = Math.Min(least, most * 0.6); }
        }
        else if (strikes && !mouse) most = Math.Min(most, 0.5);
        if (camera) return feet.Fight(seen && now - lookedAt < 250, far, least, most, now - dangerAt < 300, Health, now);
        if (own == null) return new Walker.Keys();
        // A figure without a mouse looks where it went last, so it turns to the target while it attacks.
        int to = WayTo(toX, toY, false);
        if (!mouse && seen && busy != null && !Steers && busy.When != "danger" && busy.When != "hurt" && now - startedAt < 150) return Ways(to);
        if (!mouse && seen && !Steers && now - struckAt < 90) return Ways(to);
        Walker.Keys next = feet.Around(own.Value, standing, goals, threats, aim, Unit(own, own.Value), least, most, has, mouse ? 1 : 0, Health, left, top, right, bottom, now);
        int ways = (next.Left ? 1 : 0) | (next.Right ? 2 : 0) | (next.Up ? 4 : 0) | (next.Down ? 8 : 0);
        if (!mouse && seen && ways == 0 && far <= most && faces != to) return Ways(to);
        if (ways != 0) faces = ways;
        return next;
    }
    private int faces;
    private double struckAt = -1e9;
    private Walker.Keys Ways(int to) { faces = to; return new Walker.Keys { Left = (to & 1) != 0, Right = (to & 2) != 0, Up = (to & 4) != 0, Down = (to & 8) != 0 }; }

    public bool Within(double away) { return seen && far <= away; }
}

// Finds what moves as the target, and the figure that goes where the keys say, when nobody said what they look like.
internal sealed class Movers
{
    private readonly Scene scene = new Scene();
    private readonly List<double[]> pressed = new List<double[]>();
    private readonly HashSet<int> own = new HashSet<int>(), others = new HashSet<int>();
    private static readonly List<Gauge> None = new List<Gauge>();
    private readonly int has;
    private double seenAt = -1, tryAt = -1, foundAt = -1;

    public Movers(int has) { this.has = has; }

    public void Pressed(int keys, double now) { keys &= 15; if (pressed.Count == 0 || (int)pressed[pressed.Count - 1][1] != keys) pressed.Add(new[] { now, keys }); }

    // goals, me: which of the two are looked for. left and top: where the picture begins on the screen.
    public void Look(Func<int, int, int> at, int wide, int high, double now, bool goals, bool me, double left, double top, List<Pilot.Seen> found)
    {
        double passed = seenAt < 0 ? 0 : Math.Min(60, now - seenAt);
        seenAt = now;
        int keys = 0;
        // The picture is a little behind the keys.
        while (pressed.Count > 1 && pressed[1][0] <= now - 90) pressed.RemoveAt(0);
        if (pressed.Count > 0 && pressed[0][0] <= now - 90) keys = (int)pressed[0][1];
        List<Actor.Thing> things = scene.See(at, wide, high, now, has == 0 ? -1 : keys & has, passed, None);
        Actor.Thing? figure = has == 0 ? null : scene.Own;
        if (figure != null) { foundAt = now; if (me) found.Add(SeenOf(figure.Value, 2, left, top)); }
        if (!goals) return;
        foreach (Actor.Thing one in things)
        {
            // What comes out of the own figure and flies away is its own shot.
            if (!own.Contains(one.Id) && !others.Contains(one.Id))
            {
                bool mine = false;
                if (figure != null) { Actor.Thing it = figure.Value; mine = one.W * one.H < it.W * it.H * 0.6 && Math.Abs(one.FromX - it.X) < it.W * 1.2 + one.W && Math.Abs(one.FromY - it.Y) < it.H * 0.8 + one.H; }
                (mine ? own : others).Add(one.Id);
                if (own.Count + others.Count > 2000) { own.Clear(); others.Clear(); }
            }
            if (!own.Contains(one.Id)) found.Add(SeenOf(one, 0, left, top));
        }
    }

    private static Pilot.Seen SeenOf(Actor.Thing one, int kind, double left, double top) { return new Pilot.Seen { X = one.X + left, Y = one.Y + top, W = one.W, H = one.H, Kind = kind }; }

    // Which figure follows the keys shows only when keys are down, so each way is tried for a moment until it is found.
    public int Try(double now)
    {
        if (has == 0 || foundAt > 0 && now - foundAt < 500) { tryAt = -1; return 0; }
        if (tryAt < 0) tryAt = now;
        int step = (int)((now - tryAt) / 260);
        if (step >= 40) return 0;
        for (int i = 0, way = step; i < 4; i++) { int key = 1 << ((way + i) & 3); if ((has & key) != 0) return key; }
        return 0;
    }
}
