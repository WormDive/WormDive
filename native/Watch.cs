using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Automation;

internal static partial class Desktop
{
    [DllImport("user32.dll")] private static extern bool IsHungAppWindow(IntPtr window);

    // The words in a window, also when it is behind others. For watching, so it takes no focus and needs no task.
    private static object Peek(Dictionary<string, object> request)
    {
        IntPtr window = request.ContainsKey("window") ? new IntPtr(Convert.ToInt64((string)request["window"])) : ReadableWindow();
        uint process;
        if (window == IntPtr.Zero || GetWindowThreadProcessId(window, out process) == 0) return new { gone = true };
        string title = Title(window), app = AppName(process), full = "";
        var words = new StringBuilder();
        // Also apps that are made from a browser, such as chat apps. They share its ways.
        var kind = new StringBuilder(64);
        GetClassName(window, kind, kind.Capacity);
        if (process == appProcess) return new { own = true };
        // An app that hangs would hold this up.
        bool stuck = IsHungAppWindow(window), whole = false;
        if (!stuck)
        {
            try
            {
                AutomationElement source = AutomationElement.FromHandle(window);
                // Browsers made from Chromium say here, and not in the title, that a window is private.
                AutomationElement inner = source.FindFirst(TreeScope.Children, new PropertyCondition(AutomationElement.ClassNameProperty, "BrowserRootView"));
                full = inner == null ? "" : inner.Current.Name ?? "";
                if ((bool)request["text"] && !IsSlow(window))
                {
                    string page = DocumentText(window, ControlType.Document, 60000);
                    whole = page.Length > 0;
                    if (whole) words.Append(page).Append('\n');
                    var cache = new CacheRequest { TreeScope = TreeScope.Element, AutomationElementMode = AutomationElementMode.None };
                    cache.Add(AutomationElement.NameProperty);
                    cache.Add(AutomationElement.IsOffscreenProperty);
                    cache.Add(AutomationElement.IsPasswordProperty);
                    AutomationElementCollection elements;
                    // Buttons count too: often the only sign that something is ready is a new one.
                    using (cache.Activate()) elements = source.FindAll(TreeScope.Descendants, page.Length > 0
                        ? (Condition)new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.StatusBar)
                        : new OrCondition(new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Text), new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button)));
                    foreach (AutomationElement element in elements)
                    {
                        if (words.Length > 60000) break;
                        string name = (element.Cached.Name ?? "").Trim();
                        if (name.Length > 0 && !element.Cached.IsPassword && !element.Cached.IsOffscreen) words.Append(name).Append('\n');
                    }
                    if (page.Length == 0) words.Append(DocumentText(window, ControlType.Edit, 60000));
                }
            }
            catch (ElementNotAvailableException) { stuck = true; }
            catch (InvalidOperationException) { stuck = true; }
            catch (COMException) { stuck = true; }
        }
        return new { window = window.ToInt64().ToString(), process = process, title = title, app = app, full = full, stuck = stuck, page = whole, web = kind.ToString().StartsWith("Chrome_WidgetWin", StringComparison.Ordinal), text = words.ToString() };
    }
}
