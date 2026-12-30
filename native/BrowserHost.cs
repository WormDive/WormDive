using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Pipes;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

// The other way to start this program: a browser runs it for the WormDive extension. It only hands messages on, between the browser and
// the running app. Browsers start it for no other extension, and the app lets in only who can read its file in the user's own folder.
internal static class BrowserHost
{
    private static readonly object Out = new object();
    private static Stream app;

    internal static bool Wanted(string[] args) { return args.Length > 0 && args[0].StartsWith("chrome-extension://", StringComparison.Ordinal); }

    internal static int Run()
    {
        string home = Environment.GetEnvironmentVariable("WORMDIVE_HOME");
        if (string.IsNullOrEmpty(home)) home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "WormDive");
        string file = Path.Combine(home, "browser-connection.json");
        // When the browser or the extension ends, its side closes, and then this ends too.
        new Thread(FromBrowser) { IsBackground = false }.Start();
        ToBrowser(Encoding.UTF8.GetBytes("{\"linked\":false}"));
        while (true)
        {
            NamedPipeClientStream pipe = Connect(file);
            if (pipe != null)
            {
                using (pipe)
                {
                    try { FromApp(pipe); } catch (IOException) { } catch (ObjectDisposedException) { }
                    lock (Out) app = null;
                }
                ToBrowser(Encoding.UTF8.GetBytes("{\"linked\":false}"));
            }
            Thread.Sleep(1500);
        }
    }

    private static NamedPipeClientStream Connect(string file)
    {
        try
        {
            if (!File.Exists(file)) return null;
            var known = new JavaScriptSerializer().Deserialize<Dictionary<string, string>>(File.ReadAllText(file));
            if (!Regex.IsMatch(known["pipe"], @"^\\\\\.\\pipe\\wormdive-web-[a-f0-9]{40}$")) return null;
            var pipe = new NamedPipeClientStream(".", known["pipe"].Substring(9), PipeDirection.InOut, PipeOptions.Asynchronous);
            try { pipe.Connect(300); }
            catch { pipe.Dispose(); throw; }
            byte[] first = Encoding.UTF8.GetBytes(new JavaScriptSerializer().Serialize(new { token = known["token"] }) + "\n");
            pipe.Write(first, 0, first.Length);
            pipe.Flush();
            return pipe;
        }
        // The app is closed, or it is just starting.
        catch (Exception) { return null; }
    }

    private static void FromApp(Stream pipe)
    {
        lock (Out) app = pipe;
        ToBrowser(Encoding.UTF8.GetBytes("{\"linked\":true}"));
        var line = new MemoryStream();
        var part = new byte[65536];
        int count;
        while ((count = pipe.Read(part, 0, part.Length)) > 0)
        {
            int start = 0;
            for (int i = 0; i < count; i++)
            {
                if (part[i] != 10) continue;
                line.Write(part, start, i - start);
                // Browsers take up to 1 MB from here.
                if (line.Length > 0 && line.Length < 1000000) ToBrowser(line.ToArray());
                line.SetLength(0);
                start = i + 1;
            }
            line.Write(part, start, count - start);
            if (line.Length > 1000000) return;
        }
    }

    // Each message has its length in front.
    private static void ToBrowser(byte[] message)
    {
        lock (Out)
        {
            try
            {
                Stream browser = Browser ?? (Browser = Console.OpenStandardOutput());
                browser.Write(BitConverter.GetBytes(message.Length), 0, 4);
                browser.Write(message, 0, message.Length);
                browser.Flush();
            }
            catch (IOException) { Environment.Exit(0); }
        }
    }

    private static Stream Browser;

    private static void FromBrowser()
    {
        Stream browser = Console.OpenStandardInput();
        var size = new byte[4];
        while (Fill(browser, size))
        {
            int length = BitConverter.ToInt32(size, 0);
            if (length < 0 || length > 32000000) break;
            var message = new byte[length + 1];
            if (!Fill(browser, message, length)) break;
            message[length] = 10;
            Stream target = app;
            if (target == null) continue;
            try { target.Write(message, 0, message.Length); target.Flush(); }
            catch (IOException) { }
            catch (ObjectDisposedException) { }
        }
        Environment.Exit(0);
    }

    private static bool Fill(Stream from, byte[] into, int length = 4)
    {
        for (int at = 0; at < length;)
        {
            int count = from.Read(into, at, length - at);
            if (count <= 0) return false;
            at += count;
        }
        return true;
    }
}
