using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;

// Pictures of a bag with five rows of four things, of which three rows are in view. What lies under a made-up mouse shows its details beside it.
// Takes "move x y", "scroll", and "cut x y width height" as lines and answers each one with a picture. No window opens, and the real mouse means nothing to it.
internal sealed class Bag
{
    private const int Side = 80, Left0 = 40, Top0 = 40, Across = 4, Rows = 5, View = 3;
    private Point mouse = new Point(-1, -1);
    private int down;
    private readonly Bitmap picture = new Bitmap(900, 600, PixelFormat.Format32bppRgb);

    private void Draw()
    {
        using (Graphics graphics = Graphics.FromImage(picture)) Draw(graphics);
    }

    private void Draw(Graphics graphics)
    {
        graphics.Clear(Color.FromArgb(24, 26, 32));
        graphics.TextRenderingHint = TextRenderingHint.AntiAlias;
        var field = new Rectangle(Left0, Top0, Across * Side, View * Side);
        graphics.SetClip(field);
        for (int i = 0; i < Across * Rows; i++)
        {
            var cell = new Rectangle(Left0 + i % Across * Side, Top0 + i / Across * Side - down, Side, Side);
            using (var ground = new SolidBrush(Color.FromArgb(44, 46, 54))) graphics.FillRectangle(ground, cell);
            using (var edge = new Pen(i == 5 ? Color.FromArgb(235, 185, 45) : Color.FromArgb(92, 94, 102), 4)) graphics.DrawRectangle(edge, cell.X + 2, cell.Y + 2, Side - 5, Side - 5);
            using (var color = new SolidBrush(Color.FromArgb(90 + i * 67 % 160, 90 + i * 101 % 160, 90 + i * 37 % 160)))
                if (i % 3 == 0) graphics.FillEllipse(color, cell.X + 20, cell.Y + 18 + i % 5 * 2, 38, 40 - i % 7);
                else if (i % 3 == 1) graphics.FillRectangle(color, cell.X + 22 + i % 4 * 2, cell.Y + 20, 30, 38 - i % 5);
                else graphics.FillPolygon(color, new[] { new Point(cell.X + 40, cell.Y + 16 + i % 6), new Point(cell.X + 60, cell.Y + 60), new Point(cell.X + 20, cell.Y + 60) });
        }
        graphics.ResetClip();
        if (!field.Contains(mouse)) return;
        int number = (mouse.Y - Top0 + down) / Side * Across + (mouse.X - Left0) / Side;
        string[] names = { "Silver Ring", "Copper Shield", "Hunting Knife", "Leather Boots" };
        var panel = new Rectangle(mouse.X + 24, mouse.Y + 18, 260, 118);
        using (var ground = new SolidBrush(Color.FromArgb(12, 12, 16))) graphics.FillRectangle(ground, panel);
        using (var large = new Font("Segoe UI", 20, FontStyle.Bold, GraphicsUnit.Pixel))
        using (var usual = new Font("Segoe UI", 17, FontStyle.Regular, GraphicsUnit.Pixel))
        {
            graphics.DrawString(names[number % 4], large, Brushes.White, panel.X + 12, panel.Y + 10);
            graphics.DrawString("Power", usual, Brushes.White, panel.X + 12, panel.Y + 44);
            graphics.DrawString((100 + number * 7).ToString(), usual, Brushes.White, panel.X + 200, panel.Y + 44);
            graphics.DrawString("Cannot be traded", usual, Brushes.White, panel.X + 12, panel.Y + 76);
        }
    }

    // The colors of a part, as red, green, and blue one after the other
    private string Cut(int x, int y, int width, int height)
    {
        var colors = new byte[width * height * 3];
        for (int i = 0; i < width * height; i++)
        {
            Color color = picture.GetPixel(x + i % width, y + i / width);
            colors[i * 3] = color.R; colors[i * 3 + 1] = color.G; colors[i * 3 + 2] = color.B;
        }
        return Convert.ToBase64String(colors);
    }

    private static void Main()
    {
        var bag = new Bag();
        bag.Draw();
        string line;
        while ((line = Console.ReadLine()) != null)
        {
            string[] words = line.Split(' ');
            var at = new int[words.Length];
            for (int i = 1; i < words.Length; i++) at[i] = Int32.Parse(words[i]);
            if (words[0] == "cut") { Console.WriteLine(bag.Cut(at[1], at[2], at[3], at[4])); continue; }
            if (words[0] == "move") bag.mouse = new Point(at[1], at[2]);
            if (words[0] == "scroll") bag.down = Math.Min((Rows - View) * Side, bag.down + 110);
            bag.Draw();
            using (var memory = new MemoryStream())
            {
                bag.picture.Save(memory, ImageFormat.Png);
                Console.WriteLine(Convert.ToBase64String(memory.ToArray()));
            }
        }
    }
}
