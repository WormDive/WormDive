using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Net.NetworkInformation;
using System.Management;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Win32;

// Settings and power of the PC itself.
internal static class Machine
{
    public static object Do(Dictionary<string, object> request)
    {
        switch ((string)request["act"])
        {
            case "lock":
                if (!LockWorkStation()) throw new InvalidOperationException("Windows did not lock the PC.");
                return true;
            case "sleep":
                // Later, so that the answer still gets out.
                var later = new System.Threading.Timer(delegate { Application.SetSuspendState(PowerState.Suspend, false, false); }, null, 1500, -1);
                GC.KeepAlive(later);
                sleeping = later;
                return true;
            case "signout":
                if (!ExitWindowsEx(0, 0)) throw new InvalidOperationException("Windows did not sign out.");
                return true;
            case "empty":
                int result = SHEmptyRecycleBin(IntPtr.Zero, null, 7);
                // An empty bin reports an error as well.
                if (result != 0 && result != unchecked((int)0x8000FFFF)) throw new InvalidOperationException("Windows could not empty the Recycle Bin.");
                return true;
            case "battery":
                PowerStatus power = SystemInformation.PowerStatus;
                bool none = (power.BatteryChargeStatus & BatteryChargeStatus.NoSystemBattery) != 0 || power.BatteryLifePercent > 1;
                return new { percent = none ? (object)null : (int)Math.Round(power.BatteryLifePercent * 100), plugged = power.PowerLineStatus == PowerLineStatus.Online };
            case "theme":
                using (RegistryKey key = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"))
                    foreach (string name in new[] { "AppsUseLightTheme", "SystemUsesLightTheme" }) key.SetValue(name, (bool)request["light"] ? 1 : 0, RegistryValueKind.DWord);
                IntPtr ignored;
                SendMessageTimeout(new IntPtr(0xFFFF), 0x1A, IntPtr.Zero, "ImmersiveColorSet", 2, 500, out ignored);
                return true;
            case "brightness": return new { level = Brightness(request) };
            case "volume": return SoundState.Volume(request.ContainsKey("microphone"), request.ContainsKey("to") ? request["to"] : null, request.ContainsKey("mute") ? request["mute"] : null);
            case "outputs": return SoundState.Outputs();
            case "output": SoundState.Use((string)request["output"]); return true;
            case "busy": return Busy();
            case "network": return Network();
            case "startup": return Startup();
            case "frozen": return Frozen(0);
            // Only one that still does not answer. An app that has come back keeps its work.
            case "end": return Frozen(Convert.ToInt32(request["process"]));
            case "handlers": return Handlers((System.Collections.IEnumerable)request["types"]);
            default: throw new InvalidOperationException("Unknown request.");
        }
    }

    // What takes the most of the processor right now and of the memory. The parts of one app count together.
    private static object Busy()
    {
        var first = new Dictionary<int, double>();
        foreach (Process one in Process.GetProcesses()) using (one) try { first[one.Id] = one.TotalProcessorTime.TotalMilliseconds; } catch (Exception) { }
        var clock = Stopwatch.StartNew();
        System.Threading.Thread.Sleep(700);
        double span = clock.Elapsed.TotalMilliseconds * Environment.ProcessorCount, all = 0;
        var work = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
        var memory = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
        var names = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (Process one in Process.GetProcesses())
            using (one)
                try
                {
                    if (one.Id == 0) continue;
                    string name = one.ProcessName;
                    double size;
                    memory.TryGetValue(name, out size);
                    memory[name] = size + one.PrivateMemorySize64 / 1048576.0;
                    if (!names.ContainsKey(name)) { string title = null; try { title = one.MainModule.FileVersionInfo.FileDescription; } catch (Exception) { } if (!String.IsNullOrEmpty(title)) names[name] = title.Trim(); }
                    double before, sum;
                    if (!first.TryGetValue(one.Id, out before)) continue;
                    double used = Math.Max(0, one.TotalProcessorTime.TotalMilliseconds - before) * 100 / span;
                    work.TryGetValue(name, out sum);
                    work[name] = sum + used;
                    all += used;
                }
                catch (Exception) { }
        return new { percent = (int)Math.Round(Math.Min(100, all)), processor = Top(work, names, 1), memory = Top(memory, names, 100) };
    }

    private static List<object> Top(Dictionary<string, double> all, Dictionary<string, string> names, double least)
    {
        var order = new List<KeyValuePair<string, double>>(all);
        order.Sort(delegate(KeyValuePair<string, double> a, KeyValuePair<string, double> b) { return b.Value.CompareTo(a.Value); });
        var top = new List<object>();
        foreach (KeyValuePair<string, double> one in order)
        {
            if (top.Count == 3 || one.Value < least) break;
            top.Add(new { name = names.ContainsKey(one.Key) ? names[one.Key] : one.Key, amount = Math.Round(one.Value) });
        }
        return top;
    }

    private static object Network()
    {
        foreach (NetworkInterface one in NetworkInterface.GetAllNetworkInterfaces())
        {
            if (one.OperationalStatus != OperationalStatus.Up || one.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
            IPInterfaceProperties about = one.GetIPProperties();
            // The one that leads out of the house. Others belong to programs.
            if (about.GatewayAddresses.Count == 0) continue;
            foreach (UnicastIPAddressInformation address in about.UnicastAddresses)
                if (address.Address.AddressFamily == System.Net.Sockets.AddressFamily.InterNetwork)
                    return new { wireless = one.NetworkInterfaceType == NetworkInterfaceType.Wireless80211, address = address.Address.ToString(), speed = one.Speed / 1000000 };
        }
        return new { wireless = false, address = (string)null, speed = 0 };
    }

    // What starts with Windows and is not switched off in the Task Manager.
    private static object Startup()
    {
        const string Run = @"Software\Microsoft\Windows\CurrentVersion\Run", Said = @"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\";
        var names = new List<string>();
        // Programs for older versions of Windows have a place of their own.
        foreach (string[] place in new[] { new[] { Run, "Run" }, new[] { Run.Replace(@"Software\", @"Software\WOW6432Node\"), "Run32" } })
        foreach (RegistryKey root in new[] { Registry.CurrentUser, Registry.LocalMachine })
            using (RegistryKey key = root.OpenSubKey(place[0]))
            using (RegistryKey said = root.OpenSubKey(Said + place[1]))
                if (key != null) foreach (string name in key.GetValueNames()) if (name.Length > 0 && Starts(said, name) && !names.Contains(name)) names.Add(name);
        using (RegistryKey said = Registry.CurrentUser.OpenSubKey(Said + "StartupFolder"))
            foreach (string file in System.IO.Directory.GetFiles(Environment.GetFolderPath(Environment.SpecialFolder.Startup), "*.lnk"))
                if (Starts(said, System.IO.Path.GetFileName(file))) names.Add(System.IO.Path.GetFileNameWithoutExtension(file));
        return names;
    }

    private static bool Starts(RegistryKey said, string name)
    {
        var state = said == null ? null : said.GetValue(name) as byte[];
        return state == null || state.Length == 0 || (state[0] & 1) == 0;
    }

    private static object Frozen(int end)
    {
        var found = new List<object>();
        foreach (Process one in Process.GetProcesses())
            using (one)
                try
                {
                    if (one.MainWindowHandle == IntPtr.Zero || one.Id == Process.GetCurrentProcess().Id || end != 0 && one.Id != end || !IsHungAppWindow(one.MainWindowHandle)) continue;
                    found.Add(new { process = one.Id, title = one.MainWindowTitle, app = one.ProcessName });
                    if (end != 0) one.Kill();
                }
                catch (Exception) { if (end != 0) throw new InvalidOperationException("Windows did not let WormDive close it."); }
        return found;
    }
    [DllImport("user32.dll")] private static extern bool IsHungAppWindow(IntPtr window);

    // The apps that say they work with these types of files, and the one the user has chosen to open them.
    private static object Handlers(System.Collections.IEnumerable types)
    {
        var names = new List<string>();
        var chosen = new List<string>();
        foreach (string type in types)
        {
            try
            {
                IAssocHandlers list;
                SHAssocEnumHandlers(type, 1, out list);
                IAssocHandler one;
                uint got;
                while (names.Count < 200 && list.Next(1, out one, out got) == 0 && got == 1)
                {
                    string name;
                    if (one.GetUIName(out name) == 0 && !names.Contains(name)) names.Add(name);
                }
            }
            catch (COMException) { }
            int length = 300;
            var text = new System.Text.StringBuilder(length);
            if (AssocQueryString(0, 4, type, null, text, ref length) == 0 && names.Contains(text.ToString()) && !chosen.Contains(text.ToString())) chosen.Add(text.ToString());
        }
        return new { names = names, chosen = chosen };
    }

    [ComImport, Guid("F04061AC-1659-4a3f-A954-775AA57FC083"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAssocHandler { [PreserveSig] int GetName([MarshalAs(UnmanagedType.LPWStr)] out string name); [PreserveSig] int GetUIName([MarshalAs(UnmanagedType.LPWStr)] out string name); }
    [ComImport, Guid("973810ae-9599-4b88-9e4d-6ee98c9552da"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAssocHandlers { [PreserveSig] int Next(uint count, out IAssocHandler handler, out uint got); }
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)] private static extern void SHAssocEnumHandlers(string type, int filter, out IAssocHandlers list);
    [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)] private static extern int AssocQueryString(int flags, int what, string type, string extra, System.Text.StringBuilder text, ref int length);

    private static System.Threading.Timer sleeping;

    // to: a level. by: a change. The level afterwards, or null when no screen can do it.
    private static object Brightness(Dictionary<string, object> request)
    {
        Func<int, int> wanted = delegate(int now) { return Math.Max(0, Math.Min(100, request.ContainsKey("to") ? Convert.ToInt32(request["to"]) : now + Convert.ToInt32(request["by"]))); };
        object level = null;
        // The built-in screen of a laptop
        try
        {
            using (var search = new ManagementObjectSearcher(@"root\wmi", "SELECT InstanceName, CurrentBrightness FROM WmiMonitorBrightness"))
            using (ManagementObjectCollection found = search.Get())
                foreach (ManagementObject item in found)
                {
                    int next = wanted(Convert.ToInt32(item["CurrentBrightness"]));
                    using (var methods = new ManagementObjectSearcher(@"root\wmi", "SELECT * FROM WmiMonitorBrightnessMethods"))
                        foreach (ManagementObject method in methods.Get())
                            if ((string)method["InstanceName"] == (string)item["InstanceName"]) { method.InvokeMethod("WmiSetBrightness", new object[] { (uint)1, (byte)next }); level = next; }
                }
        }
        catch (ManagementException) { }
        // Other screens, over their cable
        EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate(IntPtr monitor, IntPtr context, IntPtr area, IntPtr data)
        {
            uint count;
            if (!GetNumberOfPhysicalMonitorsFromHMONITOR(monitor, out count) || count == 0) return true;
            var screens = new Physical[count];
            if (!GetPhysicalMonitorsFromHMONITOR(monitor, count, screens)) return true;
            try
            {
                foreach (Physical screen in screens)
                {
                    uint least, now, most;
                    if (!GetMonitorBrightness(screen.Handle, out least, out now, out most) || most <= least) continue;
                    int next = wanted((int)Math.Round((now - least) * 100.0 / (most - least)));
                    if (SetMonitorBrightness(screen.Handle, (uint)Math.Round(least + (most - least) * next / 100.0))) level = next;
                }
            }
            finally { DestroyPhysicalMonitors(count, screens); }
            return true;
        }, IntPtr.Zero);
        return level;
    }

    private delegate bool MonitorFound(IntPtr monitor, IntPtr context, IntPtr area, IntPtr data);
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct Physical { public IntPtr Handle; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Description; }
    [DllImport("user32.dll")] private static extern bool EnumDisplayMonitors(IntPtr context, IntPtr clip, MonitorFound found, IntPtr data);
    [DllImport("dxva2.dll")] private static extern bool GetNumberOfPhysicalMonitorsFromHMONITOR(IntPtr monitor, out uint count);
    [DllImport("dxva2.dll", CharSet = CharSet.Unicode)] private static extern bool GetPhysicalMonitorsFromHMONITOR(IntPtr monitor, uint count, [Out] Physical[] screens);
    [DllImport("dxva2.dll", CharSet = CharSet.Unicode)] private static extern bool DestroyPhysicalMonitors(uint count, [In] Physical[] screens);
    [DllImport("dxva2.dll")] private static extern bool GetMonitorBrightness(IntPtr screen, out uint least, out uint now, out uint most);
    [DllImport("dxva2.dll")] private static extern bool SetMonitorBrightness(IntPtr screen, uint level);
    [DllImport("user32.dll")] private static extern bool LockWorkStation();
    [DllImport("user32.dll")] private static extern bool ExitWindowsEx(uint flags, uint reason);
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] private static extern int SHEmptyRecycleBin(IntPtr window, string root, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr first, string second, uint flags, uint time, out IntPtr result);
}
