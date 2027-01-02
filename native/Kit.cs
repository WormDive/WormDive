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
        // An attack with a key of which nobody knows a waiting time. Right after a hit it follows at once, because that is what a combination is. Without one
        // it waits, because who strikes at nothing stands open.
        internal bool Chains;
        // Luck: how often it worked lately, from 0 to 1. Exposed: how often the figure was hurt while it used this. HeldFrom: since when it waits
        // for a better moment. Measured: its reach was found out.
        internal double Luck = 0.5, Exposed, HeldFrom = -1, FirstAt;
        internal bool Measured;
        internal readonly List<double[]> Places = new List<double[]>(), Waits = new List<double[]>();
        // A time that was only said can be too short. Then what showed counts, but not without limit.
        public double Wait { get { return Every > 0 ? Math.Max(Every, Math.Min(Real, Every * 3)) : Real > 0 ? Real : Chains ? Alone : When == "hurt" ? 6000 : When == "often" ? 3000 : When == "far" ? 2000 : 1500; } }
        // Nobody knows yet when it helps, so that is found out.
        internal bool Unknown { get { return When == "learn"; } }
        internal bool Attacks { get { return When == "close" || When == "far"; } }
        // What hardly ever works is tried less often, but it is never given up, so that it comes back as soon as it works. To dodge is always worth it.
        internal double Pause { get { double most = When == "danger" ? 1 : Attacks ? 4 : 2; return Wait * (Luck >= 0.2 ? 1 : 1 + (most - 1) * (0.2 - Luck) / 0.2); } }
        // The distance up to which it is used. Now and then a little further, because otherwise a mistake about it would stay for ever.
        internal double Most(double now) { return Reach * (Measured && ((Used + UsedBefore) % 8 == 7 || now - Math.Max(At, FirstAt) > Pause * 3 + 3000) ? 1.6 : 1.1); }
        // follows: something was hit a moment ago.
        internal bool Ready(double now, bool follows = false) { return now - At >= (follows && Chains && Every <= 0 ? Chain : Pause); }
    }

    private sealed class Use { public Ability By; public double At, Far, Credit, Health, Lost; public int Lead; public bool Healed, Hit; }
    private sealed class Met { public double At, X, Y, Far, Mark = -1, Since, FirstX, FirstY; public int Times; public bool Edge, Gone; public readonly List<double[]> Tallness = new List<double[]>(); }

    // Window: how long after a use something can come from it. Gap: the rest between two abilities, so that one is over before the next.
    private const double Window = 1200, Gap = 350, Quick = 60, Alone = 900, Chain = 160, Follows = 650, Low = 0.4, Usual = 1.2;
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
    private double hitAt = -1e9;
    private int gains, gainsBefore;
    // What earlier plays found out, by the name of the ability. What is not there this time is handed on as it was.
    private readonly Dictionary<string, Dictionary<string, object>> memory = new Dictionary<string, Dictionary<string, object>>(StringComparer.OrdinalIgnoreCase);
    private const int MostKept = 24;
    private const double Space = 0.5, Unseen = 500;
    // How it gets hurt. Clear: the distance at which the others do not reach it. Care: from 0 to 1, more with each time it is hurt and less with
    // each gain. Room: how far it stays from what flies at it. All of them go back by themselves while nothing happens.
    public double Clear, Care, Room = Space;
    private double nearGoal = double.NaN, nearThreat = double.NaN;
    private bool remembers;
    // How long before something arrives it dodges, and how often that was tried and went well. The third one is what it begins with.
    private static readonly double[] Leads = { 250, 350, 450, 600 };
    private readonly double[] tried = { 1, 1, 3, 1 }, worked = { 0.5, 0.5, 2, 0.5 };
    private int lead = 2, dodges;
    private double comesAt = -1e9;
    private readonly Trials trials = new Trials();
    public double Lead { get { return Leads[lead]; } }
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
        foreach (Ability old in Abilities) if (old.Used + old.UsedBefore > 0 && !next.Exists(delegate(Ability one) { return Same(one.Name, old.Name); })) memory[old.Name] = Told(old);
        foreach (Ability one in next)
        {
            Ability was = Abilities.Find(delegate(Ability other) { return Same(other.Name, one.Name); });
            if (double.IsPositiveInfinity(one.Reach) && one.When == "close") one.Reach = Usual;
            one.Chains = !camera && !mouse && one.Attacks;
            if (was == null) { Fill(one); continue; }
            one.At = was.At; one.Used = was.Used; one.Gained = was.Gained; one.UsedBefore = was.UsedBefore; one.GainedBefore = was.GainedBefore; one.Real = was.Real; one.GoodAt = was.GoodAt;
            one.Waits.AddRange(was.Waits);
            if (one.When != was.When) continue;
            one.Luck = was.Luck; one.Exposed = was.Exposed; one.Places.AddRange(was.Places);
            if (was.Measured || was.Gained + was.GainedBefore > 2) { one.Reach = was.Reach; one.Measured = was.Measured; }
        }
        Abilities = next;
        Rest();
    }

    private static bool Same(string a, string b) { return string.Equals(a, b, StringComparison.OrdinalIgnoreCase); }
    private static double Number(Dictionary<string, object> source, string name, double other) { return Recalled.Number(source, name, other); }
    private static double Limit(double value, double least, double most) { return value >= least ? Math.Min(most, value) : least; }

    private static List<double[]> Rows(Dictionary<string, object> source, string name, int wide) { return Recalled.Rows(source.ContainsKey(name) ? source[name] : null, wide); }

    // What earlier plays found out, as Learned and Hurting gave it
    public void Recall(Dictionary<string, object> kit, Dictionary<string, object> fight)
    {
        if (kit != null)
        {
            foreach (var one in kit)
            {
                var known = one.Value as Dictionary<string, object>;
                if (known == null) continue;
                memory[one.Key] = known; gainsBefore += (int)Number(known, "gained", 0);
            }
            foreach (Ability one in Abilities) Fill(one);
            Fill(basic);
        }
        if (fight == null) return;
        remembers = true;
        // A new round can be different, so it begins a little bolder than the last one ended.
        Clear = Limit(Number(fight, "clear", 0), 0, 4); Care = Limit(Number(fight, "care", 0) * 0.8, 0, 1); Room = Limit(Number(fight, "room", Space), Space, 1.2);
        foreach (double[] row in Rows(fight, "dodges", 3)) { int at = Array.IndexOf(Leads, row[0]); if (at >= 0 && row[1] > 0) { tried[at] = Math.Min(24, row[1]); worked[at] = Limit(row[2], 0, tried[at]); } }
        lead = Best();
    }

    private void Fill(Ability one)
    {
        Dictionary<string, object> known;
        if (!memory.TryGetValue(one.Name, out known)) return;
        one.UsedBefore = (int)Limit(Number(known, "used", 0), 0, 9999); one.GainedBefore = (int)Limit(Number(known, "gained", 0), 0, 9999);
        double reach = Number(known, "reach", 0), wait = Number(known, "wait", 0);
        if (wait > 0) one.Real = Limit(wait, 300, 120000);
        // For another moment than before, its luck and its distances say nothing.
        if (known.ContainsKey("when") && known["when"] as string != one.When) return;
        one.Luck = 0.5 + 0.9 * (Limit(Number(known, "luck", 0.5), 0, 1) - 0.5); one.Exposed = 0.9 * Limit(Number(known, "exposed", 0), 0, 1);
        one.Places.Clear(); one.Places.AddRange(Rows(known, "places", 2));
        one.Waits.Clear(); one.Waits.AddRange(Rows(known, "waits", 2));
        one.Measured = known.ContainsKey("measured") && true.Equals(known["measured"]);
        if (reach > 0 && (one.Measured || one.GainedBefore > 2)) one.Reach = Limit(reach, 0.3, 60);
    }

    // Where nothing ever shows a gain, its absence says nothing. Short rounds count together.
    private bool Shows { get { return gains >= 4 || gains > 0 && gainsBefore >= 4; } }

    // A miss only counts where a hit would have been seen.
    private List<double[]> Sure(List<double[]> rows, int places)
    {
        bool shows = Shows;
        return rows.FindAll(delegate(double[] row) { return shows || row[1] > 0; }).ConvertAll(delegate(double[] row) { return new[] { Math.Round(row[0], places), row[1] }; });
    }

    private Dictionary<string, object> Told(Ability one)
    {
        // A play in which nothing could be seen takes nothing away from what was known.
        Dictionary<string, object> before;
        bool had = memory.TryGetValue(one.Name, out before) && !Shows;
        return new Dictionary<string, object> {
            { "when", one.When }, { "reach", double.IsInfinity(one.Reach) ? null : (object)Math.Round(one.Reach, 2) }, { "measured", one.Measured }, { "wait", one.Real > 0 ? (object)Math.Round(one.Real) : null },
            { "used", Math.Min(9999, one.Used + one.UsedBefore) }, { "gained", Math.Min(9999, one.Gained + one.GainedBefore) }, { "luck", Math.Round(one.Luck, 2) }, { "exposed", Math.Round(one.Exposed, 2) },
            { "places", had && before.ContainsKey("places") ? before["places"] : Sure(one.Places, 2) }, { "waits", had && before.ContainsKey("waits") ? before["waits"] : Sure(one.Waits, 0) } };
    }

    // For the next play: each ability under its name
    public Dictionary<string, object> Learned()
    {
        var all = new Dictionary<string, object>();
        foreach (Ability one in new List<Ability>(Abilities) { basic }) if (one.Used + one.UsedBefore > 0) all[one.Name] = Told(one);
        foreach (var one in memory) if (all.Count < MostKept && !Same(one.Key, Attack) && !Abilities.Exists(delegate(Ability other) { return Same(other.Name, one.Key); })) all[one.Key] = one.Value;
        return all;
    }

    // And how it got hurt, or null as long as nobody knows its health
    public Dictionary<string, object> Hurting()
    {
        if (Health < 0 && !remembers) return null;
        var rows = new List<double[]>();
        for (int i = 0; i < Leads.Length; i++) rows.Add(new[] { Leads[i], Math.Round(tried[i], 2), Math.Round(worked[i], 2) });
        return new Dictionary<string, object> { { "clear", Math.Round(Clear, 2) }, { "care", Math.Round(Care, 2) }, { "room", Math.Round(Room, 2) }, { "dodges", rows } };
    }

    private int Best() { int best = 2; for (int i = 0; i < Leads.Length; i++) if (worked[i] / tried[i] > worked[best] / tried[best] + 0.01) best = i; return best; }

    // Whether the last dodge got it through, and how early the next one should be. Now and then it tries another moment, less often where it goes well.
    private void Dodged(int at, bool good)
    {
        tried[at]++; if (good) worked[at]++;
        // What was long ago counts less.
        if (tried[at] > 24) { tried[at] /= 2; worked[at] /= 2; }
        lead = Best();
        int pause = worked[lead] > tried[lead] * 0.8 ? 12 : 5;
        if (++dodges % pause == 0) lead = (lead + 1 + dodges / pause % (Leads.Length - 1)) % Leads.Length;
    }

    // It was hurt. What was near then did it, and from there it reaches the figure.
    private void Harmed(double now)
    {
        foreach (Use one in open) if (now - one.At < 700) one.Hit = true;
        if (now - lookedAt > 400) return;
        if (nearThreat < 1 && !(nearGoal < nearThreat)) { Room = Math.Min(1.2, Room + 0.1); return; }
        if (!(nearGoal < 5)) return;
        Care = Math.Min(1, Care + 0.2);
        double reach = Math.Min(4, nearGoal + 0.5);
        Clear += (reach > Clear ? 0.3 : 0.1) * (reach - Clear);
    }

    private void Calm(double passed)
    {
        if (Health < 0 || !(nearGoal < 5 || nearThreat < 5)) return;
        Care *= Math.Exp(-passed / 20000); Clear *= Math.Exp(-passed / 60000); Room = Space + (Room - Space) * Math.Exp(-passed / 60000);
    }

    // How much health was lost in the last ten seconds, as a part of all of it, or below 0 when nobody knows
    public double Hurt(double now) { if (Health < 0) return -1; double sum = 0; foreach (double[] one in drops) if (now - one[0] < 10000) sum += one[1]; return sum; }

    // lost: all that was lost until now
    public void Feel(double share, double lost, double now)
    {
        trials.Feel(share, Health, lost - lostBefore, now);
        Health = share;
        if (lost > lostBefore + 0.001) { drops.Add(new[] { now, lost - lostBefore }); if (drops.Count > 200) drops.RemoveRange(0, 100); if (lost > lostBefore + 0.02) { droppedAt = now; Harmed(now); } }
        lostBefore = lost;
        foreach (Use one in open) if (share > one.Health + 0.03) one.Healed = true;
    }

    // Something got better: points, a gauge, the bar of a target, or a target that is gone.
    public void Gain(double gain, double late, double now)
    {
        if (gain <= 0) return;
        gains++; hitAt = now;
        trials.Gained(gain, late, now);
        Care = Math.Max(0, Care - 0.05);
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
        Calm(Limit(now - lookedAt, 0, 100));
        if (lookedAt < 0) foreach (Ability one in new List<Ability>(Abilities) { basic }) one.FirstAt = now;
        lookedAt = now;
        seen = goals.Count > 0;
        trials.Seen(seen);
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
        nearGoal = goals.Count > 0 && (camera || own != null) ? closest : double.NaN; nearThreat = double.NaN;
        foreach (Pilot.Course one in threats) { double away = FarOf(own, one); if (!(away >= nearThreat)) nearThreat = away; }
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
            // What is only lost from sight for a moment comes back near there. So it waits until that would have happened.
            if (one.Gone || now - one.At < Unseen) continue;
            one.Gone = true;
            if (one.Times < 6 || one.Edge) continue;
            bool again = false;
            foreach (Met other in met.Values) if (other != one && other.Since >= one.At - 50 && Math.Abs(other.FirstX - one.X) + Math.Abs(other.FirstY - one.Y) < High * 0.2) again = true;
            // In a fight that is followed by how the others fly, that says it better: here nobody knows whether it was only out of sight.
            if (!again && !Judged) Gain(1, Unseen + 120, now);
        }
        foreach (int id in old) met.Remove(id);
    }

    // What one thing does from picture to picture: its bar gets shorter, or it comes quickly.
    private void Meet(Pilot.Course? own, Pilot.Course one, bool avoid, bool forward, double left, double top, double right, double bottom, double now)
    {
        Met it;
        if (!met.TryGetValue(one.Id, out it)) met[one.Id] = it = new Met { Since = now, FirstX = one.AtX, FirstY = one.AtY };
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
            comes = grows > 1 / ((forward ? 1 : 2) * Lead) && one.H > High * (avoid ? 0.02 : 0.12) && grows * passed > 3 / Math.Max(1, one.H);
        }
        else if (own != null && one.Known)
        {
            Pilot.Course me = own.Value;
            double x = one.X - me.X, y = one.Y - me.Y, away = Math.Max(1, Math.Sqrt(x * x + y * y)), unit = Unit(own, one), vx = one.VX - me.VX, vy = one.VY - me.VY, toward = -(x * vx + y * vy) / away;
            bool hits = false;
            for (int time = 0; time <= (avoid ? Lead : Lead - 100); time += 50) if (Math.Abs(x + vx * time) < (one.W + me.W) / 2 + unit * 0.15 && Math.Abs(y + vy * time) < (one.H + me.H) / 2 + unit * 0.15) hits = true;
            // Most of them come closer all the time. Danger is one that does so much faster than usual.
            if (!avoid) { double pace = Math.Sqrt(one.VX * one.VX + one.VY * one.VY) / unit; usual = usual == 0 ? pace : usual + 0.002 * (pace - usual); }
            comes = hits && toward > 0 && (avoid || toward / unit > Math.Max(0.003, usual * 1.7));
        }
        if (!comes) return;
        if (now - dangerAt > 400) Dangers++;
        dangerAt = comesAt = now;
        if (own != null) { fromX = one.X - own.Value.X; fromY = one.Y - own.Value.Y; }
    }

    // The ordinary attack was made.
    public void Strike(double now)
    {
        if (!seen || far > basic.Most(now)) return;
        Struck++; struckAt = now; Begin(basic, now);
    }

    // Whether the ordinary attack is worth it at this distance. Where it only ever missed from, it goes nearer first, but not for long.
    public bool Worth(double now)
    {
        if (!seen || !basic.Measured || !(far > basic.Most(now))) { basic.HeldFrom = -1; return true; }
        if (basic.HeldFrom < 0) basic.HeldFrom = now;
        return now - basic.HeldFrom > 1200;
    }

    // What is tried and learned about how to fight
    public PlayStyle Style = new PlayStyle();

    // Somebody else tells when one of the others is hit or gone
    public bool Judged;

    // Hears of every ability that is used, and whether it is an attack.
    public Action<string, bool, double> Did;

    private void Begin(Ability one, double now)
    {
        if (Did != null) Did(one.Name, one == basic || one.Attacks, now);
        one.Used++; one.HeldFrom = -1;
        open.Add(new Use { By = one, At = now, Far = far, Health = Health, Lost = lostBefore, Lead = now - comesAt < 150 ? lead : -1 });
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
            // The rest of a combination hits nobody once the other one is far away, and only leaves the figure open.
            if (busy.Chains && busy.Steps.Count > 2 && now - startedAt > 150 && now - lookedAt < 250 && seen && far > Math.Max(Usual, busy.Reach) * 1.6 + 1) { hands.Clear(); down = 0; }
            if (hands.Busy) return Held = Turned(down);
            busy = null; endedAt = now;
        }
        Held = 0; Steers = false;
        Ability best = null;
        bool fresh = now - lookedAt < 250;
        int rank = 0;
        string moment = Moment(fresh, now);
        trials.See(moment, now);
        bool follows = Judged && now - hitAt < Follows;
        foreach (Ability one in Abilities)
        {
            if (one.Unknown || !one.Ready(now, follows) || barred != null && barred(one)) continue;
            // What fits this very moment comes before what always fits.
            int level = one.When == "hurt" ? 4 : one.When == "danger" ? 3 : one.Attacks ? 2 : 1;
            if (now - endedAt < (level > 2 ? Quick : follows && one.Chains ? Quick : Gap + Style.Beat) || level < rank || !Fits(one, fresh, now)) continue;
            // The one with the longest wait is the strongest, so it goes first and the others fill the time until it is back.
            if (level > rank || one.Wait * (0.5 + one.Luck) > best.Wait * (0.5 + best.Luck)) { best = one; rank = level; }
        }
        // A key whose moment was found out goes by how urgent that is. One that is still tried out waits until nothing else is to be done.
        if (now - endedAt >= (Trials.Level(moment) > 2 ? Quick : Gap) && Trials.Level(moment) > rank)
        {
            Ability found = trials.Use(Abilities.FindAll(delegate(Ability one) { return one.Unknown && (barred == null || !barred(one)); }), moment, best == null && now - endedAt >= Gap, now);
            if (found != null) best = found;
        }
        if (best == null) return 0;
        best.At = startedAt = now;
        busy = best;
        if (best.Attacks && seen) Struck++;
        // What comes of an unknown one is judged on its own.
        if (!best.Unknown) Begin(best, now); else { best.Used++; if (Did != null) Did(best.Name, true, now); }
        hands.Play(best.Steps, now);
        return Held = Turned(hands.At(now));
    }

    private double shareOfWalking, calmX, calmY, calmAt = -1;
    private bool edge, stuck;

    // What the walking is like. ways: the keys for it that are down. own: where the figure is, or null when it is always at one place of the
    // picture or not seen. atEdge: the ground ends near it. falls: how often it fell until now.
    public void Around(int ways, Pilot.Course? own, bool atEdge, int falls, double now)
    {
        edge = atEdge;
        trials.Place(own, falls, now);
        if (own == null) { calmAt = -1; stuck = false; return; }
        double size = Math.Max(1, (own.Value.W + own.Value.H) / 2);
        // Who wants to walk and stays where they are is stuck.
        if (calmAt < 0 || Math.Abs(own.Value.X - calmX) + Math.Abs(own.Value.Y - calmY) > size * 0.3) { calmAt = now; calmX = own.Value.X; calmY = own.Value.Y; shareOfWalking = 0; stuck = false; }
        else if (now - calmAt > 900) stuck = shareOfWalking > 0.7;
        shareOfWalking += 0.02 * ((ways & 15 & has) != 0 ? 1 - shareOfWalking : -shareOfWalking);
    }

    // The one thing that says most about now
    private string Moment(bool fresh, double now)
    {
        if (Health >= 0 && Health < Low) return "low";
        if (now - comesAt < 150) return "danger";
        if (stuck) return "stuck";
        if (now - droppedAt < 1500) return "hurt";
        if (edge) return "edge";
        if (!fresh || !seen) return "none";
        return double.IsNaN(far) ? "seen" : far <= Border * 1.5 ? "close" : far < 6 ? "middle" : "far";
    }

    // Which unknown key was found to help when, in a few words, or null
    public List<string> FoundOut() { return trials.Found(); }
    public Dictionary<string, object> Moments() { return trials.Learned(); }
    public void RecallMoments(Dictionary<string, object> kept) { trials.Recall(kept); }

    private bool Fits(Ability one, bool fresh, double now)
    {
        if (one.When == "hurt") return Health >= 0 && Health < Low;
        if (!fresh) return false;
        if (one.When == "danger") return now - dangerAt < 150;
        if (!seen) return false;
        // Without a place of the own figure nobody knows the distance, so only the aim counts.
        if (double.IsNaN(far)) return one.When == "often" || Aimed;
        if (one.When == "close") return Aimed && far <= one.Most(now) && !Risky(one, now);
        if (one.When == "far") return Aimed && far > Border && far <= one.Most(now) && !Risky(one, now);
        return far <= one.Most(now);
    }

    // Where it was often hurt while it used this, it waits until a danger is over, but not for long.
    private bool Risky(Ability one, double now)
    {
        if (one.Exposed < 0.25 || now - dangerAt > 200 + 400 * one.Exposed) return false;
        if (one.HeldFrom < 0) one.HeldFrom = now;
        return now - one.HeldFrom < 1200;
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
            if (Health >= 0 && one.Attacks) one.Exposed += 0.15 * ((use.Hit ? 1 : 0) - one.Exposed);
            if (one.When == "hurt" || one.When == "danger")
            {
                // After it was hurt already, it was too late to get through anything.
                if (Health < 0 || one.When == "danger" && use.Lead < 0) continue;
                one.Luck += 0.15 * ((good ? 1 : 0) - one.Luck);
                if (one.When == "danger") Dodged(use.Lead, good);
                continue;
            }
            // Pressed before it was ready again, it says nothing about the distance.
            bool early = !good && one != basic && one.Every <= 0 && one.GoodAt > 0 && use.At - one.GoodAt < Math.Max(one.Real, Shortest(one));
            if (!double.IsNaN(use.Far) && !early) Keep(one.Places, new[] { use.Far, good ? 1.0 : 0 });
            if (one != basic && one.GoodAt > 0) Keep(one.Waits, new[] { use.At - one.GoodAt, good ? 1.0 : 0 });
            if (good) one.GoodAt = use.At;
            if (!Shows) continue;
            if (!early) one.Luck += 0.15 * ((good ? 1 : 0) - one.Luck);
            Measure(one);
            Time(one);
        }
    }
    private static double Shortest(Ability one) { double least = 1e18; foreach (double[] use in one.Waits) if (use[1] > 0) least = Math.Min(least, use[0]); return least > 1e17 ? 30000 : least; }
    private static void Keep(List<double[]> list, double[] one) { list.Add(one); if (list.Count > 24) list.RemoveAt(0); }

    // The distance up to which it mostly worked. A little more is tried each time, so it also grows.
    private void Measure(Ability one)
    {
        int good = one.Places.FindAll(delegate(double[] use) { return use[1] > 0; }).Count;
        if (one.Places.Count < 6) return;
        if (good == 0)
        {
            // It always misses from there, so it is tried from nearer.
            if (one.When == "close") one.Reach = Math.Max(0.3, one.Reach * 0.8);
            else if (one.When == "far") { double most = 0; foreach (double[] use in one.Places) most = Math.Max(most, use[0]); one.Reach = Math.Max(Border + 1, Math.Min(one.Reach, most) * 0.85); }
            else return;
            one.Measured = true; one.Places.RemoveRange(0, 3);
            return;
        }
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
        if (beyond || !double.IsInfinity(one.Reach)) { one.Reach = Math.Max(0.3, reach * 1.1); one.Measured = true; }
    }

    // Where it did nothing soon after it had worked and worked again later, the time between is its real wait.
    private static void Time(Ability one)
    {
        if (one.Waits.Count < 5) return;
        double longest = 0, shortest = 1e18;
        int early = 0, late = 0;
        foreach (double[] use in one.Waits) if (use[1] > 0) { shortest = Math.Min(shortest, use[0]); late++; }
        foreach (double[] use in one.Waits) if (use[1] == 0 && use[0] < shortest) { longest = Math.Max(longest, use[0]); early++; }
        if (late > 1 && early > 2 && longest > 0) one.Real = Math.Max(300, Math.Min(120000, (longest + shortest) / 2));
        // What was said is right after all.
        else if (one.Every > 0 && late > 1 && shortest < one.Every * 1.15) one.Real = 0;
    }

    // Whether there is something to fight, and not only to collect. Through the own eyes nobody knows how far an ordinary shot goes, so without
    // an ability for some distance it walks as it was told.
    public bool Fights { get { return strikes && !camera || Abilities.Exists(delegate(Ability one) { return one.Attacks; }); } }

    // Where to walk in a fight. Something for close up that is ready is worth going near. Meanwhile it stays where the others do not reach it.
    public Walker.Keys Walk(Feet feet, Pilot.Course? own, bool standing, List<Pilot.Course> goals, List<Pilot.Course> threats, int aim, double left, double top, double right, double bottom, double now)
    {
        double most = 1e18, border = Border;
        bool near = false, any = false;
        foreach (Ability one in Abilities) if (one.When == "close") { any = true; if (one.Chains || now - one.At > one.Pause - 500) { near = true; most = Math.Min(most, one.Reach * 0.8); } }
        double least = 0;
        // Stepping out between two strikes is a way to fight, also when something is ready.
        bool steps = now % 1800 < 900 * Style.Backs;
        if (steps) near = false;
        if (!near)
        {
            if (strikes && !mouse) { most = Math.Min(0.5, basic.Reach * 0.8) * Style.Stretch; if (steps || Backs(now)) { least = Math.Max(Clear, 1.5); most = least + 1.5; } }
            else if (any) { least = Math.Max(border * 1.5, Clear); most = least + 2.5; }
            else { least = 3; most = 9; foreach (Ability one in Abilities) if (one.When == "far") most = Math.Min(most, one.Reach * 0.8); most = Math.Min(most, basic.Reach * 0.8); least = Math.Min(Math.Max(least, Clear), most * 0.6); }
        }
        else if (strikes && !mouse) most = Math.Min(most, 0.5 * Style.Stretch);
        else if (!mouse) most *= Math.Min(1.2, Style.Stretch);
        feet.Room = Room;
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
    // After it was hurt a lot up close, it goes out of their reach between its attacks. That is never more than half of the time.
    private bool Backs(double now) { return Care > 0.3 && Clear > 0.5 && now % 1800 < 900 * Care; }
    private int faces;
    private double struckAt = -1e9;
    private Walker.Keys Ways(int to) { faces = to; return new Walker.Keys { Left = (to & 1) != 0, Right = (to & 2) != 0, Up = (to & 4) != 0, Down = (to & 8) != 0 }; }

    // Whether the walking may turn at once: something comes, or an attack needs the figure to look there.
    public bool Turns(double now) { return busy != null || now - dangerAt < 300 || now - struckAt < 90; }

    public bool Within(double away) { return seen && far <= away; }
}

// Finds out when a key helps of which nobody said it. It is pressed now and then in different moments, and what follows is compared with what
// was before, and with what happens in the same moment without it. Nothing here knows what the key is for.
internal sealed class Trials
{
    // Tries: how often it was pressed in this moment. Worth: what came of it, from -1 to 1, the last ones count most.
    // Waited: how long before this play it was last tried, in time that was played.
    private sealed class Cell { public double Worth, At = -1e9, Waited; public int Tries; public bool Believed; }
    private sealed class Usual { public double Mean, Spread; public int Count; }
    private struct Point { public double At, Sum, Seen, X, Y, Size; public int Looks; }
    private sealed class Press { public Kit.Ability By; public string Moment; public double At; public bool Sure; }

    // Window: how long before and after a press is compared. Late: what comes a little later still counts.
    private const double Window = 1500, Late = 250, Rest = 2500, First = 3000;
    // Enough: how often it has to be tried before it is believed. Doubtful: below that it is not believed any more.
    private const double Doubtful = 0.3;
    private const int Most = 24, Enough = 5;
    private readonly Dictionary<string, Dictionary<string, Cell>> cells = new Dictionary<string, Dictionary<string, Cell>>(StringComparer.OrdinalIgnoreCase);
    // usual: with what was kept from former rounds. today: only from this one.
    private readonly Dictionary<string, Usual> usual = new Dictionary<string, Usual>(), today = new Dictionary<string, Usual>();
    private readonly List<Point> points = new List<Point>();
    private readonly List<double> gained = new List<double>();
    private Press open;
    private Kit.Ability back;
    private double sum, seen, pressedAt = -1e9, sampledAt = -1e9, startedAt = -1, x = double.NaN, y, size = 1;
    private string sampled;
    private int looks, fell;

    // 4 for what cannot wait, and 2 for what is no more urgent than an attack
    public static int Level(string moment) { return moment == "low" ? 5 : moment == "danger" || moment == "stuck" || moment == "edge" || moment == "hurt" ? 4 : 3; }

    public void Feel(double share, double before, double lost, double now)
    {
        if (share < 0 || before < 0) return;
        if (lost > 0.001) sum -= lost * 5;
        // Full again at once is a new round and no help.
        else if (share > before + 0.004 && share - before < 0.7) sum += (share - before) * 5;
    }

    public void Gained(double gain, double late, double now)
    {
        double worth = Math.Max(0.3, Math.Min(1, gain));
        sum += worth; gained.Add(now);
        if (gained.Count > 50) gained.RemoveRange(0, 25);
        for (int i = points.Count - 1; i >= 0 && points[i].At > now - late; i--) { Point one = points[i]; one.Sum += worth; points[i] = one; }
    }

    public void Seen(bool any) { looks++; if (any) seen++; }

    public void Place(Pilot.Course? own, int falls, double now)
    {
        if (falls > fell) sum -= 2 * (falls - fell);
        fell = falls;
        if (own == null) { x = double.NaN; return; }
        x = own.Value.X; y = own.Value.Y; size = Math.Max(1, (own.Value.W + own.Value.H) / 2);
    }

    // Once for each moment in which something is decided
    public void See(string moment, double now)
    {
        if (startedAt < 0) startedAt = now;
        latest = now;
        if (moment != lasts) { lasts = moment; lastsFrom = now; }
        if (points.Count > 0 && now - points[points.Count - 1].At < 25) return;
        points.Add(new Point { At = now, Sum = sum, Seen = seen, Looks = looks, X = x, Y = y, Size = size });
        while (points.Count > 2 && points[1].At < now - 2 * Window - 2 * Late - 200) points.RemoveAt(0);
        // What happens in this moment by itself
        if (sampled != null && now - sampledAt > Window + Late)
        {
            double change;
            if (pressedAt < sampledAt - Window && Change(sampledAt, out change))
            {
                foreach (string name in new[] { sampled, Any }) foreach (var all in new[] { usual, today })
                {
                    Usual it;
                    if (!all.TryGetValue(name, out it)) all[name] = it = new Usual();
                    it.Count++;
                    double off = change - it.Mean, part = 1.0 / Math.Min(20, it.Count);
                    it.Mean += part * off; it.Spread += part * (off * off * (1 - part) - it.Spread);
                }
            }
            sampled = null;
        }
        if (sampled == null && now - startedAt > Window && now - pressedAt > Window && Lasts(now)) { sampled = moment; sampledAt = now; }
        if (open != null && now - open.At > Window + Late) Judge(now);
    }

    // What began only now still has its beginning in what was before. Only what is over quickly does not wait for that.
    private bool Lasts(double now) { return now - lastsFrom > 600 || lasts == "danger" || lasts == "hurt"; }
    private string lasts;
    // Usually: the name under which what happens by itself is kept. No ability can have it, because action-steps.cjs takes the line out of their names.
    private const string Any = "", Usually = "|usually", Anytime = "*";
    private double lastsFrom, latest;

    private Point At(double time) { for (int i = points.Count - 1; i > 0; i--) if (points[i].At <= time) return points[i]; return points[0]; }

    // How much better it went after a time than before it
    private bool Change(double time, out double change)
    {
        change = 0;
        if (points.Count < 3 || points[0].At > time - Window + 100) return false;
        change = Went(At(time), points[points.Count - 1]) - Went(At(time - Window), At(time));
        return true;
    }

    private static double SeenOf(Point from, Point to) { return to.Looks > from.Looks ? (to.Seen - from.Seen) / (to.Looks - from.Looks) : 0; }
    private static double Went(Point from, Point to)
    {
        double far = double.IsNaN(from.X) || double.IsNaN(to.X) ? 0 : Math.Min(3, (Math.Abs(to.X - from.X) + Math.Abs(to.Y - from.Y)) / to.Size);
        return to.Sum - from.Sum + SeenOf(from, to) + far * 0.5;
    }

    private void Judge(double now)
    {
        Press press = open;
        double change;
        open = null;
        // What is already used in this moment leaves no time to see it without. Then all moments together are compared with. What was kept only counts as
        // long as this round has shown too little: in a game that has changed, a key that does nothing any more would look useful against it.
        Usual it = SeenOften(today, press.Moment) ?? SeenOften(today, Any) ?? SeenOften(usual, press.Moment) ?? SeenOften(usual, Any);
        if (it == null || !Change(press.At, out change)) return;
        double worth = Math.Max(-1, Math.Min(1, (change - it.Mean) / Math.Max(0.3, 1.5 * Math.Sqrt(it.Spread))));
        bool lessSeen = SeenOf(At(press.At - Window), At(press.At)) - SeenOf(At(press.At), points[points.Count - 1]) > 0.5;
        // Perhaps it stays switched, so the same key once more takes it back.
        if (lessSeen) worth = -1;
        if (worth < -0.6) back = press.By;
        Cell cell = Of(press.By.Name, press.Moment);
        bool good = worth > 0.25;
        double weight = 1;
        if (good) press.By.Gained++;
        if (press.Sure && !good && worth > -0.6)
        {
            // It may not be ready again yet. Only when a longer wait does not help either, it speaks against it.
            if (Gap(press.By) < 20000) { press.By.Real = Gap(press.By) * 1.5; weight = 0.5; }
        }
        else if (press.Sure && good) press.By.Real = Math.Max(1500, Gap(press.By) * 0.9);
        cell.Tries++;
        cell.Worth += weight * (worth - cell.Worth) / Math.Min(8, cell.Tries);
        if (!cell.Believed) cell.Believed = Proves(cell, 0);
        else if (cell.Worth < Doubtful) { cell.Believed = false; cell.Tries = 3; }
    }

    private static Usual SeenOften(Dictionary<string, Usual> from, string moment) { Usual it; return from.TryGetValue(moment, out it) && it.Count >= 3 ? it : null; }

    // The fewer tries there are, the clearer it has to be.
    private static bool Proves(Cell cell, double less) { return cell.Tries >= Enough && cell.Worth > 0.27 - less + 1 / Math.Sqrt(Math.Min(16, cell.Tries)); }

    private static double Gap(Kit.Ability one) { return one.Real > 0 ? one.Real : 2000; }

    private Cell Of(string name, string moment)
    {
        Dictionary<string, Cell> all;
        if (!cells.TryGetValue(name, out all)) cells[name] = all = new Dictionary<string, Cell>();
        Cell cell;
        if (!all.TryGetValue(moment, out cell)) all[moment] = cell = new Cell();
        return cell;
    }

    // How long a key is left alone in a moment in which it brought nothing. What did harm is left alone much longer, but not for ever.
    private static double Pause(Cell cell)
    {
        if (cell.Tries == 0) return 0;
        // A good beginning is followed up soon.
        if (cell.Worth > 0.3) return First;
        bool harm = cell.Worth < -0.3;
        return Math.Min(harm ? 180000 : 45000, First * (harm ? 6 : 1) * Math.Pow(1.6, cell.Tries));
    }

    // The unknown key that is pressed now, or null. free: nothing else is to be done.
    public Kit.Ability Use(List<Kit.Ability> list, string moment, bool free, double now)
    {
        if (open != null) return null;
        if (back != null)
        {
            Kit.Ability it = back;
            back = null;
            if (list.Contains(it)) { pressedAt = now; return it; }
        }
        Kit.Ability best = null;
        foreach (Kit.Ability one in list) if (Of(one.Name, moment).Believed && now - one.At >= Gap(one) && (best == null || Of(one.Name, moment).Worth > Of(best.Name, moment).Worth)) best = one;
        bool sure = best != null;
        if (!sure)
        {
            Usual it;
            // Right after the start nobody has seen yet how it goes without the key, so a try would be wasted.
            if (!free || !Lasts(now) || startedAt < 0 || now - startedAt < Window || now - pressedAt < Rest + Window || !usual.TryGetValue(moment, out it) || it.Count < 3) return null;
            // While everything goes well nothing is tried.
            if (gained.FindAll(delegate(double at) { return now - at < 2500; }).Count >= 4) return null;
            foreach (Kit.Ability one in list)
            {
                Cell cell = Of(one.Name, moment);
                // The pause goes on from play to play. If it began again with each, short rounds would never see the end of it.
                double since = Since(cell, now);
                if (cell.Tries > 0 && since < Pause(cell)) continue;
                if (best == null || cell.Worth - cell.Tries * 0.1 > Of(best.Name, moment).Worth - Of(best.Name, moment).Tries * 0.1) best = one;
            }
            if (best == null) return null;
        }
        Of(best.Name, moment).At = pressedAt = now;
        open = new Press { By = best, Moment = moment, At = now, Sure = sure };
        return best;
    }

    private double Since(Cell cell, double now) { return cell.At > 0 ? now - cell.At : (startedAt < 0 ? 0 : Math.Max(0, now - startedAt)) + cell.Waited; }

    private static string Said(string moment)
    {
        return moment == "low" ? "health is low" : moment == "hurt" ? "just hurt" : moment == "danger" ? "something comes" : moment == "stuck" ? "stuck" : moment == "edge" ? "at an edge" : moment == "none" ? "no target is there" : moment == "seen" ? "a target is there" : moment == "middle" ? "a target is not far" : "a target is " + moment;
    }

    public List<string> Found()
    {
        var list = new List<string>();
        foreach (var key in cells)
        {
            var when = new List<string>();
            foreach (var one in key.Value) if (one.Value.Believed) when.Add(Said(one.Key));
            if (when.Count > 0) list.Add(key.Key + ": helps when " + string.Join(", or ", when.ToArray()));
        }
        return list.Count > 0 ? list : null;
    }

    // Tries and worth of each key in each moment, how many seconds ago it was last tried, and whether that is believed. Also what happens by itself in each moment: how often it was
    // looked at, its middle, and how far it varies. Without that, each round would first have to find it out again, and a short one is over by then.
    public Dictionary<string, object> Learned()
    {
        var all = new Dictionary<string, object>();
        foreach (var key in cells)
        {
            var moments = new Dictionary<string, object>();
            foreach (var one in key.Value) if (one.Value.Tries > 0) moments[one.Key] = new[] { one.Value.Tries, Math.Round(one.Value.Worth, 2), Math.Round(Math.Min(999000, Since(one.Value, latest)) / 1000, 1), one.Value.Believed ? 1 : 0 };
            if (moments.Count > 0 && all.Count < Most) all[key.Key] = moments;
        }
        var usually = new Dictionary<string, object>();
        foreach (var one in usual) if (one.Value.Count > 0) usually[one.Key == Any ? Anytime : one.Key] = new[] { Math.Min(20, one.Value.Count), Math.Round(one.Value.Mean, 3), Math.Round(one.Value.Spread, 4) };
        if (usually.Count > 0) all[Usually] = usually;
        return all.Count > 0 ? all : null;
    }

    public void Recall(Dictionary<string, object> kept)
    {
        if (kept != null) foreach (var key in kept)
        {
            var moments = key.Value as Dictionary<string, object>;
            if (moments != null) foreach (var one in moments)
            {
                double[] row = Recalled.Row(one.Value);
                if (row == null || row.Length < 2 || !(row[0] > 0)) continue;
                if (key.Key == Usually)
                {
                    // Another day it can be different, so what is seen now soon counts more.
                    if (row.Length == 3) usual[one.Key == Anytime ? Any : one.Key] = new Usual { Count = (int)Math.Min(10, row[0]), Mean = Math.Max(-20, Math.Min(20, row[1])), Spread = Math.Max(0, Math.Min(100, row[2])) };
                    continue;
                }
                Cell cell = Of(key.Key, one.Key);
                cell.Tries = (int)Math.Min(999, row[0]); cell.Worth = Math.Max(-1, Math.Min(1, row[1]));
                // Older ones do not say how long ago it was. Half of the pause is over then.
                cell.Waited = row.Length > 2 ? Math.Max(0, row[2]) * 1000 : Pause(cell) / 2;
                // What is believed stays so. To ask for a little less with each start would believe anything after enough short rounds.
                cell.Believed = row.Length > 3 ? row[3] > 0 && cell.Worth >= Doubtful : Proves(cell, 0.05);
            }
        }
    }
}

// Reads what was kept from earlier plays. A file can be damaged, so what is no number counts as not known, and only a row that is wrong is left out.
internal static class Recalled
{
    private static bool Read(object value, out double number)
    {
        number = 0;
        if (value == null || value is bool || !(value is IConvertible)) return false;
        var plain = System.Globalization.CultureInfo.InvariantCulture;
        return double.TryParse(Convert.ToString(value, plain), System.Globalization.NumberStyles.Float, plain, out number) && !double.IsNaN(number) && !double.IsInfinity(number);
    }

    public static double Number(Dictionary<string, object> source, string name, double other) { double number; return source.ContainsKey(name) && Read(source[name], out number) ? number : other; }

    // wide: how many numbers belong in a row, or 0 for any
    public static List<double[]> Rows(object source, int wide)
    {
        var rows = new List<double[]>();
        var all = source is string ? null : source as System.Collections.IEnumerable;
        if (all != null) foreach (object row in all) { double[] one = Row(row); if (one != null && one.Length > 0 && (wide == 0 || one.Length == wide)) rows.Add(one); }
        return rows;
    }

    public static double[] Row(object source)
    {
        var all = source is string || source is System.Collections.IDictionary ? null : source as System.Collections.IEnumerable;
        if (all == null) return null;
        var row = new List<double>();
        foreach (object value in all) { double number; if (!Read(value, out number)) return null; row.Add(number); }
        return row.ToArray();
    }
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

    // Targets were given by the words over them, so only what such words were read over is one.
    public bool ByName { get { return byName; } set { if (value && !byName) namedFrom = readAt = -1; byName = value; } }
    private bool byName;
    // Since when such words are looked for, and when they were last read over somebody
    private double namedFrom = -1, readAt = -1;
    // Many games show names too small to read, or only now and then. Standing there without anybody to go for is worse than going for who is there.
    private const double Unread = 2500, Lost = 6000;
    // The words over the own figure while nothing is seen to move below them: where they are, how tall, and when they came
    private double tagX, tagY, tagTall, tagAt = -1e9;
    private bool named;
    private double ownWide, ownHigh;
    // The same for targets, by their name. Lasts: until the name is read again.
    private readonly Dictionary<string, double[]> tags = new Dictionary<string, double[]>();
    private const double Lasts = 1300;

    // Words were read over a figure. kind: 2 the own figure, 0 a target. x: their middle, y: their lower edge, tall: their height, in points of the picture that
    // Look gets. age: how long ago the picture was taken in which they were read. name: which of the
    // wanted words, when there are several.
    public void Named(int kind, double x, double y, double tall, double age, double now, string name = null)
    {
        if (kind != 0 && kind != 2) return;
        bool there = scene.Named(x, y, tall, now - age, now, kind == 2, name);
        if (kind != 2) readAt = now;
        if (kind != 2) { if (there) tags.Remove(name ?? ""); else tags[name ?? ""] = new[] { x, y, tall, now }; return; }
        named = true;
        tagX = x; tagY = y; tagTall = tall; tagAt = there ? -1e9 : now;
    }

    // Where the cursor is, in points of the picture that Look gets, so that a pointer that the game draws is nobody.
    public void Cursor(double x, double y, double now) { scene.Cursor(x, y, now); }

    // What the own figure looks like, for the next time
    public string Figure { get { return scene.Figure; } set { scene.Figure = value; } }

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
        Actor.Thing? figure = has == 0 && !named ? null : scene.Own;
        if (namedFrom < 0) namedFrom = now;
        bool strict = ByName && (has == 0 || (readAt < 0 ? now - namedFrom < Unread : now - readAt < Lost));
        // Without keys nothing shows how large somebody is, and with names those tell who it is.
        // Who the others are also helps to tell the own figure from them, so that is found out even when the targets were named otherwise.
        if (has != 0 && !strict) things = scene.Opponents(things);
        // The own figure as it was found by what was said about it. Where it is only a place, that counts when no keys can show which one it is.
        List<Pilot.Seen> mines = found.FindAll(delegate(Pilot.Seen one) { return one.Kind == 2 && (!one.Fixed || has == 0); });
        if (figure != null) { foundAt = now; ownWide = figure.Value.W; ownHigh = figure.Value.H; if (me) found.Add(SeenOf(figure.Value, 2, left, top)); }
        else if (me && now - tagAt < Lasts)
        {
            // Nothing moves below its name, so it stands still there.
            double tall = ownHigh > 0 ? ownHigh : tagTall * 4;
            var still = new Pilot.Seen { X = tagX + left, Y = tagY + tall / 2 + top, W = ownWide > 0 ? ownWide : tall * 0.5, H = tall, Kind = 2, Guessed = true };
            foundAt = now; found.Add(still); mines.Add(still);
        }
        if (!goals) return;
        bool any = false;
        foreach (Actor.Thing one in things)
        {
            bool marked = ByName && scene.Marked(one.Id, now);
            if (ByName && !marked && (figure == null || figure.Value.Id != one.Id)) foreach (string name in new List<string>(tags.Keys))
            {
                double[] tag = tags[name];
                double tall = ownHigh > 0 ? ownHigh : tag[2] * 4;
                if (now - tag[3] > Lasts || one.H < tall * 0.4 || Math.Abs(one.FromX - tag[0]) > tall * 0.7 || one.FromY < tag[1] - tall * 0.3 || one.FromY > tag[1] + tall * 1.3) continue;
                scene.Mark(one.Id, name, now); tags.Remove(name); marked = true;
                break;
            }
            if (strict && !marked) continue;
            any |= marked;
            // What comes out of the own figure and flies away is its own shot.
            if (!marked && !one.Known && !own.Contains(one.Id) && !others.Contains(one.Id))
            {
                bool mine = false;
                if (figure != null) { Actor.Thing it = figure.Value; mine = one.W * one.H < it.W * it.H * 0.6 && Math.Abs(one.FromX - it.X) < it.W * 1.2 + one.W && Math.Abs(one.FromY - it.Y) < it.H * 0.8 + one.H; }
                (mine ? own : others).Add(one.Id);
                if (own.Count + others.Count > 2000) { own.Clear(); others.Clear(); }
            }
            if (!marked && !one.Known && own.Contains(one.Id)) continue;
            Pilot.Seen seen = SeenOf(one, 0, left, top);
            if (!mines.Exists(delegate(Pilot.Seen mine) { return Covers(mine, seen); })) found.Add(seen);
        }
        // Somebody who stands still is not seen to move, and is below the name all the same.
        if (ByName && !any) foreach (double[] tag in tags.Values)
        {
            if (now - tag[3] > Lasts) continue;
            double tall = ownHigh > 0 ? ownHigh : tag[2] * 4;
            found.Add(new Pilot.Seen { X = tag[0] + left, Y = tag[1] + tall / 2 + top, W = ownWide > 0 ? ownWide : tall * 0.5, H = tall, Kind = 0, Guessed = true });
        }
    }

    // Whether two boxes show the same thing: one lies mostly in the other.
    private static bool Covers(Pilot.Seen one, Pilot.Seen other)
    {
        double wide = Math.Min(one.X + one.W / 2, other.X + other.W / 2) - Math.Max(one.X - one.W / 2, other.X - other.W / 2), high = Math.Min(one.Y + one.H / 2, other.Y + other.H / 2) - Math.Max(one.Y - one.H / 2, other.Y - other.H / 2);
        return wide > 0 && high > 0 && wide * high > 0.6 * Math.Min(one.W * one.H, other.W * other.H);
    }

    private static Pilot.Seen SeenOf(Actor.Thing one, int kind, double left, double top) { return new Pilot.Seen { X = one.X + left, Y = one.Y + top, W = one.W, H = one.H, Kind = kind }; }

    // Which figure follows the keys shows only when keys are down, so each way is tried for a moment until it is found. walks: there is a way to
    // go without this, which it must not hold up for long. goal: and something to go for.
    public int Try(double now, bool walks = false, bool goal = false)
    {
        double passed = triedAt < 0 ? 0 : Math.Min(60, now - triedAt);
        triedAt = now;
        if (has == 0) return 0;
        if (foundAt > 0 && now - foundAt < 500) { tryAt = -1; spent = 0; return 0; }
        if (spent > 4000)
        {
            // Nothing follows the keys now. Where nothing else can be done it is tried again later.
            if (restAt < 0) restAt = now;
            if (walks || now - restAt < 5000) return 0;
            spent = 0; restAt = -1;
        }
        if (walks && goal && held >= 2000) return 0;
        if (tryAt < 0) tryAt = now;
        spent += passed; if (walks && goal) held += passed;
        int step = (int)((now - tryAt) / 260);
        for (int i = 0, way = step; i < 4; i++) { int key = 1 << ((way + i) & 3); if ((has & key) != 0) return key; }
        return 0;
    }
    private double triedAt = -1, restAt = -1, spent, held;
}
