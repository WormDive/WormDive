using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;

// Uses a control the way a screen reader does: the app is asked to press, switch, open, or choose it. No mouse, no cursor, and nothing
// that lies over it can get in the way. Apps that do not offer this say so, and then the mouse has to do it.
internal static partial class Desktop
{
    private static readonly string[] Ways = { "press", "switch", "open", "close", "choose", "write" };
    // Work in a window behind the one of the user has nothing to do with the mouse and the keyboard, so it goes on while they are used.
    private const int Behind = -7;

    private static int VersionOf(Dictionary<string, object> request, IntPtr window)
    {
        if (!request.ContainsKey("beside") || !(bool)request["beside"]) return Int(request, "generation");
        CheckBehind(window);
        return Behind;
    }

    // Nobody wants things to change under their hands.
    private static void CheckBehind(IntPtr window)
    {
        long last = Interlocked.Read(ref lastHumanInput);
        if (GetAncestor(GetForegroundWindow(), 3) == GetAncestor(window, 3) && last != long.MinValue && DateTime.UtcNow.Ticks - last < 20 * TimeSpan.TicksPerSecond)
            throw new InvalidOperationException("The user is working in this window right now.");
    }

    private static object Operate(Dictionary<string, object> request)
    {
        string how = (string)request["how"];
        if (Array.IndexOf(Ways, how) < 0) throw new InvalidOperationException("There is no such way to use a control.");
        IntPtr window = request.ContainsKey("window") ? new IntPtr(Convert.ToInt64((string)request["window"])) : ReadableWindow();
        uint process;
        if (GetWindowThreadProcessId(window, out process) == 0 || process == appProcess) return new { offered = false };
        if (request.ContainsKey("foreground") && (string)request["foreground"] != window.ToInt64().ToString())
            throw new InvalidOperationException("The window changed. Nothing was sent.");
        if (IsSlow(window) || IsHungAppWindow(window)) return new { offered = false };
        int version = VersionOf(request, window);
        var once = new Once();
        object result = null;
        Exception problem = null;
        var thread = new Thread(delegate()
        {
            try { result = OperateNow(request, window, how, version, once); }
            catch (Exception error) { problem = error; }
        }) { IsBackground = true };
        thread.SetApartmentState(ApartmentState.MTA);
        thread.Start();
        // A button that opens a dialog answers only when that dialog is closed again. Then it was pressed all the same.
        // One that was not pressed by now never will be, because somebody else presses it then.
        if (!thread.Join(3000)) { bool sent = !once.GiveUp(); return new { offered = sent, sent = sent }; }
        if (problem is OperationCanceledException) throw new InvalidOperationException(problem.Message + (once.Sent ? "" : " Nothing was sent."));
        // Whatever else an app answers, it did not let anybody do it this way.
        if (problem != null) return new { offered = once.Sent, sent = once.Sent, failed = true };
        return result;
    }

    // Whether something was sent to the app. After giving up, nothing is.
    private sealed class Once
    {
        private int state;
        public bool Sent { get { return Thread.VolatileRead(ref state) == 1; } }
        public void Send() { if (Interlocked.CompareExchange(ref state, 1, 0) == 2) throw new OperationCanceledException("It took too long."); }
        public bool GiveUp() { return Interlocked.CompareExchange(ref state, 2, 0) != 1; }
        public void Check(int version)
        {
            if (Thread.VolatileRead(ref state) == 2) throw new OperationCanceledException("It took too long.");
            try { CheckControl(version); } catch (InvalidOperationException error) { throw new OperationCanceledException(error.Message); }
        }
    }

    private static object OperateNow(Dictionary<string, object> request, IntPtr window, string how, int version, Once once)
    {
        once.Check(version);
        AutomationElement element = TheControl(request, window);
        if (element == null) return new { offered = false };
        object pattern;
        once.Check(version);
        if (how == "choose") return Choose(element, (string)request["option"], version, once);
        if (how == "switch")
        {
            bool on = (bool)request["on"];
            if (element.TryGetCurrentPattern(TogglePattern.Pattern, out pattern))
            {
                var toggle = (TogglePattern)pattern;
                // One that also has a middle state needs a second turn.
                for (int turns = 0; turns < 3; turns++)
                {
                    ToggleState before = toggle.Current.ToggleState;
                    if ((before == ToggleState.On) == on) break;
                    once.Check(version);
                    once.Send();
                    toggle.Toggle();
                    // Some apps say it a moment later. Another turn before that would undo this one.
                    for (long until = Clock.ElapsedMilliseconds + 800; toggle.Current.ToggleState == before && Clock.ElapsedMilliseconds < until;) Thread.Sleep(20);
                    if (toggle.Current.ToggleState == before) break;
                }
                return new { offered = true, sent = once.Sent, on = toggle.Current.ToggleState == ToggleState.On };
            }
            if (on && element.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pattern))
            {
                var item = (SelectionItemPattern)pattern;
                if (!item.Current.IsSelected) { once.Send(); item.Select(); }
                return new { offered = true, sent = once.Sent, on = item.Current.IsSelected };
            }
            return new { offered = false };
        }
        if (how == "write")
        {
            if (!element.TryGetCurrentPattern(ValuePattern.Pattern, out pattern)) return new { offered = false };
            var field = (ValuePattern)pattern;
            if (field.Current.IsReadOnly) return new { offered = false };
            string before = field.Current.Value ?? "", text = (string)request["text"];
            if (request.ContainsKey("add") && (bool)request["add"]) text = before + text;
            once.Check(version);
            once.Send();
            field.SetValue(text);
            string now = null;
            for (long until = Clock.ElapsedMilliseconds + 800; Clock.ElapsedMilliseconds < until; Thread.Sleep(30)) { now = field.Current.Value ?? ""; if (Plain(now) == Plain(text)) break; }
            return new { offered = true, sent = true, there = Plain(now) == Plain(text), had = before.Length > 2000 ? null : before };
        }
        if (how == "open" || how == "close")
        {
            if (!element.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out pattern)) return new { offered = false };
            var part = (ExpandCollapsePattern)pattern;
            if (part.Current.ExpandCollapseState == ExpandCollapseState.LeafNode) return new { offered = false };
            bool open = part.Current.ExpandCollapseState != ExpandCollapseState.Collapsed;
            if (open != (how == "open")) { once.Send(); if (how == "open") part.Expand(); else part.Collapse(); }
            return new { offered = true, sent = once.Sent, open = part.Current.ExpandCollapseState != ExpandCollapseState.Collapsed };
        }
        if (element.TryGetCurrentPattern(InvokePattern.Pattern, out pattern)) { once.Send(); ((InvokePattern)pattern).Invoke(); return new { offered = true, sent = true }; }
        if (element.TryGetCurrentPattern(TogglePattern.Pattern, out pattern)) { once.Send(); ((TogglePattern)pattern).Toggle(); return new { offered = true, sent = true }; }
        if (element.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pattern)) { once.Send(); ((SelectionItemPattern)pattern).Select(); return new { offered = true, sent = true }; }
        if (element.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out pattern) && ((ExpandCollapsePattern)pattern).Current.ExpandCollapseState == ExpandCollapseState.Collapsed)
        { once.Send(); ((ExpandCollapsePattern)pattern).Expand(); return new { offered = true, sent = true }; }
        return new { offered = false };
    }

    private static string Plain(string text) { return text.Replace("\r\n", "\n").Replace('\r', '\n').TrimEnd('\n'); }

    // Starts an app behind the window that the user works in. What comes to the front anyway is put behind it again.
    private static object LaunchBehind(Dictionary<string, object> request)
    {
        string id = (string)request["app"];
        lock (installed) if (!installed.Contains(id) || id.IndexOf('"') >= 0) throw new InvalidOperationException("That app is not installed.");
        IntPtr front = GetForegroundWindow();
        var had = new HashSet<IntPtr>(OpenNow());
        using (System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("explorer.exe", "\"shell:AppsFolder\\" + id + "\"") { UseShellExecute = false })) { }
        IntPtr came = IntPtr.Zero;
        long still = 0;
        for (long until = Clock.ElapsedMilliseconds + 12000; Clock.ElapsedMilliseconds < until; Thread.Sleep(60))
        {
            IntPtr now = GetForegroundWindow();
            uint process;
            foreach (IntPtr window in OpenNow()) if (!had.Contains(window)) { if (came != window) still = Clock.ElapsedMilliseconds; came = window; break; }
            // An app that is open already shows the window that it has.
            if (came == IntPtr.Zero && now != front && now != IntPtr.Zero && Controllable(now, out process) && until - Clock.ElapsedMilliseconds < 11000) { came = now; still = Clock.ElapsedMilliseconds; }
            if (came == IntPtr.Zero) continue;
            if (now == came && front != IntPtr.Zero)
            {
                ReleaseForegroundLock();
                SetForegroundWindow(front);
                // Not above, not active, same place and size
                SetWindowPos(came, new IntPtr(1), 0, 0, 0, 0, 0x13);
            }
            // Some come to the front a moment after they are there.
            if (Clock.ElapsedMilliseconds - still > 1200) break;
        }
        return came == IntPtr.Zero ? null : new { window = came.ToInt64().ToString(), title = Title(came) };
    }

    private static List<IntPtr> OpenNow()
    {
        var open = new List<IntPtr>();
        EnumWindows(delegate(IntPtr window, IntPtr data) { uint process; if (Controllable(window, out process) && GetAncestor(window, 3) == window) open.Add(window); return true; }, IntPtr.Zero);
        return open;
    }

    private static AutomationElement TheControl(Dictionary<string, object> request, IntPtr window)
    {
        string name = (string)request["name"], id = request.ContainsKey("control") ? request["control"] as string : null;
        if (Int(request, "width") == 0 && Int(request, "height") == 0) return Named(window, name, id);
        return name.Length == 0 && String.IsNullOrEmpty(id) ? null
            : Under(WithPopups(window), name, id, Int(request, "x") + Int(request, "width") / 2.0, Int(request, "y") + Int(request, "height") / 2.0);
    }

    // In a minimized window nothing has a place. Then only a name that is there once is clear, or one with the same id.
    private static AutomationElement Named(IntPtr window, string name, string id)
    {
        if (name.Length == 0) return null;
        AutomationElement only = null;
        int count = 0;
        foreach (AutomationElement part in AutomationElement.FromHandle(window).FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.NameProperty, name, PropertyConditionFlags.IgnoreCase)))
        {
            AutomationElement.AutomationElementInformation info = part.Current;
            if (!info.IsEnabled || info.IsPassword || info.ControlType == ControlType.Text || info.ControlType == ControlType.Image) continue;
            if (!String.IsNullOrEmpty(id) && info.AutomationId == id) return part;
            only = part;
            count++;
        }
        return count == 1 ? only : null;
    }

    // Goes down to that place from the window, through what lies around it. A search through everything takes seconds in a window with a long table.
    private static AutomationElement Under(List<IntPtr> roots, string name, string id, double x, double y)
    {
        var cache = new CacheRequest { TreeScope = TreeScope.Element, AutomationElementMode = AutomationElementMode.Full };
        foreach (AutomationProperty property in new[] { AutomationElement.NameProperty, AutomationElement.HelpTextProperty, AutomationElement.AutomationIdProperty, AutomationElement.ControlTypeProperty,
            AutomationElement.BoundingRectangleProperty, AutomationElement.IsEnabledProperty, AutomationElement.IsPasswordProperty }) cache.Add(property);
        var next = new Queue<AutomationElement>();
        foreach (IntPtr root in roots) next.Enqueue(AutomationElement.FromHandle(root));
        AutomationElement found = null;
        double best = Double.MaxValue;
        for (int looked = 0; next.Count > 0 && looked < 60; looked++)
        {
            AutomationElementCollection parts;
            try { using (cache.Activate()) parts = next.Dequeue().FindAll(TreeScope.Children, Condition.TrueCondition); }
            catch (ElementNotAvailableException) { continue; }
            foreach (AutomationElement part in parts)
            {
                AutomationElement.AutomationElementInformation info = part.Cached;
                System.Windows.Rect area = info.BoundingRectangle;
                if (area.IsEmpty || Double.IsInfinity(area.Width) || x < area.X - 3 || x > area.Right + 3 || y < area.Y - 3 || y > area.Bottom + 3) continue;
                next.Enqueue(part);
                bool called = name.Length > 0 ? String.Equals((info.Name ?? "").Trim(), name, StringComparison.OrdinalIgnoreCase) || String.Equals((info.HelpText ?? "").Trim(), name, StringComparison.OrdinalIgnoreCase) : false;
                // Names are cut off at 160 characters. Something else can have taken over the id, as when Next becomes Install, so that counts only where nothing has a name.
                if (!called && name.Length == 160) called = (info.Name ?? "").Trim().StartsWith(name, StringComparison.OrdinalIgnoreCase);
                if (!called) called = !String.IsNullOrEmpty(id) && info.AutomationId == id && (name.Length == 0 || (info.Name ?? "").Trim().Length == 0);
                double size = area.Width * area.Height;
                if (!called || !info.IsEnabled || info.IsPassword || info.ControlType == ControlType.Text || info.ControlType == ControlType.Image || size >= best) continue;
                best = size;
                found = part;
            }
        }
        return found;
    }

    private static readonly Condition Entries = new OrCondition(new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ListItem),
        new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuItem), new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.TreeItem),
        new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.RadioButton), new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.TabItem));

    // An entry of a dropdown or list, also one that is not in view. What is there is told when none fits.
    private static object Choose(AutomationElement list, string option, int version, Once once)
    {
        object pattern;
        ExpandCollapsePattern part = list.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out pattern) ? (ExpandCollapsePattern)pattern : null;
        bool opened = false;
        AutomationElement match = null;
        var names = new List<string>();
        try
        {
            for (int turn = 0; turn < 2 && match == null; turn++)
            {
                if (turn == 1)
                {
                    // Many apps make the entries only when the list opens.
                    if (part == null || part.Current.ExpandCollapseState != ExpandCollapseState.Collapsed) break;
                    once.Check(version);
                    part.Expand();
                    opened = true;
                }
                for (int tries = 0; tries < (turn == 0 ? 1 : 12) && match == null; tries++)
                {
                    if (tries > 0) Thread.Sleep(50);
                    names.Clear();
                    AutomationElement starts = null;
                    int like = 0;
                    foreach (AutomationElement entry in list.FindAll(TreeScope.Descendants, Entries))
                    {
                        string name = (entry.Current.Name ?? "").Trim();
                        if (name.Length == 0) continue;
                        if (names.Count < 200) names.Add(name);
                        if (String.Equals(name, option, StringComparison.OrdinalIgnoreCase)) { match = entry; break; }
                        if (name.StartsWith(option, StringComparison.OrdinalIgnoreCase)) { starts = entry; like++; }
                    }
                    if (match == null && like == 1) match = starts;
                    if (names.Count > 0 && match == null) break;
                }
            }
            if (match == null) return new { offered = names.Count > 0, sent = false, options = names };
            string chosen = (match.Current.Name ?? "").Trim();
            // “Remove” can be “Remove permanently” here. Somebody has to look at the whole name before it is chosen.
            if (!String.Equals(chosen, option, StringComparison.OrdinalIgnoreCase)) return new { offered = true, sent = false, like = chosen };
            if (!match.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pattern)) return new { offered = false };
            once.Check(version);
            once.Send();
            ((SelectionItemPattern)pattern).Select();
            bool on = ((SelectionItemPattern)pattern).Current.IsSelected;
            return new { offered = true, sent = true, chosen = chosen, on = on };
        }
        finally
        {
            if (opened) try { part.Collapse(); } catch (Exception) { }
        }
    }

    // All rows of a table or list with columns, also those that are not in view, without scrolling.
    private static object Table(Dictionary<string, object> request)
    {
        IntPtr window = request.ContainsKey("window") ? new IntPtr(Convert.ToInt64((string)request["window"])) : ReadableWindow();
        uint process;
        if (GetWindowThreadProcessId(window, out process) == 0 || process == appProcess || IsSlow(window)) return null;
        int from = Int(request, "from");
        AutomationElement best = null;
        GridPattern grid = null;
        foreach (AutomationElement element in AutomationElement.FromHandle(window).FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.IsGridPatternAvailableProperty, true)))
        {
            object pattern;
            if (!request.ContainsKey("window") && element.Current.IsOffscreen || !element.TryGetCurrentPattern(GridPattern.Pattern, out pattern)) continue;
            var one = (GridPattern)pattern;
            if (one.Current.ColumnCount < 1 || grid != null && (long)one.Current.RowCount * one.Current.ColumnCount <= (long)grid.Current.RowCount * grid.Current.ColumnCount) continue;
            grid = one;
            best = element;
        }
        if (grid == null) return null;
        int rows = grid.Current.RowCount, columns = Math.Min(40, grid.Current.ColumnCount);
        var heads = new List<string>();
        object table;
        if (best.TryGetCurrentPattern(TablePattern.Pattern, out table))
            try { foreach (AutomationElement head in ((TablePattern)table).Current.GetColumnHeaders()) if (heads.Count < 40) heads.Add((head.Current.Name ?? "").Trim()); } catch (Exception) { }
        var lines = new List<List<string>>();
        long began = Clock.ElapsedMilliseconds;
        int size = 0, row = from;
        for (; row < rows && size < 12000 && lines.Count < 500 && Clock.ElapsedMilliseconds - began < 4000; row++)
        {
            var line = new List<string>();
            for (int column = 0; column < columns; column++)
            {
                string text = "";
                try
                {
                    AutomationElement cell = grid.GetItem(row, column);
                    object value;
                    text = cell == null || cell.Current.IsPassword ? "" : cell.TryGetCurrentPattern(ValuePattern.Pattern, out value) ? ((ValuePattern)value).Current.Value : cell.Current.Name;
                }
                catch (Exception) { }
                text = (text ?? "").Trim();
                if (text.Length > 200) text = text.Substring(0, 200);
                size += text.Length + 1;
                line.Add(text);
            }
            lines.Add(line);
        }
        return new { name = (best.Current.Name ?? "").Trim(), rows = rows, columns = heads, lines = lines, next = row < rows ? (object)row : null };
    }
}
