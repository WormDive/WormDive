using System;
using System.Collections;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;

// "Watch me do this": tells what the user does, step by step, with the control each step was done on.
// The hooks only put down what came in. Everything that takes time happens on a thread of its own.
internal static partial class Desktop
{
    private enum Came { Mouse, Key, Front, Taken }
    private struct Raw { public Came Kind; public int Message, X, Y; public uint Key, Scan, Data; public bool Up; public int Held; public long At; public IntPtr Front; }

    // One showing from start to end.
    private sealed class Lesson
    {
        public readonly ConcurrentQueue<Raw> Came = new ConcurrentQueue<Raw>();
        public readonly AutoResetEvent Signal = new AutoResetEvent(false);
        public readonly ManualResetEvent Over = new ManualResetEvent(false);
        public volatile bool Ending;
        // Where the mouse is. Its way there is not kept.
        public volatile int X, Y;
        public long Moved;
        public int Count;
    }
    private static volatile Lesson showing;

    private static void ShownMouse(int message, int x, int y, uint data)
    {
        Lesson lesson = showing;
        if (lesson == null) return;
        if (message == 0x200) { lesson.X = x; lesson.Y = y; Interlocked.Exchange(ref lesson.Moved, Clock.ElapsedMilliseconds); return; }
        Put(lesson, new Raw { Kind = Came.Mouse, Message = message, X = x, Y = y, Data = data });
    }

    private static void ShownKey(uint key, uint scan, bool up)
    {
        Lesson lesson = showing;
        if (lesson != null) Put(lesson, new Raw { Kind = Came.Key, Key = key, Scan = scan, Up = up, Held = 16 | (Held(16) ? 1 : 0) | (Held(17) ? 2 : 0) | (Held(18) ? 4 : 0) | (Held(91) || Held(92) ? 8 : 0) });
    }

    private static void ShownFront(IntPtr window)
    {
        Lesson lesson = showing;
        if (lesson != null) Put(lesson, new Raw { Kind = Came.Front, Front = window });
    }

    // A key that belongs to WormDive is no part of what is shown.
    private static void ShownTaken()
    {
        Lesson lesson = showing;
        if (lesson != null) Put(lesson, new Raw { Kind = Came.Taken });
    }

    private static void Put(Lesson lesson, Raw raw)
    {
        raw.At = Clock.ElapsedMilliseconds;
        if (raw.Kind != Came.Front) raw.Front = GetForegroundWindow();
        lesson.Came.Enqueue(raw);
        lesson.Signal.Set();
    }

    private static object Show(Dictionary<string, object> request)
    {
        Lesson lesson = showing;
        if (!(bool)request["on"])
        {
            if (lesson == null) return new { on = false, count = 0 };
            lesson.Ending = true;
            lesson.Signal.Set();
            lesson.Over.WaitOne(5000);
            return new { on = false, count = lesson.Count };
        }
        if (lesson != null) return new { on = true };
        lesson = new Lesson { Moved = Clock.ElapsedMilliseconds };
        Point at;
        if (GetCursorPos(out at)) { lesson.X = at.X; lesson.Y = at.Y; }
        int minutes = request.ContainsKey("minutes") ? Math.Max(1, Math.Min(120, Int(request, "minutes"))) : 15;
        var place = new RealPlace(lesson);
        var thread = new Thread(delegate() { Follow(lesson, place, minutes * 60000L); }) { IsBackground = true };
        thread.SetApartmentState(ApartmentState.MTA);
        showing = lesson;
        thread.Start();
        return new { on = true };
    }

    private static void Follow(Lesson lesson, RealPlace place, long limit)
    {
        var told = new Retelling(place, delegate(Dictionary<string, object> step) { lesson.Count++; Emit(step); }, limit);
        try
        {
            told.Begin(GetForegroundWindow());
            while (!told.Over)
            {
                lesson.Signal.WaitOne(30);
                // Nothing that is done after "done" belongs to it.
                bool last = lesson.Ending;
                if (last) showing = null;
                Raw raw;
                while (!told.Over && lesson.Came.TryDequeue(out raw)) try { told.Step(raw); } catch (Exception) { told.Lost(); }
                if (last) break;
                try { told.Tick(); } catch (Exception) { told.Lost(); }
            }
            told.End("done");
        }
        catch (Exception) { }
        finally { showing = null; lesson.Over.Set(); }
    }

    // A control as far as it matters here.
    private sealed class Spotted
    {
        public string Key = "", Place = "";
        // Field: words go in. Plain: it is known well, and no words go in. Lines: a text of any length.
        public bool Secret, Field, Plain, Lines, States;
        public Rectangle Area;
        public Dictionary<string, object> Told;
        public AutomationElement Element;
    }

    private sealed class Pane { public string Id = "", Title = "", App = ""; public uint Process; public bool Own, Guarded, Blind; }

    // What the steps are about: the real desktop, or a pretend one for the checks.
    private interface IPlace
    {
        long Now { get; }
        int Twice { get; }
        bool Caps { get; }
        void Pointer(out int x, out int y, out long moved);
        IntPtr Under(int x, int y);
        Pane Window(IntPtr window);
        bool Exists(IntPtr window);
        ICollection<IntPtr> Windows();
        IntPtr Front();
        Spotted At(int x, int y);
        Spotted Focus();
        string Text(Spotted thing);
        Dictionary<string, object> State(Spotted thing);
        // Whether something already came in that can have moved the keyboard to another control.
        bool Moved();
        string Letter(Raw raw, bool shift, bool other, bool caps, out bool dead);
        bool Composes(IntPtr window);
    }

    // Turns what came in into steps.
    private sealed class Retelling
    {
        private const int Settled = 50, Again = 100;
        private readonly IPlace place;
        private readonly Action<Dictionary<string, object>> tell;
        private readonly long limit;
        private readonly HashSet<uint> down = new HashSet<uint>();
        private readonly HashSet<string> secrets = new HashSet<string>();
        private readonly HashSet<IntPtr> known = new HashSet<IntPtr>();
        private long began, lastInput, movedFocus, askedFocus, askedTitle;
        private int number, missed;
        private bool caps, altGr;
        private uint lone;
        private string accent;
        private IntPtr front, toldFront;
        private string title = "", newTitle;
        private bool sinceTitle;
        // The control with the keyboard, when it is known for sure.
        private Spotted focus;
        private Open open;
        private Words words;
        private Press press;
        private Spotted hover;
        private int hoverX, hoverY;
        private long hoverAt = long.MinValue / 2;
        public bool Over;

        // A step that can still grow: a second click, more of the wheel, the same key again.
        private sealed class Open { public Dictionary<string, object> Step; public long Until; public string Same; public Spotted After; public double Sum; public uint Button; public int X, Y, Times; }
        private sealed class Press { public uint Button; public int X, Y; public long At; public Spotted Spotted; public bool Sure; public List<string> Held; public Pane Window; public Open More; }
        private sealed class Typed { public string Text, Key; public bool Shift; }
        // What is typed in one go. Fresh letters wait until it is sure which control they went to.
        private sealed class Words
        {
            public readonly List<Typed> Fresh = new List<Typed>(), Kept = new List<Typed>();
            public bool Secret, Pasted, Composed, Checked;
            public long At, Last;
            public int Seen, Checks;
            public string Value, Shown;
            public Pane Window;
            public Spotted Field;
        }

        public Retelling(IPlace place, Action<Dictionary<string, object>> tell, long limit) { this.place = place; this.tell = tell; this.limit = limit; }

        public void Begin(IntPtr window)
        {
            began = lastInput = place.Now;
            movedFocus = began - Settled;
            caps = place.Caps;
            foreach (IntPtr one in place.Windows()) known.Add(one);
            known.Add(window);
            Tell("start", began, null, null);
            Front(window, began);
        }

        public void End(string why)
        {
            if (Over) return;
            try { Flush(); Close(); } catch (Exception) { }
            Over = true;
            Tell("end", place.Now, null, null)["why"] = why;
            tell(last);
            last = null;
        }

        // After a failure nothing that was open can be trusted.
        public void Lost() { words = null; open = null; press = null; focus = null; hover = null; last = null; movedFocus = place.Now; }

        private Dictionary<string, object> last;
        // The step is handed on with the next one, or at once by Send, so that the caller can add to it.
        private Dictionary<string, object> Tell(string what, long at, Pane window, Spotted thing)
        {
            var step = new Dictionary<string, object> { { "event", "shown" }, { "what", what }, { "n", ++number }, { "at", Math.Max(0, at - began) } };
            if (window != null)
            {
                var about = new Dictionary<string, object> { { "id", window.Id }, { "title", window.Guarded ? "" : window.Title }, { "app", window.App }, { "process", window.Process } };
                if (window.Guarded) about["guarded"] = true;
                step["window"] = about;
                step["control"] = thing == null ? null : thing.Told;
            }
            if (what == "start") tell(step); else last = step;
            return step;
        }

        private void Send() { if (last != null) tell(last); last = null; sinceTitle = true; }

        private void Front(IntPtr window, long at)
        {
            front = window;
            if (window == IntPtr.Zero || window == toldFront) return;
            Pane now = place.Window(window);
            if (now.Own) return;
            bool opened = known.Add(window), closed = toldFront != IntPtr.Zero && !place.Exists(toldFront);
            toldFront = window;
            title = now.Title;
            newTitle = null;
            Dictionary<string, object> step = Tell("window", at, now, null);
            step.Remove("control");
            step["why"] = "front";
            if (opened) step["opened"] = true;
            if (closed) step["closed"] = true;
            if (now.Blind) step["blind"] = true;
            Send();
            sinceTitle = false;
        }

        public void Tick()
        {
            if (Over) return;
            long now = place.Now;
            if (now - began > limit) { End("limit"); return; }
            if (open != null && now >= open.Until && press == null) Close();
            Settle(now);
            Titles(now);
            Rest(now);
        }

        // Another page or document in the same window. Titles that change by themselves are no step.
        private void Titles(long now)
        {
            if (now - askedTitle < 250 || toldFront == IntPtr.Zero || front != toldFront) return;
            askedTitle = now;
            Pane pane = place.Window(toldFront);
            if (pane.Guarded || pane.Title == title) { newTitle = null; return; }
            if (pane.Title != newTitle) { newTitle = pane.Title; return; }
            title = newTitle;
            newTitle = null;
            if (!sinceTitle && open == null || now - lastInput > 10000 || words != null) return;
            Close();
            Dictionary<string, object> step = Tell("window", now, pane, null);
            step.Remove("control");
            step["why"] = "title";
            Send();
            sinceTitle = false;
        }

        // Looks at what the resting mouse is over. After the click it is often too late: the menu is gone, the page is another one.
        private void Rest(long now)
        {
            int x, y;
            long moved;
            place.Pointer(out x, out y, out moved);
            if (press != null || words != null && words.Fresh.Count > 0 || now - moved < 60) return;
            bool same = x == hoverX && y == hoverY && hoverAt >= moved;
            if (same && hoverAt >= lastInput + 250 && (now - hoverAt < 1000 || now - moved > 10000)) return;
            if (same && now < lastInput + 250) return;
            hoverX = x;
            hoverY = y;
            hover = Look(x, y);
            hoverAt = place.Now;
        }

        private Spotted Look(int x, int y)
        {
            Pane pane = place.Window(place.Under(x, y));
            return pane.Own || pane.Guarded ? null : Careful(place.At(x, y));
        }

        // A password field whose letters are made visible is still one.
        private Spotted Careful(Spotted thing)
        {
            if (thing == null) return null;
            if (thing.Secret) { secrets.Add(thing.Key); secrets.Add(thing.Place); }
            else if (secrets.Contains(thing.Key) || secrets.Contains(thing.Place)) { thing.Secret = true; thing.Told["secret"] = true; }
            return thing;
        }

        private Spotted Control(Raw raw, out bool sure)
        {
            if (Math.Abs(raw.X - hoverX) <= 3 && Math.Abs(raw.Y - hoverY) <= 3 && hoverAt > lastInput && hoverAt <= raw.At && raw.At - hoverAt < 1500) { sure = true; return hover; }
            Spotted thing = Look(raw.X, raw.Y);
            sure = place.Now - raw.At < 60;
            return thing;
        }

        public void Step(Raw raw)
        {
            if (Over) return;
            if (raw.Kind == Came.Taken) { lone = 0; return; }
            if (raw.Kind == Came.Front)
            {
                if (raw.Front == front) return;
                Flush();
                Close();
                Front(raw.Front, raw.At);
                Leave(raw.At);
            }
            else if (raw.Kind == Came.Mouse) Mouse(raw);
            else Key(raw);
            lastInput = raw.At;
        }

        private void Leave(long at) { focus = null; movedFocus = at; missed = 0; accent = null; }

        private List<string> Held()
        {
            var held = new List<string>();
            if (down.Contains(162) || down.Contains(163) || down.Contains(17)) held.Add("ControlKey");
            if (down.Contains(164) || down.Contains(165) && !altGr || down.Contains(18)) held.Add("Menu");
            if (Shift) held.Add("ShiftKey");
            if (down.Contains(91) || down.Contains(92)) held.Add("LWin");
            return held;
        }

        // The lock screen and apps that run as administrator keep the moment to themselves in which a key is let go.
        // A Windows key that seems to be held for ever would turn all letters after it into shortcuts, also those of a password.
        private void Really(int held)
        {
            if ((held & 16) == 0) return;
            uint[][] same = { new uint[] { 160, 161, 16 }, new uint[] { 162, 163, 17 }, new uint[] { 164, 165, 18 }, new uint[] { 91, 92 } };
            for (int i = 0; i < 4; i++)
            {
                bool there = false;
                foreach (uint key in same[i]) if ((held & 1 << i) == 0) down.Remove(key); else there |= down.Contains(key);
                if ((held & 1 << i) != 0 && !there && !(i == 1 && altGr)) down.Add(same[i][0]);
            }
            if ((held & 4) == 0) altGr = false;
        }

        private bool Shift { get { return down.Contains(160) || down.Contains(161) || down.Contains(16); } }

        private static readonly string[] Buttons = { "left", "right", "middle", "back", "forward" };

        private void Mouse(Raw raw)
        {
            lone = 0;
            if (raw.Message == 0x20A || raw.Message == 0x20E) { Wheel(raw); return; }
            uint button = raw.Message < 0x204 ? 0u : raw.Message < 0x207 ? 1u : raw.Message < 0x20A ? 2u : (raw.Data >> 16) == 1 ? 3u : 4u;
            bool pressed = raw.Message == 0x201 || raw.Message == 0x204 || raw.Message == 0x207 || raw.Message == 0x20B;
            if (pressed)
            {
                Flush();
                Leave(raw.At);
                Open more = open != null && open.Same == "click" && open.Button == button && open.Times < 3 && raw.At <= open.Until && Math.Abs(raw.X - open.X) < 5 && Math.Abs(raw.Y - open.Y) < 5 ? open : null;
                if (more == null) Close();
                press = null;
                Pane pane = place.Window(place.Under(raw.X, raw.Y));
                if (pane.Own) return;
                press = new Press { Button = button, X = raw.X, Y = raw.Y, At = raw.At, Held = Held(), Window = pane, More = more };
                if (more == null) press.Spotted = Control(raw, out press.Sure);
                return;
            }
            Press one = press;
            press = null;
            if (one == null || one.Button != button) return;
            Leave(raw.At);
            bool dragged = Math.Abs(raw.X - one.X) > 8 || Math.Abs(raw.Y - one.Y) > 8;
            if (one.More != null && !dragged)
            {
                open = one.More;
                open.Step["times"] = ++open.Times;
                open.Until = raw.At + place.Twice;
                return;
            }
            Close();
            if (one.More != null) one.Spotted = Control(raw, out one.Sure);
            Dictionary<string, object> step = Tell(dragged ? "drag" : "click", one.At, one.Window, one.Spotted);
            last = null;
            step["button"] = Buttons[button];
            step["held"] = one.Held;
            step["sure"] = one.Sure;
            if (dragged)
            {
                step.Remove("control");
                Pane there = place.Window(place.Under(raw.X, raw.Y));
                Spotted end = Look(raw.X, raw.Y);
                step["from"] = new Dictionary<string, object> { { "x", one.X }, { "y", one.Y }, { "control", Spot(one.Spotted, one.X, one.Y) } };
                step["to"] = new Dictionary<string, object> { { "x", raw.X }, { "y", raw.Y }, { "control", Spot(end, raw.X, raw.Y) },
                    { "window", new Dictionary<string, object> { { "id", there.Id }, { "title", there.Guarded ? "" : there.Title }, { "app", there.App }, { "process", there.Process } } } };
                step["ms"] = raw.At - one.At;
            }
            else
            {
                step["times"] = 1;
                step["x"] = one.X;
                step["y"] = one.Y;
                step["control"] = Spot(one.Spotted, one.X, one.Y);
            }
            open = new Open { Step = step, Same = dragged ? "drag" : "click", Button = button, X = raw.X, Y = raw.Y, Times = 1, Until = raw.At + (dragged ? 300 : place.Twice), After = one.Spotted };
        }

        private static Dictionary<string, object> Spot(Spotted thing, int x, int y)
        {
            if (thing == null) return null;
            var told = new Dictionary<string, object>(thing.Told);
            if (thing.Area.Width > 0 && thing.Area.Height > 0)
                told["spot"] = new Dictionary<string, object> { { "x", Share(x - thing.Area.X, thing.Area.Width) }, { "y", Share(y - thing.Area.Y, thing.Area.Height) } };
            return told;
        }

        private static double Share(int part, int whole) { return Math.Round(Math.Max(0, Math.Min(1, part / (double)whole)), 3); }

        private void Wheel(Raw raw)
        {
            double notches = (short)(raw.Data >> 16) / 120.0;
            string direction = raw.Message == 0x20A ? notches > 0 ? "up" : "down" : notches > 0 ? "right" : "left";
            List<string> held = Held();
            IntPtr under = place.Under(raw.X, raw.Y);
            string same = "scroll " + direction + String.Join(",", held) + under;
            if (open == null || open.Same != same)
            {
                Flush();
                Close();
                Pane pane = place.Window(under);
                if (pane.Own) return;
                bool sure;
                Spotted thing = Control(raw, out sure);
                Dictionary<string, object> step = Tell("scroll", raw.At, pane, thing);
                last = null;
                step["direction"] = direction;
                step["held"] = held;
                step["x"] = raw.X;
                step["y"] = raw.Y;
                open = new Open { Step = step, Same = same };
            }
            open.Sum += Math.Abs(notches);
            open.Step["notches"] = Math.Round(open.Sum, 2);
            open.Until = raw.At + 400;
        }

        private void Key(Raw raw)
        {
            uint key = raw.Key;
            bool modifier = key >= 160 && key <= 165 || key >= 16 && key <= 18 || key == 91 || key == 92;
            if (raw.Up)
            {
                down.Remove(key);
                if (key == 165) altGr = false;
                if (modifier && lone == key && (key == 91 || key == 92 || key == 164 || key == 18) && !place.Window(raw.Front).Own) Pressed(raw, new List<string> { key == 91 || key == 92 ? "LWin" : "Menu" });
                if (lone == key) lone = 0;
                return;
            }
            if (modifier)
            {
                // With AltGr Windows also sends a Control that nobody pressed. Its place on the keyboard gives it away.
                if (key == 162 && raw.Scan == 0x21D) { altGr = true; return; }
                lone = down.Count == 0 ? key : down.Contains(key) ? lone : 0;
                down.Add(key);
                return;
            }
            lone = 0;
            Really(raw.Held);
            down.Add(key);
            if (key == 20) { caps = !caps; return; }
            Pane pane = place.Window(raw.Front);
            if (pane.Own) return;
            List<string> held = Held();
            bool control = held.Contains("ControlKey"), alt = held.Contains("Menu"), windows = held.Contains("LWin"), dead = false;
            string letter = null;
            if (!windows && control == alt)
            {
                letter = key == 8 && !control ? "\b" : place.Letter(raw, Shift, altGr || control, caps, out dead);
                if (letter != null && letter != "\b" && (letter.Length == 0 || Char.IsControl(letter[0]))) letter = null;
            }
            // A sign by its number: Alt and the digits at the right.
            bool number = alt && !control && !windows && key >= 96 && key <= 105;
            if (letter != null || dead || number)
            {
                Words typed = Write(pane, raw.At);
                if (number || place.Composes(raw.Front)) typed.Composed = true;
                if (typed.Secret) return;
                if (dead) { accent = letter; return; }
                if (number) return;
                if (accent != null && letter != "\b") letter = Accented(letter, accent);
                accent = null;
                typed.Fresh.Add(new Typed { Text = letter, Key = Name(key), Shift = Shift });
                return;
            }
            held.Add(Name(key));
            Pressed(raw, held);
            if (key == 86 && control && !alt && !windows || key == 45 && Shift && !control && !alt)
            {
                Close();
                Write(pane, raw.At).Pasted = true;
            }
            else Leave(raw.At);
        }

        private Words Write(Pane pane, long at)
        {
            if (words == null)
            {
                Close();
                words = new Words { At = at, Window = pane };
            }
            words.Last = at;
            words.Checks = 0;
            if (pane.Guarded || focus != null && focus.Secret) Hide(focus);
            return words;
        }

        private void Hide(Spotted field)
        {
            words.Secret = true;
            words.Fresh.Clear();
            words.Kept.Clear();
            words.Value = words.Shown = null;
            if (field != null && field.Secret) words.Field = field;
        }

        private void Pressed(Raw raw, List<string> keys)
        {
            string same = "keys " + String.Join(",", keys) + raw.Front;
            if (words == null && open != null && open.Same == same) { open.Step["times"] = ++open.Times; open.Until = raw.At + 500; return; }
            Spotted with = focus;
            Flush();
            Close();
            Pane pane = place.Window(raw.Front);
            Dictionary<string, object> step = Tell("keys", raw.At, pane, pane.Guarded ? null : with);
            last = null;
            step["keys"] = keys;
            step["times"] = 1;
            open = new Open { Step = step, Same = same, Times = 1, Until = raw.At + 500 };
        }

        private void Close()
        {
            Open one = open;
            open = null;
            if (one == null) return;
            if (one.After != null && one.After.States && !one.After.Secret)
            {
                Dictionary<string, object> state = place.State(one.After);
                if (state != null && state.Count > 0) one.Step["after"] = state;
            }
            // Numbers go in the order in which the steps are told.
            last = one.Step;
            Send();
        }

        // Finds out which control the keyboard writes in. Letters count only when it was the same one before and after them,
        // since an app can be slow to go on to the password field, or go there by itself.
        private void Settle(long now)
        {
            bool waiting = words != null && !(words.Secret && words.Fresh.Count == 0) && (words.Fresh.Count > 0 || Unread(now));
            if (!waiting && (focus != null || missed > 5) || now - movedFocus < Settled || now - askedFocus < Again) return;
            if (front == IntPtr.Zero) return;
            Pane pane = place.Window(front);
            if (pane.Own || pane.Guarded) { askedFocus = now; missed++; return; }
            Spotted thing = Careful(place.Focus());
            askedFocus = place.Now;
            // What was found can already be the next one.
            if (place.Moved()) return;
            if (thing == null) { missed++; return; }
            if (focus == null)
            {
                focus = thing;
                if (words != null && thing.Secret) Hide(thing);
                // These came before the first look, so a second one has to confirm them.
                return;
            }
            if (thing.Key != focus.Key)
            {
                if (words != null)
                {
                    if ((thing.Secret || focus.Secret) && (words.Fresh.Count > 0 || !Visible())) { Hide(thing.Secret ? thing : focus); if (thing.Secret) { focus = thing; return; } }
                    Flush();
                }
                focus = thing;
                return;
            }
            focus = thing;
            if (words == null || words.Secret) return;
            words.Kept.AddRange(words.Fresh);
            words.Fresh.Clear();
            Check();
        }

        private bool Unread(long now) { return words.Checks < 8 && (focus == null || focus.Field || focus.Lines) && (!Visible() || words.Checks < 2); }

        private string Said(out int back)
        {
            var text = new StringBuilder();
            back = 0;
            foreach (Typed one in words.Kept)
                if (one.Text != "\b") text.Append(one.Text);
                else if (text.Length > 0) text.Length--;
                else back++;
            return text.ToString();
        }

        // Without spaces and signs, since a field can add its own: (030) 12.
        private static string Bare(string text)
        {
            var bare = new StringBuilder();
            foreach (char one in text) if (Char.IsLetterOrDigit(one)) bare.Append(Char.ToLowerInvariant(one));
            return bare.Length > 0 ? bare.ToString() : text.Trim();
        }

        private void Check()
        {
            words.Checks++;
            if (focus == null || focus.Secret || !focus.Field && !focus.Lines) return;
            string there = place.Text(focus);
            if (there == null) return;
            words.Checked = true;
            int back;
            string said = Said(out back), bare = Bare(said);
            if (bare.Length > 0 && Bare(there).IndexOf(bare, StringComparison.Ordinal) >= 0) words.Seen = Math.Max(words.Seen, bare.Length);
            // The field knows better than the keys whether these were capitals.
            int at = said.Length == 0 ? -1 : there.LastIndexOf(said, StringComparison.OrdinalIgnoreCase);
            words.Shown = at < 0 ? null : there.Substring(at, said.Length);
            if (!focus.Lines && there.Length > 0) words.Value = there.Length <= 300 && there.IndexOf('\n') < 0 ? there : null;
        }

        // Whether the words really showed in their field. A command line that asks for a password shows nothing.
        private bool Visible()
        {
            int back, length = Bare(Said(out back)).Length;
            if (length == 0) return words.Kept.Count == 0 || back > 0 || words.Checked;
            return words.Seen >= (focus != null && focus.Lines ? Math.Min(6, length) : Math.Max(1, Math.Min(3, length / 2)));
        }

        private void Flush()
        {
            if (words == null) return;
            if (!words.Secret && focus != null)
            {
                words.Kept.AddRange(words.Fresh);
                words.Fresh.Clear();
                if (focus.Secret) Hide(focus); else Check();
            }
            Words one = words;
            Spotted field = one.Secret ? one.Field : focus;
            int back;
            string said = Said(out back);
            bool visible = Visible();
            words = null;
            if (one.Secret) { Tell("secret", one.At, one.Window, field); Send(); return; }
            if (field != null && !field.Field && !(field.Lines && visible && one.Kept.Count > 3))
            {
                // Letters with no field for them are shortcuts. Many of them are something else.
                if (field.Plain && one.Kept.Count <= 3 && !one.Composed)
                {
                    foreach (Typed letter in one.Kept)
                    {
                        var keys = new List<string>();
                        if (letter.Shift) keys.Add("ShiftKey");
                        keys.Add(letter.Key);
                        Dictionary<string, object> press = Tell("keys", one.At, one.Window, field);
                        press["keys"] = keys;
                        press["times"] = 1;
                        Send();
                    }
                    return;
                }
                if (one.Kept.Count == 0 && !one.Composed) return;
                field = focus;
                visible = false;
            }
            else if (field != null && back > 0)
            {
                Dictionary<string, object> press = Tell("keys", one.At, one.Window, field);
                press["keys"] = new List<string> { "Back" };
                press["times"] = back;
                Send();
            }
            // Typed and taken back again.
            if (field != null && visible && said.Length == 0 && !one.Pasted && !one.Composed) return;
            bool sure = field != null && !one.Composed && (said.Length == 0 && one.Pasted || visible || !one.Checked && field.Field && !field.Lines);
            Dictionary<string, object> step = Tell("type", one.At, one.Window, field);
            step["text"] = sure ? one.Shown ?? said : null;
            if (one.Composed) step["composed"] = true;
            else if (!sure) step["unread"] = true;
            if (one.Pasted) step["pasted"] = true;
            if ((sure || one.Composed) && one.Value != null) step["value"] = one.Value;
            Send();
        }

        private static string Accented(string letter, string accent)
        {
            const string signs = "`´'^~¨\"°¸ˇ˝˛˘˙¯", marks = "\u0300\u0301\u0301\u0302\u0303\u0308\u0308\u030A\u0327\u030C\u030B\u0328\u0306\u0307\u0304";
            int which = signs.IndexOf(accent, StringComparison.Ordinal);
            if (letter == " ") return accent;
            string one = which < 0 ? "" : (letter + marks[which]).Normalize(NormalizationForm.FormC);
            return one.Length == 1 ? one : accent + letter;
        }

        // The names that the key action takes.
        private static string Name(uint key)
        {
            switch (key)
            {
                case 13: return "Return";
                case 33: return "PageUp";
                case 34: return "PageDown";
                case 44: return "PrintScreen";
                case 186: return "OemSemicolon";
                case 191: return "OemQuestion";
                case 192: return "Oemtilde";
                case 219: return "OemOpenBrackets";
                case 220: return "OemPipe";
                case 221: return "OemCloseBrackets";
                case 222: return "OemQuotes";
            }
            return ((System.Windows.Forms.Keys)key).ToString();
        }
    }

    [DllImport("user32.dll")] private static extern short GetKeyState(int key);
    [DllImport("user32.dll")] private static extern uint GetDoubleClickTime();
    [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr window);
    [DllImport("user32.dll")] private static extern bool GetWindowDisplayAffinity(IntPtr window, out uint affinity);
    [DllImport("user32.dll")] private static extern IntPtr GetKeyboardLayout(uint thread);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int ToUnicodeEx(uint key, uint scan, byte[] state, StringBuilder text, int size, uint flags, IntPtr layout);
    [DllImport("user32.dll")] private static extern bool GetGUIThreadInfo(uint thread, ref ThreadWindows info);
    [StructLayout(LayoutKind.Sequential)] private struct ThreadWindows { public int size, flags; public IntPtr active, focus, capture, menu, moving, caret; public Rect area; }
    [DllImport("kernel32.dll")] private static extern IntPtr OpenProcess(uint access, bool inherit, uint process);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);
    [DllImport("advapi32.dll")] private static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
    [DllImport("advapi32.dll")] private static extern bool GetTokenInformation(IntPtr token, int kind, out int value, int size, out int needed);

    // Windows gives this helper no input that goes to apps which run as administrator, unless it does so too.
    private static bool Elevated(uint process)
    {
        IntPtr handle = OpenProcess(0x1000, false, process), token;
        if (handle == IntPtr.Zero) return true;
        try
        {
            if (!OpenProcessToken(handle, 8, out token)) return true;
            int value, size;
            try { return GetTokenInformation(token, 20, out value, 4, out size) && value != 0; } finally { CloseHandle(token); }
        }
        finally { CloseHandle(handle); }
    }

    private static readonly AutomationProperty[] ShownParts = { AutomationElement.NameProperty, AutomationElement.HelpTextProperty, AutomationElement.AutomationIdProperty, AutomationElement.ControlTypeProperty,
        AutomationElement.BoundingRectangleProperty, AutomationElement.IsPasswordProperty, AutomationElement.ProcessIdProperty, AutomationElement.IsOffscreenProperty, AutomationElement.NativeWindowHandleProperty };

    private sealed class RealPlace : IPlace
    {
        private readonly Lesson lesson;
        private readonly Dictionary<IntPtr, long> sulking = new Dictionary<IntPtr, long>();
        private readonly bool elevated;
        private readonly CacheRequest cache = new CacheRequest { TreeScope = TreeScope.Element, AutomationElementMode = AutomationElementMode.Full };

        public RealPlace(Lesson lesson)
        {
            this.lesson = lesson;
            foreach (AutomationProperty part in ShownParts) cache.Add(part);
            elevated = Elevated((uint)Process.GetCurrentProcess().Id);
        }

        public long Now { get { return Clock.ElapsedMilliseconds; } }
        public int Twice { get { return (int)GetDoubleClickTime(); } }
        public bool Caps { get { return (GetKeyState(20) & 1) != 0; } }
        public void Pointer(out int x, out int y, out long moved) { moved = Interlocked.Read(ref lesson.Moved); x = lesson.X; y = lesson.Y; }
        public IntPtr Under(int x, int y) { return GetAncestor(WindowFromPoint(new Point(x, y)), 2); }
        public bool Exists(IntPtr window) { return IsWindow(window) && IsWindowVisible(window); }
        public IntPtr Front() { return GetForegroundWindow(); }

        public ICollection<IntPtr> Windows()
        {
            var all = new List<IntPtr>();
            EnumWindows(delegate(IntPtr window, IntPtr data) { if (IsWindowVisible(window)) all.Add(window); return true; }, IntPtr.Zero);
            return all;
        }

        public Pane Window(IntPtr window)
        {
            uint process, affinity;
            if (window == IntPtr.Zero || GetWindowThreadProcessId(window, out process) == 0) return new Pane();
            // Programs that hold secrets ask Windows to keep their window out of pictures.
            return new Pane { Id = window.ToInt64().ToString(), Process = process, Own = process == appProcess, Title = Title(window), App = AppName(process),
                Guarded = GetWindowDisplayAffinity(window, out affinity) && affinity != 0, Blind = !elevated && Elevated(process) };
        }

        // An app that does not answer is left alone for a while. The steps go on without its controls.
        private T Ask<T>(IntPtr window, Func<T> work) where T : class
        {
            long until;
            if (window == IntPtr.Zero || sulking.TryGetValue(window, out until) && Now < until || IsHungAppWindow(window) || IsSlow(window)) return null;
            T result = null;
            var thread = new Thread(delegate() { try { result = work(); } catch (Exception) { } }) { IsBackground = true };
            thread.SetApartmentState(ApartmentState.MTA);
            thread.Start();
            // The first question wakes the descriptions of a browser up, and that takes longer.
            if (thread.Join(1500)) return result;
            sulking[window] = Now + 15000;
            return null;
        }

        public Spotted At(int x, int y)
        {
            IntPtr window = Under(x, y);
            return Ask(window, delegate
            {
                using (cache.Activate()) return Describe(AutomationElement.FromPoint(new System.Windows.Point(x, y)), window, true);
            });
        }

        public Spotted Focus()
        {
            IntPtr window = GetForegroundWindow();
            return Ask(window, delegate
            {
                AutomationElement element;
                using (cache.Activate()) element = AutomationElement.FocusedElement;
                Spotted thing = element == null ? null : Describe(element, window, false);
                if (thing != null && !thing.Secret && Starred(window)) { thing.Secret = true; thing.Told["secret"] = true; }
                return thing;
            });
        }

        // The old way in which Windows marks a password field, for apps that describe it wrongly.
        private static bool Starred(IntPtr window)
        {
            uint process;
            var info = new ThreadWindows { size = Marshal.SizeOf(typeof(ThreadWindows)) };
            if (!GetGUIThreadInfo(GetWindowThreadProcessId(window, out process), ref info) || info.focus == IntPtr.Zero) return false;
            var name = new StringBuilder(64);
            GetClassName(info.focus, name, name.Capacity);
            return name.ToString().IndexOf("edit", StringComparison.OrdinalIgnoreCase) >= 0 && (GetWindowLong(info.focus, -16) & 0x20) != 0;
        }

        private static string Short(string text, int most) { text = (text ?? "").Trim(); return text.Length > most ? text.Substring(0, most) : text; }

        private static string KindOf(ControlType type)
        {
            string kind;
            if (Kinds.TryGetValue(type, out kind)) return kind;
            kind = type.ProgrammaticName;
            return kind.Substring(kind.IndexOf('.') + 1).ToLowerInvariant();
        }

        private static Rectangle AreaOf(System.Windows.Rect area)
        {
            return area.IsEmpty || Double.IsInfinity(area.Width) || Double.IsInfinity(area.X) ? Rectangle.Empty : new Rectangle((int)area.X, (int)area.Y, (int)area.Width, (int)area.Height);
        }

        public Spotted Describe(AutomationElement element, IntPtr window, bool climb)
        {
            TreeWalker walker = TreeWalker.ControlViewWalker;
            AutomationElement first = element;
            string words = Short(element.Cached.Name, 200);
            // Text and icons sit inside the button that a click actually presses.
            for (int depth = 0; climb && element != null && depth < 4; depth++)
            {
                ControlType type = element.Cached.ControlType;
                string kind;
                if (element.Cached.IsPassword || Kinds.TryGetValue(type, out kind) && kind != "image") break;
                element = walker.GetParent(element, cache);
            }
            // A word of a page is more than the page it is on.
            if (element == null || element != first && element.Cached.ControlType == ControlType.Document) element = first;
            AutomationElement.AutomationElementInformation info = element.Cached;
            Rectangle area = AreaOf(info.BoundingRectangle);
            string called = Short(info.Name, 200), sort = KindOf(info.ControlType);
            // Some apps give the number of the window here, and that is another one each time.
            string id = info.AutomationId == info.NativeWindowHandle.ToString() ? "" : Short(info.AutomationId, 200);
            var told = new Dictionary<string, object> { { "name", called }, { "hint", Short(info.HelpText, 200) }, { "id", id }, { "kind", sort },
                { "x", area.X }, { "y", area.Y }, { "width", area.Width }, { "height", area.Height } };
            var thing = new Spotted { Told = told, Area = area, Element = element, Secret = info.IsPassword, Place = window + " " + called + " " + area, Key = window + " " + String.Join(".", element.GetRuntimeId()) };
            if (element != first && words.Length > 0 && words != called && !thing.Secret) told["text"] = words;
            if (thing.Secret) told["secret"] = true;
            else
            {
                object value, text;
                bool hasValue = element.TryGetCurrentPattern(ValuePattern.Pattern, out value), hasText = element.TryGetCurrentPattern(TextPattern.Pattern, out text);
                bool fixedText = hasValue && ((ValuePattern)value).Current.IsReadOnly;
                if (!hasValue && hasText)
                {
                    object said = ((TextPattern)text).DocumentRange.GetAttributeValue(TextPattern.IsReadOnlyAttribute);
                    fixedText = said is bool && (bool)said;
                }
                thing.Lines = hasText && info.ControlType != ControlType.Edit && info.ControlType != ControlType.ComboBox;
                thing.Field = !fixedText && (info.ControlType == ControlType.Edit || info.ControlType == ControlType.Document || info.ControlType == ControlType.ComboBox && hasValue || hasText);
                thing.Plain = !thing.Field && (Kinds.ContainsKey(info.ControlType) || info.ControlType == ControlType.List || info.ControlType == ControlType.Tree || info.ControlType == ControlType.DataGrid || info.ControlType == ControlType.Menu);
                Dictionary<string, object> state = StateOf(element);
                thing.States = state.Count > 0;
                foreach (KeyValuePair<string, object> one in state) told[one.Key] = one.Value;
            }
            if (climb) Around(element, told, area);
            return thing;
        }

        private static Dictionary<string, object> StateOf(AutomationElement element)
        {
            var state = new Dictionary<string, object>();
            object pattern;
            ControlType type = element.Current.ControlType;
            if (element.Current.IsPassword) return state;
            if (element.TryGetCurrentPattern(TogglePattern.Pattern, out pattern)) state["on"] = ((TogglePattern)pattern).Current.ToggleState == ToggleState.On;
            else if (element.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pattern)) state["on"] = ((SelectionItemPattern)pattern).Current.IsSelected;
            if (element.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out pattern))
            {
                ExpandCollapseState now = ((ExpandCollapsePattern)pattern).Current.ExpandCollapseState;
                if (now != ExpandCollapseState.LeafNode) state["open"] = now != ExpandCollapseState.Collapsed;
            }
            if (type == ControlType.Slider || type == ControlType.Spinner)
            {
                if (!element.TryGetCurrentPattern(RangeValuePattern.Pattern, out pattern)) return state;
                RangeValuePattern.RangeValuePatternInformation range = ((RangeValuePattern)pattern).Current;
                state["value"] = range.Value;
                state["min"] = range.Minimum;
                state["max"] = range.Maximum;
            }
            else if (type == ControlType.ComboBox)
            {
                string chosen = null;
                if (element.TryGetCurrentPattern(ValuePattern.Pattern, out pattern)) chosen = ((ValuePattern)pattern).Current.Value;
                else if (element.TryGetCurrentPattern(SelectionPattern.Pattern, out pattern)) foreach (AutomationElement one in ((SelectionPattern)pattern).Current.GetSelection()) chosen = one.Current.Name;
                if (chosen != null) state["value"] = Short(chosen, 200);
            }
            return state;
        }

        // What tells this control from others like it: its row, what stands beside it, and what it lies in.
        private void Around(AutomationElement element, Dictionary<string, object> told, Rectangle area)
        {
            TreeWalker walker = TreeWalker.ControlViewWalker;
            long began = Clock.ElapsedMilliseconds;
            var inside = new List<object>();
            AutomationElement root = AutomationElement.RootElement, parent = null;
            try
            {
                AutomationElement part = element;
                for (int depth = 0; part != null && depth < 14 && Clock.ElapsedMilliseconds - began < 500; depth++)
                {
                    AutomationElement.AutomationElementInformation info = part.Cached;
                    ControlType type = info.ControlType;
                    if (!told.ContainsKey("row") && (type == ControlType.DataItem || type == ControlType.ListItem || type == ControlType.TreeItem)) told["row"] = Row(part, walker);
                    string name = Short(info.Name, 100);
                    if (depth > 0 && name.Length > 0 && type != ControlType.Text && type != ControlType.Image && inside.Count < 4)
                        inside.Add(new Dictionary<string, object> { { "name", name }, { "kind", KindOf(type) } });
                    part = walker.GetParent(part, cache);
                    if (depth == 0) parent = part;
                    if (part != null && part == root) break;
                }
            }
            catch (ElementNotAvailableException) { }
            told["inside"] = inside;
            var near = new List<KeyValuePair<double, object>>();
            for (int level = 0; level < 2 && parent != null && parent != root && near.Count < 2 && Clock.ElapsedMilliseconds - began < 700; level++)
            {
                AutomationElementCollection beside;
                using (cache.Activate()) beside = parent.FindAll(TreeScope.Children, Condition.TrueCondition);
                for (int i = 0; i < beside.Count && i < 300; i++)
                {
                    AutomationElement.AutomationElementInformation info = beside[i].Cached;
                    string name = Short(info.Name, 100);
                    Rectangle there = AreaOf(info.BoundingRectangle);
                    if (name.Length == 0 || there.Width < 1 || there.Height < 1 || info.IsOffscreen && !element.Cached.IsOffscreen || there.IntersectsWith(area)) continue;
                    int across = Math.Max(there.X - area.Right, area.X - there.Right), along = Math.Max(there.Y - area.Bottom, area.Y - there.Bottom);
                    string side = across >= along ? there.X >= area.Right ? "right" : "left" : there.Y >= area.Bottom ? "below" : "above";
                    // Labels stand before or over what they name.
                    double far = Math.Max(0, across) + Math.Max(0, along) + (side == "right" || side == "below" ? 12 : 0) + (info.ControlType == ControlType.Text ? 0 : 8);
                    near.Add(new KeyValuePair<double, object>(far, new Dictionary<string, object> { { "name", name }, { "kind", KindOf(info.ControlType) }, { "side", side } }));
                }
                parent = walker.GetParent(parent, cache);
            }
            near.Sort(delegate(KeyValuePair<double, object> a, KeyValuePair<double, object> b) { return a.Key.CompareTo(b.Key); });
            var best = new List<object>();
            for (int i = 0; i < near.Count && i < 4; i++) best.Add(near[i].Value);
            told["near"] = best;
        }

        private Dictionary<string, object> Row(AutomationElement row, TreeWalker walker)
        {
            var told = new Dictionary<string, object> { { "name", Short(row.Cached.Name, 200) } };
            int number = 1;
            AutomationElement before = row;
            while (number <= 30 && (before = walker.GetPreviousSibling(before, cache)) != null) if (before.Cached.ControlType == row.Cached.ControlType) number++;
            if (number <= 30) told["number"] = number;
            var cells = new List<string>();
            for (int turn = 0; turn < 2 && cells.Count == 0; turn++)
            {
                AutomationElementCollection parts;
                using (cache.Activate()) parts = turn == 0 ? row.FindAll(TreeScope.Children, Condition.TrueCondition) : row.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Text));
                foreach (AutomationElement part in parts)
                {
                    string name = part.Cached.IsPassword ? "" : Short(part.Cached.Name, 100);
                    if (name.Length > 0 && cells.Count < 12) cells.Add(name);
                }
            }
            told["cells"] = cells;
            return told;
        }

        public string Text(Spotted thing)
        {
            return Ask(GetForegroundWindow(), delegate
            {
                AutomationElement element = thing.Element;
                if (element.Current.IsPassword) return null;
                object pattern;
                string text = element.TryGetCurrentPattern(ValuePattern.Pattern, out pattern) ? ((ValuePattern)pattern).Current.Value : null;
                // The value of a page is its address.
                if (thing.Lines) text = null;
                if (!String.IsNullOrEmpty(text) || !element.TryGetCurrentPattern(TextPattern.Pattern, out pattern)) return text;
                var seen = new StringBuilder();
                foreach (System.Windows.Automation.Text.TextPatternRange range in ((TextPattern)pattern).GetVisibleRanges())
                {
                    if (seen.Length > 20000) break;
                    seen.Append(range.GetText(20000));
                }
                return seen.ToString();
            });
        }

        public Dictionary<string, object> State(Spotted thing)
        {
            // The window can be another one by now, so the element itself is asked.
            return Ask(GetForegroundWindow(), delegate { return StateOf(thing.Element); });
        }

        public bool Moved()
        {
            foreach (Raw raw in lesson.Came)
                if (raw.Kind == Came.Front || raw.Kind == Came.Mouse && raw.Message != 0x20A && raw.Message != 0x20E || raw.Kind == Came.Key && !raw.Up && raw.Key < 48 && raw.Key != 32 && raw.Key != 8 && (raw.Key < 16 || raw.Key > 20)) return true;
            return false;
        }

        private static IntPtr Layout(IntPtr window) { uint process; return GetKeyboardLayout(GetWindowThreadProcessId(window, out process)); }

        public string Letter(Raw raw, bool shift, bool other, bool caps, out bool dead)
        {
            dead = false;
            // Signs that a program sends as they are, such as the emoji panel of Windows.
            if (raw.Key == 0xE7) return ((char)raw.Scan).ToString();
            var state = new byte[256];
            if (shift) state[16] = 0x80;
            if (other) state[17] = state[18] = 0x80;
            if (caps) state[20] = 1;
            var text = new StringBuilder(8);
            // 4: this must not use up an accent that the user is about to put on a letter.
            int length = ToUnicodeEx(raw.Key, raw.Scan, state, text, text.Capacity, 4, Layout(raw.Front));
            dead = length < 0;
            return length == 0 ? null : dead ? text.ToString(0, 1) : text.ToString(0, Math.Min(length, text.Length));
        }

        // Chinese, Japanese, and Korean: the keys are not yet the words.
        public bool Composes(IntPtr window)
        {
            int language = (int)(Layout(window).ToInt64() & 0x3FF);
            return language == 4 || language == 0x11 || language == 0x12;
        }
    }

    // A pretend desktop for the checks: no hook, no real window, and a clock that only the checks move.
    private sealed class PretendPlace : IPlace
    {
        private readonly Dictionary<string, Dictionary<string, object>> things = new Dictionary<string, Dictionary<string, object>>();
        private readonly Dictionary<string, Dictionary<string, object>> windows = new Dictionary<string, Dictionary<string, object>>();
        private readonly List<Dictionary<string, object>> changes = new List<Dictionary<string, object>>();
        public readonly List<Dictionary<string, object>> Input = new List<Dictionary<string, object>>();
        public int Next;
        public long Clocked;
        private readonly int slow;
        private string focus;
        private int x, y;
        private long moved;

        public PretendPlace(Dictionary<string, object> scene)
        {
            foreach (Dictionary<string, object> one in (IEnumerable)scene["windows"]) windows[(string)one["id"]] = one;
            foreach (Dictionary<string, object> one in (IEnumerable)scene["things"]) things[(string)one["key"]] = one;
            foreach (Dictionary<string, object> one in (IEnumerable)scene["steps"]) (one.ContainsKey("focus") || one.ContainsKey("set") ? changes : Input).Add(one);
            slow = scene.ContainsKey("slow") ? Int(scene, "slow") : 0;
        }

        private static bool Is(Dictionary<string, object> one, string what) { return one.ContainsKey(what) && (bool)one[what]; }
        private static string Said(Dictionary<string, object> one, string what) { return one.ContainsKey(what) ? one[what] as string : null; }

        // What the apps did by now.
        private void Catch()
        {
            while (changes.Count > 0 && Int(changes[0], "at") <= Clocked)
            {
                Dictionary<string, object> change = changes[0];
                changes.RemoveAt(0);
                if (change.ContainsKey("focus")) { focus = Said(change, "focus"); continue; }
                string which = (string)change["set"];
                foreach (KeyValuePair<string, object> one in (Dictionary<string, object>)change["to"]) (things.ContainsKey(which) ? things : windows)[which][one.Key] = one.Value;
            }
        }

        public void Move(int toX, int toY) { x = toX; y = toY; moved = Clocked; }
        public long Now { get { return Clocked; } }
        public int Twice { get { return 500; } }
        public bool Caps { get { return false; } }
        public void Pointer(out int atX, out int atY, out long when) { atX = x; atY = y; when = moved; }
        public IntPtr Front() { return IntPtr.Zero; }
        public bool Exists(IntPtr window) { Catch(); return windows.ContainsKey(window.ToString()) && !Is(windows[window.ToString()], "gone"); }
        public bool Composes(IntPtr window) { return Is(windows[window.ToString()], "composes"); }

        public ICollection<IntPtr> Windows()
        {
            var there = new List<IntPtr>();
            foreach (KeyValuePair<string, Dictionary<string, object>> one in windows) if (!Is(one.Value, "later")) there.Add(new IntPtr(Int64.Parse(one.Key)));
            return there;
        }

        private Dictionary<string, object> Hit(int atX, int atY)
        {
            Catch();
            foreach (Dictionary<string, object> one in things.Values)
                if (!Is(one, "gone") && atX >= Int(one, "x") && atY >= Int(one, "y") && atX < Int(one, "x") + Int(one, "width") && atY < Int(one, "y") + Int(one, "height")) return one;
            return null;
        }

        public IntPtr Under(int atX, int atY) { Dictionary<string, object> hit = Hit(atX, atY); return hit == null ? IntPtr.Zero : new IntPtr(Int64.Parse((string)hit["window"])); }

        public Pane Window(IntPtr window)
        {
            Catch();
            Dictionary<string, object> one;
            return !windows.TryGetValue(window.ToString(), out one) ? new Pane() : new Pane { Id = window.ToString(), Title = (string)one["title"], App = (string)one["app"], Process = 7, Own = Is(one, "own"), Guarded = Is(one, "guarded"), Blind = Is(one, "blind") };
        }

        private static Spotted Made(Dictionary<string, object> one)
        {
            if (one == null) return null;
            string kind = (string)one["kind"];
            var told = new Dictionary<string, object> { { "name", one["name"] }, { "kind", kind } };
            if (Is(one, "secret")) told["secret"] = true;
            if (one.ContainsKey("on")) told["on"] = one["on"];
            bool field = (kind == "field" || kind == "document") && !Is(one, "fixed");
            return new Spotted { Key = (string)one["key"], Place = (string)one["name"], Secret = Is(one, "secret"), Field = field, Lines = kind == "document", Plain = !field && kind != "pane", States = one.ContainsKey("on"),
                Area = new Rectangle(Int(one, "x"), Int(one, "y"), Int(one, "width"), Int(one, "height")), Told = told };
        }

        public Spotted At(int atX, int atY) { Spotted thing = Made(Hit(atX, atY)); return thing; }
        public Spotted Focus() { Catch(); Spotted thing = focus == null ? null : Made(things[focus]); Clocked += slow; return thing; }
        public string Text(Spotted thing)
        {
            Catch();
            Dictionary<string, object> one = things[thing.Key];
            if (Is(one, "secret")) throw new InvalidOperationException("A password was read.");
            return Is(one, "gone") ? null : Said(one, "text");
        }
        public Dictionary<string, object> State(Spotted thing) { Catch(); Dictionary<string, object> one = things[thing.Key]; return Is(one, "gone") ? null : new Dictionary<string, object> { { "on", one["on"] } }; }

        public bool Moved()
        {
            for (int i = Next; i < Input.Count && Int(Input[i], "at") <= Clocked; i++)
                if (Input[i].ContainsKey("front") || Input[i].ContainsKey("mouse") && Int(Input[i], "mouse") != 0x200 || Input[i].ContainsKey("key") && !Is(Input[i], "up") && (Int(Input[i], "key") == 9 || Int(Input[i], "key") == 13)) return true;
            return false;
        }

        public string Letter(Raw raw, bool shift, bool other, bool caps, out bool dead)
        {
            dead = raw.Key == 221;
            if (dead) return "´";
            if (other) return raw.Key == 69 ? "€" : null;
            if (raw.Key == 32) return " ";
            if (raw.Key >= 48 && raw.Key <= 57) return ((char)raw.Key).ToString();
            if (raw.Key == 190) return ".";
            return raw.Key < 65 || raw.Key > 90 ? null : shift != caps ? ((char)raw.Key).ToString() : ((char)(raw.Key + 32)).ToString();
        }
    }

    // For the checks, started as "WormDiveNative.exe shown". It ends before any hook is made, so nothing of the user can get in.
    // Each line is a scene with windows, things, and steps. Or a place in a window of the check, for the real descriptions.
    private static int ShownScenes()
    {
        Console.InputEncoding = Console.OutputEncoding = new UTF8Encoding(false);
        SetProcessDpiAwarenessContext(new IntPtr(-4));
        string line;
        while ((line = Console.ReadLine()) != null)
        {
            var scene = Json.Deserialize<Dictionary<string, object>>(line.TrimStart('\uFEFF'));
            if (scene.ContainsKey("look")) { Emit(new { @event = "looked", control = ShownLook(scene) }); continue; }
            var place = new PretendPlace(scene);
            var told = new Retelling(place, delegate(Dictionary<string, object> step) { Emit(step); }, scene.ContainsKey("limit") ? Int(scene, "limit") : 900000);
            told.Begin(new IntPtr(Int64.Parse((string)scene["front"])));
            IntPtr front = new IntPtr(Int64.Parse((string)scene["front"]));
            while (place.Next < place.Input.Count)
            {
                Dictionary<string, object> one = place.Input[place.Next];
                long at = Int(one, "at");
                if (at > place.Clocked) { place.Clocked = Math.Min(at, place.Clocked + 20); told.Tick(); continue; }
                place.Next++;
                if (one.ContainsKey("front")) { front = new IntPtr(Int64.Parse((string)one["front"])); told.Step(new Raw { Kind = Came.Front, Front = front, At = at }); }
                else if (one.ContainsKey("taken")) told.Step(new Raw { Kind = Came.Taken, Front = front, At = at });
                else if (one.ContainsKey("key")) told.Step(new Raw { Kind = Came.Key, Key = (uint)Int(one, "key"), Scan = one.ContainsKey("scan") ? (uint)Int(one, "scan") : 0, Up = one.ContainsKey("up"), Held = one.ContainsKey("held") ? Int(one, "held") : 0, Front = front, At = at });
                else if (one.ContainsKey("mouse"))
                {
                    place.Move(Int(one, "x"), Int(one, "y"));
                    if (Int(one, "mouse") != 0x200) told.Step(new Raw { Kind = Came.Mouse, Message = Int(one, "mouse"), X = Int(one, "x"), Y = Int(one, "y"), Data = one.ContainsKey("data") ? unchecked((uint)(Int(one, "data") << 16)) : 0, Front = front, At = at });
                }
            }
            told.End("done");
            Emit(new { @event = "played" });
        }
        return 0;
    }

    private static object ShownLook(Dictionary<string, object> scene)
    {
        var window = new IntPtr(Convert.ToInt64((string)scene["look"]));
        var place = new RealPlace(new Lesson());
        var cache = new CacheRequest { TreeScope = TreeScope.Element, AutomationElementMode = AutomationElementMode.Full };
        foreach (AutomationProperty part in ShownParts) cache.Add(part);
        AutomationElement element;
        using (cache.Activate()) element = AutomationElement.FromHandle(window).FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.NameProperty, (string)scene["name"]));
        if (element == null) return null;
        long began = Clock.ElapsedMilliseconds;
        Spotted thing = place.Describe(element, window, true);
        Pane pane = place.Window(window);
        bool dead;
        string letter = place.Letter(new Raw { Key = 65, Scan = MapVirtualKey(65, 0), Front = window }, true, false, false, out dead);
        Spotted hit = place.At(thing.Area.X + thing.Area.Width / 2, thing.Area.Y + thing.Area.Height / 2);
        return new { app = pane.App, guarded = pane.Guarded, blind = pane.Blind, letter = letter, hit = hit == null ? null : hit.Told["name"], told = thing.Told, secret = thing.Secret, field = thing.Field, lines = thing.Lines, text = place.Text(thing), ms = Clock.ElapsedMilliseconds - began };
    }
}
