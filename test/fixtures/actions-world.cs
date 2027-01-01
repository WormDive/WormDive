using System;
using System.Collections.Generic;
using System.Globalization;

// Made-up games of different kinds for native/Actions.cs, all played by the same code without a setting for any of them:
//   above   seen from above: things to collect and things to stay away from, points as a number
//   timing  nothing to move: one key at the right moment, points as a number
//   saving  a strike near something is worth much more with a full gauge, which every strike empties
// The numbers of each game are drawn by chance. The player only gets the picture, two pictures late, and points up to half a second late.
// Ways to play: "chance" picks actions by chance, "before" is how it is done without native/Actions.cs, with every place told exactly,
// "now" learns and is told nothing but the keys, "again" goes on with what "now" has saved, and "told" also gets the places and may
// choose what "before" does. One line of JSON each.
internal static class World
{
    private const int Wide = 640, High = 360, J = 16;
    private const double Frame = 1000 / 60.0;

    private sealed class Sight { public Func<int, int, int> At; public Actor.Thing? Own; public List<Actor.Thing> Things = new List<Actor.Thing>(); }

    private abstract class Made
    {
        public Random Random;
        public int Grain, Back;
        public double Points, Now;
        public virtual int Has { get { return 0; } }
        public abstract string[] Actions { get; }
        public virtual List<Gauge> Gauges { get { return new List<Gauge>(); } }
        public virtual bool Number { get { return false; } }
        public abstract void Step(int keys);
        public abstract Sight Show();
        protected int Behind(double x, int y) { int column = (int)Math.Floor(x / 23), row = y / 19; return Back + ((column * 7919 ^ row * 104729 ^ Grain) & 0x1f1f1f); }
        protected double Between(double least, double most) { return least + Random.NextDouble() * (most - least); }
        protected int Any() { return Random.Next(50, 250) << 16 | Random.Next(50, 250) << 8 | Random.Next(50, 250); }
    }

    private static Actor.Thing ThingOf(double x, double y, double w, double h, int kind, double vx, double vy) { return new Actor.Thing { X = x, Y = y, W = w, H = h, Kind = kind, VX = vx, VY = vy }; }

    private sealed class Above : Made
    {
        private sealed class One { public double X, Y, VX, VY; public bool Good; }
        private readonly List<One> all = new List<One>();
        private double x = 320, y = 180, speed, vx, vy;
        private int mine, good, bad;
        public Above(int seed) { Random = new Random(seed * 71 + 3); Grain = Random.Next(); Back = Any() & 0x5f5f5f; mine = Any(); good = 0x40e060; bad = 0xe04030; speed = Between(0.16, 0.24); for (int i = 0; i < 5; i++) Add(i < 3); }
        private void Add(bool isGood)
        {
            var one = new One { Good = isGood };
            do { one.X = Random.Next(30, Wide - 30); one.Y = Random.Next(30, High - 30); } while (Math.Abs(one.X - x) + Math.Abs(one.Y - y) < 130);
            double turn = Random.NextDouble() * 6.28, pace = isGood ? 0.03 : 0.09; one.VX = Math.Cos(turn) * pace; one.VY = Math.Sin(turn) * pace;
            all.Add(one);
        }
        public override int Has { get { return 15; } }
        public override string[] Actions { get { return new string[0]; } }
        public override bool Number { get { return true; } }
        public override void Step(int keys)
        {
            vx = ((keys & 2) != 0 ? speed : 0) - ((keys & 1) != 0 ? speed : 0); vy = ((keys & 8) != 0 ? speed : 0) - ((keys & 4) != 0 ? speed : 0);
            x = Math.Max(12, Math.Min(Wide - 12, x + vx * Frame)); y = Math.Max(12, Math.Min(High - 12, y + vy * Frame));
            foreach (One one in all.ToArray())
            {
                one.X += one.VX * Frame; one.Y += one.VY * Frame;
                if (one.X < 12 || one.X > Wide - 12) one.VX = -one.VX; if (one.Y < 12 || one.Y > High - 12) one.VY = -one.VY;
                if (Math.Abs(one.X - x) < 20 && Math.Abs(one.Y - y) < 20) { Points += one.Good ? 1 : -2; all.Remove(one); Add(one.Good); }
            }
        }
        public override Sight Show()
        {
            var places = new List<double[]>(); var sight = new Sight { Own = ThingOf(x, y, 24, 24, 2, vx, vy) };
            foreach (One one in all) { places.Add(new[] { one.X, one.Y, one.Good ? good : bad, 8 }); sight.Things.Add(ThingOf(one.X, one.Y, 16, 16, one.Good ? 0 : 1, one.VX, one.VY)); }
            places.Insert(0, new[] { x, y, mine, 12 });
            sight.At = delegate(int px, int py) { foreach (double[] one in places) if (Math.Abs(px - one[0]) <= one[3] && Math.Abs(py - one[1]) <= one[3]) return (int)one[2]; return Behind(px, py); };
            return sight;
        }
    }

    private sealed class Timing : Made
    {
        private double at, pace, from, to, pause;
        private int before, way = 1, mark;
        public Timing(int seed) { Random = new Random(seed * 37 + 11); Grain = Random.Next(); Back = Any() & 0x5f5f5f; mark = Any() | 0x808000; pace = Between(0.3, 0.45); from = Between(140, 420); to = from + 90; at = 60; }
        public override string[] Actions { get { return new[] { "J" }; } }
        public override bool Number { get { return true; } }
        public override void Step(int keys)
        {
            at += way * pace * Frame;
            if (at > 600 || at < 40) way = -way;
            if ((keys & J) != 0 && (before & J) == 0 && Now > pause) { Points += at > from && at < to ? 1 : -1; pause = Now + 300; }
            before = keys;
        }
        public override Sight Show()
        {
            double place = at;
            var sight = new Sight(); sight.Things.Add(ThingOf(at, 180, 14, 50, 0, way * pace, 0));
            sight.At = delegate(int px, int py) { return Math.Abs(px - place) < 7 && Math.Abs(py - 180) < 25 ? mark : py > 205 && py < 215 && px > from && px < to ? 0xffffff : Behind(px, py); };
            return sight;
        }
    }

    private sealed class Saving : Made
    {
        private double x = 200, other = 450, vx, pace, energy = 1, turn, refill, reach, flash;
        private int before, mine, theirs;
        public Saving(int seed) { Random = new Random(seed * 53 + 1); Grain = Random.Next(); Back = Any() & 0x5f5f5f; mine = Any(); theirs = Any(); refill = Between(2400, 3600); reach = Between(45, 70); }
        public override int Has { get { return 3; } }
        public override string[] Actions { get { return new[] { "J" }; } }
        public override bool Number { get { return true; } }
        public override List<Gauge> Gauges { get { return new List<Gauge> { new Gauge(30 / 640.0, 12 / 360.0, 230 / 640.0, 24 / 360.0, 0) }; } }
        public override void Step(int keys)
        {
            vx = ((keys & 2) != 0 ? 0.18 : 0) - ((keys & 1) != 0 ? 0.18 : 0);
            x = Math.Max(20, Math.Min(620, x + vx * Frame));
            if (Now > turn) { turn = Now + Between(500, 1500); pace = Between(-0.1, 0.1); }
            other += pace * Frame; if (other < 30 || other > 610) { pace = -pace; other = Math.Max(30, Math.Min(610, other)); }
            energy = Math.Min(1, energy + Frame / refill);
            if ((keys & J) != 0 && (before & J) == 0) { if (Math.Abs(x - other) < reach + 30) Points += 5 * energy * energy; energy = 0; flash = Now + 120; }
            before = keys;
        }
        public override Sight Show()
        {
            double a = x, b = other, full = energy; bool lit = Now < flash;
            var sight = new Sight { Own = ThingOf(x, 280, 30, 80, 2, vx, 0) }; sight.Things.Add(ThingOf(other, 280, 30, 80, 0, pace, 0));
            sight.At = delegate(int px, int py)
            {
                if (py >= 10 && py < 26 && px >= 28 && px < 232) return px < 30 || px >= 230 || py < 12 || py >= 24 ? 0xf0f0f0 : px < 30 + 200 * full ? 0x30a0f0 : 0x181828;
                if (Math.Abs(py - 280) <= 40) { if (Math.Abs(px - a) < 15) return lit ? mine ^ 0x404040 : mine; if (Math.Abs(px - b) < 15) return theirs; }
                return py > 320 ? 0x3a3a34 : Behind(px, py);
            };
            return sight;
        }
    }

    private static Made Of(string kind, int seed) { return kind == "above" ? new Above(seed) : kind == "timing" ? new Timing(seed) : (Made)new Saving(seed); }

    private static int Main(string[] args)
    {
        if (args.Length > 0 && args[0] == "hands") { Keys(); return 0; }
        int games = args.Length > 0 ? int.Parse(args[0]) : 4, first = args.Length > 1 ? int.Parse(args[1]) : 0;
        string only = args.Length > 2 && args[2] != "all" ? args[2] : null, ways = args.Length > 3 ? args[3] : "chance,before,now,again,told";
        double minutes = args.Length > 4 ? double.Parse(args[4], CultureInfo.InvariantCulture) : 4;
        foreach (string kind in new[] { "above", "timing", "saving" })
            if (only == null || only == kind) for (int seed = first; seed < first + games; seed++) foreach (string way in ways.Split(',')) Run(kind, seed, way, minutes);
        return 0;
    }

    private static string saved;

    private static void Run(string kind, int seed, string way, double minutes)
    {
        Made world = Of(kind, seed);
        world.Now = 1000;
        bool learns = way != "before", told = way == "told";
        var list = new List<Hands.Named>();
        int flag = Actor.Button;
        foreach (string name in world.Actions) { list.Add(new Hands.Named { Name = name, Steps = new List<Hands.Step> { new Hands.Step(flag, 50) } }); flag *= 2; }
        var actor = learns ? new Actor(world.Has, list, told && world.Has != 0, way == "again" ? saved : null, world.Gauges, seed) { Chance = way == "chance" } : null;
        var walker = new Walker((world.Has & 3) != 0, (world.Has & 12) != 0, false, Wide);
        var late = new Queue<Sight>();
        double points = 0, half = 0, read = 0, readAt = 0, strokeAt = -1e9, end = 1000 + minutes * 60000, cost = 0;
        int looks = 0, rightOwn = 0;
        for (; world.Now < end; world.Now += Frame)
        {
            if (half == 0 && world.Now > 1000 + minutes * 30000) { half = world.Points == 0 ? 1e-9 : world.Points; }
            late.Enqueue(world.Show());
            int keys = 0;
            if (late.Count > 2)
            {
                Sight sight = late.Dequeue();
                int goal = 0;
                if (!learns || told) goal = Before(walker, sight, world, learns, ref strokeAt);
                if (actor == null) keys = goal;
                else
                {
                    if (world.Number && world.Now > readAt) { readAt = world.Now + 500; actor.Gain(world.Points - read, 500, world.Now); read = world.Points; }
                    var watch = System.Diagnostics.Stopwatch.StartNew();
                    actor.Look(sight.At, Wide, High, world.Now, told ? sight.Things : null, told ? sight.Own : null);
                    cost += watch.Elapsed.TotalMilliseconds; looks++;
                    if (sight.Own != null && actor.Me != null && Math.Abs(actor.Me.Value.X - sight.Own.Value.X) + Math.Abs(actor.Me.Value.Y - sight.Own.Value.Y) < 30) rightOwn++;
                    keys = actor.Decide(world.Now, goal);
                }
            }
            world.Step(keys);
        }
        points = world.Points;
        if (way == "now") saved = actor.Known;
        Console.WriteLine(string.Format(CultureInfo.InvariantCulture, "{{\"kind\":\"{0}\",\"seed\":{1},\"way\":\"{2}\",\"early\":{3:0.00},\"late\":{4:0.00},\"own\":{5:0.00},\"ms\":{6:0.00},\"best\":\"{7}\",\"kept\":{8}}}",
            kind, seed, way, half / minutes * 2, (points - half) / minutes * 2, looks > 0 ? rightOwn / (double)looks : 0, looks > 0 ? cost / looks : 0, actor == null ? "" : actor.Best(), actor == null || actor.Known == null ? 0 : actor.Known.Length + actor.Known.Split((char)10).Length));
    }

    // What native/Skills.cs does with a target, what to avoid, and keys: it walks there, and strikes with the first key within reach.
    private static int Before(Walker walker, Sight sight, Made world, bool walksOnly, ref double strokeAt)
    {
        if (sight.Own == null) return 0;
        Func<Actor.Thing, Pilot.Course> course = delegate(Actor.Thing one) { return new Pilot.Course { X = one.X, Y = one.Y, VX = one.VX, VY = one.VY, W = one.W, H = one.H, Known = true }; };
        Pilot.Course own = course(sight.Own.Value);
        var goals = new List<Pilot.Course>(); var threats = new List<Pilot.Course>();
        foreach (Actor.Thing one in sight.Things) (one.Kind == 0 ? goals : threats).Add(course(one));
        Walker.Keys walk = walker.Decide(own, goals, threats, 0, 0, Wide, High, world.Now);
        int keys = (walk.Left ? 1 : 0) | (walk.Right ? 2 : 0) | (walk.Up ? 4 : 0) | (walk.Down ? 8 : 0);
        if (walksOnly || world.Actions.Length == 0) return keys;
        foreach (Pilot.Course one in goals) if (Math.Abs(one.X - own.X) < (one.W + own.W) / 2 + own.W * 0.8 && Math.Abs(one.Y - own.Y) < (one.H + own.H) / 2 + own.H * 0.3 && world.Now - strokeAt > 220) strokeAt = world.Now;
        return keys | (world.Now < strokeAt + 60 ? J : 0);
    }

    // Sequences, with a hand that is sometimes late, and a game that looks at the keys once in each of its pictures. How many arrive whole?
    private static void Keys()
    {
        var random = new Random(3);
        int whole = 0, all = 400;
        for (int i = 0; i < all; i++)
        {
            var steps = new List<Hands.Step>();
            string wanted = "", read = "";
            int last = 0;
            for (int n = 2 + random.Next(4); n > 0; n--)
            {
                int keys = random.Next(3) == 0 ? J : random.Next(2) == 0 ? 8 : 8 | J;
                if ((last & keys & J) != 0 || last == keys) wanted += (keys & ~(last & keys)) + ",";
                wanted += keys + ",";
                steps.Add(new Hands.Step(keys, 10 + random.Next(50))); last = keys;
            }
            var hands = new Hands();
            double began = 1000 + random.NextDouble() * 16, poll = 1000;
            int down = 0;
            hands.Play(steps, began);
            for (double time = began; hands.Busy; time += 2 + (random.Next(6) == 0 ? random.NextDouble() * 25 : 0))
            {
                // The game looks before the hand moves again.
                while (poll < time) { if (poll > began) read += down + ","; poll += Frame; }
                down = hands.At(time);
            }
            if (Plain(read) == Plain(wanted)) whole++;
        }
        Console.WriteLine("{\"kind\":\"hands\",\"all\":" + all + ",\"whole\":" + whole + "}");
    }
    // Two parts that are the same are one for the game, and letting go of everything at the end does not count.
    private static string Plain(string keys)
    {
        string plain = "", last = "";
        foreach (string one in keys.Split(',')) if (one != last && one != "") { plain += one + ","; last = one; }
        while (plain.EndsWith(",0,")) plain = plain.Substring(0, plain.Length - 2);
        return plain;
    }
}
