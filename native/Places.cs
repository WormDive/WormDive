using System;
using System.Collections;
using System.Collections.Generic;
using System.Runtime.InteropServices;

// Where windows are, exactly as Windows keeps it: the place, and whether they are minimized or maximized. With it, a change can be taken back.
internal static partial class Desktop
{
    [StructLayout(LayoutKind.Sequential)] private struct Placement
    {
        public int length, flags, show, leastX, leastY, mostX, mostY, left, top, right, bottom;
    }

    // windows: handles to read. With place, the one window gets that place again.
    private static object Places(Dictionary<string, object> request)
    {
        if (request.ContainsKey("place"))
        {
            CheckControl(Int(request, "generation"), true);
            var window = new IntPtr(Int64.Parse((string)request["window"]));
            uint process;
            if (!Controllable(window, out process)) throw new InvalidOperationException("The window closed.");
            string[] parts = ((string)request["place"]).Split(' ');
            var place = new Placement();
            place.length = Marshal.SizeOf(typeof(Placement));
            place.show = Int32.Parse(parts[0]); place.flags = Int32.Parse(parts[1]);
            place.left = Int32.Parse(parts[2]); place.top = Int32.Parse(parts[3]); place.right = Int32.Parse(parts[4]); place.bottom = Int32.Parse(parts[5]);
            place.leastX = place.leastY = place.mostX = place.mostY = -1;
            // 2 and 6 minimize, and the one that does not bring another window forward is enough.
            if (place.show == 2) place.show = 7;
            return SetWindowPlacement(window, ref place);
        }
        var found = new Dictionary<string, object>();
        foreach (object item in (IEnumerable)request["windows"])
        {
            var place = new Placement();
            place.length = Marshal.SizeOf(typeof(Placement));
            if (GetWindowPlacement(new IntPtr(Int64.Parse((string)item)), ref place))
                found[(string)item] = place.show + " " + (place.flags & 2) + " " + place.left + " " + place.top + " " + place.right + " " + place.bottom;
        }
        return found;
    }

    [DllImport("user32.dll")] private static extern bool GetWindowPlacement(IntPtr window, ref Placement place);
    [DllImport("user32.dll")] private static extern bool SetWindowPlacement(IntPtr window, ref Placement place);
}
