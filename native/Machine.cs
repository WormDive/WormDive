using System;
using System.Collections.Generic;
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
            case "output": SoundState.Use((string)request["id"]); return true;
            case "handlers": return Handlers((System.Collections.IEnumerable)request["types"]);
            default: throw new InvalidOperationException("Unknown request.");
        }
    }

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
