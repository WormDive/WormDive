using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

// The calls to Windows that read or change displays. The tests put a stand-in here, so they never touch a real screen.
internal interface IScreens
{
    // paths, modes: the arrangement as Windows describes it. all: also what is connected and not in use.
    void Query(bool all, out byte[] paths, out byte[] modes);
    int Arrange(byte[] paths, byte[] modes, uint flags);
    int Ask(byte[] packet);
    bool Mode(string id, int index, uint flags, ref Displays.Mode mode);
    int Change(string id, ref Displays.Mode mode, uint flags);
    void Saved();
}

// Resolution, refresh rate, direction, the main display, and which displays are in use.
// A change holds only until the time is up. Without a "keep" the old arrangement comes back from here, also when the app has
// stopped meanwhile, because nobody can answer a question on a black screen.
internal static class Displays
{
    internal static IScreens Screens = new WindowsScreens();
    private static readonly object Gate = new object();
    private static byte[] old;
    private static Action keep;
    private static System.Threading.Timer clock;
    private static int turn;

    // Where things are in the descriptions of Windows
    private const int PathSize = 72, ModeSize = 64, SourceMode = 12, Target = 20, TargetMode = 32, Kind = 36, Hertz = 48, Available = 60, X = 28, Y = 32;
    private const uint Apply = 0x80, Supplied = 0x20, Save = 0x200, Adapt = 0x400;
    private const uint Position = 0x20, Direction = 0x80, Width = 0x80000, Height = 0x100000, Frequency = 0x400000;

    public static object Do(Dictionary<string, object> request)
    {
        string order = request.ContainsKey("order") ? (string)request["order"] : "read";
        lock (Gate)
        {
            if (order == "read") return Read();
            if (order == "keep") return Keep();
            if (order == "back") return Back(request.ContainsKey("before") ? Convert.FromBase64String((string)request["before"]) : null);
            return Change(order, request);
        }
    }

    private static object Read()
    {
        byte[] paths, modes;
        Screens.Query(false, out paths, out modes);
        var found = new List<object>();
        for (int at = 0; at < paths.Length; at += PathSize)
        {
            string id = NameOf(paths, at);
            Mode now = new Mode { size = (ushort)Marshal.SizeOf(typeof(Mode)) };
            if (id == null || !Screens.Mode(id, -1, 0, ref now)) continue;
            uint above = Word(paths, at + Hertz), below = Word(paths, at + Hertz + 4);
            byte[] best = Packet(3, paths, at + Target, 80);
            bool known = Screens.Ask(best) == 0;
            uint kind = Word(paths, at + Kind);
            found.Add(new
            {
                id = id, target = TargetOf(paths, at), primary = now.x == 0 && now.y == 0,
                bounds = new { x = now.x, y = now.y, width = now.width, height = now.height },
                // 59.94 is called 60 by people, and 59 by an older part of Windows that changes it.
                hertz = now.hertz, rate = below == 0 ? now.hertz : (int)Math.Round((double)above / below), turned = now.turned,
                inside = kind == 0x80000000 || kind == 11 || kind == 13 || kind == 6,
                own = known ? new[] { (int)Word(best, 20), (int)Word(best, 24) } : null,
                hdr = Hdr(paths, at + Target), modes = Modes(id)
            });
        }
        var connected = new HashSet<string>();
        byte[] every, ignored;
        Screens.Query(true, out every, out ignored);
        for (int at = 0; at < every.Length; at += PathSize) if (Word(every, at + Available) != 0) connected.Add(TargetOf(every, at));
        return new { displays = found, connected = connected.Count, before = Convert.ToBase64String(Pack(paths, modes)) };
    }

    // Windows leaves out what the display itself does not report.
    private static List<int[]> Modes(string id)
    {
        var found = new List<int[]>();
        var seen = new HashSet<string>();
        Mode mode = new Mode { size = (ushort)Marshal.SizeOf(typeof(Mode)) };
        for (int i = 0; Screens.Mode(id, i, 0, ref mode); i++)
            if (mode.bits == 32 && (mode.looks & 2) == 0 && seen.Add(mode.width + " " + mode.height + " " + mode.hertz)) found.Add(new[] { mode.width, mode.height, mode.hertz });
        return found;
    }

    // on, off, or none when the display cannot do it. null: this Windows does not tell.
    private static string Hdr(byte[] paths, int target)
    {
        // Newer versions tell HDR from other wide colors.
        byte[] newer = Packet(15, paths, target, 36);
        if (Screens.Ask(newer) == 0) return Word(newer, 32) == 2 ? "on" : (Word(newer, 20) & 16) != 0 ? "off" : "none";
        byte[] older = Packet(9, paths, target, 32);
        if (Screens.Ask(older) != 0) return null;
        uint state = Word(older, 20);
        return (state & 1) == 0 ? "none" : (state & 2) != 0 ? "on" : "off";
    }

    private static object Change(string order, Dictionary<string, object> request)
    {
        if (old != null) throw new InvalidOperationException("Another change of the display still waits for an answer.");
        byte[] paths, modes;
        Screens.Query(false, out paths, out modes);
        Action make;
        Action stay = delegate
        {
            byte[] p, m;
            Screens.Query(false, out p, out m);
            Check(Screens.Arrange(p, m, Apply | Supplied | Save | Adapt));
        };
        if (order == "mode")
        {
            string id = (string)request["display"];
            Mode mode = Wanted(id, request);
            Check(Screens.Change(id, ref mode, 2));
            make = delegate { Check(Screens.Change(id, ref mode, 0)); };
            stay = delegate { Check(Screens.Change(id, ref mode, 1)); };
        }
        else if (order == "main" || order == "only")
        {
            byte[] p = paths, m = modes;
            if (order == "main") ToMain(p, m = (byte[])modes.Clone(), (string)request["display"]);
            else Only(ref p, ref m, (System.Collections.IEnumerable)request["targets"]);
            make = delegate { Check(Screens.Arrange(p, m, Apply | Supplied | Adapt)); };
        }
        else
        {
            uint which = order == "inside" ? 1u : order == "duplicate" ? 2u : order == "extend" ? 4u : order == "outside" ? 8u : 0;
            if (which == 0) throw new InvalidOperationException("Unknown request.");
            make = delegate { Check(Screens.Arrange(null, null, Apply | which)); };
        }
        // The clock runs before anything happens, so a change that hangs is taken back as well.
        int limit = request.ContainsKey("seconds") ? Math.Max(1, Math.Min(60, Convert.ToInt32(request["seconds"]))) * 1000 : 20000;
        old = Pack(paths, modes);
        Start(limit);
        try { make(); }
        catch (Exception) { Back(null); throw; }
        keep = stay;
        Start(limit);
        return true;
    }

    private static void Start(int limit)
    {
        if (clock != null) clock.Dispose();
        int mine = ++turn;
        clock = new System.Threading.Timer(delegate { lock (Gate) { if (mine == turn) try { Back(null); } catch (Exception) { } } }, null, limit, -1);
    }

    private static void Done()
    {
        turn++;
        if (clock != null) clock.Dispose();
        clock = null; old = null; keep = null;
    }

    // false: the time was up, and the old arrangement is back already.
    private static object Keep()
    {
        if (keep == null) return false;
        try { keep(); }
        catch (Exception) { Back(null); throw; }
        Done();
        return true;
    }

    // before: what the app remembers, for a helper that was started again after the change.
    private static object Back(byte[] before)
    {
        byte[] wanted = old ?? before;
        if (wanted == null) return false;
        Done();
        byte[] paths, modes;
        Unpack(wanted, out paths, out modes);
        if (Screens.Arrange(paths, modes, Apply | Supplied | Save) != 0 && Screens.Arrange(paths, modes, Apply | Supplied | Save | Adapt) != 0) Screens.Saved();
        return true;
    }

    // The helper ends, so nobody would take it back later.
    public static void Leave()
    {
        if (!System.Threading.Monitor.TryEnter(Gate, 5000)) return;
        try { if (old != null) Back(null); } catch (Exception) { } finally { System.Threading.Monitor.Exit(Gate); }
    }

    private static Mode Wanted(string id, Dictionary<string, object> request)
    {
        Mode now = new Mode { size = (ushort)Marshal.SizeOf(typeof(Mode)) };
        if (!Screens.Mode(id, -1, 0, ref now)) throw new InvalidOperationException("The selected display is unavailable.");
        int width = Convert.ToInt32(request["width"]), height = Convert.ToInt32(request["height"]), hertz = Convert.ToInt32(request["hertz"]), turned = Convert.ToInt32(request["turned"]);
        bool reported = now.width == width && now.height == height && now.hertz == hertz;
        foreach (int[] mode in Modes(id)) reported |= mode[0] == width && mode[1] == height && mode[2] == hertz;
        if (!reported || turned < 0 || turned > 3) throw new InvalidOperationException("The display does not offer that.");
        now.fields = Width | Height | Frequency;
        now.width = width; now.height = height; now.hertz = hertz;
        if (turned != now.turned)
        {
            now.fields |= Direction;
            if ((turned + now.turned) % 2 == 1) { now.width = height; now.height = width; }
            now.turned = turned;
        }
        return now;
    }

    // The main display is the one at 0, 0. The others keep their places beside it.
    private static void ToMain(byte[] paths, byte[] modes, string id)
    {
        for (int at = 0; at < paths.Length; at += PathSize)
            if (NameOf(paths, at) == id) { Shift(modes, (int)Word(paths, at + SourceMode) * ModeSize); return; }
        throw new InvalidOperationException("The selected display is unavailable.");
    }

    private static void Shift(byte[] modes, int from)
    {
        if (from < 0 || from >= modes.Length) throw new InvalidOperationException("Windows does not tell where the display is.");
        int x = (int)Word(modes, from + X), y = (int)Word(modes, from + Y);
        for (int at = 0; at < modes.Length; at += ModeSize)
            if (Word(modes, at) == 1) { Put(modes, at + X, (uint)((int)Word(modes, at + X) - x)); Put(modes, at + Y, (uint)((int)Word(modes, at + Y) - y)); }
    }

    // Leaves out the other displays, and everything that only belongs to them.
    private static void Only(ref byte[] paths, ref byte[] modes, System.Collections.IEnumerable targets)
    {
        var wanted = new HashSet<string>();
        foreach (object target in targets) wanted.Add((string)target);
        var left = new List<byte>();
        var used = new List<byte>();
        var places = new Dictionary<uint, uint>();
        int main = -1, first = -1;
        for (int at = 0; at < paths.Length; at += PathSize)
        {
            if (!wanted.Contains(TargetOf(paths, at))) continue;
            byte[] path = Part(paths, at, PathSize);
            foreach (int index in new[] { SourceMode, TargetMode })
            {
                uint from = Word(path, index), to;
                if (from * (long)ModeSize >= modes.Length) continue;
                if (!places.TryGetValue(from, out to))
                {
                    places[from] = to = (uint)(used.Count / ModeSize);
                    byte[] mode = Part(modes, (int)from * ModeSize, ModeSize);
                    used.AddRange(mode);
                    if (index == SourceMode) { if (first < 0) first = (int)to; if (Word(mode, X) == 0 && Word(mode, Y) == 0) main = (int)to; }
                }
                Put(path, index, to);
            }
            left.AddRange(path);
        }
        if (left.Count == 0) throw new InvalidOperationException("The selected display is unavailable.");
        paths = left.ToArray();
        modes = used.ToArray();
        Shift(modes, (main < 0 ? first : main) * ModeSize);
    }

    private static string NameOf(byte[] paths, int at)
    {
        byte[] packet = Packet(1, paths, at, 84);
        if (Screens.Ask(packet) != 0) return null;
        string name = System.Text.Encoding.Unicode.GetString(packet, 20, 64);
        int end = name.IndexOf('\0');
        return end < 0 ? name : name.Substring(0, end);
    }

    private static string TargetOf(byte[] paths, int at) { return Word(paths, at + Target) + "." + Word(paths, at + Target + 4) + "." + Word(paths, at + Target + 8); }

    // A question about one source or target: what is asked, how long it is, and the twelve bytes that name it.
    private static byte[] Packet(uint what, byte[] from, int at, int size)
    {
        var packet = new byte[size];
        Put(packet, 0, what);
        Put(packet, 4, (uint)size);
        Buffer.BlockCopy(from, at, packet, 8, 12);
        return packet;
    }

    private static byte[] Pack(byte[] paths, byte[] modes)
    {
        var all = new byte[4 + paths.Length + modes.Length];
        Put(all, 0, (uint)paths.Length);
        Buffer.BlockCopy(paths, 0, all, 4, paths.Length);
        Buffer.BlockCopy(modes, 0, all, 4 + paths.Length, modes.Length);
        return all;
    }

    private static void Unpack(byte[] all, out byte[] paths, out byte[] modes)
    {
        long length = all.Length < 4 ? 0 : Word(all, 0);
        if (length == 0 || length % PathSize != 0 || 4 + length > all.Length || (all.Length - 4 - length) % ModeSize != 0) throw new InvalidOperationException("The old arrangement of the displays is not known.");
        paths = Part(all, 4, (int)length);
        modes = Part(all, 4 + (int)length, all.Length - 4 - (int)length);
    }

    private static byte[] Part(byte[] from, int at, int size) { var part = new byte[size]; Buffer.BlockCopy(from, at, part, 0, size); return part; }
    private static uint Word(byte[] from, int at) { return BitConverter.ToUInt32(from, at); }
    private static void Put(byte[] into, int at, uint value) { Buffer.BlockCopy(BitConverter.GetBytes(value), 0, into, at, 4); }

    private static void Check(int result) { if (result != 0) throw new InvalidOperationException("Windows or the display did not accept that (" + result + ")."); }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    internal struct Mode
    {
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string device;
        public ushort version, driver, size, extra;
        public uint fields;
        public int x, y, turned, stretch;
        public short color, duplex, across, type, collate;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string form;
        public ushort dots;
        public int bits, width, height, looks, hertz, method, intent, media, dither, one, two, left, right;
    }

    private sealed class WindowsScreens : IScreens
    {
        public void Query(bool all, out byte[] paths, out byte[] modes)
        {
            uint flags = all ? 1u : 2u, count, more;
            // Something can be plugged in between the two calls.
            for (int tries = 0; ; tries++)
            {
                Check(GetDisplayConfigBufferSizes(flags, out count, out more));
                paths = new byte[count * PathSize];
                modes = new byte[more * ModeSize];
                int result = QueryDisplayConfig(flags, ref count, paths, ref more, modes, IntPtr.Zero);
                if (result == 122 && tries < 3) continue;
                Check(result);
                paths = Part(paths, 0, (int)count * PathSize);
                modes = Part(modes, 0, (int)more * ModeSize);
                return;
            }
        }

        public int Arrange(byte[] paths, byte[] modes, uint flags) { return SetDisplayConfig(paths == null ? 0 : (uint)(paths.Length / PathSize), paths, modes == null ? 0 : (uint)(modes.Length / ModeSize), modes, flags); }
        public int Ask(byte[] packet) { return DisplayConfigGetDeviceInfo(packet); }
        public bool Mode(string id, int index, uint flags, ref Displays.Mode mode) { return EnumDisplaySettingsEx(id, index, ref mode, flags); }
        public int Change(string id, ref Displays.Mode mode, uint flags) { return ChangeDisplaySettingsEx(id, ref mode, IntPtr.Zero, flags, IntPtr.Zero); }
        public void Saved() { Check(ChangeDisplaySettingsEx(null, IntPtr.Zero, IntPtr.Zero, 0, IntPtr.Zero)); }

        [DllImport("user32.dll")] private static extern int GetDisplayConfigBufferSizes(uint flags, out uint paths, out uint modes);
        [DllImport("user32.dll")] private static extern int QueryDisplayConfig(uint flags, ref uint count, [In, Out] byte[] paths, ref uint more, [In, Out] byte[] modes, IntPtr topology);
        [DllImport("user32.dll")] private static extern int SetDisplayConfig(uint count, byte[] paths, uint more, byte[] modes, uint flags);
        [DllImport("user32.dll")] private static extern int DisplayConfigGetDeviceInfo([In, Out] byte[] packet);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern bool EnumDisplaySettingsEx(string device, int index, ref Displays.Mode mode, uint flags);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int ChangeDisplaySettingsEx(string device, ref Displays.Mode mode, IntPtr window, uint flags, IntPtr extra);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int ChangeDisplaySettingsEx(string device, IntPtr mode, IntPtr window, uint flags, IntPtr extra);
    }
}
