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

    private static List<ushort[]> GameMoves(object source)
    {
        var moves = new List<ushort[]>();
        foreach (object item in (System.Collections.IEnumerable)source)
        {
            var keys = new List<ushort>();
            foreach (object name in (System.Collections.IEnumerable)item)
            {
                ushort key = GameKey(name);
                if (keys.Contains(key)) throw new InvalidOperationException("A move names the same key twice.");
                keys.Add(key);
            }
            if (keys.Count > 4) throw new InvalidOperationException("A move holds at most 4 keys.");
            if (keys.Count > 1 && (keys.Contains((ushort)Keys.Menu) || keys.Contains((ushort)Keys.ControlKey)))
                throw new InvalidOperationException("Alt and Ctrl can only be a move of their own, because together with other keys they are shortcuts.");
            moves.Add(keys.ToArray());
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
            Grab(reader, image, area.Location, area.Size);
            BitmapData data = image.LockBits(new Rectangle(Point.Empty, area.Size), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
            try { return Average(data.Scan0, data.Stride); }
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
        string foreground = GetForegroundWindow().ToInt64().ToString();
        List<string> held = null;
        object click = null;
        if (request.ContainsKey("keys"))
        {
            var watched = new List<KeyValuePair<string, ushort>>();
            foreach (object name in (System.Collections.IEnumerable)request["keys"]) watched.Add(new KeyValuePair<string, ushort>((string)name, GameKey(name)));
            if (watched.Count > 32) throw new InvalidOperationException("At most 32 keys can be watched.");
            if (request.ContainsKey("foreground") && foreground == (string)request["foreground"])
            {
                held = new List<string>();
                foreach (KeyValuePair<string, ushort> key in watched) if (Held(key.Value)) held.Add(key.Key);
                System.Drawing.Point hand = System.Windows.Forms.Cursor.Position;
                // Where a click starts the next round, from 0 to 1000 across the game.
                if (request.ContainsKey("clicks") && (bool)request["clicks"] && Held(1) && area.Contains(hand))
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
            return new { grid = Convert.ToBase64String(grid), foreground = foreground, held = held, click = click, at = Clock.ElapsedMilliseconds };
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
        List<ushort[]> moves = GameMoves(request["moves"]);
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
        long ticks = 0, dropped = 0, late = 0;
        double busy = 0;
        int move = 0, held = 0;
        var down = new List<ushort>();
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
                    double due = ticks * 1000.0 / rate;
                    for (int rest = (int)(due - clock.Elapsed.TotalMilliseconds); rest > 0; rest = (int)(due - clock.Elapsed.TotalMilliseconds))
                    {
                        // The user gets the keyboard back at once, also between two slow decisions.
                        if (!StillPlaying(version, window, ref ended, ref reason)) break;
                        Thread.Sleep(Math.Min(8, rest));
                    }
                    if (ended != "time" || !StillPlaying(version, window, ref ended, ref reason)) break;
                    lock (PlayLock)
                    {
                        playTick = ticks;
                        if (playEnds) { ended = "read"; reason = "The words of the end were read."; }
                    }
                    if (ended == "read") break;
                    double began = clock.Elapsed.TotalMilliseconds;
                    if (began - due > 1000.0 / rate) late++;
                    byte[] grid = eye.Look();
                    if (record)
                    {
                        grids.Enqueue(grid);
                        // One grid more than moves, because the last one shows what the last move led to.
                        if (grids.Count > most + 1) { grids.Dequeue(); chosen.Dequeue(); dropped++; }
                    }
                    if (look != null && LooksOver(grid, columns, look, part, tolerance)) { ended = "over"; reason = "The game was over."; break; }
                    if (began >= duration) break;
                    int answer = Strongest(net.Forward(view.Next(grid)));
                    if (held > 0) held--;
                    else if (random.NextDouble() < begin) { move = random.Next(moves.Count); held = random.Next(hold); }
                    else move = answer;
                    // Looking took a moment, and the window may have changed in it.
                    if (!StillPlaying(version, window, ref ended, ref reason)) break;
                    HoldKeys(down, moves[move]);
                    if (record) chosen.Enqueue((byte)move);
                    busy += clock.Elapsed.TotalMilliseconds - began;
                    ticks++;
                }
            }
        }
        finally
        {
            lock (PlayLock) playing = false;
            Thread.CurrentThread.Priority = usual;
            timeEndPeriod(1);
            // One at a time, so that a key Windows refuses does not keep the others down.
            for (int i = down.Count - 1; i >= 0; i--)
                try { Send(Key(down[i], 0, Extended(down[i]) | 2)); } catch (InvalidOperationException) { }
        }
        // A stop between looking and pressing leaves a grid without a move, which is fine as the last one, and never the other way round.
        while (chosen.Count > 0 && chosen.Count >= grids.Count) DropLast(chosen);
        double seconds = Math.Max(0.001, clock.Elapsed.TotalSeconds);
        return new {
            ended = ended, reason = reason, ticks = ticks, late = late, seconds = Math.Round(seconds, 2), ticksPerSecond = Math.Round(ticks / seconds, 1),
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
    private static bool StillPlaying(int version, IntPtr window, ref string ended, ref string reason)
    {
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
