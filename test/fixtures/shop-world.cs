using System;
using System.Drawing;
using System.Windows.Forms;

// A shop that draws everything itself, behind all other windows and never in front.
internal sealed class ShopWorld : Form
{
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams { get { CreateParams made = base.CreateParams; made.ExStyle |= 0x08000080; return made; } }

    private ShopWorld()
    {
        Text = "Shop";
        StartPosition = FormStartPosition.Manual;
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        Bounds = new Rectangle(0, 0, 1920, 1080);
        BackColor = Color.FromArgb(20, 30, 60);
        Paint += delegate(object sender, PaintEventArgs drawn)
        {
            using (var font = new Font("Segoe UI", 22, FontStyle.Bold, GraphicsUnit.Pixel))
                for (int i = 0; i < 12; i++)
                {
                    drawn.Graphics.DrawString("Old Sword", font, Brushes.White, 300, 100 + i * 70);
                    drawn.Graphics.DrawString("$4.99", font, Brushes.White, 860, 100 + i * 70);
                    drawn.Graphics.FillRectangle(Brushes.DarkGreen, 940, 92 + i * 70, 120, 44);
                    drawn.Graphics.DrawString("Buy", font, Brushes.White, 980, 100 + i * 70);
                }
        };
        Shown += delegate { SendToBack(); Refresh(); Console.WriteLine("ready " + Handle.ToInt64()); Console.Out.Flush(); };
    }

    [STAThread]
    private static void Main() { Application.Run(new ShopWorld()); }
}
