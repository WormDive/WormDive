using System;

// A missed deadline must not cause a burst of old decisions.
internal sealed class FramePace
{
    private readonly double period;
    public double Due { get; private set; }
    public long Late { get; private set; }

    public FramePace(int rate)
    {
        if (rate <= 0) throw new ArgumentOutOfRangeException("rate");
        period = 1000.0 / rate;
    }

    public void Began(double now)
    {
        if (now - Due >= period)
        {
            Late++;
            Due = now + period;
        }
        else Due = Math.Max(Due + period, now + period * 0.75);
    }
}

// One mouse move in even parts until the next decision, because one jump for each decision looks and plays choppy.
// All parts together are always exactly the move that was decided.
internal sealed class EvenMove
{
    private readonly int dx, dy, parts;
    private readonly double start, step;
    private int doneX, doneY;

    public EvenMove(int dx, int dy, double start, double span)
    {
        this.dx = dx; this.dy = dy; this.start = start;
        parts = (int)Math.Max(1, Math.Min(Math.Min(16, Math.Max(Math.Abs(dx), Math.Abs(dy))), span / 8));
        step = Math.Max(0.001, span / parts);
    }

    // The part that is due by now, or all that is left. The first part is due at once.
    public void Take(double now, bool all, out int x, out int y)
    {
        int due = all ? parts : (int)Math.Min(parts, 1 + Math.Max(0, now - start) / step);
        x = dx * due / parts - doneX; y = dy * due / parts - doneY;
        doneX += x; doneY += y;
    }
}
