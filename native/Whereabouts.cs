using System;
using System.Drawing;

// Follows the window of a game while WormDive plays or walks in it. native/Skills.cs and native/Route.cs ask it a few times a second.
internal static partial class Desktop
{
    private const string OtherSize = "the window has another size now";

    // Where the inner part of the window is. It can be moved or get another size at any time.
    private sealed class Whereabouts
    {
        public Rectangle Client;
        // Whether it is not as it was, and since when it is as it is now
        public bool Other;
        private Rectangle seen;
        private double seenAt;
        public Whereabouts(Rectangle client) { Client = seen = client; }

        // by: how far it went since the last time. area: the part of it that is looked at. False as soon as its size, or what can be seen of it, is another one for good.
        // While somebody pulls at it, Other is true and nothing else happens.
        public bool Look(IntPtr window, Rectangle area, double now, out Point by)
        {
            Rect inner;
            var corner = new Point();
            by = Point.Empty;
            // A window that is gone is no longer in front either, and that is found out elsewhere.
            if (!GetClientRect(window, out inner) || !ClientToScreen(window, ref corner) || inner.right < 1 || inner.bottom < 1) return true;
            var next = new Rectangle(corner.X, corner.Y, inner.right, inner.bottom);
            if (next != seen) { seen = next; seenAt = now; }
            if (next == Client) { Other = false; return true; }
            var far = new Point(next.X - Client.X, next.Y - Client.Y);
            area.Offset(far);
            Other = next.Size != Client.Size || !OnDisplays(area);
            if (Other) return now - seenAt < 500;
            by = far; Client = next;
            return true;
        }
    }
}
