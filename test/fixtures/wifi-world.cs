using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;

// Stands in for the Wi-Fi calls of Windows, with its lists laid out byte by byte as Windows does. No real adapter is asked or changed.
internal static class WifiWorld
{
    private sealed class Made : Wireless.Radio
    {
        public int Opened, Seen, Adapter = 4, Count = 1, Software = 1, Given, Freed;
        public string On = "Home", Done = "";
        private IntPtr Block(int size) { Given++; IntPtr data = Marshal.AllocHGlobal(size); for (int i = 0; i < size; i++) Marshal.WriteByte(data, i, 0); return data; }
        private static void Text(IntPtr data, int at, string text) { Marshal.Copy(Encoding.Unicode.GetBytes(text), 0, new IntPtr(data.ToInt64() + at), text.Length * 2); }
        public override int Open() { return Opened; }
        public override void Close() { Done += "close "; }
        public override void Free(IntPtr data) { Freed++; Marshal.FreeHGlobal(data); }
        public override int Adapters(out IntPtr list)
        {
            list = Block(8 + 532 * Count);
            Marshal.WriteInt32(list, Count);
            for (int i = 0; i < Count; i++) { Marshal.WriteByte(list, 8 + 532 * i, (byte)(7 + i)); Text(list, 8 + 532 * i + 16, "Some adapter"); Marshal.WriteInt32(list, 8 + 532 * i + 528, Adapter); }
            return 0;
        }
        public override int Scan(Guid adapter) { Done += "scan "; return 0; }
        public override int Around(Guid adapter, out IntPtr list)
        {
            list = IntPtr.Zero;
            if (Seen != 0) return Seen;
            var all = new[] { new object[] { "", "Home", 60, 1, 0 }, new object[] { "Home", "Home", 62, 1, 3 }, new object[] { "", "Caf\u00e9\u0007 \u202eGuest", 90, 0, 0 }, new object[] { "", "", 99, 1, 0 }, new object[] { "Work 2", "Work", 35, 1, 2 } };
            list = Block(8 + 628 * all.Length);
            Marshal.WriteInt32(list, all.Length);
            for (int i = 0; i < all.Length; i++)
            {
                int at = 8 + 628 * i;
                byte[] name = Encoding.UTF8.GetBytes((string)all[i][1]);
                Text(list, at, (string)all[i][0]);
                Marshal.WriteInt32(list, at + 512, name.Length);
                Marshal.Copy(name, 0, new IntPtr(list.ToInt64() + at + 516), name.Length);
                Marshal.WriteInt32(list, at + 604, (int)all[i][2]);
                Marshal.WriteInt32(list, at + 608, (int)all[i][3]);
                Marshal.WriteInt32(list, at + 620, (int)all[i][4]);
            }
            return 0;
        }
        public override int Known(Guid adapter, out IntPtr list)
        {
            list = Block(8 + 516 * 3);
            Marshal.WriteInt32(list, 3);
            Text(list, 8, "Work 2"); Text(list, 8 + 516, "Home"); Text(list, 8 + 1032, "Far away");
            return 0;
        }
        public override int Current(Guid adapter, out IntPtr data) { data = Block(604); Text(data, 8, On); Marshal.WriteInt32(data, 576, 62); return 0; }
        public override int Switched(Guid adapter, out IntPtr data) { data = Block(772); Marshal.WriteInt32(data, 1); Marshal.WriteInt32(data, 8, Software); Marshal.WriteInt32(data, 12, 1); return 0; }
        public override int Join(Guid adapter, string profile) { Done += "join " + profile + " "; return 0; }
        public override int Leave(Guid adapter) { Done += "leave "; return 0; }
    }

    private static int Main()
    {
        Show("list", new Made { Adapter = 1 });
        Show("hidden", new Made { Seen = 5 });
        Show("off", new Made { Software = 2, Seen = unchecked((int)0x80342002) });
        Show("state", new Made { Adapter = 1 });
        Show("joining", new Made { Adapter = 7 });
        Show("join", new Made());
        Show("stranger", new Made());
        Show("leave", new Made { Adapter = 1 });
        Show("idle", new Made());
        Show("none", new Made { Count = 0 });
        Show("stopped", new Made { Opened = 1062 });
        return 0;
    }

    private static void Show(string kind, Made made)
    {
        Wireless.Make = delegate { return made; };
        var request = new Dictionary<string, object> { { "what", kind == "hidden" || kind == "off" || kind == "none" || kind == "stopped" ? "list" : kind == "joining" ? "state" : kind == "stranger" ? "join" : kind == "idle" ? "leave" : kind }, { "profile", kind == "stranger" ? "Nobody" : "Home" } };
        object said = Wireless.Do(request);
        Console.OutputEncoding = new UTF8Encoding(false); Console.WriteLine(new JavaScriptSerializer().Serialize(new { kind = kind, said = said, done = made.Done.Trim(), leaked = made.Given - made.Freed }));
    }
}
