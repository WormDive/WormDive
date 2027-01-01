using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

// Plays a game with a tiny net that sees the game as a small gray grid. The net is taught in src/trainer.cjs.
// Everything between seeing and pressing happens here, so a decision does not wait for the app.
internal static partial class Desktop
{
    // The same names as KEYS in src/trainer.cjs. Checked here again, because this is where the keys are pressed.
    private static readonly HashSet<string> GameKeys = NameGameKeys();

    private static HashSet<string> NameGameKeys()
    {
        var names = new HashSet<string>(StringComparer.Ordinal) {
            "ControlKey", "ShiftKey", "Menu", "Return", "Escape", "Tab", "Space", "Back",
            "Delete", "Insert", "Home", "End", "PageUp", "PageDown", "Left", "Right", "Up", "Down",
            "OemMinus", "Oemplus", "OemComma", "OemPeriod", "OemQuestion", "OemSemicolon",
            "OemQuotes", "OemOpenBrackets", "OemCloseBrackets", "OemPipe", "Oemtilde" };
        for (char letter = 'A'; letter <= 'Z'; letter++) names.Add(letter.ToString());
        for (int i = 0; i < 10; i++) names.Add("D" + i);
        for (int i = 1; i <= 24; i++) names.Add("F" + i);
        return names;
    }

    private static ushort GameKey(object name)
    {
        var text = name as string;
        if (text == null || !GameKeys.Contains(text)) throw new InvalidOperationException("That key cannot be used for a game.");
        return (ushort)(Keys)Enum.Parse(typeof(Keys), text);
    }

    private sealed class GameMove
    {
        public ushort[] Keys;
        public int Dx, Dy, Buttons;
        public bool Mixed;
        public bool UsesMouse { get { return Dx != 0 || Dy != 0 || Buttons != 0; } }
    }

    private static int MouseCount(Dictionary<string, object> source, string name)
    {
        object value;
        if (!source.TryGetValue(name, out value) || !(value is int) || (int)value < -512 || (int)value > 512)
            throw new InvalidOperationException("A mouse move is out of range.");
        return (int)value;
    }

    private static List<GameMove> GameMoves(object source)
    {
        var moves = new List<GameMove>();
        var seen = new HashSet<string>();
        foreach (object item in (System.Collections.IEnumerable)source)
        {
            var move = new GameMove();
            var mixed = item as Dictionary<string, object>;
            object names = item;
            if (mixed != null)
            {
                move.Mixed = true;
                if (mixed.Count != 4 || !mixed.ContainsKey("keys") || !mixed.ContainsKey("buttons"))
                    throw new InvalidOperationException("A mixed game move has unknown or missing fields.");
                names = mixed["keys"];
                move.Dx = MouseCount(mixed, "dx"); move.Dy = MouseCount(mixed, "dy");
                var buttons = mixed["buttons"] as System.Collections.IList;
                if (buttons == null) throw new InvalidOperationException("A move has invalid mouse buttons.");
                foreach (object button in buttons)
                {
                    int bit = (button as string) == "left" ? 1 : (button as string) == "right" ? 2 : (button as string) == "middle" ? 4 : 0;
                    if (bit == 0 || (move.Buttons & bit) != 0) throw new InvalidOperationException("A move has invalid mouse buttons.");
                    move.Buttons |= bit;
                }
            }
            var keys = new List<ushort>();
            var list = names as System.Collections.IList;
            if (list == null) throw new InvalidOperationException("A move needs a list of keys.");
            foreach (object name in list)
            {
                ushort key = GameKey(name);
                if (keys.Contains(key)) throw new InvalidOperationException("A move names the same key twice.");
                keys.Add(key);
            }
            if (keys.Count > 4) throw new InvalidOperationException("A move holds at most 4 keys.");
            if ((keys.Count > 1 || move.UsesMouse) && (keys.Contains((ushort)Keys.Menu) || keys.Contains((ushort)Keys.ControlKey)))
                throw new InvalidOperationException("Alt and Ctrl can only be a move of their own, because together with other inputs they are shortcuts.");
            move.Keys = keys.ToArray();
            keys.Sort();
            string nameOf = String.Join(",", keys) + "/" + move.Dx + "/" + move.Dy + "/" + move.Buttons;
            if (!seen.Add(nameOf)) throw new InvalidOperationException("Two game moves are the same.");
            moves.Add(move);
        }
        if (moves.Count < 2 || moves.Count > 32) throw new InvalidOperationException("A game needs between 2 and 32 moves.");
        return moves;
    }

    private static int Between(Dictionary<string, object> source, string name, int least, int most)
    {
        int value = Int(source, name);
        if (value < least || value > most) throw new InvalidOperationException("The value for " + name + " is out of range.");
        return value;
    }

    private static byte[] Bytes(object text, int length)
    {
        byte[] data = Convert.FromBase64String((string)text);
        if (data.Length != length) throw new InvalidOperationException("The game data has the wrong length.");
        return data;
    }

    // Adds in the same order and with the same rounding as src/tiny-net.cjs, so both give exactly the same numbers.
    private sealed class GameNet
    {
        private readonly int[] sizes;
        private readonly float[][] weights, biases, values;

        public int Inputs { get { return sizes[0]; } }
        public int Outputs { get { return sizes[sizes.Length - 1]; } }

        public GameNet(Dictionary<string, object> source)
        {
            var list = new List<int>();
            foreach (object size in (System.Collections.IEnumerable)source["sizes"]) list.Add(Convert.ToInt32(size));
            sizes = list.ToArray();
            if (sizes.Length < 2 || sizes.Length > 6) throw new InvalidOperationException("The net has a wrong number of layers.");
            long total = 0;
            for (int i = 0; i < sizes.Length; i++)
            {
                if (sizes[i] < 1 || sizes[i] > (i == 0 ? 3072 : 256)) throw new InvalidOperationException("The net has a layer of a wrong size.");
                if (i > 0) total += (sizes[i - 1] + 1) * sizes[i];
            }
            if (total > 340000) throw new InvalidOperationException("The net is too large.");
            int count = sizes.Length - 1, n = 0;
            weights = new float[count][]; biases = new float[count][]; values = new float[count][];
            foreach (object item in (System.Collections.IEnumerable)source["layers"])
            {
                if (n == count) throw new InvalidOperationException("The net has too many layers.");
                var layer = (Dictionary<string, object>)item;
                weights[n] = Floats(layer["weights"], sizes[n] * sizes[n + 1]);
                biases[n] = Floats(layer["biases"], sizes[n + 1]);
                values[n] = new float[sizes[n + 1]];
                n++;
            }
            if (n != count) throw new InvalidOperationException("The net has too few layers.");
        }

        public static float[] Floats(object text, int count)
        {
            var numbers = new float[count];
            Buffer.BlockCopy(Bytes(text, count * 4), 0, numbers, 0, count * 4);
            foreach (float number in numbers) if (!(Math.Abs(number) <= 10000)) throw new InvalidOperationException("The net contains numbers that are not usable.");
            return numbers;
        }

        public float[] Forward(float[] input)
        {
            float[] from = input;
            for (int n = 0; n < weights.Length; n++)
            {
                float[] layer = weights[n], to = values[n];
                int outputs = to.Length;
                Buffer.BlockCopy(biases[n], 0, to, 0, outputs * 4);
                for (int i = 0, at = 0; i < from.Length; i++, at += outputs)
                {
                    double value = from[i];
                    if (value == 0) continue;
                    for (int j = 0; j < to.Length; j++) to[j] = (float)(to[j] + value * layer[at + j]);
                }
                if (n < weights.Length - 1) for (int j = 0; j < to.Length; j++) if (!(to[j] > 0)) to[j] = 0;
                from = to;
            }
            return from;
        }
    }

    // Turns grids into the input of the net. The layout is described at the top of src/trainer.cjs.
    private sealed class GameView
    {
        private readonly int cells, frames;
        private readonly byte[] still;
        private readonly byte[][] past;
        private readonly float[] input;
        private int age = -1;

        public GameView(int cells, int frames, byte[] still)
        {
            this.cells = cells; this.frames = frames; this.still = still;
            past = new byte[frames][];
            input = new float[cells * frames];
        }

        public float[] Next(byte[] grid)
        {
            for (int k = frames - 1; k > 0; k--) past[k] = past[k - 1];
            past[0] = grid;
            age++;
            for (int i = 0; i < cells; i++) input[i] = (grid[i] - still[i]) / 64f;
            for (int k = 1; k < frames; k++)
            {
                byte[] before = past[Math.Min(k, age)];
                for (int i = 0; i < cells; i++) input[cells * k + i] = (grid[i] - before[i]) / 64f;
            }
            return input;
        }
    }

    private static int Strongest(float[] values)
    {
        int best = 0;
        for (int i = 1; i < values.Length; i++) if (values[i] > values[best]) best = i;
        return best;
    }

    // Looks at one area again and again and boils it down to a few gray cells.
    private sealed class Eye : IDisposable
    {
        private readonly Rectangle area;
        private readonly int columns, rows, step;
        private readonly Bitmap image;
        private readonly Graphics reader;
        private readonly int[] row, sums, column;
        private byte[] grid;
        private long revision;

        public Eye(Rectangle area, int columns, int rows)
        {
            if (area.Width < columns || area.Height < rows) throw new InvalidOperationException("The game area is too small.");
            this.area = area; this.columns = columns; this.rows = rows;
            // About eight by eight points of a cell are plenty for its average. More would only cost time.
            step = Math.Max(1, Math.Min(area.Width / columns, area.Height / rows) / 8);
            image = new Bitmap(area.Width, area.Height, PixelFormat.Format32bppRgb);
            reader = Graphics.FromImage(image);
            row = new int[area.Width];
            sums = new int[columns];
            column = new int[area.Width];
            for (int x = 0; x < area.Width; x++) column[x] = (int)((long)x * columns / area.Width);
        }

        public byte[] Look()
        {
            // Fixed-rate decisions can use the same observation while nothing changes. Only a new GPU frame needs averaging.
            long seen = revision;
            if (!GrabChanged(reader, image, area, ref seen) && grid != null) return grid;
            BitmapData data = image.LockBits(new Rectangle(Point.Empty, area.Size), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
            try { grid = Average(data.Scan0, data.Stride); revision = seen; return grid; }
            finally { image.UnlockBits(data); }
        }

        private byte[] Average(IntPtr start, int stride)
        {
            var grid = new byte[columns * rows];
            var counts = new int[columns];
            for (int x = step / 2; x < area.Width; x += step) counts[column[x]]++;
            for (int r = 0; r < rows; r++)
            {
                int from = (int)((long)r * area.Height / rows), to = (int)((long)(r + 1) * area.Height / rows), lines = 0;
                Array.Clear(sums, 0, columns);
                for (int y = from + Math.Min(step / 2, (to - from) / 2); y < to; y += step, lines++)
                {
                    Marshal.Copy(new IntPtr(start.ToInt64() + (long)y * stride), row, 0, row.Length);
                    for (int x = step / 2; x < row.Length; x += step)
                    {
                        int value = row[x];
                        sums[column[x]] += (value >> 16 & 255) * 77 + (value >> 8 & 255) * 150 + (value & 255) * 29 >> 8;
                    }
                }
                for (int c = 0; c < columns; c++) grid[r * columns + c] = (byte)(sums[c] / (counts[c] * lines));
            }
            return grid;
        }

        public void Dispose() { reader.Dispose(); image.Dispose(); }
    }

    // area: { x, y, toX, toY } from 0 to 1000 across the display, as everywhere else.
    private static Rectangle GameArea(Rectangle bounds, Dictionary<string, object> area)
    {
        Point first = PointAt(bounds, area, "x", "y"), last = PointAt(bounds, area, "toX", "toY");
        return Rectangle.Intersect(bounds, Rectangle.FromLTRB(Math.Min(first.X, last.X), Math.Min(first.Y, last.Y), Math.Max(first.X, last.X) + 1, Math.Max(first.Y, last.Y) + 1));
    }

    private static Eye lastEye;
    private static string lastEyePlace;
    private static readonly object EyeLock = new object();

    // One look at the game. While a person shows how to play, keys names the few keys to watch, and only while the
    // game is in front, so that nothing typed into another window is ever seen.
    private static object Glance(Dictionary<string, object> request)
    {
        // Only looking, so a session that may not control the PC is enough.
        if (!sessionActive || Int(request, "generation") != generation) throw new InvalidOperationException("Desktop control was stopped.");
        int columns = Between(request, "columns", 2, 32), rows = Between(request, "rows", 2, 32);
        Rectangle area = GameArea(Display((string)request["display"]).Bounds, (Dictionary<string, object>)request["area"]);
        IntPtr front = GetForegroundWindow();
        string foreground = front.ToInt64().ToString();
        List<string> held = null;
        object click = null;
        MouseLook motion = null;
        if (request.ContainsKey("keys"))
        {
            var watched = new List<KeyValuePair<string, ushort>>();
            foreach (object name in (System.Collections.IEnumerable)request["keys"]) watched.Add(new KeyValuePair<string, ushort>((string)name, GameKey(name)));
            if (watched.Count > 32) throw new InvalidOperationException("At most 32 keys can be watched.");
            if (request.ContainsKey("foreground") && foreground == (string)request["foreground"])
            {
                held = new List<string>();
                if (request.ContainsKey("mouseCapture") && (bool)request["mouseCapture"])
                    motion = MouseSample(front, area, columns, rows, request.ContainsKey("recordInjected") && (bool)request["recordInjected"]);
                foreach (KeyValuePair<string, ushort> key in watched) if (Held(key.Value)) held.Add(key.Key);
                Point hand;
                if (!GetCursorPos(out hand)) hand = new Point(Int32.MinValue, Int32.MinValue);
                bool pressed = Held(1);
                // A short click may be over before anybody looks.
                if (motion != null && motion.Tap != null) { hand = motion.Tap.Value; pressed = true; }
                // Where a click starts the next round, from 0 to 1000 across the game.
                if (request.ContainsKey("clicks") && (bool)request["clicks"] && pressed && area.Contains(hand))
                    click = new { x = (hand.X - area.X) * 1000 / area.Width, y = (hand.Y - area.Y) * 1000 / area.Height };
            }
        }
        lock (EyeLock)
        {
            // Many looks follow each other while recording, so the picture memory is kept.
            string place = area + "/" + columns + "/" + rows;
            if (lastEye == null || lastEyePlace != place)
            {
                if (lastEye != null) lastEye.Dispose();
                lastEye = null;
                lastEye = new Eye(area, columns, rows);
                lastEyePlace = place;
            }
            byte[] grid;
            // Words are read beside a recording. That takes much more of the processor and may wait.
            ThreadPriority usual = Thread.CurrentThread.Priority;
            try { Thread.CurrentThread.Priority = ThreadPriority.AboveNormal; grid = lastEye.Look(); }
            finally { Thread.CurrentThread.Priority = usual; }
            // The user may have gone to another window in the meantime. Nothing of that belongs in a recording.
            IntPtr now = GetForegroundWindow();
            if (now != front)
            {
                if (motion != null) StopMouseSample();
                foreground = now.ToInt64().ToString(); held = null; click = null; motion = null;
            }
            return new { grid = Convert.ToBase64String(grid), foreground = foreground, held = held, click = click, mouse = motion == null ? null : motion.Told(), at = Clock.ElapsedMilliseconds };
        }
    }

    // Runs grids through the net without looking at the screen or pressing anything, to compare with src/tiny-net.cjs.
    private static object PlayCheck(Dictionary<string, object> request)
    {
        var net = new GameNet((Dictionary<string, object>)request["net"]);
        if (request.ContainsKey("moves")) GameMoves(request["moves"]);
        if (request.ContainsKey("input")) return new { outputs = net.Forward(GameNet.Floats(request["input"], net.Inputs)) };
        int cells = Between(request, "columns", 2, 32) * Between(request, "rows", 2, 32), frames = Between(request, "frames", 1, 3);
        if (net.Inputs != cells * frames) throw new InvalidOperationException("The net does not fit the game it is for.");
        byte[] all = Convert.FromBase64String((string)request["grids"]);
        var view = new GameView(cells, frames, Bytes(request["base"], cells));
        var outputs = new List<float[]>();
        var clock = Stopwatch.StartNew();
        for (int at = 0; at + cells <= all.Length; at += cells)
        {
            var grid = new byte[cells];
            Buffer.BlockCopy(all, at, grid, 0, cells);
            outputs.Add((float[])net.Forward(view.Next(grid)).Clone());
        }
        return new { outputs = outputs, microseconds = clock.Elapsed.TotalMilliseconds * 1000 / Math.Max(1, outputs.Count) };
    }

    // Lets go before pressing, so that two moves never form a shortcut together, such as Ctrl from one and W from the next.
    private static void HoldKeys(List<ushort> down, ushort[] wanted)
    {
        var inputs = new List<Input>();
        for (int i = down.Count - 1; i >= 0; i--)
        {
            if (Array.IndexOf(wanted, down[i]) >= 0) continue;
            inputs.Add(Key(down[i], 0, Extended(down[i]) | 2));
        }
        Send(inputs.ToArray());
        down.RemoveAll(delegate(ushort key) { return Array.IndexOf(wanted, key) < 0; });
        inputs.Clear();
        var added = new List<ushort>();
        foreach (ushort key in wanted) if (!down.Contains(key)) { inputs.Add(Key(key, 0, Extended(key))); added.Add(key); }
        // Noted first: if Windows takes only a part of it, everything is let go in the end.
        down.AddRange(added);
        Send(inputs.ToArray());
    }

    private static uint ButtonFlag(int bit) { return bit == 1 ? 2u : bit == 2 ? 8u : 32u; }

    // What a round holds down, and what it knows about the cursor.
    private sealed class GameHands
    {
        public readonly List<ushort> Keys = new List<ushort>();
        public int Buttons;
        public bool Gone;
        public EvenMove Rest;
        public readonly CursorHold Hold = new CursorHold();
        public double Gain = 1, ExpectedX, ExpectedY;
        public Point At;
        public bool Shown;
    }

    private static void ReleaseButtons(GameHands hands, int wanted)
    {
        for (int bit = 1; bit <= 4; bit <<= 1) if ((hands.Buttons & bit) != 0 && (wanted & bit) == 0)
        { Send(Mouse(0, 0, 0, ButtonFlag(bit) << 1)); hands.Buttons &= ~bit; }
    }

    private static void PressButtons(GameHands hands, int wanted)
    {
        // Noted first, as with the keys.
        for (int bit = 1; bit <= 4; bit <<= 1) if ((hands.Buttons & bit) == 0 && (wanted & bit) != 0)
        { hands.Buttons |= bit; Send(Mouse(0, 0, 0, ButtonFlag(bit))); }
    }

    // One at a time, so that a key Windows refuses does not keep the others down. A refusal can pass, for example when a
    // protected window was in front for a moment. Buttons come first, so that no click gets a shortcut of its own.
    private static void LetGoOfGame(GameHands hands)
    {
        lock (hands)
        {
            hands.Rest = null;
            for (int turn = 0; turn < 5; turn++)
            {
                if (turn > 0) Thread.Sleep(20);
                for (int bit = 1; bit <= 4; bit <<= 1) if ((hands.Buttons & bit) != 0)
                    try { Send(Mouse(0, 0, 0, ButtonFlag(bit) << 1)); hands.Buttons &= ~bit; } catch (InvalidOperationException) { }
                for (int i = hands.Keys.Count - 1; i >= 0; i--)
                    try { Send(Key(hands.Keys[i], 0, Extended(hands.Keys[i]) | 2)); hands.Keys.RemoveAt(i); } catch (InvalidOperationException) { }
                if (hands.Buttons == 0 && hands.Keys.Count == 0) return;
            }
        }
    }

    private static Rectangle GameClient(IntPtr window)
    {
        Rect inner; Point corner = Point.Empty;
        if (!GetClientRect(window, out inner) || !ClientToScreen(window, ref corner))
            throw new InvalidOperationException("The game window closed.");
        return new Rectangle(corner.X, corner.Y, inner.right - inner.left, inner.bottom - inner.top);
    }

    private static bool GamePointerInside(Point point, IntPtr window, Rectangle area, Dictionary<string, object> request)
    {
        if (!area.Contains(point)) return false;
        IntPtr under = GetAncestor(WindowFromPoint(point), 2);
        return under == window && !Protected(request, under);
    }

    // A pointer outside the game comes back to the nearest place in it, or to the middle when something lies over that place.
    private static void PointIntoGame(GameHands hands, IntPtr window, Rectangle client, int version, Dictionary<string, object> request)
    {
        Point hand;
        if (!GetCursorPos(out hand)) throw new InvalidOperationException("The desktop cursor is unavailable.");
        if (GamePointerInside(hand, window, client, request)) return;
        if (client.Width < 8 || client.Height < 8) throw new InvalidOperationException("The game window is too small or not on this display.");
        foreach (Point target in new[] {
            new Point(Math.Max(client.Left + 2, Math.Min(client.Right - 3, hand.X)), Math.Max(client.Top + 2, Math.Min(client.Bottom - 3, hand.Y))),
            new Point(client.X + client.Width / 2, client.Y + client.Height / 2) })
        {
            if (!GamePointerInside(target, window, client, request)) continue;
            Move(target, 0, version);
            if (!GetCursorPos(out hand) || !GamePointerInside(hand, window, client, request)) continue;
            // This was not a move of the game, so it says nothing about how the cursor follows.
            hands.At = hand; hands.Shown = CursorShown(); hands.ExpectedX = hands.ExpectedY = 0;
            return;
        }
        throw new InvalidOperationException("Something covers the game where the pointer has to be.");
    }

    private static void GameStep(GameHands hands, int dx, int dy, IntPtr window, Rectangle client, int version, Dictionary<string, object> request)
    {
        if (dx == 0 && dy == 0) return;
        Point hand;
        // A free cursor moves by exact pixels and stays in the game. One that the game hides, holds, or puts back
        // only tells it how far the mouse moved, as in a recording.
        if (CursorShown() && !hands.Hold.Held && GetCursorPos(out hand) && (CursorEdges(hand) & 16) == 0)
        {
            var target = new Point(Math.Max(client.Left, Math.Min(client.Right - 1, hand.X + dx)), Math.Max(client.Top, Math.Min(client.Bottom - 1, hand.Y + dy)));
            if (target == hand) return;
            if (!GamePointerInside(target, window, client, request)) throw new InvalidOperationException("Another window covers the game pointer.");
            Move(target, 0, version);
            hands.ExpectedX += target.X - hand.X; hands.ExpectedY += target.Y - hand.Y;
            return;
        }
        Send(Mouse(dx, dy, 0, 1));
        hands.ExpectedX += dx * hands.Gain; hands.ExpectedY += dy * hands.Gain;
    }

    // What came of the moves since the last time.
    private static void WatchGameCursor(GameHands hands)
    {
        Point now;
        bool shown = CursorShown();
        if (!GetCursorPos(out now)) return;
        if (shown && hands.Shown) WatchHold(hands.Hold, hands.ExpectedX, hands.ExpectedY, hands.At, now, CursorEdges(now));
        hands.At = now; hands.Shown = shown; hands.ExpectedX = hands.ExpectedY = 0;
    }

    private static void ApplyGameMove(GameMove move, GameHands hands, IntPtr window, Rectangle area, int version, Dictionary<string, object> request, double now, double span)
    {
        // Release old buttons before pressing keys, so two separate moves cannot accidentally form a shortcut.
        ReleaseButtons(hands, move.Buttons);
        if (!move.UsesMouse) { HoldKeys(hands.Keys, move.Keys); return; }
        Rectangle client = Rectangle.Intersect(area, GameClient(window));
        WatchGameCursor(hands);
        PointIntoGame(hands, window, client, version, request);
        HoldKeys(hands.Keys, move.Keys);
        int pressed = move.Buttons & ~hands.Buttons;
        int dx, dy;
        var even = new EvenMove(move.Dx, move.Dy, now, span);
        // A click belongs where the move ends, so that move is made at once.
        even.Take(now, pressed != 0, out dx, out dy);
        GameStep(hands, dx, dy, window, client, version, request);
        if (pressed == 0) { hands.Rest = even; return; }
        PointIntoGame(hands, window, client, version, request);
        CheckControl(version);
        if (GetForegroundWindow() != window) throw new InvalidOperationException("Another window came forward.");
        PressButtons(hands, move.Buttons);
    }

    // next: a new move, or null for what is left of the last one. Whatever goes wrong here ends the round and keeps what was recorded.
    private static bool GameInput(GameMove next, bool all, GameHands hands, IntPtr window, Rectangle area, int version, Dictionary<string, object> request,
        double now, double span, ref string ended, ref string reason)
    {
        if (next == null && hands.Rest == null) return true;
        try
        {
            lock (hands)
            {
                if (hands.Gone) throw new InvalidOperationException("Desktop control was stopped.");
                if (next != null) { ApplyGameMove(next, hands, window, area, version, request, now, span); return true; }
                int dx, dy;
                hands.Rest.Take(now, all, out dx, out dy);
                if (all) hands.Rest = null;
                if (dx != 0 || dy != 0) GameStep(hands, dx, dy, window, Rectangle.Intersect(area, GameClient(window)), version, request);
                return true;
            }
        }
        catch (InvalidOperationException error)
        {
            int before = version;
            if (StillPlaying(ref version, window, ref ended, ref reason))
            {
                if (version != before) return true;
                ended = "window"; reason = error.Message;
            }
            return false;
        }
    }

    // The round looks at one place on the screen. A game that is somewhere else now would be played blindly.
    private static bool GameStays(IntPtr window, Rectangle before, ref string ended, ref string reason)
    {
        Rectangle now;
        try { now = GameClient(window); }
        catch (InvalidOperationException error) { ended = "window"; reason = error.Message; return false; }
        if (Math.Abs(now.Left - before.Left) <= 8 && Math.Abs(now.Top - before.Top) <= 8 && Math.Abs(now.Right - before.Right) <= 8 && Math.Abs(now.Bottom - before.Bottom) <= 8) return true;
        ended = "window"; reason = "The game window moved or changed its size.";
        return false;
    }

    private static byte[] GamePointerGrid(byte[] grid, Rectangle area, int columns, int rows)
    {
        Point cell = CursorCell(area, columns, rows);
        if (cell.X < 0 || cell.Y < 0) return grid;
        byte[] copy = (byte[])grid.Clone();
        copy[cell.Y * columns + cell.X] ^= 128;
        return copy;
    }

    // Which tick a running round is at, and whether it is to end because the words of its end were read beside it.
    private static readonly object PlayLock = new object();
    private static bool playing, playEnds;
    private static long playTick;

    // Answered beside a running round. It can only end one, so it needs no permission of its own.
    private static object PlayNow(Dictionary<string, object> request)
    {
        lock (PlayLock)
        {
            if (playing && request.ContainsKey("end") && (bool)request["end"]) playEnds = true;
            return new { playing = playing, tick = playTick };
        }
    }

    private static object Play(Dictionary<string, object> request)
    {
        int version = Int(request, "generation");
        CheckControl(version);
        IntPtr window = GetForegroundWindow();
        if ((string)request["foreground"] != window.ToInt64().ToString()) throw new InvalidOperationException("The focused window changed. Observe again.");
        if (Protected(request, window)) throw new InvalidOperationException("Focus the app you want to control, then observe again.");
        Rectangle bounds = Display((string)request["display"]).Bounds;
        CheckLayout(request, bounds);
        Rectangle area = GameArea(bounds, (Dictionary<string, object>)request["area"]);
        int columns = Between(request, "columns", 2, 32), rows = Between(request, "rows", 2, 32), cells = columns * rows;
        int frames = Between(request, "frames", 1, 3), rate = Between(request, "rate", 1, 120), duration = Between(request, "duration", 1, 600000);
        List<GameMove> moves = GameMoves(request["moves"]);
        bool mixed = moves.Exists(delegate(GameMove one) { return one.Mixed; });
        var net = new GameNet((Dictionary<string, object>)request["net"]);
        if (net.Inputs != cells * frames || net.Outputs != moves.Count) throw new InvalidOperationException("The net does not fit the game it is for.");
        var view = new GameView(cells, frames, Bytes(request["base"], cells));

        // The look of the end of a game, in a part of the grid.
        byte[] look = null;
        var part = new Rectangle();
        int tolerance = 0;
        if (request.ContainsKey("over") && request["over"] != null)
        {
            var over = (Dictionary<string, object>)request["over"];
            int x = Between(over, "x", 0, columns - 1), y = Between(over, "y", 0, rows - 1);
            part = new Rectangle(x, y, Between(over, "width", 1, columns - x), Between(over, "height", 1, rows - y));
            look = Bytes(over["look"], part.Width * part.Height);
            tolerance = Between(over, "tolerance", 0, 128);
        }

        double explore = request.ContainsKey("explore") ? Convert.ToDouble(request["explore"]) : 0;
        int hold = request.ContainsKey("hold") ? Between(request, "hold", 1, 120) : 8;
        if (!(explore >= 0 && explore <= 1)) throw new InvalidOperationException("The value for explore is out of range.");
        // The chance to begin is lower than the share of random ticks, because each one lasts.
        double begin = explore >= 1 ? 1 : explore / (explore + (1 - explore) * (hold + 1) / 2.0);
        var random = new Random();
        bool record = request.ContainsKey("record") && (bool)request["record"];
        // The answer is one line of text. The newest part of a long round is kept, because it shows how the round ended.
        int most = Math.Min(20000, 8000000 / cells);
        var grids = new Queue<byte[]>();
        var chosen = new Queue<byte>();

        string ended = "time", reason = "The time was up.";
        long ticks = 0, dropped = 0;
        var pace = new FramePace(rate);
        double busy = 0;
        int move = 0, held = 0;
        bool hid = false;
        var hands = new GameHands { Gain = MouseGain() };
        Rectangle place = GameClient(window);
        // The app can end in the middle of a round, and then nothing below runs any more.
        EventHandler leave = delegate { hands.Gone = true; LetGoOfGame(hands); };
        AppDomain.CurrentDomain.ProcessExit += leave;
        var clock = new Stopwatch();
        timeBeginPeriod(1);
        ThreadPriority usual = Thread.CurrentThread.Priority;
        try
        {
            // Reading words beside the round takes much more of the processor and may wait.
            Thread.CurrentThread.Priority = ThreadPriority.AboveNormal;
            using (var eye = new Eye(area, columns, rows))
            {
                lock (PlayLock) { playing = true; playEnds = false; playTick = 0; }
                clock.Start();
                while (true)
                {
                    double due = pace.Due;
                    for (int rest = (int)(due - clock.Elapsed.TotalMilliseconds); rest > 0; rest = (int)(due - clock.Elapsed.TotalMilliseconds))
                    {
                        // The user gets the keyboard back at once, also between two slow decisions.
                        if (!StillPlaying(ref version, window, ref ended, ref reason)) break;
                        if (!GameInput(null, false, hands, window, area, version, request, clock.Elapsed.TotalMilliseconds, 0, ref ended, ref reason)) break;
                        Thread.Sleep(Math.Min(8, rest));
                    }
                    if (ended != "time" || !StillPlaying(ref version, window, ref ended, ref reason) || !GameStays(window, place, ref ended, ref reason)) break;
                    // The next picture belongs to the whole move.
                    if (!GameInput(null, true, hands, window, area, version, request, clock.Elapsed.TotalMilliseconds, 0, ref ended, ref reason)) break;
                    lock (PlayLock)
                    {
                        playTick = ticks;
                        if (playEnds) { ended = "read"; reason = "The words of the end were read."; }
                    }
                    if (ended == "read") break;
                    double began = clock.Elapsed.TotalMilliseconds;
                    pace.Began(began);
                    byte[] raw = eye.Look();
                    byte[] grid = mixed ? GamePointerGrid(raw, area, columns, rows) : raw;
                    if (record)
                    {
                        grids.Enqueue(grid);
                        // One grid more than moves, because the last one shows what the last move led to.
                        if (grids.Count > most + 1) { grids.Dequeue(); chosen.Dequeue(); dropped++; }
                    }
                    if (look != null && LooksOver(raw, columns, look, part, tolerance)) { ended = "over"; reason = "The game was over."; break; }
                    if (began >= duration) break;
                    int answer = Strongest(net.Forward(view.Next(grid)));
                    if (held > 0) held--;
                    else if (random.NextDouble() < begin) { move = random.Next(moves.Count); held = random.Next(hold); }
                    else move = answer;
                    // Looking took a moment, and the window may have changed in it.
                    if (!StillPlaying(ref version, window, ref ended, ref reason)) break;
                    // A game that hid its cursor and now gives it back shows a menu or a shop. A shot there would press a button in it.
                    Point where;
                    bool free = CursorShown() && !hands.Hold.Held && GetCursorPos(out where) && (CursorEdges(where) & 16) == 0;
                    if (mixed && hid && free) { ended = "window"; reason = "The game shows its cursor now, so a menu may be open."; break; }
                    if (!free) hid = true;
                    double ready = clock.Elapsed.TotalMilliseconds;
                    if (!GameInput(moves[move], false, hands, window, area, version, request, ready, pace.Due - ready, ref ended, ref reason)) break;
                    if (record) chosen.Enqueue((byte)move);
                    busy += clock.Elapsed.TotalMilliseconds - began;
                    ticks++;
                }
            }
        }
        finally
        {
            LetGoOfGame(hands);
            AppDomain.CurrentDomain.ProcessExit -= leave;
            lock (PlayLock) playing = false;
            Thread.CurrentThread.Priority = usual;
            timeEndPeriod(1);
        }
        // A stop between looking and pressing leaves a grid without a move, which is fine as the last one, and never the other way round.
        while (chosen.Count > 0 && chosen.Count >= grids.Count) DropLast(chosen);
        double seconds = Math.Max(0.001, clock.Elapsed.TotalSeconds);
        return new {
            ended = ended, reason = reason, ticks = ticks, late = pace.Late, seconds = Math.Round(seconds, 2), ticksPerSecond = Math.Round(ticks / seconds, 1),
            milliseconds = Math.Round(busy / Math.Max(1, ticks), 2), dropped = dropped,
            grids = record ? Convert.ToBase64String(Join(grids, cells)) : null, moves = record ? Convert.ToBase64String(chosen.ToArray()) : null,
        };
    }

    private static void DropLast(Queue<byte> values)
    {
        byte[] all = values.ToArray();
        values.Clear();
        for (int i = 0; i < all.Length - 1; i++) values.Enqueue(all[i]);
    }

    private static byte[] Join(Queue<byte[]> grids, int cells)
    {
        var all = new byte[grids.Count * cells];
        int at = 0;
        foreach (byte[] grid in grids) { Buffer.BlockCopy(grid, 0, all, at, cells); at += cells; }
        return all;
    }

    // The same rules as for every other input. Here they end the round instead of losing what was recorded in it.
    private static bool StillPlaying(ref int version, IntPtr window, ref string ended, ref string reason)
    {
        // The user said something, and the task goes on under a new number. That is no reason to stop.
        if (version != generation && carried == generation) version = generation;
        try { CheckControl(version); }
        catch (InvalidOperationException error) { ended = "stopped"; reason = error.Message; return false; }
        if (GetForegroundWindow() == window) return true;
        ended = "window"; reason = "Another window came forward.";
        return false;
    }

    private static bool LooksOver(byte[] grid, int columns, byte[] look, Rectangle part, int tolerance)
    {
        int far = 0;
        for (int y = 0, at = 0; y < part.Height; y++)
            for (int x = 0; x < part.Width; x++, at++) far += Math.Abs(grid[(part.Y + y) * columns + part.X + x] - look[at]);
        return far <= tolerance * look.Length;
    }
}
