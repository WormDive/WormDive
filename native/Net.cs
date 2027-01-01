using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Microsoft.Win32;

// The Wi-Fi networks around. Everything comes from Windows as numbers, because its texts are in the language of the user.
// Passwords are never read or passed on here: only networks that Windows already knows are joined.
internal static class Wireless
{
    // The calls to Windows, apart from the rest so that a test can stand in for them.
    internal class Radio
    {
        private IntPtr handle;
        public virtual int Open() { uint version; return WlanOpenHandle(2, IntPtr.Zero, out version, out handle); }
        public virtual void Close() { WlanCloseHandle(handle, IntPtr.Zero); }
        public virtual void Free(IntPtr data) { WlanFreeMemory(data); }
        public virtual int Adapters(out IntPtr list) { return WlanEnumInterfaces(handle, IntPtr.Zero, out list); }
        public virtual int Scan(Guid adapter) { return WlanScan(handle, ref adapter, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero); }
        public virtual int Around(Guid adapter, out IntPtr list) { return WlanGetAvailableNetworkList(handle, ref adapter, 0, IntPtr.Zero, out list); }
        public virtual int Known(Guid adapter, out IntPtr list) { return WlanGetProfileList(handle, ref adapter, IntPtr.Zero, out list); }
        public virtual int Current(Guid adapter, out IntPtr data) { int size; return WlanQueryInterface(handle, ref adapter, 7, IntPtr.Zero, out size, out data, IntPtr.Zero); }
        public virtual int Switched(Guid adapter, out IntPtr data) { int size; return WlanQueryInterface(handle, ref adapter, 4, IntPtr.Zero, out size, out data, IntPtr.Zero); }
        public virtual int Join(Guid adapter, string profile)
        {
            // By its saved profile, for any kind of network.
            var wanted = new Joining { Profile = profile, Kind = 3 };
            return WlanConnect(handle, ref adapter, ref wanted, IntPtr.Zero);
        }
        public virtual int Leave(Guid adapter) { return WlanDisconnect(handle, ref adapter, IntPtr.Zero); }
    }

    private const int Denied = 5, NotRunning = 1062, Connected = 1;
    internal static Func<Radio> Make = delegate { return new Radio(); };

    private sealed class Adapter { public Guid Id; public int State; }
    private sealed class Network { public string Name; public string Profile; public int Signal; public bool Locked, Here; }

    // adapter: whether there is one. on: whether its radio is. hidden: Windows keeps the networks from apps while location is off.
    public static object Do(Dictionary<string, object> request)
    {
        string what = (string)request["what"];
        Radio radio = Make();
        try
        {
            int opened = radio.Open();
            if (opened == NotRunning) return new { adapter = false };
            Check(opened);
        }
        // Some editions of Windows come without Wi-Fi.
        catch (DllNotFoundException) { return new { adapter = false }; }
        try
        {
            List<Adapter> adapters = Adapters(radio);
            if (adapters.Count == 0) return new { adapter = false };
            bool on = adapters.Exists(delegate(Adapter one) { return On(radio, one.Id); });
            switch (what)
            {
                case "scan":
                    foreach (Adapter one in adapters) radio.Scan(one.Id);
                    return new { adapter = true, on = on };
                case "list": return List(radio, adapters, on);
                case "state": return State(radio, adapters, on);
                case "join": return Join(radio, adapters, (string)request["profile"]);
                case "leave":
                    int left = 0;
                    foreach (Adapter one in adapters) if (one.State == Connected) { Check(radio.Leave(one.Id)); left++; }
                    return new { adapter = true, on = on, left = left };
                default: throw new InvalidOperationException("Unknown request.");
            }
        }
        finally { radio.Close(); }
    }

    private static object List(Radio radio, List<Adapter> adapters, bool on)
    {
        bool hidden = false;
        var found = new Dictionary<string, Network>();
        var known = new List<string>();
        foreach (Adapter one in adapters)
        {
            IntPtr data;
            int result = radio.Around(one.Id, out data);
            if (result == Denied) hidden = true;
            // Any other failure means that the radio is off or not ready, and then nothing is in reach.
            if (result == 0)
                try
                {
                    int count = Marshal.ReadInt32(data), size = Marshal.SizeOf(typeof(Around));
                    for (int i = 0; i < count; i++)
                    {
                        var item = (Around)Marshal.PtrToStructure(new IntPtr(data.ToInt64() + 8 + (long)i * size), typeof(Around));
                        string name = NameOf(item.Name);
                        if (name.Length == 0) continue;
                        Network before;
                        // Windows lists a known network twice: as it is known, and as it is seen.
                        if (!found.TryGetValue(name, out before)) found[name] = before = new Network { Name = name };
                        before.Signal = Math.Max(before.Signal, (int)item.Signal);
                        before.Locked |= item.Secure != 0;
                        before.Here |= (item.Flags & 1) != 0;
                        if (!String.IsNullOrEmpty(item.Profile)) before.Profile = item.Profile;
                    }
                }
                finally { radio.Free(data); }
            foreach (string name in Known(radio, one.Id)) if (!known.Contains(name)) known.Add(name);
        }
        var order = new List<Network>(found.Values);
        order.Sort(delegate(Network a, Network b) { return a.Here != b.Here ? (a.Here ? -1 : 1) : b.Signal != a.Signal ? b.Signal.CompareTo(a.Signal) : String.CompareOrdinal(a.Name, b.Name); });
        var networks = new List<object>();
        foreach (Network one in order) networks.Add(new { name = one.Name, profile = one.Profile, signal = one.Signal, secure = one.Locked, connected = one.Here });
        // known is in the order in which Windows prefers them.
        return new { adapter = true, on = on, hidden = hidden, networks = networks, known = known };
    }

    private static List<string> Known(Radio radio, Guid adapter)
    {
        var names = new List<string>();
        IntPtr data;
        if (radio.Known(adapter, out data) != 0) return names;
        try
        {
            int count = Marshal.ReadInt32(data);
            for (int i = 0; i < count; i++) names.Add(Marshal.PtrToStringUni(new IntPtr(data.ToInt64() + 8 + i * 516L)));
        }
        finally { radio.Free(data); }
        return names;
    }

    // state: connected, joining, or off it. profile is null while Windows does not tell.
    private static object State(Radio radio, List<Adapter> adapters, bool on)
    {
        string state = "apart", profile = null;
        int signal = 0;
        foreach (Adapter one in adapters)
        {
            if (one.State == Connected)
            {
                state = "connected";
                IntPtr data;
                if (radio.Current(one.Id, out data) == 0)
                    try { profile = Marshal.PtrToStringUni(new IntPtr(data.ToInt64() + 8)); signal = Marshal.ReadInt32(data, 576); }
                    finally { radio.Free(data); }
                break;
            }
            // Associating, discovering, and authenticating. Disconnecting is a part of changing over.
            if (one.State == 3 || one.State >= 5) state = "joining";
        }
        return new { adapter = true, on = on, state = state, profile = profile, signal = signal };
    }

    private static object Join(Radio radio, List<Adapter> adapters, string profile)
    {
        foreach (Adapter one in adapters)
            // Only under its exact name. Anything else would need a password.
            if (Known(radio, one.Id).Contains(profile)) { Check(radio.Join(one.Id, profile)); return new { adapter = true, started = true }; }
        return new { adapter = true, started = false };
    }

    private static List<Adapter> Adapters(Radio radio)
    {
        IntPtr data;
        Check(radio.Adapters(out data));
        var found = new List<Adapter>();
        try
        {
            int count = Marshal.ReadInt32(data);
            for (int i = 0; i < count; i++)
            {
                var at = new IntPtr(data.ToInt64() + 8 + i * 532L);
                found.Add(new Adapter { Id = (Guid)Marshal.PtrToStructure(at, typeof(Guid)), State = Marshal.ReadInt32(at, 528) });
            }
        }
        finally { radio.Free(data); }
        return found;
    }

    // Off when every part of the radio is switched off, by Windows or by a switch on the PC. Unknown counts as on.
    private static bool On(Radio radio, Guid adapter)
    {
        IntPtr data;
        if (radio.Switched(adapter, out data) != 0) return true;
        try
        {
            int count = Math.Min(64, Marshal.ReadInt32(data));
            for (int i = 0; i < count; i++) if (Marshal.ReadInt32(data, 8 + i * 12) != 2 && Marshal.ReadInt32(data, 12 + i * 12) != 2) return true;
            return count == 0;
        }
        finally { radio.Free(data); }
    }

    // Anybody can name a network anything, so what is no plain text is left out.
    private static string NameOf(Ssid name)
    {
        int length = (int)Math.Min(32, name.Length);
        string text;
        try { text = new UTF8Encoding(false, true).GetString(name.Text, 0, length); }
        catch (ArgumentException) { text = Encoding.GetEncoding(1252).GetString(name.Text, 0, length); }
        var plain = new StringBuilder();
        foreach (char one in text) if (!Char.IsControl(one) && Char.GetUnicodeCategory(one) != System.Globalization.UnicodeCategory.Format) plain.Append(one);
        return plain.ToString().Trim();
    }

    private static void Check(int result)
    {
        if (result == Denied) throw new InvalidOperationException("Windows did not allow that for Wi-Fi.");
        if (result != 0) throw new InvalidOperationException("Windows could not do that with Wi-Fi (" + result + ").");
    }

    [StructLayout(LayoutKind.Sequential)]
    internal struct Ssid { public uint Length; [MarshalAs(UnmanagedType.ByValArray, SizeConst = 32)] public byte[] Text; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    internal struct Around
    {
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string Profile;
        public Ssid Name;
        public int Kind, Stations, Possible, Reason, Types;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 8)] public int[] Type;
        public int More;
        public uint Signal;
        public int Secure, Way, Cipher, Flags, Reserved;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct Joining { public int Mode; [MarshalAs(UnmanagedType.LPWStr)] public string Profile; public IntPtr Name, Stations; public int Kind, Flags; }

    [DllImport("wlanapi.dll")] private static extern int WlanOpenHandle(uint version, IntPtr none, out uint got, out IntPtr handle);
    [DllImport("wlanapi.dll")] private static extern int WlanCloseHandle(IntPtr handle, IntPtr none);
    [DllImport("wlanapi.dll")] private static extern void WlanFreeMemory(IntPtr data);
    [DllImport("wlanapi.dll")] private static extern int WlanEnumInterfaces(IntPtr handle, IntPtr none, out IntPtr list);
    [DllImport("wlanapi.dll")] private static extern int WlanScan(IntPtr handle, ref Guid adapter, IntPtr name, IntPtr extra, IntPtr none);
    [DllImport("wlanapi.dll")] private static extern int WlanGetAvailableNetworkList(IntPtr handle, ref Guid adapter, int flags, IntPtr none, out IntPtr list);
    [DllImport("wlanapi.dll")] private static extern int WlanGetProfileList(IntPtr handle, ref Guid adapter, IntPtr none, out IntPtr list);
    [DllImport("wlanapi.dll")] private static extern int WlanQueryInterface(IntPtr handle, ref Guid adapter, int what, IntPtr none, out int size, out IntPtr data, IntPtr kind);
    [DllImport("wlanapi.dll")] private static extern int WlanConnect(IntPtr handle, ref Guid adapter, ref Joining wanted, IntPtr none);
    [DllImport("wlanapi.dll")] private static extern int WlanDisconnect(IntPtr handle, ref Guid adapter, IntPtr none);
}

// The way from this PC to the internet, step by step.
internal static class Line
{
    // Public name servers that answer everywhere, asked by number so that no name has to be found first.
    private static readonly string[] Outside = { "1.1.1.1", "8.8.8.8" };

    public static object Do(Dictionary<string, object> request)
    {
        switch ((string)request["what"])
        {
            case "adapter": return Adapter();
            case "router": return Router((string)request["address"]);
            case "name": return Name();
            case "outside": return Reach();
            case "web": return Web();
            case "ping": return Pings((string)request["host"], 4);
            case "forget":
                if (!DnsFlushResolverCache()) throw new InvalidOperationException("Windows could not clear the DNS cache.");
                return true;
            default: throw new InvalidOperationException("Unknown request.");
        }
    }

    // devices: real adapters that are switched on. linked: those with a cable or a Wi-Fi network. The rest is about the one that leads out.
    private static object Adapter()
    {
        int devices = 0, linked = 0;
        bool wireless = false;
        NetworkInterface way = null;
        int best = -1;
        uint index;
        if (GetBestInterface(BitConverter.ToUInt32(IPAddress.Parse(Outside[0]).GetAddressBytes(), 0), out index) == 0) best = (int)index;
        bool real = false, around = false;
        foreach (NetworkInterface one in NetworkInterface.GetAllNetworkInterfaces())
        {
            if (one.NetworkInterfaceType == NetworkInterfaceType.Loopback || one.NetworkInterfaceType == NetworkInterfaceType.Tunnel) continue;
            bool hardware = Hardware(one), up = one.OperationalStatus == OperationalStatus.Up, radio = one.NetworkInterfaceType == NetworkInterfaceType.Wireless80211;
            if (hardware) { devices++; wireless |= radio; if (up) linked++; }
            if (!up) continue;
            bool leads = Gateway(one) != null;
            // A program such as a VPN can carry everything through an adapter of its own.
            if (!hardware && IndexOf(one) == best && !leads) around = true;
            // A real one that leads out, then one of a program that does, then a real one that leads nowhere.
            int worth = (leads ? 4 : 0) + (hardware ? 2 : 0) + (IndexOf(one) == best ? 1 : 0);
            if ((leads || hardware) && (way == null || worth > (Gateway(way) != null ? 4 : 0) + (real ? 2 : 0) + (IndexOf(way) == best ? 1 : 0))) { way = one; real = hardware; }
        }
        if (way == null) return new { devices = devices, linked = linked, wireless = wireless, address = false, router = (string)null };
        bool address = false;
        foreach (UnicastIPAddressInformation one in way.GetIPProperties().UnicastAddresses)
        {
            byte[] parts = one.Address.GetAddressBytes();
            // 169.254 is what Windows makes up when nobody gives it an address.
            address |= one.Address.AddressFamily == AddressFamily.InterNetwork ? !(parts[0] == 169 && parts[1] == 254) : !one.Address.IsIPv6LinkLocal;
        }
        IPAddress router = Gateway(way);
        if (best >= 0 && real && IndexOf(way) != best && router != null) around = true;
        return new { devices = devices, linked = Math.Max(linked, 1), wireless = way.NetworkInterfaceType == NetworkInterfaceType.Wireless80211, address = address, router = router == null ? null : router.ToString(), speed = way.Speed / 1000000, around = around };
    }

    private static int IndexOf(NetworkInterface one)
    {
        try { return one.GetIPProperties().GetIPv4Properties().Index; } catch (NetworkInformationException) { return -2; }
    }

    private static IPAddress Gateway(NetworkInterface one)
    {
        IPAddress found = null;
        foreach (GatewayIPAddressInformation way in one.GetIPProperties().GatewayAddresses)
            if (!way.Address.Equals(IPAddress.Any) && !way.Address.Equals(IPAddress.IPv6Any) && (found == null || way.Address.AddressFamily == AddressFamily.InterNetwork)) found = way.Address;
        return found;
    }

    // Whether it is a device, and not made up by a program.
    private static bool Hardware(NetworkInterface one)
    {
        IntPtr row = Marshal.AllocHGlobal(1400);
        try
        {
            for (int i = 0; i < 1400; i += 4) Marshal.WriteInt32(row, i, 0);
            long id;
            var guid = new Guid(one.Id);
            if (ConvertInterfaceGuidToLuid(ref guid, out id) != 0) return true;
            Marshal.WriteInt64(row, id);
            return GetIfEntry2(row) != 0 || (Marshal.ReadByte(row, 1152) & 1) != 0;
        }
        finally { Marshal.FreeHGlobal(row); }
    }

    // Many routers ignore a ping, but each one has to tell its neighbors where it is.
    private static object Router(string address)
    {
        IPAddress router = IPAddress.Parse(address);
        long? time = Once(router, 800) ?? Once(router, 800);
        if (time != null) return new { answers = true, time = time };
        if (router.AddressFamily != AddressFamily.InterNetwork) return new { answers = false, time = (long?)null };
        var hardware = new byte[8];
        int length = hardware.Length;
        return new { answers = SendARP(BitConverter.ToUInt32(router.GetAddressBytes(), 0), 0, hardware, ref length) == 0 && length > 0, time = (long?)null };
    }

    // The place that Windows itself asks to see whether there is internet.
    private static string Probe(string name, string usual)
    {
        using (RegistryKey key = Registry.LocalMachine.OpenSubKey(@"SYSTEM\CurrentControlSet\Services\NlaSvc\Parameters\Internet"))
        {
            string found = key == null ? null : key.GetValue(name) as string;
            return String.IsNullOrEmpty(found) ? usual : found;
        }
    }

    // Asks the name server and not what Windows remembers. A server that says "no such name" works as well.
    private static object Name()
    {
        object done = Within(5000, delegate
        {
            foreach (string name in new[] { Probe("ActiveWebProbeHost", "www.msftconnecttest.com"), "www.google.com" })
            {
                IntPtr records;
                int result = DnsQuery(name, 1, 8, IntPtr.Zero, out records, IntPtr.Zero);
                if (records != IntPtr.Zero) DnsRecordListFree(records, 1);
                if (result == 0 || result == 9501 || result == 9003) return true;
            }
            return false;
        });
        return new { found = done != null && (bool)done };
    }

    private static object Reach()
    {
        foreach (string one in Outside)
        {
            long? time = Once(IPAddress.Parse(one), 1200);
            if (time != null) return new { answers = true, time = time };
        }
        // Some networks let no ping out.
        foreach (string one in Outside)
            using (var line = new TcpClient())
                try
                {
                    var clock = Stopwatch.StartNew();
                    if (line.ConnectAsync(one, 443).Wait(1500)) return new { answers = true, time = (long?)clock.ElapsedMilliseconds };
                }
                catch (AggregateException) { }
        return new { answers = false, time = (long?)null };
    }

    // ok, portal when the network answers in place of the website, or none. It goes the way that Windows is set to, with its proxy.
    private static object Web()
    {
        string first = "http://" + Probe("ActiveWebProbeHost", "www.msftconnecttest.com") + "/" + Probe("ActiveWebProbePath", "connecttest.txt");
        string state = (string)Within(4500, delegate { return Ask(first, Probe("ActiveWebProbeContent", "Microsoft Connect Test")); }) ?? "none";
        // Some networks block that one place.
        if (state == "none") state = (string)Within(4500, delegate { return Ask("http://connectivitycheck.gstatic.com/generate_204", null); }) ?? "none";
        return new { state = state };
    }

    private static string Ask(string address, string wanted)
    {
        var asked = (HttpWebRequest)WebRequest.Create(address);
        asked.AllowAutoRedirect = false;
        asked.Timeout = asked.ReadWriteTimeout = 4000;
        asked.CachePolicy = new System.Net.Cache.RequestCachePolicy(System.Net.Cache.RequestCacheLevel.NoCacheNoStore);
        try
        {
            using (var answer = (HttpWebResponse)asked.GetResponse())
            {
                if (wanted == null) return answer.StatusCode == HttpStatusCode.NoContent ? "ok" : "portal";
                using (var text = new StreamReader(answer.GetResponseStream()))
                {
                    var start = new char[wanted.Length];
                    return answer.StatusCode == HttpStatusCode.OK && text.ReadBlock(start, 0, start.Length) == start.Length && new string(start) == wanted ? "ok" : "portal";
                }
            }
        }
        // An error page is no sign-in page.
        catch (WebException) { return "none"; }
        catch (IOException) { return "none"; }
    }

    // times: one for each answer, in milliseconds. known: whether the name was found.
    private static object Pings(string host, int count)
    {
        var times = new List<long>();
        IPAddress[] places = null;
        if (String.IsNullOrEmpty(host)) places = new[] { IPAddress.Parse(Outside[0]), IPAddress.Parse(Outside[1]) };
        else
        {
            places = (IPAddress[])Within(4000, delegate { try { return Dns.GetHostAddresses(host); } catch (SocketException) { return null; } });
            if (places == null || places.Length == 0) return new { known = false, sent = 0, times = times };
            places = new[] { places[0] };
        }
        foreach (IPAddress place in places)
        {
            for (int i = 0; i < count; i++)
            {
                long? time = Once(place, 1000);
                if (time != null) times.Add(time.Value);
                if (i < count - 1) Thread.Sleep(200);
                // Nobody is there, or nobody answers pings.
                if (i == 1 && times.Count == 0) break;
            }
            if (times.Count > 0) break;
        }
        return new { known = true, sent = times.Count > 0 ? count : 2, times = times };
    }

    private static long? Once(IPAddress place, int limit)
    {
        using (var ping = new Ping())
            try { PingReply reply = ping.Send(place, limit); return reply.Status == IPStatus.Success ? (long?)reply.RoundtripTime : null; }
            catch (PingException) { return null; }
    }

    // null when it takes longer. Finding a name has no limit of its own.
    private static object Within(int limit, Func<object> work)
    {
        object result = null;
        var thread = new Thread(delegate() { try { result = work(); } catch (Exception) { } }) { IsBackground = true };
        thread.Start();
        return thread.Join(limit) ? result : null;
    }

    [DllImport("iphlpapi.dll")] private static extern int GetBestInterface(uint address, out uint index);
    [DllImport("iphlpapi.dll")] private static extern int ConvertInterfaceGuidToLuid(ref Guid guid, out long id);
    [DllImport("iphlpapi.dll")] private static extern int GetIfEntry2(IntPtr row);
    [DllImport("iphlpapi.dll")] private static extern int SendARP(uint to, uint from, byte[] hardware, ref int length);
    [DllImport("dnsapi.dll", EntryPoint = "DnsQuery_W", CharSet = CharSet.Unicode, ExactSpelling = true)] private static extern int DnsQuery(string name, ushort type, int how, IntPtr servers, out IntPtr records, IntPtr none);
    [DllImport("dnsapi.dll")] private static extern void DnsRecordListFree(IntPtr records, int how);
    [DllImport("dnsapi.dll")] private static extern bool DnsFlushResolverCache();
}
