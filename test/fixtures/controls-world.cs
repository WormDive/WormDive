using System;
using System.Drawing;
using System.Linq;
using System.Windows.Forms;

// A window with one of each kind of control, beside the screen and never in front. Each thing that happens in it is printed.
internal sealed class ControlsWorld : Form
{
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams { get { CreateParams made = base.CreateParams; made.ExStyle |= 0x08000080; return made; } }

    private static void Say(string what) { Console.WriteLine(what); Console.Out.Flush(); }

    private ControlsWorld()
    {
        Text = "Controls";
        StartPosition = FormStartPosition.Manual;
        ShowInTaskbar = false;
        Bounds = new Rectangle(-4000, -4000, 600, 500);
        var save = new Button { Text = "Save", Bounds = new Rectangle(10, 10, 80, 30) };
        save.Click += delegate { Say("saved"); };
        var other = new Button { Text = "Save", Bounds = new Rectangle(200, 10, 80, 30) };
        other.Click += delegate { Say("saved other"); };
        var gray = new Button { Text = "Gray", Enabled = false, Bounds = new Rectangle(300, 10, 80, 30) };
        var box = new CheckBox { Text = "Notifications", Bounds = new Rectangle(10, 60, 150, 30) };
        box.CheckedChanged += delegate { Say("notifications " + box.Checked); };
        var list = new ComboBox { AccessibleName = "Language", DropDownStyle = ComboBoxStyle.DropDownList, Bounds = new Rectangle(10, 110, 150, 30) };
        list.Items.AddRange(new object[] { "English", "German", "French", "French (Canada)" });
        list.SelectedIndexChanged += delegate { Say("language " + list.SelectedItem); };
        var ask = new Button { Text = "Ask", Bounds = new Rectangle(390, 10, 80, 30) };
        ask.Click += delegate { Say("asked"); using (var box2 = new Form { Text = "Sure?", StartPosition = FormStartPosition.Manual, Location = new Point(-4000, -4000), ShowInTaskbar = false }) { var end = new Timer { Interval = 5000 }; end.Tick += delegate { end.Stop(); box2.Close(); }; end.Start(); box2.ShowDialog(); } };
        var table = new ListView { AccessibleName = "People", Bounds = new Rectangle(10, 160, 400, 120), View = View.Details };
        table.Columns.Add("Name", 150);
        table.Columns.Add("Town", 150);
        for (int i = 1; i <= 60; i++) table.Items.Add(new ListViewItem(new[] { "Person " + i, i % 2 == 0 ? "Rome" : "Oslo" }));
        var size = new TrackBar { AccessibleName = "Size", Bounds = new Rectangle(10, 300, 200, 40), Minimum = 0, Maximum = 50, Value = 5 };
        var note = new TextBox { AccessibleName = "Note", Text = "before", Bounds = new Rectangle(10, 360, 200, 30) };
        var secret = new TextBox { AccessibleName = "Password", UseSystemPasswordChar = true, Bounds = new Rectangle(10, 400, 200, 30) };
        note.TextChanged += delegate { Say("note " + note.Text); };
        secret.TextChanged += delegate { Say("secret"); };
        Controls.AddRange(new Control[] { save, other, gray, box, list, ask, table, size, note, secret });
        Shown += delegate { Say("ready " + Handle.ToInt64() + " " + save.PointToScreen(Point.Empty).X + " " + save.PointToScreen(Point.Empty).Y + " " + other.PointToScreen(Point.Empty).X + " " + String.Join(" ", new Control[] { gray, box, list, ask }.Select(one => one.PointToScreen(Point.Empty).X + "," + one.PointToScreen(Point.Empty).Y + "," + one.Width + "," + one.Height))); };
    }

    [STAThread]
    private static void Main() { Application.Run(new ControlsWorld()); }
}
