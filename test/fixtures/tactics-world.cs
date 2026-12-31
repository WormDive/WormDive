using System;
using System.Collections.Generic;
using System.Globalization;

// Made-up numbers for the feet, the health bar, and the trying out of recorded movement. Prints one line of JSON for each.
internal static class Tactics
{
    private static readonly CultureInfo Plain = CultureInfo.InvariantCulture;
    private static void Say(string text, params object[] values) { Console.WriteLine(string.Format(Plain, text, values)); }

    private static void Walk(string kind, Action<PlayStyle> set, bool seen, double size, bool above, double awayX, double health)
    {
        var style = new PlayStyle();
        set(style);
        var feet = new Feet(style, 3);
        int left = 0, right = 0, up = 0, down = 0, all = 0;
        for (double time = 1000; time < 61000; time += 10)
        {
            Walker.Keys keys = feet.Decide(seen, size, above, awayX, 0, health, time);
            if (keys.Left) left++; if (keys.Right) right++; if (keys.Up) up++; if (keys.Down) down++; all++;
        }
        Say("{{\"kind\":\"{0}\",\"left\":{1:0.00},\"right\":{2:0.00},\"up\":{3:0.00},\"down\":{4:0.00}}}", kind, left / (double)all, right / (double)all, up / (double)all, down / (double)all);
    }

    private static int[] Row(double share, int color, int behind)
    {
        var row = new int[200];
        for (int i = 0; i < row.Length; i++) row[i] = i < share * row.Length ? color : behind;
        return row;
    }

    private static void Main()
    {
        Walk("still", delegate { }, true, 0.2, false, 0, -1);
        Walk("strafe", delegate(PlayStyle style) { style.Set("strafe", 1); }, true, 0.2, false, 0, -1);
        Walk("nobody", delegate(PlayStyle style) { style.Set("strafe", 1); style.Set("close", 0.5); }, false, 0, false, 0, -1);
        Walk("closer", delegate(PlayStyle style) { style.Set("close", 0.5); }, true, 0.2, false, 0, -1);
        Walk("further", delegate(PlayStyle style) { style.Set("close", 0.1); }, true, 0.2, false, 0, -1);
        Walk("weak", delegate(PlayStyle style) { style.Set("retreat", 0.4); style.Set("close", 0.5); }, true, 0.2, false, 0, 0.2);
        Walk("strong", delegate(PlayStyle style) { style.Set("retreat", 0.4); }, true, 0.2, false, 0, 0.9);
        Walk("above", delegate(PlayStyle style) { style.Set("close", 0.2); }, true, 0.8, true, 300, -1);

        var ready = new Feet(new PlayStyle(), 1);
        double at = 0; int early = 0;
        for (double time = 1000; time < 9000; time += 10)
        {
            // It shoots until 4000 and then nobody is there.
            bool seen = time < 4000;
            if (ready.Reload(seen, seen, time)) { if (at == 0) at = time; else early++; }
        }
        Say("{{\"kind\":\"reload\",\"at\":{0:0},\"more\":{1}}}", at, early);

        var bar = new Bar();
        var shares = new List<string>();
        int green = 0x30d050, yellow = 0xe0c030, red = 0xd03020, dark = 0x202428;
        foreach (var one in new[] { Tuple.Create(1.0, green), Tuple.Create(0.8, green), Tuple.Create(0.5, yellow), Tuple.Create(0.2, red), Tuple.Create(0.0, red), Tuple.Create(1.0, green) })
        {
            bar.See(Row(one.Item1, one.Item2, dark));
            shares.Add(bar.Share.ToString("0.00", Plain));
        }
        Say("{{\"kind\":\"bar\",\"shares\":[{0}],\"lost\":{1:0.00}}}", string.Join(",", shares), bar.Lost);

        // Targets that go from side to side. Some ways to aim at them do better than others, and it has to be seen on the recording alone.
        var film = new List<Rehearsal.Step>();
        for (int id = 1; id <= 40; id++)
            for (double time = 0; time < 1500; time += 7)
                film.Add(new Rehearsal.Step { Id = id, At = id * 1000 + time, X = 300 * Math.Sin((time + id * 700) / 400), Y = (id * 53 % 200) - 100, W = 30, H = 40 });
        film.Sort(delegate(Rehearsal.Step a, Rehearsal.Step b) { return a.At.CompareTo(b.At); });
        var watch = System.Diagnostics.Stopwatch.StartNew();
        foreach (string dial in new[] { "ahead=0", "ahead=60", "pause=400", "near=0.4" })
        {
            var style = new PlayStyle();
            string[] parts = dial.Split('=');
            style.Set(parts[0], double.Parse(parts[1], Plain));
            Say("{{\"kind\":\"{0}\",\"camera\":{1:0.0},\"cursor\":{2:0.0},\"hold\":{3:0.0},\"late\":{4:0.0}}}", dial,
                Rehearsal.Try(film, Pilot.Way.Camera, Pilot.Fire.Tap, 1600, 900, 40, 90, 0, style), Rehearsal.Try(film, Pilot.Way.Cursor, Pilot.Fire.Tap, 1600, 900, 40, 90, 0, style),
                Rehearsal.Try(film, Pilot.Way.Camera, Pilot.Fire.Hold, 1600, 900, 40, 90, 0, style), Rehearsal.Try(film, Pilot.Way.Camera, Pilot.Fire.Tap, 1600, 900, 40, 90, 60, style));
        }
        Say("{{\"kind\":\"time\",\"ms\":{0}}}", watch.ElapsedMilliseconds);
    }
}
