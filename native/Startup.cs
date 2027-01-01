using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Security;
using Microsoft.Win32;

// What starts with Windows. It is switched on and off in the way of the Task Manager: the entry itself stays as it is, and a mark
// beside it says whether Windows may start it. So the Task Manager and the Settings show the same, and everything can be put back.
internal sealed class Startup
{
    private const string Run = @"Software\Microsoft\Windows\CurrentVersion\Run", OldRun = @"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run",
        Said = @"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\",
        Store = @"Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\SystemAppData";
    // These only start something else, so their own name says nothing.
    private static readonly HashSet<string> Hosts = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { "rundll32", "cmd", "powershell", "pwsh", "wscript", "cscript", "explorer", "mshta", "conhost", "java", "javaw", "python", "pythonw", "node", "update" };

    private sealed class Entry { public string Id, Name, Label, File, Family, Mark; public bool On, Shared, Managed; public RegistryKey Root; }

    // user and machine: the two halves of the registry. mine and everyones: the two Startup folders. A test gives others.
    private readonly RegistryKey user, machine;
    private readonly string mine, everyones;
    public Startup(RegistryKey user, RegistryKey machine, string mine, string everyones) { this.user = user; this.machine = machine; this.mine = mine; this.everyones = everyones; }

    public static object Do(Dictionary<string, object> request)
    {
        return new Startup(Registry.CurrentUser, Registry.LocalMachine, Environment.GetFolderPath(Environment.SpecialFolder.Startup), Environment.GetFolderPath(Environment.SpecialFolder.CommonStartup)).Answer(request);
    }

    public object Answer(Dictionary<string, object> request)
    {
        if (request.ContainsKey("set")) return Set((string)request["set"], (bool)request["on"]);
        if (request.ContainsKey("add")) return Add((string)request["add"], (string)request["name"]);
        var list = new List<object>();
        foreach (Entry one in Entries()) list.Add(new { id = one.Id, name = one.Name, label = one.Label, file = one.File, family = one.Family, on = one.On, shared = one.Shared, managed = one.Managed });
        return list;
    }

    private List<Entry> Entries()
    {
        var all = new List<Entry>();
        foreach (bool shared in new[] { false, true })
        {
            RegistryKey root = shared ? machine : user;
            // Programs for older versions of Windows have a place of their own.
            foreach (string[] place in new[] { new[] { Run, "Run" }, new[] { OldRun, "Run32" } })
                using (RegistryKey key = root.OpenSubKey(place[0]))
                    if (key != null) foreach (string name in key.GetValueNames())
                    {
                        if (name.Length == 0) continue;
                        var one = new Entry { Id = (shared ? "all" : "own") + "|" + place[1] + "|" + name, Name = name, Mark = Said + place[1], Root = root, Shared = shared };
                        Describe(one, key.GetValue(name) as string);
                        all.Add(one);
                    }
            string folder = shared ? everyones : mine;
            if (!String.IsNullOrEmpty(folder) && Directory.Exists(folder))
                foreach (string file in Directory.GetFiles(folder))
                {
                    string name = Path.GetFileName(file);
                    if (!name.Equals("desktop.ini", StringComparison.OrdinalIgnoreCase))
                        all.Add(new Entry { Id = (shared ? "all" : "own") + "|StartupFolder|" + name, Name = Path.GetFileNameWithoutExtension(file), Mark = Said + "StartupFolder", Root = root, Shared = shared });
                }
        }
        foreach (Entry one in all)
            using (RegistryKey said = one.Root.OpenSubKey(one.Mark)) one.On = Starts(said, ValueOf(one.Id));
        // Apps from the Store: 0 and 1 are off, 2 is on, 3 and 4 are decided by whoever manages the PC.
        using (RegistryKey store = user.OpenSubKey(Store))
            if (store != null) foreach (string family in store.GetSubKeyNames())
                try
                {
                    using (RegistryKey app = store.OpenSubKey(family))
                        foreach (string task in app.GetSubKeyNames())
                            using (RegistryKey key = app.OpenSubKey(task))
                            {
                                object state = key.GetValue("State");
                                if (!(state is int) || (int)state < 0 || (int)state > 4) continue;
                                all.Add(new Entry { Id = "store|" + family + "|" + task, Name = task, Family = family, On = (int)state == 2 || (int)state == 4, Managed = (int)state > 2 });
                            }
                }
                catch (SecurityException) { }
                catch (UnauthorizedAccessException) { }
        return all;
    }

    private static string ValueOf(string id) { return id.Substring(id.IndexOf('|', id.IndexOf('|') + 1) + 1); }

    private static bool Starts(RegistryKey said, string name)
    {
        var state = said == null ? null : said.GetValue(name) as byte[];
        return state == null || state.Length == 0 || (state[0] & 1) == 0;
    }

    // The name that the program gives itself, as the Task Manager shows it. Many entries are called something else.
    private static void Describe(Entry one, string command)
    {
        if (String.IsNullOrEmpty(command)) return;
        command = Environment.ExpandEnvironmentVariables(command.Trim());
        int end = command[0] == '"' ? command.IndexOf('"', 1) : command.IndexOf(".exe", StringComparison.OrdinalIgnoreCase) + 4;
        if (end < 4) return;
        string file = command.Substring(0, end).Trim('"'), rest = command.Substring(end);
        try
        {
            one.File = Path.GetFileNameWithoutExtension(file);
            // "Update.exe --processStart App.exe"
            var started = System.Text.RegularExpressions.Regex.Match(rest, @"--processStart[= ]+""?([^""]+?)\.exe", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
            if (started.Success) { one.File = one.Label = started.Groups[1].Value; return; }
            if (Hosts.Contains(one.File)) { one.File = null; return; }
            if (!File.Exists(file)) return;
            string title = FileVersionInfo.GetVersionInfo(file).FileDescription;
            if (!String.IsNullOrWhiteSpace(title) && title.Trim().Length <= 60) one.Label = title.Trim();
        }
        catch (ArgumentException) { }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    private object Set(string id, bool on)
    {
        // Only what is in the list right now.
        Entry one = Entries().Find(delegate(Entry item) { return item.Id == id; });
        if (one == null) throw new InvalidOperationException("That app is no longer among those that start with Windows.");
        if (one.Managed) return new { on = one.On, managed = true };
        try
        {
            if (one.Family != null)
                using (RegistryKey key = user.OpenSubKey(Store + @"\" + one.Family + @"\" + ValueOf(id), true))
                {
                    key.SetValue("State", on ? 2 : 1, RegistryValueKind.DWord);
                    if (on) key.SetValue("UserEnabledStartupOnce", 1, RegistryValueKind.DWord);
                    else key.SetValue("LastDisabledTime", (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalSeconds, RegistryValueKind.QWord);
                }
            else
                using (RegistryKey key = one.Root.CreateSubKey(one.Mark))
                {
                    // Twelve bytes: whether it is off, in the lowest bit, and since when.
                    var old = key.GetValue(ValueOf(id)) as byte[];
                    var mark = new byte[12];
                    mark[0] = (byte)((old != null && old.Length > 0 ? old[0] : 2) & ~1 | (on ? 0 : 1));
                    if (!on) BitConverter.GetBytes(DateTime.UtcNow.ToFileTimeUtc()).CopyTo(mark, 4);
                    key.SetValue(ValueOf(id), mark, RegistryValueKind.Binary);
                }
        }
        catch (UnauthorizedAccessException) { return new { on = one.On, denied = true }; }
        catch (SecurityException) { return new { on = one.On, denied = true }; }
        one = Entries().Find(delegate(Entry item) { return item.Id == id; });
        return new { on = one != null && one.On };
    }

    // An installed app that was not in the list gets a shortcut in the user's own Startup folder. The Task Manager can switch it off like any other.
    private object Add(string app, string name)
    {
        foreach (char bad in Path.GetInvalidFileNameChars()) name = name.Replace(bad, ' ');
        name = name.Trim(' ', '.');
        if (name.Length == 0 || name.Length > 100) throw new InvalidOperationException("That app has no usable name.");
        string file = Path.Combine(mine, name + ".lnk");
        if (File.Exists(file)) throw new InvalidOperationException("A shortcut of that name is already in the Startup folder.");
        IntPtr item;
        uint ignored;
        if (SHParseDisplayName(@"shell:AppsFolder\" + app, IntPtr.Zero, out item, 0, out ignored) != 0) throw new InvalidOperationException("That app is not installed.");
        try
        {
            var link = (IShellLink)new ShellLink();
            link.SetIDList(item);
            Directory.CreateDirectory(mine);
            ((IPersistFile)link).Save(file, true);
        }
        finally { Marshal.FreeCoTaskMem(item); }
        // An app of this name may have been switched off here before.
        return Set("own|StartupFolder|" + name + ".lnk", true);
    }

    [ComImport, Guid("00021401-0000-0000-C000-000000000046")] private class ShellLink { }
    // Methods that are not used keep their place, because COM finds methods by order.
    [ComImport, Guid("000214F9-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellLink { void a(); void b(); void SetIDList(IntPtr item); }
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] private static extern int SHParseDisplayName(string name, IntPtr context, out IntPtr item, uint wanted, out uint got);
}

// Which app opens a kind of file or link. Windows keeps that choice for the user, so this only reads it.
internal static class Openers
{
    public static object Of(System.Collections.IEnumerable types)
    {
        var found = new List<object>();
        foreach (string type in types)
        {
            int length = 300;
            var text = new System.Text.StringBuilder(length);
            // 0x400: nothing instead of the window that asks. 0x1000: a kind of link.
            bool known = AssocQueryString(0x400 | (type.StartsWith(".") ? 0 : 0x1000), 4, type, null, text, ref length) == 0 && text.Length > 0;
            found.Add(new { type = type, app = known ? text.ToString() : null });
        }
        return found;
    }

    // The apps that have a page of their own among the default apps of Windows 11, by the names they registered.
    public static object Registered()
    {
        var found = new List<object>();
        foreach (RegistryKey root in new[] { Registry.CurrentUser, Registry.LocalMachine })
            using (RegistryKey all = root.OpenSubKey(@"Software\RegisteredApplications"))
                if (all != null) foreach (string id in all.GetValueNames())
                {
                    string path = all.GetValue(id) as string, name = null;
                    if (String.IsNullOrEmpty(path)) continue;
                    try { using (RegistryKey about = root.OpenSubKey(path)) if (about != null) name = about.GetValue("ApplicationName") as string; }
                    catch (SecurityException) { }
                    found.Add(new { id = id, name = String.IsNullOrEmpty(name) || name.StartsWith("@") ? id : name, shared = root == Registry.LocalMachine });
                }
        return found;
    }

    [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)] private static extern int AssocQueryString(int flags, int what, string type, string extra, System.Text.StringBuilder text, ref int length);
}
