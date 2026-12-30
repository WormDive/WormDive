using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;

// The hands and eyes of object recognition. The page src/ui/objects.html recognizes, here the screen is read and the input is made.
internal static partial class Desktop
{
    private sealed class Thing { public string Name; public Point At; public Rectangle Box; }

    private sealed class Sight { public long At; public List<Thing> Things; }

    // What was recognized last. Written and read by different threads, and never changed in place.
    private static volatile Sight sight;

    // A small picture of a part of the screen, as plain blue, green, and red.
    private static object See(Dictionary<string, object> request)
    {
        if (!sessionActive || Int(request, "generation") != generation) throw new InvalidOperationException("Desktop control was stopped.");
        IntPtr window = GetForegroundWindow();
        if ((string)request["foreground"] != window.ToInt64().ToString()) throw new InvalidOperationException("The focused window changed. Observe again.");
        var place = (Dictionary<string, object>)request["area"];
        Rectangle area = Rectangle.Intersect(Display((string)request["display"]).Bounds, new Rectangle(Int(place, "x"), Int(place, "y"), Int(place, "width"), Int(place, "height")));
        int width = Between(request, "width", 14, 2000), height = Between(request, "height", 14, 2000);
        if (area.Width < 14 || area.Height < 14) throw new InvalidOperationException("The game is not on this display.");
        using (var whole = new Bitmap(area.Width, area.Height, PixelFormat.Format32bppRgb))
        using (var small = new Bitmap(width, height, PixelFormat.Format24bppRgb))
        {
            using (Graphics reader = Graphics.FromImage(whole)) Grab(reader, whole, area.Location, area.Size);
            long at = Clock.ElapsedMilliseconds;
            Scale(whole, small);
            BitmapData data = small.LockBits(new Rectangle(Point.Empty, small.Size), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
            var points = new byte[width * height * 3];
            try { for (int y = 0; y < height; y++) Marshal.Copy(new IntPtr(data.Scan0.ToInt64() + (long)y * data.Stride), points, y * width * 3, width * 3); }
            finally { small.UnlockBits(data); }
            return new { data = Convert.ToBase64String(points), at = at, area = new { x = area.X, y = area.Y, width = area.Width, height = area.Height } };
        }
    }

    // Where the known objects were in the picture taken at that time. The rules of React use it.
    private static object TakeSeen(Dictionary<string, object> request)
    {
        var things = new List<Thing>();
        foreach (object item in (System.Collections.IEnumerable)request["things"])
        {
            var source = (Dictionary<string, object>)item;
            things.Add(new Thing {
                Name = (string)source["name"], At = new Point(Int(source, "x"), Int(source, "y")),
                Box = Rectangle.FromLTRB(Int(source, "left"), Int(source, "top"), Int(source, "right"), Int(source, "bottom")),
            });
        }
        sight = new Sight { At = Convert.ToInt64(request["at"]), Things = things };
        return true;
    }

    // Only a picture from after the last move counts. Otherwise the same place would be answered twice.
    private static bool MetObject(Rule rule, ref Point match)
    {
        Sight now = sight;
        bool gone = rule.When == "object_gone", holds = rule.Do == "hold";
        if (now == null || Clock.ElapsedMilliseconds - now.At > 1500 || now.At <= rule.Acted) return holds && rule.Down && now != null && Clock.ElapsedMilliseconds - now.At <= 1500;
        Thing best = null;
        double least = double.MaxValue;
        foreach (Thing thing in now.Things)
        {
            if (thing.Name != rule.Object || !rule.Area.Contains(thing.At)) continue;
            // The nearest to the last one, so that it stays with one thing instead of jumping between several.
            double far = rule.Last.IsEmpty ? 0 : Math.Pow(thing.At.X - rule.Last.X, 2) + Math.Pow(thing.At.Y - rule.Last.Y, 2);
            if (far < least) { least = far; best = thing; }
        }
        if (best == null) return gone;
        if (gone) return false;
        match = best.At;
        // A view that turns brings its target to the middle, so there it is looked for next.
        if (rule.Do != "turn") rule.Last = match;
        return true;
    }

    // The file a program runs from, or null for one that hides it.
    private static string ProgramOf(uint process)
    {
        IntPtr handle = OpenProcess(0x1000, false, process);
        if (handle == IntPtr.Zero) return null;
        try
        {
            var path = new StringBuilder(1024);
            int length = path.Capacity;
            return QueryFullProcessImageName(handle, 0, path, ref length) ? path.ToString() : null;
        }
        finally { CloseHandle(handle); }
    }

    [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr OpenProcess(uint access, bool inherit, uint process);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder path, ref int length);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);
}
