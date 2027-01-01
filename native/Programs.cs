using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Threading;

// The programs and services that run on this PC, also those without a window.
// What Windows needs is told by what it is and never by a list of names, so it holds on every PC.
internal static class Programs
{
    private sealed class One
    {
        public int Id, Parent;
        public long Started, Memory;
        public string Name, File;
        // Why it has to stay: "windows", "taskbar", "wormdive", or "other" for one that belongs to somebody else. Null: it may be ended.
        public string Kept;
        public bool Window, Mine;
    }

    public static object Do(Dictionary<string, object> request)
    {
        switch ((string)request["act"])
        {
            case "programs": return List();
            case "endProgram": return End((System.Collections.IEnumerable)request["processes"]);
            case "priority": return Priority((System.Collections.IEnumerable)request["processes"], request.ContainsKey("to") ? (string)request["to"] : null, request.ContainsKey("by") ? Convert.ToInt32(request["by"]) : 0);
            case "taskbar": return Taskbar();
            case "services": return Services();
            default: throw new InvalidOperationException("Unknown request.");
        }
    }

    // All parts of one program count together, by the file they were started from.
    private static object List()
    {
        var groups = new Dictionary<string, List<One>>(StringComparer.OrdinalIgnoreCase);
        foreach (One one in Look().Values)
        {
            // Nothing can be told about what belongs to Windows or to somebody else, and nobody asks for it by its file.
            string key = one.File ?? one.Name;
            List<One> group;
            if (!groups.TryGetValue(key, out group)) groups[key] = group = new List<One>();
            group.Add(one);
        }
        var found = new List<object>();
        foreach (List<One> group in groups.Values)
        {
            group.Sort(delegate(One a, One b) { return a.Started.CompareTo(b.Started); });
            var processes = new List<object>();
            double memory = 0;
            foreach (One one in group)
            {
                processes.Add(new { id = one.Id, started = one.Started.ToString(), kept = one.Kept, window = one.Window });
                memory += one.Memory / 1048576.0;
            }
            // tool: it comes with Windows, such as a command window that another program uses.
            found.Add(new { name = group[0].Name, title = Title(group[0]), tool = Inside(group[0]), memory = Math.Round(memory), processes = processes });
        }
        return found;
    }

    // A program can have another name than its file. Reading it takes a while, so each file is read once.
    private static readonly Dictionary<string, string> Titles = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
    private static string Title(One one)
    {
        if (one.File == null) return one.Name;
        lock (Titles)
        {
            string title;
            if (Titles.TryGetValue(one.File, out title)) return title;
            try { title = FileVersionInfo.GetVersionInfo(one.File).FileDescription; } catch (Exception) { }
            return Titles[one.File] = String.IsNullOrWhiteSpace(title) ? one.Name : title.Trim();
        }
    }

    private static readonly string Folder = Environment.GetFolderPath(Environment.SpecialFolder.Windows).TrimEnd('\\') + "\\";
    private static bool Inside(One one) { return one.File != null && one.File.StartsWith(Folder, StringComparison.OrdinalIgnoreCase); }

    private static Dictionary<int, One> Look()
    {
        var all = new Dictionary<int, One>();
        IntPtr list = CreateToolhelp32Snapshot(2, 0);
        if (list == new IntPtr(-1)) throw new InvalidOperationException("Windows did not say what is running.");
        try
        {
            var entry = new Entry { Size = (uint)Marshal.SizeOf(typeof(Entry)) };
            for (bool more = Process32First(list, ref entry); more; more = Process32Next(list, ref entry))
                all[(int)entry.Id] = new One { Id = (int)entry.Id, Parent = (int)entry.Parent, Name = Path.GetFileNameWithoutExtension(entry.File) };
        }
        finally { CloseHandle(list); }

        SecurityIdentifier self;
        using (WindowsIdentity identity = WindowsIdentity.GetCurrent()) self = identity.User;
        uint session;
        ProcessIdToSessionId((uint)Process.GetCurrentProcess().Id, out session);
        foreach (One one in all.Values) Inspect(one, self, session);

        uint shell = 0;
        foreach (IntPtr window in new[] { GetShellWindow(), FindWindow("Shell_TrayWnd", null) })
        {
            if (window == IntPtr.Zero) continue;
            GetWindowThreadProcessId(window, out shell);
            One owner;
            if (all.TryGetValue((int)shell, out owner) && owner.Kept == null) owner.Kept = "taskbar";
        }

        // A tool of Windows that Windows itself has started is a part of it. The same tool started by another program is not.
        foreach (One one in all.Values)
        {
            One parent = ParentOf(one, all);
            if (one.Kept == null && parent != null && !parent.Mine && Inside(one)) one.Kept = "windows";
        }

        // WormDive, its helpers, and the AI programs it works with
        int app = Owner();
        foreach (One one in all.Values)
        {
            One at = one;
            for (int depth = 0; at != null && depth < 40; depth++, at = ParentOf(at, all))
                if (at.Id == app || at.Id == Process.GetCurrentProcess().Id) { one.Kept = "wormdive"; break; }
        }
        Windows(all);
        return all;
    }

    // The app that has started this helper
    private static int Owner()
    {
        string[] words = Environment.GetCommandLineArgs();
        int app;
        return words.Length > 1 && Int32.TryParse(words[1], out app) ? app : Process.GetCurrentProcess().Id;
    }

    // Windows gives the number of a program that has ended to a new one, so only an older one can be the parent.
    private static One ParentOf(One one, Dictionary<int, One> all)
    {
        One parent;
        return one.Parent != 0 && all.TryGetValue(one.Parent, out parent) && parent != one && (parent.Started == 0 || parent.Started <= one.Started) ? parent : null;
    }

    private static void Inspect(One one, SecurityIdentifier self, uint session)
    {
        uint other;
        // Session 0 has no desktop. Only Windows and services run there.
        if (one.Id <= 4 || !ProcessIdToSessionId((uint)one.Id, out other) || other == 0) { one.Kept = "windows"; return; }
        IntPtr process = OpenProcess(0x1000, false, (uint)one.Id);
        if (process == IntPtr.Zero) { one.Kept = other == session ? "windows" : "other"; return; }
        try
        {
            one.Started = StartOf(process);
            Use use;
            if (K32GetProcessMemoryInfo(process, out use, (uint)Marshal.SizeOf(typeof(Use)))) one.Memory = use.Page.ToInt64();
            var file = new StringBuilder(1024);
            int length = file.Capacity;
            if (QueryFullProcessImageName(process, 0, file, ref length)) one.File = file.ToString();
            SecurityIdentifier owner = OwnerOf(process);
            one.Mine = owner != null && owner == self;
            bool critical;
            // Without it, Windows stops with a blue screen.
            if (!IsProcessCritical(process, out critical) || critical) one.Kept = "windows";
            else if (other != session) one.Kept = "other";
            // The parts of Windows in this session run under accounts of its own. A person has one that begins with S-1-5-21 or S-1-12.
            else if (!one.Mine) one.Kept = owner != null && (owner.Value.StartsWith("S-1-5-21-") || owner.Value.StartsWith("S-1-12-")) ? "other" : "windows";
        }
        finally { CloseHandle(process); }
    }

    private static long StartOf(IntPtr process)
    {
        long started, ended, kernel, user;
        return GetProcessTimes(process, out started, out ended, out kernel, out user) ? started : 0;
    }

    private static SecurityIdentifier OwnerOf(IntPtr process)
    {
        IntPtr token;
        if (!OpenProcessToken(process, 8, out token)) return null;
        try { using (var identity = new WindowsIdentity(token)) return identity.User; }
        catch (Exception) { return null; }
        finally { CloseHandle(token); }
    }

    private static string TitleOf(IntPtr window)
    {
        var title = new StringBuilder(256);
        GetWindowText(window, title, title.Capacity);
        return title.ToString();
    }

    private static void Windows(Dictionary<int, One> all)
    {
        var frames = new HashSet<string>();
        var inside = new List<KeyValuePair<int, string>>();
        IntPtr desktop = GetShellWindow();
        EnumWindows(delegate(IntPtr window, IntPtr data)
        {
            uint process;
            string title = TitleOf(window);
            if (window == desktop || title.Length == 0 || GetWindowThreadProcessId(window, out process) == 0) return true;
            var kind = new StringBuilder(64);
            GetClassName(window, kind, kind.Capacity);
            // Apps from the Store live in a frame that belongs to another program.
            if (kind.ToString() == "Windows.UI.Core.CoreWindow") inside.Add(new KeyValuePair<int, string>((int)process, title));
            int cloaked;
            if (!IsWindowVisible(window) || DwmGetWindowAttribute(window, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
            One one;
            if (all.TryGetValue((int)process, out one)) one.Window = true;
            if (kind.ToString() != "ApplicationFrameWindow") return true;
            frames.Add(title);
            uint held;
            IntPtr core = FindWindowEx(window, IntPtr.Zero, "Windows.UI.Core.CoreWindow", null);
            if (core != IntPtr.Zero && GetWindowThreadProcessId(core, out held) != 0 && all.TryGetValue((int)held, out one)) one.Window = true;
            return true;
        }, IntPtr.Zero);
        foreach (KeyValuePair<int, string> one in inside) if (frames.Contains(one.Value) && all.ContainsKey(one.Key)) all[one.Key].Window = true;
    }

    // Only what was shown to the user: the same number with another start is another program.
    private static List<One> Chosen(System.Collections.IEnumerable processes, bool unseen)
    {
        Dictionary<int, One> all = Look();
        var chosen = new List<One>();
        foreach (object item in processes)
        {
            var wanted = (Dictionary<string, object>)item;
            One one;
            if (!all.TryGetValue(Convert.ToInt32(wanted["id"]), out one) || one.Started.ToString() != (string)wanted["started"]) continue;
            if (one.Kept != null) throw new InvalidOperationException("Windows or WormDive needs this program, so it was left alone.");
            if (unseen && one.Window) throw new InvalidOperationException("This program has a window open now, so it was not ended.");
            chosen.Add(one);
        }
        return chosen;
    }

    private static object End(System.Collections.IEnumerable processes)
    {
        int ended = 0, refused = 0;
        var clock = Stopwatch.StartNew();
        // All are checked before the first one ends.
        foreach (One one in Chosen(processes, true))
        {
            IntPtr process = OpenProcess(0x101001, false, (uint)one.Id);
            if (process == IntPtr.Zero)
            {
                // Its other parts often end together with the first one.
                if (Marshal.GetLastWin32Error() == 5) refused++; else ended++;
                continue;
            }
            try
            {
                if (StartOf(process) != one.Started) continue;
                // One that is ending already refuses as well.
                if (!TerminateProcess(process, 1) && WaitForSingleObject(process, 500) != 0) { refused++; continue; }
                if (WaitForSingleObject(process, (uint)Math.Max(100, 5000 - clock.ElapsedMilliseconds)) == 0) ended++; else refused++;
            }
            finally { CloseHandle(process); }
        }
        return new { ended = ended, refused = refused };
    }

    private static readonly string[] Levels = { "low", "below normal", "normal", "above normal", "high" };
    private static readonly uint[] Classes = { 0x40, 0x4000, 0x20, 0x8000, 0x80 };

    // to: one of the levels. by: steps up or down. The highest level of all can stop the mouse and the sound, so it is never used.
    private static object Priority(System.Collections.IEnumerable processes, string to, int by)
    {
        uint before = 0;
        int level = -1, changed = 0, refused = 0;
        foreach (One one in Chosen(processes, false))
        {
            IntPtr process = OpenProcess(0x1200, false, (uint)one.Id);
            if (process == IntPtr.Zero) { refused++; continue; }
            try
            {
                if (StartOf(process) != one.Started) continue;
                uint now = GetPriorityClass(process);
                if (level < 0)
                {
                    before = now;
                    int at = Array.IndexOf(Classes, now);
                    level = to != null ? Array.IndexOf(Levels, to) : Math.Max(0, Math.Min(4, (at < 0 ? 4 : at) + by));
                    if (level < 0) throw new InvalidOperationException("Unknown priority.");
                }
                // Browsers keep the parts nobody looks at lower on purpose, and that stays so.
                if (now != before) continue;
                if (SetPriorityClass(process, Classes[level])) changed++; else refused++;
            }
            finally { CloseHandle(process); }
        }
        int old = Array.IndexOf(Classes, before);
        return new { level = level < 0 ? null : Levels[level], before = old < 0 ? null : Levels[old], changed = changed, refused = refused };
    }

    // Ends the program that shows the taskbar and the desktop. Windows starts it again by itself, and otherwise it is started here.
    private static object Taskbar()
    {
        IntPtr bar = FindWindow("Shell_TrayWnd", null);
        string file = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe");
        if (bar != IntPtr.Zero)
        {
            uint id;
            GetWindowThreadProcessId(bar, out id);
            // Another program can show a taskbar of its own in place of the one of Windows.
            using (Process shell = Process.GetProcessById((int)id))
            {
                if (!String.Equals(shell.MainModule.FileName, file, StringComparison.OrdinalIgnoreCase)) throw new InvalidOperationException("The taskbar on this PC is not the one of Windows, so it was left alone.");
                shell.Kill();
                shell.WaitForExit(2000);
            }
            if (Back(bar, 3000)) return true;
        }
        using (Process.Start(new ProcessStartInfo(file) { UseShellExecute = false })) { }
        if (!Back(bar, 4000)) throw new InvalidOperationException("The taskbar did not come back yet. Press Ctrl+Shift+Esc, choose Run new task under File, and type explorer.");
        return true;
    }

    private static bool Back(IntPtr old, int time)
    {
        for (var clock = Stopwatch.StartNew(); clock.ElapsedMilliseconds < time; Thread.Sleep(50))
        {
            IntPtr now = FindWindow("Shell_TrayWnd", null);
            if (now != IntPtr.Zero && now != old) return true;
        }
        return false;
    }

    private static object Services()
    {
        // Only to read, which needs no administrator.
        IntPtr manager = OpenSCManager(null, null, 4);
        if (manager == IntPtr.Zero) throw new InvalidOperationException("Windows did not say which services there are.");
        IntPtr data = IntPtr.Zero;
        try
        {
            int needed, count, resume = 0;
            EnumServicesStatusEx(manager, 0, 0x30, 3, IntPtr.Zero, 0, out needed, out count, ref resume, null);
            // A little more, in case one is added in between.
            int size = needed + 16384;
            data = Marshal.AllocHGlobal(size);
            resume = 0;
            if (!EnumServicesStatusEx(manager, 0, 0x30, 3, data, size, out needed, out count, ref resume, null)) throw new InvalidOperationException("Windows did not say which services there are.");
            var found = new List<object>();
            int step = Marshal.SizeOf(typeof(Service));
            for (int i = 0; i < count; i++)
            {
                var one = (Service)Marshal.PtrToStructure(new IntPtr(data.ToInt64() + (long)i * step), typeof(Service));
                // A pattern from which each user gets a service of their own never runs itself.
                if ((one.Type & 0x40) != 0 && (one.Type & 0x80) == 0) continue;
                found.Add(new { name = Marshal.PtrToStringUni(one.Name), title = Marshal.PtrToStringUni(one.Title), state = one.State == 4 ? "running" : one.State == 7 ? "paused" : one.State == 2 || one.State == 5 ? "starting" : one.State == 1 ? "stopped" : "stopping" });
            }
            return found;
        }
        finally { if (data != IntPtr.Zero) Marshal.FreeHGlobal(data); CloseServiceHandle(manager); }
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct Entry
    {
        public uint Size, Usage, Id;
        public IntPtr Heap;
        public uint Module, Threads, Parent;
        public int Base;
        public uint Flags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string File;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct Service { public IntPtr Name, Title; public uint Type, State, Accepts, Exit, Own, Check, Wait, Process, Flags; }
    [StructLayout(LayoutKind.Sequential)]
    private struct Use { public uint Size, Faults; public IntPtr MostWorking, Working, MostPaged, Paged, MostOther, Other, Page, MostPage; }
    private delegate bool WindowFound(IntPtr window, IntPtr data);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, EntryPoint = "Process32FirstW")] private static extern bool Process32First(IntPtr list, ref Entry entry);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, EntryPoint = "Process32NextW")] private static extern bool Process32Next(IntPtr list, ref Entry entry);
    [DllImport("kernel32.dll")] private static extern IntPtr CreateToolhelp32Snapshot(uint what, uint process);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll")] private static extern bool ProcessIdToSessionId(uint process, out uint session);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr OpenProcess(uint access, bool inherit, uint process);
    [DllImport("kernel32.dll")] private static extern bool IsProcessCritical(IntPtr process, out bool critical);
    [DllImport("kernel32.dll")] private static extern bool GetProcessTimes(IntPtr process, out long started, out long ended, out long kernel, out long user);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, EntryPoint = "QueryFullProcessImageNameW")] private static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder file, ref int length);
    [DllImport("kernel32.dll")] private static extern bool TerminateProcess(IntPtr process, uint code);
    [DllImport("kernel32.dll")] private static extern uint WaitForSingleObject(IntPtr handle, uint time);
    [DllImport("kernel32.dll")] private static extern bool K32GetProcessMemoryInfo(IntPtr process, out Use use, uint size);
    [DllImport("kernel32.dll")] private static extern uint GetPriorityClass(IntPtr process);
    [DllImport("kernel32.dll")] private static extern bool SetPriorityClass(IntPtr process, uint level);
    [DllImport("advapi32.dll")] private static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, EntryPoint = "OpenSCManagerW")] private static extern IntPtr OpenSCManager(string machine, string database, uint access);
    [DllImport("advapi32.dll")] private static extern bool CloseServiceHandle(IntPtr handle);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, EntryPoint = "EnumServicesStatusExW")] private static extern bool EnumServicesStatusEx(IntPtr manager, int level, uint type, uint state, IntPtr data, int size, out int needed, out int count, ref int resume, string group);
    [DllImport("user32.dll")] private static extern bool EnumWindows(WindowFound found, IntPtr data);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] private static extern IntPtr GetShellWindow();
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr window, StringBuilder text, int length);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr window, StringBuilder text, int length);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr FindWindow(string kind, string title);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string kind, string title);
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr window, int what, out int value, int size);
}
