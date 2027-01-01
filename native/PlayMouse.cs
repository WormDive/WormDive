using System;
using System.Collections.Generic;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

// Whether a game holds the cursor in place or puts it back, which it may also do while the cursor can be seen.
// Only how the cursor follows the mouse tells that.
internal sealed class CursorHold
{
    private double followed, total;
    public bool Held { get; private set; }

    // expected: how far the mouse should have moved the cursor, in pixels. shift: how far it is from where it was before.
    public void Saw(double expectedX, double expectedY, double shiftX, double shiftY)
    {
        double size = expectedX * expectedX + expectedY * expectedY;
        if (size < 1) return;
        // What was seen last counts most, because a game can change this in the middle of a round.
        followed = followed * 0.6 + expectedX * shiftX + expectedY * shiftY;
        total = total * 0.6 + size;
        if (total < 64) return;
        // Between the two limits it stays as it was. A slow hand moves the cursor less than its counts.
        if (followed < total * 0.25) Held = true;
        else if (followed > total * 0.5) Held = false;
    }
}

// A short, foreground-scoped recording window. Raw relative mouse counts still arrive when a game
// hides or recenters the cursor. Nothing is kept when a recording is not actively polling.
internal static partial class Desktop
{
    // What is recorded right now. Never changed, only replaced, so that the mouse hook can read it without waiting.
    private sealed class MouseScope
    {
        public IntPtr Window;
        public int Generation;
        public Rectangle Area;
        public bool Injected;
    }

    private sealed class MouseLook
    {
        public int? Dx, Dy;
        public int Buttons;
        public Point Cell;
        public bool Raw;
        // Where the left button went down since the last look, even if it is up again.
        public Point? Tap;

        public object Told()
        {
            var names = new List<string>();
            if ((Buttons & 1) != 0) names.Add("left");
            if ((Buttons & 2) != 0) names.Add("right");
            if ((Buttons & 4) != 0) names.Add("middle");
            return new { dx = Dx, dy = Dy, buttons = names, x = Cell.X, y = Cell.Y, raw = Raw };
        }
    }

    // The first look at a game can take a quarter of a second.
    private const int SampleLasts = 500;
    private static readonly object MouseSampleLock = new object();
    private static volatile MouseScope scope;
    private static long sampleUntil;

    // Only the hook writes these two. ownButtons: the buttons that WormDive holds.
    private static volatile int ownButtons;
    private static volatile bool sampleMoved;
    private static int sampleTaps;
    private static long sampleTapAt;

    private static int rawX, rawY, sentX, sentY, sampleHeld, sampleRaw;
    private static bool absolute, sentAbsolute, sampleVisible;
    private static Point sampleCursor;
    private static CursorHold sampleHold = new CursorHold();

    private static volatile bool rawMouseReady;
    // Goes up with each change, so that a look knows whether counts arrived during the whole time since the last one.
    private static int rawTurn;
    private static long rawTried = -10000;
    private static double mouseGain = 1;
    private static IntPtr rawWindow;

    private static bool SamplingMouse()
    {
        MouseScope now = scope;
        return now != null && sessionActive && now.Generation == generation &&
            Clock.ElapsedMilliseconds <= Interlocked.Read(ref sampleUntil) && GetForegroundWindow() == now.Window;
    }

    private static int SampleBound(long value) { return (int)Math.Max(-32768, Math.Min(32767, value)); }

    private static void SampleRawMouse(int dx, int dy)
    {
        lock (MouseSampleLock) if (SamplingMouse()) { rawX = SampleBound((long)rawX + dx); rawY = SampleBound((long)rawY + dy); }
    }

    private static void SampleSentMouse(Input input)
    {
        if (scope == null || input.type != 0 || (input.data.mouse.flags & 1) == 0) return;
        lock (MouseSampleLock) if (SamplingMouse())
        {
            if ((input.data.mouse.flags & 0x8000) != 0) { sentAbsolute = true; return; }
            sentX = SampleBound((long)sentX + input.data.mouse.x);
            sentY = SampleBound((long)sentY + input.data.mouse.y);
        }
    }

    // Runs for every movement of the mouse on this PC, before anybody else gets it. So it never waits for a lock.
    private static void SampleMouseHook(int message, Point at, bool own)
    {
        int down = message == 0x201 ? 1 : message == 0x204 ? 2 : message == 0x207 ? 4 : 0;
        int up = message == 0x202 ? 1 : message == 0x205 ? 2 : message == 0x208 ? 4 : 0;
        if (up != 0) ownButtons &= ~up;
        else if (down != 0) { if (own) ownButtons |= down; else ownButtons &= ~down; }
        MouseScope now = scope;
        if (now == null || down == 0 && (own || message != 0x200) || !SamplingMouse()) return;
        if (down == 0) { sampleMoved = true; return; }
        // A click beside the game still arrives while the game is in front.
        if (own && !now.Injected || !now.Area.Contains(at)) return;
        if (down == 1) Interlocked.Exchange(ref sampleTapAt, (long)at.X << 32 | (uint)at.Y);
        for (int before = sampleTaps, seen; (seen = Interlocked.CompareExchange(ref sampleTaps, before | down, before)) != before; before = seen) { }
    }

    private static void ClearMouseCounts()
    {
        rawX = rawY = sentX = sentY = 0;
        absolute = sentAbsolute = sampleMoved = false;
        Interlocked.Exchange(ref sampleTaps, 0);
    }

    private static void StopMouseSample()
    {
        lock (MouseSampleLock)
        {
            scope = null;
            sampleHeld = 0;
            sampleHold = new CursorHold();
            ClearMouseCounts();
        }
    }

    private static void MouseSampleFront(IntPtr window)
    {
        MouseScope now = scope;
        if (now != null && window != now.Window) StopMouseSample();
    }

    // The cell of the small gray picture that the cursor is in. pointerGrid in src/games.cjs marks the same one.
    private static Point CellOf(Point hand, bool visible, Rectangle area, int columns, int rows)
    {
        if (!visible || !area.Contains(hand)) return new Point(-1, -1);
        return new Point((int)((long)(hand.X - area.X) * columns / area.Width), (int)((long)(hand.Y - area.Y) * rows / area.Height));
    }

    private static Point CursorCell(Rectangle area, int columns, int rows)
    {
        Point hand;
        return CellOf(GetCursorPos(out hand) ? hand : new Point(area.X - 1, area.Y - 1), CursorShown(), area, columns, rows);
    }

    // At which sides the cursor cannot go on: 1 left, 2 right, 4 above, 8 below, and 16 when it cannot move at all.
    private static int CursorEdges(Point at)
    {
        int edges = 0;
        Rect clip;
        if (GetClipCursor(out clip))
        {
            if (clip.right - clip.left <= 16 && clip.bottom - clip.top <= 16) return 31;
            edges = (at.X <= clip.left ? 1 : 0) | (at.X >= clip.right - 1 ? 2 : 0) | (at.Y <= clip.top ? 4 : 0) | (at.Y >= clip.bottom - 1 ? 8 : 0);
        }
        if (MonitorFromPoint(new Point(at.X - 1, at.Y), 0) == IntPtr.Zero) edges |= 1;
        if (MonitorFromPoint(new Point(at.X + 1, at.Y), 0) == IntPtr.Zero) edges |= 2;
        if (MonitorFromPoint(new Point(at.X, at.Y - 1), 0) == IntPtr.Zero) edges |= 4;
        if (MonitorFromPoint(new Point(at.X, at.Y + 1), 0) == IntPtr.Zero) edges |= 8;
        return edges;
    }

    // A cursor that is pushed against an edge stands still too, and that says nothing about the game.
    private static void WatchHold(CursorHold hold, double x, double y, Point before, Point after, int edges)
    {
        if (x < 0 && (edges & 1) != 0 || x > 0 && (edges & 2) != 0) x = 0;
        if (y < 0 && (edges & 4) != 0 || y > 0 && (edges & 8) != 0) y = 0;
        hold.Saw(x, y, after.X - before.X, after.Y - before.Y);
    }

    // How many pixels one count of the mouse is, by the speed that is set in Windows.
    private static double MouseGain()
    {
        int speed;
        if (!SystemParametersInfo(0x70, 0, out speed, 0)) return 1;
        return speed <= 2 ? Math.Max(1, speed) / 32.0 : speed <= 10 ? (speed - 2) / 8.0 : (speed - 6) / 4.0;
    }

    // Null when the window is not in front. Dx and Dy are null when nobody can tell how far the mouse moved.
    private static MouseLook MouseSample(IntPtr window, Rectangle area, int columns, int rows, bool injected)
    {
        // Asks another thread, so it comes before the lock.
        if (sessionActive && GetForegroundWindow() == window) WantRawMouse();
        Point hand;
        bool there = GetCursorPos(out hand), visible = there && CursorShown();
        int edges = visible ? CursorEdges(hand) : 0;
        int held = (Held(1) ? 1 : 0) | (Held(2) ? 2 : 0) | (Held(4) ? 4 : 0);
        if (!injected) held &= ~ownButtons;
        lock (MouseSampleLock)
        {
            if (!sessionActive || GetForegroundWindow() != window) { StopMouseSample(); return null; }
            MouseScope last = scope;
            bool known = last != null && last.Window == window && last.Generation == generation;
            if (!known) { sampleHold = new CursorHold(); sampleHeld = 0; }
            bool same = known && last.Injected == injected && last.Area == area && SamplingMouse();
            // Something that is dragged may leave the game. Any other button outside is not for the game.
            if (visible && !area.Contains(hand)) held &= sampleHeld;
            var look = new MouseLook { Cell = CellOf(hand, visible, area, columns, rows), Raw = rawMouseReady, Buttons = held };
            if (same)
            {
                bool counted = rawMouseReady && sampleRaw == rawTurn, seen = visible && sampleVisible;
                int taps = Interlocked.Exchange(ref sampleTaps, 0), shiftX = hand.X - sampleCursor.X, shiftY = hand.Y - sampleCursor.Y;
                look.Buttons |= taps;
                if ((taps & 1) != 0) { long at = Interlocked.Read(ref sampleTapAt); look.Tap = new Point((int)(at >> 32), (int)at); }
                if (seen && counted && !absolute && !sentAbsolute)
                    WatchHold(sampleHold, (rawX + sentX) * mouseGain, (rawY + sentY) * mouseGain, sampleCursor, hand, edges);
                if (seen && !sampleHold.Held && (edges & 16) == 0)
                {
                    // A free cursor is controlled in screen pixels.
                    bool still = shiftX == 0 && shiftY == 0;
                    if (counted && !absolute && !sentAbsolute && rawX == 0 && rawY == 0 && sentX == 0 && sentY == 0)
                        // The game put the cursor somewhere. Nobody moved the mouse.
                        look.Dx = look.Dy = 0;
                    else if (counted || !still || !sampleMoved || edges != 0) { look.Dx = shiftX; look.Dy = shiftY; }
                }
                // A hidden or held cursor is controlled in counts of the mouse, even if the game always moves it back.
                // Without these counts, only a mouse that did not move at all is sure.
                else if (there && !absolute && (counted || !sampleMoved))
                {
                    look.Dx = SampleBound((long)rawX + (injected ? sentX : 0));
                    look.Dy = SampleBound((long)rawY + (injected ? sentY : 0));
                }
            }
            scope = new MouseScope { Window = window, Generation = generation, Area = area, Injected = injected };
            Interlocked.Exchange(ref sampleUntil, Clock.ElapsedMilliseconds + SampleLasts);
            sampleCursor = hand; sampleVisible = visible; sampleHeld = look.Buttons; sampleRaw = rawTurn;
            ClearMouseCounts();
            return look;
        }
    }

    // One message of a mouse, as Windows describes it. WormDive's own moves are counted where they are sent.
    private static void RawMouseSeen(byte[] data, int at)
    {
        if (BitConverter.ToUInt32(data, at + 20) == Marker) return;
        int x = BitConverter.ToInt32(data, at + 12), y = BitConverter.ToInt32(data, at + 16);
        // A pen, a remote PC, or a virtual one says where it points, and not how far it moved.
        if ((BitConverter.ToUInt16(data, at) & 1) != 0) { lock (MouseSampleLock) absolute = true; }
        else if (x != 0 || y != 0) SampleRawMouse(x, y);
    }

    private static bool RawMouseIdle()
    {
        MouseScope now = scope;
        return now == null || !sessionActive || now.Generation != generation || Clock.ElapsedMilliseconds > Interlocked.Read(ref sampleUntil) + 1000;
    }

    // Counts only come while something is recorded. Otherwise every movement of the mouse would wake the helper all day.
    private static void WantRawMouse()
    {
        IntPtr window = rawWindow;
        if (rawMouseReady || window == IntPtr.Zero || Clock.ElapsedMilliseconds - Interlocked.Read(ref rawTried) < 1000) return;
        Interlocked.Exchange(ref rawTried, Clock.ElapsedMilliseconds);
        IntPtr answer;
        SendMessageTimeout(window, RawMouseWindow.Listen, IntPtr.Zero, IntPtr.Zero, 2, 100, out answer);
    }

    private sealed class RawMouseWindow : NativeWindow, IDisposable
    {
        public const uint Listen = 0x8007;
        private readonly byte[] buffer = new byte[64];
        private System.Windows.Forms.Timer timer;

        // Without this window everything else still works, and a recording says that it cannot know some movements.
        public RawMouseWindow()
        {
            try
            {
                timer = new System.Windows.Forms.Timer { Interval = 250 };
                timer.Tick += delegate { if (RawMouseIdle()) Rest(); };
                CreateHandle(new CreateParams { Caption = "WormDive raw mouse", Parent = new IntPtr(-3) });
                rawWindow = Handle;
            }
            catch (Exception) { rawWindow = IntPtr.Zero; }
        }

        private static bool Register(uint flags, IntPtr target)
        {
            return RegisterRawInputDevices(new[] { new RawMouseDevice { Page = 1, Usage = 2, Flags = flags, Target = target } }, 1, (uint)Marshal.SizeOf(typeof(RawMouseDevice)));
        }

        private void Begin()
        {
            if (rawMouseReady) return;
            bool ready = Register(0x100, Handle);
            lock (MouseSampleLock) { mouseGain = MouseGain(); rawTurn++; rawMouseReady = ready; }
            if (ready) timer.Start();
        }

        private void Rest()
        {
            timer.Stop();
            StopMouseSample();
            if (!rawMouseReady) return;
            Register(1, IntPtr.Zero);
            lock (MouseSampleLock) { rawTurn++; rawMouseReady = false; }
            Interlocked.Exchange(ref rawTried, -10000);
        }

        protected override void WndProc(ref Message message)
        {
            if (message.Msg == Listen) { Begin(); return; }
            if (message.Msg == 0xFF && SamplingMouse())
            {
                uint size = (uint)buffer.Length, header = (uint)(8 + 2 * IntPtr.Size);
                uint read = GetRawInputData(message.LParam, 0x10000003, buffer, ref size, header);
                if (read >= header + 24 && read <= buffer.Length && BitConverter.ToUInt32(buffer, 0) == 0) RawMouseSeen(buffer, (int)header);
            }
            base.WndProc(ref message);
        }

        public void Dispose()
        {
            rawWindow = IntPtr.Zero;
            if (timer != null) { Rest(); timer.Dispose(); }
            DestroyHandle();
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct RawMouseDevice { public ushort Page, Usage; public uint Flags; public IntPtr Target; }
    [DllImport("user32.dll", SetLastError = true)] private static extern bool RegisterRawInputDevices(RawMouseDevice[] devices, uint count, uint size);
    [DllImport("user32.dll")] private static extern uint GetRawInputData(IntPtr input, uint command, [Out] byte[] data, ref uint size, uint header);
}
