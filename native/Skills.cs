using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Threading;

// Plays by a goal instead of single rules: the AI says once what to go for, what to stay away from, and which keys there are. From then
// on this sees every new picture, native/Pilot.cs decides, and the inputs are made here, without the AI.
internal static partial class Desktop
{
    // Something to look for. Kind 0 is wanted, 1 is to be avoided, and 2 is the figure of the player.
    private sealed class Target
    {
        public int Kind;
        public string Object;
        public Color Wanted;
        public int Tolerance, Hue, Strength;
        public bool Colorful;
        public Rule Picture;
        public Pilot.Seen Still;
        public bool IsStill;
    }

    private static List<Target> TargetsOf(Dictionary<string, object> request, Rectangle bounds, Rectangle area, Bitmap image)
    {
        var targets = new List<Target>();
        if (!request.ContainsKey("targets") || request["targets"] == null) return targets;
        foreach (object item in (System.Collections.IEnumerable)request["targets"])
        {
            var source = (Dictionary<string, object>)item;
            var target = new Target { Kind = Int(source, "kind"), Tolerance = source.ContainsKey("tolerance") ? Int(source, "tolerance") : 40 };
            targets.Add(target);
            if (source.ContainsKey("object")) target.Object = (string)source["object"];
            else if (source.ContainsKey("imageX"))
            {
                Point from = PointAt(bounds, source, "imageX", "imageY"), to = PointAt(bounds, source, "imageToX", "imageToY");
                target.Picture = new Rule { When = "image_appears", Area = area, Tolerance = target.Tolerance, Image = image };
                LearnLook(target.Picture, Rectangle.FromLTRB(Math.Min(from.X, to.X), Math.Min(from.Y, to.Y), Math.Max(from.X, to.X), Math.Max(from.Y, to.Y)), request, bounds);
            }
            else if (source.ContainsKey("atX"))
            {
                Point at = PointAt(bounds, source, "atX", "atY");
                target.IsStill = true;
                target.Still = new Pilot.Seen { X = at.X, Y = at.Y, W = bounds.Width / 40.0, H = bounds.Width / 40.0, Kind = target.Kind, Fixed = true };
            }
            else
            {
                target.Wanted = source.ContainsKey("color") ? ColorTranslator.FromHtml((string)source["color"]) : SeenColor(request, bounds, PointAt(bounds, source, "colorX", "colorY"));
                int high = Math.Max(target.Wanted.R, Math.Max(target.Wanted.G, target.Wanted.B)), low = Math.Min(target.Wanted.R, Math.Min(target.Wanted.G, target.Wanted.B));
                // A strong color is known by its shade, so light and shadow on it do not matter.
                target.Strength = high == 0 ? 0 : Math.Max(34, (high - low) * 60 / high);
                target.Colorful = high > 70 && high - low > high * 0.4;
                target.Hue = HueOf(target.Wanted.R, target.Wanted.G, target.Wanted.B, high, high - low);
            }
        }
        return targets;
    }

    // 0 to 1535, once around the circle of colors
    private static int HueOf(int r, int g, int b, int high, int range)
    {
        if (range == 0) return 0;
        int hue = high == r ? (g - b) * 256 / range : high == g ? 512 + (b - r) * 256 / range : 1024 + (r - g) * 256 / range;
        return hue < 0 ? hue + 1536 : hue;
    }

    private static bool Fits(Target target, int value)
    {
        int r = value >> 16 & 255, g = value >> 8 & 255, b = value & 255;
        if (!target.Colorful) return Math.Abs(r - target.Wanted.R) <= target.Tolerance && Math.Abs(g - target.Wanted.G) <= target.Tolerance && Math.Abs(b - target.Wanted.B) <= target.Tolerance;
        int high = Math.Max(r, Math.Max(g, b)), low = Math.Min(r, Math.Min(g, b)), range = high - low;
        if (high < 50 || range * 100 < high * target.Strength) return false;
        int off = Math.Abs(HueOf(r, g, b, high, range) - target.Hue);
        return Math.Min(off, 1536 - off) <= 26 + target.Tolerance;
    }

    private sealed class Stretch { public int Left, Right, Row, Root; }

    // Every separate patch of a color, not their middle: between two targets there is nothing to aim at.
    private static void Patches(Target target, BitmapData data, Size size, Rectangle area, List<Pilot.Seen> found)
    {
        int step = Math.Max(1, (int)Math.Sqrt(area.Width * (double)area.Height / 330000)), rows = size.Height / step, columns = size.Width / step;
        var lines = new List<Stretch>[rows];
        System.Threading.Tasks.Parallel.For(0, rows, delegate(int y)
        {
            var row = new int[size.Width];
            Marshal.Copy(new IntPtr(data.Scan0.ToInt64() + (long)y * step * data.Stride), row, 0, row.Length);
            List<Stretch> runs = null;
            Stretch open = null;
            int last = -1;
            bool fits = false;
            for (int x = 0, at = 0; x < columns; x++, at += step)
            {
                // Neighbors are often the same.
                if (at == 0 || row[at] != last) { last = row[at]; fits = Fits(target, last); }
                if (!fits) continue;
                if (open != null && x - open.Right <= 2) open.Right = x;
                else { open = new Stretch { Left = x, Right = x, Row = y }; if (runs == null) runs = new List<Stretch>(); runs.Add(open); }
            }
            lines[y] = runs;
        });
        var all = new List<Stretch>();
        for (int y = 0; y < rows; y++)
        {
            if (lines[y] == null) continue;
            foreach (Stretch run in lines[y])
            {
                run.Root = all.Count;
                all.Add(run);
                for (int above = 1; above <= 2 && y - above >= 0; above++)
                    if (lines[y - above] != null) foreach (Stretch other in lines[y - above])
                        if (other.Left <= run.Right + 1 && other.Right >= run.Left - 1) { int a = RootOf(all, all.Count - 1), b = RootOf(all, other.Root); if (a != b) all[a].Root = b; }
            }
            if (all.Count > 20000) break;
        }
        var boxes = new Dictionary<int, int[]>();
        for (int i = 0; i < all.Count; i++)
        {
            int root = RootOf(all, i);
            int[] box;
            if (!boxes.TryGetValue(root, out box)) boxes[root] = box = new[] { int.MaxValue, int.MaxValue, 0, 0, 0 };
            box[0] = Math.Min(box[0], all[i].Left); box[1] = Math.Min(box[1], all[i].Row); box[2] = Math.Max(box[2], all[i].Right); box[3] = Math.Max(box[3], all[i].Row); box[4] += all[i].Right - all[i].Left + 1;
        }
        var kept = new List<int[]>(boxes.Values);
        kept.Sort(delegate(int[] a, int[] b) { return b[4].CompareTo(a[4]); });
        // Something huge, such as the sky, must not hide everything else.
        int most = 0;
        while (most < kept.Count - 1 && kept[most][4] > rows * columns / 40) most++;
        double least = Math.Max(4, Math.Max(kept.Count == 0 ? 0 : kept[most][4] * 0.06, most == 0 ? 0 : rows * columns / 10000.0));
        for (int i = 0, count = 0; i < kept.Count && count < 16; i++)
        {
            int[] box = kept[i];
            // Specks beside a large patch belong to an edge or an effect.
            if (box[4] < 4 || i > most && box[4] < least) break;
            if (i > 0 && Beside(box, kept, i)) continue;
            count++;
            double w = (box[2] - box[0] + 1) * step, h = (box[3] - box[1] + 1) * step;
            found.Add(new Pilot.Seen { X = area.X + box[0] * step + w / 2, Y = area.Y + box[1] * step + h / 2, W = w, H = h, Kind = target.Kind, Look = target.Kind == 0 ? LookOf(target, data, size, box, step) : null });
        }
    }

    private static bool Beside(int[] box, List<int[]> larger, int count)
    {
        for (int i = 0; i < count; i++)
        {
            int[] one = larger[i];
            int near = 2 + (one[3] - one[1]) / 8;
            if (box[4] < one[4] * 0.06 && box[2] >= one[0] - near && box[0] <= one[2] + near && box[3] >= one[1] - near && box[1] <= one[3] + near) return true;
        }
        return false;
    }

    // What is in the box and around it, from the same number of points for near and far things
    private static Look LookOf(Target target, BitmapData data, Size size, int[] box, int step)
    {
        const int Points = 12, Edge = 3;
        int wide = box[2] - box[0] + 1, high = box[3] - box[1] + 1;
        var look = new Look { Across = Math.Log((double)wide / high), Size = Math.Log(Math.Sqrt((double)wide * high) * step / size.Height), Full = (double)box[4] / (wide * high) };
        int around = 0;
        for (int row = -Edge; row < Points + Edge; row++)
        {
            int y = (int)((box[1] + (row + 0.5) * high / Points) * step);
            if (y < 0 || y >= size.Height) continue;
            for (int column = -Edge; column < Points + Edge; column++)
            {
                int x = (int)((box[0] + (column + 0.5) * wide / Points) * step);
                if (x < 0 || x >= size.Width) continue;
                int value = Marshal.ReadInt32(data.Scan0, y * data.Stride + x * 4);
                if (row < 0 || column < 0 || row >= Points || column >= Points) { look.Around[Look.ShadeOf(value)]++; around++; continue; }
                look.Colors[Look.ShadeOf(value)] += 1f / (Points * Points);
                if (Fits(target, value)) look.Parts[row * 3 / Points * 3 + column * 3 / Points] += 9f / (Points * Points);
            }
        }
        for (int i = 0; i < Look.Shades && around > 0; i++) look.Around[i] /= around;
        return look;
    }

    private static int RootOf(List<Stretch> all, int at)
    {
        while (all[at].Root != at) { all[at].Root = all[all[at].Root].Root; at = all[at].Root; }
        return at;
    }

    private static List<Pilot.Seen> LookFor(List<Target> targets, Bitmap image, Rectangle area, double high)
    {
        var found = new List<Pilot.Seen>();
        BitmapData data = null;
        try
        {
            foreach (Target target in targets)
            {
                if (target.Object != null || target.Picture != null) continue;
                if (target.IsStill) { found.Add(target.Still); continue; }
                if (data == null) data = image.LockBits(new Rectangle(Point.Empty, area.Size), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
                Patches(target, data, area.Size, area, found);
            }
        }
        finally { if (data != null) image.UnlockBits(data); }
        foreach (Target target in targets)
        {
            Point match;
            if (target.Picture != null && FindLook(target.Picture, out match))
                found.Add(new Pilot.Seen { X = match.X, Y = match.Y, W = target.Picture.Look.Width * target.Picture.Step, H = target.Picture.Look.Height * target.Picture.Step, Kind = target.Kind });
        }
        // Bars stay in the list. Which of them belong to a figure, and what they say about it, the pilot finds out over several pictures.
        return found;
    }

    private static double Instant { get { return Clock.Elapsed.TotalMilliseconds; } }

    // Which button a name stands for, as the flag for pressing it. The next flag lets go of it.
    private static uint ButtonOf(string name) { return name == "right" ? 8u : name == "middle" ? 32u : 2u; }

    private static Runner lastRunner;
    private static IntPtr lastRun;
    private static double lastRunAt = -1e9;

    private static object PlayFor(Dictionary<string, object> request)
    {
        int version = Int(request, "generation");
        CheckControl(version);
        IntPtr window = GetForegroundWindow();
        if ((string)request["foreground"] != window.ToInt64().ToString()) throw new InvalidOperationException("The focused window changed. Observe again.");
        if (Protected(request, window)) throw new InvalidOperationException("Focus the app you want to control, then observe again.");
        if (game != null) throw new InvalidOperationException("A game is already being played.");
        Rectangle bounds = Display((string)request["display"]).Bounds;
        CheckLayout(request, bounds);
        Rect inner;
        var corner = new Point();
        if (!GetClientRect(window, out inner) || !ClientToScreen(window, ref corner)) throw new InvalidOperationException("The window closed.");
        Rectangle whole = Rectangle.Intersect(bounds, new Rectangle(corner.X, corner.Y, inner.right, inner.bottom)), area = whole;
        if (request.ContainsKey("area"))
        {
            var place = (Dictionary<string, object>)request["area"];
            Point first = PointAt(bounds, place, "x", "y"), last = PointAt(bounds, place, "toX", "toY");
            area = Rectangle.Intersect(whole, Rectangle.FromLTRB(Math.Min(first.X, last.X), Math.Min(first.Y, last.Y), Math.Max(first.X, last.X) + 1, Math.Max(first.Y, last.Y) + 1));
        }
        if (area.Width < 24 || area.Height < 24) throw new InvalidOperationException("The game is not on this display.");
        var middle = new Point(corner.X + inner.right / 2, corner.Y + inner.bottom / 2);
        string how = (string)request["how"], fire = (string)request["fire"];
        bool camera = how == "camera", cursor = how == "cursor", keys = how == "keys";
        uint button = ButtonOf(request.ContainsKey("button") ? (string)request["button"] : "left");
        var fireKeys = new Rule { Keys = KeysOf(request, "fireKeys") };
        bool byKey = fireKeys.Keys.Count > 0;
        var moves = new Dictionary<string, Rule>();
        foreach (string name in new[] { "left", "right", "up", "down", "act", "reload" }) moves[name] = new Rule { Keys = KeysOf(request, name) };
        int cooldown = Int(request, "cooldownMs"), duration = Int(request, "duration"), idle = Int(request, "idle");
        Pilot.Fire kind = fire == "tap" ? Pilot.Fire.Tap : fire == "hold" ? Pilot.Fire.Hold : Pilot.Fire.None;
        Pilot.Way way = camera ? Pilot.Way.Camera : cursor ? Pilot.Way.Cursor : Pilot.Way.Keys;
        // Learned objects are seen less often than colors and pictures, so each has a clock of its own.
        Pilot quick = PilotOf(request, way, kind, inner, cooldown), slow = PilotOf(request, way, kind, inner, cooldown);
        Walker walker = keys ? new Walker(moves["left"].Keys.Count + moves["right"].Keys.Count > 0, moves["up"].Keys.Count + moves["down"].Keys.Count > 0, moves["act"].Keys.Count > 0, area.Width) : null;
        if (keys && request.ContainsKey("jump"))
        {
            var known = (Dictionary<string, object>)request["jump"];
            walker.Jump = new Jumper(Number(known, "air"), Number(known, "delay"), Number(known, "shift"));
        }
        // A figure that runs forward by itself. What it learned about the way and the obstacles stays for the next round.
        Runner runner = null;
        if (keys && request.ContainsKey("runs"))
        {
            runner = new Runner(moves["left"].Keys.Count + moves["right"].Keys.Count > 0, moves["act"].Keys.Count + moves["up"].Keys.Count > 0, moves["down"].Keys.Count > 0);
            if (lastRunner != null && lastRun == window && Instant - lastRunAt < 120000 && runner.Like(lastRunner)) { runner = lastRunner; runner.Lost(lastRunAt); }
            lastRunner = runner; lastRun = window;
        }
        // Learns when which action helps. What it knows comes back with the next round.
        Actor actor = null;
        var actionKeys = new List<KeyValuePair<int, Rule>>();
        if (keys && request.ContainsKey("actions")) actor = ActorOf(request, moves, actionKeys, bounds, area);
        // Uses the abilities whose meaning is known. It does not have to learn first when each of them helps.
        Kit kit = null;
        var kitKeys = new List<KeyValuePair<int, Rule>>();
        var gauges = GaugesOf(request, bounds, area);
        int has = HasOf(moves);
        if (request.ContainsKey("abilities") && request["abilities"] != null)
        {
            List<Kit.Ability> list = AbilitiesOf(request, kitKeys, actionKeys);
            if (list.Count > 0) { kit = new Kit(camera, !keys, has, kind != Pilot.Fire.None, inner.bottom); kit.Take(list, gauges); Recall(kit, request); }
        }
        // What moves is the target, and what goes where the keys say is the own figure, when nobody said what they look like. With a camera
        // everything moves. Where the actions are learned, that is found there.
        bool moving = Moving(request) && !camera && (actor == null || kit != null);
        Movers movers = moving ? new Movers(has) : null;
        double struckAt = -1e9, blockedAt = -1e9;
        bool blocked = false;
        var lastRunKeys = new Walker.Keys();
        int attacks = 0;
        slow.Style = quick.Style;
        if (walker != null) walker.Style = quick.Style;
        if (request.ContainsKey("style")) SetStyle(quick.Style, (Dictionary<string, object>)request["style"]);
        var referee = new Referee();
        // The mouse aims and the keys walk.
        bool walks = !keys && moves["left"].Keys.Count + moves["right"].Keys.Count + moves["up"].Keys.Count + moves["down"].Keys.Count > 0, reloads = !keys && moves["reload"].Keys.Count > 0;
        var feet = new Feet(quick.Style, Environment.TickCount);
        var health = new Bar();
        Rectangle bar = Rectangle.Empty;
        if (request.ContainsKey("health"))
        {
            var place = (Dictionary<string, object>)request["health"];
            Point first = PointAt(bounds, place, "x", "y"), last = PointAt(bounds, place, "toX", "toY");
            bar = Rectangle.Intersect(whole, Rectangle.FromLTRB(Math.Min(first.X, last.X), (first.Y + last.Y) / 2, Math.Max(first.X, last.X) + 1, (first.Y + last.Y) / 2 + 1));
            if (bar.Width < 8 || bar.Height < 1) throw new InvalidOperationException("The health bar is too small or not in the window of the game.");
        }
        double barAt = -1e9;
        // Counts from before the targets changed say nothing about the new ones.
        long framesBefore = 0, targetBefore = 0;
        List<Pilot.Seen> shunned = null;
        double shunnedAt = -1e9;
        double judgedAt = 0;
        int cutsSeen = 0;
        bool standing = false, weaponDown = false, seenNow = false;
        int inputs = 0, acts = 0;
        string ended = "time";
        bool done = false;
        var cleared = new HashSet<long>();
        Game now = null;
        List<Target> targets;
        long lookedAt = 0, frames = 0, withTarget = 0, withMe = 0, away = 0, objectAt = 0, filmed = 0, theirs = 0;
        double shownLast = -1, wantedLast = Instant;
        var held = new List<Rule>(moves.Values);
        held.Add(fireKeys);
        foreach (var one in actionKeys) if (!held.Contains(one.Value)) held.Add(one.Value);
        foreach (var one in kitKeys) if (!held.Contains(one.Value)) held.Add(one.Value);
        timeBeginPeriod(1);
        var image = new Bitmap(area.Width, area.Height, PixelFormat.Format32bppRgb);
        Graphics reader = Graphics.FromImage(image);
        try
        {
            targets = TargetsOf(request, bounds, area, image);
            bool objects = false, others = false, wantsObject = false;
            foreach (Target target in targets) { if (target.Object != null) { objects = true; if (target.Kind == 0) wantsObject = true; } else others = true; }
            Pilot pilot = wantsObject ? slow : quick;
            bool goalless = !targets.Exists(delegate(Target one) { return one.Kind == 0; }), meless = !targets.Exists(delegate(Target one) { return one.Kind == 2; }), onlyFixed = OnlyFixed(targets);
            var taken = new List<string>();
            foreach (Target target in targets) { taken.Add(target.Object == null && target.Picture == null && !target.IsStill ? ColorTranslator.ToHtml(target.Wanted) : null); if (target.Kind == 2 && target.IsStill) standing = true; }
            now = game = new Game { Rules = new List<Rule>(), Bounds = bounds, Window = window, Began = Clock.ElapsedMilliseconds };
            now.Tell = referee.Tell;
            now.Style = quick.Style;
            now.Gain = delegate(double gain, double late) { if (actor != null) actor.Gain(gain, late, Instant); if (kit != null) kit.Gain(gain, late, Instant); };
            if (!keys) { now.Aims = pilot; now.Whole = new Rectangle(0, 0, inner.right, inner.bottom); now.Way = way; now.Fire = kind; }
            now.Say = delegate
            {
                double seconds = Math.Max(1, Clock.ElapsedMilliseconds - now.Began) / 1000.0;
                return new {
                    seconds = Math.Round(seconds, 1), looksPerSecond = (int)Math.Round(frames / seconds), targetSeenPercent = onlyFixed ? null : frames == framesBefore ? 0 : (int?)((withTarget - targetBefore) * 100 / (frames - framesBefore)),
                    ownFigureSeenPercent = keys && frames > 0 ? (int?)(withMe * 100 / frames) : null,
                    sinceTargetSeconds = Math.Round((Instant - wantedLast) / 1000, 1),
                    actions = actor != null ? (int?)actor.Done : null, rewards = actor != null ? (int?)actor.Gains : null, bestAction = actor != null ? actor.Best() : null,
                    shots = kind == Pilot.Fire.Tap ? (int?)pilot.Shots : null, hits = kind == Pilot.Fire.Tap ? (int?)pilot.Hits : null, misses = kind == Pilot.Fire.Tap ? (int?)pilot.Misses : null,
                    onTargetPercent = keys || onlyFixed || pilot.Aiming < 300 ? null : (int?)Math.Min(100, Math.Round(pilot.OnTarget * 100 / pilot.Aiming)),
                    viewMeasured = camera ? (bool?)(pilot.GainX != 0) : null, viewStuck = camera && pilot.Stuck ? (bool?)true : null,
                    keyChanges = keys ? (int?)inputs : null, attacks = keys && kind != Pilot.Fire.None ? (int?)attacks : null, dodged = runner != null ? (int?)(runner.Turns + runner.Jumps + runner.Ducks) : null, quickKey = keys && moves["act"].Keys.Count > 0 ? (int?)acts : null,
                    health = health.Share >= 0 ? (int?)Math.Round(health.Share * 100) : null, backedOff = feet.Backed > 0 ? (int?)feet.Backed : null, reloaded = feet.Reloads > 0 ? (int?)feet.Reloads : null,
                    // A place that was only named says nothing about whether there is anything to hit.
                    fixedTarget = onlyFixed ? (bool?)true : null, abilities = kit != null ? kit.Abilities.ConvertAll(delegate(Kit.Ability one) { return (object)new { name = one.Name, used = one.Used, gained = one.Gained }; }) : null,
                    ownHurtPercent = kit != null && kit.Hurt(Instant) >= 0 ? (int?)Math.Round(kit.Hurt(Instant) * 100) : null, closeTargets = kit != null ? kit.Close : null, struck = kit != null ? (int?)kit.Struck : null,
                    resting = referee.Hold, scenes = referee.Cuts, lookingAround = camera && pilot.Searching ? (bool?)true : null, foundAgain = camera && pilot.Refound > 0 ? (int?)pilot.Refound : null,
                    onlyBars = pilot.BarsOnly ? (bool?)true : null, targetBar = !keys && pilot.BarShare >= 0 ? (int?)Math.Round(pilot.BarShare * 100) : null, lostRounds = keys && walker.Jump.Losses > 0 ? (int?)walker.Jump.Losses : null,
                    // For the next time in this game. The AI does not get it.
                    learned = new { counts = new { onTarget = Math.Round(pilot.OnTarget), aiming = Math.Round(pilot.Aiming), theirs = theirs, rested = Math.Round(referee.Rested(Instant)), hurt = Math.Round(health.Lost, 3) }, colors = taken, values = done && actor != null ? actor.Known : null, kit = kit != null ? kit.Learned() : null, view = camera && pilot.Known && !pilot.Unsure && !pilot.Unchecked ? new { x = pilot.GainX, y = pilot.GainY, lag = pilot.Lag, wide = pilot.Wide, width = inner.right, height = inner.bottom } : null,
                        // Whatever is here is kept for the game under its name and comes back in the request of the next round, also after a restart.
                        // What is null stays as it was. wrong: the names of what did not fit. What is large comes only once, at the end.
                        wrong = camera && pilot.Misled ? new[] { "view" } : null, looks = done && !keys ? pilot.KeepLooks() : null,
                        still = done && camera ? new { width = inner.right, height = inner.bottom, places = pilot.KeepStill() } : null,
                        jump = keys && walker.Jump.Air > 0 || keys && walker.Jump.Shift != 0 ? new { air = walker.Jump.Air, delay = walker.Jump.Delay, shift = walker.Jump.Shift } : null },
                };
            };
            long until = duration > 0 ? Clock.ElapsedMilliseconds + duration : long.MaxValue;
            sight = null;
            now.Change = delegate(Dictionary<string, object> asked)
            {
                // Everything is read before anything changes, so that a mistake leaves the play as it was.
                List<Target> next = null;
                bool nextObjects = false, nextOthers = false, nextWants = false, nextStanding = false;
                Rectangle nextBar = bar;
                List<Gauge> nextGauges = asked.ContainsKey("gauges") ? GaugesOf(asked, bounds, area) : null;
                var nextKeys = new List<KeyValuePair<int, Rule>>();
                List<Kit.Ability> nextList = asked.ContainsKey("abilities") ? AbilitiesOf(asked, nextKeys, actionKeys) : null;
                if (asked.ContainsKey("targets"))
                {
                    next = TargetsOf(asked, bounds, area, image);
                    foreach (Target target in next)
                    {
                        if (target.Object != null) { nextObjects = true; if (target.Kind == 0) nextWants = true; } else nextOthers = true;
                        if (target.Kind == 2 && target.IsStill) nextStanding = true;
                    }
                    // Learned objects have another clock, and with it another pilot.
                    if (nextWants != wantsObject) throw new InvalidOperationException("This needs a new play.");
                }
                if (asked.ContainsKey("health"))
                {
                    var place = (Dictionary<string, object>)asked["health"];
                    Point first = PointAt(bounds, place, "x", "y"), last = PointAt(bounds, place, "toX", "toY");
                    nextBar = Rectangle.Intersect(whole, Rectangle.FromLTRB(Math.Min(first.X, last.X), (first.Y + last.Y) / 2, Math.Max(first.X, last.X) + 1, (first.Y + last.Y) / 2 + 1));
                    if (nextBar.Width < 8 || nextBar.Height < 1) throw new InvalidOperationException("The health bar is too small or not in the window of the game.");
                }
                if (next != null)
                {
                    onlyFixed = OnlyFixed(next); goalless = !next.Exists(delegate(Target one) { return one.Kind == 0; }); meless = !next.Exists(delegate(Target one) { return one.Kind == 2; });
                    targets = next; objects = nextObjects; others = nextOthers; standing = nextStanding;
                    taken.Clear();
                    foreach (Target target in next) taken.Add(target.Object == null && target.Picture == null && !target.IsStill ? ColorTranslator.ToHtml(target.Wanted) : null);
                    framesBefore = frames; targetBefore = withTarget;
                    wantedLast = Instant; shunned = null; shownLast = -1;
                }
                if (nextGauges != null) { gauges = nextGauges; if (kit != null) kit.Take(null, gauges); }
                if (nextList != null)
                {
                    // Only the keys of the old abilities are let go. Everything else goes on.
                    foreach (var one in kitKeys) { if (one.Value.Down) Press(one.Value, false); if (!actionKeys.Exists(delegate(KeyValuePair<int, Rule> other) { return other.Value == one.Value; })) held.Remove(one.Value); }
                    kitKeys = nextKeys;
                    foreach (var one in kitKeys) if (!held.Contains(one.Value)) held.Add(one.Value);
                    if (nextList.Count == 0) kit = null;
                    else
                    {
                        bool fresh = kit == null;
                        if (fresh) kit = new Kit(camera, !keys, has, kind != Pilot.Fire.None, inner.bottom);
                        kit.Take(nextList, gauges);
                        if (fresh) Recall(kit, asked.ContainsKey("kit") ? asked : request);
                    }
                }
                if (asked.ContainsKey("moving"))
                {
                    bool wants = Moving(asked) && !camera && (actor == null || kit != null);
                    if (!wants) movers = null; else if (movers == null) movers = new Movers(has);
                }
                if (nextBar != bar) { bar = nextBar; health = new Bar(); }
                if (asked.ContainsKey("idle")) idle = Int(asked, "idle");
                if (asked.ContainsKey("duration")) { int time = Int(asked, "duration"); until = time > 0 ? Clock.ElapsedMilliseconds + time : long.MaxValue; }
            };
            while (Clock.ElapsedMilliseconds < until)
            {
                if (now.Quit != null) { ended = now.Quit; break; }
                if (Rests(now, ref version, ref away))
                {
                    foreach (Rule rule in held) if (rule.Down) Press(rule, false);
                    if (weaponDown) { Send(Mouse(0, 0, 0, button << 1)); weaponDown = false; }
                    if (kit != null) kit.Rest();
                    wantedLast = Instant;
                    theirs++;
                    referee.Skip(Instant);
                    Monitor.Wait(Queue, 40);
                    continue;
                }
                try
                {
                    CheckControl(version);
                    if (GetForegroundWindow() != window) { ended = "another window came forward"; break; }
                    if (referee.Hold == null && idle > 0 && Instant - wantedLast > idle) { ended = "nothing to go for was seen for " + idle / 1000 + " seconds"; break; }
                    double time = Instant, shown;
                    List<Pilot.Seen> things = null, known = null;
                    // Only a new picture is read. That keeps the load on the game low.
                    if ((others || movers != null || kit != null && gauges.Count > 0) && time - lookedAt >= 6 && Fresh(area, shownLast, out shown))
                    {
                        lookedAt = (long)time;
                        Grab(reader, image, area.Location, area.Size);
                        shownLast = shown;
                        things = LookFor(targets, image, area, inner.bottom);
                        if (movers != null || kit != null && gauges.Count > 0)
                        {
                            BitmapData data = image.LockBits(new Rectangle(Point.Empty, image.Size), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
                            try
                            {
                                Func<int, int, int> at = delegate(int x, int y) { return Marshal.ReadInt32(data.Scan0, y * data.Stride + x * 4); };
                                if (movers != null) movers.Look(at, image.Width, image.Height, time, goalless, meless, area.Left, area.Top, things);
                                if (kit != null) kit.Read(at, image.Width, image.Height, time);
                            }
                            finally { image.UnlockBits(data); }
                        }
                        if (!keys) WithoutAvoided(things, time - shunnedAt < 300 ? shunned : null);
                        things = Placed(things, camera, middle);
                        quick.Look(things, shown);
                        if (Clock.ElapsedMilliseconds - filmed > 350) { filmed = Clock.ElapsedMilliseconds; Remember(now, image, filmed); }
                        if (time - judgedAt > 240) { judgedAt = time; referee.See(Points(image), pilot.TurnedX, pilot.TurnedY, time); }
                    }
                    Sight seen = sight;
                    if (objects && seen != null && seen.At > objectAt)
                    {
                        objectAt = seen.At;
                        known = Recognized(targets, seen, area, inner.bottom);
                        if (!keys) { shunned = known.FindAll(delegate(Pilot.Seen one) { return one.Kind == 1; }); shunnedAt = time; WithoutAvoided(known, null); }
                        known = Placed(known, camera, middle);
                        slow.Look(known, seen.At);
                        if (!others && Clock.ElapsedMilliseconds - filmed > 500) { filmed = Clock.ElapsedMilliseconds; Grab(reader, image, area.Location, area.Size); Remember(now, image, filmed); referee.See(Points(image), pilot.TurnedX, pilot.TurnedY, time); }
                    }
                    List<Pilot.Seen> main = wantsObject ? known : things;
                    if (main != null || keys && (things ?? known) != null)
                    {
                        frames++;
                        now.Checks = frames;
                        bool wanted = false, real = false, me = false;
                        foreach (List<Pilot.Seen> part in new[] { things, known }) if (part != null) foreach (Pilot.Seen one in part) { if (one.Kind == 2) me = true; else if (keys || one.Kind == 0) { wanted = true; if (!one.Fixed || one.Kind != 0) real = true; } }
                        // Who runs wants to get on, so there is always something to do.
                        if (runner != null) wanted = real = true;
                        if (actor != null && actor.Sees) wanted = real = true;
                        if (real) withTarget++;
                        if (wanted) wantedLast = Instant;
                        if (me) withMe++;
                        seenNow = wanted;
                    }
                    time = Instant;
                    // A replay or a menu: nothing is pressed, and it goes on when the game does.
                    string over = referee.Judge(time, camera ? (bool?)CursorShown() : null, seenNow, pilot.Shots, camera && pilot.Unsure && seenNow);
                    if (over != null) { ended = "the round stopped: " + over; break; }
                    if (referee.Hold != null)
                    {
                        foreach (Rule rule in held) if (rule.Down) Press(rule, false);
                        if (weaponDown) { Send(Mouse(0, 0, 0, button << 1)); weaponDown = false; }
                        if (kit != null) kit.Rest();
                        wantedLast = time;
                        if (!camera || !referee.MayTurn) { Monitor.Wait(Queue, 15); continue; }
                    }
                    if (!bar.IsEmpty && (!keys || kit != null) && time - barAt > 120) { barAt = time; health.See(RowOf(bar)); if (kit != null) kit.Feel(health.Share, health.Lost, time); }
                    // A click of an ability lands where the cursor is, so that has to be in the game and not on a button of the window.
                    Predicate<Kit.Ability> barred = null;
                    if (kit != null && !camera && time - blockedAt > 150 && kitKeys.Exists(delegate(KeyValuePair<int, Rule> one) { return OfMouse(one.Value); }))
                    {
                        Point under;
                        blockedAt = time;
                        blocked = !GetCursorPos(out under) || Blocked(under, window, request, cleared) != null;
                    }
                    if (blocked) barred = delegate(Kit.Ability one) { return one.Steps.Exists(delegate(Hands.Step step) { return kitKeys.Exists(delegate(KeyValuePair<int, Rule> key) { return (step.Keys & key.Key) != 0 && OfMouse(key.Value); }); }); };
                    if (keys)
                    {
                        List<Pilot.Course> goals = Both(quick, slow, 0, time), threats = Both(quick, slow, 1, time), own = Both(quick, slow, 2, time);
                        var next = new Walker.Keys();
                        if (things != null || known != null)
                        {
                            walker.Jump.Watch(own.Count > 0 ? (Pilot.Course?)own[0] : null, threats, standing, referee.Cuts > cutsSeen, time);
                            cutsSeen = referee.Cuts;
                        }
                        if (runner != null)
                        {
                            if (things == null || own.Count == 0) next = lastRunKeys;
                            else
                            {
                                BitmapData data = image.LockBits(new Rectangle(Point.Empty, image.Size), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
                                try { next = runner.Look(delegate(int x, int y) { return Marshal.ReadInt32(data.Scan0, y * data.Stride + x * 4); }, image.Width, image.Height, own[0].X - area.Left, own[0].Y + (standing ? 0 : own[0].H / 2) - area.Top, time); }
                                finally { image.UnlockBits(data); }
                                // Many games have one key for jumping, whatever it is called here.
                                if (moves["act"].Keys.Count == 0 && next.Act) { next.Up = true; next.Act = false; }
                                lastRunKeys = next;
                            }
                            lastRunAt = time;
                        }
                        else if (own.Count > 0) next = walker.Decide(own[0], goals, threats, area.Left, area.Top, area.Right, area.Bottom, time);
                        int used = 0;
                        if (kit != null)
                        {
                            Pilot.Course? figure = own.Count > 0 ? (Pilot.Course?)own[0] : null;
                            if (things != null || known != null) kit.Look(figure, goals, threats, 0, false, area.Left, area.Top, area.Right, area.Bottom, time);
                            used = kit.Decide(time, barred);
                            // Who can fight does not run into the others as if they were to be collected.
                            if (runner == null && figure != null && kit.Fights) { bool jumps = next.Act; next = kit.Walk(feet, figure, standing, goals, threats, 0, area.Left, area.Top, area.Right, area.Bottom, time); next.Act = jumps; }
                            if (kit.Steers) Steer(ref next, used);
                        }
                        if (movers != null && own.Count == 0 && runner == null) Steer(ref next, movers.Try(time));
                        if (actor != null)
                        {
                            if (things != null)
                            {
                                List<Actor.Thing> told = null;
                                if (goals.Count + threats.Count > 0 && !(movers != null && goalless)) { told = new List<Actor.Thing>(); foreach (Pilot.Course one in goals) told.Add(ThingOf(one, 0, area)); foreach (Pilot.Course one in threats) told.Add(ThingOf(one, 1, area)); }
                                BitmapData data = image.LockBits(new Rectangle(Point.Empty, image.Size), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
                                try { actor.Look(delegate(int x, int y) { return Marshal.ReadInt32(data.Scan0, y * data.Stride + x * 4); }, image.Width, image.Height, time, told, own.Count > 0 && !standing ? (Actor.Thing?)ThingOf(own[0], 2, area) : null); }
                                finally { image.UnlockBits(data); }
                            }
                            int down = actor.Decide(time, (next.Left ? Actor.Left : 0) | (next.Right ? Actor.Right : 0) | (next.Up ? Actor.Up : 0) | (next.Down ? Actor.Down : 0));
                            next.Left = (down & Actor.Left) != 0; next.Right = (down & Actor.Right) != 0; next.Up = (down & Actor.Up) != 0; next.Down = (down & Actor.Down) != 0;
                            if (kit != null && kit.Steers) Steer(ref next, used);
                        }
                        bool takes = Takes(kitKeys, used, byKey ? fireKeys : null);
                        if (takes) { if (byKey && fireKeys.Down) Press(fireKeys, false); if (weaponDown) { Send(Mouse(0, 0, 0, button << 1)); weaponDown = false; } }
                        foreach (var one in kitKeys) if ((used & one.Key) == 0 && !Shared(actionKeys, one.Value)) inputs += Set(one.Value, false);
                        inputs += Set(moves["left"], next.Left) + Set(moves["right"], next.Right) + Set(moves["up"], next.Up) + Set(moves["down"], next.Down);
                        if (movers != null) movers.Pressed(FlagsOf(next), time);
                        // After the directions, so that the game already finds those down.
                        if (actor != null) foreach (var one in actionKeys) inputs += Set(one.Value, (actor.Held & one.Key) != 0 || kitKeys.Exists(delegate(KeyValuePair<int, Rule> other) { return other.Value == one.Value && (used & other.Key) != 0; }));
                        foreach (var one in kitKeys) if ((used & one.Key) != 0) inputs += Set(one.Value, true);
                        Rule act = moves["act"];
                        if (act.Down && Clock.ElapsedMilliseconds >= act.Release) Press(act, false);
                        if (next.Act && act.Keys.Count > 0 && !act.Down) { Press(act, true); act.Release = Clock.ElapsedMilliseconds + (runner != null ? 120 : 70); acts++; }
                        // It strikes when something to go for is within reach.
                        bool near = false;
                        if (kind != Pilot.Fire.None && own.Count > 0 && !standing) foreach (Pilot.Course one in goals)
                            if (Math.Abs(one.X - own[0].X) < (one.W + own[0].W) / 2 + own[0].W * 0.8 && Math.Abs(one.Y - own[0].Y) < (one.H + own[0].H) / 2 + own[0].H * 0.3) near = true;
                        // A figure that stands in one place of the screen has no size that is known, so the distance is taken from the abilities.
                        if (kind != Pilot.Fire.None && standing && kit != null && kit.Within(0.8)) near = true;
                        if (takes) near = false;
                        if (near && kit != null && time - struckAt > (kind == Pilot.Fire.Hold ? 500 : 220)) { kit.Strike(time); if (kind == Pilot.Fire.Hold) struckAt = time; }
                        if (kind == Pilot.Fire.Hold)
                        {
                            if (near != (byKey ? fireKeys.Down : weaponDown)) { if (near) attacks++; if (byKey) Press(fireKeys, near); else { Send(Mouse(0, 0, 0, near ? button : button << 1)); weaponDown = near; } }
                        }
                        else if (kind == Pilot.Fire.Tap)
                        {
                            if (byKey && fireKeys.Down && Clock.ElapsedMilliseconds >= fireKeys.Release) Press(fireKeys, false);
                            if (near && time - struckAt > 220) { struckAt = time; attacks++; if (byKey) { Press(fireKeys, true); fireKeys.Release = Clock.ElapsedMilliseconds + 60; } else Send(Mouse(0, 0, 0, button), Mouse(0, 0, 0, button << 1)); }
                        }
                    }
                    else
                    {
                        Point at;
                        if (!GetCursorPos(out at)) throw new InvalidOperationException("The desktop cursor is unavailable.");
                        Pilot.Act act = pilot.Decide(main, time, at.X, at.Y);
                        if (kit != null)
                        {
                            List<Pilot.Course> goals = Both(quick, slow, 0, time), own = Both(quick, slow, 2, time);
                            int aim = pilot == slow ? -pilot.Current : pilot.Current;
                            double onX, onY, onW, onH;
                            if (main != null)
                            {
                                int x = camera ? middle.X : 0, y = camera ? middle.Y : 0;
                                kit.Look(own.Count > 0 ? (Pilot.Course?)own[0] : null, goals, Both(quick, slow, 1, time), aim, moves["up"].Down, area.Left - x, area.Top - y, area.Right - x, area.Bottom - y, time);
                                // What is close enough to hurt the figure comes before what is far away.
                                pilot.Prefer = Math.Abs(kit.Near);
                            }
                            kit.Aimed = pilot.Aim(time, out onX, out onY, out onW, out onH) && Math.Abs(onX - (camera ? 0 : at.X)) < onW * 0.75 + 10 && Math.Abs(onY - (camera ? 0 : at.Y)) < onH * 0.75 + 10;
                        }
                        int used = kit != null && referee.Hold == null ? kit.Decide(time, barred) : 0;
                        if (Takes(kitKeys, used, byKey ? fireKeys : null)) { act.Shoot = act.Down = false; if (byKey && fireKeys.Down) Press(fireKeys, false); }
                        if (kit != null && (act.Shoot || act.Down && time - struckAt > 500)) { struckAt = time; kit.Strike(time); }
                        foreach (var one in kitKeys) if ((used & one.Key) == 0) inputs += Set(one.Value, false);
                        if (camera) { if (act.Dx != 0 || act.Dy != 0) Send(Mouse(act.Dx, act.Dy, 0, 1)); }
                        else if (act.Move || act.Shoot || act.Down)
                        {
                            var point = new Point((int)Math.Round(act.X), (int)Math.Round(act.Y));
                            if (area.Contains(point))
                            {
                                if ((kind != Pilot.Fire.None || (used & Actor.Buttons) != 0 && Takes(kitKeys, used, null)) && (ended = Blocked(point, window, request, cleared)) != null) break;
                                ended = "time";
                                Move(point, 0, version);
                            }
                            else act.Shoot = act.Down = false;
                        }
                        if (referee.Hold != null) { act.Shoot = act.Down = false; }
                        if (walks || reloads)
                        {
                            double aimX, aimY, aimW, aimH, awayX = 0, awayY = 0;
                            List<Pilot.Course> own = cursor ? Both(quick, slow, 2, time) : new List<Pilot.Course>();
                            bool aims = pilot.Aim(time, out aimX, out aimY, out aimW, out aimH), may = referee.Hold == null && !(camera && pilot.GainX == 0);
                            if (cursor && aims && own.Count > 0) { awayX = own[0].X - aimX; awayY = own[0].Y - aimY; }
                            // From above, near is what is near the own figure and not what is large.
                            double size = camera ? aimH / Math.Max(1, inner.bottom) : awayX == 0 && awayY == 0 ? 0 : Math.Max(0.01, 1 - Math.Sqrt(awayX * awayX + awayY * awayY) / Math.Max(1, inner.bottom));
                            var next = may && walks ? feet.Decide(aims, size, cursor, awayX, awayY, health.Share, time) : new Walker.Keys();
                            // With abilities it keeps the distance that fits them. How close somebody wants to be with a camera still counts.
                            if (may && walks && kit != null && kit.Fights && (own.Count > 0 || camera && quick.Style.Close <= 0))
                                next = kit.Walk(feet, own.Count > 0 ? (Pilot.Course?)own[0] : null, standing, Both(quick, slow, 0, time), Both(quick, slow, 1, time), pilot == slow ? -pilot.Current : pilot.Current, area.Left, area.Top, area.Right, area.Bottom, time);
                            if (may && walks && movers != null && own.Count == 0) Steer(ref next, movers.Try(time));
                            if (kit != null && kit.Steers) Steer(ref next, used);
                            inputs += Set(moves["left"], next.Left) + Set(moves["right"], next.Right) + Set(moves["up"], next.Up) + Set(moves["down"], next.Down);
                            if (movers != null) movers.Pressed(FlagsOf(next), time);
                            Rule reload = moves["reload"];
                            if (reload.Down && Clock.ElapsedMilliseconds >= reload.Release) Press(reload, false);
                            if (reloads && may && feet.Reload(aims, act.Shoot || act.Down, time) && !reload.Down) { Press(reload, true); reload.Release = Clock.ElapsedMilliseconds + 70; }
                        }
                        if (act.Shoot) { if (byKey) { Press(fireKeys, true); fireKeys.Release = Clock.ElapsedMilliseconds + 40; } else Send(Mouse(0, 0, 0, button), Mouse(0, 0, 0, button << 1)); }
                        else if (byKey && kind == Pilot.Fire.Tap && fireKeys.Down && Clock.ElapsedMilliseconds >= fireKeys.Release) Press(fireKeys, false);
                        if (kind == Pilot.Fire.Hold && act.Down != (byKey ? fireKeys.Down : weaponDown))
                        {
                            if (byKey) Press(fireKeys, act.Down); else { Send(Mouse(0, 0, 0, act.Down ? button : button << 1)); weaponDown = act.Down; }
                        }
                        foreach (var one in kitKeys) if ((used & one.Key) != 0) inputs += Set(one.Value, true);
                    }
                }
                // The user took over in the middle of a round, or the task went on under a new number.
                catch (InvalidOperationException) { if (!armed || !UserHasIt() && (version == generation || carried != generation)) throw; continue; }
                Monitor.Wait(Queue, 2);
            }
        }
        finally
        {
            if (now != null) { game = null; ClearMoments(now); }
            foreach (Rule rule in held) if (rule.Down) Press(rule, false);
            if (weaponDown) Send(Mouse(0, 0, 0, button << 1));
            reader.Dispose();
            image.Dispose();
            timeEndPeriod(1);
        }
        done = true;
        // The user or the AI ending it says nothing about how it went.
        if (actor != null) actor.End(ended.StartsWith("the round stopped") || ended.StartsWith("the screen says"), Instant);
        return new { ended = ended, played = now.Say() };
    }

    private static Actor.Thing ThingOf(Pilot.Course one, int kind, Rectangle area) { return new Actor.Thing { X = one.X - area.Left, Y = one.Y - area.Top, VX = one.VX, VY = one.VY, W = one.W, H = one.H, Kind = kind }; }

    private static Actor ActorOf(Dictionary<string, object> request, Dictionary<string, Rule> moves, List<KeyValuePair<int, Rule>> buttons, Rectangle bounds, Rectangle area)
    {
        var given = (Dictionary<string, object>)request["actions"];
        int has = HasOf(moves), flag = Actor.Button;
        foreach (object one in (System.Collections.IEnumerable)given["buttons"]) { buttons.Add(new KeyValuePair<int, Rule>(flag, new Rule { Keys = KeysOf(new Dictionary<string, object> { { "keys", one } }, "keys") })); flag *= 2; }
        var list = new List<Hands.Named>();
        foreach (object item in (System.Collections.IEnumerable)given["list"])
        {
            var source = (Dictionary<string, object>)item;
            list.Add(new Hands.Named { Name = (string)source["name"], Steps = StepsOf(source) });
        }
        List<Gauge> gauges = GaugesOf(given, bounds, area);
        bool goal = false;
        foreach (object item in (System.Collections.IEnumerable)request["targets"]) if (Int((Dictionary<string, object>)item, "kind") != 2) goal = true;
        return new Actor(has, list, goal && has != 0, request.ContainsKey("values") ? request["values"] as string : null, gauges, Environment.TickCount);
    }

    private static List<Gauge> GaugesOf(Dictionary<string, object> given, Rectangle bounds, Rectangle area)
    {
        var gauges = new List<Gauge>();
        if (given.ContainsKey("gauges") && given["gauges"] != null) foreach (object item in (System.Collections.IEnumerable)given["gauges"])
        {
            var place = (Dictionary<string, object>)item;
            Point first = PointAt(bounds, place, "x", "y"), last = PointAt(bounds, place, "toX", "toY");
            Rectangle box = Rectangle.Intersect(area, Rectangle.FromLTRB(Math.Min(first.X, last.X), Math.Min(first.Y, last.Y), Math.Max(first.X, last.X) + 1, Math.Max(first.Y, last.Y) + 1));
            if (Math.Max(box.Width, box.Height) < 12) throw new InvalidOperationException("A gauge is too small or not in the area of the game.");
            gauges.Add(new Gauge((box.Left - area.Left) / (double)area.Width, (box.Top - area.Top) / (double)area.Height, (box.Right - area.Left) / (double)area.Width, (box.Bottom - area.Top) / (double)area.Height, Int(place, "better")));
        }
        return gauges;
    }

    private static int HasOf(Dictionary<string, Rule> moves)
    {
        int has = 0, flag = 1;
        foreach (string name in new[] { "left", "right", "up", "down" }) { if (moves[name].Keys.Count > 0) has |= flag; flag *= 2; }
        return has;
    }

    private static List<Hands.Step> StepsOf(Dictionary<string, object> source)
    {
        var steps = new List<Hands.Step>();
        foreach (object step in (System.Collections.IEnumerable)source["steps"])
        {
            var pair = new List<int>();
            foreach (object value in (System.Collections.IEnumerable)step) pair.Add(Convert.ToInt32(value));
            steps.Add(new Hands.Step(pair[0], pair[1]));
        }
        return steps;
    }

    // Two rules for one key would let go of it behind the back of each other, so an ability takes the one that is there.
    private static List<Kit.Ability> AbilitiesOf(Dictionary<string, object> request, List<KeyValuePair<int, Rule>> buttons, List<KeyValuePair<int, Rule>> known)
    {
        var list = new List<Kit.Ability>();
        var given = request["abilities"] as Dictionary<string, object>;
        if (given == null) return list;
        int flag = Actor.Button;
        foreach (object one in (System.Collections.IEnumerable)given["buttons"])
        {
            var rule = new Rule { Keys = KeysOf(new Dictionary<string, object> { { "keys", one } }, "keys") };
            foreach (var other in known) if (SameKeys(other.Value, rule)) rule = other.Value;
            buttons.Add(new KeyValuePair<int, Rule>(flag, rule)); flag *= 2;
        }
        foreach (object item in (System.Collections.IEnumerable)given["list"])
        {
            var source = (Dictionary<string, object>)item;
            var one = new Kit.Ability { Name = (string)source["name"], Steps = StepsOf(source), When = source.ContainsKey("when") && source["when"] != null ? (string)source["when"] : "often", Every = Math.Max(0, Number(source, "every")) };
            if (Number(source, "reach") > 0) one.Reach = Number(source, "reach");
            if (one.Steps.Count > 0) list.Add(one);
        }
        return list;
    }

    private static void Recall(Kit kit, Dictionary<string, object> request)
    {
        var kept = request.ContainsKey("kit") ? request["kit"] as Dictionary<string, object> : null;
        if (kept == null) return;
        foreach (var one in kept)
        {
            var known = one.Value as Dictionary<string, object>;
            if (known != null) kit.Known(one.Key, Number(known, "reach"), Number(known, "wait"), (int)Number(known, "used"), (int)Number(known, "gained"));
        }
    }

    private static bool Moving(Dictionary<string, object> request) { return request.ContainsKey("moving") && request["moving"] is bool && (bool)request["moving"]; }
    private static bool OnlyFixed(List<Target> targets) { List<Target> goals = targets.FindAll(delegate(Target one) { return one.Kind == 0; }); return goals.Count > 0 && goals.TrueForAll(delegate(Target one) { return one.IsStill; }); }
    private static bool OfMouse(Rule rule) { return rule.Keys.Exists(delegate(ushort key) { return key == 1 || key == 2 || key == 4; }); }
    private static bool Shared(List<KeyValuePair<int, Rule>> keys, Rule rule) { return keys.Exists(delegate(KeyValuePair<int, Rule> one) { return one.Value == rule; }); }

    // Whether the ability that is used now needs the mouse or the key of the ordinary attack for itself
    private static bool Takes(List<KeyValuePair<int, Rule>> keys, int used, Rule fire)
    {
        return keys.Exists(delegate(KeyValuePair<int, Rule> one) { return (used & one.Key) != 0 && (OfMouse(one.Value) || fire != null && SameKeys(one.Value, fire)); });
    }

    private static int FlagsOf(Walker.Keys keys) { return (keys.Left ? Actor.Left : 0) | (keys.Right ? Actor.Right : 0) | (keys.Up ? Actor.Up : 0) | (keys.Down ? Actor.Down : 0); }
    private static void Steer(ref Walker.Keys keys, int flags) { if ((flags & 15) == 0) return; keys.Left = (flags & Actor.Left) != 0; keys.Right = (flags & Actor.Right) != 0; keys.Up = (flags & Actor.Up) != 0; keys.Down = (flags & Actor.Down) != 0; }

    // What both of them follow. The numbers of the second one are below 0, so that no two things have the same.
    private static List<Pilot.Course> Both(Pilot quick, Pilot slow, int kind, double now)
    {
        List<Pilot.Course> all = quick.Courses(kind, now);
        foreach (Pilot.Course one in slow.Courses(kind, now)) { Pilot.Course other = one; other.Id = -one.Id; all.Add(other); }
        return all;
    }

    private static object NoteGain(Dictionary<string, object> request)
    {
        Game played = NowPlaying();
        if (played.Gain != null) played.Gain(Number(request, "gain"), Number(request, "late"));
        return true;
    }

    private static void SetStyle(PlayStyle style, Dictionary<string, object> wanted) { foreach (string name in wanted.Keys) style.Set(name, Number(wanted, name)); }

    // Changes how a running play does it. Nothing is let go or pressed for that, so it needs no pause.
    private static object ChangeStyle(Dictionary<string, object> request)
    {
        Game played = NowPlaying();
        if (request.ContainsKey("targets") || request.ContainsKey("health") || request.ContainsKey("idle") || request.ContainsKey("abilities") || request.ContainsKey("gauges") || request.ContainsKey("moving") || request.ContainsKey("duration"))
        {
            if (played.Change == null) throw new InvalidOperationException("This needs a new play.");
            CheckLayout(request, played.Bounds);
            played.Change(request);
        }
        if (played.Style != null && request.ContainsKey("style")) SetStyle(played.Style, (Dictionary<string, object>)request["style"]);
        return true;
    }

    // With the mouse, what is to be avoided must not be aimed at: whatever lies mostly inside of it is a part of it. What only has it on top
    // of it, as a figure with a bar over it, stays a target.
    private static void WithoutAvoided(List<Pilot.Seen> found, List<Pilot.Seen> more)
    {
        var avoided = found.FindAll(delegate(Pilot.Seen one) { return one.Kind == 1; });
        if (more != null) avoided.AddRange(more);
        if (avoided.Count == 0) return;
        found.RemoveAll(delegate(Pilot.Seen one)
        {
            return one.Kind == 0 && avoided.Exists(delegate(Pilot.Seen other)
            {
                double wide = Math.Min(one.X + one.W / 2, other.X + other.W / 2) - Math.Max(one.X - one.W / 2, other.X - other.W / 2);
                double high = Math.Min(one.Y + one.H / 2, other.Y + other.H / 2) - Math.Max(one.Y - one.H / 2, other.Y - other.H / 2);
                return wide > 0 && high > 0 && wide * high >= 0.6 * one.W * one.H;
            });
        });
    }

    private static int[] RowOf(Rectangle bar)
    {
        using (var image = new Bitmap(bar.Width, 1, PixelFormat.Format32bppRgb))
        {
            using (Graphics reader = Graphics.FromImage(image)) Grab(reader, image, bar.Location, bar.Size);
            var row = new int[bar.Width];
            BitmapData data = image.LockBits(new Rectangle(Point.Empty, image.Size), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
            try { Marshal.Copy(data.Scan0, row, 0, row.Length); } finally { image.UnlockBits(data); }
            return row;
        }
    }

    // The shots since the last time this was asked, and how far ahead the targets would have been in the middle.
    private static object ShotsOf()
    {
        Game played = NowPlaying();
        if (played.Aims == null) return null;
        var shots = new List<double[]>();
        foreach (Pilot.Shot shot in played.Aims.Log) shots.Add(new[] { Math.Round(shot.Lead, 1), Math.Round(shot.Off, 2), Math.Round(shot.Pace, 2), shot.Hit ? 1.0 : 0 });
        var leads = new List<double>();
        foreach (double lead in played.Aims.Leads) leads.Add(Math.Round(lead, 1));
        played.Aims.Log.Clear(); played.Aims.Leads.Clear();
        return new { shots = shots, leads = leads };
    }

    // How well each of these ways would have done on what moved in the running play. Null when too little moved yet.
    private static object Rehearse(Dictionary<string, object> request)
    {
        List<Rehearsal.Step> film;
        double lag;
        Game played;
        lock (Queue)
        {
            played = NowPlaying();
            if (played.Aims == null || played.Aims.Film.Count < 600) return null;
            film = new List<Rehearsal.Step>(played.Aims.Film); lag = played.Aims.Lag;
        }
        ThreadPriority usual = Thread.CurrentThread.Priority;
        var scores = new List<double>();
        try
        {
            // The game and the play go first.
            Thread.CurrentThread.Priority = ThreadPriority.Lowest;
            foreach (object one in (System.Collections.IEnumerable)request["styles"])
            {
                var style = new PlayStyle();
                SetStyle(style, (Dictionary<string, object>)one);
                scores.Add(Math.Round(Rehearsal.Try(film, played.Way, played.Fire, played.Whole.Width, played.Whole.Height, lag, 90, Number(request, "lead"), style), 2));
                if (played.Quit != null) return null;
            }
        }
        finally { Thread.CurrentThread.Priority = usual; }
        return scores;
    }

    private static double Number(Dictionary<string, object> source, string name) { return source.ContainsKey(name) && source[name] != null ? Convert.ToDouble(source[name], System.Globalization.CultureInfo.InvariantCulture) : 0; }

    // Rows of numbers, as they were kept
    private static List<double[]> RowsOf(object source)
    {
        var rows = new List<double[]>();
        if (source == null) return rows;
        foreach (object row in (System.Collections.IEnumerable)source)
        {
            var one = new List<double>();
            foreach (object value in (System.Collections.IEnumerable)row) one.Add(Convert.ToDouble(value, System.Globalization.CultureInfo.InvariantCulture));
            rows.Add(one.ToArray());
        }
        return rows;
    }

    // What was found out about the view of this game the last time saves measuring it again.
    private static Pilot PilotOf(Dictionary<string, object> request, Pilot.Way way, Pilot.Fire kind, Rect inner, int cooldown)
    {
        var view = request.ContainsKey("view") ? (Dictionary<string, object>)request["view"] : new Dictionary<string, object>();
        // In another size of the window the same turn moves the picture as much further as it is higher. The first turn shows whether that is so.
        double was = Number(view, "height"), width = Number(view, "width"), by = was > 0 ? inner.bottom / was : 1, wide = Number(view, "wide") * (width > 0 ? by * width / inner.right : 1);
        var pilot = new Pilot(way, kind, inner.right, cooldown, Number(view, "x") * by, Number(view, "y") * by, Number(view, "lag"), wide) { High = inner.bottom, Ahead = request.ContainsKey("targetsFrom") && (string)request["targetsFrom"] == "ahead" };
        if (request.ContainsKey("looks")) pilot.TakeLooks(RowsOf(request["looks"]));
        if (request.ContainsKey("still"))
        {
            var still = (Dictionary<string, object>)request["still"];
            if (Number(still, "width") == inner.right && Number(still, "height") == inner.bottom) pilot.TakeStill(RowsOf(still["places"]));
        }
        return pilot;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct CursorState { public int Size, Flags; public IntPtr Handle; public Point At; }
    [DllImport("user32.dll")] private static extern bool GetCursorInfo(ref CursorState state);
    private static bool CursorShown()
    {
        var state = new CursorState { Size = Marshal.SizeOf(typeof(CursorState)) };
        return GetCursorInfo(ref state) && (state.Flags & 1) != 0;
    }

    // The picture as 32 by 18 gray points, each from four places
    private static byte[] Points(Bitmap image)
    {
        const int Columns = 32, Rows = 18;
        var points = new byte[Columns * Rows];
        BitmapData data = image.LockBits(new Rectangle(Point.Empty, image.Size), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
        try
        {
            for (int i = 0; i < points.Length; i++)
            {
                int sum = 0;
                for (int k = 0; k < 4; k++)
                {
                    int x = Math.Min(image.Width - 1, (int)((i % Columns + (k % 2 == 0 ? 0.3 : 0.7)) * image.Width / Columns)), y = Math.Min(image.Height - 1, (int)((i / Columns + (k < 2 ? 0.3 : 0.7)) * image.Height / Rows));
                    int value = Marshal.ReadInt32(data.Scan0, y * data.Stride + x * 4);
                    sum += (value >> 16 & 255) * 77 + (value >> 8 & 255) * 151 + (value & 255) * 28;
                }
                points[i] = (byte)(sum >> 10);
            }
        }
        finally { image.UnlockBits(data); }
        return points;
    }

    private static List<ushort> KeysOf(Dictionary<string, object> request, string name)
    {
        var keys = new List<ushort>();
        if (request.ContainsKey(name) && request[name] != null) foreach (object value in (System.Collections.IEnumerable)request[name]) keys.Add((ushort)(System.Windows.Forms.Keys)Enum.Parse(typeof(System.Windows.Forms.Keys), (string)value, true));
        return keys;
    }

    private static int Set(Rule rule, bool down)
    {
        if (rule.Keys.Count == 0 || rule.Down == down) return 0;
        Press(rule, down);
        return 1;
    }

    // With a camera everything counts from the middle of the view.
    private static List<Pilot.Seen> Placed(List<Pilot.Seen> things, bool camera, Point middle)
    {
        if (!camera) return things;
        for (int i = 0; i < things.Count; i++) { Pilot.Seen one = things[i]; one.X -= middle.X; one.Y -= middle.Y; things[i] = one; }
        return things;
    }

    private static List<Pilot.Seen> Recognized(List<Target> targets, Sight seen, Rectangle area, double high)
    {
        var found = new List<Pilot.Seen>();
        foreach (Thing thing in seen.Things) foreach (Target target in targets)
            if (target.Object == thing.Name && area.Contains(thing.At)) found.Add(new Pilot.Seen { X = thing.At.X, Y = thing.At.Y, W = thing.Box.Width, H = thing.Box.Height, Kind = target.Kind });
        return found;
    }

}
