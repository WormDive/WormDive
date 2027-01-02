using System;
using System.Collections.Generic;
using System.Threading;
using System.Web.Script.Serialization;

// The real code of native/Fingers.cs in front of a made-up Windows that can refuse an input. Nothing here presses a real key.
internal static class FingersWorld
{
    private const int Space = 32, J = 74, D = 68, Button = 1;
    private static readonly System.Diagnostics.Stopwatch clock = System.Diagnostics.Stopwatch.StartNew();
    private static readonly List<string> log = new List<string>();
    private static readonly HashSet<int> down = new HashSet<int>();
    private static int refuse, groups;
    private static double since, upAt, gap;

    private static int Take(List<Fingers.Stroke> strokes)
    {
        groups++;
        int taken = 0;
        foreach (Fingers.Stroke one in strokes)
        {
            if (refuse > 0 && (refuse < 100 || one.Key == refuse - 100)) { if (refuse < 100) refuse--; break; }
            double now = clock.Elapsed.TotalMilliseconds;
            if (one.Down) { if (upAt > 0) gap = now - upAt; down.Add(one.Key); } else { upAt = now; down.Remove(one.Key); }
            log.Add((one.Down ? "+" : "-") + one.Key);
            taken++;
        }
        return taken;
    }

    private static void Quiet() { for (int i = 0; i < 400; i++) { if (Fingers.Left == 0) return; Thread.Sleep(5); } }
    // A moment after the last key came up, so that one part says nothing about the next.
    private static string Said() { Thread.Sleep(30); string all = string.Join(" ", log.ToArray()); log.Clear(); upAt = gap = groups = 0; return all; }
    private static string Fails(Action act) { try { act(); return null; } catch (InvalidOperationException error) { return error.Message; } }

    private static void Main()
    {
        Fingers.Send = Take;
        Fingers.IsDown = down.Contains;
        var said = new Dictionary<string, object>();
        object combo = new object(), jump = new object(), walk = new object();

        // The jump key is pressed and let go while a combination holds it.
        Fingers.Down(combo, new[] { Space, J }, true);
        Thread.Sleep(30);
        Fingers.Down(jump, new[] { Space }, true); Thread.Sleep(70); Fingers.Up(jump); Thread.Sleep(50);
        bool held = down.Contains(Space) && down.Contains(J); double was = gap;
        Fingers.Up(combo); Quiet();
        said["combo"] = new { held = held, gap = was, log = Said() };

        // The other way round: the combination ends first.
        Fingers.Down(jump, new[] { Space }, true); Fingers.Down(combo, new[] { Space, J }, true);
        Fingers.Up(combo); held = down.Contains(Space); Fingers.Up(jump); Quiet();
        said["other"] = new { held = held, log = Said() };

        // Walking only needs the key to be down, and twice the same way is two presses for the game.
        Fingers.Down(walk, new[] { D }); Fingers.Down(combo, new[] { D, J }, true); Fingers.Up(combo);
        string first = Said();
        for (int i = 0; i < 2; i++) { Fingers.Down(combo, new[] { D }, true); Thread.Sleep(60); Fingers.Up(combo); Thread.Sleep(10); }
        held = down.Contains(D); string second = Said();
        Fingers.Down(walk, new[] { D }); string more = Said();
        Fingers.Up(walk); Quiet(); Said();
        said["walk"] = new { first = first, second = second, held = held, more = more };

        // Buttons of the mouse, held by one and clicked by another
        Fingers.Tap(new[] { Button }); int once = groups; string click = Said();
        Fingers.Down(combo, new[] { Button }, true); Fingers.Tap(new[] { Button }); Thread.Sleep(60); held = down.Contains(Button);
        Fingers.Up(combo); Quiet();
        said["button"] = new { once = once, click = click, held = held, log = Said() };

        // Two presses right after one another: the game still has to see that it was up.
        Fingers.Down(jump, new[] { J }, true); Fingers.Up(jump); Fingers.Down(combo, new[] { J }, true); Thread.Sleep(40); held = down.Contains(J); was = gap; Fingers.Up(combo); Quiet();
        said["soon"] = new { held = held, gap = was, log = Said() };

        // Taken out in the middle of a combination. What somebody else holds stays.
        Fingers.Down(jump, new[] { Space }, true); Fingers.Down(combo, new[] { Space, J }, true); Thread.Sleep(40);
        Fingers.Up(combo, true); bool gone = !down.Contains(J), stays = down.Contains(Space); Fingers.Up(jump); Quiet();
        Said(); Fingers.Down(walk, new[] { D }); Fingers.Down(combo, new[] { D }, true); Fingers.Up(combo, true); Fingers.Up(walk, true);
        bool now = !down.Contains(D); Thread.Sleep(60);
        said["taken"] = new { gone = gone, stays = stays, now = now, later = !down.Contains(D), log = Said() };

        // The user holds it too, and then lets go of it. After that it is like any other, also when nobody saw the end.
        Fingers.Down(walk, new[] { D }); Fingers.User(D, true); Fingers.Up(walk); held = down.Contains(D); string user = Said(); int left = Fingers.Left;
        down.Remove(D); Fingers.User(D, false);
        Fingers.User(16, true); down.Remove(160); Thread.Sleep(60); Fingers.Down(walk, new[] { 16 }); Fingers.Up(walk);
        said["user"] = new { held = held, log = user, left = left, stale = Said() };

        // Windows refuses to let go, one key for long and the other not at all.
        Fingers.Down(combo, new[] { Space, J }); refuse = 100 + J; Fingers.Up(combo); Thread.Sleep(150);
        bool free = !down.Contains(Space), waits = down.Contains(J); refuse = 0; Quiet();
        said["refused"] = new { free = free, waits = waits, down = down.Count, left = Fingers.Left };
        // It is wanted again before it came up.
        Fingers.Down(combo, new[] { J }); refuse = 100 + J; Fingers.Up(combo); Thread.Sleep(30); refuse = 0; Fingers.Down(walk, new[] { J }); Thread.Sleep(300); held = down.Contains(J); Fingers.Up(walk); Quiet(); Said();
        said["wanted"] = new { held = held, down = down.Count };
        // And it refuses a press: what it took of it comes up again.
        refuse = 100 + J; string error = Fails(delegate { Fingers.Down(combo, new[] { Space, J }); }), half = Fails(delegate { Fingers.Tap(new[] { Space, J }); }); refuse = 0; Quiet();
        said["press"] = new { error = error, half = half, down = down.Count, left = Fingers.Left };

        Said(); Fingers.Down(combo, new[] { Space }); Fingers.Pass(combo, walk); Fingers.Up(combo); held = down.Contains(Space); Fingers.Up(walk); Quiet();
        down.Add(J); Fingers.Owe(J); Quiet();
        said["passed"] = new { held = held, down = down.Count };

        // A play that was left: what was to go down a moment later stays up, also a click that nobody holds. What somebody else holds goes on.
        var presses = new List<string>();
        foreach (int key in new[] { J, Button })
        {
            Said(); Fingers.Down(combo, new[] { key }, true); Thread.Sleep(40); Fingers.Down(combo, new[] { key }, true); Fingers.Up(combo, true); Fingers.Settle(); Thread.Sleep(70); presses.Add(Said() + (down.Count > 0 ? " stays" : ""));
            Fingers.Down(combo, new[] { key }, true); Thread.Sleep(40); Fingers.Down(combo, new[] { key }, true); Fingers.Up(combo); Fingers.Settle(); Thread.Sleep(70); presses.Add(Said() + (down.Count > 0 ? " stays" : ""));
            Fingers.Down(walk, new[] { key }); Fingers.Tap(new[] { key }); Fingers.Settle(); Thread.Sleep(70); held = down.Contains(key); Fingers.Up(walk, true); Quiet(); presses.Add(held + " " + down.Count); Said();
        }
        said["left"] = presses;

        // The user lets go of a key where nobody sees it, and a walk that still holds it presses it again.
        Fingers.Down(walk, new[] { D }); Fingers.User(D, true); Thread.Sleep(60); down.Remove(D); Said();
        Fingers.Down(walk, new[] { D }); held = down.Contains(D); Fingers.Up(walk); Quiet();
        said["missed"] = new { held = held, log = Said(), down = down.Count };

        // What an earlier helper left. A key that the user holds repeats in the meantime, and stays. The other one comes up a little later, and a button at once.
        down.Add(J); down.Add(D); down.Add(Button);
        Fingers.Owe(J, 200); Fingers.Owe(D, 200); Fingers.Owe(Button); Thread.Sleep(30); bool button = !down.Contains(Button), still = down.Contains(D);
        Fingers.User(J, true); Quiet();
        said["owed"] = new { button = button, still = still, user = down.Contains(J), other = !down.Contains(D) };
        down.Clear(); Fingers.User(J, false);

        // The helper ends right when a press is on its way.
        Said(); Fingers.Down(walk, new[] { J }, true); Thread.Sleep(40); Fingers.Down(walk, new[] { J }, true);
        // The helper ends while keys are down, and Windows refuses at first.
        Fingers.Down(walk, new[] { D }); Fingers.Down(combo, new[] { Space, J, Button }); refuse = 6; Fingers.Close();
        Thread.Sleep(60);
        said["closed"] = Said();
        said["end"] = new { down = down.Count, after = Fails(delegate { Fingers.Down(walk, new[] { D }); }) != null && down.Count == 0 };
        Console.WriteLine(new JavaScriptSerializer().Serialize(said));
    }
}
