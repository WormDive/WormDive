using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;
using System.Web.Script.Serialization;

// The notes of native/Desktop.cs about the keys that are down, in a folder of the test, in front of a made-up Windows.
internal static partial class Desktop
{
    private const uint appProcess = 7;
    private static readonly HashSet<int> down = new HashSet<int>();
    private static bool Held(int key) { lock (down) return down.Contains(key); }
    private static int Take(List<Fingers.Stroke> strokes) { lock (down) foreach (Fingers.Stroke one in strokes) if (one.Down) down.Add(one.Key); else down.Remove(one.Key); return strokes.Count; }

    private static void Main()
    {
        Fingers.Send = Take;
        Fingers.IsDown = Held;
        string file = Path.Combine(Path.GetTempPath(), "wormdive-held-" + appProcess), error = null;
        // Larger than it ever was
        File.WriteAllBytes(file, new byte[300]);
        try { HeldNotes.Open(true); } catch (Exception wrong) { error = wrong.GetType().Name; }
        object walk = new object();
        Fingers.Down(walk, new[] { 87 }); Fingers.Up(walk);
        HeldNotes.Close();
        bool damaged = error == null && !File.Exists(file);
        // Two keys and a button were down when the last helper crashed, and one more that is up by now. The user holds one of the keys, so it repeats.
        var left = new byte[256];
        left[1] = left[65] = left[68] = left[87] = 1;
        File.WriteAllBytes(file, left);
        down.Add(1); down.Add(65); down.Add(68);
        HeldNotes.Open(true);
        Thread.Sleep(100);
        bool button = Held(1), early = Held(68);
        Fingers.User(65, true);
        Thread.Sleep(500);
        bool theirs = Held(65), ours = Held(68);
        HeldNotes.Close();
        Console.WriteLine(new JavaScriptSerializer().Serialize(new { error = error, damaged = damaged, button = button, early = early, theirs = theirs, ours = ours, gone = !File.Exists(file) }));
    }
}
