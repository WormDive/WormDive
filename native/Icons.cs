using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Automation;

// Small pieces of the picture of a window, for the recognizer of icons (src/icons.cjs), and the tip that an app shows for what the pointer is on.
internal static partial class Desktop
{
    private const int IconLeast = 5, IconMost = 128, IconFar = 1, IconEdge = 26;

    // window: its number as text. boxes: [[x, y, width, height]] in pixels of the screen, or null to look for things that could be icons.
    // colors: true looks for small places of one color instead, and gives their color as [red, green, blue].
    // The answer has items: [{ x, y, width, height, data }], data being red, green, and blue of every point in base64. What is out of view is left out.
    private static object Icons(Dictionary<string, object> request)
    {
        var window = new IntPtr(Int64.Parse((string)request["window"]));
        var items = new List<object>();
        uint process;
        Rect outer, inner;
        var corner = new Point();
        if (GetWindowThreadProcessId(window, out process) == 0 || process == appProcess || process == HelperProcess || IsIconic(window) ||
            !GetWindowRect(window, out outer) || !GetClientRect(window, out inner) || !ClientToScreen(window, ref corner)) return new { items = items };
        var area = new Rectangle(corner.X, corner.Y, inner.right, inner.bottom);
        if (area.Width < SignWidth || area.Height < SignHeight || (long)area.Width * area.Height > 40000000) return new { items = items };
        bool covered, black, clear = InView(window, area, out covered);
        using (Bitmap picture = PictureOf(window, area, Rectangle.FromLTRB(outer.left, outer.top, outer.right, outer.bottom), clear, clear, IsHungAppWindow(window), out black))
        {
            if (picture == null || black) return new { items = items };
            int width = picture.Width, height = picture.Height;
            var points = new int[width * height];
            BitmapData data = picture.LockBits(new Rectangle(0, 0, width, height), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
            try { for (int y = 0; y < height; y++) Marshal.Copy(new IntPtr(data.Scan0.ToInt64() + (long)y * data.Stride), points, y * width, width); }
            finally { picture.UnlockBits(data); }
            object given;
            if (request.TryGetValue("colors", out given) && given is bool && (bool)given)
            {
                foreach (KeyValuePair<Rectangle, int> square in Squares(points, width, height))
                    items.Add(new { x = square.Key.X + area.X, y = square.Key.Y + area.Y, width = square.Key.Width, height = square.Key.Height,
                        color = new[] { square.Value >> 16 & 255, square.Value >> 8 & 255, square.Value & 255 } });
                return new { items = items };
            }
            var boxes = new List<Rectangle>();
            if (request.TryGetValue("boxes", out given) && given is System.Collections.IEnumerable)
                foreach (object entry in (System.Collections.IEnumerable)given)
                {
                    var four = new List<int>();
                    foreach (object number in (System.Collections.IEnumerable)entry) four.Add(Convert.ToInt32(number));
                    boxes.Add(new Rectangle(four[0] - area.X, four[1] - area.Y, four[2], four[3]));
                }
            else boxes = Shapes(points, width, height);
            foreach (Rectangle asked in boxes)
            {
                Rectangle box = Rectangle.Intersect(asked, new Rectangle(0, 0, width, height));
                if (box.Width < IconLeast || box.Height < IconLeast || box.Width > IconMost || box.Height > IconMost || items.Count >= 300) continue;
                var colors = new byte[box.Width * box.Height * 3];
                for (int y = 0, at = 0; y < box.Height; y++)
                    for (int x = 0, from = (box.Y + y) * width + box.X; x < box.Width; x++)
                    {
                        int color = points[from + x];
                        colors[at++] = (byte)(color >> 16); colors[at++] = (byte)(color >> 8); colors[at++] = (byte)color;
                    }
                items.Add(new { x = box.X + area.X, y = box.Y + area.Y, width = box.Width, height = box.Height, data = Convert.ToBase64String(colors) });
            }
        }
        return new { items = items };
    }

    private static bool Differs(int a, int b)
    {
        return Math.Abs((a & 255) - (b & 255)) > IconEdge || Math.Abs((a >> 8 & 255) - (b >> 8 & 255)) > IconEdge || Math.Abs((a >> 16 & 255) - (b >> 16 & 255)) > IconEdge;
    }

    // Small things that stand alone on their background: icons, squares of color, and also single letters, which the recognizer knows as none.
    // Lines that lie close together, such as three dots, count as one thing. Words become too wide that way and fall out.
    private static List<Rectangle> Shapes(int[] points, int width, int height)
    {
        // Every point is one of a grid of 2 × 2, which is a quarter of the work.
        int across = width / 2, down = height / 2;
        var edges = new bool[across * down];
        for (int y = 0; y < down; y++)
            for (int x = 0; x < across; x++)
            {
                int at = y * 2 * width + x * 2, here = points[at];
                bool found = Differs(here, points[at + 1]) || Differs(here, points[at + width]) || Differs(here, points[at + width + 1]);
                if (!found && x + 1 < across) found = Differs(points[at + 1], points[at + 2]);
                if (!found && y + 1 < down) found = Differs(points[at + width], points[at + width * 2]);
                edges[y * across + x] = found;
            }
        var shapes = new List<Rectangle>();
        var seen = new bool[edges.Length];
        var queue = new Stack<int>();
        for (int start = 0; start < edges.Length; start++)
        {
            if (!edges[start] || seen[start]) continue;
            int left = across, top = down, right = -1, bottom = -1;
            seen[start] = true;
            queue.Push(start);
            while (queue.Count > 0)
            {
                int at = queue.Pop(), x = at % across, y = at / across;
                if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; if (y > bottom) bottom = y;
                for (int v = Math.Max(0, y - IconFar - 1); v <= Math.Min(down - 1, y + IconFar + 1); v++)
                    for (int u = Math.Max(0, x - IconFar - 1); u <= Math.Min(across - 1, x + IconFar + 1); u++)
                    {
                        int next = v * across + u;
                        if (!edges[next] || seen[next]) continue;
                        seen[next] = true;
                        queue.Push(next);
                    }
            }
            int wide = (right - left + 1) * 2, tall = (bottom - top + 1) * 2, longest = Math.Max(wide, tall), shortest = Math.Min(wide, tall);
            if (longest < 9 || longest > 64 || shortest * 5 < longest) continue;
            // A little of what is around it shows the color behind it. A thin one, such as three dots, becomes a square.
            int side = longest + 6, middleX = left * 2 + wide / 2, middleY = top * 2 + tall / 2;
            int boxWide = wide * 3 < tall * 2 ? side : wide + 6, boxTall = tall * 3 < wide * 2 ? side : tall + 6;
            shapes.Add(new Rectangle(middleX - boxWide / 2, middleY - boxTall / 2, boxWide, boxTall));
        }
        // Busy pictures give thousands. The ones of the size of icons matter.
        if (shapes.Count > 300) shapes.Sort(delegate(Rectangle a, Rectangle b) { return Math.Abs(Math.Max(a.Width, a.Height) - 26).CompareTo(Math.Abs(Math.Max(b.Width, b.Height) - 26)); });
        return shapes;
    }

    // Small places of one color, such as those of a palette, also when they nearly touch.
    private static List<KeyValuePair<Rectangle, int>> Squares(int[] points, int width, int height)
    {
        int across = width / 2, down = height / 2;
        var found = new List<KeyValuePair<Rectangle, int>>();
        var seen = new bool[across * down];
        var queue = new Stack<int>();
        for (int start = 0; start < seen.Length && found.Count < 400; start++)
        {
            if (seen[start]) continue;
            int color = points[start / across * 2 * width + start % across * 2] & 0xFFFFFF, left = across, top = down, right = -1, bottom = -1, count = 0;
            seen[start] = true;
            queue.Push(start);
            while (queue.Count > 0)
            {
                int at = queue.Pop(), x = at % across, y = at / across;
                count++;
                if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; if (y > bottom) bottom = y;
                for (int way = 0; way < 4; way++)
                {
                    int u = way == 0 ? x - 1 : way == 1 ? x + 1 : x, v = way == 2 ? y - 1 : way == 3 ? y + 1 : y;
                    if (u < 0 || v < 0 || u >= across || v >= down || seen[v * across + u]) continue;
                    int other = points[v * 2 * width + u * 2];
                    if (Math.Abs((other & 255) - (color & 255)) > 5 || Math.Abs((other >> 8 & 255) - (color >> 8 & 255)) > 5 || Math.Abs((other >> 16 & 255) - (color >> 16 & 255)) > 5) continue;
                    seen[v * across + u] = true;
                    queue.Push(v * across + u);
                }
            }
            int wide = right - left + 1, tall = bottom - top + 1;
            // A circle fills 78 percent of its box.
            if (wide < 4 || tall < 4 || wide > 28 || tall > 28 || wide * 2 > tall * 3 || tall * 2 > wide * 3 || count < wide * tall * 0.7) continue;
            found.Add(new KeyValuePair<Rectangle, int>(new Rectangle(left * 2, top * 2, wide * 2, tall * 2), color));
        }
        return found;
    }

    // The small window with a few words that an app shows while the pointer rests on something. Null when there is none.
    private static object Tip(Dictionary<string, object> request)
    {
        IntPtr window = GetForegroundWindow();
        Point pointer = System.Windows.Forms.Cursor.Position;
        foreach (IntPtr popup in WithPopups(window))
        {
            Rect area;
            if (popup == window || !GetWindowRect(popup, out area) || area.right - area.left > 480 || area.bottom - area.top > 160) continue;
            if (pointer.X < area.left - 120 || pointer.X > area.right + 120 || pointer.Y < area.top - 90 || pointer.Y > area.bottom + 90) continue;
            var words = new StringBuilder();
            GetWindowText(popup, words, 200);
            if (words.ToString().Trim().Length > 0) return words.ToString().Trim();
            try
            {
                AutomationElement source = AutomationElement.FromHandle(popup);
                string name = (source.Current.Name ?? "").Trim();
                if (name.Length > 0) return name;
                AutomationElement text = source.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Text));
                if (text != null && (text.Current.Name ?? "").Trim().Length > 0) return text.Current.Name.Trim();
            }
            catch (ElementNotAvailableException) { }
        }
        return null;
    }
}
