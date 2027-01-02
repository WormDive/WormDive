using System;
using System.Collections.Generic;

// Finds a bar in a picture again, such as the one of the health, when somebody only knows about where it was and how long. Former versions kept places of the
// screen without the window, so nobody knows whether they still fit. A place only counts when there really is a bar: a flat strip that is the same from top
// to bottom, with an edge on all four sides, and with one color for what is there and one for what is gone.
internal sealed class Bars
{
    // Color: of the bar, when somebody knows it
    public struct Box { public double Left, Top, Right, Bottom; public int? Color; }

    private const int Edge = 70;
    private readonly Func<int, int, int> at;
    private readonly int wide, high;
    private readonly bool turned;

    // at: the color of a point as a number, in the inner part of the window.
    public Bars(Func<int, int, int> at, int wide, int high) : this(at, wide, high, false) { }
    private Bars(Func<int, int, int> at, int wide, int high, bool turned) { this.at = at; this.wide = wide; this.high = high; this.turned = turned; }

    private static Box Turned(Box one) { return new Box { Left = one.Top, Top = one.Left, Right = one.Bottom, Bottom = one.Right, Color = one.Color }; }
    private static int Off(int a, int b) { return Math.Abs((a >> 16 & 255) - (b >> 16 & 255)) + Math.Abs((a >> 8 & 255) - (b >> 8 & 255)) + Math.Abs((a & 255) - (b & 255)); }
    private static int Strong(int color) { int r = color >> 16 & 255, g = color >> 8 & 255, b = color & 255; return Math.Max(r, Math.Max(g, b)) - Math.Min(r, Math.Min(g, b)); }

    // places: where it may be, the likely one first. which: the one that fits, or -1 when it was found elsewhere. Null when there is none, or when several look like it.
    public Box? Find(IList<Box> places, out int which)
    {
        which = -1;
        Box? best = null;
        double least = double.MaxValue;
        if (places.Count == 0) return null;
        if (!turned && places[0].Bottom - places[0].Top > places[0].Right - places[0].Left)
        {
            // An upright one is the same thing on its side.
            var side = new Bars(delegate(int x, int y) { return at(y, x); }, high, wide, true);
            Box? found = side.Find(new List<Box>(places).ConvertAll(Turned), out which);
            return found == null ? null : (Box?)Turned(found.Value);
        }
        for (int i = 0; i < places.Count; i++)
        {
            double off;
            Box? one = Near(places[i], out off);
            if (one != null && off < least - 1) { best = one; least = off; which = i; }
        }
        return best ?? Elsewhere(places);
    }

    private Box? Near(Box place, out double least)
    {
        double length = place.Right - place.Left, middle = (place.Top + place.Bottom) / 2, thick = place.Bottom - place.Top;
        least = double.MaxValue;
        if (length < 12) return null;
        int across = (int)Math.Max(4, length * 0.08), down = (int)Math.Max(4, Math.Max(thick / 2 + 3, high * 0.01));
        Box? best = null;
        for (int y = Math.Max(0, (int)middle - down); y <= Math.Min(high - 1, (int)middle + down); y++)
        {
            List<int> starts = Edges(y, (int)place.Left - across, (int)place.Left + across), ends = Edges(y, (int)place.Right - across, (int)place.Right + across);
            foreach (int left in starts) foreach (int right in ends)
            {
                double off = Math.Abs(left - place.Left) + Math.Abs(right - place.Right);
                if (off >= least) continue;
                Box? one = Strip(left, right, y);
                // Somebody who names a tight box is not wrong by several times its height.
                if (one != null && one.Value.Bottom - one.Value.Top <= Math.Max(8, thick * 2.5) && Fits(one.Value, place, y) && (Part(left, right, y) || Framed(one.Value) && Shows(one.Value, place, y) || Full(one.Value, place, y))) { best = one; least = off; }
            }
        }
        return best;
    }

    // It can have another place by now. Only when there is just one of that length is it surely the same. A full one looks like any other box, so here a part of
    // it has to be gone.
    private Box? Elsewhere(IList<Box> places)
    {
        var found = new List<Box>();
        foreach (Box place in places)
        {
            int length = (int)Math.Round(place.Right - place.Left), some = Math.Max(2, length / 30);
            if (length < 30) continue;
            for (int y = 1; y < high - 1; y += 2)
            {
                List<int> edges = Edges(y, 0, wide);
                for (int i = 0, from = 0; i < edges.Count; i++)
                {
                    while (from < edges.Count && edges[from] < edges[i] + length - some) from++;
                    for (int j = from; j < edges.Count && edges[j] <= edges[i] + length + some; j++)
                    {
                        Box? one = Strip(edges[i], edges[j], y);
                        if (one == null || Strong(at(edges[i] + length / 12, y)) < 90 || !Fits(one.Value, place, y) || !Part(edges[i], edges[j], y) || !Framed(one.Value)) continue;
                        Box box = one.Value;
                        if (!found.Exists(delegate(Box other) { return Math.Min(other.Right, box.Right) > Math.Max(other.Left, box.Left) && Math.Min(other.Bottom, box.Bottom) + 2 > Math.Max(other.Top, box.Top); })) found.Add(box);
                        if (found.Count > 1) return null;
                    }
                }
            }
        }
        return found.Count == 1 ? (Box?)found[0] : null;
    }

    // Where something else begins in a row
    private List<int> Edges(int y, int from, int to)
    {
        var edges = new List<int>();
        for (int x = Math.Max(0, from); x <= Math.Min(wide, to); x++) if (x == 0 || x == wide || Off(at(x - 1, y), at(x, y)) > Edge) edges.Add(x);
        return edges;
    }

    private bool Same(int left, int right, int y, int other, double part)
    {
        int same = 0, all = 0;
        for (int i = 0; i < 40; i++, all++) { int x = left + (int)((right - left - 1) * (i + 0.5) / 40); if (Off(at(x, y), at(x, other)) < Edge) same++; }
        return same >= all * part;
    }

    // The color can be at either end, because some fill up from the other side.
    private int End(Box one, int y, bool last) { int edge = (int)Math.Max(1, (one.Right - one.Left) / 25); return at(last ? (int)one.Right - 1 - edge : (int)one.Left + edge, y); }
    private bool Fits(Box one, Box place, int y) { return place.Color == null || Off(End(one, y, false), place.Color.Value) < 130 || Off(End(one, y, true), place.Color.Value) < 130; }
    // A panel behind words is a box too, but mostly a dull one.
    private bool Shows(Box one, Box place, int y) { int first = End(one, y, false), last = End(one, y, true); return place.Color != null || Strong(first) >= 90 || Strong(last) >= 90 || (first >> 8 & 255) > 200; }

    // A full bar without a frame is only a box of one color. So it has to be where the old one was, as long and as thick, and of its color if that is known.
    private bool Full(Box one, Box place, int y)
    {
        double length = place.Right - place.Left, thick = place.Bottom - place.Top, off = Math.Abs(one.Left - place.Left) + Math.Abs(one.Right - place.Right), high = one.Bottom - one.Top;
        int color = at((int)(one.Left + (one.Right - one.Left) / 2), y), edge = at((int)one.Left + 1, y);
        if (high > Math.Max(thick * 1.8, thick + 4) || high < thick * 0.45 || Off(color, edge) > Edge) return false;
        return place.Color != null ? Off(color, place.Color.Value) < 110 && off <= length * 0.1 : Strong(color) >= 90 && off <= Math.Max(4, length * 0.06);
    }

    // A line of one color above it and below it. Somewhere else, a full bar without one cannot be told from any other box.
    private bool Framed(Box one)
    {
        int lines = 0, width = (int)(one.Right - one.Left);
        foreach (int y in new[] { (int)one.Top - 1, (int)one.Bottom })
        {
            if (y < 0 || y >= high) continue;
            int color = at((int)one.Left + width / 2, y), same = 0;
            for (int i = 0; i < 40; i++) if (Off(at((int)one.Left + (int)((width - 1) * (i + 0.5) / 40), y), color) < 40) same++;
            if (same >= 38) lines++;
        }
        return lines == 2;
    }

    // One color up to somewhere, and from there on another one that is less strong
    private bool Part(int left, int right, int y)
    {
        int full = at(left + Math.Max(1, (right - left) / 25), y), rest = at(right - 1 - Math.Max(1, (right - left) / 25), y), ends = left;
        if (Off(full, rest) < 130 || Strong(rest) > Strong(full) - 60) return false;
        for (int x = left + 1; x < right; x++) if (Off(at(x, y), full) < Off(at(x, y), rest)) ends = x;
        for (int x = left + 1; x < ends; x++) if (Off(at(x, y), full) > Edge && Off(at(x, y), rest) < Edge) return false;
        return true;
    }

    private Box? Strip(int left, int right, int y)
    {
        int length = right - left, most = Math.Max(8, length / 3), top = y, bottom = y;
        if (length < 12) return null;
        // What is there, and what is gone. A number can stand on it.
        int full = at(left + Math.Max(1, length / 25), y), rest = at(right - 1 - Math.Max(1, length / 25), y), plain = 0, changes = 0, last = -1;
        for (int i = 0; i < 60; i++)
        {
            int color = at(left + (int)((length - 1) * (i + 0.5) / 60), y), kind = Off(color, full) < 130 ? 0 : Off(color, rest) < 130 ? 1 : -1;
            if (kind < 0) continue;
            plain++;
            if (last >= 0 && kind != last) changes++;
            last = kind;
        }
        if (plain < 48 || changes > 5) return null;
        while (top > 0 && bottom - top < most && Same(left, right, y, top - 1, 0.8)) top--;
        while (bottom < high - 1 && bottom - top < most && Same(left, right, y, bottom + 1, 0.8)) bottom++;
        int thick = bottom - top + 1;
        if (thick < 3 || thick >= most) return null;
        // Something else is above it and below it, and not only a little shade.
        if (top > 0 && Same(left, right, y, Math.Max(0, top - 2), 0.5) || bottom < high - 1 && Same(left, right, y, Math.Min(high - 1, bottom + 2), 0.5)) return null;
        int ends = 0;
        for (int row = top; row <= bottom; row++) { if (left == 0 || Off(at(left - 1, row), at(left, row)) > Edge / 2) ends++; if (right == wide || Off(at(right - 1, row), at(right, row)) > Edge / 2) ends++; }
        if (ends < thick * 2 * 0.7) return null;
        return new Box { Left = left, Top = top, Right = right, Bottom = bottom + 1 };
    }
}
