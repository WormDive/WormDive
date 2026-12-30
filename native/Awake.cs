using System;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

// Chrome, Edge, and the many apps built on the same parts stop drawing when another window covers them fully, so nothing new can be
// read there. They go on while the taskbar shows its small previews, which they notice by the kind of window that holds those.
// While the user wants it, WormDive has one such window of a single point outside the screen. It reaches all of these apps at once.
internal static partial class Desktop
{
    private static readonly object AwakeLock = new object();
    private static IntPtr awakeWindow;
    private static bool awake;
    private static long awakeUntil;
    // Windows calls this as long as the window exists.
    private static WindowProc awakeProc;

    private static object KeepAwake(bool on)
    {
        lock (AwakeLock)
        {
            if (!on)
            {
                if (awake) ShowWindow(awakeWindow, 0);
                awake = false;
                return false;
            }
            if (awakeWindow == IntPtr.Zero)
            {
                var ready = new ManualResetEvent(false);
                var thread = new Thread(delegate() { MakeAwakeWindow(); ready.Set(); Application.Run(); }) { IsBackground = true };
                thread.SetApartmentState(ApartmentState.STA);
                thread.Start();
                ready.WaitOne(3000);
                if (awakeWindow == IntPtr.Zero) throw new InvalidOperationException("Covered windows cannot be kept up to date here.");
                // Ends what may be left from a helper that was stopped by force.
                ShowWindow(awakeWindow, 8);
                ShowWindow(awakeWindow, 0);
            }
            awakeUntil = Clock.ElapsedMilliseconds + 30000;
            if (!awake) { ShowWindow(awakeWindow, 8); awake = true; ThreadPool.QueueUserWorkItem(delegate { EndAwake(); }); }
            // A real preview that closes ends it for all, so it is said again each time.
            else NotifyWinEvent(0x8002, awakeWindow, 0, 0);
            return true;
        }
    }

    // Nobody asked for it lately, so the app may hang.
    private static void EndAwake()
    {
        while (true)
        {
            Thread.Sleep(2000);
            lock (AwakeLock)
            {
                if (!awake) return;
                if (Clock.ElapsedMilliseconds > awakeUntil) { KeepAwake(false); return; }
            }
        }
    }

    private static void MakeAwakeWindow()
    {
        awakeProc = DefWindowProcW;
        var kind = new WindowClass { procedure = awakeProc, instance = GetModuleHandleW(null), name = "TaskListThumbnailWnd" };
        RegisterClassW(ref kind);
        // It takes no focus and no clicks, is in no list of windows, and nothing of it can be seen.
        IntPtr window = CreateWindowExW(0x08000000 | 0x80 | 0x20 | 0x80000, kind.name, "", 0x80000000, -32000, -32000, 1, 1, IntPtr.Zero, IntPtr.Zero, kind.instance, IntPtr.Zero);
        if (window != IntPtr.Zero) SetLayeredWindowAttributes(window, 0, 0, 2);
        awakeWindow = window;
    }

    private delegate IntPtr WindowProc(IntPtr window, uint message, IntPtr first, IntPtr second);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct WindowClass
    {
        public uint style;
        public WindowProc procedure;
        public int classExtra, windowExtra;
        public IntPtr instance, icon, cursor, background;
        public string menu, name;
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern ushort RegisterClassW(ref WindowClass kind);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr CreateWindowExW(uint more, string kind, string title, uint style, int x, int y, int width, int height, IntPtr parent, IntPtr menu, IntPtr instance, IntPtr data);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr DefWindowProcW(IntPtr window, uint message, IntPtr first, IntPtr second);
    [DllImport("user32.dll")] private static extern bool SetLayeredWindowAttributes(IntPtr window, uint color, byte alpha, uint flags);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll")] private static extern void NotifyWinEvent(uint what, IntPtr window, int item, int child);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr GetModuleHandleW(string name);
}
