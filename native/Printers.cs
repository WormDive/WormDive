using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Printing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Microsoft.Win32;
using Windows.Data.Pdf;
using Windows.Foundation;
using Windows.Storage;
using Windows.Storage.Streams;

// The printers of this PC, what waits in their queues, and printing a file without opening it.
internal static class Printers
{
    public static object Do(Dictionary<string, object> request)
    {
        switch ((string)request["act"])
        {
            case "printers": return All();
            case "default printer": return Standard((string)request["name"]);
            case "cancel prints": return Cancel((string)request["name"], (System.Collections.IEnumerable)request["ids"]);
            case "printable": return Printable((string)request["file"]);
            case "print": return Print((string)request["file"], (string)request["name"], Convert.ToInt32(request["copies"]));
            case "printing": return Progress(0);
            default: throw new InvalidOperationException("Unknown request to the printers.");
        }
    }

    // A printer in the network can take long to answer. The others are not kept waiting for it.
    private const int Patience = 4000, NoService = 1722;

    private static object All()
    {
        var names = new List<string>();
        uint need, count;
        // Level 4 comes from this PC alone, so it does not wait for any printer.
        EnumPrinters(2 | 4, null, 4, IntPtr.Zero, 0, out need, out count);
        int error = Marshal.GetLastWin32Error();
        if (need == 0 && error == NoService) return new { service = false, standard = (string)null, managed = false, printers = names };
        IntPtr data = Marshal.AllocHGlobal((int)need + 8);
        try
        {
            if (need > 0 && !EnumPrinters(2 | 4, null, 4, data, need, out need, out count)) throw Problem("Windows did not list the printers.");
            int size = Marshal.SizeOf(typeof(Known));
            for (int i = 0; i < count; i++) names.Add(((Known)Marshal.PtrToStructure(new IntPtr(data.ToInt64() + i * size), typeof(Known))).Name);
        }
        finally { Marshal.FreeHGlobal(data); }

        var found = new object[names.Count];
        var threads = new List<Thread>();
        for (int i = 0; i < names.Count; i++)
        {
            int at = i;
            var thread = new Thread(delegate() { try { object about = About(names[at]); lock (found) found[at] = about; } catch (Exception) { } }) { IsBackground = true };
            thread.Start();
            threads.Add(thread);
        }
        var clock = Stopwatch.StartNew();
        foreach (Thread thread in threads) thread.Join((int)Math.Max(0, Patience - clock.ElapsedMilliseconds));
        var printers = new List<object>();
        lock (found) for (int i = 0; i < names.Count; i++) printers.Add(found[i] ?? new { name = names[i], answers = false, port = "", driver = "", status = 0, offline = false, jobs = new List<object>() });
        // Windows can choose the printer that was used last as the default.
        object own = Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows NT\CurrentVersion\Windows", "LegacyDefaultPrinterMode", null);
        return new { service = true, standard = Chosen(), managed = own is int && (int)own == 0, printers = printers };
    }

    private static object About(string name)
    {
        using (var printer = new Opened(name))
        {
            uint need, count;
            GetPrinter(printer.Handle, 2, IntPtr.Zero, 0, out need);
            if (need == 0) throw Problem("The printer did not answer.");
            IntPtr data = Marshal.AllocHGlobal((int)need);
            Details about;
            try
            {
                if (!GetPrinter(printer.Handle, 2, data, need, out need)) throw Problem("The printer did not answer.");
                about = (Details)Marshal.PtrToStructure(data, typeof(Details));
            }
            finally { Marshal.FreeHGlobal(data); }

            var jobs = new List<object>();
            EnumJobs(printer.Handle, 0, 500, 1, IntPtr.Zero, 0, out need, out count);
            if (need > 0)
            {
                // Another document can come in between the two questions.
                uint room = need + 4096;
                data = Marshal.AllocHGlobal((int)room);
                try
                {
                    if (!EnumJobs(printer.Handle, 0, 500, 1, data, room, out need, out count)) throw Problem("The printer did not tell what is waiting.");
                    int size = Marshal.SizeOf(typeof(Waiting));
                    for (int i = 0; i < count; i++)
                    {
                        var job = (Waiting)Marshal.PtrToStructure(new IntPtr(data.ToInt64() + i * size), typeof(Waiting));
                        jobs.Add(new { id = job.Id, name = job.Document ?? "", mine = String.Equals(job.User, Environment.UserName, StringComparison.OrdinalIgnoreCase), status = job.Status, said = job.Said ?? "", pages = job.Pages, printed = job.Printed, minutes = Minutes(job) });
                    }
                }
                finally { Marshal.FreeHGlobal(data); }
            }
            return new { name = name, answers = true, port = about.Port ?? "", driver = about.Driver ?? "", status = about.Status, offline = (about.Attributes & 0x400) != 0, jobs = jobs };
        }
    }

    private static int Minutes(Waiting job)
    {
        try { return (int)Math.Max(0, (DateTime.UtcNow - new DateTime(job.Year, job.Month, job.Day, job.Hour, job.Minute, job.Second, DateTimeKind.Utc)).TotalMinutes); }
        catch (ArgumentException) { return 0; }
    }

    private static string Chosen()
    {
        int length = 0;
        GetDefaultPrinter(null, ref length);
        if (length == 0) return null;
        var name = new StringBuilder(length);
        return GetDefaultPrinter(name, ref length) ? name.ToString() : null;
    }

    private static object Standard(string name)
    {
        if (!SetDefaultPrinter(name)) throw Problem("Windows did not change the default printer.");
        return new { standard = Chosen() };
    }

    // Only the documents that the user was asked about. One that came later stays.
    private static object Cancel(string name, System.Collections.IEnumerable ids)
    {
        int gone = 0, refused = 0;
        using (var printer = new Opened(name))
            foreach (object id in ids)
            {
                if (SetJob(printer.Handle, Convert.ToUInt32(id), 0, IntPtr.Zero, 5)) gone++;
                // It was printed or removed in the meantime.
                else if (Marshal.GetLastWin32Error() == 87) gone++;
                else refused++;
            }
        return new { gone = gone, refused = refused };
    }

    // How a file gets on paper: pdf, picture, and text by WormDive itself, others by the app that belongs to them.
    private static object Printable(string file)
    {
        string way = Way(file);
        int pages = 0;
        if (way == "pdf") pages = (int)Apart(delegate { return (int)OpenPdf(file).PageCount; }, 8000);
        return new { way = way, pages = pages };
    }

    internal static string Way(string file)
    {
        string type = Path.GetExtension(file).ToLowerInvariant();
        if (type == ".pdf") return "pdf";
        if (Array.IndexOf(new[] { ".png", ".jpg", ".jpeg", ".bmp", ".gif", ".tif", ".tiff" }, type) >= 0) return "picture";
        if (Array.IndexOf(new[] { ".txt", ".log", ".md", ".ini", ".cfg", ".json", ".yaml", ".yml", ".toml" }, type) >= 0) return "text";
        if (Command(type, "printto")) return "app";
        // This one only knows the default printer.
        return Command(type, "print") ? "app default" : type == ".csv" || type == ".tsv" || type == ".xml" ? "text" : null;
    }

    private static bool Command(string type, string verb)
    {
        int length = 1000;
        var text = new StringBuilder(length);
        return type.Length > 1 && AssocQueryString(0, 1, type, verb, text, ref length) == 0 && text.Length > 0;
    }

    private static object Apart(Func<object> work, int limit)
    {
        object result = null;
        Exception problem = null;
        var thread = new Thread(delegate() { try { result = work(); } catch (Exception error) { problem = error; } }) { IsBackground = true };
        thread.Start();
        if (!thread.Join(limit)) throw new InvalidOperationException("The file took too long to open.");
        if (problem != null) throw new InvalidOperationException(problem.Message);
        return result;
    }

    // A long document takes longer than one request may, so it goes on by itself and is asked about.
    private static Thread working;
    private static string failure;
    private static int drawn;

    private static object Print(string file, string name, int copies)
    {
        if (working != null && working.IsAlive) throw new InvalidOperationException("Another file is still being sent to the printer.");
        string way = Way(file);
        if (way == null) throw new InvalidOperationException("No app on this PC prints this kind of file by itself.");
        if (way.StartsWith("app"))
        {
            if (copies != 1) throw new InvalidOperationException("The app for this kind of file prints one copy at a time.");
            if (way == "app default" && !String.Equals(Chosen(), name, StringComparison.OrdinalIgnoreCase)) throw new InvalidOperationException("The app for this kind of file prints only on the default printer.");
            var start = new ProcessStartInfo(file) { Verb = way == "app" ? "printto" : "print", UseShellExecute = true, WindowStyle = ProcessWindowStyle.Minimized };
            if (way == "app") start.Arguments = "\"" + name + "\"";
            using (Process.Start(start)) { }
            return new { going = false, pages = 0, app = true };
        }
        failure = null;
        drawn = 0;
        working = new Thread(delegate() { try { Send(file, name, copies, way); } catch (Exception error) { failure = error.Message; } }) { IsBackground = true };
        working.Start();
        return Progress(7000);
    }

    private static object Progress(int wait)
    {
        bool going = working != null && !working.Join(wait);
        if (!going && failure != null) throw new InvalidOperationException(failure);
        return new { going = going, pages = drawn, app = false };
    }

    private static void Send(string file, string name, int copies, string way)
    {
        using (var pages = Open(file, way))
        using (var document = new PrintDocument { DocumentName = Path.GetFileName(file), PrintController = new StandardPrintController() })
        {
            document.PrinterSettings.PrinterName = name;
            if (!document.PrinterSettings.IsValid) throw new InvalidOperationException("Windows does not know that printer any more.");
            int times = 1;
            if (copies > 1 && document.PrinterSettings.MaximumCopies >= copies) { document.PrinterSettings.Copies = (short)copies; document.PrinterSettings.Collate = true; }
            else times = copies;
            document.QueryPageSettings += delegate(object sender, QueryPageSettingsEventArgs about) { about.PageSettings.Landscape = pages.Wide; };
            document.PrintPage += delegate(object sender, PrintPageEventArgs page)
            {
                RectangleF area = page.PageSettings.PrintableArea;
                // Windows gives the area of the paper as it lies in the printer.
                if (page.PageSettings.Landscape) area = new RectangleF(area.Y, area.X, area.Height, area.Width);
                // The drawing starts at the corner of what can be printed.
                page.HasMorePages = pages.Draw(page.Graphics, new SizeF(area.Width, area.Height));
                drawn++;
            };
            for (int i = 0; i < times; i++) { pages.Restart(); document.Print(); }
        }
    }

    internal static Pages Open(string file, string way) { return way == "pdf" ? new PdfPages(file) : way == "picture" ? (Pages)new PicturePages(file) : new TextPages(file); }

    // What is drawn page by page, in hundredths of an inch.
    internal abstract class Pages : IDisposable
    {
        public abstract bool Wide { get; }
        // True when another page follows.
        public abstract bool Draw(Graphics paper, SizeF area);
        public abstract void Restart();
        public virtual void Dispose() { }

        protected static RectangleF Fit(SizeF size, SizeF area, bool grow)
        {
            float scale = Math.Min(area.Width / size.Width, area.Height / size.Height);
            if (!grow) scale = Math.Min(1, scale);
            return new RectangleF((area.Width - size.Width * scale) / 2, (area.Height - size.Height * scale) / 2, size.Width * scale, size.Height * scale);
        }
    }

    private sealed class PdfPages : Pages
    {
        private readonly PdfDocument document;
        private uint at;
        public PdfPages(string file) { document = OpenPdf(file); }
        public override void Restart() { at = 0; }
        public override bool Wide { get { using (PdfPage page = document.GetPage(Math.Min(at, document.PageCount - 1))) return page.Size.Width > page.Size.Height; } }

        public override bool Draw(Graphics paper, SizeF area)
        {
            using (PdfPage page = document.GetPage(at++))
            using (var stream = new InMemoryRandomAccessStream())
            {
                // The size comes in 96 parts of an inch.
                RectangleF place = Fit(new SizeF((float)page.Size.Width / 0.96f, (float)page.Size.Height / 0.96f), area, false);
                // 300 dots an inch are sharp on paper. A poster does not need as many.
                double dots = Math.Min(300, 6000 * 100 / Math.Max(place.Width, place.Height));
                Wait(page.RenderToStreamAsync(stream, new PdfPageRenderOptions { DestinationWidth = (uint)Math.Max(1, place.Width * dots / 100), DestinationHeight = (uint)Math.Max(1, place.Height * dots / 100) }));
                var bytes = new byte[stream.Size];
                using (var reader = new DataReader(stream.GetInputStreamAt(0))) { Wait(reader.LoadAsync((uint)bytes.Length)); reader.ReadBytes(bytes); }
                using (var picture = new Bitmap(new MemoryStream(bytes))) { paper.InterpolationMode = InterpolationMode.HighQualityBicubic; paper.DrawImage(picture, place); }
            }
            return at < document.PageCount;
        }
    }

    private static PdfDocument OpenPdf(string file)
    {
        PdfDocument document;
        try { document = Wait(PdfDocument.LoadFromFileAsync(Wait(StorageFile.GetFileFromPathAsync(Path.GetFullPath(file))))); }
        catch (Exception error)
        {
            if (error.HResult == unchecked((int)0x8007052B)) throw new InvalidOperationException("This PDF needs a password.");
            throw new InvalidOperationException("This PDF could not be read.");
        }
        if (document.PageCount == 0) throw new InvalidOperationException("This PDF has no pages.");
        return document;
    }

    private sealed class PicturePages : Pages
    {
        private readonly Image picture;
        private readonly int count;
        private int at;
        public PicturePages(string file)
        {
            try { picture = Image.FromFile(file); } catch (OutOfMemoryException) { throw new InvalidOperationException("This picture could not be read."); }
            // A scan can hold several pages. The frames of an animation are none.
            count = picture.RawFormat.Guid == ImageFormat.Tiff.Guid ? picture.GetFrameCount(FrameDimension.Page) : 1;
            Turn();
        }
        // Cameras note how they were held.
        private void Turn()
        {
            if (Array.IndexOf(picture.PropertyIdList, 0x112) < 0) return;
            int held = picture.GetPropertyItem(0x112).Value[0];
            var turns = new[] { RotateFlipType.RotateNoneFlipNone, RotateFlipType.RotateNoneFlipX, RotateFlipType.Rotate180FlipNone, RotateFlipType.Rotate180FlipX, RotateFlipType.Rotate90FlipX, RotateFlipType.Rotate90FlipNone, RotateFlipType.Rotate270FlipX, RotateFlipType.Rotate270FlipNone };
            if (held > 1 && held <= 8 && count == 1) picture.RotateFlip(turns[held - 1]);
        }
        public override void Restart() { at = 0; if (count > 1) picture.SelectActiveFrame(FrameDimension.Page, 0); }
        public override bool Wide { get { return picture.Width > picture.Height; } }
        public override bool Draw(Graphics paper, SizeF area)
        {
            if (count > 1) picture.SelectActiveFrame(FrameDimension.Page, at);
            paper.InterpolationMode = InterpolationMode.HighQualityBicubic;
            paper.DrawImage(picture, Fit(new SizeF(picture.Width, picture.Height), area, true));
            return ++at < count;
        }
        public override void Dispose() { picture.Dispose(); }
    }

    private sealed class TextPages : Pages
    {
        private readonly string text;
        private readonly Font font = new Font("Consolas", 10);
        private int at;
        public TextPages(string file)
        {
            if (new FileInfo(file).Length > 5000000) throw new InvalidOperationException("This text is too long to print as it is.");
            byte[] data = File.ReadAllBytes(file);
            // Older files are not in UTF-8 and would show wrong letters.
            try { using (var reader = new StreamReader(new MemoryStream(data), new UTF8Encoding(false, true), true)) text = reader.ReadToEnd(); }
            catch (DecoderFallbackException) { text = Encoding.Default.GetString(data); }
            text = text.TrimEnd();
            if (text.Length == 0) throw new InvalidOperationException("This file is empty.");
        }
        public override void Restart() { at = 0; }
        public override bool Wide { get { return false; } }
        public override bool Draw(Graphics paper, SizeF area)
        {
            const float Edge = 50;
            var place = new RectangleF(Edge, Edge, Math.Max(50, area.Width - 2 * Edge), Math.Max(50, area.Height - 2 * Edge));
            using (var format = new StringFormat(StringFormat.GenericTypographic) { Trimming = StringTrimming.Word, FormatFlags = StringFormatFlags.LineLimit | StringFormatFlags.MeasureTrailingSpaces })
            {
                format.SetTabStops(0, new[] { 30f });
                // One page never holds more, and measuring a whole book for each page takes long.
                string rest = text.Substring(at, Math.Min(20000, text.Length - at));
                int letters, lines;
                paper.MeasureString(rest, font, place.Size, format, out letters, out lines);
                if (letters == 0) letters = rest.Length;
                paper.DrawString(rest.Substring(0, letters), font, Brushes.Black, place, format);
                at += letters;
            }
            return at < text.Length;
        }
        public override void Dispose() { font.Dispose(); }
    }

    private static T Wait<T>(IAsyncOperation<T> work)
    {
        while (work.Status == AsyncStatus.Started) Thread.Sleep(5);
        try { return work.GetResults(); } finally { work.Close(); }
    }
    private static void Wait(IAsyncAction work)
    {
        while (work.Status == AsyncStatus.Started) Thread.Sleep(5);
        try { work.GetResults(); } finally { work.Close(); }
    }

    private static Exception Problem(string text) { return new InvalidOperationException(text + " " + new Win32Exception(Marshal.GetLastWin32Error()).Message); }

    private sealed class Opened : IDisposable
    {
        public readonly IntPtr Handle;
        public Opened(string name) { if (!OpenPrinter(name, out Handle, IntPtr.Zero)) throw Problem("The printer “" + name + "” could not be reached."); }
        public void Dispose() { ClosePrinter(Handle); }
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] private struct Known { public string Name, Server; public uint Attributes; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct Details
    {
        public string Server, Name, Share, Port, Driver, Comment, Location;
        public IntPtr Mode;
        public string Separator, Processor, Type, Parameters;
        public IntPtr Security;
        public uint Attributes, Priority, DefaultPriority, From, Until, Status, Jobs, Speed;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct Waiting
    {
        public uint Id;
        public string Printer, Machine, User, Document, Type, Said;
        public uint Status, Priority, Position, Pages, Printed;
        public ushort Year, Month, WeekDay, Day, Hour, Minute, Second, Thousandth;
    }
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] private static extern bool EnumPrinters(uint flags, string name, uint level, IntPtr data, uint size, out uint need, out uint count);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] private static extern bool OpenPrinter(string name, out IntPtr printer, IntPtr wishes);
    [DllImport("winspool.drv", SetLastError = true)] private static extern bool ClosePrinter(IntPtr printer);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] private static extern bool GetPrinter(IntPtr printer, uint level, IntPtr data, uint size, out uint need);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] private static extern bool EnumJobs(IntPtr printer, uint first, uint most, uint level, IntPtr data, uint size, out uint need, out uint count);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] private static extern bool SetJob(IntPtr printer, uint job, uint level, IntPtr data, uint command);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] private static extern bool GetDefaultPrinter(StringBuilder name, ref int length);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] private static extern bool SetDefaultPrinter(string name);
    [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)] private static extern int AssocQueryString(int flags, int what, string type, string extra, StringBuilder text, ref int length);
}
