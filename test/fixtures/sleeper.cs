using System;
using System.Diagnostics;
using System.Reflection;
using System.Threading;

[assembly: AssemblyTitle("WormDive test sleeper")]

// A program without a window that does nothing and ends by itself. With the name of a file it starts another one that belongs to nobody, writes down its number, and leaves.
internal static class Sleeper
{
    private static void Main(string[] words)
    {
        if (words.Length == 0) { Thread.Sleep(60000); return; }
        using (Process one = Process.Start(new ProcessStartInfo(Assembly.GetExecutingAssembly().Location) { UseShellExecute = false, CreateNoWindow = true })) System.IO.File.WriteAllText(words[0], one.Id.ToString());
    }
}
