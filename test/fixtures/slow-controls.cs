using System;
using System.Drawing;
using System.Linq;
using System.Threading;
using System.Windows.Forms;

// A window beside the screen, never in front, with controls that take their time. Each thing that happens in it is printed.
internal sealed class SlowControls : Form
{
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams { get { CreateParams made = base.CreateParams; made.ExStyle |= 0x08000080; return made; } }

    private static void Say(string what) { Console.WriteLine(what); Console.Out.Flush(); }

    // Says what it is called only after a few seconds, once.
    private sealed class Sleepy : Button
    {
        public static volatile bool Tired;
        protected override void WndProc(ref Message m)
        {
            if (m.Msg == 0x003D && Tired) { Tired = false; Thread.Sleep(3600); }
            base.WndProc(ref m);
        }
    }

    private SlowControls()
    {
        Text = "Slow controls";
        StartPosition = FormStartPosition.Manual;
        ShowInTaskbar = false;
        Bounds = new Rectangle(-4000, -4000, 500, 300);
        // Shows its new state only a moment after it was pressed, as apps do that ask a server first.
        var late = new CheckBox { Text = "Late", AutoCheck = false, Bounds = new Rectangle(10, 10, 120, 30) };
        late.Click += delegate
        {
            Say("turned");
            var wait = new System.Windows.Forms.Timer { Interval = 150 };
            wait.Tick += delegate { wait.Stop(); late.Checked = !late.Checked; Say("late " + late.Checked); };
            wait.Start();
        };
        var sleepy = new Sleepy { Text = "Sleepy", Bounds = new Rectangle(10, 60, 120, 30) };
        sleepy.Click += delegate { Say("pressed"); };
        // The number that Windows knows it by stays while its words change, as with Next and Install.
        var next = new Button { Name = "next", Text = "Install", Bounds = new Rectangle(10, 110, 120, 30) };
        next.Click += delegate { Say("installed"); };
        var list = new ComboBox { AccessibleName = "With these", DropDownStyle = ComboBoxStyle.DropDownList, Bounds = new Rectangle(10, 160, 200, 30) };
        list.Items.AddRange(new object[] { "Keep", "Remove permanently" });
        list.SelectedIndexChanged += delegate { Say("chose " + list.SelectedItem); };
        Controls.AddRange(new Control[] { late, sleepy, next, list });
        new Thread(delegate() { for (string line; (line = Console.ReadLine()) != null;) if (line == "tired") { Sleepy.Tired = true; Say("tired"); } }) { IsBackground = true }.Start();
        Shown += delegate { Say("ready " + Handle.ToInt64() + " " + String.Join(" ", new Control[] { late, sleepy, next, list }.Select(one => { Point at = one.PointToScreen(Point.Empty); return at.X + "," + at.Y + "," + one.Width + "," + one.Height; }))); };
    }

    [STAThread]
    private static void Main() { Application.Run(new SlowControls()); }
}
