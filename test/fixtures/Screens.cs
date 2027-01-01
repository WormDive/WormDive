using System;
using System.Collections.Generic;
using System.Web.Script.Serialization;

// Two displays that exist only here. native/Displays.cs works on them as it does on those of Windows.
internal sealed class TwoScreens : IScreens
{
    private byte[] paths = new byte[0], modes = new byte[0], savedPaths, savedModes;
    public readonly List<string> Calls = new List<string>();
    public bool Refuses, Hangs;
    private static readonly int[][] Left = { new[] { 1920, 1080, 144 }, new[] { 1920, 1080, 60 }, new[] { 1920, 1080, 59 }, new[] { 1280, 720, 60 }, new[] { 1024, 768, 60 } };
    private static readonly int[][] Right = { new[] { 3840, 2160, 60 }, new[] { 2560, 1440, 60 }, new[] { 1920, 1080, 60 } };

    public TwoScreens() { Extend(); Saves(); }

    private void Extend() { paths = new byte[0]; modes = new byte[0]; Add(0, 0, 0, 1920, 1080, 144); Add(1, 1, 1920, 2560, 1440, 60); }
    private void Saves() { savedPaths = (byte[])paths.Clone(); savedModes = (byte[])modes.Clone(); }
    private static void Put(byte[] into, int at, int value) { Buffer.BlockCopy(BitConverter.GetBytes(value), 0, into, at, 4); }
    private static int Word(byte[] from, int at) { return BitConverter.ToInt32(from, at); }

    private void Add(int source, int target, int x, int width, int height, int hertz)
    {
        int path = paths.Length, mode = modes.Length;
        Array.Resize(ref paths, path + 72);
        Array.Resize(ref modes, mode + 128);
        Put(paths, path + 8, source); Put(paths, path + 12, mode / 64); Put(paths, path + 28, 100 + target); Put(paths, path + 32, mode / 64 + 1);
        // The left one is built in.
        Put(paths, path + 36, target == 0 ? unchecked((int)0x80000000) : 5); Put(paths, path + 40, 1); Put(paths, path + 48, hertz * 1000); Put(paths, path + 52, 1000); Put(paths, path + 60, 1);
        Put(modes, mode, 1); Put(modes, mode + 4, source); Put(modes, mode + 16, width); Put(modes, mode + 20, height); Put(modes, mode + 28, x);
        Put(modes, mode + 64, 2); Put(modes, mode + 68, 100 + target);
    }

    public void Query(bool all, out byte[] p, out byte[] m)
    {
        p = (byte[])paths.Clone(); m = (byte[])modes.Clone();
        if (!all) return;
        p = new byte[144];
        for (int i = 0; i < 2; i++) { Put(p, i * 72 + 28, 100 + i); Put(p, i * 72 + 60, 1); }
    }

    public int Arrange(byte[] p, byte[] m, uint flags)
    {
        Calls.Add("arrange " + (p == null ? 0 : p.Length / 72) + " " + flags.ToString("x"));
        if (Refuses) return 87;
        if (p == null)
        {
            if ((flags & 15) == 4) Extend();
            else
            {
                paths = new byte[0]; modes = new byte[0];
                if ((flags & 15) != 8) Add(0, 0, 0, 1920, 1080, 60);
                if ((flags & 15) != 1) Add(0, 1, 0, 1920, 1080, 60);
            }
            if (Hangs) throw new InvalidOperationException("The driver stopped.");
            return 0;
        }
        paths = (byte[])p.Clone(); modes = (byte[])m.Clone();
        if ((flags & 0x200) != 0) Saves();
        return 0;
    }

    private int At(string id) { for (int at = 0; at < paths.Length; at += 72) if (@"\\.\DISPLAY" + (Word(paths, at + 8) + 1) == id) return at; return -1; }

    public int Ask(byte[] packet)
    {
        int what = Word(packet, 0), id = Word(packet, 16);
        if (what == 1) { byte[] name = System.Text.Encoding.Unicode.GetBytes(@"\\.\DISPLAY" + (id + 1)); Buffer.BlockCopy(name, 0, packet, 20, name.Length); return 0; }
        if (what == 3) { Put(packet, 20, id == 100 ? 1920 : 3840); Put(packet, 24, id == 100 ? 1080 : 2160); return 0; }
        if (what == 9) { Put(packet, 20, id == 100 ? 0 : 3); return 0; }
        return 87;
    }

    public bool Mode(string id, int index, uint flags, ref Displays.Mode mode)
    {
        int at = At(id);
        if (at < 0) return false;
        int source = Word(paths, at + 12) * 64, turned = Word(paths, at + 40) - 1;
        mode.bits = 32; mode.turned = turned;
        if (index < 0)
        {
            mode.width = Word(modes, source + 16); mode.height = Word(modes, source + 20); mode.hertz = Word(paths, at + 48) / 1000; mode.x = Word(modes, source + 28); mode.y = Word(modes, source + 32);
            return true;
        }
        int[][] all = id.EndsWith("1") ? Left : Right;
        if (index >= all.Length) return false;
        mode.width = all[index][turned % 2]; mode.height = all[index][1 - turned % 2]; mode.hertz = all[index][2];
        return true;
    }

    public int Change(string id, ref Displays.Mode mode, uint flags)
    {
        Calls.Add("change " + mode.width + "x" + mode.height + " " + mode.hertz + " " + mode.turned + " " + flags);
        if (Refuses) return -2;
        if (flags == 2) return 0;
        int at = At(id), source = Word(paths, at + 12) * 64;
        Put(modes, source + 16, mode.width); Put(modes, source + 20, mode.height); Put(paths, at + 48, mode.hertz * 1000); Put(paths, at + 40, mode.turned + 1);
        if (flags == 1) Saves();
        return 0;
    }

    public void Saved() { Calls.Add("saved"); paths = (byte[])savedPaths.Clone(); modes = (byte[])savedModes.Clone(); }
}

internal static class Program
{
    private static void Main()
    {
        var screens = new TwoScreens();
        Displays.Screens = screens;
        var json = new JavaScriptSerializer();
        for (string line; (line = Console.ReadLine()) != null;)
        {
            var request = json.Deserialize<Dictionary<string, object>>(line);
            object result = null;
            string error = null;
            try
            {
                string act = (string)request["act"];
                if (act == "calls") { result = screens.Calls.ToArray(); screens.Calls.Clear(); }
                else if (act == "refuse") screens.Refuses = (bool)request["on"];
                else if (act == "hang") screens.Hangs = (bool)request["on"];
                else if (act == "leave") Displays.Leave();
                else result = Displays.Do(request);
            }
            catch (Exception problem) { error = problem.Message; }
            Console.WriteLine(json.Serialize(new { id = request["id"], result = result, error = error }));
        }
    }
}
