using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Windows.Forms;

// Power plans of Windows, and when the screen goes off and the PC goes to sleep.
internal static class Power
{
    private static readonly Guid Screen = new Guid("7516b95f-f776-4464-8c53-06167f40cc99"), ScreenOff = new Guid("3c0bc021-c8a8-4e07-a973-6b14cbcb2b7e");
    private static readonly Guid Sleep = new Guid("238c9fa8-0aad-41ed-83f4-97be242c8f20"), SleepAfter = new Guid("29f6c1db-86da-48c5-9fdb-f2b67b1f44da");
    private static readonly Guid Loose = new Guid("fea3413e-7e05-4911-9a71-700331f1c294"), Character = new Guid("245d8541-3943-4422-b025-13a784f679b7");
    private static readonly Guid Ultimate = new Guid("e9a42b02-d5df-448d-aa00-03f14749eb61");
    // On newer PCs there is often one plan only, and a slider for the rest.
    private static readonly Dictionary<Guid, string> Modes = new Dictionary<Guid, string>
    {
        { new Guid("961cc777-2547-4f9d-8174-7d86181b8a7a"), "saver" }, { Guid.Empty, "balanced" },
        { new Guid("3af9b8d9-7c97-431d-ad78-34a8bfea439f"), "better" }, { new Guid("ded574b5-45a0-4f42-8737-46345c09c238"), "high" },
    };

    // plan: the id of a plan to switch to. mode: a place of the slider. screen, sleep: seconds, 0 for never, for the kind of power in battery.
    // Tells afterwards how everything really is.
    public static object Do(Dictionary<string, object> request)
    {
        if (request.ContainsKey("plan"))
        {
            var plan = new Guid((string)request["plan"]);
            Check(PowerSetActiveScheme(IntPtr.Zero, ref plan));
        }
        if (request.ContainsKey("mode"))
        {
            foreach (KeyValuePair<Guid, string> one in Modes)
                if (one.Value == (string)request["mode"]) Check(PowerSetActiveOverlayScheme(one.Key));
        }
        Guid active = Active();
        bool battery = request.ContainsKey("battery") && (bool)request["battery"], changed = false;
        if (request.ContainsKey("screen")) { Write(active, Screen, ScreenOff, battery, Convert.ToUInt32(request["screen"])); changed = true; }
        if (request.ContainsKey("sleep")) { Write(active, Sleep, SleepAfter, battery, Convert.ToUInt32(request["sleep"])); changed = true; }
        // New times count only once the plan is chosen again.
        if (changed) Check(PowerSetActiveScheme(IntPtr.Zero, ref active));

        var plans = new List<object>();
        for (uint index = 0; index < 100; index++)
        {
            var id = new byte[16];
            uint size = 16;
            if (PowerEnumerate(IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, 16, index, id, ref size) != 0) break;
            var plan = new Guid(id);
            plans.Add(new { id = plan.ToString(), name = NameOf(plan), kind = KindOf(plan), current = plan == active });
        }
        PowerStatus status = SystemInformation.PowerStatus;
        bool none = (status.BatteryChargeStatus & BatteryChargeStatus.NoSystemBattery) != 0 || status.BatteryLifePercent > 1;
        return new
        {
            plans = plans, mode = Mode(), hasBattery = !none, onBattery = !none && status.PowerLineStatus == PowerLineStatus.Offline,
            plugged = new { screen = Read(active, Screen, ScreenOff, false), sleep = Read(active, Sleep, SleepAfter, false) },
            battery = new { screen = Read(active, Screen, ScreenOff, true), sleep = Read(active, Sleep, SleepAfter, true) },
        };
    }

    private static Guid Active()
    {
        IntPtr at;
        Check(PowerGetActiveScheme(IntPtr.Zero, out at));
        try { return (Guid)Marshal.PtrToStructure(at, typeof(Guid)); }
        finally { LocalFree(at); }
    }

    // What a plan is like, also when its name is in another language or from the maker of the PC.
    private static string KindOf(Guid plan)
    {
        if (plan == Ultimate) return "ultimate";
        Guid group = Loose, setting = Character;
        uint value;
        return PowerReadACValueIndex(IntPtr.Zero, ref plan, ref group, ref setting, out value) != 0 ? "" : value == 0 ? "saver" : value == 1 ? "high" : value == 2 ? "balanced" : "";
    }

    private static string NameOf(Guid plan)
    {
        uint size = 0;
        PowerReadFriendlyName(IntPtr.Zero, ref plan, IntPtr.Zero, IntPtr.Zero, null, ref size);
        if (size < 2) return "";
        var text = new byte[size];
        return PowerReadFriendlyName(IntPtr.Zero, ref plan, IntPtr.Zero, IntPtr.Zero, text, ref size) != 0 ? "" : System.Text.Encoding.Unicode.GetString(text).TrimEnd('\0');
    }

    // Null where this version of Windows has no such slider.
    private static string Mode()
    {
        try
        {
            Guid mode;
            string name;
            return PowerGetActualOverlayScheme(out mode) == 0 && Modes.TryGetValue(mode, out name) ? name : null;
        }
        catch (EntryPointNotFoundException) { return null; }
    }

    private static object Read(Guid plan, Guid group, Guid setting, bool battery)
    {
        uint value;
        uint problem = battery ? PowerReadDCValueIndex(IntPtr.Zero, ref plan, ref group, ref setting, out value) : PowerReadACValueIndex(IntPtr.Zero, ref plan, ref group, ref setting, out value);
        return problem == 0 ? (object)value : null;
    }

    private static void Write(Guid plan, Guid group, Guid setting, bool battery, uint seconds)
    {
        Check(battery ? PowerWriteDCValueIndex(IntPtr.Zero, ref plan, ref group, ref setting, seconds) : PowerWriteACValueIndex(IntPtr.Zero, ref plan, ref group, ref setting, seconds));
    }

    private static void Check(uint problem)
    {
        if (problem != 0) throw new InvalidOperationException("Windows did not allow this change of its power settings.");
    }

    [DllImport("powrprof.dll")] private static extern uint PowerGetActiveScheme(IntPtr root, out IntPtr plan);
    [DllImport("powrprof.dll")] private static extern uint PowerSetActiveScheme(IntPtr root, ref Guid plan);
    [DllImport("powrprof.dll")] private static extern uint PowerEnumerate(IntPtr root, IntPtr plan, IntPtr group, uint what, uint index, [Out] byte[] found, ref uint size);
    [DllImport("powrprof.dll")] private static extern uint PowerReadFriendlyName(IntPtr root, ref Guid plan, IntPtr group, IntPtr setting, [Out] byte[] text, ref uint size);
    [DllImport("powrprof.dll")] private static extern uint PowerReadACValueIndex(IntPtr root, ref Guid plan, ref Guid group, ref Guid setting, out uint value);
    [DllImport("powrprof.dll")] private static extern uint PowerReadDCValueIndex(IntPtr root, ref Guid plan, ref Guid group, ref Guid setting, out uint value);
    [DllImport("powrprof.dll")] private static extern uint PowerWriteACValueIndex(IntPtr root, ref Guid plan, ref Guid group, ref Guid setting, uint value);
    [DllImport("powrprof.dll")] private static extern uint PowerWriteDCValueIndex(IntPtr root, ref Guid plan, ref Guid group, ref Guid setting, uint value);
    // These two are not in the documents of Windows. They are behind the slider in its settings.
    [DllImport("powrprof.dll")] private static extern uint PowerGetActualOverlayScheme(out Guid mode);
    [DllImport("powrprof.dll")] private static extern uint PowerSetActiveOverlayScheme(Guid mode);
    [DllImport("kernel32.dll")] private static extern IntPtr LocalFree(IntPtr memory);
}
