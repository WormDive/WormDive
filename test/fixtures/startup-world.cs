using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;
using Microsoft.Win32;
using Microsoft.Win32.SafeHandles;

// The startup list on a registry of its own: a file that only this program sees, never a part of the real one.
// It makes the entries, reads one request a line, and prints the answer. "raw" shows what was written.
internal static class StartupWorld
{
    private const string Run = @"Software\Microsoft\Windows\CurrentVersion\Run", Said = @"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\",
        Store = @"Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\SystemAppData\";

    private static void Main(string[] args)
    {
        SafeRegistryHandle handle;
        int problem = RegLoadAppKey(Path.Combine(args[0], "stand-in.hiv"), out handle, 0xF003F, 1, 0);
        if (problem != 0) throw new System.ComponentModel.Win32Exception(problem);
        string mine = Path.Combine(args[0], "mine"), everyones = Path.Combine(args[0], "everyones");
        Directory.CreateDirectory(mine);
        Directory.CreateDirectory(everyones);
        using (RegistryKey hive = RegistryKey.FromHandle(handle))
        using (RegistryKey user = hive.CreateSubKey("user"))
        {
            using (RegistryKey run = user.CreateSubKey(Run))
            {
                run.SetValue("com.squirrel.chatter", "\"C:\\Nowhere\\Update.exe\" --processStart Chatter.exe");
                run.SetValue("PadTray", "\"" + Path.Combine(Environment.SystemDirectory, "notepad.exe") + "\" /tray");
                run.SetValue("Beta Helper", "C:\\Nowhere\\beta.exe -quiet");
                run.SetValue("Alpha Helper", "C:\\Nowhere\\alpha.exe -quiet");
            }
            using (RegistryKey said = user.CreateSubKey(Said + "Run")) said.SetValue("Beta Helper", new byte[] { 7, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8 });
            using (RegistryKey run = hive.CreateSubKey("machine\\" + Run)) run.SetValue("Guard", "C:\\Nowhere\\guard.exe");
            using (RegistryKey task = user.CreateSubKey(Store + @"Maker.Tunes_abc\TunesTask")) { task.SetValue("State", 2); task.SetValue("UserEnabledStartupOnce", 0); }
            using (RegistryKey task = user.CreateSubKey(Store + @"Maker.Office_abc\OfficeTask")) task.SetValue("State", 4);
            user.CreateSubKey(Store + @"Maker.Other_abc\Settings").Close();
            File.WriteAllText(Path.Combine(mine, "Old Shortcut.lnk"), "");
            File.WriteAllText(Path.Combine(mine, "desktop.ini"), "");
            // Nobody but an administrator may write to this half.
            using (RegistryKey machine = hive.OpenSubKey("machine", false))
            {
                var startup = new Startup(user, machine, mine, everyones);
                var json = new JavaScriptSerializer();
                for (string line; (line = Console.ReadLine()) != null;)
                {
                    object answer;
                    try
                    {
                        var request = json.Deserialize<Dictionary<string, object>>(line);
                        answer = request.ContainsKey("raw") ? Raw(user, (string)request["raw"]) : startup.Answer(request);
                    }
                    catch (Exception error) { answer = new { error = error.Message }; }
                    Console.WriteLine(json.Serialize(answer));
                }
            }
        }
    }

    private static object Raw(RegistryKey user, string path)
    {
        var all = new Dictionary<string, object>();
        using (RegistryKey key = user.OpenSubKey(path)) if (key != null) foreach (string name in key.GetValueNames()) { object value = key.GetValue(name); all[name] = value is byte[] ? BitConverter.ToString((byte[])value) : value; }
        return all;
    }

    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] private static extern int RegLoadAppKey(string file, out SafeRegistryHandle key, int rights, int options, int reserved);
}
