using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Forms;
using Microsoft.Win32;

internal static partial class Desktop
{
    private const uint Marker = 0x57445256;
    private static readonly object Output = new object();
    private static readonly object Queue = new object();
    private static readonly Hook MouseHook = OnMouse;
    private static readonly Hook KeyboardHook = OnKeyboard;
    private static readonly ForegroundHook ForegroundChanged = OnForeground;
    private static int driftX, driftY;
    private static long lastHumanInput = long.MinValue, lastFirmInput = long.MinValue, settledUntil, forgiven = long.MinValue;
    private static long lastEscape;
    private static volatile int generation;
    private static volatile bool armed, sessionActive;
    private static IntPtr mouse, keyboard, foregroundHook;
    private static uint appProcess;
    private static long lastExternalWindow;
    private static long lastTold;
    // The desktop checks switch this off to try what happens in the middle of typing.
    private static readonly bool Pasting = Environment.GetEnvironmentVariable("WORMDIVE_NO_PASTE") == null;
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 };

    [STAThread]
    private static int Main(string[] args)
    {
        if (BrowserHost.Wanted(args)) return BrowserHost.Run();
        if (Space.Wanted(args)) return Space.Run(args);
        // Before the hooks: the checks of what is shown never get near the real mouse and keyboard.
        if (args.Length > 0 && args[0] == "shown") return ShownScenes();
        appProcess = UInt32.Parse(args[0]);
        Console.InputEncoding = new UTF8Encoding(false);
        Console.OutputEncoding = new UTF8Encoding(false);
        SetProcessDpiAwarenessContext(new IntPtr(-4));
        Fingers.Send = Strokes;
        Fingers.IsDown = Held;
        // Also when this ends in the middle of an input.
        AppDomain.CurrentDomain.ProcessExit += delegate { Fingers.Close(); HeldNotes.Close(); };
        AppDomain.CurrentDomain.UnhandledException += delegate { Fingers.Close(); };
        // Before the hooks, which would only slow this down.
        HeldNotes.Open(args.Length > 1 && args[1] == "again");
        IntPtr module = GetModuleHandle(null);
        mouse = SetWindowsHookEx(14, MouseHook, module, 0);
        keyboard = SetWindowsHookEx(13, KeyboardHook, module, 0);
        if (mouse == IntPtr.Zero || keyboard == IntPtr.Zero)
        {
            Emit(new { @event = "fatal", text = "Windows input hooks could not be installed." });
            return 1;
        }
        RememberForeground(GetForegroundWindow());
        foregroundHook = SetWinEventHook(3, 3, IntPtr.Zero, ForegroundChanged, 0, 0, 0);

        // Before the first request, which may already ask for a recording.
        var rawMouse = new RawMouseWindow();
        var reader = new Thread(ReadRequests) { IsBackground = true };
        reader.Start();
        Emit(new { @event = "ready" });
        Application.Run();
        rawMouse.Dispose();
        UnhookWindowsHookEx(mouse);
        UnhookWindowsHookEx(keyboard);
        if (foregroundHook != IntPtr.Zero) UnhookWinEvent(foregroundHook);
        return 0;
    }

    // A helper that crashed in the middle of an input may have left a key or a button down. So each one that goes down is noted in a small file, which costs no
    // more than memory and is still there afterwards. What the user holds is not in it.
    private static class HeldNotes
    {
        private static readonly object writing = new object();
        private static string file;
        private static System.IO.MemoryMappedFiles.MemoryMappedFile notes;
        private static System.IO.MemoryMappedFiles.MemoryMappedViewAccessor view;

        public static void Open(bool again)
        {
            file = Path.Combine(Path.GetTempPath(), "wormdive-held-" + appProcess);
            try
            {
                // A file of another size is not ours, or damaged.
                if (File.Exists(file) && new FileInfo(file).Length > 256) File.Delete(file);
                notes = System.IO.MemoryMappedFiles.MemoryMappedFile.CreateFromFile(file, FileMode.OpenOrCreate, null, 256);
                view = notes.CreateViewAccessor(0, 256);
                Fingers.Noted = delegate(int key, bool down) { lock (writing) if (view != null) view.Write(key, (byte)(down ? 1 : 0)); };
                for (int key = 1; key < 255; key++)
                {
                    bool left = view.ReadByte(key) == 1 && again && Held(key);
                    if (!left) { view.Write(key, (byte)0); continue; }
                    // A key that the user holds repeats itself, and the hooks hear that. One that WormDive pressed is quiet. Buttons of the mouse never say anything.
                    Fingers.Owe(key, key <= 6 ? 0 : 300);
                }
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
            catch (ArgumentException) { }
        }

        public static void Close()
        {
            lock (writing) { if (view != null) view.Dispose(); view = null; }
            if (notes == null) return;
            notes.Dispose();
            // What could not be let go is still needed by the next helper.
            try { if (Fingers.Left == 0) File.Delete(file); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        }
    }

    private static void ReadRequests()
    {
        try
        {
            string line;
            while ((line = Console.ReadLine()) != null)
            {
                var request = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(line);
                string method = (string)request["method"];
                if (method == "arm")
                {
                    carried = request.ContainsKey("keep") && (bool)request["keep"] ? Int(request, "generation") : -1;
                    resting = request.ContainsKey("resting") && (bool)request["resting"];
                    generation = Int(request, "generation");
                    armed = (bool)request["enabled"];
                    sessionActive = (bool)request["active"];
                    if (sessionActive) Warm();
                    Interlocked.Exchange(ref followedWindow, request.ContainsKey("window") ? Convert.ToInt64((string)request["window"]) : 0);
                    FollowFront();
                    if (request.ContainsKey("asked") && (bool)request["asked"])
                    {
                        // The click or key that sent this request is not the user taking the PC back.
                        Interlocked.Exchange(ref settledUntil, DateTime.UtcNow.Ticks + TimeSpan.FromMilliseconds(300).Ticks);
                        Interlocked.Exchange(ref forgiven, DateTime.UtcNow.Ticks);
                    }
                    continue;
                }

                ThreadPool.QueueUserWorkItem(delegate
                {
                    object id = request["id"];
                    try
                    {
                        object result;
                        if (method == "capture" || method == "rehearse" || method == "moments" || method == "windowPicture" || method == "icons" || method == "tip" || method == "samePlace" || method == "noticed" || method == "launchBehind" || method == "track" || method == "glance" || method == "playNow" || method == "see" || method == "seen" || method == "calm" || method == "ready" || method == "burst" || method == "displays" || method == "foreground" || method == "findWindows" ||
                            method == "controls" || method == "peek" || method == "caret" || method == "elementAt" || method == "locate" || method == "focused" || method == "written" || method == "apps" || method == "state" || method == "soundState" || method == "browsers" || method == "talking" || method == "view" || method == "viewEnd" || method == "notices" || method == "about")
                            result = Run(method, request);
                        else lock (Queue) { result = Run(method, request); }
                        Emit(new { id = id, result = result });
                    }
                    catch (Exception error) { Emit(new { id = id, error = error.Message }); }
                    if (method != "copied") TidyLater();
                });
            }
        }
        finally { KeepAwake(false); Displays.Leave(); Environment.Exit(0); }
    }

    private static int tidying;
    private static long tidied;
    private static System.Threading.Timer tidyTimer;

    // Pictures of the screen are large, and .NET only collects them when more are made. After ten quiet seconds they are given back.
    private static void TidyLater()
    {
        if (Interlocked.Exchange(ref tidying, 1) != 0) return;
        tidyTimer = new System.Threading.Timer(delegate
        {
            Interlocked.Exchange(ref tidying, 0);
            bool later = !Talking.Rest();
            lock (Albums) foreach (Viewed viewed in Views.Values)
                if (Monitor.TryEnter(viewed))
                    try { if (Clock.ElapsedMilliseconds - viewed.BeforeAt >= 6000) viewed.Before = null; }
                    finally { Monitor.Exit(viewed); }
            if (sessionActive || later) { TidyLater(); return; }
            if (GC.GetTotalMemory(false) - Interlocked.Read(ref tidied) < 16 << 20) return;
            System.Runtime.GCSettings.LargeObjectHeapCompactionMode = System.Runtime.GCLargeObjectHeapCompactionMode.CompactOnce;
            GC.Collect();
            Interlocked.Exchange(ref tidied, GC.GetTotalMemory(false));
        }, null, 10000, -1);
    }

    private static object Run(string method, Dictionary<string, object> request)
    {
        switch (method)
        {
            case "displays":
                var displays = new List<object>();
                foreach (DisplayArea screen in DisplayAreas())
                    displays.Add(new { id = screen.Id, primary = screen.Primary, bounds = Bounds(screen.Bounds) });
                return displays;
            case "capture": return Capture(request);
            case "shot": return SaveShot(request);
            case "findWindows": return FindWindows(request);
            case "checkWindow":
                CheckControl(Int(request, "generation"), true);
                IntPtr target = new IntPtr(Int64.Parse((string)request["window"]));
                uint process;
                if (!Controllable(target, out process) || process != Convert.ToUInt32(request["process"]))
                    throw new InvalidOperationException("The selected window closed. Find it again.");
                return true;
            case "activate":
                CheckControl(Int(request, "generation"), true);
                Remember();
                return Activate(new IntPtr(Int64.Parse((string)request["window"])), Int(request, "generation"));
            case "allowForeground":
                ReleaseForegroundLock();
                // An app that is about to open needs the right too, and its process does not exist yet.
                return AllowSetForegroundWindow(request.ContainsKey("any") ? 0xFFFFFFFF : appProcess);
            case "state": return ForegroundState((string)request["display"]);
            case "controls": return ControlsInTime(request);
            case "peek": return Timed(delegate { return Peek(request); }, 5000, false);
            case "view": return Timed(delegate { return View(request); }, 12000, false);
            case "icons": return Timed(delegate { return Icons(request); }, 6000, false);
            case "tip": return Timed(delegate { return Tip(request); }, 1500, false);
            case "windowPicture": return Timed(delegate { return WindowPicture(request); }, 8000, false);
            case "viewEnd": return EndView(request);
            case "keepAwake": return KeepAwake((bool)request["on"]);
            case "notices": return Timed(delegate { return Notices(); }, 5000, false);
            case "caret": return Timed(delegate { return Caret((string)request["foreground"]); }, 1500, false);
            case "elementAt": return Timed(delegate { return ElementAt(Int(request, "x"), Int(request, "y")); }, 1500, false);
            case "cursor": return Cursor();
            case "copied": return GetClipboardSequenceNumber();
            case "selected": return Timed(delegate { return (object)HasSelection(); }, 1500, false);
            case "selection": return Timed(delegate { return (object)SelectedText(); }, 2500, false);
            case "written": return Timed(delegate { return Written(AutomationElement.FocusedElement); }, 1500, false);
            case "focused": return Timed(delegate { return Describe(AutomationElement.FocusedElement); }, 1500, false);
            case "locate": if (IsSlow(ReadableWindow())) return new { foreground = ReadableWindow().ToInt64().ToString(), areas = new object[0], index = 0 };
                return Timed(delegate { return Locate(request); }, 5000, false);
            case "reveal": return Timed(delegate { return Reveal(request); }, 4000, false);
            case "apps": return Timed(delegate { return Apps(); }, 10000, true);
            case "launch":
                CheckControl(Int(request, "generation"), true);
                return Launch((string)request["app"]);
            case "idle":
                // firm: a hand that only moves the mouse does not count.
                long last = Interlocked.Read(ref lastHumanInput);
                if (request.ContainsKey("firm") && (bool)request["firm"] && !Held(1) && !Held(2) && !Held(4)) last = Interlocked.Read(ref lastFirmInput);
                // What only sent or approved a request does not hold a task up, but somebody is at the PC.
                bool any = request.ContainsKey("any") && (bool)request["any"];
                return last == long.MinValue || !any && last <= Interlocked.Read(ref forgiven) ? 3600000 : (int)Math.Min(3600000, (DateTime.UtcNow.Ticks - last) / TimeSpan.TicksPerMillisecond);
            case "foreground":
                RememberForeground(GetForegroundWindow());
                return Interlocked.Read(ref lastExternalWindow).ToString();
            case "action": return Act(request);
            case "look": return TakeLook(request);
            case "seek": return SeekLook(request);
            case "react": return React(request);
            case "tune": return Tune(request);
            case "playFor": return PlayFor(request);
            case "walk": return WalkRoute(request);
            case "barsAgain": return BarsAgain(request);
            case "pointer": return new { shown = CursorShown() };
            case "playing": return HowItGoes(NowPlaying());
            case "playStyle": return ChangeStyle(request);
            case "playGain": return NoteGain(request);
            case "playAround": { Game played = NowPlaying(); return played.Around == null ? null : played.Around(request); }
            case "playShots": return ShotsOf();
            case "rehearse": return Rehearse(request);
            case "tellPlay": { Game played = NowPlaying(); if (played.Tell != null) played.Tell(request.ContainsKey("what") ? (string)request["what"] : null); return true; }
            case "quit": return QuitPlay(request);
            case "moments": return Recent(request);
            case "samePlace": return SamePlace(request);
            case "noticed": return Noticed(request);
            case "track": return Track(request);
            case "glance": return Glance(request);
            case "see": return See(request);
            case "seen": return TakeSeen(request);
            case "play": return Play(request);
            case "playNow": return PlayNow(request);
            case "playCheck": return PlayCheck(request);
            case "colors": return Colors(request);
            case "talking": return Talking.Look(request, appProcess);
            case "browsers": return Browsers.List();
            case "soundState":
                var own = new HashSet<uint>();
                foreach (object item in (System.Collections.IEnumerable)request["processes"]) own.Add(Convert.ToUInt32(item));
                return SoundState.Read((string)request["speaker"], own);
            case "unpainted": return Unpainted(request);
            case "letters": return Letters(request);
            case "swatches": return Swatches(request);
            case "window":
                CheckControl(Int(request, "generation"), true);
                IntPtr changed = new IntPtr(Int64.Parse((string)request["window"]));
                Remember();
                if ((string)request["change"] == "move") return MoveToDisplay(changed, Display((string)request["display"]));
                return ChangeWindow(changed, (string)request["change"]);
            case "setValue":
                CheckControl(request.ContainsKey("window") ? VersionOf(request, new IntPtr(Convert.ToInt64((string)request["window"]))) : Int(request, "generation"));
                return Timed(delegate { return SetValue(request); }, 4000, false);
            case "launchBehind": return LaunchBehind(request);
            case "operate": return Operate(request);
            case "show": return Show(request);
            case "table": return Timed(delegate { return Table(request); }, 7000, false);
            case "burst": return Burst(request);
            case "calm": return Calm(request);
            case "ready": return Ready(request);
            case "bind":
                var next = new List<Binding>();
                foreach (object item in (System.Collections.IEnumerable)request["bindings"])
                {
                    var source = (Dictionary<string, object>)item;
                    next.Add(new Binding { Name = (string)source["name"], Key = (uint)Int(source, "key"), Control = (bool)source["control"],
                        Alt = (bool)source["alt"], Shift = (bool)source["shift"], Windows = (bool)source["windows"] });
                }
                bindings = next.ToArray();
                return true;
            case "places": return Places(request);
            case "machine": return Timed(delegate { return Machine.Do(request); }, 10000, true);
            case "about": return Timed(delegate { return Health.Do(request); }, 12000, false);
            case "findFiles": return Timed(delegate { return FindFiles(request); }, 12000, false);
            default: throw new InvalidOperationException("Unknown Windows command.");
        }
    }

    [DllImport("user32.dll")] private static extern uint GetClipboardSequenceNumber();

    private static object Bounds(Rectangle bounds)
    {
        return new { x = bounds.X, y = bounds.Y, width = bounds.Width, height = bounds.Height };
    }

    private sealed class DisplayArea
    {
        public IntPtr Handle;
        public string Id;
        public bool Primary;
        public Rectangle Bounds, Work;
    }

    private static DisplayArea AreaOfMonitor(IntPtr handle)
    {
        var info = new MonitorInfo { size = Marshal.SizeOf(typeof(MonitorInfo)) };
        if (handle == IntPtr.Zero || !GetMonitorInfo(handle, ref info)) return null;
        return new DisplayArea { Handle = handle, Id = info.device, Primary = (info.flags & 1) != 0,
            Bounds = Rectangle.FromLTRB(info.bounds.left, info.bounds.top, info.bounds.right, info.bounds.bottom),
            Work = Rectangle.FromLTRB(info.work.left, info.work.top, info.work.right, info.work.bottom) };
    }

    // Asked fresh each time, because a display can be unplugged or rearranged between two steps.
    private static List<DisplayArea> DisplayAreas()
    {
        var found = new List<DisplayArea>();
        EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate(IntPtr handle, IntPtr context, IntPtr area, IntPtr data)
        {
            DisplayArea display = AreaOfMonitor(handle);
            if (display != null) found.Add(display);
            return true;
        }, IntPtr.Zero);
        return found;
    }

    // Whether all of a place is on some display
    private static bool OnDisplays(Rectangle place)
    {
        long seen = 0;
        foreach (DisplayArea one in DisplayAreas()) { Rectangle part = Rectangle.Intersect(one.Bounds, place); seen += (long)part.Width * part.Height; }
        return seen >= (long)place.Width * place.Height;
    }

    private static DisplayArea Display(string id)
    {
        foreach (DisplayArea display in DisplayAreas())
            if (display.Id == id) return display;
        throw new InvalidOperationException("The selected display is unavailable.");
    }

    // The display that shows most of the window, or the one a minimized window returns to.
    private static string DisplayOf(IntPtr window)
    {
        DisplayArea display = AreaOfMonitor(MonitorFromWindow(window, 0));
        return display == null ? null : display.Id;
    }

    private static void CheckLayout(Dictionary<string, object> request, Rectangle bounds)
    {
        var expected = (Dictionary<string, object>)request["bounds"];
        if (bounds.X != Int(expected, "x") || bounds.Y != Int(expected, "y") ||
            bounds.Width != Int(expected, "width") || bounds.Height != Int(expected, "height"))
            throw new InvalidOperationException("The display layout changed. Observe again.");
    }

    private static bool Controllable(IntPtr window, out uint process)
    {
        process = 0;
        if (!IsWindowVisible(window) || MonitorFromWindow(window, 0) == IntPtr.Zero ||
            GetWindowThreadProcessId(window, out process) == 0 || process == appProcess) return false;
        uint cloaked;
        return DwmGetWindowAttribute(window, 14, out cloaked, sizeof(uint)) != 0 || cloaked == 0;
    }

    private static readonly HashSet<string> installed = new HashSet<string>();
    private static readonly Dictionary<ControlType, string> Kinds = new Dictionary<ControlType, string> {
        { ControlType.Button, "button" }, { ControlType.SplitButton, "button" }, { ControlType.Hyperlink, "link" },
        { ControlType.MenuItem, "menu item" }, { ControlType.TabItem, "tab" }, { ControlType.CheckBox, "checkbox" },
        { ControlType.RadioButton, "option" }, { ControlType.ListItem, "item" }, { ControlType.TreeItem, "item" },
        { ControlType.DataItem, "item" }, { ControlType.Edit, "field" }, { ControlType.ComboBox, "dropdown" },
        { ControlType.HeaderItem, "button" }, { ControlType.Slider, "slider" }, { ControlType.Document, "document" }, { ControlType.Image, "image" },
    };

    // Accessibility calls run inside the other app. A frozen app must not freeze WormDive.
    private static object Timed(Func<object> work, int limit, bool shell)
    {
        object result = null;
        Exception problem = null;
        var thread = new Thread(delegate() { try { result = work(); } catch (Exception error) { problem = error; } }) { IsBackground = true };
        thread.SetApartmentState(shell ? ApartmentState.STA : ApartmentState.MTA);
        thread.Start();
        if (!thread.Join(limit)) throw new InvalidOperationException("The app did not describe its controls in time.");
        if (problem != null) throw new InvalidOperationException(problem.Message);
        return result;
    }

    private static string AppName(uint process)
    {
        try { using (Process owner = Process.GetProcessById((int)process)) return owner.ProcessName; }
        catch (Exception) { return ""; }
    }

    private static string Title(IntPtr window)
    {
        var caption = new StringBuilder(256);
        GetWindowText(window, caption, caption.Capacity);
        return caption.ToString();
    }

    private static object ForegroundState(string display)
    {
        IntPtr window = GetForegroundWindow();
        uint process = 0;
        string shown = DisplayOf(window);
        bool here = window != IntPtr.Zero && Controllable(window, out process) && shown == display;
        if (process == 0) GetWindowThreadProcessId(window, out process);
        return new { foreground = window.ToInt64().ToString(), process = process, own = process == appProcess, here = here, display = shown,
            title = Title(window), app = AppName(process), bounds = Bounds(Display(display).Bounds) };
    }

    private static object Apps()
    {
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
        var apps = new List<object>();
        lock (installed)
        {
            installed.Clear();
            foreach (dynamic item in shell.NameSpace("shell:AppsFolder").Items())
            {
                string id = item.Path, name = item.Name;
                installed.Add(id);
                apps.Add(new { id = id, name = name });
            }
        }
        return apps;
    }

    // Only an entry from the Start menu's own app list can be started.
    private static bool Launch(string id)
    {
        lock (installed)
            if (!installed.Contains(id) || id.IndexOf('"') >= 0) throw new InvalidOperationException("That app is not installed.");
        ReleaseForegroundLock();
        AllowSetForegroundWindow(0xFFFFFFFF);
        using (Process.Start(new ProcessStartInfo("explorer.exe", "\"shell:AppsFolder\\" + id + "\"") { UseShellExecute = false })) { }
        return true;
    }

    private static IntPtr ReadableWindow()
    {
        IntPtr window = GetForegroundWindow();
        uint process;
        GetWindowThreadProcessId(window, out process);
        return process == appProcess ? new IntPtr(Interlocked.Read(ref lastExternalWindow)) : window;
    }

    // Menus and dropdowns are separate windows stacked above the one that opened them.
    private static List<IntPtr> WithPopups(IntPtr window)
    {
        uint owner;
        GetWindowThreadProcessId(window, out owner);
        var roots = new List<IntPtr>();
        EnumWindows(delegate(IntPtr candidate, IntPtr data)
        {
            if (candidate == window) return false;
            uint process, cloaked;
            GetWindowThreadProcessId(candidate, out process);
            Rect area;
            if (process == owner && IsWindowVisible(candidate) && GetWindowRect(candidate, out area) &&
                area.right - area.left > 8 && area.bottom - area.top > 8 &&
                (DwmGetWindowAttribute(candidate, 14, out cloaked, sizeof(uint)) != 0 || cloaked == 0)) roots.Add(candidate);
            return roots.Count < 6;
        }, IntPtr.Zero);
        roots.Add(window);
        return roots;
    }

    private static Condition Usable(bool includeText)
    {
        var types = new List<Condition>();
        foreach (ControlType type in Kinds.Keys) types.Add(new PropertyCondition(AutomationElement.ControlTypeProperty, type));
        if (includeText) types.Add(new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Text));
        // Apps with controls of their own kind still say that these can be pressed.
        types.Add(new AndCondition(new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Custom), new PropertyCondition(AutomationElement.IsInvokePatternAvailableProperty, true)));
        return new OrCondition(types.ToArray());
    }

    // Some apps take several milliseconds for each control they describe, and have thousands, so a whole look never ends.
    // Such a window counts as one that describes nothing for a while, and what is in its picture has to do. Asking again and again would only slow it down.
    private sealed class Slow { public uint Process; public long Until; public int Times; public Thread Asking; }
    private static readonly Dictionary<IntPtr, Slow> SlowWindows = new Dictionary<IntPtr, Slow>();

    private static bool IsSlow(IntPtr window)
    {
        uint process;
        GetWindowThreadProcessId(window, out process);
        lock (SlowWindows)
        {
            Slow known;
            return SlowWindows.TryGetValue(window, out known) && known.Process == process && (known.Asking.IsAlive || Clock.ElapsedMilliseconds < known.Until);
        }
    }

    // window: one that is not in front, to know its names before it is opened.
    private static IntPtr AskedWindow(Dictionary<string, object> request)
    {
        return request.ContainsKey("window") ? new IntPtr(Convert.ToInt64((string)request["window"])) : ReadableWindow();
    }

    private static object ControlsInTime(Dictionary<string, object> request)
    {
        IntPtr window = AskedWindow(request);
        uint process;
        GetWindowThreadProcessId(window, out process);
        if (!IsSlow(window))
        {
            ReadBefore mark;
            object result = ReadAgain(request, window, out mark);
            if (result != null) return result;
            Exception problem = null;
            bool text = request.ContainsKey("text") && (bool)request["text"];
            var thread = new Thread(delegate() { try { result = Controls(request); } catch (Exception error) { problem = error; } }) { IsBackground = true };
            thread.SetApartmentState(ApartmentState.MTA);
            thread.Start();
            // A long text takes its time in any app.
            if (thread.Join(text ? 6000 : 2500))
            {
                if (problem != null) throw new InvalidOperationException(problem.Message);
                lock (SlowWindows) SlowWindows.Remove(window);
                KeepRead(mark, result);
                return result;
            }
            // One behind others can just be asleep. It gets a fresh start when it comes to the front.
            if (!request.ContainsKey("window")) lock (SlowWindows)
            {
                Slow known;
                int times = SlowWindows.TryGetValue(window, out known) && known.Process == process ? known.Times + 1 : 0;
                if (SlowWindows.Count > 50) SlowWindows.Clear();
                SlowWindows[window] = new Slow { Process = process, Times = times, Asking = thread, Until = Clock.ElapsedMilliseconds + Math.Min(600000, 30000L << Math.Min(times, 5)) };
            }
        }
        Rectangle screen = Display((string)request["display"]).Bounds;
        return new { foreground = window.ToInt64().ToString(), display = DisplayOf(window), title = Title(window), app = AppName(process), bounds = Bounds(screen),
            controls = new object[0], rest = new object[0], text = "", slow = true };
    }

    private static object Controls(Dictionary<string, object> request)
    {
        IntPtr window = AskedWindow(request);
        bool wantText = request.ContainsKey("text") && (bool)request["text"];
        string shown = (string)request["display"];
        Rectangle screen = Display(shown).Bounds;
        List<DisplayArea> displays = DisplayAreas();
        // rest: controls without a name, and those that are grayed out. They are only described.
        var found = new List<object>();
        var rest = new List<object>();
        var words = new StringBuilder();
        bool wantLinks = request.ContainsKey("links") && (bool)request["links"];
        // The text of a whole page or document comes from one place, also what is not in view. Labels are for windows without one.
        string page = wantText ? DocumentText(window, ControlType.Document, 300000) : "";
        var cache = new CacheRequest { TreeScope = TreeScope.Element, AutomationElementMode = AutomationElementMode.None };
        foreach (AutomationProperty property in new[] { AutomationElement.NameProperty, AutomationElement.ControlTypeProperty,
            AutomationElement.BoundingRectangleProperty, AutomationElement.IsOffscreenProperty, AutomationElement.HelpTextProperty, AutomationElement.IsEnabledProperty,
            AutomationElement.AutomationIdProperty, AutomationElement.IsPasswordProperty, ValuePattern.ValueProperty, TogglePattern.ToggleStateProperty, SelectionItemPattern.IsSelectedProperty })
            cache.Add(property);
        foreach (IntPtr root in WithPopups(window))
        {
            AutomationElementCollection elements;
            try
            {
                AutomationElement source = AutomationElement.FromHandle(root);
                using (cache.Activate()) elements = source.FindAll(TreeScope.Descendants, Usable(wantText && page.Length == 0));
            }
            catch (ElementNotAvailableException) { continue; }
            foreach (AutomationElement element in elements)
            {
                if (found.Count >= 1500) break;
                AutomationElement.AutomationElementInformation info = element.Cached;
                string name = (info.Name ?? "").Trim();
                if (info.ControlType == ControlType.Text)
                {
                    if (!info.IsOffscreen && name.Length > 0 && words.Length < 7000) words.Append(name).Append('\n');
                    continue;
                }
                System.Windows.Rect area = info.BoundingRectangle;
                if (area.IsEmpty || Double.IsInfinity(area.Width)) continue;
                var whole = new Rectangle((int)area.X, (int)area.Y, (int)area.Width, (int)area.Height);
                var visible = Rectangle.Intersect(screen, whole);
                // A window can lie across two displays, with this control on the other one.
                string elsewhere = null;
                if (displays.Count > 1 && !info.IsOffscreen && (visible.Width < 3 || visible.Height < 3))
                    foreach (DisplayArea display in displays)
                    {
                        Rectangle part = Rectangle.Intersect(display.Bounds, whole);
                        if (display.Id != shown && part.Width >= 3 && part.Height >= 3) { elsewhere = display.Id; break; }
                    }
                string kind;
                if (!Kinds.TryGetValue(info.ControlType, out kind)) kind = "button";
                bool field = kind == "field" || kind == "document" || kind == "dropdown";
                // An icon often has its name only in its tooltip.
                string tip = (info.HelpText ?? "").Trim();
                if (tip.Length > 0 && !Array.Exists(name.ToCharArray(), char.IsLetterOrDigit)) name = tip;
                bool away = info.IsOffscreen || visible.Width < 3 || visible.Height < 3;
                if (!info.IsEnabled || name.Length == 0 && !field)
                {
                    if (!away && rest.Count < 150 && kind != "image" && kind != "document" && kind != "item" && kind != "link" && (name.Length > 0 || visible.Width < 200 && visible.Height < 120))
                        rest.Add(new { name = name.Length > 160 ? name.Substring(0, 160) : name, kind = kind, id = info.AutomationId, off = !info.IsEnabled,
                            x = visible.X, y = visible.Y, width = visible.Width, height = visible.Height, hidden = false });
                    continue;
                }
                object value = (field || wantLinks && kind == "link") && !info.IsPassword ? element.GetCachedPropertyValue(ValuePattern.ValueProperty, true) : null;
                string text = value as string;
                // Whether a button such as Bold is on. Null when the app does not say.
                object toggled = element.GetCachedPropertyValue(TogglePattern.ToggleStateProperty, true), selected = element.GetCachedPropertyValue(SelectionItemPattern.IsSelectedProperty, true);
                object on = toggled is ToggleState ? (ToggleState)toggled == ToggleState.On : selected is bool ? selected : null;
                found.Add(new { on = on, name = name.Length > 160 ? name.Substring(0, 160) : name, kind = kind, id = info.AutomationId,
                    x = visible.X, y = visible.Y, width = visible.Width, height = visible.Height,
                    hidden = away, elsewhere = elsewhere,
                    link = kind == "link" ? text : null, value = text == null || kind == "link" ? null : text.Length > 100 ? text.Substring(0, 100) : text });
            }
        }
        if (wantText && page.Length == 0) words.Append(DocumentText(window, ControlType.Edit, 300000));
        uint process;
        GetWindowThreadProcessId(window, out process);
        return new { foreground = window.ToInt64().ToString(), display = DisplayOf(window), title = Title(window), app = AppName(process),
            bounds = Bounds(screen), controls = found, rest = rest, text = page.Length > 0 ? page : words.ToString() };
    }

    // Editors keep their text in a document control instead of separate labels.
    private static string DocumentText(IntPtr window, ControlType type, int limit)
    {
        try
        {
            foreach (AutomationElement element in AutomationElement.FromHandle(window).FindAll(TreeScope.Descendants,
                new PropertyCondition(AutomationElement.ControlTypeProperty, type)))
            {
                object pattern;
                if (element.Current.IsPassword || element.Current.IsOffscreen || !element.TryGetCurrentPattern(TextPattern.Pattern, out pattern)) continue;
                string text = ((TextPattern)pattern).DocumentRange.GetText(limit);
                if (text.Trim().Length > 0) return text;
            }
        }
        catch (ElementNotAvailableException) { }
        catch (InvalidOperationException) { }
        return "";
    }

    private static string Caret(string foreground)
    {
        IntPtr window = GetForegroundWindow();
        if (window.ToInt64().ToString() != foreground) return null;
        // A command line is not prose.
        var name = new StringBuilder(64);
        GetClassName(window, name, name.Capacity);
        return name.ToString() == "ConsoleWindowClass" ? null : BeforeCaret(AutomationElement.FocusedElement);
    }

    // All text in the field with the cursor. Null when there is no field that can be written in, or it does not say.
    private static string Written(AutomationElement element)
    {
        if (element == null) return null;
        AutomationElement.AutomationElementInformation info = element.Current;
        if (info.IsPassword || info.ProcessId == appProcess || info.ControlType != ControlType.Document && info.ControlType != ControlType.Edit && info.ControlType != ControlType.ComboBox) return null;
        object value, editor;
        bool hasValue = element.TryGetCurrentPattern(ValuePattern.Pattern, out value), hasText = element.TryGetCurrentPattern(TextPattern.Pattern, out editor);
        if (hasValue && ((ValuePattern)value).Current.IsReadOnly) return null;
        if (!hasValue && info.ControlType == ControlType.Document)
        {
            object fixedText = hasText ? ((TextPattern)editor).DocumentRange.GetAttributeValue(TextPattern.IsReadOnlyAttribute) : null;
            if (!(fixedText is bool) || (bool)fixedText) return null;
        }
        string text = hasValue ? ((ValuePattern)value).Current.Value : null;
        // Some editors leave the value empty and have their words only as text.
        if (String.IsNullOrEmpty(text) && hasText) text = ((TextPattern)editor).DocumentRange.GetText(20000);
        // An empty field can give its label or the hint inside it as its text.
        string bare = (text ?? "").Replace("\uFEFF", "").Trim();
        return text != null && bare.Length > 0 && (bare == (info.Name ?? "").Trim() || bare == (info.HelpText ?? "").Trim()) ? "" : text;
    }

    // The character before the caret in an editor for longer text. Null means unknown or not such an editor.
    private static string BeforeCaret(AutomationElement element)
    {
        if (element == null) return null;
        AutomationElement.AutomationElementInformation info = element.Current;
        object pattern;
        if (info.IsPassword || info.ProcessId == appProcess || info.ControlType != ControlType.Document && info.ControlType != ControlType.Edit ||
            !element.TryGetCurrentPattern(TextPattern.Pattern, out pattern)) return null;
        var editor = (TextPattern)pattern;
        System.Windows.Automation.Text.TextPatternRange[] selection = editor.GetSelection();
        if (selection.Length != 1) return null;
        System.Windows.Automation.Text.TextPatternRange caret = selection[0].Clone();
        var start = System.Windows.Automation.Text.TextPatternRangeEndpoint.Start;
        var end = System.Windows.Automation.Text.TextPatternRangeEndpoint.End;
        if (caret.CompareEndpoints(start, caret, end) != 0) return null;
        // A page that can only be read is a document too.
        object fixedText = caret.GetAttributeValue(TextPattern.IsReadOnlyAttribute);
        bool editable = fixedText is bool && !(bool)fixedText;
        if (element.TryGetCurrentPattern(ValuePattern.Pattern, out pattern))
        {
            if (((ValuePattern)pattern).Current.IsReadOnly) return null;
            editable = true;
        }
        if (!editable || fixedText is bool && (bool)fixedText) return null;
        if (info.ControlType == ControlType.Edit)
        {
            bool lines = info.NativeWindowHandle != 0 && info.ClassName.IndexOf("edit", StringComparison.OrdinalIgnoreCase) >= 0 &&
                (GetWindowLong(new IntPtr(info.NativeWindowHandle), -16) & 4) != 0;
            // Only a field with several lines can hold a line break.
            if (!lines && editor.DocumentRange.GetText(20000).IndexOfAny(new[] { '\r', '\n' }) < 0) return null;
        }
        if (caret.MoveEndpointByUnit(start, System.Windows.Automation.Text.TextUnit.Character, -1) == 0) return "";
        return caret.GetText(8);
    }

    private static object Reveal(Dictionary<string, object> request)
    {
        if (IsSlow(ReadableWindow())) return false;
        string name = (string)request["name"];
        foreach (IntPtr root in WithPopups(ReadableWindow()))
            foreach (AutomationElement element in AutomationElement.FromHandle(root).FindAll(TreeScope.Descendants,
                new AndCondition(Usable(false), new PropertyCondition(AutomationElement.NameProperty, name))))
            {
                object pattern;
                if (!element.TryGetCurrentPattern(ScrollItemPattern.Pattern, out pattern)) continue;
                ((ScrollItemPattern)pattern).ScrollIntoView();
                return true;
            }
        return false;
    }

    // Closing asks the app to close, so it can still offer to save.
    private static bool ChangeWindow(IntPtr window, string change)
    {
        if (change == "close") return PostMessage(window, 0x0010, IntPtr.Zero, IntPtr.Zero);
        if (change == "minimize" || change == "maximize" || change == "restore") return ShowWindowAsync(window, change == "minimize" ? 6 : change == "maximize" ? 3 : 9);
        return PlaceWindow(window, change);
    }

    // Puts a window in a part of its display: left, right, top, bottom, two of these for a corner, or center.
    // Also makes it bigger or smaller around its middle, or shifts it a little.
    private static bool PlaceWindow(IntPtr window, string change)
    {
        uint process;
        if (!Controllable(window, out process)) throw new InvalidOperationException("The window closed.");
        DisplayArea display = AreaOfMonitor(MonitorFromWindow(window, 2));
        if (display == null) throw new InvalidOperationException("The window is not on a display.");
        Rectangle work = display.Work;
        for (int turn = 0; turn < 2 && (IsZoomed(window) || IsIconic(window)); turn++)
        {
            ShowWindowAsync(window, 9);
            bool iconic = IsIconic(window);
            for (int i = 0; i < 40 && (iconic ? IsIconic(window) : IsZoomed(window)); i++) Thread.Sleep(25);
        }
        Thread.Sleep(60);
        Rectangle now = WindowArea(window), seen = now;
        // Windows 10 and 11 draw an invisible border around a window, which would leave a gap.
        Rect frame;
        if (DwmGetWindowAttribute(window, 9, out frame, Marshal.SizeOf(typeof(Rect))) == 0 && frame.right > frame.left)
            seen = Rectangle.FromLTRB(frame.left, frame.top, frame.right, frame.bottom);
        bool resizable = (GetWindowLong(window, -16) & 0x40000) != 0;
        Rectangle to = seen;
        if (change.StartsWith("shift "))
        {
            int across = work.Width / 12, down = work.Height / 12;
            to.Offset(change.EndsWith("left") ? -across : change.EndsWith("right") ? across : 0, change.EndsWith("up") ? -down : change.EndsWith("down") ? down : 0);
        }
        else if (change == "bigger" || change == "smaller")
        {
            if (!resizable) throw new InvalidOperationException("That window cannot be resized.");
            double by = change == "bigger" ? 1.25 : 0.8;
            to.Width = Math.Min(work.Width, Math.Max(320, (int)(seen.Width * by)));
            to.Height = Math.Min(work.Height, Math.Max(220, (int)(seen.Height * by)));
            to.X = seen.X + (seen.Width - to.Width) / 2;
            to.Y = seen.Y + (seen.Height - to.Height) / 2;
        }
        else if (change == "center")
        {
            to.X = work.X + (work.Width - to.Width) / 2;
            to.Y = work.Y + (work.Height - to.Height) / 2;
        }
        else
        {
            bool left = change.Contains("left"), right = change.Contains("right"), top = change.Contains("top"), bottom = change.Contains("bottom");
            if (!left && !right && !top && !bottom) throw new InvalidOperationException("Unknown window change.");
            if (resizable) to.Size = new Size(left || right ? work.Width / 2 : work.Width, top || bottom ? work.Height / 2 : work.Height);
            to.X = right ? work.Right - to.Width : work.X;
            to.Y = bottom ? work.Bottom - to.Height : work.Y;
        }
        if (!change.StartsWith("shift "))
        {
            to.X = Math.Max(work.X, Math.Min(to.X, work.Right - to.Width));
            to.Y = Math.Max(work.Y, Math.Min(to.Y, work.Bottom - to.Height));
        }
        // The title bar stays in reach.
        else to.Y = Math.Max(work.Y, Math.Min(to.Y, work.Bottom - 40));
        const uint Quiet = 0x4014;
        if (!SetWindowPos(window, IntPtr.Zero, to.X - (seen.X - now.X), to.Y - (seen.Y - now.Y), to.Width + now.Width - seen.Width, to.Height + now.Height - seen.Height,
            Quiet | (to.Size == seen.Size ? 1u : 0u))) throw new InvalidOperationException("Windows did not allow that window to be moved.");
        for (int i = 0; i < 24 && WindowArea(window) == now && to != seen; i++) Thread.Sleep(25);
        return true;
    }

    private static object Cursor()
    {
        Point point;
        if (!GetCursorPos(out point)) throw new InvalidOperationException("The desktop cursor is unavailable.");
        DisplayArea display = AreaOfMonitor(MonitorFromPoint(point, 2));
        return new { x = point.X, y = point.Y, display = display == null ? null : display.Id };
    }

    // Whether some text is selected where the user is writing.
    private static bool HasSelection()
    {
        AutomationElement element = AutomationElement.FocusedElement;
        object pattern;
        if (element == null || element.Current.ProcessId == appProcess || !element.TryGetCurrentPattern(TextPattern.Pattern, out pattern)) return false;
        foreach (System.Windows.Automation.Text.TextPatternRange range in ((TextPattern)pattern).GetSelection()) if (range.GetText(1).Length > 0) return true;
        return false;
    }

    // The text that is selected in the field at work, or null. The clipboard of the user is left alone.
    private static string SelectedText()
    {
        AutomationElement element = AutomationElement.FocusedElement;
        object pattern;
        if (element == null || element.Current.ProcessId == appProcess || element.Current.IsPassword || !element.TryGetCurrentPattern(TextPattern.Pattern, out pattern)) return null;
        // Several separate parts cannot be written back in one go.
        System.Windows.Automation.Text.TextPatternRange[] ranges = ((TextPattern)pattern).GetSelection();
        string text = ranges.Length == 1 ? ranges[0].GetText(100001) : "";
        return text.Length > 0 && text.Length <= 100000 ? text : null;
    }

    // Keep the window's relative place, and never let it be larger than the display it goes to.
    private static Rectangle PlaceIn(Rectangle window, Rectangle from, Rectangle to)
    {
        int width = Math.Min(window.Width, to.Width), height = Math.Min(window.Height, to.Height);
        double across = Math.Max(0, Math.Min(1, (window.X - from.X) / (double)Math.Max(1, from.Width - window.Width)));
        double down = Math.Max(0, Math.Min(1, (window.Y - from.Y) / (double)Math.Max(1, from.Height - window.Height)));
        return new Rectangle(to.X + (int)Math.Round((to.Width - width) * across), to.Y + (int)Math.Round((to.Height - height) * down), width, height);
    }

    private static Rectangle WindowArea(IntPtr window)
    {
        Rect area;
        if (!GetWindowRect(window, out area)) throw new InvalidOperationException("The window closed.");
        return Rectangle.FromLTRB(area.left, area.top, area.right, area.bottom);
    }

    private static bool MoveToDisplay(IntPtr window, DisplayArea to)
    {
        uint process;
        if (!Controllable(window, out process)) throw new InvalidOperationException("The window closed.");
        DisplayArea from = AreaOfMonitor(MonitorFromWindow(window, 0));
        if (from == null) throw new InvalidOperationException("The window is not on a display.");
        if (from.Id == to.Id) return true;
        bool filled = IsZoomed(window);
        if (filled || IsIconic(window))
        {
            ShowWindowAsync(window, 9);
            for (int i = 0; i < 40 && IsIconic(window); i++) Thread.Sleep(25);
            // A window minimized from full size comes back at full size first.
            if (IsZoomed(window)) { filled = true; ShowWindowAsync(window, 9); }
            for (int i = 0; i < 40 && IsZoomed(window); i++) Thread.Sleep(25);
        }
        const uint Quiet = 0x4014; // Keep the order and the focus, and do not wait for a frozen app.
        // Its size stays as it is here: Windows or the app rescales it for the other display.
        Rectangle place = PlaceIn(WindowArea(window), from.Work, to.Work);
        if (!SetWindowPos(window, IntPtr.Zero, place.X, place.Y, 0, 0, Quiet | 1))
            throw new InvalidOperationException("Windows did not allow that window to be moved.");
        for (int i = 0; i < 40 && MonitorFromWindow(window, 0) != to.Handle; i++) Thread.Sleep(25);
        Thread.Sleep(150);
        Rectangle now = WindowArea(window), fitted = PlaceIn(now, to.Work, to.Work);
        if (fitted != now)
        {
            bool resizable = (GetWindowLong(window, -16) & 0x40000) != 0;
            SetWindowPos(window, IntPtr.Zero, fitted.X, fitted.Y, fitted.Width, fitted.Height, Quiet | (resizable && fitted.Size != now.Size ? 0u : 1u));
        }
        if (filled) ShowWindowAsync(window, 3);
        for (int i = 0; i < 20 && MonitorFromWindow(window, 0) != to.Handle; i++) Thread.Sleep(25);
        if (MonitorFromWindow(window, 0) != to.Handle) throw new InvalidOperationException("The window did not move to that display.");
        return true;
    }

    private static object SetValue(Dictionary<string, object> request)
    {
        IntPtr window = request.ContainsKey("window") ? new IntPtr(Convert.ToInt64((string)request["window"])) : ReadableWindow();
        if (IsSlow(window)) return false;
        string name = (string)request["name"];
        // Without a percentage it only tells where the slider is.
        bool set = request.ContainsKey("percent");
        foreach (IntPtr root in WithPopups(window))
            foreach (AutomationElement element in AutomationElement.FromHandle(root).FindAll(TreeScope.Descendants,
                new PropertyCondition(AutomationElement.NameProperty, name)))
            {
                object pattern;
                if (!element.TryGetCurrentPattern(RangeValuePattern.Pattern, out pattern)) continue;
                var range = (RangeValuePattern)pattern;
                RangeValuePattern.RangeValuePatternInformation now = range.Current;
                double span = now.Maximum - now.Minimum, before = span > 0 ? (now.Value - now.Minimum) * 100 / span : 0, after = before;
                if (set)
                {
                    if (now.IsReadOnly) continue;
                    double percent = Convert.ToDouble(request["percent"]);
                    range.SetValue(now.Minimum + span * percent / 100);
                    // Some apps move it a moment later.
                    for (int i = 0; i < 8 && span > 0; i++)
                    {
                        after = (range.Current.Value - now.Minimum) * 100 / span;
                        if (Math.Abs(after - percent) < 1 || Math.Abs(after - before) >= 1) break;
                        Thread.Sleep(40);
                    }
                }
                if (span <= 0) return true;
                return new { percent = after, before = before, step = now.SmallChange * 100 / span };
            }
        return false;
    }

    private static object Describe(AutomationElement element)
    {
        // Text and icons sit inside the button that a click actually presses.
        for (int depth = 0; element != null && depth < 4; depth++)
        {
            AutomationElement.AutomationElementInformation info = element.Current;
            string kind;
            if (Kinds.TryGetValue(info.ControlType, out kind) && kind != "image")
            {
                System.Windows.Rect area = info.BoundingRectangle;
                bool placed = !area.IsEmpty && !Double.IsInfinity(area.Width);
                return new { name = (info.Name ?? "").Trim(), hint = info.HelpText ?? "", kind = kind, app = AppName((uint)info.ProcessId),
                    x = placed ? (int)area.X : 0, y = placed ? (int)area.Y : 0, width = placed ? (int)area.Width : 0, height = placed ? (int)area.Height : 0 };
            }
            element = TreeWalker.ControlViewWalker.GetParent(element);
        }
        return null;
    }

    // Where some words are in the active window, one area per line, as far as they can be seen.
    private static object Locate(Dictionary<string, object> request)
    {
        string text = ((string)request["text"]).Trim();
        bool scroll = request.ContainsKey("scroll") && (bool)request["scroll"];
        IntPtr window = ReadableWindow();
        Rectangle screen = Rectangle.Intersect(Display((string)request["display"]).Bounds, WindowArea(window));
        AutomationElement root = AutomationElement.FromHandle(window);
        var areas = new List<object>();
        // The same words can appear more than once. A mark that is followed stays with the one it was put on.
        int wanted = request.ContainsKey("index") ? Int(request, "index") : -1, index = 0, count = 0;
        foreach (ControlType type in new[] { ControlType.Document, ControlType.Edit })
        {
            if (areas.Count > 0) break;
            foreach (AutomationElement element in Those(root, type, null))
            {
                // Apps can fail here in many ways. One that does must not hide the others.
                try
                {
                    object pattern;
                    AutomationElement.AutomationElementInformation info = element.Current;
                    if (info.IsPassword || info.IsOffscreen || !element.TryGetCurrentPattern(TextPattern.Pattern, out pattern)) continue;
                    System.Windows.Rect view = info.BoundingRectangle;
                    Rectangle within = view.IsEmpty || Double.IsInfinity(view.Width) ? screen :
                        Rectangle.Intersect(screen, new Rectangle((int)view.X, (int)view.Y, (int)view.Width, (int)view.Height));
                    System.Windows.Automation.Text.TextPatternRange rest = ((TextPattern)pattern).DocumentRange.Clone(), first = null, range;
                    int start = count;
                    for (int tries = 0; tries < 30 && areas.Count == 0 && (range = rest.FindText(text, false, true)) != null; tries++, count++)
                    {
                        if (first == null) first = range;
                        if (wanted < 0 || wanted == count) { areas = Lines(range.GetBoundingRectangles(), within); index = count; }
                        if (wanted == count) break;
                        rest.MoveEndpointByRange(System.Windows.Automation.Text.TextPatternRangeEndpoint.Start, range, System.Windows.Automation.Text.TextPatternRangeEndpoint.End);
                    }
                    if (areas.Count == 0 && scroll && first != null)
                    {
                        first.ScrollIntoView(true);
                        // Pages glide on for a moment.
                        Thread.Sleep(350);
                        areas = Lines(first.GetBoundingRectangles(), within);
                        index = start;
                    }
                    if (areas.Count > 0 || wanted >= 0 && wanted == count) break;
                }
                catch (Exception) { }
            }
        }
        // Windows without a document show their words as separate labels.
        if (areas.Count == 0 && count == 0)
        {
            var cache = new CacheRequest { TreeScope = TreeScope.Element, AutomationElementMode = AutomationElementMode.None };
            foreach (AutomationProperty property in new[] { AutomationElement.NameProperty, AutomationElement.BoundingRectangleProperty, AutomationElement.IsOffscreenProperty }) cache.Add(property);
            foreach (IntPtr part in WithPopups(window))
            {
                if (areas.Count > 0) break;
                foreach (AutomationElement label in Those(AutomationElement.FromHandle(part), ControlType.Text, cache))
                {
                    if (label.Cached.IsOffscreen || (label.Cached.Name ?? "").IndexOf(text, StringComparison.OrdinalIgnoreCase) < 0) continue;
                    areas = Lines(new[] { label.Cached.BoundingRectangle }, Display((string)request["display"]).Bounds);
                    if (areas.Count > 0) break;
                }
            }
        }
        return new { foreground = window.ToInt64().ToString(), areas = areas, index = index };
    }

    private static List<AutomationElement> Those(AutomationElement root, ControlType type, CacheRequest cache)
    {
        var found = new List<AutomationElement>();
        try
        {
            using (cache == null ? null : cache.Activate())
                foreach (AutomationElement element in root.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, type))) found.Add(element);
        }
        catch (Exception) { }
        return found;
    }

    // Pieces of the same line become one area. What lies outside the view is left out.
    private static List<object> Lines(System.Windows.Rect[] pieces, Rectangle within)
    {
        var lines = new List<Rectangle>();
        foreach (System.Windows.Rect piece in pieces)
        {
            if (piece.IsEmpty || Double.IsInfinity(piece.Width)) continue;
            Rectangle part = Rectangle.Intersect(within, new Rectangle((int)piece.X, (int)piece.Y, (int)Math.Ceiling(piece.Width), (int)Math.Ceiling(piece.Height)));
            if (part.Width < 3 || part.Height < 3) continue;
            int last = lines.Count - 1;
            if (last >= 0 && Math.Abs(lines[last].Y + lines[last].Height / 2 - part.Y - part.Height / 2) < part.Height / 2 && part.X - lines[last].Right < part.Height)
                lines[last] = Rectangle.Union(lines[last], part);
            else if (lines.Count < 40) lines.Add(part);
        }
        var areas = new List<object>();
        foreach (Rectangle line in lines) areas.Add(Bounds(line));
        return areas;
    }

    private static object ElementAt(int x, int y)
    {
        return Describe(AutomationElement.FromPoint(new System.Windows.Point(x, y)));
    }

    // Windows only lets the process behind the latest input change the foreground window.
    // An empty, marked mouse event gives this helper that right without moving or clicking anything.
    private static void ReleaseForegroundLock()
    {
        Send(Mouse(0, 0, 0, 0));
    }

    private static bool Activate(IntPtr window, int version)
    {
        if (IsIconic(window))
        {
            ShowWindowAsync(window, 9);
            for (int i = 0; i < 20 && IsIconic(window); i++) Thread.Sleep(25);
        }
        for (int attempt = 0; attempt < 3 && GetForegroundWindow() != window; attempt++)
        {
            CheckControl(version, true);
            ReleaseForegroundLock();
            SetForegroundWindow(window);
            for (int i = 0; i < 12 && GetForegroundWindow() != window; i++) Thread.Sleep(25);
        }
        return GetForegroundWindow() == window;
    }

    private static object AreaOf(IntPtr window)
    {
        Rect area;
        return GetWindowRect(window, out area) ? new { x = area.left, y = area.top, width = area.right - area.left, height = area.bottom - area.top } : null;
    }

    private static object FindWindows(Dictionary<string, object> request)
    {
        // Without a display, windows on every display are listed.
        string only = request.ContainsKey("display") ? (string)request["display"] : null;
        if (only != null) Display(only);
        // People leave many windows open, and the one they mean can be at the very back.
        const int limit = 200;
        string[] terms = ((string)request["query"]).Split(new[] { ' ', '\t' }, StringSplitOptions.RemoveEmptyEntries);
        IntPtr foreground = GetForegroundWindow();
        var matches = new List<object>();
        EnumWindows(delegate(IntPtr window, IntPtr data)
        {
            uint process;
            if (!Controllable(window, out process)) return true;
            string display = DisplayOf(window);
            if (only != null && display != only) return true;
            var caption = new StringBuilder(256);
            if (GetWindowText(window, caption, caption.Capacity) == 0) return true;
            string title = caption.ToString(), app = "";
            try { using (Process owner = Process.GetProcessById((int)process)) app = owner.ProcessName; }
            catch (ArgumentException) { return true; }
            catch (System.ComponentModel.Win32Exception) { }
            catch (InvalidOperationException) { }
            string searchable = title + " " + app;
            foreach (string term in terms)
                if (searchable.IndexOf(term, StringComparison.OrdinalIgnoreCase) < 0) return true;
            matches.Add(new {
                handle = window.ToInt64().ToString(), process = process, title = title, app = app,
                minimized = IsIconic(window), maximized = IsZoomed(window), focused = window == foreground, area = AreaOf(window), display = display,
                // A dialog belongs to the window it was opened from.
                owner = GetAncestor(window, 3) == window ? null : GetAncestor(window, 3).ToInt64().ToString(),
            });
            return matches.Count < limit;
        }, IntPtr.Zero);
        return matches;
    }

    private static object Capture(Dictionary<string, object> request)
    {
        Rectangle bounds = Display((string)request["display"]).Bounds;
        IntPtr active = GetForegroundWindow();
        string foreground = active.ToInt64().ToString();
        int limit = Int(request, "maxWidth");
        // The same number of pixels for every screen shape, so text on an ultrawide screen stays as sharp as on any other.
        double scale = Math.Min(1.0, Math.Min((double)limit / Math.Max(bounds.Width, bounds.Height), Math.Sqrt((double)Int(request, "pixels") / ((double)bounds.Width * bounds.Height))));
        int width = Math.Max(1, (int)Math.Round(bounds.Width * scale));
        int height = Math.Max(1, (int)Math.Round(bounds.Height * scale));
        lock (Shot)
        {
            Shot.Used = Clock.ElapsedMilliseconds;
            bool same = Shot.Take(bounds) && Shot.Width == width && Shot.Height == height;
            // Most of the time nothing has moved since the last look, and then the last picture is still right.
            if (!same)
            {
                using (var image = new Bitmap(width, height, PixelFormat.Format24bppRgb))
                using (var memory = new MemoryStream())
                {
                    Scale(Shot.Now, image);
                    image.Save(memory, ImageFormat.Jpeg);
                    Shot.Data = Convert.ToBase64String(memory.ToArray());
                }
                Shot.Width = width; Shot.Height = height;
                Shot.Stamp = DateTime.UtcNow.Ticks.ToString();
            }
            // Whoever has this picture already is only told that it is still right.
            bool known = request.ContainsKey("known") && (string)request["known"] == Shot.Stamp;
            return new { width = width, height = height, foreground = foreground, foregroundChanged = active != GetForegroundWindow(), active = DisplayOf(active), bounds = Bounds(bounds), stamp = Shot.Stamp, data = known ? null : Shot.Data };
        }
    }

    // A picture for the user, in full size. of: the screen or the window they work in, or every screen.
    private static object SaveShot(Dictionary<string, object> request)
    {
        string of = (string)request["of"];
        IntPtr window = GetForegroundWindow();
        uint process, cloaked;
        GetWindowThreadProcessId(window, out process);
        if (window == IntPtr.Zero || process == appProcess)
        {
            // The bar of WormDive has the focus while somebody types in it. Then the window behind it is meant.
            window = IntPtr.Zero;
            EnumWindows(delegate(IntPtr candidate, IntPtr data)
            {
                uint owner;
                GetWindowThreadProcessId(candidate, out owner);
                if (owner == appProcess || !IsWindowVisible(candidate) || IsIconic(candidate) || Title(candidate) == "" ||
                    DwmGetWindowAttribute(candidate, 14, out cloaked, sizeof(uint)) == 0 && cloaked != 0) return true;
                window = candidate;
                return false;
            }, IntPtr.Zero);
        }
        string shown = DisplayOf(window);
        Rectangle area = of == "all" ? SystemInformation.VirtualScreen : Display(shown ?? (string)request["display"]).Bounds;
        if (of == "window")
        {
            Rect frame;
            if (window == IntPtr.Zero || shown == null || DwmGetWindowAttribute(window, 9, out frame, Marshal.SizeOf(typeof(Rect))) != 0) throw new InvalidOperationException("No window is open.");
            // A maximized window reaches a little past the edge.
            area = Rectangle.Intersect(Rectangle.FromLTRB(frame.left, frame.top, frame.right, frame.bottom), SystemInformation.VirtualScreen);
            if (area.Width < 1 || area.Height < 1) throw new InvalidOperationException("That window is not on the screen.");
        }
        using (var image = new Bitmap(area.Width, area.Height, PixelFormat.Format32bppRgb))
        using (Graphics reader = Graphics.FromImage(image))
        {
            Grab(reader, image, area.Location, area.Size);
            image.Save((string)request["file"], ImageFormat.Png);
        }
        return new { width = area.Width, height = area.Height, title = Title(window) };
    }

    private static readonly Stopwatch Clock = Stopwatch.StartNew();

    // Several moments in one picture, so movement is visible for the price of one image.
    private static object Burst(Dictionary<string, object> request)
    {
        Rectangle bounds = Display((string)request["display"]).Bounds;
        int gap = Int(request, "gap"), width = 800, height = Math.Max(1, bounds.Height * width / bounds.Width);
        using (var source = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format32bppRgb))
        using (var sheet = new Bitmap(width * 2, height * 2, PixelFormat.Format24bppRgb))
        using (var memory = new MemoryStream())
        using (Graphics input = Graphics.FromImage(source))
        using (Graphics output = Graphics.FromImage(sheet))
        using (var font = new Font("Segoe UI", 15f, FontStyle.Bold))
        {
            long began = Clock.ElapsedMilliseconds;
            for (int i = 0; i < 4; i++)
            {
                long wait = began + i * gap - Clock.ElapsedMilliseconds;
                if (wait > 0) Thread.Sleep((int)wait);
                long at = Clock.ElapsedMilliseconds - began;
                Grab(input, source, bounds.Location, bounds.Size);
                int x = i % 2 * width, y = i / 2 * height;
                output.DrawImage(source, new Rectangle(x, y, width, height));
                output.FillRectangle(Brushes.Black, x, y, 92, 30);
                output.DrawString(at + " ms", font, Brushes.Yellow, x + 3, y + 1);
            }
            sheet.Save(memory, ImageFormat.Jpeg);
            return new { width = sheet.Width, height = sheet.Height, data = Convert.ToBase64String(memory.ToArray()) };
        }
    }

    private sealed class Rule
    {
        public string When, Do;
        public Rectangle Area;
        public Color Wanted;
        public int Tolerance, Cooldown, Hold, Fired, Speed;
        public double Share;
        // Stays: it only has to be down, as for walking. Without it the game has to see a press.
        public bool AtMatch, Down, Stays;
        public Point Target;
        public List<ushort> Keys = new List<ushort>();
        public long Next, Release;
        public int[] Before;
        public Bitmap Image;
        public Graphics Reader;
        public Small Look;
        public int Step;
        public string Object;
        public long Acted;
        public Point Last;
    }

    private sealed class Small { public int Width, Height; public byte[] Data; }

    // Average blocks of pixels, so a small shift or a different animation frame still looks alike.
    private static Small Shrink(Bitmap image, int step)
    {
        int width = image.Width / step, height = image.Height / step;
        var small = new Small { Width = width, Height = height, Data = new byte[width * height * 3] };
        BitmapData data = image.LockBits(new Rectangle(Point.Empty, image.Size), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
        try
        {
            System.Threading.Tasks.Parallel.For(0, height, delegate(int y)
            {
                var row = new int[width * step];
                var sums = new int[width * 3];
                for (int inner = 0; inner < step; inner++)
                {
                    Marshal.Copy(new IntPtr(data.Scan0.ToInt64() + (long)(y * step + inner) * data.Stride), row, 0, row.Length);
                    for (int x = 0, at = 0; x < width; x++)
                        for (int i = 0; i < step; i++, at++)
                        {
                            int value = row[at];
                            sums[x * 3] += value >> 16 & 255; sums[x * 3 + 1] += value >> 8 & 255; sums[x * 3 + 2] += value & 255;
                        }
                }
                for (int i = 0; i < sums.Length; i++) small.Data[y * width * 3 + i] = (byte)(sums[i] / (step * step));
            });
        }
        finally { image.UnlockBits(data); }
        return small;
    }

    private static void LearnLook(Rule rule, Rectangle box, Dictionary<string, object> request, Rectangle bounds)
    {
        if (box.Width < 8 || box.Height < 8) throw new InvalidOperationException("Draw a larger box around the picture to find.");
        if (box.Width > rule.Area.Width || box.Height > rule.Area.Height) throw new InvalidOperationException("The area to search is smaller than the picture.");
        rule.Step = Math.Max(1, Math.Max(Math.Min(box.Width, box.Height) / 12, (int)Math.Sqrt(rule.Area.Width * (double)rule.Area.Height / 90000)));
        rule.Step = Math.Min(rule.Step, Math.Max(1, Math.Min(box.Width, box.Height) / 4));
        using (var image = new Bitmap(box.Width, box.Height, PixelFormat.Format32bppRgb))
        using (Graphics reader = Graphics.FromImage(image))
        {
            // What moves is somewhere else by now, so it is taken from the picture that the AI had.
            if (Moved(request, bounds, box)) FromPicture(request, bounds, box, image);
            else Grab(reader, image, box.Location, box.Size);
            rule.Look = Shrink(image, rule.Step);
        }
        int low = 255, high = 0;
        for (int i = 1; i < rule.Look.Data.Length; i += 3) { low = Math.Min(low, rule.Look.Data[i]); high = Math.Max(high, rule.Look.Data[i]); }
        if (high - low < 24) throw new InvalidOperationException("That picture is one plain color. Use a color rule or a box with more detail.");
    }

    private static bool FindLook(Rule rule, out Point match)
    {
        Small area = Shrink(rule.Image, rule.Step), look = rule.Look;
        int count = look.Width * look.Height;
        long best = (long)rule.Tolerance * count * 3 + 1;
        int bestX = -1, bestY = -1;
        object guard = new object();
        System.Threading.Tasks.Parallel.For(0, area.Height - look.Height + 1, delegate(int y)
        {
            for (int x = 0; x <= area.Width - look.Width; x++)
            {
                long limit = Interlocked.Read(ref best), sum = 0;
                // Rows far apart first: a wrong place is usually rejected after one or two.
                for (int i = 0; i < look.Height && sum < limit; i++)
                {
                    int line = (i * 7 + look.Height / 2) % look.Height;
                    if (look.Height % 7 == 0) line = i;
                    int a = ((y + line) * area.Width + x) * 3, b = line * look.Width * 3;
                    for (int end = b + look.Width * 3; b < end; a++, b++) { int d = area.Data[a] - look.Data[b]; sum += d < 0 ? -d : d; }
                }
                if (sum >= limit) continue;
                lock (guard) if (sum < best) { best = sum; bestX = x; bestY = y; }
            }
        });
        match = new Point(rule.Area.X + (bestX * rule.Step) + look.Width * rule.Step / 2, rule.Area.Y + (bestY * rule.Step) + look.Height * rule.Step / 2);
        return bestX >= 0;
    }

    // A small picture of a place without a name, to find it again later. Null when there is nothing to recognize.
    private static object TakeLook(Dictionary<string, object> request)
    {
        Rectangle bounds = Display((string)request["display"]).Bounds;
        Point point = PointAt(bounds, request, "x", "y");
        const int step = 2;
        Rectangle box = Rectangle.Intersect(bounds, new Rectangle(point.X - 28, point.Y - 28, 56, 56));
        if (box.Width < 16 || box.Height < 16) return null;
        using (var image = new Bitmap(box.Width, box.Height, PixelFormat.Format32bppRgb))
        using (Graphics reader = Graphics.FromImage(image))
        {
            Grab(reader, image, box.Location, box.Size);
            Small look = Shrink(image, step);
            int low = 255, high = 0;
            for (int i = 1; i < look.Data.Length; i += 3) { low = Math.Min(low, look.Data[i]); high = Math.Max(high, look.Data[i]); }
            if (high - low < 24) return null;
            return new { width = look.Width, height = look.Height, step = step, x = point.X - box.X, y = point.Y - box.Y, data = Convert.ToBase64String(look.Data) };
        }
    }

    // Where that picture is in the window in front. Up to three places, the best first.
    private static object SeekLook(Dictionary<string, object> request)
    {
        IntPtr window = GetForegroundWindow();
        if ((string)request["foreground"] != window.ToInt64().ToString()) throw new InvalidOperationException("The focused window changed. Observe again.");
        Rectangle bounds = Display((string)request["display"]).Bounds;
        Rect outer;
        if (!GetWindowRect(window, out outer)) throw new InvalidOperationException("The window closed.");
        Rectangle area = Rectangle.Intersect(bounds, Rectangle.FromLTRB(outer.left, outer.top, outer.right, outer.bottom));
        var source = (Dictionary<string, object>)request["look"];
        var look = new Small { Width = Int(source, "width"), Height = Int(source, "height"), Data = Convert.FromBase64String((string)source["data"]) };
        int step = Math.Max(1, Int(source, "step"));
        if (look.Width < 4 || look.Height < 4 || look.Data.Length != look.Width * look.Height * 3) throw new InvalidOperationException("That picture is damaged.");
        var found = new List<object>();
        if (area.Width < (look.Width + 1) * step || area.Height < (look.Height + 1) * step) return found;
        using (var image = new Bitmap(area.Width, area.Height, PixelFormat.Format32bppRgb))
        using (Graphics reader = Graphics.FromImage(image))
        {
            Grab(reader, image, area.Location, area.Size);
            var rule = new Rule { Area = area, Step = step, Tolerance = 14, Look = look, Image = image };
            Point match;
            while (found.Count < 3 && FindLook(rule, out match))
            {
                int left = match.X - look.Width * step / 2, top = match.Y - look.Height * step / 2;
                int x = left + Int(source, "x"), y = top + Int(source, "y");
                found.Add(new { x = (int)Math.Round((x - bounds.X) * 1000.0 / (bounds.Width - 1)), y = (int)Math.Round((y - bounds.Y) * 1000.0 / (bounds.Height - 1)) });
                // Covered with stripes, so that the next search finds another place.
                using (var stripes = new HatchBrush(HatchStyle.LargeCheckerBoard, Color.Magenta, Color.Lime))
                    reader.FillRectangle(stripes, left - area.X, top - area.Y, look.Width * step, look.Height * step);
            }
        }
        return found;
    }

    // What each rule looks at and does, in positions of this display.
    private static List<Rule> RulesOf(Dictionary<string, object> request, Rectangle bounds, IntPtr window)
    {
        var rules = new List<Rule>();
        try
        {
            foreach (object item in (System.Collections.IEnumerable)request["rules"])
            {
                var source = (Dictionary<string, object>)item;
                Point first = PointAt(bounds, source, "x", "y"), last = PointAt(bounds, source, "toX", "toY");
                var rule = new Rule {
                    When = (string)source["when"], Do = (string)source["do"],
                    Area = Rectangle.FromLTRB(Math.Min(first.X, last.X), Math.Min(first.Y, last.Y), Math.Max(first.X, last.X) + 1, Math.Max(first.Y, last.Y) + 1),
                    Tolerance = Int(source, "tolerance"), Cooldown = Int(source, "cooldownMs"), Hold = Int(source, "holdMs"),
                    Share = Convert.ToDouble(source["share"]) / 100, AtMatch = !source.ContainsKey("atX"),
                };
                if (!rule.AtMatch) rule.Target = PointAt(bounds, source, "atX", "atY");
                else if (rule.Do == "turn")
                {
                    // Games look at the middle of their window.
                    Rect inner;
                    var corner = new Point();
                    if (!GetClientRect(window, out inner) || !ClientToScreen(window, ref corner)) throw new InvalidOperationException("The window closed.");
                    rule.Target = new Point(corner.X + inner.right / 2, corner.Y + inner.bottom / 2);
                }
                rule.Speed = source.ContainsKey("speed") ? Int(source, "speed") : 40;
                if (source.ContainsKey("color")) rule.Wanted = ColorTranslator.FromHtml((string)source["color"]);
                else if (source.ContainsKey("colorX")) rule.Wanted = SeenColor(request, bounds, PointAt(bounds, source, "colorX", "colorY"));
                if (rule.When.StartsWith("object", StringComparison.Ordinal)) { rule.Object = (string)source["object"]; rule.Last = rule.Target; }
                if (source.ContainsKey("keys")) foreach (object value in (System.Collections.IEnumerable)source["keys"])
                    rule.Keys.Add((ushort)(Keys)Enum.Parse(typeof(Keys), (string)value, true));
                rule.Image = new Bitmap(rule.Area.Width, rule.Area.Height, PixelFormat.Format32bppRgb);
                rule.Reader = Graphics.FromImage(rule.Image);
                rules.Add(rule);
                if (rule.When.StartsWith("image", StringComparison.Ordinal))
                {
                    Point from = PointAt(bounds, source, "imageX", "imageY"), to = PointAt(bounds, source, "imageToX", "imageToY");
                    LearnLook(rule, Rectangle.FromLTRB(Math.Min(from.X, to.X), Math.Min(from.Y, to.Y), Math.Max(from.X, to.X), Math.Max(from.Y, to.Y)), request, bounds);
                }
            }
            foreach (Rule rule in rules) rule.Acted = Clock.ElapsedMilliseconds;
            return rules;
        }
        catch { Forget(rules); throw; }
    }

    // Watch small parts of the screen many times a second and answer at once, without the model.
    private static object React(Dictionary<string, object> request)
    {
        int version = Int(request, "generation");
        CheckControl(version);
        IntPtr window = GetForegroundWindow();
        if ((string)request["foreground"] != window.ToInt64().ToString()) throw new InvalidOperationException("The focused window changed. Observe again.");
        if (Protected(request, window)) throw new InvalidOperationException("Focus the app you want to control, then observe again.");
        Rectangle bounds = Display((string)request["display"]).Bounds;
        CheckLayout(request, bounds);
        // beside: it goes on while the AI thinks, and other inputs come in between.
        bool beside = request.ContainsKey("beside") && (bool)request["beside"];
        if (beside && game != null) throw new InvalidOperationException("A game is already being played.");
        Game now = null;
        var rules = new List<Rule>();
        var cleared = new HashSet<long>();
        string ended = "time";
        long checks = 0, began = 0;
        timeBeginPeriod(1);
        try
        {
            rules = RulesOf(request, bounds, window);
            if (beside)
            {
                now = game = new Game { Rules = rules, Bounds = bounds, Window = window, Began = Clock.ElapsedMilliseconds };
                new Thread(delegate() { Film(now); }) { IsBackground = true }.Start();
            }
            int limit = Int(request, "limit");
            began = Clock.ElapsedMilliseconds;
            // Without a duration it goes on until something else ends it. idle: how long nothing may happen before it does, or 0.
            long duration = Int(request, "duration"), idle = Int(request, "idle"), until = duration > 0 ? began + duration : long.MaxValue, lively = began;
            int total = 0;
            long away = 0;
            while (Clock.ElapsedMilliseconds < until && ended == "time")
            {
                if (beside)
                {
                    rules = now.Rules;
                    if (now.Quit != null) { ended = now.Quit; break; }
                    if (now.Next != null)
                    {
                        duration = now.Next[0]; idle = now.Next[1]; limit = (int)now.Next[2];
                        now.Next = null;
                        total = 0;
                        lively = Clock.ElapsedMilliseconds;
                        until = duration > 0 ? lively + duration : long.MaxValue;
                    }
                    if (Rests(now, ref version, ref away))
                    {
                        Release(rules);
                        lively = Clock.ElapsedMilliseconds;
                        Monitor.Wait(Queue, 40);
                        continue;
                    }
                }
                CheckControl(version);
                if (GetForegroundWindow() != window) { ended = "another window came forward"; break; }
                long tick = Clock.ElapsedMilliseconds;
                try
                {
                if (idle > 0 && tick - lively > idle) { ended = "nothing to react to for " + idle / 1000 + " seconds"; break; }
                bool turns = rules.Exists(delegate(Rule one) { return one.Do == "turn"; });
                foreach (Rule rule in rules)
                {
                    if (rule.Down && rule.Do == "press" && Clock.ElapsedMilliseconds >= rule.Release) Push(rule, false);
                    Point match;
                    bool met = Met(rule, out match);
                    if (met) lively = tick;
                    // An input of the AI in between can have let go of the same key.
                    if (beside && rule.Do == "hold" && met && rule.Down && !Held(rule.Keys[rule.Keys.Count - 1])) rule.Down = false;
                    if (rule.Do == "hold") { if (met != rule.Down) { Push(rule, met); if (met) { rule.Fired++; total++; } } continue; }
                    if (!met || rule.Down || Clock.ElapsedMilliseconds < rule.Next) continue;
                    if (rule.Do == "turn")
                    {
                        int right = match.X - rule.Target.X, down = match.Y - rule.Target.Y;
                        CheckControl(version);
                        // Part of the way each time, so that it does not swing past the target.
                        if (Math.Abs(right) > 2 || Math.Abs(down) > 2)
                        {
                            Send(Mouse(Part(right, rule.Speed), Part(down, rule.Speed), 0, 1));
                            rule.Fired++;
                            // Everything is somewhere else now, so what was recognized before no longer counts for turning.
                            foreach (Rule other in rules) if (other.Do == "turn") other.Acted = Clock.ElapsedMilliseconds + 12;
                        }
                        // The game has to show the last turn before the next one is worked out.
                        rule.Next = Clock.ElapsedMilliseconds + 16;
                        continue;
                    }
                    if (rule.Do == "press") { Push(rule, true); rule.Release = Clock.ElapsedMilliseconds + rule.Hold; }
                    else
                    {
                        Point target = rule.AtMatch ? match : rule.Target;
                        if (rule.Do == "click" && !turns)
                        {
                            string blocked = Blocked(target, window, request, cleared);
                            if (blocked != null) { ended = blocked; break; }
                        }
                        CheckControl(version);
                        // In a view that the mouse turns, a click goes to its middle, and moving the mouse would spoil the aim.
                        if (!turns || rule.Do != "click") Move(target, 0, version);
                        if (rule.Do == "click") Fingers.Tap(new[] { 1 });
                    }
                    rule.Next = Clock.ElapsedMilliseconds + rule.Cooldown;
                    rule.Acted = Clock.ElapsedMilliseconds;
                    rule.Before = null;
                    if (rule.Do != "follow") { rule.Fired++; total++; }
                    if (limit > 0 && total >= limit) { ended = "the limit was reached"; break; }
                }
                }
                // The user took over in the middle of a round, or the task went on under a new number.
                catch (InvalidOperationException) { if (!beside || !armed || !UserHasIt() && (version == generation || carried != generation)) throw; continue; }
                checks++;
                int spare = 8 - (int)(Clock.ElapsedMilliseconds - tick);
                // Waiting this way lets other inputs in.
                if (beside) { now.Checks = checks; Monitor.Wait(Queue, Math.Max(1, spare)); }
                else if (spare > 0) Thread.Sleep(spare);
            }
            long finish = Clock.ElapsedMilliseconds;
            foreach (Rule rule in rules) if (rule.Down && rule.Do == "press" && rule.Release > finish) Thread.Sleep((int)Math.Min(1000, rule.Release - finish));
        }
        finally
        {
            if (now != null) { rules = now.Rules; game = null; ClearMoments(now); }
            Forget(rules);
            timeEndPeriod(1);
        }
        var counts = new List<int>();
        foreach (Rule rule in rules) counts.Add(rule.Fired);
        double seconds = Math.Max(1, Clock.ElapsedMilliseconds - began) / 1000.0;
        return new { reactions = counts, checksPerSecond = (int)Math.Round(checks / seconds), seconds = Math.Round(seconds, 1), ended = ended };
    }

    // Looks whether bars are where they were said to be before anybody noted the window: at that place of the display, or at the same place in the window.
    // Each comes back as a place in the window with how it was found, or as null.
    private static object BarsAgain(Dictionary<string, object> request)
    {
        IntPtr window = GetForegroundWindow();
        if ((string)request["foreground"] != window.ToInt64().ToString()) throw new InvalidOperationException("The focused window changed. Observe again.");
        Rectangle bounds = Display((string)request["display"]).Bounds;
        Rect inner;
        var corner = new Point();
        if (!GetClientRect(window, out inner) || !ClientToScreen(window, ref corner)) throw new InvalidOperationException("The window closed.");
        var client = new Rectangle(corner.X, corner.Y, inner.right, inner.bottom);
        Rectangle area = Rectangle.Intersect(bounds, client);
        if (area.Width < 60 || area.Height < 60) throw new InvalidOperationException("The game is not on this display.");
        var found = new List<object>();
        using (var image = new Bitmap(area.Width, area.Height, PixelFormat.Format32bppRgb))
        {
            using (Graphics reader = Graphics.FromImage(image)) Grab(reader, image, area.Location, area.Size);
            BitmapData data = image.LockBits(new Rectangle(Point.Empty, image.Size), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
            try
            {
                var bars = new Bars(delegate(int x, int y) { return Marshal.ReadInt32(data.Scan0, y * data.Stride + x * 4); }, image.Width, image.Height);
                foreach (object item in (System.Collections.IEnumerable)request["places"])
                {
                    var place = (Dictionary<string, object>)item;
                    var boxes = new List<Bars.Box>();
                    int? color = place.ContainsKey("color") && place["color"] is string ? (int?)(ColorTranslator.FromHtml((string)place["color"]).ToArgb() & 0xFFFFFF) : null;
                    // Of one that is known to be a place in the window, only that is right.
                    bool inWindow = InWindow(place);
                    foreach (Rectangle whole in inWindow ? new[] { client } : new[] { bounds, client })
                    {
                        Point first = PlaceAt(whole, whole, place, "x", "y"), last = PlaceAt(whole, whole, place, "toX", "toY");
                        boxes.Add(new Bars.Box { Left = Math.Min(first.X, last.X) - area.X, Top = Math.Min(first.Y, last.Y) - area.Y, Right = Math.Max(first.X, last.X) + 1 - area.X, Bottom = Math.Max(first.Y, last.Y) + 1 - area.Y, Color = color });
                    }
                    int which;
                    Bars.Box? one = bars.Find(boxes, out which);
                    Func<double, int, int, double> part = delegate(double value, int start, int size) { return Math.Round((value - start) * 1000 / (size - 1), 2); };
                    found.Add(one == null ? null : (object)new {
                        x = part(one.Value.Left + area.X, client.X, client.Width), y = part(one.Value.Top + area.Y, client.Y, client.Height),
                        toX = part(one.Value.Right - 1 + area.X, client.X, client.Width), toY = part(one.Value.Bottom - 1 + area.Y, client.Y, client.Height), found = which == 0 && !inWindow ? "display" : which >= 0 ? "window" : "elsewhere" });
                }
            }
            finally { image.UnlockBits(data); }
        }
        return new { inside = new { x = client.X, y = client.Y, width = client.Width, height = client.Height }, places = found };
    }

    private static int Part(int distance, int speed)
    {
        int part = (int)Math.Round(distance * speed / 100.0);
        if (part == 0 && Math.Abs(distance) > 2) part = Math.Sign(distance);
        return Math.Max(-120, Math.Min(120, part));
    }

    private static string Pressable(Point point)
    {
        try
        {
            return (string)Timed(delegate {
                AutomationElement element = AutomationElement.FromPoint(new System.Windows.Point(point.X, point.Y));
                for (int depth = 0; element != null && depth < 4; depth++)
                {
                    ControlType type = element.Current.ControlType;
                    if (type == ControlType.Button || type == ControlType.Hyperlink || type == ControlType.MenuItem || type == ControlType.SplitButton)
                        return element.Current.Name.Length > 0 ? element.Current.Name : null;
                    if (type == ControlType.Document || type == ControlType.Window) return null;
                    element = TreeWalker.ControlViewWalker.GetParent(element);
                }
                return null;
            }, 700, false);
        }
        catch (InvalidOperationException) { return null; }
    }

    private static Color ColorAt(Point point)
    {
        using (var pixel = new Bitmap(1, 1, PixelFormat.Format32bppRgb))
        using (Graphics reader = Graphics.FromImage(pixel))
        {
            reader.CopyFromScreen(point, Point.Empty, new Size(1, 1), CopyPixelOperation.SourceCopy);
            return pixel.GetPixel(0, 0);
        }
    }

    // Strokes of keys and of mouse buttons for Windows. The buttons have key numbers too, but Windows takes them only as mouse input.
    private static int Strokes(List<Fingers.Stroke> strokes)
    {
        return (int)Put(strokes.ConvertAll(delegate(Fingers.Stroke one)
        {
            var key = (ushort)one.Key;
            return key == 1 || key == 2 || key == 4 ? Mouse(0, 0, 0, (key == 1 ? 2u : key == 2 ? 8u : 32u) << (one.Down ? 0 : 1)) : Key(key, 0, Extended(key) | (one.Down ? 0u : 2u));
        }).ToArray());
    }

    // The key of a rule or of a play goes down or comes up. Letting go never fails.
    private static void Push(Rule rule, bool down)
    {
        rule.Down = false;
        if (!down) { Fingers.Up(rule); return; }
        Fingers.Down(rule, rule.Keys, !rule.Stays && rule.Do != "hold");
        rule.Down = true;
    }

    // Lets go at once. Also what was to go down only a moment later stays up.
    private static void Drop(Rule rule) { rule.Down = false; Fingers.Up(rule, true); }

    private static bool Met(Rule rule, out Point match)
    {
        match = new Point(rule.Area.X + rule.Area.Width / 2, rule.Area.Y + rule.Area.Height / 2);
        if (rule.When == "always") return true;
        if (rule.Object != null) return MetObject(rule, ref match);
        Grab(rule.Reader, rule.Image, rule.Area.Location, rule.Area.Size);
        if (rule.Look != null) return FindLook(rule, out match) == (rule.When == "image_appears");
        BitmapData data = rule.Image.LockBits(new Rectangle(Point.Empty, rule.Area.Size), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
        try
        {
            int step = Math.Max(1, (int)Math.Sqrt(rule.Area.Width * (double)rule.Area.Height / 20000));
            var row = new int[rule.Area.Width];
            long sumX = 0, sumY = 0;
            int hits = 0, seen = 0;
            bool changes = rule.When == "changes";
            var now = changes ? new int[(rule.Area.Width / step + 1) * (rule.Area.Height / step + 1)] : null;
            for (int y = 0; y < rule.Area.Height; y += step)
            {
                Marshal.Copy(new IntPtr(data.Scan0.ToInt64() + (long)y * data.Stride), row, 0, row.Length);
                for (int x = 0; x < row.Length; x += step)
                {
                    int wanted;
                    if (changes)
                    {
                        now[seen] = row[x];
                        wanted = rule.Before == null ? row[x] : rule.Before[seen];
                    }
                    else wanted = rule.Wanted.ToArgb();
                    seen++;
                    bool near = Math.Abs((row[x] >> 16 & 255) - (wanted >> 16 & 255)) <= rule.Tolerance &&
                        Math.Abs((row[x] >> 8 & 255) - (wanted >> 8 & 255)) <= rule.Tolerance && Math.Abs((row[x] & 255) - (wanted & 255)) <= rule.Tolerance;
                    if (near == changes) continue;
                    hits++; sumX += x; sumY += y;
                }
            }
            if (changes && rule.Before == null) { rule.Before = now; return false; }
            if (hits > 0) match = new Point(rule.Area.X + (int)(sumX / hits), rule.Area.Y + (int)(sumY / hits));
            bool enough = hits > 0 && hits >= rule.Share * seen;
            return rule.When == "color_gone" ? !enough : enough;
        }
        finally { rule.Image.UnlockBits(data); }
    }

    private static int typed;
    private static bool acted, unsure;

    // Say how far an interrupted input got, so it can continue instead of starting over.
    private static object Act(Dictionary<string, object> request)
    {
        typed = 0;
        acted = false;
        Remember();
        unsure = false;
        try { ActNow(request); return unsure ? (object)"unsure" : true; }
        catch (InvalidOperationException error)
        {
            bool typing = (string)((Dictionary<string, object>)request["action"])["type"] == "type";
            throw new InvalidOperationException(error.Message + (typing ? " Characters typed: " + typed + "." : acted ? "" : " Nothing was sent."));
        }
    }

    // Watches the field that is typed into, so that text only counts once it is there. The app may be waiting for this program meanwhile, so it looks on its own thread.
    private sealed class Arrival : IDisposable
    {
        private volatile bool arrived, ended;
        // Whether the field says what is in it, and whether it always tells the truth about that. Editors on web pages may not.
        public readonly bool Readable, Certain;
        public bool Arrived { get { return arrived; } }

        public Arrival(string body)
        {
            if (body.Trim().Length < 3) return;
            AutomationElement field = null;
            string before = null, selected = null;
            bool own = false;
            try
            {
                Timed(delegate
                {
                    AutomationElement element = AutomationElement.FocusedElement;
                    before = Written(element);
                    if (before == null) return null;
                    AutomationElement.AutomationElementInformation info = element.Current;
                    own = info.NativeWindowHandle != 0 && info.ClassName.IndexOf("edit", StringComparison.OrdinalIgnoreCase) >= 0;
                    object pattern;
                    if (element.TryGetCurrentPattern(TextPattern.Pattern, out pattern))
                        foreach (System.Windows.Automation.Text.TextPatternRange range in ((TextPattern)pattern).GetSelection()) selected = range.GetText(20000);
                    field = element;
                    return null;
                }, body.Length < 40 ? 400 : 1500, false);
            }
            catch (InvalidOperationException) { return; }
            // Only the start of a very long text is read, so a change at its end would be missed. The same words over themselves change nothing.
            if (field == null || before.Length >= 20000 || Bare(selected) == Bare(body)) return;
            Readable = true;
            Certain = own;
            new Thread(delegate()
            {
                while (!ended && !arrived)
                {
                    try { string now = Written(field); if (now != null && now != before) arrived = true; }
                    catch (Exception) { return; }
                    Thread.Sleep(20);
                }
            }) { IsBackground = true }.Start();
        }

        private static string Bare(string text) { return (text ?? "").Replace("\r", "").Replace("\n", "").Trim(); }

        public bool Wait(int limit)
        {
            for (Stopwatch clock = Stopwatch.StartNew(); !arrived && clock.ElapsedMilliseconds < limit; ) Thread.Sleep(10);
            return arrived;
        }

        public void Dispose() { ended = true; }
    }

    // Longer text is pasted, as a person would do. Returns how many characters that covered. The rest is typed.
    private static int Paste(string text, string foreground, int version, Arrival arrival)
    {
        // Enter and Tab at the end are meant as keys.
        string body = text.TrimEnd('\r', '\n', '\t');
        bool lines = body.IndexOfAny(new[] { '\r', '\n', '\t' }) >= 0;
        if (body.Length < 40 || !Pasting) return 0;
        try { if (!(bool)Timed(delegate { return TakesPaste(AutomationElement.FocusedElement, lines); }, 1500, false)) return 0; }
        catch (InvalidOperationException) { return 0; }
        bool pasted = false;
        Exception problem = null;
        var thread = new Thread(delegate()
        {
            try { using (var board = new PasteBoard(body, arrival)) pasted = board.Paste(delegate
            {
                CheckControl(version);
                if (foreground != GetForegroundWindow().ToInt64().ToString())
                    throw new InvalidOperationException("Typing paused because the focused window changed.");
                Fingers.Tap(new[] { Keys.ControlKey, Keys.V });
            }); }
            catch (Exception error) { problem = error; }
        }) { IsBackground = true };
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        thread.Join();
        if (problem is InvalidOperationException) throw new InvalidOperationException(problem.Message);
        return pasted ? body.Length : 0;
    }

    // Only a text field that can be changed. Ctrl+V means something else in a game, a drawing, or a command line.
    private static bool TakesPaste(AutomationElement element, bool lines)
    {
        if (element == null) return false;
        AutomationElement.AutomationElementInformation info = element.Current;
        if (info.IsPassword || info.ProcessId == appProcess || info.ControlType != ControlType.Document && info.ControlType != ControlType.Edit) return false;
        var name = new StringBuilder(64);
        GetClassName(GetForegroundWindow(), name, name.Capacity);
        if (name.ToString() == "ConsoleWindowClass") return false;
        object pattern;
        if (element.TryGetCurrentPattern(ValuePattern.Pattern, out pattern)) { if (((ValuePattern)pattern).Current.IsReadOnly) return false; }
        else if (element.TryGetCurrentPattern(TextPattern.Pattern, out pattern))
        {
            object fixedText = ((TextPattern)pattern).DocumentRange.GetAttributeValue(TextPattern.IsReadOnlyAttribute);
            if (fixedText is bool && (bool)fixedText) return false;
        }
        else return false;
        // In a field with one line, Enter and Tab are keys and not text.
        return !lines || info.ControlType == ControlType.Document || info.NativeWindowHandle != 0 &&
            info.ClassName.IndexOf("edit", StringComparison.OrdinalIgnoreCase) >= 0 && (GetWindowLong(new IntPtr(info.NativeWindowHandle), -16) & 4) != 0;
    }

    // Lends the clipboard to one paste, then puts back what the user had there. It stays out of the clipboard history.
    private sealed class PasteBoard : NativeWindow, IDisposable
    {
        private static readonly uint Hidden = RegisterClipboardFormat("ExcludeClipboardContentFromMonitorProcessing"),
            History = RegisterClipboardFormat("CanIncludeInClipboardHistory"), Cloud = RegisterClipboardFormat("CanUploadToCloudClipboard"),
            Returned = RegisterClipboardFormat("WormDive returned this"),
            Ole = RegisterClipboardFormat("DataObject"), OlePrivate = RegisterClipboardFormat("Ole Private Data");
        private const int Limit = 64 * 1024 * 1024;
        private readonly string text;
        private readonly Arrival arrival;
        private bool taken, byOther;
        private IntPtr bitmap;

        public PasteBoard(string text, Arrival arrival)
        {
            this.arrival = arrival;
            this.text = text.Replace("\r\n", "\n").Replace('\r', '\n').Replace("\n", "\r\n");
            CreateHandle(new CreateParams { Parent = new IntPtr(-3) });
        }

        // False means that nothing was pasted.
        public bool Paste(Action press)
        {
            if (!Open(200)) return false;
            List<KeyValuePair<uint, byte[]>> before;
            try
            {
                before = Copy();
                if (before == null || !EmptyClipboard()) return false;
                // Without the data itself, Windows asks for it when the app reads it. That tells when the paste has happened.
                SetClipboardData(13, IntPtr.Zero);
                KeepPrivate();
            }
            finally { CloseClipboard(); }
            try
            {
                // A program that watches the clipboard opens it now. While it does, the app could not paste and would not say so.
                Stopwatch clock = Stopwatch.StartNew();
                for (long busy = 0; clock.ElapsedMilliseconds < 600 && clock.ElapsedMilliseconds - busy < 40; Thread.Sleep(3))
                {
                    Application.DoEvents();
                    if (GetOpenClipboardWindow() != IntPtr.Zero) busy = clock.ElapsedMilliseconds;
                }
                press();
                clock.Restart();
                long read = -1;
                bool asked = false;
                // Another program that watches the clipboard can read it before the app does.
                while (read < 0 ? clock.ElapsedMilliseconds < 2000 : clock.ElapsedMilliseconds - read < (byOther || arrival.Certain ? 1200 : 200))
                {
                    Application.DoEvents();
                    if (arrival.Arrived) return true;
                    if (taken && read < 0) read = clock.ElapsedMilliseconds;
                    Thread.Sleep(5);
                }
                // A busy app would still paste later, so the text must not be typed as well.
                IntPtr answer;
                if (!taken || arrival.Certain) asked = SendMessageTimeout(GetForegroundWindow(), 0, IntPtr.Zero, IntPtr.Zero, 2, 1000, out answer) != IntPtr.Zero;
                for (clock.Restart(); asked && !taken && !arrival.Arrived && clock.ElapsedMilliseconds < 300; Thread.Sleep(5)) Application.DoEvents();
                if (arrival.Arrived) return true;
                if ((!taken || arrival.Certain) && !asked) throw new InvalidOperationException("The app does not respond, so the text may appear later. Observe again.");
                // The field is still as it was, so the keyboard has to do it.
                if (arrival.Certain) return false;
                if (taken && !asked) { unsure = byOther && arrival.Readable; return true; }
                for (clock.Restart(); taken && clock.ElapsedMilliseconds < 200; Thread.Sleep(5)) Application.DoEvents();
                return taken;
            }
            finally { PutBack(before); }
        }

        protected override void WndProc(ref Message message)
        {
            // WM_RENDERFORMAT
            if (message.Msg == 0x305 && message.WParam.ToInt64() == 13)
            {
                uint reader, front;
                IntPtr window = GetOpenClipboardWindow();
                GetWindowThreadProcessId(window, out reader);
                GetWindowThreadProcessId(GetForegroundWindow(), out front);
                byOther = window != IntPtr.Zero && reader != front;
                taken = true;
                Put(13, Encoding.Unicode.GetBytes(text + '\0'));
                return;
            }
            base.WndProc(ref message);
        }

        private bool Open(int limit)
        {
            for (Stopwatch clock = Stopwatch.StartNew(); ; Thread.Sleep(10))
            {
                if (OpenClipboard(Handle)) return true;
                if (clock.ElapsedMilliseconds > limit) return false;
                // The program that has it open may be waiting for the text.
                Application.DoEvents();
            }
        }

        // Null when it cannot be put back exactly, or when a password manager owns it and may want to clear it. Then the text is typed.
        private List<KeyValuePair<uint, byte[]>> Copy()
        {
            var parts = new List<KeyValuePair<uint, byte[]>>();
            var formats = new List<uint>();
            for (uint format = 0; (format = EnumClipboardFormats(format)) != 0; ) formats.Add(format);
            if (!formats.Contains(Returned) && (formats.Contains(Hidden) || formats.Contains(History))) return null;
            long total = 0;
            foreach (uint format in formats)
            {
                if (format == Hidden || format == History || format == Cloud || format == Returned || format == Ole || format == OlePrivate) continue;
                // A picture comes in up to three forms. The first is the real one, and Windows makes the others from it.
                if (format == 2 || format == 8 || format == 17)
                {
                    if (format != formats.Find(delegate(uint one) { return one == 2 || one == 8 || one == 17; })) continue;
                    if (format == 2)
                    {
                        if ((bitmap = CopyImage(GetClipboardData(2), 0, 0, 0, 0)) == IntPtr.Zero) return null;
                        continue;
                    }
                }
                if (format == 3 || format == 9 || format == 14 || format >= 0x80 && format <= 0x8E || format >= 0x200 && format < 0xC000) return null;
                IntPtr data = GetClipboardData(format);
                if (data == IntPtr.Zero) return null;
                long size = GlobalSize(data).ToInt64();
                if ((total += size) > Limit) return null;
                IntPtr from = GlobalLock(data);
                if (from == IntPtr.Zero) return null;
                var bytes = new byte[size];
                try { Marshal.Copy(from, bytes, 0, bytes.Length); } finally { GlobalUnlock(data); }
                parts.Add(new KeyValuePair<uint, byte[]>(format, bytes));
            }
            return parts;
        }

        private void PutBack(List<KeyValuePair<uint, byte[]>> before)
        {
            // Something copied in the meantime is newer.
            if (GetClipboardOwner() != Handle || !Open(5000)) return;
            try
            {
                if (GetClipboardOwner() != Handle) return;
                EmptyClipboard();
                if (before.Count == 0 && bitmap == IntPtr.Zero) return;
                if (bitmap != IntPtr.Zero && SetClipboardData(2, bitmap) != IntPtr.Zero) bitmap = IntPtr.Zero;
                foreach (KeyValuePair<uint, byte[]> part in before) Put(part.Key, part.Value);
                Put(Returned, new byte[4]);
                KeepPrivate();
            }
            finally { CloseClipboard(); }
        }

        private static void KeepPrivate() { foreach (uint format in new[] { Hidden, History, Cloud }) Put(format, new byte[4]); }

        private static void Put(uint format, byte[] bytes)
        {
            IntPtr data = GlobalAlloc(2, new UIntPtr((uint)Math.Max(1, bytes.Length)));
            if (data == IntPtr.Zero) return;
            Marshal.Copy(bytes, 0, GlobalLock(data), bytes.Length);
            GlobalUnlock(data);
            if (SetClipboardData(format, data) == IntPtr.Zero) GlobalFree(data);
        }

        public void Dispose()
        {
            if (bitmap != IntPtr.Zero) DeleteObject(bitmap);
            DestroyHandle();
        }

        [DllImport("user32.dll")] private static extern IntPtr CopyImage(IntPtr image, uint type, int width, int height, uint flags);
        [DllImport("gdi32.dll")] private static extern bool DeleteObject(IntPtr item);
        [DllImport("user32.dll")] private static extern bool OpenClipboard(IntPtr owner);
        [DllImport("user32.dll")] private static extern bool CloseClipboard();
        [DllImport("user32.dll")] private static extern bool EmptyClipboard();
        [DllImport("user32.dll")] private static extern IntPtr GetClipboardOwner();
        [DllImport("user32.dll")] private static extern IntPtr GetOpenClipboardWindow();
        [DllImport("user32.dll")] private static extern uint EnumClipboardFormats(uint format);
        [DllImport("user32.dll")] private static extern IntPtr GetClipboardData(uint format);
        [DllImport("user32.dll")] private static extern IntPtr SetClipboardData(uint format, IntPtr data);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern uint RegisterClipboardFormat(string name);
        [DllImport("kernel32.dll")] private static extern IntPtr GlobalAlloc(uint flags, UIntPtr size);
        [DllImport("kernel32.dll")] private static extern IntPtr GlobalFree(IntPtr data);
        [DllImport("kernel32.dll")] private static extern IntPtr GlobalLock(IntPtr data);
        [DllImport("kernel32.dll")] private static extern bool GlobalUnlock(IntPtr data);
        [DllImport("kernel32.dll")] private static extern IntPtr GlobalSize(IntPtr data);
    }

    private static void ActNow(Dictionary<string, object> request)
    {
        int version = Int(request, "generation");
        CheckControl(version);
        var action = (Dictionary<string, object>)request["action"];
        string kind = (string)action["type"];
        string speed = (string)request["speed"];
        if ((string)request["foreground"] != GetForegroundWindow().ToInt64().ToString())
            throw new InvalidOperationException("The focused window changed. Observe again.");
        if (Protected(request, GetForegroundWindow()))
            throw new InvalidOperationException("Focus the app you want to control, then observe again.");
        if (kind == "press")
        {
            var keys = new List<ushort>();
            foreach (object value in (System.Collections.IEnumerable)action["keys"])
            {
                Keys key;
                if (!Enum.TryParse<Keys>((string)value, true, out key) || !Enum.IsDefined(typeof(Keys), key)
                    || key < (Keys)1 || key > (Keys)254)
                    throw new InvalidOperationException("Unknown Windows key: " + value);
                keys.Add((ushort)key);
            }
            CheckControl(version);
            int hold = action.ContainsKey("holdMs") ? Int(action, "holdMs") : 0;
            if (hold <= 0) { Fingers.Tap(keys); return; }
            // Games read the keyboard once per frame and miss a press that ends at once.
            Fingers.Down(keys, keys, true);
            try
            {
                for (long until = Clock.ElapsedMilliseconds + hold; Clock.ElapsedMilliseconds < until; Thread.Sleep(5)) CheckControl(version);
            }
            catch { Fingers.Up(keys, true); throw; }
            finally { Fingers.Up(keys); }
            return;
        }
        if (kind == "turn")
        {
            int dx = Int(action, "dx"), dy = Int(action, "dy"), parts = Math.Max(1, Math.Max(Math.Abs(dx), Math.Abs(dy)) / 25), doneX = 0, doneY = 0;
            for (int i = 1; i <= parts; i++)
            {
                CheckControl(version);
                int nextX = dx * i / parts, nextY = dy * i / parts;
                Send(Mouse(nextX - doneX, nextY - doneY, 0, 1));
                doneX = nextX; doneY = nextY;
                Thread.Sleep(4);
            }
            return;
        }
        if (kind == "type")
        {
            string text = (string)action["text"];
            int chunk = speed == "fast" ? 64 : speed == "deliberate" ? 3 : 12;
            string foreground = (string)request["foreground"];
            // Enter at the end can send the text and empty the field, so it is checked before that.
            int words = text.TrimEnd('\r', '\n', '\t').Length;
            using (var arrival = new Arrival(text.Substring(0, words)))
            {
                typed = Paste(text, foreground, version, arrival);
                bool check = typed == 0 && arrival.Certain;
                for (int offset = typed; offset < text.Length; )
                {
                    if (check && offset >= words)
                    {
                        check = false;
                        if (!arrival.Wait(1500)) { typed = 0; throw new InvalidOperationException("The text did not arrive in the field."); }
                    }
                    CheckControl(version);
                    if (foreground != GetForegroundWindow().ToInt64().ToString())
                        throw new InvalidOperationException("Typing paused because the focused window changed.");
                    var inputs = new List<Input>();
                    int end = Math.Min(check ? words : text.Length, offset + chunk);
                    if (end < words && char.IsHighSurrogate(text[end - 1])) end++;
                    while (offset < end)
                    {
                        char value = text[offset++];
                        if (value == '\r' && offset < text.Length && text[offset] == '\n') continue;
                        if (value == '\n' || value == '\r' || value == '\t')
                        {
                            ushort key = value == '\t' ? (ushort)Keys.Tab : (ushort)Keys.Return;
                            inputs.Add(Key(key, 0, 0));
                            inputs.Add(Key(key, 0, 2));
                        }
                        else
                        {
                            inputs.Add(Key(0, value, 4));
                            inputs.Add(Key(0, value, 6));
                        }
                    }
                    Send(inputs.ToArray());
                    typed = offset;
                    if (speed != "fast" && offset < text.Length) Thread.Sleep(speed == "deliberate" ? 32 : 16);
                }
                if (check && !arrival.Wait(1500)) { typed = 0; throw new InvalidOperationException("The text did not arrive in the field."); }
            }
            return;
        }

        Rectangle bounds = Display((string)request["display"]).Bounds;
        CheckLayout(request, bounds);
        if (kind == "draw") { Draw(request, action, bounds, version); return; }
        Point target = PointAt(bounds, action, "x", "y");
        if (kind != "move" && Protected(request, GetAncestor(WindowFromPoint(target), 2)))
            throw new InvalidOperationException("The WormDive panel covers that point. Move or hide it, then observe again.");
        if (action.ContainsKey("named")) MustBeClear(target);
        int glide = Glide(target, speed);
        if (kind == "click" && action.ContainsKey("drift")) { target = Ahead((Dictionary<string, object>)action["drift"], bounds, target, glide); glide = Glide(target, speed); if (Protected(request, GetAncestor(WindowFromPoint(target), 2))) throw new InvalidOperationException("It moved behind the WormDive panel, so it was not clicked."); }
        Move(target, glide, version);
        CheckControl(version);
        if (kind == "move") return;
        if (kind == "scroll")
        {
            int vertical = Int(action, "vertical"), horizontal = Int(action, "horizontal");
            var scroll = new List<Input>();
            if (vertical != 0) scroll.Add(Mouse(0, 0, vertical * 120, 0x800));
            if (horizontal != 0) scroll.Add(Mouse(0, 0, horizontal * 120, 0x1000));
            Send(scroll.ToArray());
            return;
        }
        string button = action.ContainsKey("button") ? (string)action["button"] : "left";
        uint down = button == "right" ? 8u : button == "middle" ? 32u : 2u;
        if (kind == "click")
        {
            int count = action.ContainsKey("count") ? Int(action, "count") : 1;
            Click(down);
            if (count == 2)
            {
                Thread.Sleep(55);
                CheckControl(version);
                Click(down);
            }
            return;
        }
        if (kind == "drag")
        {
            Fingers.Down(action, new[] { ButtonKey(down) }, true);
            try
            {
                // Drag and drop needs a moment to pick the item up and to notice where it is dropped.
                Thread.Sleep(60);
                Point end = PointAt(bounds, action, "toX", "toY");
                Move(end, Math.Max(240, Glide(end, speed)), version);
                Thread.Sleep(120);
                CheckControl(version);
            }
            catch { Fingers.Up(action, true); throw; }
            finally { Fingers.Up(action); }
            return;
        }
        throw new InvalidOperationException("Unknown desktop action.");
    }

    // Whether the app in front is also the one at that place.
    private static void MustBeClear(Point place)
    {
        uint covering, wanted;
        GetWindowThreadProcessId(GetAncestor(WindowFromPoint(place), 2), out covering);
        GetWindowThreadProcessId(GetForegroundWindow(), out wanted);
        if (covering != wanted) throw new InvalidOperationException("Another window covers that place.");
    }

    // Freehand lines: the button stays down along each stroke.
    private static void Draw(Dictionary<string, object> request, Dictionary<string, object> action, Rectangle bounds, int version)
    {
        string foreground = (string)request["foreground"];
        uint down = action.ContainsKey("button") && (string)action["button"] == "right" ? 8u : 2u;
        // Points of the screen in a millisecond. A paint program joins the places of the mouse with straight lines, so there a long line may go faster.
        double pace = action.ContainsKey("pace") ? Math.Max(1, Math.Min(40, Convert.ToDouble(action["pace"]))) : 3;
        timeBeginPeriod(1);
        try
        {
            foreach (object item in (System.Collections.IEnumerable)action["strokes"])
            {
                var points = new List<Point>();
                foreach (object entry in (System.Collections.IEnumerable)item)
                {
                    var point = (Dictionary<string, object>)entry;
                    points.Add(new Point(bounds.X + (int)Math.Round((bounds.Width - 1) * Convert.ToDouble(point["x"]) / 1000),
                                         bounds.Y + (int)Math.Round((bounds.Height - 1) * Convert.ToDouble(point["y"]) / 1000)));
                }
                if (foreground != GetForegroundWindow().ToInt64().ToString())
                    throw new InvalidOperationException("Drawing stopped because the focused window changed.");
                if (Protected(request, GetAncestor(WindowFromPoint(points[0]), 2)))
                    throw new InvalidOperationException("The WormDive panel covers that point. Move or hide it, then observe again.");
                if (action.ContainsKey("named")) MustBeClear(points[0]);
                Move(points[0], pace > 3 ? 8 : 24, version);
                Fingers.Down(action, new[] { ButtonKey(down) }, true);
                try
                {
                    Thread.Sleep(pace > 3 ? 6 : 16);
                    Point last = points[0];
                    foreach (Point next in points)
                    {
                        double far = Math.Sqrt(Math.Pow(next.X - last.X, 2) + Math.Pow(next.Y - last.Y, 2));
                        Move(next, (int)Math.Min(240, far / pace), version, true);
                        // Where a fast line ends, the app has to see the corner before the next one begins.
                        Thread.Sleep(pace > 3 && far > 24 ? 10 : 6);
                        last = next;
                    }
                    Thread.Sleep(pace > 3 ? 6 : 12);
                }
                catch { Fingers.Up(action, true); throw; }
                finally { Fingers.Up(action); }
                Thread.Sleep(pace > 3 ? 6 : 16);
            }
        }
        finally { timeEndPeriod(1); }
    }

    private static string Hex(int color) { return "#" + (color & 0xFFFFFF).ToString("x6"); }

    private static int[] Pixels(Rectangle area)
    {
        var pixels = new int[area.Width * area.Height];
        using (var image = new Bitmap(area.Width, area.Height, PixelFormat.Format32bppRgb))
        {
            using (var reader = Graphics.FromImage(image)) Grab(reader, image, area.Location, area.Size);
            BitmapData data = image.LockBits(new Rectangle(Point.Empty, area.Size), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
            try { Marshal.Copy(data.Scan0, pixels, 0, pixels.Length); }
            finally { image.UnlockBits(data); }
        }
        for (int i = 0; i < pixels.Length; i++) pixels[i] &= 0xFFFFFF;
        return pixels;
    }

    private static object Colors(Dictionary<string, object> request)
    {
        Rectangle screen = Display((string)request["display"]).Bounds;
        int[] pixels = Pixels(screen);
        var colors = new List<string>();
        foreach (object item in (System.Collections.IEnumerable)request["points"])
        {
            var point = (Dictionary<string, object>)item;
            int x = Math.Max(0, Math.Min(screen.Width - 1, (int)Math.Round(Convert.ToDouble(point["x"]))));
            int y = Math.Max(0, Math.Min(screen.Height - 1, (int)Math.Round(Convert.ToDouble(point["y"]))));
            colors.Add(Hex(pixels[y * screen.Width + x]));
        }
        return colors;
    }

    // The outlines of text in an installed font, as SVG path data.
    private static object Letters(Dictionary<string, object> request)
    {
        string name = request.ContainsKey("font") ? request["font"] as string : null;
        FontFamily family = null;
        foreach (FontFamily known in FontFamily.Families)
            if (String.Equals(known.Name, name, StringComparison.OrdinalIgnoreCase)) family = known;
        // People say Comic Sans for Comic Sans MS.
        if (family == null && name != null && name.Length > 3) foreach (FontFamily known in FontFamily.Families)
            if (known.Name.StartsWith(name + " ", StringComparison.OrdinalIgnoreCase) && (family == null || known.Name.Length < family.Name.Length)) family = known;
        bool found = family != null;
        if (!found) family = new FontFamily("Segoe UI");
        FontStyle style = request.ContainsKey("bold") && (bool)request["bold"] ? FontStyle.Bold : FontStyle.Regular;
        foreach (FontStyle other in new[] { FontStyle.Regular, FontStyle.Bold, FontStyle.Italic }) if (!family.IsStyleAvailable(style)) style = other;
        foreach (var part in new Dictionary<string, FontStyle> { { "italic", FontStyle.Italic }, { "underline", FontStyle.Underline }, { "strike", FontStyle.Strikeout } })
            if (request.ContainsKey(part.Key) && (bool)request[part.Key] && family.IsStyleAvailable(style | part.Value)) style |= part.Value;
        var path = new StringBuilder();
        using (var shape = new GraphicsPath())
        using (var format = new StringFormat(StringFormat.GenericTypographic) { Alignment = StringAlignment.Center })
        {
            shape.AddString((string)request["text"], family, (int)style, 200, new PointF(0, 0), format);
            if (shape.PointCount == 0) return new { path = "", found = found, name = family.Name };
            PointF[] points = shape.PathPoints;
            byte[] types = shape.PathTypes;
            for (int i = 0; i < points.Length; i++)
            {
                int kind = types[i] & 7, count = kind == 3 ? 3 : 1;
                path.Append(kind == 0 ? 'M' : kind == 3 ? 'C' : 'L');
                for (int j = 0; j < count; j++)
                    path.Append(points[i + j].X.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture)).Append(' ')
                        .Append(points[i + j].Y.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture)).Append(' ');
                i += count - 1;
                if ((types[i] & 128) != 0) path.Append('Z');
            }
        }
        return new { path = path.ToString(), found = found, name = family.Name };
    }

    // The parts of level lines that do not have the given color yet.
    private static object Unpainted(Dictionary<string, object> request)
    {
        Rectangle screen = Display((string)request["display"]).Bounds;
        int[] pixels = Pixels(screen);
        int color = Convert.ToInt32(((string)request["color"]).Substring(1), 16);
        var left = new List<object>();
        foreach (object item in (System.Collections.IEnumerable)request["rows"])
        {
            var row = (Dictionary<string, object>)item;
            int y = Int(row, "y"), to = Math.Min(screen.Width - 1, Int(row, "to")), start = -1, last = -1;
            if (y < 0 || y >= screen.Height) continue;
            for (int x = Math.Max(0, Int(row, "from")); x <= to; x++)
            {
                if (pixels[y * screen.Width + x] == color) continue;
                // Specks close together are one line.
                if (start >= 0 && x - last > 6) { left.Add(new { y = y, from = start, to = last }); start = -1; }
                if (start < 0) start = x;
                last = x;
            }
            if (start >= 0) left.Add(new { y = y, from = start, to = last });
        }
        return left;
    }

    // Many paint programs do not name their color buttons. They are the small plain boxes in the palette.
    private static object Swatches(Dictionary<string, object> request)
    {
        Rectangle screen = Display((string)request["display"]).Bounds;
        var area = Rectangle.Intersect(screen, new Rectangle(screen.X + Int(request, "x"), screen.Y + Int(request, "y"), Int(request, "width"), Int(request, "height")));
        var found = new List<object>();
        if (area.Width < 8 || area.Height < 8) return found;
        int[] pixels = Pixels(area);
        var counts = new Dictionary<int, int>();
        foreach (int color in pixels) { int count; counts.TryGetValue(color, out count); counts[color] = count + 1; }
        int background = 0, most = 0;
        foreach (KeyValuePair<int, int> entry in counts) if (entry.Value > most) { background = entry.Key; most = entry.Value; }
        var seen = new bool[pixels.Length];
        var open = new Stack<int>();
        for (int start = 0; start < pixels.Length; start++)
        {
            if (seen[start] || pixels[start] == background) continue;
            int color = pixels[start], count = 0, left = area.Width, right = 0, top = area.Height, bottom = 0;
            seen[start] = true;
            open.Push(start);
            while (open.Count > 0)
            {
                int at = open.Pop(), x = at % area.Width, y = at / area.Width;
                count++;
                left = Math.Min(left, x); right = Math.Max(right, x); top = Math.Min(top, y); bottom = Math.Max(bottom, y);
                foreach (int next in new[] { x > 0 ? at - 1 : -1, x < area.Width - 1 ? at + 1 : -1, at - area.Width, at + area.Width })
                {
                    if (next < 0 || next >= pixels.Length || seen[next] || pixels[next] != color) continue;
                    seen[next] = true;
                    open.Push(next);
                }
            }
            int width = right - left + 1, height = bottom - top + 1;
            // Round buttons fill about three quarters of their box.
            if (Math.Min(width, height) < 7 || Math.Max(width, height) > 90 || count < width * height * 0.7) continue;
            found.Add(new { name = Hex(color), kind = "button", x = area.X + left, y = area.Y + top, width = width, height = height });
        }
        return found;
    }

    // Windows already keeps an index of the user's files. Folders outside it are searched directly.
    private static object FindFiles(Dictionary<string, object> request)
    {
        var words = new List<string>();
        foreach (object word in (System.Collections.IEnumerable)request["words"]) words.Add(((string)word).ToLowerInvariant());
        var roots = new List<string>();
        foreach (object root in (System.Collections.IEnumerable)request["roots"]) if (Directory.Exists((string)root)) roots.Add((string)root);
        string kind = (string)request["kind"];
        bool contents = (bool)request["contents"];
        int days = Int(request, "days");
        // "The largest" and "the oldest" need a look at everything, so the search does not end at the first matches.
        string order = request.ContainsKey("order") ? (string)request["order"] : "";
        bool all = order == "largest" || order == "oldest";
        DateTime since = days > 0 ? DateTime.UtcNow.AddDays(-days) : DateTime.MinValue;
        var ranks = new Dictionary<string, long>(StringComparer.OrdinalIgnoreCase);
        var found = new Dictionary<string, object>(StringComparer.OrdinalIgnoreCase);
        Action<string, bool, long, DateTime> add = delegate(string path, bool folder, long size, DateTime changed)
        {
            if (found.ContainsKey(path)) return;
            found[path] = new { path = path, folder = folder, size = size, changed = changed.ToString("s") + "Z" };
            if (!all) return;
            ranks[path] = order == "largest" ? size : -changed.Ticks;
            if (found.Count < 2000) return;
            var paths = new List<string>(ranks.Keys);
            paths.Sort(delegate(string one, string other) { return ranks[other].CompareTo(ranks[one]); });
            for (int i = 200; i < paths.Count; i++) { found.Remove(paths[i]); ranks.Remove(paths[i]); }
        };
        try
        {
            using (var index = new System.Data.OleDb.OleDbConnection("Provider=Search.CollatorDSO;Extended Properties='Application=Windows';"))
            {
                index.Open();
                foreach (string root in roots)
                {
                    var query = new StringBuilder("SELECT TOP 200 System.ItemPathDisplay, System.ItemType, System.Size, System.DateModified FROM SystemIndex WHERE SCOPE='file:" + root.Replace("'", "''") + "'");
                    foreach (string word in words)
                    {
                        string plain = word.Replace("'", "''").Replace("[", "[[]").Replace("%", "[%]").Replace("_", "[_]");
                        query.Append(contents ? " AND CONTAINS(*, '\"" + word.Replace("'", "''").Replace("\"", "") + "*\"')" : " AND System.FileName LIKE '%" + plain + "%'");
                    }
                    if (days > 0) query.Append(" AND System.DateModified >= '" + since.ToString("yyyy-MM-dd HH:mm:ss") + "'");
                    query.Append(order == "largest" ? " ORDER BY System.Size DESC" : " ORDER BY System.DateModified " + (order == "oldest" ? "ASC" : "DESC"));
                    using (var command = new System.Data.OleDb.OleDbCommand(query.ToString(), index))
                    using (var rows = command.ExecuteReader())
                        while (rows.Read())
                        {
                            if (rows.IsDBNull(0)) continue;
                            string path = rows.GetString(0);
                            bool folder = Directory.Exists(path);
                            if (!folder && !File.Exists(path) || kind == "folder" && !folder || kind == "file" && folder) continue;
                            add(path, folder, folder || rows.IsDBNull(2) ? 0 : Convert.ToInt64(rows.GetValue(2)), rows.IsDBNull(3) ? DateTime.MinValue : rows.GetDateTime(3));
                        }
                }
            }
        }
        catch (System.Data.OleDb.OleDbException) { }
        catch (InvalidOperationException) { }

        bool complete = true;
        if (!contents)
        {
            var clock = Stopwatch.StartNew();
            long firstMatch = -1;
            var pending = new Queue<string>(roots);
            while (pending.Count > 0 && (all || found.Count < 400))
            {
                // Nearest folders come first, so once something matched only a short look further is worthwhile.
                if (found.Count > 0 && firstMatch < 0) firstMatch = clock.ElapsedMilliseconds;
                if (clock.ElapsedMilliseconds > (all ? 8000 : 5000) || !all && firstMatch >= 0 && clock.ElapsedMilliseconds > firstMatch + 600) { complete = false; break; }
                try
                {
                    foreach (FileSystemInfo item in new DirectoryInfo(pending.Dequeue()).EnumerateFileSystemInfos())
                    {
                        bool folder = (item.Attributes & FileAttributes.Directory) != 0;
                        if ((item.Attributes & (FileAttributes.Hidden | FileAttributes.System | FileAttributes.ReparsePoint)) != 0 && !(item.Attributes.HasFlag(FileAttributes.ReparsePoint) && !folder)) continue;
                        if (folder && item.Name != "node_modules") pending.Enqueue(item.FullName);
                        if (kind == "folder" && !folder || kind == "file" && folder || item.LastWriteTimeUtc < since) continue;
                        string name = item.Name.ToLowerInvariant();
                        if (words.TrueForAll(delegate(string word) { return name.Contains(word); }))
                            add(item.FullName, folder, folder ? 0 : ((FileInfo)item).Length, item.LastWriteTimeUtc);
                    }
                }
                catch (UnauthorizedAccessException) { }
                catch (IOException) { }
            }
        }
        return new { files = found.Values, complete = complete };
    }

    private static Point PointAt(Rectangle bounds, Dictionary<string, object> action, string x, string y)
    {
        return new Point(bounds.X + (int)Math.Round((bounds.Width - 1) * Int(action, x) / 1000.0),
                         bounds.Y + (int)Math.Round((bounds.Height - 1) * Int(action, y) / 1000.0));
    }

    private static bool Protected(Dictionary<string, object> request, IntPtr window)
    {
        if (window == IntPtr.Zero) return false;
        string handle = window.ToInt64().ToString();
        foreach (object item in (System.Collections.IEnumerable)request["protectedWindows"])
            if (handle == (string)item) return true;
        return false;
    }

    private static void OnForeground(IntPtr hook, uint type, IntPtr window, int objectId, int childId, uint thread, uint time)
    {
        RememberForeground(window);
        MouseSampleFront(window);
        ShownFront(window);
    }

    private static void RememberForeground(IntPtr window)
    {
        uint process;
        if (window != IntPtr.Zero && GetWindowThreadProcessId(window, out process) != 0 && process != appProcess)
            Interlocked.Exchange(ref lastExternalWindow, window.ToInt64());
    }

    // Windows takes 0 to 65535 across all displays together. Displays left of or above the main one start below zero.
    private static Point Absolute(double x, double y, Rectangle all)
    {
        return new Point((int)((x - all.X + 0.5) * 65536 / all.Width), (int)((y - all.Y + 0.5) * 65536 / all.Height));
    }

    // How long a move takes. Longer moves take a little longer, so the cursor glides instead of jumping.
    private static int Glide(Point target, string speed)
    {
        Point start;
        if (!GetCursorPos(out start)) return 0;
        double far = Math.Sqrt(Math.Pow(target.X - start.X, 2) + Math.Pow(target.Y - start.Y, 2));
        if (far < 3) return 0;
        double time = 60 + 3.2 * Math.Sqrt(far);
        return (int)Math.Min(speed == "fast" ? 70 : speed == "deliberate" ? 420 : 210, time * (speed == "fast" ? 0.4 : speed == "deliberate" ? 2 : 1));
    }

    // Follows the clock, so a late step never makes the whole move slower. Strokes keep one pace. Other moves start and stop gently.
    // Apps that draw themselves, such as games, look at the mouse once for each of their pictures. One that arrives, presses, and lets go
    // between two of them was never there.
    private static void Click(uint down)
    {
        var who = new object();
        Thread.Sleep(18);
        Fingers.Down(who, new[] { ButtonKey(down) }, true);
        try { Thread.Sleep(36); }
        finally { Fingers.Up(who); }
    }

    // The number of a button as a key, from its flag for pressing it
    private static int ButtonKey(uint flag) { return flag == 8 ? 2 : flag == 32 ? 4 : 1; }

    private static void Move(Point target, int duration, int version, bool even = false)
    {
        Point start;
        if (!GetCursorPos(out start)) throw new InvalidOperationException("The desktop cursor is unavailable.");
        if (duration > 0) timeBeginPeriod(1);
        try
        {
            var clock = Stopwatch.StartNew();
            for (long next = 8; ; next += 8)
            {
                CheckControl(version);
                double time = duration <= 0 ? 1 : Math.Min(1, (double)Math.Min(next, clock.ElapsedMilliseconds + 8) / duration);
                double fraction = even ? time : time * time * (3 - 2 * time);
                var all = new Rectangle(GetSystemMetrics(76), GetSystemMetrics(77), GetSystemMetrics(78), GetSystemMetrics(79));
                Point place = Absolute(start.X + (target.X - start.X) * fraction, start.Y + (target.Y - start.Y) * fraction, all);
                Send(Mouse(place.X, place.Y, 0, 0xc001));
                if (time >= 1) return;
                next = Math.Max(next, clock.ElapsedMilliseconds / 8 * 8);
                int rest = (int)(next - clock.ElapsedMilliseconds);
                if (rest > 0) Thread.Sleep(rest);
            }
        }
        finally { if (duration > 0) timeEndPeriod(1); }
    }

    private static void CheckControl(int version) { CheckControl(version, false); }

    // Opening and arranging windows does not need the mouse, so a hand that only moves it does not hold that up.
    // Typing, clicking, and dragging do, because they would end up in another window.
    private static void CheckControl(int version, bool windowsOnly)
    {
        if (version == Behind) return;
        if (!armed || version != generation) throw new InvalidOperationException("Desktop control was stopped.");
        long recent = Interlocked.Read(ref lastHumanInput);
        if (windowsOnly && !Held(1) && !Held(2) && !Held(4)) recent = Interlocked.Read(ref lastFirmInput);
        if (recent != long.MinValue && recent > Interlocked.Read(ref forgiven) && DateTime.UtcNow.Ticks - recent < TimeSpan.FromMilliseconds(650).Ticks)
            throw new InvalidOperationException("Paused for user input. Wait for the user, then observe again.");
    }

    private sealed class Binding
    {
        public string Name;
        public uint Key;
        public bool Control, Alt, Shift, Windows, Down;
    }
    private static volatile Binding[] bindings = new Binding[0];

    private static bool Held(int key) { return (GetAsyncKeyState(key) & 0x8000) != 0; }

    // The user's own keys for WormDive. Returns true when the app in front should not get the key too.
    private static bool OnBinding(uint key, bool down)
    {
        bool take = false;
        foreach (Binding binding in bindings)
        {
            bool modifier = binding.Key >= 160 && binding.Key <= 165;
            if (binding.Down && !down)
            {
                bool part = key == binding.Key || binding.Control && (key == 162 || key == 163) || binding.Alt && (key == 164 || key == 165) ||
                    binding.Shift && (key == 160 || key == 161) || binding.Windows && (key == 91 || key == 92);
                if (!part) continue;
                binding.Down = false;
                Tell(binding.Name, false);
                take |= key == binding.Key && !modifier;
            }
            else if (key == binding.Key && down)
            {
                if (!binding.Down)
                {
                    if (!modifier && (binding.Control != Held(17) || binding.Alt != Held(18) || binding.Shift != Held(16) || binding.Windows != (Held(91) || Held(92)))) continue;
                    binding.Down = true;
                    Tell(binding.Name, true);
                }
                take |= !modifier;
            }
        }
        return take;
    }

    private static void Tell(string name, bool down)
    {
        ShownTaken();
        ThreadPool.QueueUserWorkItem(delegate { Emit(new { @event = "binding", name = name, down = down }); });
    }

    private static IntPtr OnMouse(int code, IntPtr message, IntPtr data)
    {
        if (code >= 0)
        {
            var input = (MouseHookData)Marshal.PtrToStructure(data, typeof(MouseHookData));
            int kind = message.ToInt32();
            SampleMouseHook(kind, input.point, input.extra.ToUInt64() == Marker);
            // A mouse on a desk that shakes, or with a poor sensor, moves by a pixel or two all the time. Nobody is using it then.
            // Added up from step to step, because a game that always puts the cursor back would make every step look like the same place.
            Point before;
            if (input.extra.ToUInt64() == Marker) driftX = driftY = 0;
            else if (kind == 0x200 && GetCursorPos(out before)) { driftX += input.point.X - before.X; driftY += input.point.Y - before.Y; }
            bool still = kind == 0x200 && Math.Abs(driftX) < 4 && Math.Abs(driftY) < 4;
            if (!still) driftX = driftY = 0;
            if (input.extra.ToUInt64() != Marker && !still)
            {
                if ((kind == 0x20B || kind == 0x20C) && OnBinding((input.data >> 16) == 1 ? 5u : 6u, kind == 0x20B)) return new IntPtr(1);
                if (kind >= 0x201 && kind <= 0x208 && kind != 0x203 && kind != 0x206) Fingers.User(kind < 0x204 ? 1 : kind < 0x207 ? 2 : 4, kind == 0x201 || kind == 0x204 || kind == 0x207);
                ShownMouse(kind, input.point.X, input.point.Y, input.data);
                long now = DateTime.UtcNow.Ticks;
                if (now <= Interlocked.Read(ref settledUntil) && kind != 0x201 && kind != 0x204) Interlocked.Exchange(ref forgiven, now);
                Interlocked.Exchange(ref lastHumanInput, now);
                // Neither a movement nor the wheel.
                if (kind != 0x200 && kind != 0x20A && kind != 0x20E) Interlocked.Exchange(ref lastFirmInput, now);
                // The glow at the cursor shows who has the mouse.
                if (sessionActive && now - lastTold > TimeSpan.FromMilliseconds(200).Ticks)
                {
                    lastTold = now;
                    ThreadPool.QueueUserWorkItem(delegate { Emit(new { @event = "mouse" }); });
                }
            }
        }
        return CallNextHookEx(mouse, code, message, data);
    }

    private static IntPtr OnKeyboard(int code, IntPtr message, IntPtr data)
    {
        if (code >= 0)
        {
            var input = (KeyboardHookData)Marshal.PtrToStructure(data, typeof(KeyboardHookData));
            if (input.extra.ToUInt64() != Marker)
            {
                if (OnBinding(input.key, (input.flags & 0x80) == 0)) return new IntPtr(1);
                Fingers.User((int)input.key, (input.flags & 0x80) == 0);
                ShownKey(input.key, input.scan, (input.flags & 0x80) != 0);
                long now = DateTime.UtcNow.Ticks;
                if (now <= Interlocked.Read(ref settledUntil) && (input.flags & 0x80) != 0) Interlocked.Exchange(ref forgiven, now);
                Interlocked.Exchange(ref lastHumanInput, now);
                Interlocked.Exchange(ref lastFirmInput, now);
                if (sessionActive && input.key == 27 && (input.flags & 0x80) != 0)
                {
                    if (now - lastEscape < TimeSpan.FromSeconds(1).Ticks)
                    {
                        armed = false;
                        sessionActive = false;
                        lastEscape = 0;
                        ThreadPool.QueueUserWorkItem(delegate { Emit(new { @event = "stop" }); });
                    }
                    else lastEscape = now;
                }
            }
        }
        return CallNextHookEx(keyboard, code, message, data);
    }

    private static int Int(Dictionary<string, object> value, string key)
    {
        return Convert.ToInt32(value[key]);
    }

    private static void Emit(object value)
    {
        lock (Output) Console.WriteLine(Json.Serialize(value));
    }

    private static uint Extended(ushort key)
    {
        return (key >= 33 && key <= 46) || key == 91 || key == 92 || key == 111 || key == 163 || key == 165 || (key >= 166 && key <= 183) ? 1u : 0u;
    }

    private static Input Key(ushort key, ushort scan, uint flags)
    {
        // Many games read the place of the key on the keyboard, not its meaning.
        if (scan == 0 && (flags & 4) == 0) scan = (ushort)MapVirtualKey(key, 0);
        return new Input { type = 1, data = new InputData { keyboard = new KeyInput {
            key = key, scan = scan, flags = flags, extra = new UIntPtr(Marker) } } };
    }

    private static Input Mouse(int x, int y, int data, uint flags)
    {
        return new Input { data = new InputData { mouse = new MouseInput {
            x = x, y = y, data = data, flags = flags, extra = new UIntPtr(Marker) } } };
    }

    private static uint Put(Input[] input)
    {
        foreach (Input item in input) if (item.type == 1 || (item.data.mouse.flags & 1) == 0) acted = true;
        uint sent = SendInput((uint)input.Length, input, Marshal.SizeOf(typeof(Input)));
        for (int i = 0; i < sent; i++) SampleSentMouse(input[i]);
        return sent;
    }

    // Text, and movements of the mouse. What is held goes through Fingers.cs, and so does an Enter or a tab in a text that Windows took only half.
    private static void Send(params Input[] input)
    {
        if (input.Length == 0) return;
        uint sent = Put(input);
        if (sent == input.Length) return;
        // A letter without a key is there as soon as it goes down, and no app asks whether it is still held.
        if (sent > 0) { Input last = input[sent - 1]; if (last.type == 1 && (last.data.keyboard.flags & 6) == 0) Fingers.Owe(last.data.keyboard.key); }
        throw new InvalidOperationException(Fingers.Refusal);
    }

    private delegate IntPtr Hook(int code, IntPtr message, IntPtr data);
    private delegate bool MonitorCallback(IntPtr handle, IntPtr context, IntPtr area, IntPtr data);
    private delegate bool WindowCallback(IntPtr window, IntPtr data);
    private delegate void ForegroundHook(IntPtr hook, uint type, IntPtr window, int objectId, int childId, uint thread, uint time);

    [StructLayout(LayoutKind.Sequential)] private struct Rect { public int left, top, right, bottom; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] private struct MonitorInfo
    { public int size; public Rect bounds, work; public uint flags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string device; }
    [StructLayout(LayoutKind.Sequential)] private struct MouseHookData
    { public Point point; public uint data, flags, time; public UIntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] private struct KeyboardHookData
    { public uint key, scan, flags, time; public UIntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] private struct Input
    { public uint type; public InputData data; }
    [StructLayout(LayoutKind.Explicit)] private struct InputData
    { [FieldOffset(0)] public MouseInput mouse; [FieldOffset(0)] public KeyInput keyboard; }
    [StructLayout(LayoutKind.Sequential)] private struct MouseInput
    { public int x, y, data; public uint flags, time; public UIntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] private struct KeyInput
    { public ushort key, scan; public uint flags, time; public UIntPtr extra; }

    [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] private static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll")] private static extern bool GetClipCursor(out Rect area);
    [DllImport("user32.dll")] private static extern bool SystemParametersInfo(uint action, uint size, out int value, uint change);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] private static extern bool AllowSetForegroundWindow(uint process);
    [DllImport("user32.dll")] private static extern bool ShowWindowAsync(IntPtr window, int command);
    [DllImport("user32.dll")] private static extern bool EnumWindows(WindowCallback callback, IntPtr data);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] private static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr window, uint message, IntPtr first, IntPtr second);
    [DllImport("user32.dll")] private static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr first, IntPtr second, uint flags, uint limit, out IntPtr answer);
    [DllImport("winmm.dll")] private static extern uint timeBeginPeriod(uint period);
    [DllImport("winmm.dll")] private static extern uint timeEndPeriod(uint period);
    [DllImport("user32.dll")] private static extern bool GetClientRect(IntPtr window, out Rect area);
    [DllImport("user32.dll")] private static extern bool ClientToScreen(IntPtr window, ref Point point);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr window, out Rect area);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr window, StringBuilder text, int length);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr window, StringBuilder text, int length);
    [DllImport("user32.dll")] private static extern int GetWindowLong(IntPtr window, int index);
    [DllImport("user32.dll")] private static extern bool IsZoomed(IntPtr window);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
    [DllImport("user32.dll")] private static extern bool EnumDisplayMonitors(IntPtr context, IntPtr clip, MonitorCallback callback, IntPtr data);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);
    [DllImport("user32.dll")] private static extern IntPtr MonitorFromWindow(IntPtr window, uint flags);
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr window, uint attribute, out uint value, int size);
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr window, uint attribute, out Rect value, int size);
    [DllImport("user32.dll")] private static extern IntPtr MonitorFromPoint(Point point, uint flags);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    [DllImport("user32.dll")] private static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr window, uint flags);
    [DllImport("user32.dll")] private static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")] private static extern uint MapVirtualKey(uint code, uint kind);
    [DllImport("user32.dll")] private static extern uint SendInput(uint count, Input[] data, int size);
    [DllImport("user32.dll", SetLastError = true)] private static extern IntPtr SetWindowsHookEx(int type, Hook hook, IntPtr module, uint thread);
    [DllImport("user32.dll")] private static extern bool UnhookWindowsHookEx(IntPtr hook);
    [DllImport("user32.dll")] private static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr message, IntPtr data);
    [DllImport("user32.dll")] private static extern IntPtr SetWinEventHook(uint min, uint max, IntPtr module, ForegroundHook hook, uint process, uint thread, uint flags);
    [DllImport("user32.dll")] private static extern bool UnhookWinEvent(IntPtr hook);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr GetModuleHandle(string moduleName);
}

// The installed browsers and how each opens a link, as they registered it in Windows.
internal static class Browsers
{
    private static string Value(RegistryKey root, string path, string name)
    {
        using (RegistryKey key = root.OpenSubKey(path)) return key == null ? null : key.GetValue(name) as string;
    }

    private static string Command(string id)
    {
        return String.IsNullOrEmpty(id) ? null : Value(Registry.ClassesRoot, id + @"\shell\open\command", "");
    }

    public static object List()
    {
        string chosen = Value(Registry.CurrentUser, @"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice", "ProgId");
        var found = new List<object>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (RegistryKey root in new[] { Registry.CurrentUser, Registry.LocalMachine })
        using (RegistryKey all = root.OpenSubKey(@"SOFTWARE\Clients\StartMenuInternet"))
        {
            if (all == null) continue;
            foreach (string item in all.GetSubKeyNames())
            {
                string id = Value(all, item + @"\Capabilities\URLAssociations", "https"), command = Command(id);
                if (command == null || !seen.Add(id)) continue;
                string name = Value(all, item, "");
                found.Add(new { name = String.IsNullOrEmpty(name) || name.StartsWith("@") ? item : name, command = command,
                    standard = String.Equals(id, chosen, StringComparison.OrdinalIgnoreCase) });
            }
        }
        // A default browser that is not in that list still opens links.
        if (chosen != null && !seen.Contains(chosen) && Command(chosen) != null) found.Add(new { name = chosen, command = Command(chosen), standard = true });
        return found;
    }
}

// Reads the state of microphones and speakers through Windows Core Audio, and changes what a request names.
internal static partial class SoundState
{
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] private class DeviceEnumerator { }

    // Methods that are not used keep their place, because COM finds methods by order.
    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IDevices
    {
        IDeviceList List(int flow, int states);
        [PreserveSig] int Default(int flow, int role, out IDevice device);
    }
    [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IDeviceList { int Count(); IDevice Item(int index); }
    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IDevice
    {
        [return: MarshalAs(UnmanagedType.IUnknown)] object Activate([In] ref Guid type, int context, IntPtr settings);
        IProperties Open(int access);
        [return: MarshalAs(UnmanagedType.LPWStr)] string Id();
    }
    [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IProperties { int Count(); Key At(int index); Variant Get([In] ref Key key); }
    [StructLayout(LayoutKind.Sequential)] private struct Key { public Guid Id; public int Number; }
    [StructLayout(LayoutKind.Sequential)] private struct Variant { public short Type; private short a, b, c; public IntPtr Value; private IntPtr d; }
    [DllImport("ole32.dll")] private static extern int PropVariantClear(ref Variant value);

    [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IVolume
    {
        void a(); void b(); void c(); void d();
        void SetLevel(float level, IntPtr context);
        void f();
        float Level();
        void g(); void h(); void i(); void j();
        void Mute([MarshalAs(UnmanagedType.Bool)] bool on, IntPtr context);
        [return: MarshalAs(UnmanagedType.Bool)] bool Muted();
    }
    [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface ISessions { void a(); void b(); ISessionList List(); }
    [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface ISessionList { int Count(); [return: MarshalAs(UnmanagedType.IUnknown)] object Item(int index); }
    [ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface ISession
    {
        void a(); void b(); void c(); void d(); void e(); void f(); void g(); void h(); void i(); void j(); void k();
        [PreserveSig] int Process(out uint process);
    }
    [ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface ISessionVolume { void a(); float Level(); void b(); [return: MarshalAs(UnmanagedType.Bool)] bool Muted(); }

    private static object Part(IDevice device, Type type)
    {
        Guid id = type.GUID;
        return device.Activate(ref id, 23, IntPtr.Zero);
    }

    private static string Name(IDevice device)
    {
        var key = new Key { Id = new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"), Number = 14 };
        Variant value = device.Open(0).Get(ref key);
        try { return value.Type == 31 ? Marshal.PtrToStringUni(value.Value) : ""; }
        finally { PropVariantClear(ref value); }
    }

    // Windows has no documented way to choose the output. This is the one its own settings page uses.
    [ComImport, Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9")] private class Policy { }
    [ComImport, Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IPolicy
    {
        void a(); void b(); void c(); void d(); void e(); void f(); void g(); void h(); void i(); void j();
        void SetDefault([MarshalAs(UnmanagedType.LPWStr)] string id, int role);
    }

    public static object Outputs()
    {
        var devices = (IDevices)new DeviceEnumerator();
        IDevice current;
        string chosen = devices.Default(0, 0, out current) == 0 ? current.Id() : "";
        IDeviceList outputs = devices.List(0, 1);
        var found = new List<object>();
        for (int index = 0; index < outputs.Count(); index++)
        {
            IDevice item = outputs.Item(index);
            found.Add(new { id = item.Id(), name = Name(item), current = item.Id() == chosen });
        }
        return found;
    }

    // The loudness of the speakers, or whether the microphone is off. Null when there is no such device.
    public static object Volume(bool microphone, object level, object mute)
    {
        IDevice device;
        if (((IDevices)new DeviceEnumerator()).Default(microphone ? 1 : 0, 0, out device) != 0) return null;
        var volume = (IVolume)Part(device, typeof(IVolume));
        if (level != null) volume.SetLevel(Math.Max(0, Math.Min(100, Convert.ToInt32(level))) / 100f, IntPtr.Zero);
        if (mute != null) volume.Mute((bool)mute, IntPtr.Zero);
        return new { level = (int)Math.Round(volume.Level() * 100), muted = volume.Muted() };
    }

    public static void Use(string id)
    {
        var policy = (IPolicy)new Policy();
        for (int role = 0; role < 3; role++) policy.SetDefault(id, role);
    }

    // speaker: the name chosen in Settings, or empty for the Windows default. processes: every process of WormDive.
    public static object Read(string speaker, ICollection<uint> processes)
    {
        var devices = (IDevices)new DeviceEnumerator();
        int microphones = devices.List(1, 1).Count();
        IDeviceList outputs = devices.List(0, 1);
        int speakers = outputs.Count();
        IDevice output = null;
        for (int index = 0; index < speakers && output == null && !String.IsNullOrEmpty(speaker); index++)
        {
            // Chromium can add the USB numbers behind the name.
            IDevice item = outputs.Item(index);
            string name = Name(item);
            if (name.Length > 0 && speaker.StartsWith(name, StringComparison.Ordinal)) output = item;
        }
        if (output == null && (speakers == 0 || devices.Default(0, 0, out output) != 0))
            return new { microphones = microphones, speakers = speakers };

        var volume = (IVolume)Part(output, typeof(IVolume));
        // Unknown until WormDive has made a sound, because only then does the mixer list it.
        bool? appMuted = null;
        ISessionList sessions = ((ISessions)Part(output, typeof(ISessions))).List();
        for (int index = 0, count = sessions.Count(); index < count; index++)
        {
            object session = sessions.Item(index);
            uint process;
            if (((ISession)session).Process(out process) < 0 || !processes.Contains(process)) continue;
            var own = (ISessionVolume)session;
            bool silent = own.Muted() || own.Level() < 0.005f;
            appMuted = silent && appMuted != false;
        }
        return new { microphones = microphones, speakers = speakers, muted = volume.Muted(), volume = volume.Level(), appMuted = appMuted };
    }
}
