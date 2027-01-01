using System;
using System.Drawing;
using System.Windows.Forms;

// A form with a secret field, beside the screen and never in front.
internal sealed class ShownWorld : Form
{
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams { get { CreateParams made = base.CreateParams; made.ExStyle |= 0x08000080; return made; } }

    private ShownWorld()
    {
        Text = "Form";
        StartPosition = FormStartPosition.Manual;
        ShowInTaskbar = false;
        Bounds = new Rectangle(-4000, -4000, 600, 400);
        var group = new GroupBox { Text = "Address", Bounds = new Rectangle(10, 10, 500, 130) };
        group.Controls.AddRange(new Control[] { new Label { Text = "Town", Bounds = new Rectangle(10, 20, 60, 20) }, new TextBox { Text = "Oslo", Bounds = new Rectangle(80, 20, 150, 20) },
            new Label { Text = "Password", Bounds = new Rectangle(10, 50, 60, 20) }, new TextBox { Text = "hunter2", UseSystemPasswordChar = true, AccessibleName = "Password field", Bounds = new Rectangle(80, 50, 150, 20) },
            new CheckBox { Text = "Remember", Checked = true, Bounds = new Rectangle(10, 90, 100, 20) } });
        var table = new ListView { AccessibleName = "People", Bounds = new Rectangle(10, 160, 400, 120), View = View.Details };
        table.Columns.Add("Name", 150);
        table.Columns.Add("Home", 150);
        for (int i = 1; i <= 5; i++) table.Items.Add(new ListViewItem(new[] { "Person " + i, i % 2 == 0 ? "Rome" : "Bergen" }));
        Controls.AddRange(new Control[] { group, table });
        Shown += delegate { Console.WriteLine("ready " + Handle.ToInt64()); Console.Out.Flush(); };
    }

    [STAThread]
    private static void Main() { Application.Run(new ShownWorld()); }
}
