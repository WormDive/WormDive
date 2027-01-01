using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;

// Draws words the way apps do that draw themselves: over a busy picture, with an edge around the letters. Prints where they are:
// the number of the picture, the word, x, y, width, and height.
internal static class Words
{
    private static void Main(string[] args)
    {
        string[][] pictures = { new[] { "Back", "Load", "Go", "Skip", "Continue" }, new[] { "Play", "Use", "Retry", "OK", "Other ways" }, new[] { "Exit", "Next", "Equip", "Ready", "No thanks" } };
        for (int number = 0; number < pictures.Length; number++)
            using (var picture = new Bitmap(1600, 900, PixelFormat.Format24bppRgb))
            using (Graphics graphics = Graphics.FromImage(picture))
            {
                var random = new Random(number * 7 + 3);
                graphics.SmoothingMode = SmoothingMode.AntiAlias;
                graphics.Clear(Color.FromArgb(random.Next(120), random.Next(120), random.Next(120)));
                for (int i = 0; i < 240; i++)
                    using (var brush = new SolidBrush(Color.FromArgb(random.Next(120, 256), random.Next(256), random.Next(256), random.Next(256))))
                    {
                        float x = random.Next(-100, 1600), y = random.Next(-100, 900), size = random.Next(10, 190);
                        if (i % 3 == 0) graphics.FillRectangle(brush, x, y, size, size * 0.6f); else graphics.FillEllipse(brush, x, y, size, size);
                    }
                for (int i = 0; i < 5; i++)
                    using (var path = new GraphicsPath())
                    using (var family = new FontFamily("Segoe UI"))
                    using (var edge = new Pen(Color.Black, 7) { LineJoin = LineJoin.Round })
                    {
                        path.AddString(pictures[number][i], family, (int)FontStyle.Bold, number == 2 ? 64 : 34, PointF.Empty, StringFormat.GenericTypographic);
                        RectangleF place = path.GetBounds();
                        using (var move = new Matrix()) { move.Translate(180 + random.Next(800) - place.X, 70 + i * 165 - place.Y); path.Transform(move); }
                        place = path.GetBounds();
                        graphics.DrawPath(edge, path);
                        graphics.FillPath(Brushes.White, path);
                        Console.WriteLine(number + "|" + pictures[number][i] + "|" + (int)place.X + "|" + (int)place.Y + "|" + (int)place.Width + "|" + (int)place.Height);
                    }
                picture.Save(args[0] + "\\" + number + ".png");
            }
    }
}
