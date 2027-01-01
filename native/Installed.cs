using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Text.RegularExpressions;
using System.Threading;
using Microsoft.Win32;
using Windows.ApplicationModel;
using Windows.Foundation;
using Windows.Management.Deployment;

// The apps on this PC as Windows lists them for uninstalling: desktop programs from the registry, and apps from the Store.
internal static class Installed
{
    private const string Uninstall = @"Software\Microsoft\Windows\CurrentVersion\Uninstall";
    // Where an entry can be, by the name that its id begins with.
    private static RegistryKey Open(string place)
    {
        RegistryKey root = place == "user" ? Registry.CurrentUser : Registry.LocalMachine;
        return root.OpenSubKey(place == "pc32" ? Uninstall.Replace(@"Software\", @"Software\WOW6432Node\") : Uninstall);
    }

    private sealed class Entry
    {
        public string Id, Name, Version, Publisher, From, Folder;
        public double Size; // In MB. 0: nobody knows.
        public bool Partly, Kept;
    }

    // sizes: also measure the folders of those that do not say how much space they take.
    public static object List(bool sizes)
    {
        var clock = Stopwatch.StartNew();
        var all = new List<Entry>();
        foreach (string place in new[] { "pc", "pc32", "user" })
            using (RegistryKey key = Open(place))
                if (key != null) foreach (string name in key.GetSubKeyNames())
                    try { using (RegistryKey one = key.OpenSubKey(name)) { Entry entry = Program(place, name, one); if (entry != null) all.Add(entry); } }
                    catch (Exception) { }
        // Windows without its Store still has programs.
        try { Store(all); } catch (Exception) { }
        if (sizes) Measure(all, clock);
        var list = new List<object>();
        foreach (Entry one in all) list.Add(new { id = one.Id, name = one.Name, version = one.Version, publisher = one.Publisher, from = one.From, size = Math.Round(one.Size), partly = one.Partly, kept = one.Kept });
        return list;
    }

    private static string Text(RegistryKey key, string name) { return (Convert.ToString(key.GetValue(name)) ?? "").Trim(); }
    private static bool On(RegistryKey key, string name) { object value = key.GetValue(name); return value is int && (int)value == 1; }

    private static Entry Program(string place, string name, RegistryKey key)
    {
        // Parts and updates of other programs are hidden in Windows Settings as well.
        string called = Text(key, "DisplayName");
        if (called.Length == 0 || On(key, "SystemComponent") || Text(key, "ParentKeyName").Length > 0 || Regex.IsMatch(Text(key, "ReleaseType"), "Update|Hotfix", RegexOptions.IgnoreCase)) return null;
        string command = Text(key, "UninstallString");
        // "steam://uninstall/10" says which launcher it belongs to.
        Match through = Regex.Match(command, @"\b([a-z][\w.+-]{2,30})://", RegexOptions.IgnoreCase);
        object size = key.GetValue("EstimatedSize");
        return new Entry { Id = place + "|" + name, Name = called, Version = Text(key, "DisplayVersion"), Publisher = Text(key, "Publisher"), From = through.Success ? through.Groups[1].Value : "", Folder = Text(key, "InstallLocation").Trim('"'),
            Size = size is int ? (uint)(int)size / 1024.0 : 0, Kept = On(key, "NoRemove") || command.Length == 0 && Text(key, "QuietUninstallString").Length == 0 && !Msi(name, key) };
    }

    private static void Store(List<Entry> all)
    {
        // Many packages are only parts of Windows or of other apps. Those with an entry in the Start menu are apps.
        var shown = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
        foreach (dynamic item in shell.NameSpace("shell:AppsFolder").Items()) { string id = item.Path; int end = id.IndexOf('!'); if (end > 0) shown.Add(id.Substring(0, end)); }
        foreach (Package one in new PackageManager().FindPackagesForUser(""))
            try
            {
                if (one.IsFramework || one.IsResourcePackage || !shown.Contains(one.Id.FamilyName)) continue;
                PackageVersion version = one.Id.Version;
                string folder = "", publisher = "";
                try { folder = one.InstalledLocation.Path; } catch (Exception) { }
                try { publisher = one.PublisherDisplayName; } catch (Exception) { }
                all.Add(new Entry { Id = "store|" + one.Id.FullName, Name = one.DisplayName, Version = version.Major + "." + version.Minor + "." + version.Build, Publisher = publisher, From = one.SignatureKind == PackageSignatureKind.Store ? "store" : "package", Folder = folder, Kept = one.SignatureKind == PackageSignatureKind.System });
            }
            catch (Exception) { }
    }

    private static void Measure(List<Entry> all, Stopwatch clock)
    {
        var shared = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (Environment.SpecialFolder one in new[] { Environment.SpecialFolder.ProgramFiles, Environment.SpecialFolder.ProgramFilesX86, Environment.SpecialFolder.Windows, Environment.SpecialFolder.System, Environment.SpecialFolder.UserProfile, Environment.SpecialFolder.LocalApplicationData, Environment.SpecialFolder.ApplicationData, Environment.SpecialFolder.CommonApplicationData })
            shared.Add(Environment.GetFolderPath(one).TrimEnd('\\'));
        foreach (Entry one in all)
        {
            string folder = one.Folder.TrimEnd('\\');
            // A folder that holds other programs as well says nothing about this one.
            if (one.Size > 0 || folder.Length < 4 || shared.Contains(folder) || !Path.IsPathRooted(folder)) continue;
            long sum = 0;
            one.Partly = !Add(folder, ref sum, clock);
            one.Size = sum / 1048576.0;
        }
    }

    // False when something could not be read or the time was over.
    private static bool Add(string folder, ref long sum, Stopwatch clock)
    {
        bool whole = true;
        try
        {
            foreach (FileSystemInfo one in new DirectoryInfo(folder).EnumerateFileSystemInfos())
            {
                // The answer has to be there within ten seconds.
                if (clock.ElapsedMilliseconds > 7000) return false;
                var file = one as FileInfo;
                if (file != null) sum += file.Length;
                // A link leads to another place, or around in circles.
                else if ((one.Attributes & FileAttributes.ReparsePoint) == 0) whole &= Add(one.FullName, ref sum, clock);
            }
        }
        catch (Exception) { return false; }
        return whole;
    }

    private sealed class Removal { public string Problem; public bool Ended; public int Code; }
    private static readonly Dictionary<string, Removal> removals = new Dictionary<string, Removal>();

    private static bool Msi(string name, RegistryKey key) { Guid id; return On(key, "WindowsInstaller") && Guid.TryParseExact(name, "B", out id); }

    // Starts the uninstaller that belongs to an entry of the list. What it runs is read here, so nobody else can name a program to run.
    // quiet: it asks nothing by itself. Windows still asks for the rights of an administrator when it needs them.
    public static object Remove(string id)
    {
        string[] parts = id.Split(new[] { '|' }, 2);
        var removal = new Removal();
        ThreadStart work;
        bool quiet = true;
        if (parts.Length < 2 || parts[1].Length == 0 || parts[1].IndexOf('\\') >= 0 && parts[0] != "store" || Array.IndexOf(new[] { "pc", "pc32", "user", "store" }, parts[0]) < 0) throw new InvalidOperationException("That app is not installed.");
        if (parts[0] == "store")
        {
            if (!Here(id)) throw new InvalidOperationException("That app is not installed.");
            work = delegate
            {
                var ending = new PackageManager().RemovePackageAsync(parts[1]);
                while (ending.Status == AsyncStatus.Started) Thread.Sleep(200);
                string problem = ending.Status == AsyncStatus.Error ? ending.ErrorCode.Message : ending.Status == AsyncStatus.Canceled ? "Windows stopped it." : ending.GetResults().ErrorText;
                if (!String.IsNullOrEmpty(problem)) throw new InvalidOperationException(problem.Trim());
            };
        }
        else
        {
            string[] command;
            using (RegistryKey place = Open(parts[0]))
            using (RegistryKey key = place == null ? null : place.OpenSubKey(parts[1]))
            {
                if (key == null) throw new InvalidOperationException("That app is not installed.");
                string silent = Text(key, "QuietUninstallString");
                quiet = silent.Length > 0 || Msi(parts[1], key);
                command = Msi(parts[1], key) ? new[] { Path.Combine(Environment.SystemDirectory, "msiexec.exe"), "/x " + parts[1] + " /passive /norestart" } : Split(silent.Length > 0 ? silent : Text(key, "UninstallString"));
            }
            if (command == null) throw new InvalidOperationException("The uninstaller of this app is missing.");
            work = delegate
            {
                using (Process one = Process.Start(new ProcessStartInfo(command[0], command[1]) { UseShellExecute = true }))
                    if (one != null) { one.WaitForExit(); removal.Code = one.ExitCode; }
            };
        }
        lock (removals) removals[id] = removal;
        // Windows may wait for the user here, so nobody waits for this.
        new Thread(delegate()
        {
            try { work(); }
            catch (Win32Exception error) { removal.Problem = error.NativeErrorCode == 1223 ? "declined" : error.Message; }
            catch (Exception error) { removal.Problem = error.Message; }
            removal.Ended = true;
        }) { IsBackground = true }.Start();
        return new { quiet = quiet };
    }

    public static object Removed(string id)
    {
        Removal removal;
        lock (removals) removals.TryGetValue(id, out removal);
        return new { gone = !Here(id), ended = removal == null || removal.Ended, code = removal == null ? 0 : removal.Code, problem = removal == null ? null : removal.Problem };
    }

    private static bool Here(string id)
    {
        string[] parts = id.Split(new[] { '|' }, 2);
        if (parts[0] == "store") { foreach (Package one in new PackageManager().FindPackagesForUser("")) if (one.Id.FullName == parts[1]) return true; return false; }
        using (RegistryKey place = Open(parts[0]))
        using (RegistryKey key = place == null ? null : place.OpenSubKey(parts[1])) return key != null;
    }

    // The program and the rest. Many write a path with spaces and no quotes, so the first part that is a file counts.
    internal static string[] Split(string command)
    {
        command = Environment.ExpandEnvironmentVariables(command).Trim();
        if (command.StartsWith("\""))
        {
            int end = command.IndexOf('"', 1);
            return end < 2 ? null : Found(command.Substring(1, end - 1), command.Substring(end + 1));
        }
        for (int at = command.IndexOf(' '); ; at = command.IndexOf(' ', at + 1))
        {
            string[] found = Found(at < 0 ? command : command.Substring(0, at), at < 0 ? "" : command.Substring(at + 1));
            if (found != null || at < 0) return found;
        }
    }

    private static string[] Found(string file, string rest)
    {
        foreach (string name in new[] { file, file + ".exe" })
        {
            // A bare name is a program of Windows, such as rundll32.
            string full = name.IndexOf('\\') < 0 ? Path.Combine(Environment.SystemDirectory, name) : name;
            try { if (Path.IsPathRooted(full) && File.Exists(full)) return new[] { full, rest.Trim() }; } catch (Exception) { }
        }
        return null;
    }
}
