using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Threading;

// Goes a short route that the AI gave at once: turn toward a place in its picture, walk, jump, turn again. The AI needs seconds for a look,
// and a way through a level does not wait that long. Only gray points and times go in, and only turns and keys come out, so
// test/route.test.cjs can walk through made-up worlds with it. Times are in milliseconds.
internal sealed class Route
{
    public enum Until { Time, Near, Stuck }

    // PlaceX and PlaceY: counted from the middle of the view, in halves of its width. Turn: in degrees, to the right.
    public sealed class Step
    {
        public bool Toward, Forward, Back, Left, Right, JumpOnce, JumpAgain, Press;
        public double PlaceX, PlaceY, Turn, Time;
        public Until Until;
        public bool Goes { get { return Forward || Back || Left || Right; } }
        public bool Acts { get { return Goes || JumpOnce || JumpAgain || Press; } }
    }

    // Freed: it was stuck and got on by itself.
    public sealed class Told { public bool Done, Stuck, Lost, Freed; public double Time; }

    public struct Act { public int Dx, Dy; public bool Forward, Back, Left, Right, Jump, Press; }

    // A picture as gray points. Half: how many of them are half the width of the view. MidX and MidY: where its middle is.
    public sealed class View
    {
        public readonly int Wide, High, Wide2, High2;
        public readonly byte[] Gray, Gray2;
        public readonly double Half, MidX, MidY;
        public View(byte[] gray, int wide, double half, double midX, double midY)
        {
            Gray = gray; Wide = wide; High = gray.Length / wide; Half = half; MidX = midX; MidY = midY;
            Wide2 = Wide / 2; High2 = High / 2; Gray2 = new byte[Wide2 * High2];
            for (int y = 0, at = 0; y < High2; y++) for (int x = 0; x < Wide2; x++, at++)
            {
                int from = y * 2 * Wide + x * 2;
                Gray2[at] = (byte)((gray[from] + gray[from + 1] + gray[from + Wide] + gray[from + Wide + 1] + 2) >> 2);
            }
        }
    }

    // A place that is followed from picture to picture.
    private sealed class Spot
    {
        public int Id;
        public double Apart;
        public readonly double[] Near = new double[Across * Down], Far = new double[Across * Down / 4];
        // X and Y: where it is in the last picture that showed it, in gray points. Scale: how much larger than in its pattern. Grown: than at the beginning.
        public double X, Y, Scale = 1, Before = 1, Score;
        // Angles to it from the middle of the view when the mouse had turned by FromX and FromY
        public double AngleX, AngleY, FromX, FromY;
        public double SeenAt = -1e9, WantedAt = -1e9;
        public int Found, Poor, Count;
        public double Grown { get { return Scale * Before; } }
    }

    private struct Turned { public double At, X, Y; }
    private struct Sample { public int Group; public double At, X; }
    private sealed class Small { public double At, X; public byte[] Points; }
    private struct Change { public double At, X, Y; public int Count; }

    private const int Across = 28, Down = 20, Columns = 64, Rows = 36;
    private const double Degree = Math.PI / 180, StuckAfter = 700, Level = 0.14;
    private readonly List<Step> steps;
    private readonly bool camera, jumps, sideways, upright;
    private readonly Spot[] spots;
    private readonly List<Spot> marks = new List<Spot>();
    private readonly List<Turned> turns = new List<Turned>();
    private readonly List<Sample> samples = new List<Sample>();
    private readonly List<Small> past = new List<Small>();
    private readonly List<Change> changes = new List<Change>();
    private View last, compared;
    private double comparedAt = -1e9;
    private int nextId = 1, looks, fitted;

    // The view: how far one step of the mouse turns it, in radians, how late that shows, and half of the width of the picture to the distance
    // at which it is seen. rate is 0 until it is known.
    private double rate, rateY, lag = 50, wide = 1;
    private double expectedWide = 1;
    // sure: measured here. wideSure: over enough of the picture to tell how wide the view is, or known from another time.
    private bool sure, wideSure, deafY;
    private double sentX, sentY, restX, restY, speedX, speedY, goalX, goalY, baseX, startX, decidedAt = -1;
    private double checkY, checkAngle, turnRate, stoodAt = -1e9;
    private bool checking;

    private int at;
    private bool begun, going, settledY, passed, gaveUp;
    private double begunAt, goAt, since, jumpAt, freedAt = -1e9, firstAngle, lookedAt = -1e9, stillFor;
    private int freeing, side = 1;
    private bool everChanged;
    private double movedTime, wholeTime;

    private double probeAt = -1, probeX, probeY, probeFromX, probeFromY, probeStep, seenShift = -1, shiftX;
    private int probeId;

    public readonly List<Told> Done = new List<Told>();
    // Why it is over, or null while it goes on
    public string Ended { get; private set; }
    public int At { get { return Math.Min(at, steps.Count - 1); } }
    public bool Going { get { return going; } }
    public bool Lost { get { return begun && at < steps.Count && steps[at].Toward && gaveUp && !passed; } }
    public double Moved { get { return wholeTime > 0 ? movedTime / wholeTime : 0; } }
    // In the same numbers as the view of a Pilot: points at the middle of the view for one step of the mouse, with half the width given.
    public bool Knows { get { return rate != 0; } }
    public double Lag { get { return lag; } }
    public double Wide { get { return wide; } }
    public double GainX(double half) { return rate * wide * half; }
    public double GainY(double half) { return (rateY != 0 ? rateY : Math.Abs(rate)) * wide * half; }
    public double TurnedX(double half) { return sentX * rate * wide * half; }

    // sideways and upright: whether there are keys for these directions. gainX, gainY, lag, and wide: what is known about the view, or 0.
    public Route(List<Step> steps, bool camera, bool jumps, bool sideways, bool upright, double half = 1, double gainX = 0, double gainY = 0, double lag = 0, double wide = 0)
    {
        this.steps = steps; this.camera = camera; this.jumps = jumps; this.sideways = sideways; this.upright = upright;
        spots = new Spot[steps.Count];
        if (wide > 0) this.wide = Math.Max(0.4, Math.Min(4, wide));
        expectedWide = this.wide; wideSure = wide > 0;
        if (lag > 0) this.lag = Math.Max(0, Math.Min(250, lag));
        if (gainX != 0) { rate = gainX / (this.wide * half); rateY = gainY / (this.wide * half); }
    }

    // The picture in which the AI chose the places. Later ones are followed from the beginning, because they look different from nearby.
    public void Learn(View view)
    {
        for (int i = 0; i < steps.Count; i++) if (steps[i].Toward) spots[i] = Pattern(view, view.MidX + steps[i].PlaceX * view.Half, view.MidY + steps[i].PlaceY * view.Half);
    }

    // ---- Finding a place again ----

    private Spot Pattern(View view, double x, double y)
    {
        var spot = new Spot { Id = nextId++ };
        return Renew(view, spot, x, y) ? spot : null;
    }

    private bool Renew(View view, Spot spot, double x, double y)
    {
        // A plain wall tells nothing, so there the pattern reaches further until something is in it.
        foreach (double apart in new[] { 1.5, 2.2, 3.2, 4.5 })
        {
            int inside = 0;
            double sum = 0, squares = 0;
            for (int j = 0, k = 0; j < Down; j++) for (int i = 0; i < Across; i++, k++)
            {
                double value = Point(view.Gray, view.Wide, view.High, x + (i - (Across - 1) / 2.0) * apart, y + (j - (Down - 1) / 2.0) * apart);
                spot.Near[k] = value;
                if (value >= 0) { inside++; sum += value; squares += value * value; }
            }
            if (inside < Across * Down * 0.4) return false;
            double mean = sum / inside;
            if (squares / inside - mean * mean < 60) continue;
            for (int j = 0, k = 0; j < Down / 2; j++) for (int i = 0; i < Across / 2; i++, k++)
                spot.Far[k] = Point(view.Gray2, view.Wide2, view.High2, (x - 0.5) / 2 + (i - (Across / 2 - 1) / 2.0) * apart, (y - 0.5) / 2 + (j - (Down / 2 - 1) / 2.0) * apart);
            spot.Apart = apart; spot.Before *= spot.Scale; spot.Scale = 1; spot.X = x; spot.Y = y; spot.Poor = 0;
            return true;
        }
        return false;
    }

    private static double Point(byte[] gray, int wide, int high, double x, double y)
    {
        if (x < 0 || y < 0 || x >= wide - 1 || y >= high - 1) return -1;
        int left = (int)x, top = (int)y, from = top * wide + left;
        double a = x - left, b = y - top;
        return (gray[from] * (1 - a) + gray[from + 1] * a) * (1 - b) + (gray[from + wide] * (1 - a) + gray[from + wide + 1] * a) * b;
    }

    // How alike they are, from -1 to 1, whatever the light. What lies outside the picture does not count.
    private static double Alike(byte[] gray, int wide, int high, double x, double y, double apart, double[] pattern, int across, int down)
    {
        double one = 0, other = 0, ones = 0, others = 0, both = 0;
        int count = 0;
        for (int j = 0, k = 0; j < down; j++)
        {
            double py = y + (j - (down - 1) / 2.0) * apart;
            for (int i = 0; i < across; i++, k++)
            {
                double a = pattern[k], b = a < 0 ? -1 : Point(gray, wide, high, x + (i - (across - 1) / 2.0) * apart, py);
                if (b < 0) continue;
                count++; one += a; other += b; ones += a * a; others += b * b; both += a * b;
            }
        }
        if (count < across * down * 0.45) return -1;
        double first = ones - one * one / count, second = others - other * other / count;
        return first < count * 12 || second < count * 12 ? 0 : (both - one * other / count) / Math.Sqrt(first * second);
    }

    // Looks for it around a place. What lies nearer to where it should be wins when two places look the same.
    private static bool Find(View view, Spot spot, double x, double y, double reachX, double reachY, double[] scales, double least)
    {
        double best = -2, bestX = 0, bestY = 0, bestScale = 1;
        int left = (int)Math.Max(0, (x - reachX) / 2), right = (int)Math.Min(view.Wide2 - 1, (x + reachX) / 2 + 1), top = (int)Math.Max(0, (y - reachY) / 2), bottom = (int)Math.Min(view.High2 - 1, (y + reachY) / 2 + 1);
        object guard = new object();
        foreach (double scale in scales)
        {
            double apart = spot.Apart * spot.Scale * scale, now = scale;
            System.Threading.Tasks.Parallel.For(top, Math.Max(top, bottom + 1), delegate(int row)
            {
                double most = -2; int where = 0;
                for (int column = left; column <= right; column++)
                {
                    double score = Alike(view.Gray2, view.Wide2, view.High2, column, row, apart, spot.Far, Across / 2, Down / 2) - 0.25 * (Math.Abs(column * 2 - x) + Math.Abs(row * 2 - y)) / view.Wide;
                    if (score > most) { most = score; where = column; }
                }
                lock (guard) if (most > best) { best = most; bestX = where * 2 + 0.5; bestY = row * 2 + 0.5; bestScale = now; }
            });
        }
        if (best < least - 0.35) return false;
        double size = spot.Scale * bestScale, found = Alike(view.Gray, view.Wide, view.High, bestX, bestY, spot.Apart * size, spot.Near, Across, Down);
        foreach (double step in new[] { 1, 0.5, 0.25 })
            for (int tries = 0; tries < 8; tries++)
            {
                double nowX = bestX, nowY = bestY, nowSize = size;
                for (int i = 0; i < 6; i++)
                {
                    double toX = nowX + (i == 0 ? step : i == 1 ? -step : 0), toY = nowY + (i == 2 ? step : i == 3 ? -step : 0), to = nowSize * (i == 4 ? 1 + 0.03 * step : i == 5 ? 1 - 0.03 * step : 1);
                    double score = Alike(view.Gray, view.Wide, view.High, toX, toY, spot.Apart * to, spot.Near, Across, Down);
                    if (score > found) { found = score; bestX = toX; bestY = toY; size = to; }
                }
                if (bestX == nowX && bestY == nowY && size == nowSize) break;
            }
        if (found < least) return false;
        spot.X = bestX; spot.Y = bestY; spot.Scale = size; spot.Score = found;
        return true;
    }

    // ---- What a new picture tells ----

    private Turned Then(double shown)
    {
        for (int i = turns.Count - 1; i >= 0; i--) if (turns[i].At <= shown) return turns[i];
        return new Turned();
    }

    private double AngleOf(double x) { return Math.Atan(x / wide); }
    private double AngleOf(double x, double y) { return Math.Atan(y / Math.Sqrt(wide * wide + x * x)); }

    // Where the spot should be in a picture from when the mouse had turned this far
    private void Expect(View view, Spot spot, Turned then, out double x, out double y)
    {
        double sideways = Math.Max(-1.3, Math.Min(1.3, spot.AngleX - (then.X - spot.FromX) * rate)), up = Math.Max(-1.3, Math.Min(1.3, spot.AngleY - (then.Y - spot.FromY) * rateY)), across = wide * Math.Tan(sideways);
        x = view.MidX + across * view.Half;
        y = view.MidY + Math.Tan(up) * Math.Sqrt(wide * wide + across * across) * view.Half;
    }

    private bool Follow(View view, Spot spot, Turned then, double shown)
    {
        double x = spot.X, y = spot.Y;
        bool first = spot.Found == 0, away = !first && shown - spot.SeenAt > 500;
        if (!first) Expect(view, spot, then, out x, out y);
        // While the speed of the mouse is not known, or only from another time, it can be far from where it should be.
        double paced = Math.Abs(speedX) * 25 / 1000 * view.Half, turned = first || rate == 0 ? 0 : Math.Abs((then.X - spot.FromX) * rate) * view.Half;
        double reach = first || away ? view.Wide : rate == 0 ? view.Half * 0.3 : 6 + paced + turned * (sure ? 0.15 : 0.7);
        double[] scales = first ? new[] { 1.0 } : away ? new[] { 1, 1.25, 1.6, 2 } : new[] { 1, 1.05, 0.97 };
        double size = spot.Scale;
        if (!Find(view, spot, x, y, reach, first ? view.High : away ? view.High / 2 : Math.Min(reach, view.High / 4.0) + 3, scales, first || away ? 0.68 : 0.6)) { spot.Scale = size; return false; }
        double across = (spot.X - view.MidX) / view.Half, angle = AngleOf(across), up = AngleOf(across, (spot.Y - view.MidY) / view.Half), keep = first || away || !sure ? 1 : 0.45;
        double wasX = spot.AngleX - (then.X - spot.FromX) * rate, wasY = spot.AngleY - (then.Y - spot.FromY) * rateY;
        spot.AngleX = first ? angle : wasX + keep * (angle - wasX); spot.AngleY = first ? up : wasY + keep * (up - wasY);
        spot.FromX = then.X; spot.FromY = then.Y; spot.SeenAt = shown; spot.Found++;
        // Nearer, it looks different: larger, and seen past other things. The pattern goes along, but only from a picture in which it was found well.
        spot.Poor = spot.Score < 0.82 ? spot.Poor + 1 : 0;
        if (spot.Scale > 1.3 || spot.Scale < 0.75 || spot.Poor >= 3) { double grown = spot.Grown; if (!Renew(view, spot, spot.X, spot.Y)) spot.Before = grown / spot.Scale; }
        return true;
    }

    // Something in the picture to measure a turn by, on the side from which the turn brings new things
    private Spot MarkIn(View view, int toward, double from)
    {
        Spot best = null;
        double most = 0;
        foreach (double x in new[] { from, from - 0.15, from + 0.15 }) foreach (double y in new[] { 0, -0.22, 0.22 })
        {
            double atX = view.MidX + toward * x * view.Half, atY = view.MidY + y * view.Half;
            Spot one = Pattern(view, atX, atY);
            if (one == null || one.Apart > 2.5) continue;
            // It must not look the same right beside it.
            double beside = 0, spread = 0, mean = 0;
            foreach (double value in one.Near) mean += value / one.Near.Length;
            foreach (double value in one.Near) spread += Math.Abs(value - mean) / one.Near.Length;
            foreach (int by in new[] { -18, -12, -8, 8, 12, 18 }) beside = Math.Max(beside, Alike(view.Gray, view.Wide, view.High, atX + by, atY, one.Apart, one.Near, Across, Down));
            double worth = (1 - beside) * Math.Min(20, spread);
            if (worth > most) { most = worth; best = one; }
        }
        return best;
    }

    private void Note(Spot spot, double shown, View view)
    {
        if (spot.Score < 0.75) return;
        // Many pictures of a view that stands still are only one piece of news.
        int same = 0;
        double turned = Then(shown - lag).X;
        for (int i = samples.Count - 1; i >= 0 && i >= samples.Count - 8; i--) if (samples[i].Group == spot.Id && Then(samples[i].At - lag).X == turned) same++;
        if (same >= 2) return;
        samples.Add(new Sample { Group = spot.Id, At = shown, X = (spot.X - view.MidX) / view.Half });
        if (samples.Count > 90) samples.RemoveRange(0, 20);
    }

    // The speed of the mouse, the delay, and the width of the view that explain best how places went over the picture while it turned.
    // A place at the side goes faster over the picture than one in the middle, and that tells how wide the view is.
    private void Fit(bool ends = false)
    {
        if (samples.Count - fitted < (ends ? 1 : 5) || samples.Count < 9 || rate == 0) return;
        fitted = samples.Count;
        var spans = new Dictionary<int, double[]>();
        foreach (Sample one in samples) { double[] span; if (!spans.TryGetValue(one.Group, out span)) spans[one.Group] = new[] { one.X, one.X }; else { span[0] = Math.Min(span[0], one.X); span[1] = Math.Max(span[1], one.X); } }
        double largest = 0;
        foreach (double[] span in spans.Values) largest = Math.Max(largest, span[1] - span[0]);
        if (largest < 0.12) return;
        int count = samples.Count;
        // In the middle of a turn the times count for more than the places, so a surprising answer has to wait until it stands still.
        double usual = ends || speedX == 0 ? Math.Max(0.7, largest * 1.5) : 0.35 + largest * 0.7;
        double least = 1e18, bestRate = 0, bestLag = 0, bestWide = 0;
        var turned = new double[count]; var weight = new double[count];
        for (double late = 4; late <= 220; late += 6)
        {
            for (int i = 0; i < count; i++)
            {
                turned[i] = Then(samples[i].At - late).X;
                // During a quick turn a few milliseconds are a long way.
                double unsure = 0.004 + 0.4 * Math.Abs((Then(samples[i].At - late + 9).X - Then(samples[i].At - late - 9).X) * rate);
                weight[i] = 1 / (unsure * unsure);
            }
            for (double f = 0.45; f < 2.6; f *= 1.07)
            {
                double up = 0, below = 0, all = 0;
                foreach (int group in spans.Keys)
                {
                    double w = 0, x = 0, y = 0, xx = 0, xy = 0, yy = 0;
                    for (int i = 0; i < count; i++) if (samples[i].Group == group) { double a = Math.Atan(samples[i].X / f), v = weight[i]; w += v; x += v * turned[i]; y += v * a; xx += v * turned[i] * turned[i]; xy += v * turned[i] * a; yy += v * a * a; }
                    up += xy - x * y / w; below += xx - x * x / w; all += yy - y * y / w;
                }
                if (below <= 0) continue;
                double off = all - up * up / below, unusual = Math.Log(f / expectedWide) / usual;
                off += unusual * unusual + (late - lag) * (late - lag) / 1600;
                if (off < least) { least = off; bestRate = -up / below; bestLag = late; bestWide = f; }
            }
        }
        if (bestRate == 0 || least > count * 2.5) return;
        double changed = bestRate / rate;
        if (rateY != 0) rateY *= Math.Abs(changed);
        rate = bestRate; lag = bestLag; wide = bestWide; sure = true; wideSure |= largest > 0.45;
        foreach (Spot spot in spots) if (spot != null && spot.Found > 0 && last != null) spot.AngleX = AngleOf((spot.X - last.MidX) / last.Half);
    }

    public void Look(View view, double shown)
    {
        last = view;
        looks++;
        Turned then = Then(shown - lag);
        Step step = at < steps.Count ? steps[at] : null;
        if (camera)
        {
            for (int i = at; i < spots.Length && i < at + 4; i++)
            {
                Spot spot = spots[i];
                if (spot == null || i > at && (looks + i) % 3 != 0 || i == at && (passed || gaveUp && looks % 3 != 0)) continue;
                // A whole search is slow, so a later place that is out of sight is only searched when its turn comes.
                if (i > at && spot.Found > 0 && shown - spot.SeenAt > 500) continue;
                if (spot.Found == 0 && spot.Count++ > (i > at ? 3 : 12)) continue;
                bool seen = Follow(view, spot, then, shown);
                if (i == at && seen && begun)
                {
                    // Something alike far away from the way it goes is another thing.
                    if (gaveUp && Math.Abs(spot.AngleX) > 0.35) { spot.SeenAt = -1e9; continue; }
                    gaveUp = false;
                    Measured(spot);
                }
                if (seen && !going && rate != 0 && shown > stoodAt) Note(spot, shown, view);
            }
            // A picture shows late that the walking has ended, and what still passes by would be taken for a turn.
            bool turning = step != null && begun && !going && shown > stoodAt && (step.Turn != 0 || step.Toward);
            if (!turning || sure && samples.Count > 60 && step.Turn == 0) marks.Clear();
            else
            {
                int toward = (goalX - sentX) * (rate == 0 ? 1 : rate) >= 0 ? 1 : -1;
                for (int i = marks.Count - 1; i >= 0; i--)
                {
                    if (!Follow(view, marks[i], then, shown)) { if (shown - marks[i].SeenAt > 120) marks.RemoveAt(i); continue; }
                    if (rate != 0) Note(marks[i], shown, view);
                    if (Math.Abs(marks[i].X - view.MidX) > view.Half * 0.85) marks.RemoveAt(i);
                }
                while (marks.Count < 2)
                {
                    Spot mark = MarkIn(view, marks.Count == 0 && rate == 0 ? 0 : toward, marks.Count == 1 && rate != 0 ? 0 : 0.5);
                    if (mark == null) break;
                    mark.AngleX = AngleOf((mark.X - view.MidX) / view.Half); mark.AngleY = AngleOf((mark.X - view.MidX) / view.Half, (mark.Y - view.MidY) / view.Half);
                    mark.FromX = then.X; mark.FromY = then.Y; mark.SeenAt = shown; mark.Found = 1; mark.Score = 1;
                    marks.Add(mark);
                    if (rate != 0) Note(mark, shown, view);
                }
            }
            if (!going) Fit();
            // A turn by degrees is only as good as what is known about the mouse, and that gets better while it turns.
            if (begun) Around(step);
        }
        Compare(view, shown);
    }

    // Whether the mouse moves the view up and down as it does to the side, the other way round, or not at all
    private void Measured(Spot spot)
    {
        if (rateY == 0) return;
        if (!checking) { checking = true; checkY = spot.FromY; checkAngle = spot.AngleY; return; }
        double expected = (spot.FromY - checkY) * rateY;
        if (Math.Abs(expected) < 0.07 || going) return;
        double part = (checkAngle - spot.AngleY) / expected;
        if (part > 0.3 && part < 3) rateY *= part; else if (part < -0.3 && part > -3) { rateY = -rateY; spot.FromY = Then(1e18).Y; } else { rateY = 0; deafY = true; speedY = 0; }
        checkY = spot.FromY; checkAngle = spot.AngleY;
    }

    // ---- Whether it gets on ----

    private void Compare(View view, double shown)
    {
        var points = new byte[Columns * Rows];
        for (int y = 0, i = 0; y < Rows; y++)
        {
            int top = y * view.High2 / Rows, bottom = Math.Max(top + 1, (y + 1) * view.High2 / Rows);
            for (int x = 0; x < Columns; x++, i++)
            {
                int left = x * view.Wide2 / Columns, right = Math.Max(left + 1, (x + 1) * view.Wide2 / Columns), sum = 0;
                for (int b = top; b < bottom && b < view.High2; b++) for (int a = left; a < right; a++) sum += view.Gray2[b * view.Wide2 + a];
                points[i] = (byte)(sum / ((bottom - top) * (right - left)));
            }
        }
        double passedBy = lookedAt < 0 ? 0 : Math.Min(200, shown - lookedAt);
        Small recent = null;
        for (int i = past.Count - 1; i >= 0; i--) if (shown - past[i].At >= 90) { recent = past[i]; break; }
        bool any = false, much = false;
        if (recent != null) { int count = 0; for (int i = 0; i < points.Length; i++) if (Math.Abs(points[i] - recent.Points[i]) > 3) count++; any = count > 0; much = count > points.Length * 0.01; }
        if (any && going) everChanged = true;
        double turned = Then(shown - lag).X * rate;
        bool? still = null;
        if (going && at < steps.Count && steps[at].Goes)
        {
            if (!camera) still = StandsBeside(view, shown, points);
            else foreach (Small one in past)
            {
                // After a jump at a wall the picture is again what it was before, so one that looked like this is enough.
                if (one.At < since || shown - one.At < 300 || shown - one.At > 1200 || Math.Abs(one.X - turned) > 0.012) continue;
                still = Same(one.Points, points);
                if (still == true) break;
            }
        }
        // For as long as most pictures say so
        bool hops = camera && going && at < steps.Count && steps[at].JumpAgain;
        // Who jumps at a wall again and again sees the same picture only for a moment in each jump, and who gets on never does.
        if (still == true) stillFor += (hops ? 4 : 1) * passedBy; else if (still == false) stillFor = Math.Max(0, stillFor - (hops ? 0.3 : 1.5) * passedBy);
        if (going) { wholeTime += passedBy; if (camera ? much : still == false || still == null && any) movedTime += passedBy; }
        past.Add(new Small { At = shown, X = turned, Points = points });
        while (past[0].At < shown - 1300) past.RemoveAt(0);
        lookedAt = shown;
    }

    // In parts of the picture, because a hand with a weapon moves in the middle while the rest stands still. Parts without anything in them say nothing.
    private static bool? Same(byte[] one, byte[] other)
    {
        int told = 0, changed = 0;
        for (int top = 0; top < Rows; top += 6) for (int left = 0; left < Columns; left += 8)
        {
            int low = 255, high = 0, sum = 0;
            for (int y = top; y < top + 6; y++) for (int x = left; x < left + 8; x++) { int value = other[y * Columns + x]; low = Math.Min(low, value); high = Math.Max(high, value); sum += Math.Abs(value - one[y * Columns + x]); }
            bool differs = sum > 48 * 2.5;
            if (high - low < 10 && !differs) continue;
            told++;
            if (differs) changed++;
        }
        return told < 3 ? (bool?)null : changed < told * 0.2;
    }

    // From the side, a figure is small and the rest may stand still. It gets on when what changes wanders the way it should go, or everything scrolls.
    private bool? StandsBeside(View view, double shown, byte[] points)
    {
        if (compared == null || shown - comparedAt > 400) { compared = view; comparedAt = shown; return null; }
        if (shown - comparedAt >= 90)
        {
            double x = 0, y = 0; int count = 0;
            for (int i = 0; i < view.Gray.Length && i < compared.Gray.Length; i++) if (Math.Abs(view.Gray[i] - compared.Gray[i]) > 14) { count++; x += i % view.Wide; y += i / view.Wide; }
            changes.Add(new Change { At = shown, X = count == 0 ? -1 : x / count, Y = count == 0 ? -1 : y / count, Count = count });
            compared = view; comparedAt = shown;
            if (changes.Count > 40) changes.RemoveAt(0);
        }
        Step step = steps[at];
        Small before = null;
        foreach (Small one in past) if (one.At >= since && shown - one.At >= 300 && shown - one.At < 500) { before = one; break; }
        if (before == null) return null;
        if (Same(before.Points, points) == false) return false;
        bool across = step.Left != step.Right;
        int way = across ? step.Right ? 1 : -1 : step.Forward ? -1 : 1, early = 0, late = 0;
        double first = 0, second = 0;
        foreach (Change one in changes)
        {
            if (one.Count == 0 || one.At < since + 90 || shown - one.At > 520) continue;
            double place = across ? one.X : one.Y;
            if (shown - one.At > 260) { early++; first += place; } else { late++; second += place; }
        }
        return early == 0 && late == 0 ? true : early == 0 || late == 0 ? (bool?)null : (second / late - first / early) * way < view.Half * 0.012;
    }

    // ---- What to do now ----

    private void Begin(double now)
    {
        Step step = steps[at];
        bool went = going, walked = going;
        turnRate = 0;
        begun = true; going = false; passed = gaveUp = settledY = everChanged = checking = false; freeing = 0; freedAt = -1e9; begunAt = since = now; jumpAt = -1e9; stillFor = 0;
        startX = sentX; probeId = 0; marks.Clear();
        // What was still to turn belongs to the way before. Where something comes to be kept in the middle, that place counts.
        baseX = step.Toward ? sentX : goalX; goalX = baseX; goalY = sentY; firstAngle = 0;
        Around(step);
        if (step.Toward)
        {
            if (spots[at] == null) gaveUp = true;
            else { spots[at].WantedAt = now; firstAngle = Math.Abs(spots[at].AngleX - (sentX - spots[at].FromX) * rate); }
        }
        // The next keys follow at once, but only when it is known how to turn. Measuring that needs a view that stands still.
        // A wide turn by degrees would end beside the way when it is not known how wide the view is, so that one is made standing, except between jumps.
        if (went && Math.Abs(step.Turn) > 45 && !step.Toward && !wideSure && !step.JumpOnce && !step.JumpAgain) went = false;
        if (walked && (!went || !step.Acts)) stoodAt = now + lag + 90;
        if (step.Acts && (went && (rate != 0 || step.Turn == 0 && !step.Toward) || step.Turn == 0 && !step.Toward)) Go(now);
    }

    // Where a turn by degrees ends. What is measured on the way may correct it, but never so far that the view spins.
    private void Around(Step step)
    {
        if (rate == 0 || step.Turn == 0 || step.Toward) return;
        if (turnRate == 0) turnRate = rate;
        goalX = baseX + step.Turn * Degree / (Math.Sign(turnRate) * Math.Max(Math.Abs(turnRate) * 0.6, Math.Abs(rate)));
    }

    private void Go(double now) { if (!going && rate != 0 && Math.Abs(speedX) < 0.3) Fit(true); going = true; goAt = since = now; stillFor = 0; changes.Clear(); marks.Clear(); everChanged = false; }

    private void Finish(bool done, bool stuck, double now, string end)
    {
        Done.Add(new Told { Done = done, Stuck = stuck, Lost = Lost, Freed = freeing > 0 && !stuck && done, Time = now - begunAt });
        at++; begun = false;
        if (at >= steps.Count) Ended = end ?? "done"; else if (end != null) Ended = end;
    }

    // Something from outside ends it, and the step that it was in is told as it is.
    public void Stop(string why, double now) { if (Ended != null) return; if (begun) Finish(false, false, now, why); Ended = why; }

    // The hands rested for so long. The time of the step does not go on meanwhile.
    public void Rested(double time, double now)
    {
        begunAt += time; goAt += time; jumpAt += time; freedAt += time; since = now; stillFor = 0; decidedAt = now; speedX = speedY = 0; probeAt = -1; past.Clear(); changes.Clear(); compared = null; lookedAt = -1e9;
    }

    public Act Decide(double now)
    {
        var act = new Act();
        if (Ended != null) return act;
        if (!begun) Begin(now);
        double passedBy = decidedAt < 0 ? 0 : Math.Min(30, now - decidedAt);
        decidedAt = now;
        Step step = steps[at];
        bool turns = step.Turn != 0 && !step.Toward || step.Toward;
        if (camera && turns && !passed)
        {
            if (step.Toward && spots[at] != null) Aim(step, spots[at], now);
            // Where to turn is only worked out with the next look at what was measured.
            if (rate == 0 && !gaveUp) { Probe(step, now, ref act); return act; }
            if (step.Toward && !gaveUp && spots[at] != null && spots[at].Found == 0) { }
            else Steer(passedBy, ref act);
        }
        else if (camera && rate != 0) Steer(passedBy, ref act);
        double left = (goalX - sentX) * rate, leftY = (goalY - sentY) * rateY;
        // Until the place was found there is nothing to face yet.
        bool waits = turns && !gaveUp && (rate == 0 || step.Toward && spots[at].Found == 0), faces = !waits && (!turns || Math.Abs(left) < 0.09 && Math.Abs(leftY) < 0.15), late = now - begunAt > 5000;
        // The very first turn tells how wide the view is, and later turns by degrees need that. So its end is waited for, until it shows.
        if (faces && turns && !gaveUp && !sure && !going && now - begunAt < 1800 && Math.Abs(sentX - startX) * Math.Abs(rate) > 0.12)
            faces = Math.Abs(left) < 0.012 && this.turns.Count > 0 && now - this.turns[this.turns.Count - 1].At > lag + 50;
        if (!step.Acts)
        {
            bool turned = turns && !waits && Math.Abs(left) < 0.012 && Math.Abs(leftY) < 0.03 && Math.Abs(speedX) < 0.1;
            if (turned && (gaveUp || sure || now - begunAt > 400) || now - begunAt >= (turns ? Math.Max(step.Time, 5000) : step.Time)) Finish(!turns || turned && !gaveUp, false, now, null);
            return act;
        }
        if (!going && (faces || late)) Go(now);
        if (!going) return act;
        if (step.Until == Until.Near && passed) { Finish(true, false, now, null); return act; }
        if (now - goAt >= step.Time) { Finish(step.Until == Until.Time, false, now, step.Until == Until.Time ? null : "time"); return act; }
        act.Forward = step.Forward; act.Back = step.Back; act.Left = step.Left; act.Right = step.Right; act.Press = step.Press;
        if (step.JumpAgain && now - jumpAt > 170) jumpAt = now;
        else if (step.JumpOnce && jumpAt < goAt) jumpAt = now;
        if (stillFor >= StuckAfter - 300 && now - since >= StuckAfter)
        {
            if (step.Until == Until.Stuck) { Finish(true, true, now, null); return new Act(); }
            if (freeing == 0 && !jumps) { freeing = 1; everChanged = false; }
            if (freeing == 2)
            {
                // Nothing at all changed, whatever was pressed: that is no wall.
                Finish(false, everChanged, now, everChanged ? "stuck" : "the picture stands still, as when the game is paused or does not take these keys");
                return new Act();
            }
            if (freeing == 0) jumpAt = now; else { freedAt = now; side = Math.Abs(left) > 0.02 ? Math.Sign(left) : 1; }
            if (freeing == 0) everChanged = false;
            freeing++; since = now + (freeing == 2 ? 350 : 0); stillFor = 0;
        }
        act.Jump = now - jumpAt < 90;
        if (now - freedAt < 350)
        {
            bool along = step.Forward || step.Back;
            if (camera && along && sideways) { act.Left = side < 0; act.Right = side > 0; }
            else if (!along && upright && (camera || !jumps)) act.Forward = true;
            // From the side there is only a run-up.
            else { act.Forward = step.Back; act.Back = step.Forward; act.Left = step.Right; act.Right = step.Left; }
        }
        else if (!camera && jumps && now - freedAt < 700) act.Jump = now - freedAt > 430 && now - freedAt < 620;
        return act;
    }

    private void Aim(Step step, Spot spot, double now)
    {
        bool seen = spot.Found > 0 && now - spot.SeenAt < 400 + lag || spot.Found == 0 && now - spot.WantedAt < 450;
        if (going && spot.Found > 0)
        {
            double y = last == null ? 0 : (spot.Y - last.MidY) / (last.High / 2.0), x = last == null ? 0 : Math.Abs(spot.X - last.MidX) / last.Half;
            // Right before it, a hand's breadth beside it is a wide angle. It goes on straight then.
            if (spot.Grown > 2.6 || spot.Grown > 1.25 && (y > 0.72 || y < -0.8 || x > 0.8) || y > 0.8 && now - goAt > 300) { passed = true; return; }
        }
        // In the middle of a quick turn no picture is clear.
        if (!seen && Math.Abs(speedX) < 0.6) gaveUp = true;
        // Lost: the heading stays. A turn toward where it was last seen is still finished, and that is never more than what was in the picture.
        if (gaveUp || spot.Found == 0 || rate == 0) return;
        if (firstAngle == 0) firstAngle = Math.Abs(spot.AngleX);
        double most = (firstAngle + 0.6) / Math.Abs(rate), to = spot.FromX + spot.AngleX / rate;
        goalX = Math.Max(startX - most, Math.Min(startX + most, to));
        if (rateY == 0 && !deafY && Math.Abs(spot.AngleY) > Level) rateY = Math.Abs(rate);
        if (rateY == 0 || settledY) return;
        // Who walks needs to see the way, so a place on the ground only has to come near the middle.
        double up = spot.AngleY;
        if (step.Goes) up -= Math.Max(-Level, Math.Min(Level, up));
        goalY = spot.FromY + up / rateY;
        if (going && Math.Abs((goalY - sentY) * rateY) < 0.02) settledY = true;
    }

    // Even turns: they begin and end softly, like those of a hand.
    private void Steer(double passedBy, ref Act act)
    {
        if (rate == 0) return;
        double most = going ? 3.5 : sure ? 5 : 2.2;
        act.Dx = Part(goalX - sentX, rate, most, passedBy, ref speedX, ref restX);
        if (rateY != 0) act.Dy = Part(goalY - sentY, rateY, Math.Min(most, 2.5), passedBy, ref speedY, ref restY);
        Sent(act);
    }

    private static int Part(double steps, double rate, double most, double passedBy, ref double speed, ref double rest)
    {
        double left = steps * rate, wanted = Math.Abs(left) < 0.003 ? 0 : Math.Sign(left) * Math.Min(most, Math.Min(Math.Abs(left) * 11, Math.Sqrt(2 * 22 * Math.Abs(left)))), change = 32 * passedBy / 1000;
        speed = Math.Abs(wanted) < Math.Abs(speed) && Math.Sign(wanted) == Math.Sign(speed) ? wanted : Math.Max(speed - change, Math.Min(speed + change, wanted));
        double exact = speed * passedBy / 1000 / rate + rest;
        int whole = (int)Math.Truncate(exact);
        if (wanted == 0) { rest = 0; return speed == 0 ? 0 : whole; }
        // One step of a fast mouse can be more than what is left.
        if (Math.Abs(steps) < 0.5) { rest = 0; speed = 0; return 0; }
        rest = exact - whole;
        return whole;
    }

    private void Sent(Act act)
    {
        if (act.Dx == 0 && act.Dy == 0) return;
        sentX += act.Dx; sentY += act.Dy;
        turns.Add(new Turned { At = decidedAt, X = sentX, Y = sentY });
        if (turns.Count > 3000) turns.RemoveRange(0, 1000);
    }

    // The first small turn shows how fast the mouse turns the view. It gets larger until something moves.
    private void Probe(Step step, double now, ref Act act)
    {
        Spot by = step.Toward ? spots[at] : marks.Count > 0 ? marks[0] : null;
        if (by == null || by.Found < (step.Toward ? 2 : 1))
        {
            if (!step.Toward && now - begunAt > 1500) Ended = EndTurn(now, "there is nothing in the picture to turn by");
            return;
        }
        if (last == null) return;
        if (probeId != by.Id) { probeId = by.Id; probeX = by.X; probeY = by.Y; probeFromX = sentX; probeFromY = sentY; probeStep = 6; probeAt = -1; seenShift = -1; }
        double movedX = by.X - probeX, movedY = by.Y - probeY;
        if (probeAt < 0 || seenShift < 0 && now - probeAt > 170 && Math.Abs(movedX) < 2)
        {
            if (Math.Abs(sentX - probeFromX) > 4000) { Ended = EndTurn(now, "the view does not follow the mouse"); return; }
            double angle = step.Toward ? by.AngleX : step.Turn;
            act.Dx = (int)probeStep * (angle < 0 ? -1 : 1);
            if (step.Toward && Math.Abs(by.AngleY) > Level) act.Dy = (int)probeStep * (by.AngleY < 0 ? -1 : 1);
            probeStep *= 1.8; probeAt = now;
            Sent(act);
            return;
        }
        if (Math.Abs(movedX) < 2) return;
        if (seenShift < 0) { seenShift = by.SeenAt; shiftX = movedX; lag = Math.Max(5, Math.Min(220, by.SeenAt - probeAt)); return; }
        // It counts once the picture has come to rest.
        if (Math.Abs(movedX - shiftX) > 0.5) { shiftX = movedX; seenShift = by.SeenAt; return; }
        if (by.SeenAt - seenShift < 45) return;
        double before = AngleOf((probeX - last.MidX) / last.Half), after = AngleOf((by.X - last.MidX) / last.Half);
        rate = (before - after) / (sentX - probeFromX);
        if (sentY != probeFromY && Math.Abs(movedY) > 1.5) rateY = -Math.Atan(movedY / last.Half / wide) / (sentY - probeFromY);
        foreach (Spot one in spots) if (one != null) { one.FromX = sentX; one.FromY = sentY; }
        foreach (Spot one in marks) { one.FromX = sentX; one.FromY = sentY; }
        Around(step);
    }

    private string EndTurn(double now, string why) { Finish(false, false, now, why); return why; }
}

internal static partial class Desktop
{
    private static readonly string[] RouteWays = { "forward", "back", "left", "right" };

    private static bool Wants(Dictionary<string, object> request, string name) { return request.ContainsKey(name) && request[name] != null; }

    private static List<Route.Step> StepsOf(Dictionary<string, object> request, Rectangle bounds, Point middle, double half, bool camera, Dictionary<string, List<ushort>> keys, List<List<ushort>> pressed)
    {
        var steps = new List<Route.Step>();
        foreach (object one in (System.Collections.IEnumerable)request["steps"])
        {
            var source = (Dictionary<string, object>)one;
            string number = "Step " + (steps.Count + 1);
            var step = new Route.Step { Time = Math.Max(50, Math.Min(8000, Number(source, "ms"))) };
            if (camera && Wants(source, "toX") && Wants(source, "toY"))
            {
                Point place = PointAt(bounds, source, "toX", "toY");
                step.Toward = true; step.PlaceX = (place.X - middle.X) / half; step.PlaceY = (place.Y - middle.Y) / half;
            }
            else if (camera) step.Turn = Math.Max(-360, Math.Min(360, Number(source, "turn")));
            if (!camera && (Wants(source, "toX") || Number(source, "turn") != 0)) throw new InvalidOperationException(number + " turns the view, but only a view that the mouse turns can do that. Nothing was performed.");
            if (Wants(source, "go")) foreach (object way in (System.Collections.IEnumerable)source["go"])
            {
                int at = Array.IndexOf(RouteWays, (string)way);
                if (at < 0) throw new InvalidOperationException(number + " has an unknown direction. Nothing was performed.");
                if (keys[RouteWays[at]].Count == 0) throw new InvalidOperationException(number + " needs a key for " + way + ". Nothing was performed.");
                if (at == 0) step.Forward = true; else if (at == 1) step.Back = true; else if (at == 2) step.Left = true; else step.Right = true;
            }
            string jump = Wants(source, "jump") ? (string)source["jump"] : null, until = Wants(source, "until") ? (string)source["until"] : null;
            if (jump != null && keys["jump"].Count == 0) throw new InvalidOperationException(number + " needs a key for jump. Nothing was performed.");
            step.JumpOnce = jump == "once"; step.JumpAgain = jump == "repeat";
            step.Until = until == "near" ? Route.Until.Near : until == "stuck" ? Route.Until.Stuck : Route.Until.Time;
            if (step.Until == Route.Until.Near && !step.Toward) throw new InvalidOperationException(number + " ends near a place, so it needs toX and toY. Nothing was performed.");
            if (step.Until != Route.Until.Time && !step.Goes) throw new InvalidOperationException(number + " ends " + until + ", so it has to go somewhere. Nothing was performed.");
            pressed.Add(KeysOf(source, "press"));
            step.Press = pressed[pressed.Count - 1].Count > 0;
            steps.Add(step);
        }
        if (steps.Count < 1 || steps.Count > 12) throw new InvalidOperationException("A route has 1 to 12 steps. Nothing was performed.");
        return steps;
    }

    // The picture as gray points, each the mean of a small square. Every second row is enough.
    private static Route.View GrayView(Bitmap image, int step, double half, double midX, double midY)
    {
        int wide = image.Width / step, high = image.Height / step, skip = step >= 4 ? 2 : 1, rows = (step + skip - 1) / skip;
        var gray = new byte[wide * high];
        var line = new int[image.Width];
        var sums = new int[wide];
        BitmapData data = image.LockBits(new Rectangle(Point.Empty, image.Size), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
        try
        {
            for (int y = 0; y < high; y++)
            {
                Array.Clear(sums, 0, wide);
                for (int row = 0; row < step; row += skip)
                {
                    Marshal.Copy(new IntPtr(data.Scan0.ToInt64() + (long)(y * step + row) * data.Stride), line, 0, line.Length);
                    for (int x = 0, at = 0; x < wide; x++) for (int i = 0; i < step; i++, at++) { int value = line[at]; sums[x] += (value >> 16 & 255) * 77 + (value >> 8 & 255) * 150 + (value & 255) * 29; }
                }
                for (int x = 0; x < wide; x++) gray[y * wide + x] = (byte)(sums[x] / (rows * step) >> 8);
            }
        }
        finally { image.UnlockBits(data); }
        return new Route.View(gray, wide, half / step, midX / step - 0.5, midY / step - 0.5);
    }

    private static void HoldKeys(Dictionary<ushort, Rule> held, HashSet<ushort> wanted)
    {
        // First down and then up, so that nothing stops between two steps.
        foreach (ushort key in wanted) { Rule rule; if (!held.TryGetValue(key, out rule)) { rule = new Rule { Stays = true }; rule.Keys.Add(key); held[key] = rule; } if (!rule.Down) Push(rule, true); }
        foreach (var one in held) if (one.Value.Down && !wanted.Contains(one.Key)) Push(one.Value, false);
    }

    private static object WalkRoute(Dictionary<string, object> request)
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
        Rectangle area = Rectangle.Intersect(bounds, new Rectangle(corner.X, corner.Y, inner.right, inner.bottom));
        if (area.Width < 160 || area.Height < 100) throw new InvalidOperationException("The game is not on this display.");
        var middle = new Point(corner.X + inner.right / 2, corner.Y + inner.bottom / 2);
        double half = inner.right / 2.0;
        bool camera = (string)request["how"] == "camera";
        var given = (Dictionary<string, object>)request["keys"];
        var keys = new Dictionary<string, List<ushort>> { { "forward", KeysOf(given, "up") }, { "back", KeysOf(given, "down") }, { "left", KeysOf(given, "left") }, { "right", KeysOf(given, "right") }, { "jump", KeysOf(given, "jump") } };
        var pressed = new List<List<ushort>>();
        List<Route.Step> steps = StepsOf(request, bounds, middle, half, camera, keys, pressed);
        // In another size of the window the same turn moves the picture as much further as it is higher.
        var view = Wants(request, "view") ? (Dictionary<string, object>)request["view"] : new Dictionary<string, object>();
        double was = Number(view, "height"), width = Number(view, "width"), by = was > 0 ? inner.bottom / was : 1;
        var route = new Route(steps, camera, keys["jump"].Count > 0, keys["left"].Count > 0 && keys["right"].Count > 0, keys["forward"].Count > 0,
            half, Number(view, "x") * by, Number(view, "y") * by, Number(view, "lag"), Number(view, "wide") * (width > 0 ? by * width / inner.right : 1));
        int grain = Math.Max(1, (int)Math.Round(inner.right / 320.0));
        double midX = middle.X - area.X, midY = middle.Y - area.Y, lookedAt = -1e9, shownLast = -1, restedFrom = -1, placeAt = Instant;
        var still = new Whereabouts(new Rectangle(corner.X, corner.Y, inner.right, inner.bottom));
        var held = new Dictionary<ushort, Rule>();
        var referee = new Referee();
        long away = 0, filmed = -1000, frames = 0;
        Game now = null;
        timeBeginPeriod(1);
        var image = new Bitmap(area.Width, area.Height, PixelFormat.Format32bppRgb);
        Graphics reader = Graphics.FromImage(image);
        try
        {
            // The places are where the AI saw them, which is not always where they are by now.
            if (Wants(request, "picture")) FromPicture(request, bounds, area, image); else Grab(reader, image, area.Location, area.Size);
            route.Learn(GrayView(image, grain, half, midX, midY));
            now = game = new Game { Rules = new List<Rule>(), Bounds = bounds, Window = window, Began = Clock.ElapsedMilliseconds };
            now.Tell = referee.Tell;
            now.Say = delegate { return new { seconds = Math.Round((Clock.ElapsedMilliseconds - now.Began) / 1000.0, 1), step = route.At + 1, of = steps.Count, lost = route.Lost, moved = Math.Round(route.Moved, 2), looksPerSecond = (int)Math.Round(frames * 1000.0 / Math.Max(1, Clock.ElapsedMilliseconds - now.Began)) }; };
            while (route.Ended == null)
            {
                if (now.Quit != null) { route.Stop(now.Quit, Instant); break; }
                if (Rests(now, ref version, ref away))
                {
                    foreach (Rule rule in held.Values) Drop(rule);
                    // Whoever moved the mouse or walked is somewhere else now, and the rest of the way begins at another place. A pause changes nothing.
                    if (!resting && UserHasIt()) { route.Stop("the user took over", Instant); break; }
                    if (restedFrom < 0) restedFrom = Instant;
                    referee.Skip(Instant);
                    Monitor.Wait(Queue, 40);
                    continue;
                }
                try
                {
                    CheckControl(version);
                    if (GetForegroundWindow() != window) { route.Stop("another window came forward", Instant); break; }
                    double time = Instant, shown;
                    if (time - placeAt > 200)
                    {
                        placeAt = time;
                        // A window that was moved takes its picture along. In another size, every turn and every place is another one.
                        Point went;
                        if (!still.Look(window, area, time, out went)) { route.Stop(OtherSize, Instant); break; }
                        area.Offset(went);
                    }
                    if (still.Other)
                    {
                        foreach (Rule rule in held.Values) Drop(rule);
                        if (restedFrom < 0) restedFrom = time;
                        Monitor.Wait(Queue, 40);
                        continue;
                    }
                    if (restedFrom >= 0) { route.Rested(time - restedFrom, time); restedFrom = -1; }
                    // A picture that stands still is news too: it may be a wall.
                    if (time - lookedAt >= 6 && Fresh(area, shownLast, out shown) || time - lookedAt > 100 && (shown = time) > 0)
                    {
                        lookedAt = time; shownLast = shown;
                        Grab(reader, image, area.Location, area.Size);
                        route.Look(GrayView(image, grain, half, midX, midY), shown);
                        now.Checks = ++frames;
                        if (Clock.ElapsedMilliseconds - filmed > 350) { filmed = Clock.ElapsedMilliseconds; Remember(now, image, filmed); }
                    }
                    // A replay or a menu: what comes after it is no longer this way.
                    referee.Judge(Instant, camera ? (bool?)CursorShown() : null, false, 0, false);
                    if (referee.Hold != null) { route.Stop("the round stopped: " + referee.Hold, Instant); break; }
                    int step = route.At;
                    Route.Act act = route.Decide(Instant);
                    // The keys of this step, or those of the next one right after it
                    if (route.Ended == null && !Equals(step, route.At)) { step = route.At; Route.Act next = route.Decide(Instant); next.Dx += act.Dx; next.Dy += act.Dy; act = next; }
                    if (route.Ended != null) break;
                    var wanted = new HashSet<ushort>();
                    if (act.Forward) wanted.UnionWith(keys["forward"]);
                    if (act.Back) wanted.UnionWith(keys["back"]);
                    if (act.Left) wanted.UnionWith(keys["left"]);
                    if (act.Right) wanted.UnionWith(keys["right"]);
                    if (act.Jump) wanted.UnionWith(keys["jump"]);
                    if (act.Press) wanted.UnionWith(pressed[step]);
                    HoldKeys(held, wanted);
                    if (act.Dx != 0 || act.Dy != 0) Send(Mouse(act.Dx, act.Dy, 0, 1));
                }
                // The user took over in the middle of it, or the task went on under a new number.
                catch (InvalidOperationException) { if (!armed || !UserHasIt() && (version == generation || carried != generation)) throw; continue; }
                Monitor.Wait(Queue, 2);
            }
        }
        finally
        {
            if (now != null) { game = null; ClearMoments(now); }
            reader.Dispose();
            image.Dispose();
            timeEndPeriod(1);
            foreach (Rule rule in held.Values) Drop(rule);
        }
        var told = new List<object>();
        foreach (Route.Told one in route.Done) told.Add(new { done = one.Done, stuck = one.Stuck, lost = one.Lost, freed = one.Freed ? (bool?)true : null, ms = (int)Math.Round(one.Time) });
        return new { ended = route.Ended, steps = told, moved = Math.Round(route.Moved, 2),
            view = camera && route.Knows ? new { x = route.GainX(half), y = route.GainY(half), lag = route.Lag, wide = route.Wide, width = inner.right, height = inner.bottom } : null };
    }
}
