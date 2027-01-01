using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;

// Watches the window of the app that plays sound, for whatever it does while somebody talks: an outline that lights up around
// a person, or a name that changes. It knows no apps. Which of these changes means "talking" is worked out in talking.cjs.
internal static class Talking
{
    private const int Coarse = 0xF0F0F0;
    private static readonly object Busy = new object();
    private static readonly DateTime Epoch = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);
    private static IntPtr watched;
    private static Size size;
    private static int[] before, now, seen, stack;
    private static int stamp, lastId;
    private static readonly List<Outline> outlines = new List<Outline>();

    private static readonly object NameLock = new object();
    private static volatile bool reading;
    private static long nextReading;
    private static string lastNames;
    private static readonly List<object> readings = new List<object>();

    private sealed class Outline
    {
        public int Id, Color;
        public Rectangle Area;
        public int[] Points;
        public long Seen;
        public bool On;
    }

    private sealed class Voice { public uint Process; public bool Microphone; public IAudioMeterInformation Meter; public float Peak; }

    private sealed class Player { public uint Process; public string App; public float Level; public bool Microphone; public List<IntPtr> Windows; }

    // own: the process of WormDive. Its voice, and that of its child processes, is not somebody in the call.
    internal static object Look(Dictionary<string, object> request, uint own)
    {
        if (!Monitor.TryEnter(Busy)) throw new InvalidOperationException("WormDive is already watching who talks.");
        try { return Watch(request, own); }
        finally { used = DateTime.UtcNow; Monitor.Exit(Busy); }
    }

    private static DateTime used;

    // Gives the pictures of the window back after a call. Returns false while they may still be needed.
    internal static bool Rest()
    {
        if (!Monitor.TryEnter(Busy)) return false;
        try
        {
            if (now == null) return true;
            if ((DateTime.UtcNow - used).TotalSeconds < 10) return false;
            before = now = seen = stack = null;
            return true;
        }
        finally { Monitor.Exit(Busy); }
    }

    private static object Watch(Dictionary<string, object> request, uint own)
    {
        int duration = Math.Max(100, Math.Min(5000, Number(request, "duration", 1000))), gap = Math.Max(50, Math.Min(1000, Number(request, "gap", 100)));
        uint only = (uint)Number(request, "process", 0);
        object pinned;
        IntPtr window = request.TryGetValue("window", out pinned) && pinned is string && (string)pinned != "" ? new IntPtr(Int64.Parse((string)pinned)) : IntPtr.Zero;
        var clock = Stopwatch.StartNew();
        double began = Now();

        var samples = new List<object>();
        List<Voice> voices = Voices();
        try
        {
            List<Player> players = Players(voices, own, only);
            Player player = players.Find(delegate(Player one) { return one.Windows.Contains(window); });
            if (player == null && players.Count > 0)
            {
                // An app that uses the microphone too is a call. Otherwise the loudest one.
                players.Sort(delegate(Player a, Player b) { return a.Microphone != b.Microphone ? (a.Microphone ? -1 : 1) : b.Level.CompareTo(a.Level); });
                player = players[0];
                window = IntPtr.Zero;
            }
            if (player != null && window == IntPtr.Zero)
            {
                IntPtr front = GetForegroundWindow();
                window = player.Windows.Contains(front) ? front : player.Windows.Find(delegate(IntPtr one) { return !IsIconic(one); });
                if (window == IntPtr.Zero) window = player.Windows[0];
            }
            if (player == null)
            {
                Thread.Sleep(duration);
                return new { window = "", playing = new object[0], samples = samples };
            }
            if (window != watched || request.ContainsKey("fresh")) Forget(window);

            while (true)
            {
                long started = clock.ElapsedMilliseconds;
                double at = began + started;
                ReadNames(window);
                foreach (Voice voice in voices) voice.Peak = 0;
                bool visible = See(window, clock.ElapsedMilliseconds);
                do
                {
                    foreach (Voice voice in voices)
                    {
                        float peak;
                        if (voice.Process == player.Process && voice.Meter.GetPeakValue(out peak) == 0) voice.Peak = Math.Max(voice.Peak, peak);
                    }
                    long left = started + gap - clock.ElapsedMilliseconds;
                    if (left <= 0) break;
                    Thread.Sleep((int)Math.Min(20, left));
                } while (true);
                float sound = 0, microphone = 0;
                foreach (Voice voice in voices)
                    if (voice.Process == player.Process)
                        if (voice.Microphone) microphone = Math.Max(microphone, voice.Peak); else sound = Math.Max(sound, voice.Peak);
                var on = new List<int>();
                if (visible) foreach (Outline outline in outlines) if (outline.On) on.Add(outline.Id);
                samples.Add(new { at = Math.Round(at), sound = Math.Round(sound, 4), microphone = Math.Round(microphone, 4), on = on });
                if (clock.ElapsedMilliseconds + gap / 2 >= duration) break;
            }

            Rect place;
            GetWindowRect(window, out place);
            var shapes = new List<object>();
            foreach (Outline outline in outlines)
                shapes.Add(new { id = outline.Id, color = "#" + (outline.Color & 0xFFFFFF).ToString("x6"), x = outline.Area.X + place.left, y = outline.Area.Y + place.top,
                    width = outline.Area.Width, height = outline.Area.Height });
            var windows = new List<string>();
            foreach (IntPtr one in player.Windows) windows.Add(one.ToInt64().ToString());
            var playing = new List<object>();
            foreach (Player one in players) playing.Add(new { process = one.Process, app = one.App, level = Math.Round(one.Level, 4), microphone = one.Microphone });
            object[] names;
            lock (NameLock) { names = readings.ToArray(); readings.Clear(); }
            return new { window = window.ToInt64().ToString(), windows = windows, process = player.Process, app = player.App, title = Title(window), minimized = IsIconic(window),
                bounds = new { x = place.left, y = place.top, width = place.right - place.left, height = place.bottom - place.top },
                playing = playing, names = names, outlines = shapes, samples = samples };
        }
        finally { foreach (Voice voice in voices) Marshal.ReleaseComObject(voice.Meter); }
    }

    private static void Forget(IntPtr window)
    {
        watched = window;
        before = null;
        outlines.Clear();
        lock (NameLock) { readings.Clear(); lastNames = null; }
        nextReading = 0;
    }

    private static double Now() { return (DateTime.UtcNow - Epoch).TotalMilliseconds; }

    private static int Number(Dictionary<string, object> request, string key, int otherwise)
    {
        object value;
        return request.TryGetValue(key, out value) && value != null ? Convert.ToInt32(value) : otherwise;
    }

    private static string Title(IntPtr window)
    {
        var caption = new StringBuilder(256);
        GetWindowText(window, caption, caption.Capacity);
        return caption.ToString();
    }

    // ---- Names ----

    // Accessibility calls run inside the other app and can take long, so they never hold up the pictures. The wait after each
    // one grows with the time it took: at most about a sixth of the time is spent on them.
    private static void ReadNames(IntPtr window)
    {
        if (reading || Now() < nextReading) return;
        reading = true;
        var thread = new Thread(delegate()
        {
            var took = Stopwatch.StartNew();
            try
            {
                double at = Now();
                string all;
                List<object> items = Names(window, out all);
                lock (NameLock)
                    if (window == watched && all != lastNames)
                    {
                        lastNames = all;
                        readings.Add(new { at = Math.Round(at), items = items });
                    }
            }
            catch (Exception) { } // The window closed or its app is busy. The next reading may work.
            finally
            {
                nextReading = (long)Now() + Math.Max(250, took.ElapsedMilliseconds * 5);
                reading = false;
            }
        }) { IsBackground = true, Priority = ThreadPriority.BelowNormal };
        thread.SetApartmentState(ApartmentState.MTA);
        thread.Start();
    }

    private static List<object> Names(IntPtr window, out string all)
    {
        var cache = new CacheRequest { TreeScope = TreeScope.Element, AutomationElementMode = AutomationElementMode.None };
        foreach (AutomationProperty property in new[] { AutomationElement.NameProperty, AutomationElement.ControlTypeProperty, AutomationElement.BoundingRectangleProperty,
            AutomationElement.IsOffscreenProperty, AutomationElement.HelpTextProperty, AutomationElement.ItemStatusProperty, AutomationElement.RuntimeIdProperty })
            cache.Add(property);
        AutomationElementCollection elements;
        // Fetched before the cache is active: an element from the cache cannot be searched.
        AutomationElement root = AutomationElement.FromHandle(window);
        using (cache.Activate())
            elements = root.FindAll(TreeScope.Descendants, new NotCondition(new PropertyCondition(AutomationElement.NameProperty, "")));
        var items = new List<object>();
        var text = new StringBuilder();
        foreach (AutomationElement element in elements)
        {
            if (items.Count >= 800) break;
            AutomationElement.AutomationElementInformation info = element.Cached;
            string name = (info.Name ?? "").Trim();
            System.Windows.Rect area = info.BoundingRectangle;
            // Longer text is a message or an article, not a person.
            if (info.IsOffscreen || name.Length == 0 || name.Length > 120 || area.IsEmpty || area.Width < 4 || area.Height < 4) continue;
            var key = element.GetCachedPropertyValue(AutomationElement.RuntimeIdProperty) as int[];
            string id = key == null ? "" : String.Join(".", key), kind = info.ControlType == null ? "" : info.ControlType.ProgrammaticName.Replace("ControlType.", "");
            string state = ((info.ItemStatus ?? "") + " " + (info.HelpText ?? "")).Trim();
            if (state.Length > 120) state = state.Substring(0, 120);
            int x = (int)area.X, y = (int)area.Y, width = (int)area.Width, height = (int)area.Height;
            items.Add(new { id = id, name = name, state = state, kind = kind, x = x, y = y, width = width, height = height });
            text.Append(id).Append('|').Append(name).Append('|').Append(state).Append('|').Append(x).Append(',').Append(y).Append(',').Append(width).Append(',').Append(height).Append('\n');
        }
        all = text.ToString();
        return items;
    }

    // ---- Outlines ----

    // Finds outlines that appeared since the last picture, and checks which of the earlier ones are still there.
    private static bool See(IntPtr window, long time)
    {
        if (IsIconic(window) || IsHungAppWindow(window)) { before = null; return false; }
        if (!Picture(window)) { before = null; return false; }
        int width = size.Width, height = size.Height;
        foreach (Outline outline in outlines) { outline.On = Shows(outline); if (outline.On) outline.Seen = Stopwatch.GetTimestamp(); }
        if (before != null)
        {
            stamp++;
            for (int at = 0; at < now.Length; at++)
                if (((now[at] ^ before[at]) & Coarse) != 0 && seen[at] != stamp) Follow(at, width, height);
        }
        int[] old = before;
        before = now;
        now = old ?? new int[before.Length];
        // An outline stays known for a while, so it keeps its number when the same person talks again.
        outlines.RemoveAll(delegate(Outline outline) { return !outline.On && Stopwatch.GetTimestamp() - outline.Seen > 60 * Stopwatch.Frequency; });
        while (outlines.Count > 200) outlines.RemoveAt(0);
        return true;
    }

    // The window itself, also when others cover it. Nothing of other windows gets into the picture.
    private static bool Picture(IntPtr window)
    {
        Rect place;
        if (!GetWindowRect(window, out place)) return false;
        var wanted = new Size(place.right - place.left, place.bottom - place.top);
        if (wanted.Width < 50 || wanted.Height < 50 || (long)wanted.Width * wanted.Height > 40000000) return false;
        if (wanted != size || now == null)
        {
            size = wanted;
            before = null;
            outlines.Clear();
            now = new int[size.Width * size.Height];
            seen = new int[now.Length];
            stack = new int[now.Length];
            stamp = 0;
        }
        using (var image = new Bitmap(size.Width, size.Height, PixelFormat.Format32bppRgb))
        {
            using (Graphics graphics = Graphics.FromImage(image))
            {
                IntPtr context = graphics.GetHdc();
                bool drawn = PrintWindow(window, context, 2);
                graphics.ReleaseHdc(context);
                if (!drawn) return false;
            }
            BitmapData data = image.LockBits(new Rectangle(Point.Empty, size), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
            try { Marshal.Copy(data.Scan0, now, 0, now.Length); }
            finally { image.UnlockBits(data); }
        }
        return true;
    }

    private static bool Near(int a, int b)
    {
        return Math.Abs((a >> 16 & 255) - (b >> 16 & 255)) <= 24 && Math.Abs((a >> 8 & 255) - (b >> 8 & 255)) <= 24 && Math.Abs((a & 255) - (b & 255)) <= 24;
    }

    private static bool Shows(Outline outline)
    {
        int same = 0;
        foreach (int at in outline.Points) if (Near(now[at], outline.Color)) same++;
        return same * 10 >= outline.Points.Length * 7;
    }

    // Collects the touching pixels of one color, and keeps them if they go around something: a circle, a box, any size.
    private static void Follow(int start, int width, int height)
    {
        int color = now[start] & Coarse, count = 0, left = width, right = 0, top = height, bottom = 0;
        // Everything found stays in the list, which doubles as the list of places still to visit.
        stack[count++] = start;
        seen[start] = stamp;
        for (int next = 0; next < count; next++)
        {
            int at = stack[next], x = at % width, y = at / width;
            if (x < left) left = x;
            if (x > right) right = x;
            if (y < top) top = y;
            if (y > bottom) bottom = y;
            for (int row = y > 0 ? -1 : 0; row <= (y < height - 1 ? 1 : 0); row++)
                for (int column = x > 0 ? -1 : 0; column <= (x < width - 1 ? 1 : 0); column++)
                {
                    int beside = at + row * width + column;
                    if (seen[beside] == stamp || (now[beside] & Coarse) != color) continue;
                    seen[beside] = stamp;
                    stack[count++] = beside;
                }
        }
        int wide = right - left + 1, high = bottom - top + 1, small = Math.Min(wide, high);
        if (small < 14 || Math.Max(wide, high) > 12 * small || wide > width * 0.95 || high > height * 0.95) return;
        if (count > 2.0 * (wide + high) * Math.Max(5, small * 0.08)) return;
        int sides = 0, middle = 0;
        for (int i = 0; i < count; i++)
        {
            double x = (stack[i] % width - left + 0.5) / wide * 2 - 1, y = (stack[i] / width - top + 0.5) / high * 2 - 1;
            double across = Math.Abs(x), down = Math.Abs(y);
            if (across < 0.5 && down < 0.5) { middle++; continue; }
            int side = across > down ? (x > 0 ? 0 : 1) : (y > 0 ? 2 : 3);
            double along = across > down ? y / across : x / down;
            sides |= 1 << side * 6 + Math.Min(5, (int)((along + 1) * 3));
        }
        int covered = 0;
        for (int i = 0; i < 24; i++) covered += sides >> i & 1;
        if (covered < 20 || middle * 50 > count) return;

        var area = new Rectangle(left, top, wide, high);
        Outline known = outlines.Find(delegate(Outline one)
        {
            return Near(one.Color, now[start]) && Math.Abs(one.Area.X - left) < 4 && Math.Abs(one.Area.Y - top) < 4 &&
                Math.Abs(one.Area.Right - area.Right) < 4 && Math.Abs(one.Area.Bottom - area.Bottom) < 4;
        });
        if (known == null) outlines.Add(known = new Outline { Id = ++lastId });
        int points = Math.Min(64, count);
        known.Color = now[stack[count / 2]] & 0xFFFFFF;
        known.Area = area;
        known.Points = new int[points];
        for (int i = 0; i < points; i++) known.Points[i] = stack[(int)((long)i * count / points)];
        known.Seen = Stopwatch.GetTimestamp();
        known.On = true;
    }

    // ---- Sound ----

    // Every stream that is open now, to a speaker or from a microphone, with its own level meter.
    private static List<Voice> Voices()
    {
        var voices = new List<Voice>();
        var devices = (IMMDeviceEnumerator)new MMDeviceEnumerator();
        try
        {
            for (int flow = 0; flow < 2; flow++)
            {
                IMMDeviceCollection list;
                uint count;
                if (devices.EnumAudioEndpoints(flow, 1, out list) != 0) continue;
                list.GetCount(out count);
                for (uint i = 0; i < count; i++)
                {
                    IMMDevice device;
                    object manager;
                    IAudioSessionEnumerator sessions;
                    int open;
                    Guid wanted = typeof(IAudioSessionManager2).GUID;
                    if (list.Item(i, out device) != 0 || device.Activate(ref wanted, 23, IntPtr.Zero, out manager) != 0) continue;
                    if (((IAudioSessionManager2)manager).GetSessionEnumerator(out sessions) != 0 || sessions.GetCount(out open) != 0) continue;
                    for (int j = 0; j < open; j++)
                    {
                        IAudioSessionControl2 session;
                        int state;
                        uint process;
                        if (sessions.GetSession(j, out session) != 0 || session.GetState(out state) != 0 || state != 1 ||
                            session.IsSystemSoundsSession() == 0 || session.GetProcessId(out process) < 0 || process == 0) continue;
                        voices.Add(new Voice { Process = process, Microphone = flow == 1, Meter = (IAudioMeterInformation)session });
                    }
                }
            }
        }
        finally { Marshal.ReleaseComObject(devices); }
        return voices;
    }

    // Many apps play sound from a helper process without a window, so go up to the process that has one.
    private static List<Player> Players(List<Voice> voices, uint own, uint only)
    {
        var players = new List<Player>();
        if (voices.Count == 0) return players;
        var parents = new Dictionary<uint, uint>();
        var files = new Dictionary<uint, string>();
        IntPtr list = CreateToolhelp32Snapshot(2, 0);
        try
        {
            var entry = new ProcessEntry { size = (uint)Marshal.SizeOf(typeof(ProcessEntry)) };
            for (bool more = Process32First(list, ref entry); more; more = Process32Next(list, ref entry))
            {
                parents[entry.process] = entry.parent;
                files[entry.process] = entry.file;
            }
        }
        finally { CloseHandle(list); }
        var windows = new Dictionary<uint, List<IntPtr>>();
        EnumWindows(delegate(IntPtr window, IntPtr data)
        {
            Rect area;
            uint process, cloaked;
            if (!IsWindowVisible(window) || GetWindowThreadProcessId(window, out process) == 0 || (GetWindowLong(window, -20) & 0x80) != 0) return true;
            if (DwmGetWindowAttribute(window, 14, out cloaked, sizeof(uint)) == 0 && cloaked != 0) return true;
            if (!IsIconic(window) && (!GetWindowRect(window, out area) || area.right - area.left < 200 || area.bottom - area.top < 120)) return true;
            if (!windows.ContainsKey(process)) windows[process] = new List<IntPtr>();
            windows[process].Add(window);
            return true;
        }, IntPtr.Zero);
        uint shell;
        GetWindowThreadProcessId(GetShellWindow(), out shell);

        foreach (Voice voice in voices)
        {
            uint process = voice.Process, owner = 0;
            for (int step = 0; step < 12 && process != 0 && process != shell; step++)
            {
                if (process == own) { owner = 0; break; }
                if (owner == 0 && windows.ContainsKey(process)) owner = process;
                if (!parents.TryGetValue(process, out process)) break;
            }
            voice.Process = owner;
            if (owner == 0 || (only != 0 && owner != only)) continue;
            Player player = players.Find(delegate(Player one) { return one.Process == owner; });
            if (player == null)
                players.Add(player = new Player { Process = owner, App = System.IO.Path.GetFileNameWithoutExtension(files[owner]), Windows = windows[owner] });
            float peak;
            if (voice.Microphone) player.Microphone = true;
            else if (voice.Meter.GetPeakValue(out peak) == 0) player.Level = Math.Max(player.Level, peak);
        }
        return players;
    }

    [StructLayout(LayoutKind.Sequential)] private struct Rect { public int left, top, right, bottom; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct ProcessEntry
    {
        public uint size, usage, process;
        public IntPtr heap;
        public uint module, threads, parent;
        public int priority;
        public uint flags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string file;
    }

    private delegate bool WindowCallback(IntPtr window, IntPtr data);

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] private class MMDeviceEnumerator { }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceEnumerator { [PreserveSig] int EnumAudioEndpoints(int flow, int states, out IMMDeviceCollection devices); }

    [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceCollection
    {
        [PreserveSig] int GetCount(out uint count);
        [PreserveSig] int Item(uint index, out IMMDevice device);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDevice { [PreserveSig] int Activate(ref Guid type, int context, IntPtr options, [MarshalAs(UnmanagedType.IUnknown)] out object result); }

    [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionManager2
    {
        [PreserveSig] int GetAudioSessionControl(IntPtr session, int flags, out IntPtr control);
        [PreserveSig] int GetSimpleAudioVolume(IntPtr session, int flags, out IntPtr volume);
        [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator sessions);
    }

    [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionEnumerator
    {
        [PreserveSig] int GetCount(out int count);
        [PreserveSig] int GetSession(int index, out IAudioSessionControl2 session);
    }

    [ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionControl2
    {
        [PreserveSig] int GetState(out int state);
        [PreserveSig] int GetDisplayName(out IntPtr name);
        [PreserveSig] int SetDisplayName(IntPtr name, IntPtr context);
        [PreserveSig] int GetIconPath(out IntPtr path);
        [PreserveSig] int SetIconPath(IntPtr path, IntPtr context);
        [PreserveSig] int GetGroupingParam(out Guid group);
        [PreserveSig] int SetGroupingParam(IntPtr group, IntPtr context);
        [PreserveSig] int RegisterAudioSessionNotification(IntPtr events);
        [PreserveSig] int UnregisterAudioSessionNotification(IntPtr events);
        [PreserveSig] int GetSessionIdentifier(out IntPtr id);
        [PreserveSig] int GetSessionInstanceIdentifier(out IntPtr id);
        [PreserveSig] int GetProcessId(out uint process);
        [PreserveSig] int IsSystemSoundsSession();
    }

    [ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioMeterInformation { [PreserveSig] int GetPeakValue(out float peak); }

    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern IntPtr GetShellWindow();
    [DllImport("user32.dll")] private static extern bool EnumWindows(WindowCallback callback, IntPtr data);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] private static extern bool IsHungAppWindow(IntPtr window);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr window, out Rect area);
    [DllImport("user32.dll")] private static extern int GetWindowLong(IntPtr window, int index);
    [DllImport("user32.dll")] private static extern bool PrintWindow(IntPtr window, IntPtr context, uint flags);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr window, StringBuilder text, int length);
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out uint value, int size);
    [DllImport("kernel32.dll")] private static extern IntPtr CreateToolhelp32Snapshot(uint what, uint process);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, EntryPoint = "Process32FirstW")] private static extern bool Process32First(IntPtr list, ref ProcessEntry entry);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, EntryPoint = "Process32NextW")] private static extern bool Process32Next(IntPtr list, ref ProcessEntry entry);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);
}
