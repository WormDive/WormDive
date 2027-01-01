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
    private static readonly string[] Ways = { "press", "switch", "open", "close", "choose" };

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
        int version = Int(request, "generation");
        bool sent = false;
        object result = null;
        Exception problem = null;
        var thread = new Thread(delegate()
        {
            try { result = OperateNow(request, window, how, version, ref sent); }
            catch (Exception error) { problem = error; }
        }) { IsBackground = true };
        thread.SetApartmentState(ApartmentState.MTA);
        thread.Start();
        // A button that opens a dialog answers only when that dialog is closed again. Then it was pressed all the same.
        if (!thread.Join(3000)) return new { offered = sent, sent = sent };
        if (problem != null)
        {
            if (problem is ElementNotAvailableException || problem is ElementNotEnabledException || problem is COMException || problem is NotSupportedException) return new { offered = sent, sent = sent };
            throw new InvalidOperationException(problem.Message + (sent ? "" : " Nothing was sent."));
        }
        return result;
    }

    private static object OperateNow(Dictionary<string, object> request, IntPtr window, string how, int version, ref bool sent)
    {
        AutomationElement element = TheControl(request, window);
        if (element == null) return new { offered = false };
        object pattern;
        CheckControl(version);
        if (how == "choose") return Choose(element, (string)request["option"], version, ref sent);
        if (how == "switch")
        {
            bool on = (bool)request["on"];
            if (element.TryGetCurrentPattern(TogglePattern.Pattern, out pattern))
            {
                var toggle = (TogglePattern)pattern;
                // One that also has a middle state needs a second turn.
                for (int turns = 0; turns < 3 && (toggle.Current.ToggleState == ToggleState.On) != on; turns++) { CheckControl(version); sent = true; toggle.Toggle(); Thread.Sleep(30); }
                return new { offered = true, sent = sent, on = toggle.Current.ToggleState == ToggleState.On };
            }
            if (on && element.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pattern))
            {
                var item = (SelectionItemPattern)pattern;
                if (!item.Current.IsSelected) { sent = true; item.Select(); }
                return new { offered = true, sent = sent, on = item.Current.IsSelected };
            }
            return new { offered = false };
        }
        if (how == "open" || how == "close")
        {
            if (!element.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out pattern)) return new { offered = false };
            var part = (ExpandCollapsePattern)pattern;
            if (part.Current.ExpandCollapseState == ExpandCollapseState.LeafNode) return new { offered = false };
            bool open = part.Current.ExpandCollapseState != ExpandCollapseState.Collapsed;
            if (open != (how == "open")) { sent = true; if (how == "open") part.Expand(); else part.Collapse(); }
            return new { offered = true, sent = sent, open = part.Current.ExpandCollapseState != ExpandCollapseState.Collapsed };
        }
        if (element.TryGetCurrentPattern(InvokePattern.Pattern, out pattern)) { sent = true; ((InvokePattern)pattern).Invoke(); return new { offered = true, sent = true }; }
        if (element.TryGetCurrentPattern(TogglePattern.Pattern, out pattern)) { sent = true; ((TogglePattern)pattern).Toggle(); return new { offered = true, sent = true }; }
        if (element.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pattern)) { sent = true; ((SelectionItemPattern)pattern).Select(); return new { offered = true, sent = true }; }
        if (element.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out pattern) && ((ExpandCollapsePattern)pattern).Current.ExpandCollapseState == ExpandCollapseState.Collapsed)
        { sent = true; ((ExpandCollapsePattern)pattern).Expand(); return new { offered = true, sent = true }; }
        return new { offered = false };
    }

    private static AutomationElement TheControl(Dictionary<string, object> request, IntPtr window)
    {
        string name = (string)request["name"], id = request.ContainsKey("control") ? request["control"] as string : null;
        return name.Length == 0 && String.IsNullOrEmpty(id) ? null
            : Under(WithPopups(window), name, id, Int(request, "x") + Int(request, "width") / 2.0, Int(request, "y") + Int(request, "height") / 2.0);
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
                if (!called) called = !String.IsNullOrEmpty(id) && info.AutomationId == id;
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
    private static object Choose(AutomationElement list, string option, int version, ref bool sent)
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
                    CheckControl(version);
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
            string chosen = match.Current.Name;
            if (!match.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pattern)) return new { offered = false };
            CheckControl(version);
            sent = true;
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
            if (one.Current.ColumnCount < 1 || grid != null && one.Current.RowCount * one.Current.ColumnCount <= grid.Current.RowCount * grid.Current.ColumnCount) continue;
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
