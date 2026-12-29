using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;
using System.Windows.Forms;

// A small game for measuring speed. In "game" the pad turns red and Space must answer.
// In "chase" a striped picture jumps around and must be clicked.
// In "catch" a ball falls and a paddle moved with Left and Right must catch it. A miss ends the round until Space. No real app reports these numbers.
internal sealed class Fixture : Form
{
    private readonly string folder;
    private readonly Label pad;
    private readonly JavaScriptSerializer json = new JavaScriptSerializer();
    private int early, hits, misses, hops, run, best;
    private bool hopping;
    private Point spot;
    private readonly List<int> reactions = new List<int>();

    [STAThread]
    private static void Main(string[] args)
    {
        SetProcessDpiAwarenessContext(new IntPtr(-4));
        Application.EnableVisualStyles();
        Application.Run(new Fixture(args[0], args[1], args[2]));
    }

    private Fixture(string folder, string mode, string title)
    {
        this.folder = folder;
        Text = title;
        BackColor = Color.FromArgb(222, 235, 240);
        WindowState = FormWindowState.Maximized;
        TopMost = true;
        pad = new Label { Bounds = new Rectangle(44, 60, 580, 216), BorderStyle = BorderStyle.FixedSingle, BackColor = Color.AliceBlue };
        Controls.Add(pad);
        if (mode == "chase") Chase(); else if (mode == "look") Look(); else if (mode == "catch") Catch(); else Game();
        Shown += delegate { Activate(); };
        var timer = new Timer { Interval = 100 };
        timer.Tick += delegate { Report(); };
        timer.Start();
    }

    private void Chase()
    {
        // A striped sprite jumps around over a busy background. Clicks on it are hits.
        var random = new Random(9);
        pad.Bounds = new Rectangle(30, 90, 900, 560);
        var noise = new Bitmap(900, 560);
        using (Graphics g = Graphics.FromImage(noise))
            for (int i = 0; i < 900; i++) using (var brush = new SolidBrush(Color.FromArgb(random.Next(256), random.Next(256), random.Next(256))))
                g.FillRectangle(brush, random.Next(900), random.Next(560), 12 + random.Next(50), 12 + random.Next(50));
        var sprite = new Bitmap(56, 56);
        using (Graphics g = Graphics.FromImage(sprite))
        {
            g.Clear(Color.Black);
            g.FillEllipse(Brushes.Gold, 4, 4, 48, 48);
            g.FillRectangle(Brushes.Crimson, 12, 14, 12, 12);
            g.FillRectangle(Brushes.Crimson, 34, 14, 12, 12);
            g.FillRectangle(Brushes.White, 14, 36, 28, 6);
        }
        spot = new Point(300, 200);
        pad.Paint += delegate(object sender, PaintEventArgs args) { args.Graphics.DrawImageUnscaled(noise, 0, 0); args.Graphics.DrawImageUnscaled(sprite, spot); };
        var hop = new Timer { Interval = 450 };
        hop.Tick += delegate { if (!hopping) return; spot = new Point(random.Next(840), random.Next(500)); hops++; pad.Refresh(); };
        hop.Start();
        pad.MouseDown += delegate(object sender, MouseEventArgs args) {
            hopping = true;
            if (new Rectangle(spot, sprite.Size).Contains(args.Location)) hits++; else misses++;
        };
    }

    // As in a game seen through the eyes of its figure: the mouse turns the view, and the target walks around.
    private void Look()
    {
        FormBorderStyle = FormBorderStyle.None;
        Controls.Remove(pad);
        DoubleBuffered = true;
        double x = 260, y = 120, turned = 0, tilted = 0;
        var clock = System.Diagnostics.Stopwatch.StartNew();
        Paint += delegate(object sender, PaintEventArgs args) { args.Graphics.FillEllipse(Brushes.Crimson, (float)(ClientSize.Width / 2 + x - turned - 20), (float)(ClientSize.Height / 2 + y - tilted - 20), 40, 40); };
        var play = new Timer { Interval = 10 };
        play.Tick += delegate {
            Point middle = PointToScreen(new Point(ClientSize.Width / 2, ClientSize.Height / 2)), now = Cursor.Position;
            turned += (now.X - middle.X) * 0.8;
            tilted += (now.Y - middle.Y) * 0.8;
            if (now != middle) Cursor.Position = middle;
            double seconds = clock.ElapsedMilliseconds / 1000.0;
            x = 260 * Math.Cos(seconds * 0.7); y = 120 * Math.Sin(seconds * 0.9);
            hops++;
            if (Math.Abs(x - turned) < 25 && Math.Abs(y - tilted) < 25) hits++; else misses++;
            Invalidate();
        };
        play.Start();
    }

    // hits: balls caught, misses: rounds lost, run and best: balls caught in this round and in the best one.
    private void Catch()
    {
        // As large as the game, so that it does not fill the screen of the person at the PC.
        WindowState = FormWindowState.Normal;
        FormBorderStyle = FormBorderStyle.FixedSingle;
        ClientSize = new Size(640, 640);
        pad.Bounds = new Rectangle(0, 0, 640, 640);
        pad.BackColor = Color.FromArgb(40, 60, 90);
        var random = new Random(3);
        double ballX = 320, ballY = 0, paddle = 320;
        bool left = false, right = false, over = false;
        var picture = new Bitmap(640, 640);
        var clock = System.Diagnostics.Stopwatch.StartNew();
        long last = 0;
        pad.Paint += delegate(object sender, PaintEventArgs args) {
            using (Graphics g = Graphics.FromImage(picture))
            {
                g.Clear(over ? Color.DarkRed : pad.BackColor);
                if (over) using (var font = new Font("Segoe UI", 60f, FontStyle.Bold)) g.DrawString("GAME OVER", font, Brushes.White, 40, 240);
                else
                {
                    g.FillEllipse(Brushes.Gold, (float)ballX - 22, (float)ballY - 22, 44, 44);
                    g.FillRectangle(Brushes.White, (float)paddle - 65, 606, 130, 34);
                }
            }
            args.Graphics.DrawImageUnscaled(picture, 0, 0);
        };
        KeyPreview = true;
        KeyDown += delegate(object sender, KeyEventArgs args) {
            if (args.KeyCode == Keys.Left) left = true;
            if (args.KeyCode == Keys.Right) right = true;
            if (args.KeyCode == Keys.Space && over) { over = false; run = 0; ballY = 0; ballX = 40 + random.Next(560); }
        };
        KeyUp += delegate(object sender, KeyEventArgs args) { if (args.KeyCode == Keys.Left) left = false; if (args.KeyCode == Keys.Right) right = false; };
        Deactivate += delegate { left = right = false; };
        var play = new Timer { Interval = 10 };
        play.Tick += delegate {
            // By the clock, so that a slow PC does not make the game slower.
            double seconds = Math.Min(0.1, (clock.ElapsedMilliseconds - last) / 1000.0);
            last = clock.ElapsedMilliseconds;
            if (over) return;
            paddle = Math.Max(65, Math.Min(575, paddle + ((right ? 1 : 0) - (left ? 1 : 0)) * 900 * seconds));
            ballY += 520 * seconds;
            if (ballY >= 600)
            {
                if (Math.Abs(ballX - paddle) < 80) { hits++; run++; best = Math.Max(best, run); ballY = 0; ballX = 40 + random.Next(560); }
                else { misses++; over = true; }
            }
            pad.Invalidate();
        };
        play.Start();
    }

    private void Game()
    {
        // The pad turns red at uneven moments. Space must answer, and the delay is recorded.
        var clock = System.Diagnostics.Stopwatch.StartNew();
        var random = new Random(4);
        bool lit = false;
        long shown = 0, next = 900;
        var play = new Timer { Interval = 5 };
        play.Tick += delegate {
            if (lit || clock.ElapsedMilliseconds < next) return;
            lit = true;
            pad.BackColor = Color.FromArgb(220, 20, 30);
            pad.Refresh();
            shown = clock.ElapsedMilliseconds;
        };
        play.Start();
        KeyPreview = true;
        KeyDown += delegate(object sender, KeyEventArgs args) {
            if (args.KeyCode != Keys.Space) return;
            if (!lit) { early++; return; }
            reactions.Add((int)(clock.ElapsedMilliseconds - shown));
            lit = false;
            pad.BackColor = Color.AliceBlue;
            next = clock.ElapsedMilliseconds + 250 + random.Next(500);
        };
    }

    private void Report()
    {
        Point corner = pad.PointToScreen(Point.Empty);
        var value = new {
            target = new { x = corner.X, y = corner.Y, width = pad.Width, height = pad.Height },
            early = early, hits = hits, misses = misses, hops = hops, run = run, best = best, reactions = reactions,
        };
        try { File.WriteAllText(Path.Combine(folder, "fixture.json"), json.Serialize(value)); }
        catch (IOException) { }
    }

    [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr context);
}
