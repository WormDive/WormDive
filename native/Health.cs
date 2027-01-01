using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Management;
using System.Runtime.InteropServices;
using System.Threading;
using Microsoft.Win32;
using Microsoft.Win32.SafeHandles;

// How the PC and its parts are. Everything here only reads, needs no administrator, and installs no driver.
// What Windows does not tell stays null, so that nobody hears a guess.
internal static class Health
{
    public static object Do(Dictionary<string, object> request)
    {
        switch ((string)request["what"])
        {
            case "graphics": return Graphics();
            case "windows": return Version();
            case "disks": return Disks();
            case "heat": return new { graphics = Cards(), disks = Disks(), board = Board() };
            case "wear": return Wear();
            default: throw new InvalidOperationException("Unknown request.");
        }
    }

    // ---- Graphics cards, asked of Windows itself, which works for every maker

    private sealed class Card { public string name, id; public long memory, shared; public double? heat, load, used; public List<object> apps = new List<object>(); }

    private static List<Card> Cards()
    {
        var found = new List<Card>();
        var list = new AdapterList { Count = 0 };
        if (D3DKMTEnumAdapters2(ref list) != 0 || list.Count == 0) return found;
        int size = Marshal.SizeOf(typeof(Adapter));
        list.Adapters = Marshal.AllocHGlobal(size * (int)list.Count);
        try
        {
            if (D3DKMTEnumAdapters2(ref list) != 0) return found;
            for (int i = 0; i < list.Count; i++)
            {
                var one = (Adapter)Marshal.PtrToStructure(list.Adapters + i * size, typeof(Adapter));
                try
                {
                    byte[] type = Ask(one.Handle, 15, 4), about = Ask(one.Handle, 8, 260 * 2 * 4), room = Ask(one.Handle, 3, 24), state = Ask(one.Handle, 62, 64);
                    // One that only shows pictures, or that is a program, is no graphics card.
                    if (type == null || (type[0] & 1) == 0 || (type[0] & 4) != 0 || about == null) continue;
                    string name = System.Text.Encoding.Unicode.GetString(about, 0, 520);
                    int end = name.IndexOf('\0');
                    uint heat = state == null ? 0 : BitConverter.ToUInt32(state, 56);
                    found.Add(new Card { name = end < 0 ? name : name.Substring(0, end), id = String.Format("luid_0x{0:x8}_0x{1:x8}", one.High, one.Low),
                        memory = room == null ? 0 : BitConverter.ToInt64(room, 0), shared = room == null ? 0 : BitConverter.ToInt64(room, 16), heat = heat > 0 && heat < 1500 ? heat / 10.0 : (double?)null });
                }
                finally { var close = one.Handle; D3DKMTCloseAdapter(ref close); }
            }
        }
        finally { Marshal.FreeHGlobal(list.Adapters); }
        return found;
    }

    private static byte[] Ask(uint adapter, int what, int size)
    {
        IntPtr data = Marshal.AllocHGlobal(size);
        try
        {
            var bytes = new byte[size];
            Marshal.Copy(bytes, 0, data, size);
            var query = new AdapterQuery { Adapter = adapter, What = what, Data = data, Size = (uint)size };
            if (D3DKMTQueryAdapterInfo(ref query) != 0) return null;
            Marshal.Copy(data, bytes, 0, size);
            return bytes;
        }
        finally { Marshal.FreeHGlobal(data); }
    }

    // The same as in the Task Manager: the part of the card that has the most to do is how busy the card is.
    private static object Graphics()
    {
        List<Card> cards = Cards();
        List<KeyValuePair<string, double>>[] read = Counters(600, @"\GPU Engine(*)\Utilization Percentage", @"\GPU Adapter Memory(*)\Dedicated Usage", @"\GPU Adapter Memory(*)\Shared Usage");
        foreach (Card card in cards)
        {
            var parts = new Dictionary<string, double>();
            var apps = new Dictionary<string, Dictionary<string, double>>();
            var names = new Dictionary<int, string>();
            if (read[0] != null) foreach (KeyValuePair<string, double> one in read[0])
            {
                int at = one.Key.IndexOf(card.id, StringComparison.OrdinalIgnoreCase), process;
                if (at < 0 || !one.Key.StartsWith("pid_", StringComparison.OrdinalIgnoreCase) || !Int32.TryParse(one.Key.Substring(4, at - 5), out process)) continue;
                string part = one.Key.Substring(at);
                double sum;
                parts.TryGetValue(part, out sum);
                parts[part] = sum + one.Value;
                if (one.Value < 0.5) continue;
                // The parts of one app count together.
                if (!names.ContainsKey(process)) names[process] = NameOf(process);
                string name = names[process];
                if (name == null) continue;
                if (!apps.ContainsKey(name)) apps[name] = new Dictionary<string, double>();
                apps[name].TryGetValue(part, out sum);
                apps[name][part] = sum + one.Value;
            }
            if (read[0] != null) card.load = Math.Round(Math.Min(100, Most(parts.Values)));
            // A card without memory of its own uses that of the PC.
            List<KeyValuePair<string, double>> room = read[card.memory > 256L << 20 ? 1 : 2];
            if (room != null) foreach (KeyValuePair<string, double> one in room) if (one.Key.StartsWith(card.id, StringComparison.OrdinalIgnoreCase)) card.used = (card.used ?? 0) + one.Value;
            var order = new List<KeyValuePair<string, double>>();
            foreach (KeyValuePair<string, Dictionary<string, double>> one in apps) { double most = Most(one.Value.Values); if (most >= 3) order.Add(new KeyValuePair<string, double>(one.Key, most)); }
            order.Sort(delegate(KeyValuePair<string, double> a, KeyValuePair<string, double> b) { return b.Value.CompareTo(a.Value); });
            for (int i = 0; i < order.Count && i < 2; i++) card.apps.Add(new { name = order[i].Key, amount = Math.Min(100, Math.Round(order[i].Value)) });
        }
        return cards;
    }

    private static double Most(IEnumerable<double> all) { double most = 0; foreach (double one in all) most = Math.Max(most, one); return most; }

    private static string NameOf(int process)
    {
        try
        {
            using (Process one = Process.GetProcessById(process))
            {
                string title = null;
                try { title = one.MainModule.FileVersionInfo.FileDescription; } catch (Exception) { }
                return String.IsNullOrEmpty(title) ? one.ProcessName : title.Trim();
            }
        }
        catch (Exception) { return null; }
    }

    // Counters of Windows by their English names, which it knows in every language. One that is missing gives null.
    private static List<KeyValuePair<string, double>>[] Counters(int wait, params string[] paths)
    {
        var all = new List<KeyValuePair<string, double>>[paths.Length];
        IntPtr query;
        if (PdhOpenQuery(null, IntPtr.Zero, out query) != 0) return all;
        try
        {
            var counters = new IntPtr[paths.Length];
            for (int i = 0; i < paths.Length; i++) if (PdhAddEnglishCounter(query, paths[i], IntPtr.Zero, out counters[i]) != 0) counters[i] = IntPtr.Zero;
            PdhCollectQueryData(query);
            if (wait > 0) { Thread.Sleep(wait); PdhCollectQueryData(query); }
            int step = Marshal.SizeOf(typeof(Counted));
            for (int i = 0; i < paths.Length; i++)
            {
                uint size = 0, count = 0;
                // 0x8200: as a number with a fraction, and not cut at 100
                if (counters[i] == IntPtr.Zero || PdhGetFormattedCounterArray(counters[i], 0x8200, ref size, ref count, IntPtr.Zero) != 0x800007D2) continue;
                IntPtr data = Marshal.AllocHGlobal((int)size);
                try
                {
                    if (PdhGetFormattedCounterArray(counters[i], 0x8200, ref size, ref count, data) != 0) continue;
                    all[i] = new List<KeyValuePair<string, double>>();
                    for (int k = 0; k < count; k++)
                    {
                        var one = (Counted)Marshal.PtrToStructure(data + k * step, typeof(Counted));
                        if (one.Value.Status <= 1) all[i].Add(new KeyValuePair<string, double>(Marshal.PtrToStringUni(one.Name), one.Value.Amount));
                    }
                }
                finally { Marshal.FreeHGlobal(data); }
            }
        }
        finally { PdhCloseQuery(query); }
        return all;
    }

    // ---- Windows itself

    private static object Version()
    {
        const string Now = @"SOFTWARE\Microsoft\Windows NT\CurrentVersion", Parts = @"SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing";
        string name = "Windows", release = null;
        int build = Environment.OSVersion.Version.Build, patch = 0;
        long installed = 0, updated = 0;
        using (RegistryKey key = Registry.LocalMachine.OpenSubKey(Now))
            if (key != null)
            {
                name = key.GetValue("ProductName") as string ?? name;
                release = key.GetValue("DisplayVersion") as string ?? key.GetValue("ReleaseId") as string;
                Int32.TryParse(key.GetValue("CurrentBuildNumber") as string, out build);
                patch = Convert.ToInt32(key.GetValue("UBR") ?? 0);
                installed = Convert.ToInt64(key.GetValue("InstallDate") ?? 0) * 1000;
            }
        // The list that Windows keeps of its own updates. The daily news for the virus scanner is not in it.
        try
        {
            using (RegistryKey key = Registry.LocalMachine.OpenSubKey(Parts + @"\Packages"))
                if (key != null) foreach (string one in key.GetSubKeyNames())
                {
                    if (!one.StartsWith("Package_for_", StringComparison.OrdinalIgnoreCase)) continue;
                    using (RegistryKey about = key.OpenSubKey(one))
                    {
                        if (about == null || Convert.ToInt32(about.GetValue("CurrentState") ?? 0) != 112) continue;
                        long time = ((long)Convert.ToInt32(about.GetValue("InstallTimeHigh") ?? 0) << 32) | unchecked((uint)Convert.ToInt32(about.GetValue("InstallTimeLow") ?? 0));
                        if (time > 0) updated = Math.Max(updated, (DateTime.FromFileTimeUtc(time).Ticks - 621355968000000000) / 10000);
                    }
                }
        }
        catch (System.Security.SecurityException) { }
        return new { name = name, release = release, build = build, patch = patch, installed = installed > 0 ? (object)installed : null, updated = updated > 0 ? (object)updated : null,
            restart = There(Parts + @"\RebootPending") || There(@"SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired") };
    }

    private static bool There(string key)
    {
        try { using (RegistryKey found = Registry.LocalMachine.OpenSubKey(key)) return found != null; }
        // Only a key that exists can be closed to somebody.
        catch (System.Security.SecurityException) { return true; }
    }

    // ---- Disks

    private static List<object> Disks()
    {
        var said = new Dictionary<int, int>();
        try
        {
            using (var search = new ManagementObjectSearcher(@"root\Microsoft\Windows\Storage", "SELECT DeviceId, HealthStatus FROM MSFT_PhysicalDisk"))
            using (ManagementObjectCollection all = search.Get())
                foreach (ManagementObject one in all)
                {
                    int number;
                    if (Int32.TryParse(one["DeviceId"] as string, out number) && one["HealthStatus"] != null) said[number] = Convert.ToInt32(one["HealthStatus"]);
                }
        }
        catch (Exception) { }
        var found = new List<object>();
        for (int i = 0; i < 32; i++)
            using (SafeFileHandle disk = Open(@"\\.\PhysicalDrive" + i))
            {
                if (disk.IsInvalid) continue;
                byte[] about = Property(disk, 0, 1024), seek = Property(disk, 7, 12), warm = Property(disk, 52, 256), log = Log(disk);
                int bus = about == null ? 0 : BitConverter.ToInt32(about, 28);
                // Made of a file or by a program, so it has no health of its own.
                if (about == null || bus == 14 || bus == 15) continue;
                var size = new byte[256];
                uint got;
                bool sized = DeviceIoControl(disk, 0x700A0, null, 0, size, 256, out got, IntPtr.Zero);
                int heat = warm != null && BitConverter.ToUInt16(warm, 12) > 0 ? BitConverter.ToInt16(warm, 26) : log != null ? BitConverter.ToUInt16(log, 1) - 273 : 0, state;
                found.Add(new { name = (Words(about, 12) + " " + Words(about, 16)).Trim(), size = sized ? BitConverter.ToInt64(size, 24) : 0, solid = seek == null ? (object)null : seek[8] == 0, outside = bus == 7,
                    health = said.TryGetValue(i, out state) && state <= 2 ? (object)new[] { "good", "warning", "bad" }[state] : null, worn = log == null ? (object)null : (int)log[5], alarm = log == null ? (object)null : log[0] != 0,
                    heat = heat > 0 && heat < 120 ? (object)heat : null, hours = log == null ? (object)null : BitConverter.ToInt64(log, 128) });
            }
        return found;
    }

    private static string Words(byte[] data, int at)
    {
        int from = BitConverter.ToInt32(data, at), to = from;
        if (from <= 0 || from >= data.Length) return "";
        while (to < data.Length && data[to] != 0) to++;
        return System.Text.Encoding.ASCII.GetString(data, from, to - from).Trim();
    }

    // What a modern disk writes about itself: page 2 is its health.
    private static byte[] Log(SafeFileHandle disk)
    {
        var data = new byte[8 + 40 + 512];
        int[] ask = { 50, 0, 3, 2, 2, 0, 40, 512 };
        Buffer.BlockCopy(ask, 0, data, 0, 32);
        uint got;
        if (!DeviceIoControl(disk, 0x2D1400, data, data.Length, data, data.Length, out got, IntPtr.Zero) || got < data.Length) return null;
        int from = 8 + BitConverter.ToInt32(data, 8 + 16), heat;
        if (from < 48 || from + 512 > data.Length) return null;
        var log = new byte[512];
        Buffer.BlockCopy(data, from, log, 0, 512);
        heat = BitConverter.ToUInt16(log, 1);
        // An adapter that does not pass the question on answers with zeros.
        return heat > 200 && heat < 400 ? log : null;
    }

    // Without the right to read or write anything on it
    internal static SafeFileHandle Open(string path) { return CreateFile(path, 0, 3, IntPtr.Zero, 3, 0, IntPtr.Zero); }

    internal static byte[] Property(SafeFileHandle device, int what, int size)
    {
        var ask = new byte[12];
        ask[0] = (byte)what;
        var said = new byte[size];
        uint got;
        return DeviceIoControl(device, 0x2D1400, ask, ask.Length, said, size, out got, IntPtr.Zero) && got > 8 ? said : null;
    }

    // ---- Temperature of the board. Many PCs have none, or one that never changes, and those read as room temperature.

    private static object Board()
    {
        List<KeyValuePair<string, double>> read = Counters(0, @"\Thermal Zone Information(*)\Temperature")[0];
        double most = 0;
        if (read != null) foreach (KeyValuePair<string, double> one in read) most = Math.Max(most, one.Value - 273);
        return most >= 32 && most < 125 ? (object)(int)Math.Round(most) : null;
    }

    // ---- Battery: what it held when it was new, and what it holds now. Newer parts of Windows are asked by name, so nothing more is needed to build this.

    private static object Wear()
    {
        object made = null, holds = null;
        try
        {
            Type type = Type.GetType("Windows.Devices.Power.Battery, Windows.Devices, ContentType=WindowsRuntime");
            object all = type == null ? null : type.GetProperty("AggregateBattery").GetValue(null, null), report = all == null ? null : type.GetMethod("GetReport").Invoke(all, null);
            if (report != null)
            {
                made = report.GetType().GetProperty("DesignCapacityInMilliwattHours").GetValue(report, null);
                holds = report.GetType().GetProperty("FullChargeCapacityInMilliwattHours").GetValue(report, null);
            }
        }
        catch (Exception) { }
        var power = System.Windows.Forms.SystemInformation.PowerStatus;
        return new { battery = (power.BatteryChargeStatus & System.Windows.Forms.BatteryChargeStatus.NoSystemBattery) == 0 && power.BatteryLifePercent <= 1, made = made, holds = holds };
    }

    [StructLayout(LayoutKind.Sequential)] private struct AdapterList { public uint Count; public IntPtr Adapters; }
    [StructLayout(LayoutKind.Sequential)] private struct Adapter { public uint Handle, Low; public int High; public uint Sources; public int Moves; }
    [StructLayout(LayoutKind.Sequential)] private struct AdapterQuery { public uint Adapter; public int What; public IntPtr Data; public uint Size; }
    [StructLayout(LayoutKind.Sequential)] private struct CountedValue { public uint Status; public double Amount; }
    [StructLayout(LayoutKind.Sequential)] private struct Counted { public IntPtr Name; public CountedValue Value; }
    [DllImport("gdi32.dll")] private static extern int D3DKMTEnumAdapters2(ref AdapterList list);
    [DllImport("gdi32.dll")] private static extern int D3DKMTQueryAdapterInfo(ref AdapterQuery query);
    [DllImport("gdi32.dll")] private static extern int D3DKMTCloseAdapter(ref uint adapter);
    [DllImport("pdh.dll", CharSet = CharSet.Unicode, EntryPoint = "PdhOpenQueryW")] private static extern uint PdhOpenQuery(string source, IntPtr context, out IntPtr query);
    [DllImport("pdh.dll", CharSet = CharSet.Unicode, EntryPoint = "PdhAddEnglishCounterW")] private static extern uint PdhAddEnglishCounter(IntPtr query, string path, IntPtr context, out IntPtr counter);
    [DllImport("pdh.dll")] private static extern uint PdhCollectQueryData(IntPtr query);
    [DllImport("pdh.dll", CharSet = CharSet.Unicode, EntryPoint = "PdhGetFormattedCounterArrayW")] private static extern uint PdhGetFormattedCounterArray(IntPtr counter, uint format, ref uint size, ref uint count, IntPtr data);
    [DllImport("pdh.dll")] private static extern uint PdhCloseQuery(IntPtr query);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern SafeFileHandle CreateFile(string path, uint access, uint share, IntPtr security, uint how, uint flags, IntPtr template);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool DeviceIoControl(SafeFileHandle device, uint code, byte[] input, int inputSize, byte[] output, int outputSize, out uint got, IntPtr overlapped);
}
