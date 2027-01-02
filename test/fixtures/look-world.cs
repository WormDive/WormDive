using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Globalization;
using System.Runtime.InteropServices;

// Made-up games with real pictures: figures in the color of the target, and other things in the same color that are none. The search for
// colors in native/Skills.cs reads the pictures, so this shows what the look of a thing is worth. Each line that this prints is one game.
internal static partial class Desktop
{
    internal static class LookWorld
    {
        // Size: how high it is in the picture. A figure is 1 high and 0.45 wide, and everything else counts in its own height.
        private sealed class Thing { public string What; public double X, Y, VX, Size, From, Flashed = -1e9; public int Life = 1; }
        private sealed class Shown { public double At; public List<Pilot.Seen> Things; }

        private static readonly CultureInfo Plain = CultureInfo.InvariantCulture;
        private const int Wide = 1600, High = 900;
        private const double Focal = 800, Until = 20000, Step = 1000.0 / 60;
        private static double start;
        private static readonly int[] pixels = new int[Wide * High];
        private const int Red = 0xD02020, Shade = 0xA01818, White = 0xF0F0F0, Skin = 0xE0B090, Dark = 0x202028, Blue = 0x304878, Yellow = 0xE0C020;

        internal static int Main(string[] args)
        {
            string only = null, then = null;
            int seeds = 3;
            foreach (string arg in args) if (arg.StartsWith("seeds=")) seeds = int.Parse(arg.Substring(6)); else if (arg.StartsWith("then=")) then = arg.Substring(5); else if (arg != "bare" && arg != "time") only = arg;
#if !OLD
            if (Array.IndexOf(args, "time") >= 0) { Timed(); return 0; }
#endif
#if !OLD
            // A second round in another place, once from the beginning and once with what the first one left. then: what the second one is like.
            if (then != null)
            {
                for (int seed = 0; seed < seeds; seed++) foreach (bool kept in new[] { false, true })
                {
                    Pilot first = Play(only, false, seed, false, null, true);
                    Play(then, false, seed + 100, false, kept ? first : null);
                    if (!kept || seed > 0) continue;
                    Pilot small = Again(first, Pilot.Fire.Tap, 600);
                    Console.WriteLine(string.Format(Plain, "{{\"kind\":\"size\",\"x\":{0:0.000},\"y\":{1:0.000},\"wide\":{2:0.000},\"looks\":{3}}}", small.GainX / first.GainX, small.GainY / first.GainY, small.Wide / first.Wide, small.KeepLooks().Count));
                }
                return 0;
            }
#endif
            foreach (string kind in new[] { "clean", "sight", "health", "signs", "sky", "all", "change", "tough", "swap", "hold" })
                if (only == null || only == kind) foreach (bool known in new[] { false, true }) for (int seed = 0; seed < seeds; seed++) Play(kind, known, seed, Array.IndexOf(args, "bare") >= 0);
            return 0;
        }

#if !OLD
        // What a round leaves, written down and read again as between two starts of the app. high: how high the window was then.
        private static Pilot Again(Pilot from, Pilot.Fire fire, double high)
        {
            var words = new System.Web.Script.Serialization.JavaScriptSerializer();
            string kept = words.Serialize(new { view = new { x = from.GainX * high / High, y = from.GainY * high / High, lag = from.Lag, wide = from.Wide, width = Wide * high / High, height = high }, looks = from.KeepLooks(), still = new { width = Wide, height = high, places = from.KeepStill() } });
            return PilotOf((Dictionary<string, object>)words.DeserializeObject(kept), Pilot.Way.Camera, fire, new Rect { right = Wide, bottom = High }, 90);
        }
#endif

        private static List<Target> Wanted()
        {
            var request = new Dictionary<string, object> { { "targets", new object[] { new Dictionary<string, object> { { "kind", 0 }, { "color", "#D02020" } } } } };
            var all = new Rectangle(0, 0, Wide, High);
            return TargetsOf(request, all, all, all, null);
        }

        // known: how the view turns is known from the last time, so nothing is measured at first. bare: the look of things is left out.
        private static Pilot Play(string kind, bool known, int seed, bool bare, Pilot from = null, bool quiet = false)
        {
            var random = new Random(seed * 77 + 5);
            start = 0;
            const double speed = 0.002, delay = 30;
            double viewX = 0, viewY = 0, tick = 0;
            var things = new List<Thing>();
            bool all = kind == "all" || kind.StartsWith("change") || kind.StartsWith("swap") || kind == "hold";
            if (all || kind == "sky") things.Add(new Thing { What = "sky", X = 0.1, Y = 0.44, Size = 110 });
            if (all || kind == "signs") for (int i = 0; i < 4; i++) things.Add(new Thing { What = "sign", X = i * 0.4 - 0.6, Y = 0.1 - i % 2 * 0.22, Size = 34 + 12 * i });
            for (int i = 0; i < 2; i++) things.Add(Figure(kind, random, 0));
            // Walls that cover a part of who walks behind them
            for (int i = 0; i < 2; i++) things.Add(new Thing { What = "wall", X = i * 0.7 - 0.35, Y = -0.06, Size = 60 });
            var pilot = new Pilot(Pilot.Way.Camera, kind == "hold" ? Pilot.Fire.Hold : Pilot.Fire.Tap, Wide, 90, known ? speed * Focal : 0, known ? speed * Focal : 0, known ? 45 : 0) { High = High };
#if !OLD
            if (from != null) pilot = Again(from, kind == "hold" ? Pilot.Fire.Hold : Pilot.Fire.Tap, High);
            // Different from the first moment on
            if (kind == "swapped" || kind == "changed") { start = -Until; kind = kind == "swapped" ? "swap" : "change"; }
#endif
            var screen = new Queue<Shown>();
            var inputs = new Queue<Tuple<double, int, int, bool>>();
            var targets = Wanted();
            double nextShot = 0, third = Until, tenth = Until;
            int shots = 0, kills = 0, wrong = 0, late = 0, lateWrong = 0, first = 0, lastPart = 0;
            using (var image = new Bitmap(Wide, High, PixelFormat.Format32bppRgb))
                for (double time = 0; time < Until; time += 2)
                {
                    if (time >= tick)
                    {
                        tick += Step;
                        while (inputs.Count > 0 && inputs.Peek().Item1 <= time)
                        {
                            var input = inputs.Dequeue();
                            viewX += input.Item2 * speed; viewY = Math.Max(-1.5, Math.Min(1.5, viewY - input.Item3 * speed));
                            if (!input.Item4) continue;
                            shots++;
                            if (time > Until / 2) late++;
                            Thing met = null;
                            foreach (Thing thing in things)
                                if (thing.What == "figure" && time >= thing.From && Math.Abs(Side(thing, viewX)) * Focal < thing.Size * 0.22 && Math.Abs(thing.Y - viewY) * Focal < thing.Size * 0.5) met = thing;
                            if (met == null) { bool near = false; foreach (Thing thing in things) near |= thing.What == "figure" && time >= thing.From && Math.Abs(Side(thing, viewX)) * Focal < thing.Size * 0.6 && Math.Abs(thing.Y - viewY) * Focal < thing.Size * 0.9; if (!near) { wrong++; if (time > Until / 2) lateWrong++; } continue; }
                            met.Flashed = time;
                            if (--met.Life > 0) continue;
                            kills++; if (kills == 3) third = time; if (kills == 10) tenth = time; if (time < 4000) first++; if (time > Until / 2) lastPart++;
                            things[things.IndexOf(met)] = Figure(kind, random, time);
                        }
                        foreach (Thing thing in things) if (thing.What == "figure") { thing.X += thing.VX * Step / 1000; if (Math.Abs(thing.X) > 0.65) thing.VX = -Math.Sign(thing.X) * Math.Abs(thing.VX); }
                        Draw(image, things, kind, viewX, viewY, time);
                        var seen = LookFor(targets, image, new Rectangle(0, 0, Wide, High), High);
                        seen = Placed(seen, true, new Point(Wide / 2, High / 2));
#if !OLD
                        if (bare) for (int i = 0; i < seen.Count; i++) { Pilot.Seen one = seen[i]; one.Look = null; seen[i] = one; }
#endif
                        screen.Enqueue(new Shown { At = time + delay, Things = seen });
                    }
                    if (time % 8 != 0) continue;
                    List<Pilot.Seen> now = null; double at = 0;
                    while (screen.Count > 0 && screen.Peek().At <= time) { at = screen.Peek().At; now = screen.Dequeue().Things; }
                    if (now != null) pilot.Look(now, at);
                    Pilot.Act act = pilot.Decide(now, time);
                    // A weapon that keeps shooting while the button is down
                    if (act.Down && time >= nextShot) { act.Shoot = true; nextShot = time + 100; }
                    if (act.Dx != 0 || act.Dy != 0 || act.Shoot) inputs.Enqueue(Tuple.Create(time + 1, act.Dx, act.Dy, act.Shoot));
                }
            if (quiet) return pilot;
            Console.WriteLine(string.Format(Plain, "{{\"kind\":\"{0}\",\"known\":{1},\"seed\":{2},\"shots\":{3},\"kills\":{4},\"wrong\":{5},\"first\":{6},\"late\":{7},\"lateKills\":{8},\"lateWrong\":{9},\"third\":{10:0},\"tenth\":{11:0}}}", kind, known || from != null ? "true" : "false", seed, shots, kills, wrong, first, late, lastPart, lateWrong, third, tenth));
            return pilot;
        }

        private static double Side(Thing thing, double viewX) { return Math.IEEERemainder(thing.X - viewX, 2 * Math.PI); }

        private static Thing Figure(string kind, Random random, double time)
        {
            return new Thing { What = "figure", X = random.NextDouble() * 1.2 - 0.6, Y = random.NextDouble() * 0.1 - 0.05, VX = random.NextDouble() * 0.3 - 0.15, Size = 60 + random.Next(140), From = time + 200, Life = kind == "tough" ? 5 : 1 };
        }

        private static void Fill(double left, double top, double right, double bottom, int color)
        {
            int x = Math.Max(0, (int)Math.Round(left)), to = Math.Min(Wide, (int)Math.Round(right)), last = Math.Min(High, (int)Math.Round(bottom));
            for (int y = Math.Max(0, (int)Math.Round(top)); y < last; y++) for (int i = x; i < to; i++) pixels[y * Wide + i] = color;
        }

        private static void Draw(Bitmap image, List<Thing> things, string kind, double viewX, double viewY, double time)
        {
            int horizon = (int)(High / 2 + Focal * Math.Tan(Math.Max(-1.4, Math.Min(1.4, viewY))));
            for (int y = 0; y < High; y++)
            {
                int color = y < horizon ? 0x7090B0 : 0x586050;
                for (int x = y * Wide, end = x + Wide; x < end; x++) pixels[x] = color;
            }
            bool all = kind == "all" || kind == "change" || kind == "swap" || kind == "hold", other = kind == "change" && time - start > Until / 2, swap = kind == "swap" && time - start > Until / 2;
            foreach (Thing thing in things)
            {
                double side = Side(thing, viewX), up = thing.Y - viewY;
                if (Math.Abs(side) > 1 || Math.Abs(up) > 1 || time < thing.From) continue;
                double x = Wide / 2 + Focal * Math.Tan(side), y = High / 2 - Focal * Math.Tan(up) / Math.Cos(side), s = thing.Size, swing = Math.Sin(time / 90 + thing.Size) * 0.07;
                if (thing.What == "sky") { for (int i = 0; i < 6; i++) Fill(x - 420 + i * 45, y - s / 2 + i * s / 6, x + 420 - i * 30, y - s / 2 + (i + 1) * s / 6, i % 2 == 0 ? 0xE03828 : 0xD03020); }
                else if (thing.What == "wall") Fill(x - s, y - s * 0.1, x + s, y + s, 0x707070);
                else if (thing.What == "sign" && !swap || thing.What == "figure" && swap)
                {
                    // A sign with letters. In the game "swap" figures and signs trade their looks halfway.
                    if (thing.What == "figure") s *= 0.7;
                    Fill(x - s * 0.8, y - s / 2, x + s * 0.8, y + s / 2, Red);
                    for (int i = 0; i < 4; i++) Fill(x - s * 0.6 + i * s * 0.32, y - s * 0.2, x - s * 0.6 + i * s * 0.32 + s * 0.2, y + s * 0.2, White);
                }
                else if (other)
                {
                    // The next level: the figures are high and narrow, with a yellow chest.
                    Fill(x - s * 0.13, y - s * 0.5, x + s * 0.13, y + s * 0.4, Red);
                    Fill(x - s * 0.08, y - s * 0.3, x + s * 0.08, y + s * 0.05, Yellow);
                    Fill(x - s * 0.2, y + s * 0.4, x + s * 0.2, y + s * 0.5, Dark);
                }
                else
                {
                    int cloth = time - thing.Flashed < 90 ? White : Red;
                    Fill(x - s * 0.08, y - s * 0.5, x + s * 0.08, y - s * 0.34, Skin);
                    Fill(x - s * 0.14, y - s * 0.34, x + s * 0.14, y + s * 0.08, cloth);
                    Fill(x - s * 0.14, y - s * 0.02, x + s * 0.14, y + s * 0.02, Dark);
                    Fill(x - s * 0.22, y - s * (0.32 + swing), x - s * 0.14, y + s * swing, Shade);
                    Fill(x + s * 0.14, y - s * (0.32 - swing), x + s * 0.22, y - s * swing, Shade);
                    Fill(x - s * (0.12 + swing), y + s * 0.08, x - s * swing, y + s * 0.5, Blue);
                    Fill(x + s * swing, y + s * 0.08, x + s * (0.12 + swing), y + s * 0.5, Blue);
                }
            }
            if (all || kind == "sight")
            {
                Fill(Wide / 2 - 14, High / 2 - 1, Wide / 2 + 14, High / 2 + 1, Red);
                Fill(Wide / 2 - 1, High / 2 - 14, Wide / 2 + 1, High / 2 + 14, Red);
            }
            // The own health, which gets shorter
            if (all || kind == "health") { Fill(60, 820, 340, 844, Dark); Fill(62, 822, 338 - time / 200, 842, Red); }
            BitmapData data = image.LockBits(new Rectangle(0, 0, Wide, High), ImageLockMode.WriteOnly, PixelFormat.Format32bppRgb);
            Marshal.Copy(pixels, 0, data.Scan0, pixels.Length);
            image.UnlockBits(data);
        }

#if !OLD
        // How long the looks of 20 things take in one picture of 1920 by 1080, and what the pilot does with them. In milliseconds.
        private static void Timed()
        {
            var random = new Random(3);
            Target target = Wanted()[0];
            var size = new Size(1920, 1080);
            var boxes = new List<int[]>();
            for (int i = 0; i < 20; i++) { int x = 20 + i % 5 * 180, y = 20 + i / 5 * 120, w = 10 + random.Next(100), h = 10 + random.Next(80); boxes.Add(new[] { x, y, x + w, y + h, w * h / 2 }); }
            double look = 0, with = 0, without = 0;
            using (var image = new Bitmap(size.Width, size.Height, PixelFormat.Format32bppRgb))
            {
                using (Graphics output = Graphics.FromImage(image)) foreach (int[] box in boxes) output.FillRectangle(Brushes.Red, box[0] * 2, box[1] * 2, (box[2] - box[0]) * 2, (box[3] - box[1]) * 2);
                BitmapData data = image.LockBits(new Rectangle(Point.Empty, size), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
                Pilot full = new Pilot(Pilot.Way.Camera, Pilot.Fire.Tap, 1920, 90, 1.6, 1.6, 45) { High = 1080 }, bare = new Pilot(Pilot.Way.Camera, Pilot.Fire.Tap, 1920, 90, 1.6, 1.6, 45) { High = 1080 };
                for (int turn = 0; turn < 1200; turn++)
                {
                    var things = new List<Pilot.Seen>();
                    double at = Instant;
                    foreach (int[] box in boxes) things.Add(new Pilot.Seen { X = box[0] + box[2] - 960 + turn % 7, Y = box[1] + box[3] - 540, W = (box[2] - box[0]) * 2, H = (box[3] - box[1]) * 2, Look = LookOf(target, data, size, box, 2) });
                    double seen = Instant;
                    full.Look(things, turn * 16); full.Decide(things, turn * 16 + 1);
                    double known = Instant;
                    things = things.ConvertAll(delegate(Pilot.Seen one) { one.Look = null; return one; });
                    double again = Instant;
                    bare.Look(things, turn * 16); bare.Decide(things, turn * 16 + 1);
                    // The first ones include making the program ready.
                    if (turn >= 200) { look += seen - at; with += known - seen; without += Instant - again; }
                }
                image.UnlockBits(data);
            }
            // With as many looks learned as it can keep
            var memory = new LookMemory();
            var some = new List<Look>();
            for (int i = 0; i < 24; i++) { var one = new Look { Across = random.NextDouble() * 9, Size = random.NextDouble() * 9 }; some.Add(one); memory.Learn(one, 1, 0); }
            double from = Instant;
            for (int turn = 0; turn < 1000; turn++) for (int i = 0; i < 20; i++) memory.Worth(some[i]);
            with += Instant - from;
            Console.WriteLine(string.Format(Plain, "{{\"kind\":\"time\",\"look\":{0:0.000},\"pilot\":{1:0.000},\"before\":{2:0.000}}}", look / 1000, with / 1000, without / 1000));
        }
#endif
    }
}
