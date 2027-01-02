using System;
using System.Collections.Generic;
using System.Threading;

// Every key and every button of the mouse that WormDive presses goes down and comes up here, whoever wants it: a click, a shortcut, a rule, a play, a walk.
// More than one can want the same key at a time. So it is noted who holds it, and it only comes up when the last one lets go. What Windows refuses to let go
// is tried again in the background, until it works or the helper ends. Mouse buttons have the numbers 1, 2, and 4, as in Windows.
// Nothing here knows Windows, so test/fixtures/fingers-world.cs can refuse an input as often as it likes.
internal static class Fingers
{
    public struct Stroke { public int Key; public bool Down; }

    public const string Refusal = "Windows rejected the input. Check which window has focus and whether it is elevated.";
    // Takes the strokes in one go, and says how many of them were taken.
    public static Func<List<Stroke>, int> Send;
    // Whether the key is down for Windows, whoever pressed it.
    public static Func<int, bool> IsDown;
    // Hears of each key that goes down or comes up because of this.
    public static Action<int, bool> Noted;

    // Down: it is down because of this. Again: when it goes down once more, or -1. Until: it stays down at least until then, so that a game sees it.
    private sealed class One { public int Key; public List<object> Owners = new List<object>(); public bool Down; public double Again = -1, Until; public int Wait; }

    // Games look at the keys once for each of their pictures, and miss what is over sooner.
    private const int Gap = 20, Least = 25;
    private static readonly List<One> keys = new List<One>();
    private static readonly object gate = new object();
    private static readonly double[] cameUp = new double[256];
    // What the user holds. It is written while Windows waits for the answer, so nobody takes a lock for it.
    private static readonly bool[] theirs = new bool[256];
    private static readonly double[] theirsAt = new double[256];
    private static readonly System.Diagnostics.Stopwatch clock = System.Diagnostics.Stopwatch.StartNew();
    private static bool works, closed;

    private static double Time { get { return clock.Elapsed.TotalMilliseconds; } }
    public static int Left { get { lock (gate) return keys.Count; } }

    // Shift, Control, and Alt without a side are the left ones.
    private static int Named(int key) { return key == 16 ? 160 : key == 17 ? 162 : key == 18 ? 164 : key & 255; }

    // An input of the user, and not one of WormDive
    public static void User(int key, bool down) { theirsAt[Named(key)] = Time; theirs[Named(key)] = down; }

    // who: presses them, and has to let go of them again. fresh: the game has to see a press. When all of them are down already, the last one comes up first
    // and goes down again. Without it, one that is down just stays down.
    public static void Down<T>(object who, IEnumerable<T> wanted, bool fresh = false) where T : IConvertible
    {
        lock (gate)
        {
            if (closed) throw new InvalidOperationException("Desktop control was stopped.");
            List<One> list = Ones(wanted);
            if (list.Count == 0) return;
            // Then it came up for Windows too, so it has to go down once more.
            foreach (One one in list) if (Missed(one.Key)) one.Down = false;
            double now = Time;
            One last = list[list.Count - 1];
            bool again = fresh && list.TrueForAll(delegate(One one) { return one.Down || one.Again >= 0 || now - cameUp[one.Key] < Gap; });
            var strokes = new List<Stroke>();
            foreach (One one in list)
            {
                bool mine = one.Owners.Contains(who);
                if (!mine) one.Owners.Add(who);
                if (again && one == last && !theirs[one.Key])
                {
                    if (one.Down) strokes.Add(new Stroke { Key = one.Key });
                    if (one.Again < 0) one.Again = one.Down ? now + Gap : cameUp[one.Key] + Gap;
                    one.Until = one.Again + Least;
                }
                // Whoever holds it already and presses it again has seen that it is up.
                else if (one.Again < 0 && (!one.Down || mine || again)) strokes.Add(new Stroke { Key = one.Key, Down = true });
            }
            if (!Put(strokes)) { LetGo(who, list, true); throw new InvalidOperationException(Refusal); }
            Wake();
        }
    }

    // Presses them once. What nobody holds goes down and comes up in one go, so that no input of the user gets in between.
    public static void Tap<T>(IEnumerable<T> wanted) where T : IConvertible
    {
        lock (gate)
        {
            var who = new object();
            var given = new List<T>(wanted);
            if (closed || Ones(given).Exists(delegate(One one) { return one.Down || one.Again >= 0 || theirs[one.Key]; })) { Down(who, given, true); Up(who); return; }
            List<One> list = Ones(given);
            var strokes = new List<Stroke>();
            foreach (One one in list) strokes.Add(new Stroke { Key = one.Key, Down = true });
            for (int i = list.Count - 1; i >= 0; i--) strokes.Add(new Stroke { Key = list[i].Key });
            bool all = Put(strokes);
            Tidy();
            Wake();
            if (!all) throw new InvalidOperationException(Refusal);
        }
    }

    // Lets go of everything that this one holds. atOnce: also of what was to go down only now. It never fails.
    public static void Up(object who, bool atOnce = false) { LetGo(who, null, atOnce); }
    public static void Up<T>(object who, IEnumerable<T> which, bool atOnce = false) where T : IConvertible { lock (gate) LetGo(who, Ones(which), atOnce); }

    private static void LetGo(object who, List<One> which, bool atOnce)
    {
        lock (gate)
        {
            double now = Time;
            // The last one that went down comes up first.
            for (int i = keys.Count - 1; i >= 0; i--)
            {
                One one = keys[i];
                if (which != null && !which.Contains(one) || !one.Owners.Remove(who) || one.Owners.Count > 0) continue;
                if (atOnce) { one.Again = -1; one.Until = 0; }
                if (one.Again < 0 && one.Until <= now) Release(one, now);
            }
            Tidy();
            Wake();
        }
    }

    // What one held is held by the other from now on.
    public static void Pass(object from, object to)
    {
        lock (gate) foreach (One one in keys) if (one.Owners.Remove(from) && !one.Owners.Contains(to)) one.Owners.Add(to);
    }

    // The hands stop here, because a play ends, the user takes over, or another window came forward. What was pressed only once and did not go down yet stays up.
    public static void Settle()
    {
        lock (gate)
        {
            foreach (One one in keys) if (one.Owners.Count == 0 && one.Again >= 0) { one.Again = -1; one.Until = 0; }
            Tidy();
            Wake();
        }
    }

    // It is down and nobody holds it, such as what an earlier helper left. wait: for so long it can still show that the user holds it.
    public static void Owe(int key, int wait = 0) { lock (gate) { One one = Of(Named(key)); one.Down = true; if (wait > 0) one.Until = Time + wait; Wake(); } }

    // The helper ends. Nothing goes down any more, and there is a moment to let go of everything.
    public static void Close()
    {
        for (double until = Time + 1500; ; Thread.Sleep(10))
        {
            lock (gate)
            {
                closed = true;
                for (int i = keys.Count - 1; i >= 0; i--) { keys[i].Owners.Clear(); keys[i].Again = -1; Release(keys[i], Time); }
                Tidy();
                if (keys.Count == 0 || Time > until) return;
            }
        }
    }

    private static List<One> Ones<T>(IEnumerable<T> wanted) where T : IConvertible
    {
        var list = new List<One>();
        foreach (T key in wanted) { int name = Named(Convert.ToInt32(key)); if (name > 0 && !list.Exists(delegate(One one) { return one.Key == name; })) list.Add(Of(name)); }
        return list;
    }

    private static One Of(int key)
    {
        One one = keys.Find(delegate(One other) { return other.Key == key; });
        if (one != null) return one;
        Missed(key);
        keys.Add(one = new One { Key = key });
        return one;
    }

    // An end that nobody saw, such as while Windows asked for a password, would leave the key down for ever. Right after the user pressed it, Windows may not
    // know that yet.
    private static bool Missed(int key)
    {
        if (!theirs[key] || IsDown == null || Time - theirsAt[key] < 50 || IsDown(key)) return false;
        theirs[key] = false;
        return true;
    }

    private static bool Put(List<Stroke> strokes)
    {
        if (strokes.Count == 0) return true;
        int taken = Send(strokes);
        for (int i = 0; i < taken && i < strokes.Count; i++) Note(Of(strokes[i].Key), strokes[i].Down);
        return taken >= strokes.Count;
    }

    private static void Note(One one, bool down)
    {
        one.Down = down; one.Wait = 0;
        if (!down) cameUp[one.Key] = Time;
        if (Noted != null) Noted(one.Key, down);
    }

    private static void Release(One one, double now)
    {
        if (!one.Down) return;
        // The user holds it too, and lets go of it with the own hand.
        if (theirs[one.Key]) { Note(one, false); return; }
        if (!Put(new List<Stroke> { new Stroke { Key = one.Key } })) Later(one, now);
    }

    private static void Later(One one, double now) { one.Wait = one.Wait == 0 ? 20 : Math.Min(500, one.Wait * 2); one.Until = now + one.Wait; }

    private static void Tidy() { keys.RemoveAll(delegate(One one) { return one.Owners.Count == 0 && !one.Down && one.Again < 0; }); }

    private static bool Due(One one, out double at)
    {
        at = one.Again >= 0 ? one.Again : one.Until;
        return one.Again >= 0 || one.Down && one.Owners.Count == 0;
    }

    private static void Wake()
    {
        double at;
        if (!keys.Exists(delegate(One one) { return Due(one, out at); })) return;
        if (works) { Monitor.Pulse(gate); return; }
        works = true;
        new Thread(Work) { IsBackground = true, Priority = ThreadPriority.AboveNormal }.Start();
    }

    private static void Work()
    {
        lock (gate)
        {
            while (true)
            {
                double now = Time, next = double.MaxValue, at;
                foreach (One one in keys.ToArray())
                {
                    if (!Due(one, out at)) continue;
                    if (at <= now)
                    {
                        if (one.Again < 0) Release(one, now);
                        else if (Put(new List<Stroke> { new Stroke { Key = one.Key, Down = true } })) { one.Again = -1; one.Until = now + Least; }
                        // Nobody waits for a press that came too late. Whoever still holds it wants it down.
                        else if (one.Owners.Count == 0) one.Again = -1;
                        else { Later(one, now); one.Again = one.Until; }
                    }
                    if (Due(one, out at)) next = Math.Min(next, at);
                }
                Tidy();
                if (next == double.MaxValue) { works = false; return; }
                Monitor.Wait(gate, Math.Max(1, (int)Math.Ceiling(next - Time)));
            }
        }
    }
}
