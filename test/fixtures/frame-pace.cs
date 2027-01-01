using System;

internal static class PaceTest
{
    private static void Near(double actual, double expected)
    {
        if (Math.Abs(actual - expected) > 0.001) throw new Exception("Expected " + expected + ", got " + actual);
    }

    private static void Main()
    {
        foreach (int rate in new[] { 1, 30, 60, 120 })
        {
            double step = 1000.0 / rate;
            var pace = new FramePace(rate);
            Near(pace.Due, 0);
            for (int tick = 0; tick < 100; tick++)
            {
                Near(pace.Due, tick * step);
                pace.Began(pace.Due);
            }
            // A long stall never causes a pile of decisions at the same time.
            double delayed = pace.Due + 4 * step;
            pace.Began(delayed);
            Near(pace.Due, delayed + step);
            if (pace.Late != 1) throw new Exception("The missed deadline was not counted.");
            double jitter = pace.Due + step * 0.9;
            pace.Began(jitter);
            Near(pace.Due, jitter + step * 0.75);
            if (pace.Late != 1) throw new Exception("Ordinary jitter is not a missed deadline.");
        }
    }
}
