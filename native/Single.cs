using System;
using System.Collections.Generic;
using System.Drawing;

// Reads single words that the reader of Windows misses in a whole picture: very short ones, large ones, and letters with an edge around
// them over a busy picture. Groups of shapes that look like letters are cut out, made equally large, and put on a clean sheet several
// times side by side, because a lone “OK” is not taken for text. This takes longer, so it is only done when something was not found.
internal static partial class Desktop
{
    private static partial class Reader
    {
        private sealed class Shape { public int Left, Top, Right, Bottom, Count, Mark; public int High { get { return Bottom - Top + 1; } } public int Wide { get { return Right - Left + 1; } } }
        private sealed class Cutout { public List<Shape> Shapes = new List<Shape>(); public Rectangle Box; public int Mask; public Point At; public Size Size; public double Scale; public double[][] Lefts; }

        private const int Tall = 44, Times = 3, Gap = 34, Sheet = 2400, Most = 150;

        public static List<Line> Single(int[] points, int width, int height)
        {
            byte[] most = Values(points, 0), least = Values(points, 2);
            int reach = Math.Max(6, height / 20);
            var masks = new Func<bool[]>[]
            {
                // Lighter or darker than what is around, and what is enclosed by a dark or a light edge
                delegate { return Where(Outstanding(points, width, height, 0, 150, reach), 0, 127); }, delegate { return Where(Outstanding(points, width, height, 3, 120, reach), 0, 127); },
                delegate { return Where(most, 96, 255); }, delegate { return Where(least, 0, 150); }, delegate { return Where(least, 170, 255); },
                delegate { return Where(Outstanding(points, width, height, 1, 90, reach), 0, 127); },
            };
            var marks = new int[masks.Length][];
            var found = new List<Cutout>[masks.Length];
            System.Threading.Tasks.Parallel.For(0, masks.Length, delegate(int i) { found[i] = Words(Shapes(masks[i](), width, height, out marks[i]), i, width); });
            var read = new List<Line>[masks.Length];
            System.Threading.Tasks.Parallel.For(0, masks.Length, delegate(int i) { read[i] = found[i].Count == 0 ? new List<Line>() : OfSheet(found[i], marks[i], width, i % Engines.Length); });
            var all = new List<Line>();
            foreach (List<Line> lines in read) foreach (Line line in lines)
            {
                Line known = all.Find(delegate(Line old) { return old.Text == line.Text && old.Place.IntersectsWith(line.Place); });
                if (known == null) all.Add(line); else known.Times = Math.Max(known.Times, line.Times);
            }
            return all;
        }

        private static bool[] Where(byte[] values, int from, int to)
        {
            var mask = new bool[values.Length];
            for (int i = 0; i < mask.Length; i++) mask[i] = values[i] >= from && values[i] <= to;
            return mask;
        }

        // Everything that hangs together, without what is too large or too small for a letter. marks: which shape a point belongs to, from 1.
        private static List<Shape> Shapes(bool[] mask, int width, int height, out int[] marks)
        {
            marks = new int[mask.Length];
            var shapes = new List<Shape>();
            var open = new Stack<int>();
            int next = 0, tallest = Math.Max(40, height / 5);
            for (int start = 0; start < mask.Length; start++)
            {
                if (!mask[start] || marks[start] != 0) continue;
                var shape = new Shape { Left = width, Top = height, Mark = ++next };
                marks[start] = next;
                open.Push(start);
                while (open.Count > 0)
                {
                    int at = open.Pop(), x = at % width, y = at / width;
                    shape.Count++;
                    if (x < shape.Left) shape.Left = x; if (x > shape.Right) shape.Right = x; if (y < shape.Top) shape.Top = y; if (y > shape.Bottom) shape.Bottom = y;
                    if (x > 0 && mask[at - 1] && marks[at - 1] == 0) { marks[at - 1] = next; open.Push(at - 1); }
                    if (x < width - 1 && mask[at + 1] && marks[at + 1] == 0) { marks[at + 1] = next; open.Push(at + 1); }
                    if (y > 0 && mask[at - width] && marks[at - width] == 0) { marks[at - width] = next; open.Push(at - width); }
                    if (y < height - 1 && mask[at + width] && marks[at + width] == 0) { marks[at + width] = next; open.Push(at + width); }
                }
                if (shape.High >= 7 && shape.High <= tallest && shape.Wide <= shape.High * 2.2 && shape.Count >= 12) shapes.Add(shape);
            }
            return shapes;
        }

        // Shapes of like height side by side are a word or a few. Alone they are hardly ever one.
        private static List<Cutout> Words(List<Shape> shapes, int mask, int width)
        {
            shapes.Sort(delegate(Shape a, Shape b) { return a.Left - b.Left; });
            var used = new HashSet<Shape>();
            var words = new List<Cutout>();
            for (int i = 0; i < shapes.Count; i++)
            {
                if (used.Contains(shapes[i])) continue;
                var word = new Cutout { Mask = mask };
                Shape last = shapes[i];
                word.Shapes.Add(last);
                int high = last.High, top = last.Top, bottom = last.Bottom;
                for (int k = i + 1; k < shapes.Count && shapes[k].Left - last.Right <= high * 0.9; k++)
                {
                    Shape one = shapes[k];
                    if (used.Contains(one) || one.Left < last.Left + last.Wide / 3) continue;
                    int larger = Math.Max(high, one.High), smaller = Math.Min(high, one.High), over = Math.Min(bottom, one.Bottom) - Math.Max(top, one.Top);
                    // Small letters beside a capital, and g and p below the line
                    if (smaller < larger * 0.5 || over < smaller * 0.65 || one.Bottom < bottom - high * 0.3 || one.Bottom > bottom + high * 0.35) continue;
                    word.Shapes.Add(one);
                    last = one; top = Math.Min(top, one.Top); high = larger;
                    if (one.Bottom > bottom && one.Bottom - bottom < high * 0.15) bottom = one.Bottom;
                }
                if (word.Shapes.Count < 2 || word.Shapes.Count > 40) continue;
                // A full box is no letter, and a word of them is a row of icons.
                int full = 0;
                foreach (Shape one in word.Shapes) { used.Add(one); if (one.Count > one.High * one.Wide * 0.88 && one.Wide > one.High * 0.5) full++; }
                if (full * 2 > word.Shapes.Count) continue;
                int left = int.MaxValue, up = int.MaxValue, right = 0, down = 0;
                foreach (Shape one in word.Shapes) { left = Math.Min(left, one.Left); up = Math.Min(up, one.Top); right = Math.Max(right, one.Right); down = Math.Max(down, one.Bottom); }
                word.Box = Rectangle.FromLTRB(left, up, right + 1, down + 1);
                words.Add(word);
            }
            // The largest are most likely meant for people.
            words.Sort(delegate(Cutout a, Cutout b) { return b.Box.Height * Math.Min(6, b.Shapes.Count) - a.Box.Height * Math.Min(6, a.Shapes.Count); });
            if (words.Count > Most) words.RemoveRange(Most, words.Count - Most);
            return words;
        }

        private static List<Line> OfSheet(List<Cutout> words, int[] marks, int width, int turn)
        {
            int x = 30, y = 30;
            var kept = new List<Cutout>();
            foreach (Cutout word in words)
            {
                word.Shapes.Sort(delegate(Shape a, Shape b) { return a.Left - b.Left; });
                // Letters that are spread out come closer together again.
                var gaps = new List<int>();
                for (int i = 1; i < word.Shapes.Count; i++) gaps.Add(word.Shapes[i].Left - word.Shapes[i - 1].Right - 1);
                gaps.Sort();
                double usual = gaps[gaps.Count / 2], less = usual > word.Box.Height * 0.25 ? usual - word.Box.Height * 0.1 : 0;
                word.Scale = Math.Min((double)Tall / word.Box.Height, 700.0 / word.Box.Width);
                word.Lefts = new double[Times][];
                double widest = 0;
                for (int time = 0; time < Times; time++)
                {
                    // Once as it is, and once with a little more room, because letters that are too close are read as one.
                    double more = time == 1 ? word.Box.Height * 0.07 : 0;
                    word.Lefts[time] = new double[word.Shapes.Count];
                    for (int i = 0; i < word.Shapes.Count; i++) word.Lefts[time][i] = i == 0 ? 0 : word.Lefts[time][i - 1] + word.Shapes[i].Left - word.Shapes[i - 1].Left - less + more;
                    widest = Math.Max(widest, word.Lefts[time][word.Shapes.Count - 1] + word.Shapes[word.Shapes.Count - 1].Wide);
                }
                word.Size = new Size(Math.Max(1, (int)(widest * word.Scale)), Math.Max(1, (int)(word.Box.Height * word.Scale)));
                int whole = (word.Size.Width + Gap) * Times;
                if (x + whole > Sheet - 30) { x = 30; y += Tall + 40; }
                if (y > 2300) break;
                word.At = new Point(x, y);
                x += whole + 130;
                kept.Add(word);
            }
            var size = new Size(Sheet, y + Tall + 40);
            var paper = new byte[size.Width * size.Height];
            for (int i = 0; i < paper.Length; i++) paper[i] = 255;
            foreach (Cutout word in kept) for (int time = 0; time < Times; time++) for (int i = 0; i < word.Shapes.Count; i++)
            {
                Shape one = word.Shapes[i];
                int left = word.At.X + time * (word.Size.Width + Gap) + (int)Math.Round(word.Lefts[time][i] * word.Scale), up = word.At.Y + (int)((one.Top - word.Box.Y) * word.Scale);
                int wide = Math.Max(1, (int)Math.Round(one.Wide * word.Scale)), high = Math.Max(1, (int)Math.Round(one.High * word.Scale));
                for (int down = 0; down < high; down++) for (int across = 0; across < wide; across++)
                {
                    // Each point is an average, which keeps the edges soft.
                    int dark = 0;
                    for (int k = 0; k < 9; k++)
                    {
                        int px = one.Left + (int)((across + (k % 3 + 0.5) / 3) * one.Wide / wide), py = one.Top + (int)((down + (k / 3 + 0.5) / 3) * one.High / high);
                        if (marks[py * width + px] == one.Mark) dark++;
                    }
                    int at = (up + down) * size.Width + left + across;
                    if (dark > 0 && left + across < size.Width) paper[at] = (byte)Math.Min(paper[at], 255 - dark * 255 / 9);
                }
            }
            List<Line> lines = Lines(paper, size, turn, 1, 1);
            var result = new List<Line>();
            foreach (Cutout word in kept)
            {
                var parts = new List<Line>[Times];
                for (int i = 0; i < Times; i++) parts[i] = new List<Line>();
                var place = new Rectangle(word.At.X - 8, word.At.Y - 14, (word.Size.Width + Gap) * Times, word.Size.Height + 28);
                foreach (Line line in lines) foreach (Line part in line.Parts)
                {
                    float middle = part.Place.X + part.Place.Width / 2, level = part.Place.Y + part.Place.Height / 2;
                    if (middle < place.Left || middle > place.Right || level < place.Top || level > place.Bottom) continue;
                    parts[Math.Min(Times - 1, (int)((middle - word.At.X + Gap / 2) / (word.Size.Width + Gap)))].Add(part);
                }
                for (int i = 0; i < Times; i++)
                {
                    if (parts[i].Count == 0) continue;
                    parts[i].Sort(delegate(Line a, Line b) { return a.Place.X.CompareTo(b.Place.X); });
                    string text = String.Join(" ", parts[i].ConvertAll(delegate(Line part) { return part.Text; }));
                    Line known = result.Find(delegate(Line old) { return old.Text == text && old.Place.X == word.Box.X && old.Place.Y == word.Box.Y; });
                    if (known != null) { known.Times++; continue; }
                    float begins = word.At.X + i * (word.Size.Width + Gap), share = (float)word.Box.Width / word.Size.Width;
                    result.Add(new Line { Text = text, Times = 1, Place = word.Box, Parts = parts[i].ConvertAll(delegate(Line part)
                    {
                        float left = Math.Max(0, part.Place.X - begins) * share;
                        return new Line { Text = part.Text, Place = new RectangleF(word.Box.X + left, word.Box.Y, Math.Min(word.Box.Width - left, part.Place.Width * share), word.Box.Height) };
                    }) });
                }
            }
            // Shapes that are no letters are read as something else each time. One or two letters are easily seen in anything.
            result.RemoveAll(delegate(Line line) { int letters = 0; foreach (char letter in line.Text) if (char.IsLetterOrDigit(letter)) letters++; return letters == 0 || letters < 3 && line.Times < 2; });
            return result;
        }
    }
}
