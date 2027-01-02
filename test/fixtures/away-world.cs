using System;
using System.Globalization;

// The referee alone, with a clock of its own: when the hands rest, when they go on, and when a play ends.
internal static class AwayWorld
{
    private static readonly Random random = new Random(5);

    private static byte[] Points(bool moves)
    {
        var points = new byte[576];
        for (int i = 0; i < points.Length; i++) points[i] = (byte)(moves ? random.Next(20, 230) : 40 + i % 7);
        return points;
    }

    // 20 seconds of play, a bag for so many seconds, and the game again. camera: the pointer was hidden before, and comes back with the bag.
    private static void Bag(string name, bool camera, bool told, double seconds)
    {
        var referee = new Referee();
        double rest = -1, over = -1, again = -1, wrong = 0;
        bool says = false;
        for (double time = 0; time < 40000 + seconds * 1000; time += 16)
        {
            bool open = time > 20000 && time < 20000 + seconds * 1000, read = open && time > 21500;
            if (told && read != says) { says = read; referee.Tell(read ? "away: the screen says" : null); }
            if (time % 256 == 0) referee.See(Points(!open), 0, 0, time);
            string end = referee.Judge(time, camera ? (bool?)open : null, !open, (int)(time / 300), false);
            if (end != null) { over = time - 20000; break; }
            if (referee.Hold != null) { if (!open && time > 20000 + seconds * 1000 + 1500 || time < 20000) wrong++; if (rest < 0) rest = time - 20000; }
            else if (rest >= 0 && again < 0 && !open) again = time - 20000 - seconds * 1000;
        }
        Console.WriteLine(String.Format(CultureInfo.InvariantCulture, "{{\"name\":\"{0}\",\"rest\":{1},\"over\":{2},\"again\":{3},\"wrong\":{4},\"away\":{5}}}", name, rest, over, again, wrong, Math.Round(referee.AwayTime)));
    }

    // A game with keys in which the user touched the mouse, so that the pointer shows while the figure is still there.
    private static void Touched(string name, bool seen)
    {
        var referee = new Referee();
        bool held = false;
        for (double time = 0; time < 12000; time += 16)
        {
            if (time % 256 == 0) referee.See(Points(true), 0, 0, time);
            referee.Judge(time, time > 5000, seen, 0, false, !seen);
            held |= referee.Hold != null;
        }
        Console.WriteLine("{\"name\":\"" + name + "\",\"held\":" + (held ? "true" : "false") + "}");
    }

    private static void Main()
    {
        foreach (bool camera in new[] { true, false })
        {
            string way = camera ? "camera" : "keys";
            Bag(way + " bag", camera, true, 60);
            Bag(way + " forgotten", camera, true, 400);
            Bag(way + " unread", camera, false, 60);
        }
        Touched("figure there", true);
        Touched("nothing there", false);
    }
}
