using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

// A small window in the corner of the screen that never takes the keyboard. It changes, shows a short message, and moves its picture when it is told to.
internal sealed class SightWorld : Form
{
    private readonly Label label = new Label { Text = "First", Location = new Point(10, 10), AutoSize = true, Name = "label" };
    private int top = 220, speed;
    private SightWorld()
    {
        Text = "WormDive sight test"; FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; TopMost = true; StartPosition = FormStartPosition.Manual; BackColor = Color.White; DoubleBuffered = true;
        Rectangle screen = Screen.PrimaryScreen.WorkingArea;
        Bounds = new Rectangle(screen.Right - 400, screen.Bottom - 520, 380, 500);
        Controls.Add(label);
        for (int i = 0; i < 40; i++) Controls.Add(new Button { Text = "Button " + i, Name = "b" + i, Size = new Size(70, 22), Location = new Point(10 + i % 5 * 72, 40 + i / 5 * 20) });
        var clock = new System.Windows.Forms.Timer { Interval = 15 };
        int began = Environment.TickCount, from = 0;
        clock.Tick += delegate { if (speed == 0) { began = Environment.TickCount; from = top; return; } top = from + (Environment.TickCount - began) * speed / 1000; Invalidate(); };
        clock.Start();
    }
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams { get { CreateParams all = base.CreateParams; all.ExStyle |= 0x08000080; return all; } }
    protected override void OnPaint(PaintEventArgs e)
    {
        // Something that looks like nothing else around it
        var random = new Random(5);
        for (int i = 0; i < 90; i++) using (var brush = new SolidBrush(Color.FromArgb(random.Next(256), random.Next(256), random.Next(256)))) e.Graphics.FillRectangle(brush, 100 + random.Next(150), top + random.Next(44), 12, 8);
    }
    private void Do(string line)
    {
        string[] words = line.Split(' ');
        if (words[0] == "change") label.Text = words[1];
        else if (words[0] == "move") { top += Int32.Parse(words[1]); Invalidate(); }
        else if (words[0] == "glide") speed = Int32.Parse(words[1]);
        else if (words[0] == "message")
        {
            var box = new Toast { Text = "", FormBorderStyle = FormBorderStyle.None, ShowInTaskbar = false, StartPosition = FormStartPosition.Manual, Bounds = new Rectangle(Left + 20, Bottom - 60, 200, 40), Owner = this, BackColor = Color.LightYellow };
            box.Controls.Add(new Label { Text = line.Substring(8), AutoSize = true, Location = new Point(8, 10) });
            box.Show();
            var end = new System.Windows.Forms.Timer { Interval = 350 };
            end.Tick += delegate { end.Stop(); box.Close(); };
            end.Start();
        }
        Update();
        Console.WriteLine("done");
    }
    private sealed class Toast : Form { protected override bool ShowWithoutActivation { get { return true; } } }
    [DllImport("user32.dll")] private static extern bool SetProcessDPIAware();
    [STAThread]
    private static void Main()
    {
        SetProcessDPIAware();
        var world = new SightWorld();
        world.Shown += delegate
        {
            Console.WriteLine("ready " + world.Handle.ToInt64() + " " + world.Left + " " + world.Top);
            new Thread(delegate() { string line; while ((line = Console.ReadLine()) != null) { string told = line; world.Invoke(new Action(delegate { world.Do(told); })); } world.Invoke(new Action(world.Close)); }) { IsBackground = true }.Start();
        };
        Application.Run(world);
    }
}
