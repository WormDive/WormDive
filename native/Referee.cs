using System;
using System.Collections.Generic;

// Tells a round that is being played from a replay, a menu, and a picture that stands still, by what a game cannot hide: whether the
// picture moves, whether the view follows the mouse, and whether the cursor came back. Only numbers go in and out. Times are in milliseconds.
internal sealed class Referee
{
    private sealed class Picture { public byte[] Points; public double At, X, Y; }

    // How long something has to last before the hands rest, and before the play ends.
    private const double Freeze = 2500, Shown = 350, Most = 10000;
    // A bag, shop, map, or pause in the middle of a round is waited for, as long as the user needs for such a thing. Whoever reads the words says it in this way.
    private const double Absent = 180000;
    private const string Gone = "away: ";
    private readonly List<Picture> last = new List<Picture>();
    private Picture cutFrom;
    private double began = -1, movedAt = -1, hiddenAt = -1, freeAt = -1, holdAt = -1, heldAt = -1, lively, cutAt, unsureAt = -1, awayAt = -1, judgedAt = -1, awayHere;
    private int looks, deaf, shotsAt;
    private bool wasLively, locked;
    private string told;

    public int Cuts;
    // Why the hands rest, or null
    public string Hold { get; private set; }
    public bool Away { get { return told != null && told.StartsWith(Gone, StringComparison.Ordinal); } }
    // For how long it was away in all, in milliseconds. No clock of the play counts that.
    public double AwayTime { get; private set; }

    private static double Changed(byte[] one, byte[] other, int least)
    {
        int count = 0;
        for (int i = 0; i < one.Length; i++) if (Math.Abs(one[i] - other[i]) > least) count++;
        return (double)count / one.Length;
    }

    // A few hundred gray points of a new picture, about four times a second. x and y: how far the view was turned until now, in points.
    public void See(byte[] points, double x, double y, double now)
    {
        var next = new Picture { Points = points, At = now, X = x, Y = y };
        Picture before = last.Count > 0 ? last[last.Count - 1] : null, earlier = last.Count > 1 ? last[last.Count - 2] : null;
        last.Add(next);
        if (last.Count > 2) last.RemoveAt(0);
        if (movedAt < 0) movedAt = now;
        if (before == null) return;
        bool moved = Changed(before.Points, points, 5) > 0.012;
        if (moved) movedAt = now;
        lively += 0.12 * ((moved ? 1 : 0) - lively);
        if (++looks > 12 && lively > 0.6) wasLively = true;
        // Another scene, and no flash: what comes half a second later is still not what was there before.
        double turned = Math.Abs(x - before.X) + Math.Abs(y - before.Y);
        if (cutFrom != null && now - cutAt > 450) { if (Changed(cutFrom.Points, points, 22) > 0.45) Cuts++; cutFrom = null; }
        else if (cutFrom == null && turned < 60 && now - before.At < 700 && Changed(before.Points, points, 22) > 0.5) { cutFrom = before; cutAt = now; }
        // The view was turned far, and the picture is the same as before that. A plain wall or an empty sky looks the same from everywhere.
        if (earlier != null && now - earlier.At < 1500 && Math.Abs(before.X - earlier.X) + Math.Abs(before.Y - earlier.Y) > 150 && Math.Abs(x - earlier.X) + Math.Abs(y - earlier.Y) > 150 && Varied(points))
            deaf = Changed(earlier.Points, points, 8) < 0.06 ? deaf + 1 : 0;
    }

    private static bool Varied(byte[] points)
    {
        double sum = 0, off = 0;
        foreach (byte one in points) sum += one;
        foreach (byte one in points) off += Math.Abs(one - sum / points.Length);
        return off / points.Length > 8;
    }

    // Words on the screen said what this is. null: they are gone.
    public void Tell(string what) { told = what; }

    // The user had the PC. What happened meanwhile says nothing.
    public void Skip(double now) { last.Clear(); cutFrom = null; movedAt = now; hiddenAt = freeAt = unsureAt = -1; deaf = 0; if (holdAt >= 0) { holdAt = now; awayHere = 0; } if (awayAt >= 0) { Apart(now); awayAt = now; } }

    private void Apart(double now) { double gone = now - judgedAt; AwayTime += gone; awayHere += gone; judgedAt = now; }

    // cursorShown: null where it is always there. seen: something to go for is in the picture. unsure: the view was known and is not any more.
    // alone: the pointer says enough by itself. In a game with keys it can also come back because somebody touched the mouse.
    // Gives why the play is over, or null.
    public string Judge(double now, bool? cursorShown, bool seen, int shots, bool unsure, bool alone = true)
    {
        if (began < 0) began = now;
        if (movedAt < 0) movedAt = now;
        if (now - movedAt < 50) shotsAt = shots;
        if (cursorShown == false) { freeAt = -1; if (hiddenAt < 0) hiddenAt = now; else if (now - hiddenAt > 1000) locked = true; }
        else if (cursorShown == true) { hiddenAt = -1; if (freeAt < 0) freeAt = now; }
        if (!unsure) unsureAt = -1; else if (unsureAt < 0) unsureAt = now;
        if (Away) { if (awayAt < 0) { awayAt = judgedAt = now; if (holdAt < 0) holdAt = now; } else Apart(now); }
        // The words are gone. Whatever else still says that nobody plays counts from now on.
        else if (awayAt >= 0) { Apart(now); awayAt = -1; awayHere = 0; holdAt = now; cutFrom = null; deaf = 0; unsureAt = unsure ? now : -1; }
        string why = told != null ? told
            : alone && locked && freeAt >= 0 && now - freeAt > Shown ? "the mouse pointer came back, as in a menu"
            // A game may wait for the next shot, so a target in a picture that stands still only counts when shots change nothing.
            : wasLively && now - movedAt > Freeze && (!seen || shots - shotsAt >= 3) ? "the picture stands still"
            : deaf >= 4 && !seen || unsureAt >= 0 && now - unsureAt > 3000 ? "the view no longer follows the mouse, as in a replay" : null;
        if (why != null) { heldAt = now; if (holdAt < 0) holdAt = now; Hold = why; }
        // It has to be gone for a moment, so that nothing happens in between.
        else if (Hold != null && now - heldAt > 300) { Hold = null; holdAt = -1; }
        return Hold != null && (Away ? now - awayAt > Absent : now - holdAt > Most) ? Hold : null;
    }

    // How long nothing has gone on, in milliseconds
    public double Rested(double now) { return Hold == null ? 0 : now - (Hold.StartsWith("the picture") ? movedAt : holdAt) - awayHere; }

    // Whether the hands may still try to turn the view: only that shows when it follows again.
    public bool MayTurn { get { return Hold == null || Hold.StartsWith("the view"); } }
}

// Learns when to jump: from how long the figure needs to leave the ground and how long it is in the air, and from how it lost.
internal sealed class Jumper
{
    private double ground = double.NaN, liftedAt = -1, collidedAt = -1e9, lostAt = -1e9, missingAt = -1;
    public double ActedAt = -1e9, Air, Delay, Shift, Early;
    public int Jumps, Losses;

    public Jumper(double air = 0, double delay = 0, double shift = 0) { Air = air; Delay = delay; Shift = shift; }

    // How long before something arrives. The middle of the jump belongs over the middle of it. pass: how long it takes to go by.
    public double Lead(double pass) { return Math.Max(50, Math.Min(700, (Air > 0 ? Delay + Air / 2 - Math.Min(pass, Air * 0.8) / 2 : 190) + Shift + Early)); }

    public bool Due(Pilot.Course me, List<Pilot.Course> threats, double now)
    {
        if (now - ActedAt < Math.Max(280, liftedAt >= 0 ? Math.Max(Air, 300) * 1.5 : Math.Min(Air * 0.9, 900))) return false;
        foreach (Pilot.Course one in threats)
        {
            double closing = one.X > me.X ? -one.VX : one.VX, gap = Math.Abs(one.X - me.X) - (one.W + me.W) / 2;
            if (closing <= 0.02 || gap < -me.W || Math.Abs(one.Y - me.Y) >= (one.H + me.H) / 2 * 1.1) continue;
            // What follows closely is crossed in the same jump.
            double far = gap + one.W + me.W;
            foreach (Pilot.Course other in threats)
            {
                double begins = Math.Abs(other.X - me.X) - (other.W + me.W) / 2;
                if (other.X > me.X == one.X > me.X && begins > gap && begins - far < me.W * 0.5 && Math.Abs(other.Y - one.Y) < one.H) far = Math.Max(far, begins + other.W + me.W);
            }
            if (gap / closing < Lead((far - gap) / closing)) { ActedAt = now; liftedAt = -1; Jumps++; return true; }
        }
        return false;
    }

    // Called for every new picture. me: null when the figure is not seen. standing: its place never changes on the screen, so it shows nothing.
    public void Watch(Pilot.Course? me, List<Pilot.Course> threats, bool standing, bool cut, double now)
    {
        if (me == null) { if (missingAt < 0) missingAt = now; }
        else
        {
            missingAt = -1;
            Pilot.Course it = me.Value;
            foreach (Pilot.Course one in threats) if (Math.Abs(one.X - it.X) < (one.W + it.W) / 2 && Math.Abs(one.Y - it.Y) < (one.H + it.H) / 2) collidedAt = now;
            if (!standing)
            {
                double up = double.IsNaN(ground) ? 0 : ground - it.Y, since = now - ActedAt;
                if (double.IsNaN(ground)) ground = it.Y;
                else if (since > Math.Max(900, Air * 1.4)) ground += 0.2 * (it.Y - ground);
                else if (liftedAt < 0) { if (since < 500 && up > it.H * 0.25) liftedAt = now; }
                else if (liftedAt > 0 && up < it.H * 0.15 && now - liftedAt > 80)
                {
                    double air = now - liftedAt, delay = liftedAt - ActedAt;
                    if (air < 2500) { Air = Air == 0 ? air : Air + 0.3 * (air - Air); Delay = Delay == 0 ? delay : Delay + 0.3 * (delay - Delay); }
                    liftedAt = -2;
                }
            }
        }
        // It touched something, and then the figure or the whole scene was gone: the round is lost.
        if (now - collidedAt < (cut ? 1100 : 500) && now - lostAt > 1200 && (cut || missingAt >= 0 && now - missingAt > 120 || threats.Count == 0 && !standing))
        {
            lostAt = now; Losses++;
            double since = collidedAt - ActedAt, air = Air > 0 ? Air : 450;
            if (since < air * 0.4 + Delay || since > air * 2.5) Shift += since > air * 2.5 ? 20 : 30;
            else if (since > air * 0.6) Shift -= 30;
            Shift = Math.Max(-160, Math.Min(260, Shift));
        }
    }
}
