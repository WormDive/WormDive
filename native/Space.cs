using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

// A third way to start this program: it adds up what takes the space on a drive or in a folder, and tells how far it is twice a second.
// It runs by itself, so that it can be ended at any time, and so that hundreds of thousands of folders never sit in the part that
// listens to the mouse. It only reads names and sizes.
internal static class Space
{
    private sealed class Place
    {
        public Place Parent;
        public string Name;
        public long Size;
        public double Turn;
        public readonly List<Place> Inside = new List<Place>(0);
    }

    private sealed class Large { public Place In; public string Name; public long Size; }

    private const int Told = 8, Kept = 12;
    // What is likely to hold much comes first: a folder next to few others, close to the top. One of ten thousand small ones comes late.
    // In the order of Turn, in steps of a half.
    private static readonly SortedDictionary<int, Queue<Place>> waiting = new SortedDictionary<int, Queue<Place>>();
    private static readonly List<Large> large = new List<Large>();
    private static int working;
    private static long files, folders, closed, least;
    private static string home;

    internal static bool Wanted(string[] args) { return args.Length > 1 && args[0] == "--space"; }

    // args: --space, the folder or drive, the folder of the user
    internal static int Run(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        string from = args[1].TrimEnd('\\');
        home = args.Length > 2 ? args[2].TrimEnd('\\') : "";
        // Windows serves everything else first, the disk included.
        Process.GetCurrentProcess().PriorityClass = ProcessPriorityClass.BelowNormal;
        SetPriorityClass(GetCurrentProcess(), 0x00100000);
        // When the app ends, its side closes, and then this ends too.
        new Thread(delegate() { try { while (Console.In.Read() >= 0) { } } catch (IOException) { } Environment.Exit(0); }) { IsBackground = true }.Start();

        var root = new Place { Name = from };
        Add(root);
        // A disk with a moving head is only slowed down by more than one reader.
        int count = Turns(from) ? 1 : Math.Max(1, Math.Min(4, Environment.ProcessorCount / 2));
        var threads = new List<Thread>();
        for (int i = 0; i < count; i++) { var one = new Thread(Work) { IsBackground = true }; one.Start(); threads.Add(one); }
        var clock = Stopwatch.StartNew();
        bool done = false;
        while (!done)
        {
            long until = clock.ElapsedMilliseconds + 500;
            done = true;
            foreach (Thread one in threads) done &= one.Join((int)Math.Max(0, until - clock.ElapsedMilliseconds));
            Tell(root, from, done, clock.ElapsedMilliseconds);
        }
        return 0;
    }

    private static void Work()
    {
        while (true)
        {
            Place next;
            lock (waiting)
            {
                while (waiting.Count == 0)
                {
                    if (working == 0) { Monitor.PulseAll(waiting); return; }
                    Monitor.Wait(waiting);
                }
                next = Next();
                working++;
            }
            List<Place> found = null;
            try { found = Read(next); }
            finally
            {
                lock (waiting)
                {
                    if (found != null) foreach (Place one in found) Add(one);
                    working--;
                    Monitor.PulseAll(waiting);
                }
            }
        }
    }

    private static void Add(Place one)
    {
        int step = (int)(one.Turn * 2);
        Queue<Place> line;
        if (!waiting.TryGetValue(step, out line)) waiting[step] = line = new Queue<Place>();
        line.Enqueue(one);
    }

    private static Place Next()
    {
        foreach (KeyValuePair<int, Queue<Place>> line in waiting)
        {
            Place next = line.Value.Dequeue();
            if (line.Value.Count == 0) waiting.Remove(line.Key);
            return next;
        }
        return null;
    }

    private static List<Place> Read(Place place)
    {
        var found = new List<Place>();
        string path = PathOf(place);
        FindData data;
        IntPtr handle = FindFirstFileEx(@"\\?\" + path + @"\*", 1, out data, 0, IntPtr.Zero, 2);
        if (handle == new IntPtr(-1)) { Interlocked.Increment(ref closed); return found; }
        long sum = 0, number = 0;
        try
        {
            do
            {
                if ((data.Attributes & 0x10) != 0)
                {
                    if (data.Name == "." || data.Name == "..") continue;
                    // Links lead to places that are counted where they are, or not on this drive. A folder kept online is no link.
                    if ((data.Attributes & 0x400) != 0 && (data.Tag & 0x20000000) != 0) continue;
                    found.Add(new Place { Parent = place, Name = data.Name });
                    continue;
                }
                number++;
                // A file that is only online takes no room here.
                if ((data.Attributes & 0x401000) != 0 || (data.Attributes & 0x400) != 0 && (data.Tag & 0x20000000) != 0) continue;
                long size = ((long)data.High << 32) | data.Low;
                // Files with gaps and packed files take less than they say.
                if ((data.Attributes & 0xA00) != 0 && size > 1048576)
                {
                    uint high, low = GetCompressedFileSize(@"\\?\" + path + "\\" + data.Name, out high);
                    if (low != 0xFFFFFFFF || Marshal.GetLastWin32Error() == 0) size = ((long)high << 32) | low;
                }
                sum += size;
                if (size > Interlocked.Read(ref least)) Keep(new Large { In = place, Name = data.Name, Size = size });
            }
            while (FindNextFile(handle, out data));
        }
        finally { FindClose(handle); }
        foreach (Place one in found) one.Turn = place.Turn + 0.5 + Math.Log(found.Count, 2);
        lock (place.Inside) place.Inside.AddRange(found);
        for (Place one = place; one != null; one = one.Parent) Interlocked.Add(ref one.Size, sum);
        Interlocked.Add(ref files, number);
        Interlocked.Increment(ref folders);
        return found;
    }

    private static void Keep(Large one)
    {
        lock (large)
        {
            int at = large.FindIndex(delegate(Large other) { return other.Size < one.Size; });
            large.Insert(at < 0 ? large.Count : at, one);
            if (large.Count > Kept) large.RemoveAt(Kept);
            if (large.Count == Kept) Interlocked.Exchange(ref least, large[Kept - 1].Size);
        }
    }

    private static string PathOf(Place place)
    {
        var names = new List<string>();
        for (Place one = place; one != null; one = one.Parent) names.Add(one.Name);
        names.Reverse();
        return String.Join("\\", names);
    }

    // The places that say the most. "Users" or a folder with one big folder in it tells nobody anything, so what is inside stands
    // for it. None is part of another.
    private static List<object> Places(Place root)
    {
        long all = Math.Max(1, Interlocked.Read(ref root.Size));
        var open = Inside(root);
        var told = new List<object>();
        for (int turn = 0; open.Count > 0 && told.Count < Told && turn < 300; turn++)
        {
            open.Sort(delegate(Place a, Place b) { return b.Size.CompareTo(a.Size); });
            Place most = open[0];
            long size = Interlocked.Read(ref most.Size);
            open.RemoveAt(0);
            if (size < all / 200) break;
            string path = PathOf(most);
            List<Place> inside = Inside(most);
            long three = 0;
            for (int i = 0; i < 3 && i < inside.Count; i++) three += inside[i].Size;
            bool way = (home + "\\").StartsWith(path + "\\", StringComparison.OrdinalIgnoreCase);
            if (inside.Count > 0 && (way || size >= all / 10 && three >= size * 0.6)) open.AddRange(inside);
            else told.Add(new { path = path, size = size });
        }
        return told;
    }

    private static List<Place> Inside(Place place)
    {
        List<Place> list;
        lock (place.Inside) list = new List<Place>(place.Inside);
        // The sizes change meanwhile, and an order needs them to stand still.
        var still = new List<KeyValuePair<long, Place>>();
        foreach (Place one in list) still.Add(new KeyValuePair<long, Place>(Interlocked.Read(ref one.Size), one));
        still.Sort(delegate(KeyValuePair<long, Place> a, KeyValuePair<long, Place> b) { return b.Key.CompareTo(a.Key); });
        return still.ConvertAll(delegate(KeyValuePair<long, Place> one) { return one.Value; });
    }

    private static void Tell(Place root, string from, bool done, long time)
    {
        var big = new List<object>();
        lock (large) foreach (Large one in large) big.Add(new { path = PathOf(one.In) + "\\" + one.Name, size = one.Size });
        ulong mine = 0, total = 0, free = 0;
        bool drive = from.Length == 2 && GetDiskFreeSpaceEx(from + "\\", out mine, out total, out free);
        Console.Out.WriteLine(new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 }.Serialize(new { done = done, time = time, size = Interlocked.Read(ref root.Size), files = Interlocked.Read(ref files),
            folders = Interlocked.Read(ref folders), closed = Interlocked.Read(ref closed), used = drive ? (object)(total - free) : null, places = Places(root), large = big }));
        Console.Out.Flush();
    }

    private static bool Turns(string path)
    {
        if (path.Length < 2 || path[1] != ':') return true;
        using (var drive = Health.Open(@"\\.\" + path.Substring(0, 2)))
        {
            byte[] said = drive.IsInvalid ? null : Health.Property(drive, 7, 12);
            return said == null || said[8] != 0;
        }
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode, Pack = 4)]
    private struct FindData
    {
        public uint Attributes;
        public long Made, Read, Written;
        public uint High, Low, Tag, Spare;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Name;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 14)] public string Short;
    }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern IntPtr FindFirstFileEx(string path, int level, out FindData data, int search, IntPtr filter, int flags);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern bool FindNextFile(IntPtr handle, out FindData data);
    [DllImport("kernel32.dll")] private static extern bool FindClose(IntPtr handle);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern uint GetCompressedFileSize(string path, out uint high);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern bool GetDiskFreeSpaceEx(string path, out ulong mine, out ulong total, out ulong free);
    [DllImport("kernel32.dll")] private static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll")] private static extern bool SetPriorityClass(IntPtr process, uint priority);
}
