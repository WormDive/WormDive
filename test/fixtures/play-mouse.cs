using System;
using System.Collections.Generic;
using System.Linq;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;

// Play.cs and PlayMouse.cs with a made-up Windows around them: one game, one cursor, and a list of everything that is pressed.
// Nothing here looks at the real screen or touches the real mouse and keyboard.
internal static partial class Desktop
{
    private const uint Marker = 0x57445256;
    private static readonly Stopwatch Clock = Stopwatch.StartNew();
    private static volatile int generation = 1, carried = -1;
    private static volatile bool sessionActive = true;
    private static readonly IntPtr GameWindow = new IntPtr(100), Other = new IntPtr(200);
    private static readonly Rectangle Screen = new Rectangle(0, 0, 1000, 1000);

    private enum Way { Free, PutBack, Hidden, Locked }
    private static Way way;
    private static Rectangle game;
    private static Rectangle? cover;
    private static Point cursor;
    private static IntPtr front;
    private static bool user;
    private static int physical, looks, refuse, sendsUntilRefusal;
    private static double gain = 1;
    private static readonly List<string> log = new List<string>();
    private static readonly HashSet<string> down = new HashSet<string>();
    private static int countX, countY;
    private static Action<int> onLook;

    private static void Fresh(Way how)
    {
        // What an earlier round still holds belongs to another Windows.
        ((System.Collections.IList)typeof(Fingers).GetField("keys", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static).GetValue(null)).Clear();
        way = how; game = new Rectangle(200, 200, 400, 400); cover = null; cursor = Middle; front = GameWindow;
        user = false; physical = looks = refuse = 0; sendsUntilRefusal = Int32.MaxValue; gain = 1; log.Clear(); down.Clear(); countX = countY = 0; onLook = null;
        sessionActive = true; generation = 1; carried = -1; StopMouseSample(); ownButtons = 0; rawMouseReady = true; mouseGain = 1;
    }

    private static Point Middle { get { return new Point(game.X + game.Width / 2, game.Y + game.Height / 2); } }

    // ---- What the other files give ----

    [StructLayout(LayoutKind.Sequential)] private struct Rect { public int left, top, right, bottom; }
    private struct Input { public uint type; public InputData data; }
    private struct InputData { public MouseInput mouse; public KeyInput keyboard; }
    private struct MouseInput { public int x, y, data; public uint flags, time; public UIntPtr extra; }
    private struct KeyInput { public ushort key, scan; public uint flags, time; public UIntPtr extra; }
    private sealed class Place { public Rectangle Bounds; }

    private static Input Key(ushort key, ushort scan, uint flags) { return new Input { type = 1, data = new InputData { keyboard = new KeyInput { key = key, flags = flags } } }; }
    private static Input Mouse(int x, int y, int data, uint flags) { return new Input { data = new InputData { mouse = new MouseInput { x = x, y = y, flags = flags } } }; }
    private static uint Extended(ushort key) { return 0; }
    private static int Int(Dictionary<string, object> from, string name) { return Convert.ToInt32(from[name]); }
    private static Place Display(string name) { return new Place { Bounds = Screen }; }
    private static void CheckLayout(Dictionary<string, object> request, Rectangle bounds) { }
    private static bool Protected(Dictionary<string, object> request, IntPtr window) { return false; }
    private static Point PointAt(Rectangle bounds, Dictionary<string, object> from, string x, string y) { return new Point(Int(from, x), Int(from, y)); }
    private static bool GrabChanged(Graphics reader, Bitmap image, Rectangle area, ref long known) { looks++; if (onLook != null) onLook(looks); return known++ == 0; }
    private static void CheckControl(int version)
    {
        if (!sessionActive || version != generation) throw new InvalidOperationException("Desktop control was stopped.");
        if (user) throw new InvalidOperationException("Paused for user input.");
    }

    private static void Moved(double x, double y)
    {
        if (way == Way.Locked || way == Way.PutBack) return;
        cursor = new Point((int)Math.Max(0, Math.Min(999, cursor.X + x)), (int)Math.Max(0, Math.Min(999, cursor.Y + y)));
    }

    private static void MayRefuse() { if (sendsUntilRefusal-- <= 0 && refuse-- > 0) throw new InvalidOperationException("Windows rejected the input."); }

    private static void Send(params Input[] all)
    {
        foreach (Input one in all)
        {
            MayRefuse();
            SampleSentMouse(one);
            if (one.type == 1)
            {
                string key = "key" + one.data.keyboard.key;
                if ((one.data.keyboard.flags & 2) != 0) { down.Remove(key); log.Add("-" + key); } else { down.Add(key); log.Add("+" + key); }
                continue;
            }
            uint flags = one.data.mouse.flags;
            if (flags == 1) { countX += one.data.mouse.x; countY += one.data.mouse.y; log.Add("by"); Moved(one.data.mouse.x * gain, one.data.mouse.y * gain); continue; }
            bool press = flags == 2 || flags == 8 || flags == 32;
            string button = "button" + (press ? flags : flags >> 1);
            int bit = flags < 8 ? 1 : flags < 32 ? 2 : 4;
            SampleMouseHook(bit == 1 ? press ? 0x201 : 0x202 : bit == 2 ? press ? 0x204 : 0x205 : press ? 0x207 : 0x208, cursor, true);
            if (press) { down.Add(button); log.Add("+" + button + "@" + cursor.X + "," + cursor.Y); } else { down.Remove(button); log.Add("-" + button); }
        }
    }

    private static void Move(Point target, int duration, int version, bool even = false)
    {
        CheckControl(version);
        MayRefuse();
        SampleSentMouse(new Input { data = new InputData { mouse = new MouseInput { flags = 0xc001 } } });
        log.Add("to");
        if (way != Way.Locked) cursor = way == Way.PutBack && game.Contains(cursor) ? Middle : target;
    }

    private static bool Held(int key) { return (physical & key) != 0 || down.Contains("button" + (key == 1 ? 2 : key == 2 ? 8 : 32)); }
    private static bool CursorShown() { return way != Way.Hidden; }
    private static bool GetCursorPos(out Point at) { at = cursor; return true; }
    private static IntPtr GetForegroundWindow() { return front; }
    private static bool GetClientRect(IntPtr window, out Rect area) { area = new Rect { right = game.Width, bottom = game.Height }; return !game.IsEmpty; }
    private static bool ClientToScreen(IntPtr window, ref Point at) { at = game.Location; return true; }
    private static IntPtr WindowFromPoint(Point at) { return cover != null && cover.Value.Contains(at) || !game.Contains(at) ? Other : GameWindow; }
    private static IntPtr GetAncestor(IntPtr window, uint flags) { return window; }
    private static IntPtr MonitorFromPoint(Point at, uint flags) { return Screen.Contains(at) ? new IntPtr(1) : IntPtr.Zero; }
    private static bool GetClipCursor(out Rect area) { area = way == Way.Locked ? new Rect { left = cursor.X, top = cursor.Y, right = cursor.X + 1, bottom = cursor.Y + 1 } : new Rect { right = 1000, bottom = 1000 }; return true; }
    private static bool SystemParametersInfo(uint action, uint size, out int value, uint change) { value = 10; return true; }
    private static IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr first, IntPtr second, uint flags, uint limit, out IntPtr answer) { answer = IntPtr.Zero; return IntPtr.Zero; }
    private static uint timeBeginPeriod(uint period) { return 0; }
    private static uint timeEndPeriod(uint period) { return 0; }

    // ---- The checks ----

    private static string group = "";
    private static int wrong;
    private static void Is(object found, object wanted, string what)
    {
        if (Equals(found, wanted)) return;
        wrong++;
        Console.Error.WriteLine(group + ": " + what + " is " + (found ?? "unknown") + " and not " + (wanted ?? "unknown"));
    }

    // The mouse of a person, as the hook and the raw counts report it.
    private static void Hand(int x, int y)
    {
        SampleMouseHook(0x200, new Point(cursor.X + x, cursor.Y + y), false);
        if (rawMouseReady) Raw(x, y, 0, 0);
        Moved(x * gain, y * gain);
    }

    private static void Raw(int x, int y, ushort flags, uint extra)
    {
        var data = new byte[24];
        BitConverter.GetBytes(flags).CopyTo(data, 0); BitConverter.GetBytes(x).CopyTo(data, 12); BitConverter.GetBytes(y).CopyTo(data, 16); BitConverter.GetBytes(extra).CopyTo(data, 20);
        if (SamplingMouse()) RawMouseSeen(data, 0);
    }

    private static MouseLook Seen(bool injected = false) { return MouseSample(front, game, 8, 8, injected); }

    private static void Recorded()
    {
        group = "recording a free cursor";
        Fresh(Way.Free);
        Is(Seen().Dx, null, "the first look");
        Hand(12, -5); MouseLook look = Seen();
        Is(look.Dx, 12, "dx"); Is(look.Dy, -5, "dy"); Is(look.Raw, true, "raw");
        gain = 0.5; Hand(40, 0); Is(Seen().Dx, 20, "pixels and not counts");
        gain = 1; cursor = new Point(210, 210); Is(Seen().Dx, 0, "a cursor that the game put somewhere");
        game = Screen; cursor = new Point(999, 500); Seen();
        for (int i = 0; i < 5; i++) { Hand(60, 0); Seen(); }
        Hand(-30, 0); Is(Seen().Dx, -30, "after pushing against the edge of the screen");

        foreach (Way one in new[] { Way.Hidden, Way.PutBack, Way.Locked })
        {
            group = "recording a cursor that is " + one;
            Fresh(one); Seen();
            Hand(30, 0); Seen();
            Hand(7, 3); Hand(7, 3); look = Seen();
            Is(look.Dx, 14, "dx"); Is(look.Dy, 6, "dy");
            Is(Seen().Dx, 0, "no movement");
        }

        group = "recording a game that changes its mode";
        Fresh(Way.Free); Seen(); Hand(20, 0); Seen();
        way = Way.PutBack; for (int i = 0; i < 4; i++) { Hand(20, 0); Seen(); }
        Hand(20, 0); Is(Seen().Dx, 20, "held");
        way = Way.Free; for (int i = 0; i < 3; i++) { Hand(20, 0); Seen(); }
        gain = 2; Hand(20, 0); Is(Seen().Dx, 40, "free again");

        group = "recording without raw counts";
        Fresh(Way.Hidden); rawMouseReady = false; Seen();
        Is(Seen().Dx, 0, "a mouse that nobody touches"); Is(Seen().Raw, false, "raw");
        Hand(9, 9); look = Seen(); Is(look.Dx, null, "dx"); Is(look.Dy, null, "dy");
        way = Way.Free; Seen(); Hand(9, 0); Is(Seen().Dx, 9, "a free cursor");
        way = Way.PutBack; Hand(9, 0); Is(Seen().Dx, null, "a cursor that stands still while the mouse moves");
        Fresh(Way.Hidden); Seen(); rawTurn++; Hand(9, 0); Is(Seen().Dx, null, "counts that began in between");
        Fresh(Way.Hidden); Seen(); SampleMouseHook(0x200, cursor, false); Raw(30000, 30000, 1, 0); Is(Seen().Dx, null, "a device that only says where it points");

        group = "recording WormDive itself";
        Fresh(Way.Hidden); Seen(true);
        Send(Mouse(15, 2, 0, 1)); Raw(15, 2, 0, Marker); look = Seen(true);
        Is(look.Dx, 15, "its own move, once"); Is(look.Dy, 2, "dy");
        Send(Mouse(15, 2, 0, 1)); Raw(15, 2, 0, Marker); Hand(4, 0); Is(Seen(true).Dx, 19, "together with the user");
        Fresh(Way.Hidden); Seen(); Send(Mouse(15, 2, 0, 1)); Raw(15, 2, 0, Marker); Hand(4, 0); Is(Seen().Dx, 4, "only the user, when only the user is recorded");
        Fresh(Way.Free); Seen(); Send(Mouse(0, 0, 0, 2)); Is(Seen().Buttons, 0, "a button of WormDive in a recording of the user");
        Is(Seen(true).Buttons, 1, "the same button in its own recording"); Send(Mouse(0, 0, 0, 4));

        group = "buttons";
        Fresh(Way.Free); Seen(); var inside = new Point(300, 310);
        SampleMouseHook(0x201, inside, false); SampleMouseHook(0x202, inside, false); SampleMouseHook(0x204, inside, false); look = Seen();
        Is(look.Buttons, 3, "short clicks between two looks"); Is(look.Tap, inside, "where"); Is(Seen().Buttons, 0, "afterwards");
        SampleMouseHook(0x201, new Point(50, 50), false); Is(Seen().Buttons, 0, "a click beside the game");
        physical = 1; cursor = new Point(50, 50); Is(Seen().Buttons, 0, "held beside the game");
        cursor = Middle; Is(Seen().Buttons, 1, "held in it"); cursor = new Point(50, 50); Is(Seen().Buttons, 1, "dragged out of it");

        group = "what is never recorded";
        Fresh(Way.Hidden); Seen(); front = Other; Hand(50, 0); SampleMouseHook(0x201, Middle, false); MouseSampleFront(Other);
        Is(SamplingMouse(), false, "sampling another window"); front = GameWindow; look = Seen();
        Is(look.Dx, null, "dx after another window"); Is(look.Buttons, 0, "buttons after another window");
        Hand(50, 0); generation = 2; Is(Seen().Dx, null, "dx of another task");
        Hand(50, 0); sessionActive = false; Is(Seen() == null, true, "no look without a task"); Is(rawX, 0, "counts that stay"); Is(RawMouseIdle(), true, "idle");
        Fresh(Way.Hidden); Seen(); Is(RawMouseIdle(), false, "idle while recording"); Hand(5, 0); System.Threading.Thread.Sleep(SampleLasts + 30); Hand(5, 0); Is(Seen().Dx, null, "dx after a long gap");
        LooksEndAt(Clock.ElapsedMilliseconds - 2000); Is(RawMouseIdle(), true, "idle when nobody looks any more");
    }

    private static void LooksEndAt(long until) { System.Threading.Interlocked.Exchange(ref sampleUntil, until); }

    private static Dictionary<string, object> Asked(params object[] more)
    {
        var request = new Dictionary<string, object> {
            { "generation", 1 }, { "foreground", "100" }, { "display", "x" }, { "columns", 8 }, { "rows", 8 }, { "protectedWindows", new object[0] },
            { "area", new Dictionary<string, object> { { "x", 200 }, { "y", 200 }, { "toX", 599 }, { "toY", 599 } } } };
        for (int i = 0; i < more.Length; i += 2) request[(string)more[i]] = more[i + 1];
        return request;
    }

    private static object Field(object from, string name) { return from.GetType().GetProperty(name).GetValue(from, null); }

    private static void Looked()
    {
        group = "one look";
        Fresh(Way.Free);
        var request = Asked("keys", new object[] { "W" }, "clicks", true, "mouseCapture", true);
        object look = Glance(request);
        Is(Field(look, "held") != null && Field(look, "mouse") != null, true, "held and mouse");
        SampleMouseHook(0x201, Middle, false); SampleMouseHook(0x202, Middle, false);
        look = Glance(request); Is(Field(Field(look, "click"), "x"), 500, "the place of a short click");
        // The user goes away while the picture is taken.
        onLook = delegate { front = Other; };
        physical = 1; look = Glance(request);
        Is(Field(look, "held"), null, "held"); Is(Field(look, "click"), null, "click"); Is(Field(look, "mouse"), null, "mouse");
        Is(Field(look, "foreground"), "200", "foreground"); Is(scope == null, true, "nothing is kept");
    }

    private static GameMove Do(int dx, int dy, int buttons, params int[] keys) { return new GameMove { Mixed = true, Dx = dx, Dy = dy, Buttons = buttons, Keys = Array.ConvertAll(keys, delegate(int key) { return (ushort)key; }) }; }

    // One decision with all of its parts, 33 milliseconds long.
    private static string Act(GameHands hands, GameMove move)
    {
        string ended = "time", reason = "";
        double now = 0;
        bool good = GameInput(move, false, hands, GameWindow, new Rectangle(200, 200, 400, 400), 1, Asked(), now, 33, ref ended, ref reason);
        for (now = 8; good && now < 33; now += 8) good = GameInput(null, false, hands, GameWindow, new Rectangle(200, 200, 400, 400), 1, Asked(), now, 0, ref ended, ref reason);
        if (good) good = GameInput(null, true, hands, GameWindow, new Rectangle(200, 200, 400, 400), 1, Asked(), 33, 0, ref ended, ref reason);
        return good ? "" : ended + ": " + reason;
    }

    private static void Moves()
    {
        group = "a free cursor"; var hands = new GameHands(); Fresh(Way.Free);
        Is(Act(hands, Do(30, -9, 0)), "", "ended"); Is(cursor, new Point(430, 391), "place"); Is(log.Count, 4, "even parts");
        Act(hands, Do(500, 500, 0)); Is(cursor, new Point(599, 599), "kept inside the game"); Is(countX, 0, "counts");
        log.Clear(); Act(hands, Do(-20, 0, 1)); Is(String.Join(" ", log), "to +button2@579,599", "a click where the move ends, in one go");
        log.Clear(); Act(hands, Do(-20, 0, 1)); Is(log.Contains("-button2"), false, "a drag that lets go"); Is(log.Count, 4, "even parts of a drag");

        group = "a hidden cursor"; hands = new GameHands(); Fresh(Way.Hidden);
        Act(hands, Do(31, -7, 0)); Is(countX, 31, "counts"); Is(countY, -7, "counts down"); Is(log.Contains("to"), false, "exact places");

        group = "a cursor that the game puts back"; hands = new GameHands(); Fresh(Way.PutBack);
        Act(hands, Do(30, 0, 0)); Act(hands, Do(30, 0, 0)); Is(hands.Hold.Held, true, "held"); int before = countX; Act(hands, Do(30, 0, 0)); Is(countX - before, 30, "counts");
        way = Way.Free; for (int i = 0; i < 3; i++) Act(hands, Do(-30, 0, 0)); Is(hands.Hold.Held, false, "still held when it is free again");
        group = "a cursor that is locked"; hands = new GameHands(); Fresh(Way.Locked); Act(hands, Do(5, 0, 0)); Is(countX, 5, "counts from the first move");

        group = "a pointer outside"; hands = new GameHands(); Fresh(Way.Free); cursor = new Point(50, 400);
        Is(Act(hands, Do(10, 0, 1)), "", "ended"); Is(cursor, new Point(212, 400), "place");
        Fresh(Way.Free); hands = new GameHands(); cursor = new Point(50, 400); cover = new Rectangle(190, 190, 60, 420);
        Is(Act(hands, Do(0, 0, 1)), "", "ended when the edge is covered"); Is(log[1], "+button2@400,400", "the click in the middle");
        Fresh(Way.Free); hands = new GameHands(); cover = Screen; string end = Act(hands, Do(0, 0, 1, 87));
        Is(end.StartsWith("window: Something covers"), true, "the reason " + end); Is(down.Count, 0, "pressed in a covered game");
        Fresh(Way.Hidden); hands = new GameHands(); cursor = new Point(590, 400); Act(hands, Do(60, 0, 1));
        Is(log[log.Count - 1], "+button2@597,400", "a hidden pointer that left comes back before the click");

        group = "the order"; hands = new GameHands(); Fresh(Way.Free);
        Act(hands, Do(0, 0, 1, 87, 16)); log.Clear(); Act(hands, Do(8, 0, 2, 65));
        Is(String.Join(" ", log), "-button2 -key160 -key87 +key65 to +button8@408,400", "one move after another");
        log.Clear(); Act(hands, Do(0, 0, 0, 17)); Is(String.Join(" ", log), "-button8 -key65 +key162", "before a key that makes shortcuts");
        log.Clear(); LetGoOfGame(hands); Is(String.Join(" ", log), "-key162", "the end");

        group = "a refusal"; hands = new GameHands(); Fresh(Way.Free); sendsUntilRefusal = 1; refuse = 1;
        end = Act(hands, Do(0, 0, 1, 87, 65)); Is(end.StartsWith("window: Windows rejected"), true, "the reason " + end);
        refuse = 3; sendsUntilRefusal = 0; LetGoOfGame(hands); for (int i = 0; i < 300 && Fingers.Left > 0; i++) System.Threading.Thread.Sleep(10); Is(down.Count, 0, "still down"); Is(hands.Keys.Count + hands.Buttons, 0, "noted as down");
    }

    private static object Round(Action<int> happens, params object[] more)
    {
        // Every picture leads to the second move: W, a little to the right, and the left button.
        var layer = new Dictionary<string, object> { { "weights", Convert.ToBase64String(new byte[64 * 2 * 4]) } };
        var biases = new byte[8]; BitConverter.GetBytes(1f).CopyTo(biases, 4); layer["biases"] = Convert.ToBase64String(biases);
        var request = Asked("frames", 1, "rate", 30, "duration", 400, "base", Convert.ToBase64String(new byte[64]), "record", true,
            "net", new Dictionary<string, object> { { "sizes", new object[] { 64, 2 } }, { "layers", new object[] { layer } } },
            "moves", new object[] { new object[0], new Dictionary<string, object> { { "keys", new object[] { "W" } }, { "dx", 3 }, { "dy", 0 }, { "buttons", new object[] { "left" } } } });
        for (int i = 0; i < more.Length; i += 2) request[(string)more[i]] = more[i + 1];
        onLook = happens;
        return Play(request);
    }

    private static void Rounds()
    {
        var endings = new Dictionary<string, Action<int>> {
            { "time", delegate { } },
            { "window", delegate(int look) { if (look == 4) front = Other; } },
            { "stopped", delegate(int look) { if (look == 4) generation = 2; } },
            { "stopped by the user", delegate(int look) { if (look == 4) user = true; } },
            { "window moved", delegate(int look) { if (look == 4) game.X += 60; } },
            { "window smaller", delegate(int look) { if (look == 4) game.Width -= 60; } },
            { "window closed", delegate(int look) { if (look == 4) game = Rectangle.Empty; } },
            { "window covered", delegate(int look) { if (look == 4) cover = Screen; } },
            { "window refused", delegate(int look) { if (look == 4) { sendsUntilRefusal = 0; refuse = 1; } } },
        };
        foreach (KeyValuePair<string, Action<int>> one in endings)
        {
            foreach (Way how in new[] { Way.Free, Way.Hidden })
            {
                group = "a round that ends by " + one.Key + ", " + how; Fresh(how);
                object result = Round(one.Value);
                Is(Field(result, "ended"), one.Key.Split(' ')[0], "ended");
                Is(down.Count, 0, "keys and buttons that stay down");
                int grids = Convert.FromBase64String((string)Field(result, "grids")).Length / 64, moves = Convert.FromBase64String((string)Field(result, "moves")).Length;
                Is(grids >= 3 && moves == grids - 1, true, "what was recorded: " + grids + " pictures and " + moves + " moves");
                Is(log.Contains("+key87") && log.Exists(delegate(string line) { return line.StartsWith("+button2"); }), true, "pressed at all");
            }
        }
        group = "a round that fails"; Fresh(Way.Free); string failed = "";
        try { Round(delegate(int look) { if (look == 4) throw new ArgumentException("broken picture"); }); } catch (ArgumentException error) { failed = error.Message; }
        Is(failed, "broken picture", "the error"); Is(down.Count, 0, "keys and buttons that stay down");
        group = "a remark of the user in the round"; Fresh(Way.Hidden);
        Is(Field(Round(delegate(int look) { if (look == 4) { carried = 2; generation = 2; } }), "ended"), "time", "ended"); Is(down.Count, 0, "keys and buttons that stay down");
        group = "a menu that opens in the round"; Fresh(Way.Hidden); int shots = -1;
        Is(Field(Round(delegate(int look) { if (look == 4) { way = Way.Free; shots = log.Count; } }), "ended"), "window", "ended");
        Is(log.Skip(shots).Any(delegate(string line) { return line[0] == '+' || line == "by" || line == "to"; }), false, "anything pressed or moved in the menu");
        group = "a pointer that begins outside"; Fresh(Way.Free); cursor = new Point(20, 20);
        Is(Field(Round(null), "ended"), "time", "ended"); Is(game.Contains(cursor), true, "the pointer inside");
    }

    // For the same marks in src/games.cjs. Each line has the columns, the rows, the cell as a recording tells it, and the picture.
    private static void Marks()
    {
        Fresh(Way.Free);
        foreach (Rectangle area in new[] { new Rectangle(200, 200, 400, 400), new Rectangle(137, 211, 333, 287), new Rectangle(0, 0, 1000, 563) })
            foreach (var size in new[] { new Point(8, 8), new Point(32, 18), new Point(12, 32) })
                foreach (var at in new[] { area.Location, new Point(area.Right - 1, area.Bottom - 1), new Point(area.X + area.Width / 3, area.Y + area.Height * 2 / 3), new Point(area.Right, area.Y), new Point(area.X - 1, area.Y) })
                    foreach (Way how in new[] { Way.Free, Way.Hidden })
                    {
                        StopMouseSample(); way = how; cursor = at;
                        var grid = new byte[size.X * size.Y];
                        for (int i = 0; i < grid.Length; i++) grid[i] = (byte)(i * 7);
                        MouseLook look = MouseSample(front, area, size.X, size.Y, false);
                        Console.WriteLine(size.X + " " + size.Y + " " + look.Cell.X + " " + look.Cell.Y + " " + Convert.ToBase64String(GamePointerGrid(grid, area, size.X, size.Y)));
                    }
    }

    private static void Even()
    {
        group = "even parts";
        foreach (int dx in new[] { 0, 1, -3, 24, 512, -512 }) foreach (int dy in new[] { 0, 7, -512 }) foreach (double span in new[] { -5.0, 0, 8, 33.3, 1000 })
        {
            var move = new EvenMove(dx, dy, 10, span); int x = 0, y = 0, a, b, most = 0;
            for (double now = 0; now < 12 + span; now += 8) { move.Take(now, false, out a, out b); x += a; y += b; most = Math.Max(most, Math.Abs(a)); }
            move.Take(0, true, out a, out b); Is(x + a, dx, "dx"); Is(y + b, dy, "dy");
            move.Take(9999, true, out a, out b); Is(a == 0 && b == 0, true, "nothing is moved twice");
            if (span == 33.3) Is(most <= Math.Abs(dx) / 4 + 1 || Math.Abs(dx) < 4, true, "the largest part " + most + " of " + dx);
        }
    }

    private static int Main()
    {
        Fingers.Send = delegate(List<Fingers.Stroke> all)
        {
            int taken = 0;
            foreach (Fingers.Stroke one in all)
                try { Send(one.Key > 4 ? Key((ushort)one.Key, 0, one.Down ? 0u : 2u) : Mouse(0, 0, 0, (one.Key == 1 ? 2u : one.Key == 2 ? 8u : 32u) << (one.Down ? 0 : 1))); taken++; } catch (InvalidOperationException) { break; }
            return taken;
        };
        Even(); Recorded(); Looked(); Moves(); Rounds(); Marks();
        return wrong == 0 ? 0 : 1;
    }
}
