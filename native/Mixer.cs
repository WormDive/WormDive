using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32;

// The sound of each app by itself, as in the volume mixer of Windows, and which apps listen to a microphone.
internal static partial class SoundState
{
    // The same parts of Windows as above, with the methods that are needed here.
    [ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface ISessionAbout
    {
        [PreserveSig] int State(out int state);
        void b(); void c(); void d(); void e(); void f(); void g(); void h(); void i(); void j(); void k();
        [PreserveSig] int Process(out uint process);
        [PreserveSig] int OfWindows();
    }
    [ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface ISessionLevel
    {
        void Set(float level, IntPtr context);
        float Level();
        void Mute([MarshalAs(UnmanagedType.Bool)] bool on, IntPtr context);
        [return: MarshalAs(UnmanagedType.Bool)] bool Muted();
    }

    private sealed class Sounding
    {
        public string id, name, path, title;
        public int level;
        public bool muted = true, playing, listening, own, game, front, windows, sounds;
    }

    // All apps in the mixer. With set, a list of { id, to, mute }, it first changes those, and then tells how they really are.
    public static object Mixer(Dictionary<string, object> request)
    {
        var wanted = new Dictionary<string, Dictionary<string, object>>();
        if (request.ContainsKey("set"))
            foreach (object item in (System.Collections.IEnumerable)request["set"]) { var one = (Dictionary<string, object>)item; wanted[(string)one["id"]] = one; }
        uint self = Convert.ToUInt32(request["own"]);
        string own = PathOf(self);
        var found = new Dictionary<string, Sounding>();
        var known = new Dictionary<uint, Sounding>();
        var devices = (IDevices)new DeviceEnumerator();
        // An app can play on other speakers than the usual ones, and listen to any microphone.
        for (int flow = 0; flow < 2; flow++)
        {
            IDeviceList list = devices.List(flow, 1);
            for (int index = 0, count = list.Count(); index < count; index++)
            {
                // A device that is pulled out right now, or that somebody else has for himself
                try { Sessions(list.Item(index), flow, self, own, found, known, wanted); }
                catch (COMException) { }
            }
        }
        var games = Games();
        bool full;
        string front = Front(own, out full);
        var apps = new List<object>();
        foreach (Sounding one in found.Values)
        {
            one.game = one.path != null && games.Contains(one.path);
            one.front = one.id == front;
            apps.Add(new { one.id, one.name, one.title, file = one.path == null ? "" : Path.GetFileName(one.path), one.level, muted = one.sounds && one.muted, one.playing, one.listening, one.own, one.game, one.front, full = one.front && full, one.windows, one.sounds });
        }
        object speakers = Volume(false, null, null);
        return new { apps = apps, front = front, speakers = speakers };
    }

    private static void Sessions(IDevice device, int flow, uint self, string own, Dictionary<string, Sounding> found, Dictionary<uint, Sounding> known, Dictionary<string, Dictionary<string, object>> wanted)
    {
        ISessionList sessions = ((ISessions)Part(device, typeof(ISessions))).List();
        for (int index = 0, count = sessions.Count(); index < count; index++)
        {
            object session = sessions.Item(index);
            var about = (ISessionAbout)session;
            int state;
            uint process;
            if (about.State(out state) < 0 || state == 2) continue;
            bool windows = about.OfWindows() == 0;
            // Negative for a sound that belongs to several processes. The number is there anyway.
            about.Process(out process);
            if (process == 0 && !windows || flow == 1 && state != 1) continue;
            Sounding app;
            if (windows) { if (!found.TryGetValue("windows", out app)) found["windows"] = app = new Sounding { id = "windows", name = "System sounds", title = "", windows = true }; }
            else if (!known.TryGetValue(process, out app))
            {
                app = About(process, self, own);
                if (app == null) continue;
                Sounding before;
                // The parts of one app count together.
                if (found.TryGetValue(app.id, out before)) { if (before.title == "") before.title = app.title; app = before; }
                else found[app.id] = app;
                known[process] = app;
            }
            if (flow == 1) { app.listening = true; continue; }
            var level = (ISessionLevel)session;
            Dictionary<string, object> change;
            if (wanted.TryGetValue(app.id, out change))
            {
                if (change.ContainsKey("to")) level.Set(Math.Max(0, Math.Min(100, Convert.ToInt32(change["to"]))) / 100f, IntPtr.Zero);
                if (change.ContainsKey("mute")) level.Mute((bool)change["mute"], IntPtr.Zero);
            }
            app.sounds = true;
            app.playing |= state == 1;
            app.level = Math.Max(app.level, (int)Math.Round(level.Level() * 100));
            app.muted &= level.Muted();
        }
    }

    private static Sounding About(uint process, uint self, string own)
    {
        string path = PathOf(process);
        // Apps that are a web page inside play through a part of Windows. What they are called is known to the one that started it.
        for (int up = 0; up < 6 && path != null && Path.GetFileName(path).Equals("msedgewebview2.exe", StringComparison.OrdinalIgnoreCase); up++)
        {
            uint parent = ParentOf(process);
            string above = parent == 0 ? null : PathOf(parent);
            if (above == null) break;
            process = parent;
            path = above;
        }
        string name = null, title = "";
        try
        {
            using (Process one = Process.GetProcessById((int)process))
            {
                name = one.ProcessName;
                try { title = one.MainWindowTitle ?? ""; } catch (Exception) { }
            }
        }
        catch (ArgumentException) { return null; }
        catch (InvalidOperationException) { return null; }
        string id = (path ?? name).ToLowerInvariant();
        try { if (path != null) { string said = FileVersionInfo.GetVersionInfo(path).FileDescription; if (!String.IsNullOrEmpty(said) && said.Trim().Length > 0) name = said.Trim(); } }
        catch (Exception) { }
        return new Sounding { id = id, name = name, path = path, title = title, own = process == self || own != null && String.Equals(path, own, StringComparison.OrdinalIgnoreCase) };
    }

    // The microphones that are here, and the one that Windows gives to apps which do not ask for another one.
    public static object Inputs()
    {
        var devices = (IDevices)new DeviceEnumerator();
        IDevice current;
        string chosen = devices.Default(1, 0, out current) == 0 ? current.Id() : "";
        IDeviceList inputs = devices.List(1, 1);
        var found = new List<object>();
        for (int index = 0; index < inputs.Count(); index++)
        {
            IDevice item = inputs.Item(index);
            found.Add(new { id = item.Id(), name = Name(item), current = item.Id() == chosen });
        }
        return found;
    }

    // Windows keeps a list of what it takes for games, whatever shop they are from.
    internal static HashSet<string> Games()
    {
        var found = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        try
        {
            using (RegistryKey all = Registry.CurrentUser.OpenSubKey(@"System\GameConfigStore\Children"))
                if (all != null) foreach (string name in all.GetSubKeyNames())
                    using (RegistryKey one = all.OpenSubKey(name))
                    {
                        var path = one == null ? null : one.GetValue("MatchedExeFullPath") as string;
                        if (!String.IsNullOrEmpty(path)) found.Add(path);
                    }
        }
        catch (Exception) { }
        return found;
    }

    // The app in front, or the one behind the windows of WormDive.
    private static string Front(string own, out bool full)
    {
        full = false;
        int steps = 0;
        for (IntPtr window = GetForegroundWindow(); window != IntPtr.Zero && steps++ < 500; window = GetWindow(window, 2))
        {
            uint process, inner = 0;
            // Small helper windows and hidden ones are no app.
            if (!IsWindowVisible(window) || IsIconic(window) || (GetWindowLong(window, -20) & 0x80) != 0 || GetWindowTextLength(window) == 0) continue;
            int cloaked;
            if (DwmGetWindowAttribute(window, 14, out cloaked, 4) == 0 && cloaked != 0) continue;
            GetWindowThreadProcessId(window, out process);
            string path = PathOf(process);
            if (path == null || String.Equals(path, own, StringComparison.OrdinalIgnoreCase)) continue;
            // Apps from the store are drawn inside a frame that belongs to Windows.
            if (Path.GetFileName(path).Equals("ApplicationFrameHost.exe", StringComparison.OrdinalIgnoreCase))
            {
                EnumChildWindows(window, delegate(IntPtr child, IntPtr data) { uint other; GetWindowThreadProcessId(child, out other); if (other != process) inner = other; return inner == 0; }, IntPtr.Zero);
                if (inner != 0) path = PathOf(inner) ?? path;
            }
            Edges area;
            var screen = new Screen { size = Marshal.SizeOf(typeof(Screen)) };
            if (GetWindowRect(window, out area) && GetMonitorInfo(MonitorFromWindow(window, 2), ref screen))
                full = area.left <= screen.all.left && area.top <= screen.all.top && area.right >= screen.all.right && area.bottom >= screen.all.bottom;
            return path.ToLowerInvariant();
        }
        return null;
    }

    private static string PathOf(uint process)
    {
        IntPtr handle = OpenProcess(0x1000, false, process);
        if (handle == IntPtr.Zero) return null;
        try
        {
            var text = new StringBuilder(1024);
            int length = text.Capacity;
            return QueryFullProcessImageName(handle, 0, text, ref length) ? text.ToString() : null;
        }
        finally { CloseHandle(handle); }
    }

    private static uint ParentOf(uint process)
    {
        IntPtr handle = OpenProcess(0x1000, false, process);
        if (handle == IntPtr.Zero) return 0;
        try
        {
            var about = new IntPtr[6];
            int length;
            return NtQueryInformationProcess(handle, 0, about, IntPtr.Size * 6, out length) == 0 ? (uint)about[5].ToInt64() : 0;
        }
        finally { CloseHandle(handle); }
    }

    private delegate bool ChildFound(IntPtr window, IntPtr data);
    [StructLayout(LayoutKind.Sequential)] private struct Edges { public int left, top, right, bottom; }
    [StructLayout(LayoutKind.Sequential)] private struct Screen { public int size; public Edges all, work; public uint flags; }
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr window, uint which);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] private static extern int GetWindowLong(IntPtr window, int index);
    [DllImport("user32.dll")] private static extern int GetWindowTextLength(IntPtr window);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr window, out Edges area);
    [DllImport("user32.dll")] private static extern IntPtr MonitorFromWindow(IntPtr window, uint flags);
    [DllImport("user32.dll")] private static extern bool GetMonitorInfo(IntPtr monitor, ref Screen about);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr window, ChildFound found, IntPtr data);
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr window, int what, out int value, int size);
    [DllImport("kernel32.dll")] private static extern IntPtr OpenProcess(uint access, bool inherit, uint process);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern bool QueryFullProcessImageName(IntPtr process, int flags, StringBuilder text, ref int length);
    [DllImport("ntdll.dll")] private static extern int NtQueryInformationProcess(IntPtr process, int what, [Out] IntPtr[] about, int size, out int length);
}
