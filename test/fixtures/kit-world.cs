using System;
using System.Collections.Generic;
using System.Globalization;

// Made-up fights for native/Kit.cs, all played by the same code: "side" seen from the side with keys alone, "above" seen from above with the
// mouse aiming, and "first" seen through the own eyes. Some enemies come up and hit after a moment, some rush in, and some shoot from a distance.
// There are an ordinary attack and four abilities: a strong one close up, one from a distance, one that gets through a danger, and one that heals.
// Ways to play: "before" is how it was without abilities, "kit" has them, "found" has them and has to find the enemies and the own figure by
// what moves, "feet" moves the same way but has none, "fixed" has the own figure named as a place only, and "unsaid" does not know how long they take or how far they go.
// Arguments: fight, way, seeds, minutes. One line of JSON for each seed.
internal static class KitWorld
{
    private const int Wide = 1280, High = 720;
    private const double Body = 44, Focal = 640, Delay = 40;
    private sealed class Foe { public double X, Y, Life, Speed, HitAt, Next, VX, VY, RushUntil; public int Type; }
    private sealed class Shot { public double X, Y, VX, VY, Until; public bool Mine; }
    private sealed class Shown { public double At; public List<Pilot.Seen> Things; public Func<int, int, int> Picture; public double Health, Lost; public double[] Gauges; }

    private static void Main(string[] args)
    {
        for (int seed = 0; seed < int.Parse(args[2]); seed++) Play(args[0], args[1], seed, double.Parse(args[3], CultureInfo.InvariantCulture));
    }

    private static Pilot.Seen Box(double x, double y, double w, double h, int kind) { return new Pilot.Seen { X = x, Y = y, W = w, H = h, Kind = kind }; }

    private static void Play(string fight, string way, int seed, double minutes)
    {
        var random = new Random(seed * 7919 + 17);
        bool first = fight == "first", side = fight == "side", before = way == "before", found = way == "found", standing = way == "fixed", unsaid = way == "unsaid";
        // In the first person, a length of 1 is the height of a figure, and 1 is also the size of a body everywhere else.
        double size = first ? 0.5 : Body, meX = first ? 0 : Wide / 2, meY = first ? 0 : side ? 520 : High / 2, turn = 0, tilt = 0, health = 1, lost = 0, safeUntil = 0, meVX = 0, meVY = 0, busyUntil = 0, faces = 1;
        double pace = first ? 0.0035 : 0.26;
        double[] wait = { 4000, 3000, 2500, 9000 }, ready = new double[4];
        int[] used = new int[4], early = new int[4], right = new int[4];
        string[] when = { "close", "far", "danger", "hurt" };
        double strongReach = unsaid ? 2.6 : 1.3, attackReady = 0;
        var foes = new List<Foe>(); var shots = new List<Shot>();
        int kills = 0, deaths = 0, crossed = 0, held = 0, swings = 0, hits = 0, stuck = 0;
        double least = 1e9, startedAt = -1e9, still = 0, together = 0, both = 0;

        var pilot = new Pilot(side ? Pilot.Way.Keys : first ? Pilot.Way.Camera : Pilot.Way.Cursor, side ? Pilot.Fire.None : Pilot.Fire.Hold, Wide, 90, first ? 1.2 : 0, first ? 1.2 : 0, first ? Delay : 0, first ? 1 : 0) { High = High };
        var walker = new Walker(true, false, false, Wide);
        var feet = new Feet(pilot.Style, seed);
        int has = side ? 3 : 15;
        Kit kit = null;
        if (!before)
        {
            kit = new Kit(first, !side, has, true, High);
            var list = new List<Kit.Ability>();
            for (int i = 0; i < 4; i++) list.Add(new Kit.Ability { Name = when[i], When = when[i], Every = unsaid ? 0 : wait[i], Steps = new List<Hands.Step> { new Hands.Step(Actor.Button << i | (i == 2 ? Actor.Away : 0), i == 0 ? 120 : 60) } });
            if (way == "feet") list.Clear();
            kit.Take(list, new List<Gauge>());
        }
        var movers = found ? new Movers(has) : null;
        var screen = new Queue<Shown>();
        double atX = Wide / 2, atY = High / 2, last = 0, spawn = 0, struckAt = -1e9, end = minutes * 60000, nextFrame = 0, shake = 0;
        bool down = false;
        // Where the figure stands in the picture
        double seenX = 0, seenY = 0;
        int keys = 0, buttons = 0, was = 0;
        double sentX = 0, sentY = 0;

        for (double now = 1000; now < end; now += 4)
        {
            // The game, 60 times a second
            if (now >= nextFrame)
            {
                double passed = last == 0 ? 16 : now - last; last = now; nextFrame = now + 1000 / 60.0;
                if (foes.Count < (first ? 3 : 4) && now > spawn)
                {
                    spawn = now + 700 + random.Next(1200);
                    double at = random.NextDouble() * 6.28, far = first ? 9 : 520;
                    var foe = new Foe { Type = random.Next(3), Life = 6, Speed = (first ? 0.0018 : 0.1) * (0.8 + 0.4 * random.NextDouble()), Next = now + 1500 };
                    if (first) { at = turn + (random.NextDouble() - 0.5) * 1.1; foe.X = meX + Math.Sin(at) * far; foe.Y = meY + Math.Cos(at) * far; }
                    else if (side) { foe.X = random.Next(2) == 0 ? 30 : Wide - 30; foe.Y = meY; }
                    else { foe.X = Math.Max(30, Math.Min(Wide - 30, Wide / 2 + Math.Cos(at) * 700)); foe.Y = Math.Max(30, Math.Min(High - 30, High / 2 + Math.Sin(at) * 400)); }
                    foes.Add(foe);
                }
                double goX = ((keys & 2) != 0 ? 1 : 0) - ((keys & 1) != 0 ? 1 : 0), goY = ((keys & 8) != 0 ? 1 : 0) - ((keys & 4) != 0 ? 1 : 0), slow = goX != 0 && goY != 0 ? 0.71 : 1;
                if (side) goY = 0;
                if (goX != 0) faces = goX;
                if (first) { double ahead = -goY, across = goX; goX = across * Math.Cos(turn) + ahead * Math.Sin(turn); goY = -across * Math.Sin(turn) + ahead * Math.Cos(turn); }
                double quick = now < safeUntil ? 2.2 : 1;
                meVX = goX * slow * pace * quick; meVY = goY * slow * pace * quick;
                seenX = standing ? Wide / 2 : meX; seenY = standing ? High / 2 : meY;
                if (goX == 0 && goY == 0) still += passed;
                meX += meVX * passed; meY += meVY * passed;
                if (!first) { meX = Math.Max(Body, Math.Min(Wide - Body, meX)); meY = Math.Max(Body, Math.Min(High - Body, meY)); }
                if ((buttons & 2) != 0 && down) crossed++;
                // Abilities. One that is pressed while another one is going on does nothing.
                for (int i = 0; i < 4; i++)
                {
                    if ((buttons & 1 << i) == 0 || (was & 1 << i) != 0) continue;
                    used[i]++;
                    if (now < ready[i]) { early[i]++; continue; }
                    if (now < busyUntil && i < 2) { stuck++; continue; }
                    ready[i] = now + wait[i] * 0.98; busyUntil = now + 250;
                    if (i == 2) { safeUntil = now + 450; foreach (Foe foe in foes) if (foe.HitAt > 0 || now < foe.RushUntil) { right[2]++; break; } foreach (Shot shot in shots) if (!shot.Mine && Gap(shot.X, shot.Y, meX, meY, size) < 3) { right[2]++; break; } }
                    if (i == 3) { if (health < 0.45) right[3]++; health = Math.Min(1, health + 0.5); }
                    bool any = false;
                    if (i == 0) foreach (Foe foe in foes) if (Gap(foe.X, foe.Y, meX, meY, size) < strongReach) { foe.Life -= 6; any = true; }
                    if (i == 1) { Foe to = Aimed(foes, first, side, meX, meY, turn, faces, atX + meX - seenX, atY + meY - seenY, size); if (to != null && Gap(to.X, to.Y, meX, meY, size) < 9) { to.Life -= 4; any = true; } }
                    if (any) right[i]++;
                }
                was = buttons;
                // The ordinary attack: with keys a strike ahead, with the mouse a shot that hits what is aimed at
                if (down && now > attackReady && now > busyUntil)
                {
                    attackReady = now + (side ? 300 : 250); swings++;
                    Foe to = Aimed(foes, first, side, meX, meY, turn, faces, atX + meX - seenX, atY + meY - seenY, size);
                    if (to != null && Gap(to.X, to.Y, meX, meY, size) < (side ? 0.9 : 8)) { to.Life -= 1; hits++; }
                }
                foreach (Foe foe in foes)
                {
                    double x = meX - foe.X, y = meY - foe.Y, far = Math.Max(0.001, Math.Sqrt(x * x + y * y)), gap = Gap(foe.X, foe.Y, meX, meY, size), speed = foe.Speed;
                    if (foe.HitAt > 0)
                    {
                        // It shows first, and who is out of reach by then is not hit.
                        speed = 0;
                        if (now > foe.HitAt) { foe.HitAt = 0; foe.Next = now + 900; if (gap < 0.9 && now > safeUntil) { health -= 0.12; lost += 0.12; } }
                    }
                    else if (foe.Type == 1 && gap < 6 && gap > 1 && now > foe.Next) { foe.RushUntil = now + 900; foe.Next = now + 3500; }
                    else if (foe.Type == 2 && gap < 9 && now > foe.Next)
                    {
                        foe.Next = now + 1700; double fly = first ? 0.006 : 0.36;
                        shots.Add(new Shot { X = foe.X, Y = foe.Y, VX = x / far * fly, VY = y / far * fly, Until = now + 3000 });
                    }
                    else if (gap < 0.5 && now > foe.Next) foe.HitAt = now + 350;
                    if (now < foe.RushUntil) { speed = foe.Speed * 4.5; if (gap < 0.2) { foe.RushUntil = 0; if (now > safeUntil) { health -= 0.15; lost += 0.15; } } }
                    else if (foe.Type == 2 && gap < 6 || gap < 0.15) speed = 0;
                    foe.VX = x / far * speed; foe.VY = y / far * speed;
                    foe.X += foe.VX * passed; foe.Y += foe.VY * passed;
                }
                foreach (Shot shot in shots) { shot.X += shot.VX * passed; shot.Y += shot.VY * passed; if (Gap(shot.X, shot.Y, meX, meY, size) < -0.35 * 1) { shot.Until = 0; if (now > safeUntil) { health -= 0.1; lost += 0.1; } } }
                shots.RemoveAll(delegate(Shot one) { return now > one.Until; });
                kills += foes.RemoveAll(delegate(Foe one) { return one.Life <= 0; });
                if (health <= 0) { deaths++; health = 1; foes.Clear(); shots.Clear(); spawn = now + 1000; }
                shake = random.NextDouble() - 0.5;
                // The picture
                var things = new List<Pilot.Seen>();
                if (first)
                {
                    foreach (Foe foe in foes) Project(things, foe.X - meX, foe.Y - meY, turn, tilt, 1, 0.45, 0, shake);
                    foreach (Shot shot in shots) Project(things, shot.X - meX, shot.Y - meY, turn, tilt, 0.25, 0.25, 1, shake);
                }
                else
                {
                    double moveX = standing ? Wide / 2 - meX : 0, moveY = standing ? (side ? 520 : High / 2) - meY : 0;
                    foreach (Foe foe in foes) things.Add(Box(foe.X + moveX, foe.Y + moveY + shake, Body, Body, 0));
                    foreach (Shot shot in shots) things.Add(Box(shot.X + moveX, shot.Y + moveY, 14, 14, 1));
                    things.Add(standing ? Box(Wide / 2, side ? 520 : High / 2, 32, 32, 2) : Box(meX, meY, Body, Body, 2));
                }
                screen.Enqueue(new Shown { At = now + Delay, Things = things, Health = Math.Max(0, health), Lost = lost, Picture = found ? Draw(things) : null });
            }

            // The player, as native/Skills.cs does it
            List<Pilot.Seen> main = null;
            Shown look = null;
            while (screen.Count > 0 && screen.Peek().At <= now) look = screen.Dequeue();
            if (look != null)
            {
                main = look.Things;
                if (found) { main = new List<Pilot.Seen>(); movers.Look(look.Picture, Wide, High, now, true, true, 0, 0, main); }
                pilot.Look(main, now);
                if (kit != null) kit.Feel(look.Health, look.Lost, now);
            }
            List<Pilot.Course> goals = pilot.Courses(0, now), threats = pilot.Courses(1, now), own = pilot.Courses(2, now);
            if (look != null && found && own.Count > 0) { both++; if (Math.Abs(own[0].X - meX) + Math.Abs(own[0].Y - meY) < 60) together++; }
            Pilot.Course? me = own.Count > 0 ? (Pilot.Course?)own[0] : null;
            var act = new Pilot.Act();
            var next = new Walker.Keys();
            int down2 = 0;
            if (side)
            {
                if (me != null) next = walker.Decide(own[0], goals, threats, 0, 0, Wide, High, now);
                if (kit != null)
                {
                    if (look != null) kit.Look(me, goals, threats, 0, false, 0, 0, Wide, High, now);
                    down2 = kit.Decide(now);
                    if (me != null && kit.Fights) next = kit.Walk(feet, me, standing, goals, threats, 0, 0, 0, Wide, High, now);
                }
                bool near = false;
                if (me != null && !standing) foreach (Pilot.Course one in goals) if (Math.Abs(one.X - own[0].X) < (one.W + own[0].W) / 2 + own[0].W * 0.8) near = true;
                if (standing && kit != null && kit.Within(0.8)) near = true;
                if (near && now - struckAt > 220) { struckAt = now; if (kit != null) kit.Strike(now); }
                down = now < struckAt + 60 && (down2 & 32) == 0;
            }
            else
            {
                act = pilot.Decide(main, now, atX, atY);
                double x, y, w, h;
                if (kit != null)
                {
                    if (look != null) { kit.Look(me, goals, threats, pilot.Current, (keys & 4) != 0, first ? -Wide / 2 : 0, first ? -High / 2 : 0, first ? Wide / 2 : Wide, first ? High / 2 : High, now); pilot.Prefer = kit.Near; }
                    kit.Aimed = pilot.Aim(now, out x, out y, out w, out h) && Math.Abs(x - (first ? 0 : atX)) < w * 0.75 + 10 && Math.Abs(y - (first ? 0 : atY)) < h * 0.75 + 10;
                    down2 = kit.Decide(now);
                }
                // The second ability is on a button of the mouse.
                down = act.Down && (down2 & 32) == 0;
                if (kit != null && down && now - struckAt > 500) { struckAt = now; kit.Strike(now); }
                if (first) { sentX += act.Dx; sentY += act.Dy; turn += act.Dx * 1.2 / Focal; tilt += act.Dy * 1.2 / Focal; }
                else if (act.Move) { atX = act.X; atY = act.Y; }
                bool aims = pilot.Aim(now, out x, out y, out w, out h);
                double awayX = aims && me != null ? own[0].X - x : 0, awayY = aims && me != null ? own[0].Y - y : 0;
                next = feet.Decide(aims, first ? h / High : awayX == 0 && awayY == 0 ? 0 : Math.Max(0.01, 1 - Math.Sqrt(awayX * awayX + awayY * awayY) / High), !first, awayX, awayY, look == null ? -1 : look.Health, now);
                if (kit != null && kit.Fights && (first || me != null)) next = kit.Walk(feet, me, standing, goals, threats, pilot.Current, 0, 0, Wide, High, now);
            }
            keys = (next.Left ? 1 : 0) | (next.Right ? 2 : 0) | (next.Up ? 4 : 0) | (next.Down ? 8 : 0);
            if (movers != null && me == null) { int trial = movers.Try(now); if (trial != 0) keys = trial; }
            if (kit != null && kit.Steers && (down2 & 15) != 0) keys = down2 & 15;
            if (movers != null) movers.Pressed(keys, now);
            int pressed = down2 / 16 & 15;
            if (pressed != 0 && held == 0) { least = Math.Min(least, now - startedAt); startedAt = now; }
            held = pressed;
            buttons = pressed;
            // A menu in the middle: everything is let go at once, and nothing of it comes back by itself.
            if (kit != null && pressed != 0 && random.Next(4000) == 0) { kit.Rest(); if (kit.Held != 0 || kit.Steers) crossed += 1000; }
        }
        if (kit != null) kit.Rest();
        Func<int[], string> list2 = delegate(int[] all) { return string.Join(",", Array.ConvertAll(all, delegate(int one) { return one.ToString(); })); };
        Console.WriteLine(string.Format(CultureInfo.InvariantCulture, "{{\"kills\":{0},\"deaths\":{1},\"lost\":{2:0.00},\"used\":[{3}],\"early\":[{4}],\"right\":[{5}],\"crossed\":{6},\"gap\":{7:0},\"down\":{8},\"still\":{9:0.00},\"struck\":{10},\"swings\":{11},\"hits\":{12},\"reach\":{13:0.00},\"wait\":{14:0},\"stuck\":{15},\"own\":{16:0.00},\"gained\":[{17}],\"dangers\":{18}}}",
            kills, deaths, lost, list2(used), list2(early), list2(right), crossed, least > 1e8 ? 0 : least, kit == null ? 0 : kit.Held, still / end, kit == null ? 0 : kit.Struck, swings, hits, kit == null || way == "feet" ? 0 : kit.Abilities[0].Reach, kit == null || way == "feet" ? 0 : kit.Abilities[0].Wait, stuck, both > 0 ? together / both : 0, kit == null ? "" : string.Join(",", kit.Abilities.ConvertAll(delegate(Kit.Ability one) { return one.Gained.ToString(); }).ToArray()), kit == null ? 0 : kit.Dangers));
    }

    // From edge to edge, in sizes of a body
    private static double Gap(double x, double y, double meX, double meY, double size) { return Math.Sqrt((x - meX) * (x - meX) + (y - meY) * (y - meY)) / size - 1; }

    private static Foe Aimed(List<Foe> foes, bool first, bool side, double meX, double meY, double turn, double faces, double atX, double atY, double size)
    {
        Foe best = null;
        double least = 1e18;
        foreach (Foe foe in foes)
        {
            double x = foe.X - meX, y = foe.Y - meY, far = Math.Sqrt(x * x + y * y);
            bool on = first ? Math.Abs(Math.Atan2(x, y) - Around(turn, Math.Atan2(x, y))) * far < 0.35 : side ? x * faces > 0 : Math.Abs(foe.X - atX) < Body * 0.7 && Math.Abs(foe.Y - atY) < Body * 0.7;
            if (on && far < least) { least = far; best = foe; }
        }
        return best;
    }
    private static double Around(double angle, double near) { return near + Math.IEEERemainder(angle - near, 2 * Math.PI); }

    private static void Project(List<Pilot.Seen> things, double x, double y, double turn, double tilt, double tall, double wide, int kind, double shake)
    {
        double ahead = x * Math.Sin(turn) + y * Math.Cos(turn), across = x * Math.Cos(turn) - y * Math.Sin(turn);
        if (ahead < 0.3) return;
        double left = Math.Max(-Wide / 2, (across - wide / 2) / ahead * Focal), right = Math.Min(Wide / 2, (across + wide / 2) / ahead * Focal), middle = -Math.Tan(tilt) * Focal, top = Math.Max(-High / 2, middle - tall / 2 / ahead * Focal), bottom = Math.Min(High / 2, middle + tall / 2 / ahead * Focal);
        if (right - left < 3 || bottom - top < 3) return;
        things.Add(Box((left + right) / 2 + shake, (top + bottom) / 2, right - left, bottom - top, kind));
    }

    private static Func<int, int, int> Draw(List<Pilot.Seen> things)
    {
        List<Pilot.Seen> all = new List<Pilot.Seen>(things);
        return delegate(int x, int y)
        {
            foreach (Pilot.Seen one in all) if (Math.Abs(x - one.X) <= one.W / 2 && Math.Abs(y - one.Y) <= one.H / 2) return one.Kind == 2 ? 0x40D060 : one.Kind == 1 ? 0xF0E040 : 0xD04030;
            return 0x202830 + ((x / 40 * 7919 ^ y / 40 * 104729) & 0x0F0F0F);
        };
    }
}
