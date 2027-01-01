using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

// A window that treats the mouse as games do. Commands come in as lines: free, hidden, and putback choose what happens to the cursor, shift moves
// the window, and aside opens a second window in front. Everything that arrives is printed.
internal sealed class MouseWorld : Form
{
    private string mode = "free";
    private readonly Timer timer = new Timer { Interval = 8 };
    private bool gone;
    private Form second;

    private static void Say(string what) { Console.WriteLine(what); Console.Out.Flush(); }
    private Point Middle { get { return PointToScreen(new Point(ClientSize.Width / 2, ClientSize.Height / 2)); } }

    private MouseWorld()
    {
        Text = "Mouse"; StartPosition = FormStartPosition.Manual; TopMost = true; KeyPreview = true;
        FormBorderStyle = FormBorderStyle.None; BackColor = Color.DarkSlateGray;
        Rectangle all = System.Windows.Forms.Screen.PrimaryScreen.WorkingArea;
        Bounds = new Rectangle(all.X + 200, all.Y + 150, 640, 480);
        MouseDown += delegate(object from, MouseEventArgs e) { Point at = PointToScreen(e.Location); Say("down " + e.Button + " " + at.X + " " + at.Y); };
        MouseUp += delegate(object from, MouseEventArgs e) { Say("up " + e.Button); };
        KeyDown += delegate(object from, KeyEventArgs e) { Say("key " + e.KeyCode); };
        KeyUp += delegate(object from, KeyEventArgs e) { Say("keyup " + e.KeyCode); };
        timer.Tick += delegate { if (mode != "free" && ContainsFocus && System.Windows.Forms.Cursor.Position != Middle) System.Windows.Forms.Cursor.Position = Middle; };
        timer.Start();
        Shown += delegate
        {
            // Counts as a game with its own camera reads them.
            var mouse = new[] { new Device { Page = 1, Usage = 2, Flags = 0, Target = Handle } };
            RegisterRawInputDevices(mouse, 1, (uint)Marshal.SizeOf(typeof(Device)));
            Activate();
            Say("ready " + Handle.ToInt64());
        };
        var reader = new System.Threading.Thread(delegate()
        {
            string line;
            while ((line = Console.ReadLine()) != null) { string one = line; BeginInvoke((Action)delegate { Take(one); }); }
            BeginInvoke((Action)Close);
        }) { IsBackground = true };
        reader.Start();
    }

    private void Take(string what)
    {
        if (what == "shift") Left += 80;
        else if (what == "back") { Left -= 80; if (second != null) second.Close(); second = null; Activate(); }
        else if (what == "aside")
        {
            second = new Form { Text = "Aside", StartPosition = FormStartPosition.Manual, TopMost = true, FormBorderStyle = FormBorderStyle.None, Bounds = new Rectangle(Right + 10, Top, 200, 200) };
            second.MouseDown += delegate { Say("aside down"); };
            second.KeyPreview = true;
            second.KeyDown += delegate { Say("aside key"); };
            second.Show(); second.Activate();
        }
        else if (what == "close aside") { if (second != null) second.Close(); second = null; Activate(); }
        else
        {
            mode = what;
            if ((mode == "hidden") != gone) { gone = !gone; if (gone) System.Windows.Forms.Cursor.Hide(); else System.Windows.Forms.Cursor.Show(); }
        }
        Say("did " + what);
    }

    protected override void WndProc(ref Message message)
    {
        if (message.Msg == 0xFF)
        {
            var data = new byte[64]; uint size = 64, header = (uint)(8 + 2 * IntPtr.Size);
            if (GetRawInputData(message.LParam, 0x10000003, data, ref size, header) >= header + 24 && (BitConverter.ToUInt16(data, (int)header) & 1) == 0)
            {
                int x = BitConverter.ToInt32(data, (int)header + 12), y = BitConverter.ToInt32(data, (int)header + 16);
                if (x != 0 || y != 0) Say("raw " + x + " " + y);
            }
        }
        base.WndProc(ref message);
    }

    [StructLayout(LayoutKind.Sequential)] private struct Device { public ushort Page, Usage; public uint Flags; public IntPtr Target; }
    [DllImport("user32.dll")] private static extern bool RegisterRawInputDevices(Device[] devices, uint count, uint size);
    [DllImport("user32.dll")] private static extern uint GetRawInputData(IntPtr input, uint command, [Out] byte[] data, ref uint size, uint header);
    [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr context);

    [STAThread]
    private static void Main() { SetProcessDpiAwarenessContext(new IntPtr(-4)); Application.Run(new MouseWorld()); }
}
