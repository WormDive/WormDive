using System;
using System.Collections.Generic;
using System.Web.Script.Serialization;

// A made-up game seen from the side, for native/Ground.cs: a platform with nothing beside it, a figure that falls, and another one that often
// stands or jumps beyond the edge. Everything is drawn into a small picture, and the code only sees that picture and where the figures are.
// The small checks below try one thing each, and "round" is one short round that begins with what it is given and tells what it found out.
// Arguments: with or without, still or moving (whether the view moves), known or found (whether somebody said that it is seen from the side).
internal static class GroundWorld
{
    private const int Wide = 640, High = 360;

    private static void Main(string[] args)
    {
        var json = new JavaScriptSerializer();
        if (args[0] == "round") { Console.WriteLine(json.Serialize(Round(json.Deserialize<Dictionary<string, object>>(Console.In.ReadToEnd())))); return; }
        if (args[0] == "learn") { Console.WriteLine(json.Serialize(Learn(json.Deserialize<Dictionary<string, object>>(Console.In.ReadToEnd())))); return; }
        if (args[0] == "checks") { Console.WriteLine(json.Serialize(Checks())); return; }
        bool ice = args.Length > 3, keeps = args[0] == "with", moves = args[1] == "moving";
        int early = 0; double care = 1; int falls = 0, jumps = 0, strikes = 0; double near = 0, all = 0, air = 0; bool side = false; double wrong = 0, shorter = 0, looks = 0;
        for (int seed = 0; seed < (ice ? 8 : 4); seed++)
        {
            var random = new Random(seed + 5);
            double left = 180, right = 470, top = 240, x = 320, y = top, vx = 0, vy = 0, foeX = 400, foeY = top, goal = 400, goalUntil = 0, lostUntil = 0, view = 0, high = 0;
            int leftJumps = 2; bool upWas = false;
            var shade = new int[97];
            for (int i = 0; i < shade.Length; i++) shade[i] = random.Next(26);
            var ground = keeps ? new Ground(true, true, false, args[2] == "known" || side ? (bool?)true : null) { Care = care } : null;
            var walker = new Walker(true, true, false, Wide);
            var next = new Walker.Keys();
            double wasX = x, wasY = y;
            for (double now = 1000; now < 41000; now += 16)
            {
                all += 16;
                if (moves) { view = Math.Sin(now / 2300) * 70; high = Math.Sin(now / 1700) * 25; }
                if (now > goalUntil) { goalUntil = now + 700 + random.Next(1800); goal = left - 90 + random.NextDouble() * (right - left + 180); }
                foeX += Math.Max(-3, Math.Min(3, goal - foeX)); foeY = top - Math.Abs(Math.Sin(now / 500)) * 70;
                if (now < lostUntil) { if (ground != null) ground.Missing(now); continue; }
                // The game
                double want = ((next.Right ? 1 : 0) - (next.Left ? 1 : 0)) * 0.24;
                vx += (want - vx) * (ice ? 0.045 : 0.2); vy += 0.0016 * 16;
                if (next.Up && !upWas && leftJumps > 0) { vy = -0.52; leftJumps--; jumps++; }
                upWas = next.Up;
                x += vx * 16; double before = y; y += vy * 16;
                if (before <= top && y >= top && x > left && x < right) { y = top; vy = 0; leftJumps = 2; } else air += 16;
                if (y > High + 60) { falls++; if (seed < 4) early++; x = 320; y = top; vx = vy = 0; lostUntil = now + 1200; next = new Walker.Keys(); continue; }
                if (Math.Abs(foeX - x) < 40 && Math.Abs(foeY - y) < 50) near += 16;
                // The picture: a sky that gets darker, hills far away, the platform with its own pattern, and both figures
                double seenX = x - view, seenY = y - 20 - high, otherX = foeX - view, otherY = foeY - 20 - high;
                Func<int, int, int> at = delegate(int px, int py)
                {
                    double wx = px + view, wy = py + high; int light = 150 - py / 5;
                    if (wy > 205 + 22 * Math.Sin(wx / 60)) light -= 14;
                    if (wx > left && wx < right && wy > top && wy < top + 46) light = 62 + shade[((int)wx / 7 + (int)(wy / 9) * 13) % 97];
                    if (Math.Abs(px - otherX) < 12 && Math.Abs(py - otherY) < 20) light = 210;
                    if (Math.Abs(px - seenX) < 12 && Math.Abs(py - seenY) < 20) light = 30;
                    return light << 16 | light << 8 | light;
                };
                var me = new Pilot.Course { X = seenX, Y = seenY, VX = (seenX - wasX) / 16, VY = (seenY - wasY) / 16, W = 24, H = 40, Known = true };
                wasX = seenX; wasY = seenY;
                var goals = new List<Pilot.Course> { new Pilot.Course { X = otherX, Y = otherY, W = 24, H = 40, Known = true } };
                next = walker.Decide(me, goals, new List<Pilot.Course>(), 0, 0, Wide, High, now);
                if (ground == null) continue;
                ground.Look(at, Wide, High, me, now);
                next = ground.Keep(next, me, goals, false, now);
                ground.Pressed(next, now);
                if (ground.Known) { looks++; double one = ground.From + view - left, other = right - ground.To - view; if (one < -24 || other < -24) wrong++; if (one > 80 || other > 80) shorter++; }
            }
            if (ground != null) { side |= ground.Side == true; strikes += ground.Falls; care = ground.Care; }
        }
        Console.WriteLine("{{\"falls\":{0},\"jumps\":{1},\"near\":{2},\"air\":{3},\"side\":{4},\"wrong\":{5},\"counted\":{6},\"shorter\":{7},\"early\":{8},\"care\":{9}}}", falls, jumps, (int)(near * 100 / all), (int)(air * 100 / all), side ? "true" : "false", looks > 0 ? (int)(wrong * 100 / looks) : 100, strikes, looks > 0 ? (int)(shorter * 100 / looks) : 100, early, care.ToString("0.00", System.Globalization.CultureInfo.InvariantCulture));
    }

    private static Pilot.Course At(double x, double y, int id = 1, double vx = 0, double vy = 0, double w = 24, double h = 40) { return new Pilot.Course { X = x, Y = y, AtX = x, AtY = y, W = w, H = h, VX = vx, VY = vy, Id = id, Known = true, Bar = -1 }; }
    private static Kit.Ability Skill(string name, string when, double every = 0) { return new Kit.Ability { Name = name, When = when, Every = every, Steps = new List<Hands.Step> { new Hands.Step(Actor.Button, 60) } }; }
    private static readonly List<Pilot.Course> None = new List<Pilot.Course>();

    // A short fight: how far the other one is, whether what the ability does arrives there, and whether the figure is hurt by it. Tells how often it was used.
    private static int Fight(Kit kit, double seconds, Func<double, double> far, Func<double, bool> works, Func<double, bool> hurts, ref double now, bool shots = false)
    {
        Kit.Ability one = kit.Abilities[0];
        int before = one.Used, used = one.Used;
        double lost = 0, hurtAt = now + 300, struckAt = now;
        for (double end = now + seconds * 1000; now < end; now += 16)
        {
            double away = far(now);
            var other = new List<Pilot.Course> { At(500 + 32 + away * 32, 200, 7) };
            if (now > hurtAt) { hurtAt = now + 1000; if (hurts(away)) lost += 0.05; }
            kit.Feel(Math.Max(0.5, 1 - lost), lost, now);
            kit.Look(At(500, 200), shots ? None : other, shots ? other : None, 0, false, 0, 0, 1000, 400, now);
            kit.Decide(now);
            if (one.Used > used) { used = one.Used; if (works(away)) kit.Gain(1, 0, now + 1); }
            // Something else shows now and then that gains can be seen.
            else if (now - struckAt > 2900 && now - one.At > 1300) { struckAt = now; kit.Gain(1, 0, now); }
        }
        return used - before;
    }

    // One round that is too short to find out anything alone
    private static Dictionary<string, object> Round(Dictionary<string, object> request)
    {
        var kit = new Kit(false, false, 3, true, 400);
        kit.Take(new List<Kit.Ability> { Skill((string)request["ability"], "close", 1500) }, null);
        bool? side = Findings.SideOf(request);
        var ground = new Ground(true, true, true, side);
        var movers = new Movers(3);
        Jumper jump = Findings.JumpOf(request);
        Findings.Recall(request, kit, ground, movers, null);
        var learned = new Dictionary<string, object>();
        learned["began"] = new Dictionary<string, object> { { "reach", kit.Abilities[0].Reach }, { "used", kit.Abilities[0].UsedBefore }, { "care", ground.Care }, { "side", side }, { "act", ground.ByAct }, { "cross", ground.Cross }, { "air", jump.Air }, { "clear", kit.Clear }, { "room", kit.Room }, { "lead", kit.Lead }, { "figure", movers.Figure } };
        double now = 1000;
        int turn = 0;
        Fight(kit, 6, delegate(double time) { return ((int)(time / 1700) + turn) % 2 == 0 ? 0.5 : 1.1; }, delegate(double away) { return away < 0.8; }, delegate(double away) { return away < 0.8; }, ref now);
        // It falls once, and it moves and is found.
        ground.Side = true; Fall(ground, now);
        jump.Air = 420; jump.Delay = 30; jump.Shift = 15;
        Find(movers, 6, false);
        Findings.Learned(learned, kit, ground, movers, null, jump);
        return learned;
    }

    private static void Fall(Ground ground, double now)
    {
        for (int i = 0; i < 20; i++) ground.Look(delegate { return 0; }, Wide, High, At(300, 250 + i * 6, 1, 0, 0.36), now + i * 16);
        ground.Missing(now + 1000);
    }

    // The own figure is green and follows the keys, and the other one is red and goes its own way. Tells after how many milliseconds it was found.
    private static double Find(Movers movers, double seconds, bool turned)
    {
        double x = 200, other = 420; int keys = 0;
        for (double now = 1000; now < 1000 + seconds * 1000; now += 16)
        {
            int trial = movers.Try(now);
            if (trial == 0) trial = (int)(now / 400) % 2 == 0 ? 1 : 2;
            keys = trial;
            movers.Pressed(keys, now);
            x += ((keys & 2) != 0 ? 3 : 0) - ((keys & 1) != 0 ? 3 : 0); other += Math.Sin(now / 300) * 3;
            double mine = x, its = other;
            var found = new List<Pilot.Seen>();
            movers.Look(delegate(int px, int py) { return Math.Abs(py - 200) < 20 && Math.Abs(px - mine) < 12 ? 0x30C040 : Math.Abs(py - 200) < 20 && Math.Abs(px - its) < 12 ? 0xC03030 : 0x202028; }, Wide, High, now, true, true, 0, 0, found);
            if (turned && found.Exists(delegate(Pilot.Seen one) { return one.Kind == 2 && Math.Abs(one.X - mine) < 20; })) return now - 1000;
        }
        return -1;
    }

    // Platforms as left, right, and top. The goal stands at one place. Tells what came of it. seen from above: nothing falls.
    private static Dictionary<string, object> Walk(double[][] platforms, double goalX, double goalY, bool? said, bool above, bool up, bool act, bool upJumps, double seconds, double cross = 0.6, double startX = 150)
    {
        var ground = new Ground(true, up, act, said) { Cross = cross };
        double x = startX, y = platforms[0][2], vx = 0, vy = 0, lostUntil = 0, reached = -1, highest = y, wasX = x, wasY = y; int left = 2, falls = 0, acts = 0, jumps = 0, longest = 0, run = 0; bool was = false;
        var next = new Walker.Keys();
        for (double now = 1000; now < 1000 + seconds * 1000; now += 16)
        {
            if (now < lostUntil) { ground.Missing(now); continue; }
            bool pressed = next.Act || upJumps && next.Up;
            if (above) { x += ((next.Right ? 1 : 0) - (next.Left ? 1 : 0)) * 3.2; y += ((next.Down ? 1 : 0) - (next.Up ? 1 : 0)) * 3.2; x = Math.Max(20, Math.Min(Wide - 20, x)); y = Math.Max(30, Math.Min(High - 30, y)); }
            else
            {
                vx += (((next.Right ? 1 : 0) - (next.Left ? 1 : 0)) * 0.24 - vx) * 0.2; vy += 0.0256;
                if (pressed && !was && left > 0) { vy = -0.52; left--; jumps++; }
                x += vx * 16; double before = y; y += vy * 16;
                foreach (double[] one in platforms) if (before <= one[2] && y >= one[2] && x > one[0] && x < one[1]) { y = one[2]; vy = 0; left = 2; }
            }
            was = pressed;
            run = next.Act ? run + 1 : 0; longest = Math.Max(longest, run); if (next.Act) acts++;
            highest = Math.Min(highest, y);
            if (y > High + 60) { falls++; x = wasX = startX; y = wasY = platforms[0][2]; vx = vy = 0; lostUntil = now + 1000; next = new Walker.Keys(); continue; }
            if (reached < 0 && Math.Abs(x - goalX) < 50 && Math.Abs(y - goalY) < 30) reached = now - 1000;
            double footX = x, footY = y;
            Func<int, int, int> at = delegate(int px, int py)
            {
                if (Math.Abs(px - footX) < 12 && Math.Abs(py - footY + 20) < 20) return 0x1E1E1E;
                if (Math.Abs(px - goalX) < 12 && Math.Abs(py - goalY + 20) < 20) return 0xD2D2D2;
                if (!above) foreach (double[] one in platforms) if (px > one[0] && px < one[1] && py > one[2] && py < one[2] + 40) return 0x404850;
                return 0x909090;
            };
            Pilot.Course me = At(x, y - 20, 1, (x - wasX) / 16, (y - wasY) / 16);
            wasX = x; wasY = y;
            var goals = new List<Pilot.Course> { At(goalX, goalY - 20, 7) };
            next = new Walker.Keys { Left = goalX < x - 20, Right = goalX > x + 20, Up = goalY < y - 20, Down = goalY > y + 20 };
            ground.Look(at, Wide, High, me, now, goals);
            next = ground.Keep(next, me, goals, false, now);
            ground.Pressed(next, now);
        }
        return new Dictionary<string, object> { { "reached", reached }, { "falls", falls }, { "side", ground.Side }, { "acts", acts }, { "jumps", jumps }, { "longest", longest }, { "cross", ground.Cross }, { "up", ground.ByUp }, { "act", ground.ByAct } };
    }

    private static Dictionary<string, object> Checks()
    {
        var all = new Dictionary<string, object>();
        double now = 1000;
        // An ability that never works is tried less often and comes back when it does.
        var kit = new Kit(false, false, 3, true, 400);
        kit.Take(new List<Kit.Ability> { Skill("Q", "far", 1500) }, null);
        Func<double, double> far = delegate { return 4; }; Func<double, bool> yes = delegate { return true; }, no = delegate { return false; };
        int first = Fight(kit, 30, far, yes, no, ref now); Fight(kit, 60, delegate(double time) { return 2.5; }, no, no, ref now);
        int least = Fight(kit, 30, delegate(double time) { return 2.5; }, no, no, ref now); Fight(kit, 40, delegate(double time) { return 2.5; }, yes, no, ref now);
        all["useless"] = new[] { first, least, Fight(kit, 30, delegate(double time) { return 2.5; }, yes, no, ref now) };
        // One that always misses from far away is used from nearer.
        kit = new Kit(false, false, 3, true, 400); now = 1000;
        kit.Take(new List<Kit.Ability> { Skill("Q", "far", 2000) }, null);
        Fight(kit, 60, delegate(double time) { return 8; }, no, no, ref now);
        all["nearer"] = kit.Abilities[0].Reach;
        // Being hurt up close: how far it stays away, and how that goes back
        kit = new Kit(false, false, 3, true, 400); now = 1000;
        kit.Take(new List<Kit.Ability> { Skill("Q", "close", 1500) }, null);
        Fight(kit, 20, delegate { return 0.5; }, no, yes, ref now);
        double clear = kit.Clear, care = kit.Care; int hurt = Fight(kit, 20, delegate { return 0.5; }, yes, yes, ref now);
        Fight(kit, 60, delegate { return 0.5; }, yes, no, ref now);
        all["hurt"] = new[] { clear, care, hurt, kit.Clear, kit.Care, Fight(kit, 20, delegate { return 0.5; }, yes, no, ref now) };
        // Only an early dodge gets it through.
        kit = new Kit(false, false, 3, false, 400); now = 1000;
        kit.Take(new List<Kit.Ability> { Skill("E", "danger", 500) }, null);
        double lost = 0;
        for (int i = 0; i < 40; i++)
        {
            int used = kit.Abilities[0].Used; double dodged = -1;
            for (double left = 1000; left > 0; left -= 16, now += 16) { kit.Feel(0.9, lost, now); kit.Look(At(500, 200), None, new List<Pilot.Course> { At(516 + left * 0.3, 200, i + 10, -0.3, 0, 10, 10) }, 0, false, 0, 0, 1000, 400, now); kit.Decide(now); if (dodged < 0 && kit.Abilities[0].Used > used) dodged = left; }
            if (dodged < 480) lost += 0.05;
            for (int k = 0; k < 120; k++, now += 16) { kit.Feel(0.9, lost, now); kit.Look(At(500, 200), None, None, 0, false, 0, 0, 1000, 400, now); kit.Decide(now); }
        }
        all["dodge"] = new[] { kit.Lead, kit.Room, lost };
        // What fits the moment goes first, although the other one has the longer wait.
        kit = new Kit(false, false, 3, false, 400);
        kit.Take(new List<Kit.Ability> { Skill("long", "often", 30000), Skill("near", "close", 1000) }, null);
        for (double time = 1000; time < 2500; time += 16) { kit.Look(At(500, 200), new List<Pilot.Course> { At(540, 200, 7) }, None, 0, false, 0, 0, 1000, 400, time); kit.Decide(time); if (kit.Abilities[0].Used + kit.Abilities[1].Used > 0) break; }
        all["moment"] = kit.Abilities[1].Used == 1 && kit.Abilities[0].Used == 0;

        // The ground
        double[][] gap = { new double[] { 60, 260, 240 }, new double[] { 330, 560, 240 } }, wide = { new double[] { 60, 260, 240 }, new double[] { 540, 630, 240 } }, below = { new double[] { 60, 260, 200 }, new double[] { 240, 560, 300 } };
        all["gap"] = Walk(gap, 450, 240, true, false, true, false, true, 20);
        all["tooWide"] = Walk(wide, 590, 240, true, false, true, false, true, 20);
        all["below"] = Walk(below, 450, 300, true, false, true, false, true, 20);
        all["failed"] = Walk(gap, 450, 240, true, false, true, false, false, 60);
        all["aboveSaidSide"] = Walk(gap, 400, 60, true, true, true, false, true, 20, 0.6, 400);
        all["act"] = Walk(gap, 450, 240, true, false, false, true, true, 20);
        all["upLooks"] = Walk(gap, 450, 240, true, false, true, true, false, 20);
        // Pushed down twice where there is nothing to stand on, as by a hit in a game seen from above
        var ground = new Ground(true, true, false, null);
        for (int i = 0; i < 400; i++) { double turn = i % 100, y = turn < 15 ? 200 - turn * 3 : turn < 40 ? Math.Min(200, 155 + (turn - 15) * 3) : 200; ground.Look(delegate { return 0x505050; }, Wide, High, At(300, y, 1, 0, turn < 15 ? -0.18 : turn < 30 ? 0.18 : 0), 1000 + i * 16); }
        all["pushed"] = ground.Side;
        // Over the edge the key for up is let go before it jumps.
        ground = new Ground(true, true, false, true);
        Func<int, int, int> platform = delegate(int px, int py) { return px > 200 && px < 400 && py > 240 && py < 280 ? 0x404850 : 0x909090; };
        for (int i = 0; i < 30; i++) ground.Look(platform, Wide, High, At(300, 220), 1000 + i * 16);
        all["upLetGo"] = !ground.Keep(new Walker.Keys { Up = true, Right = true }, At(430, 200, 1, 0.1, -0.2), None, false, 1500).Up;
        ground.Look(platform, Wide, High, At(300, 220), 1550);
        Walker.Keys guarded = ground.Guard(new Walker.Keys { Left = true, Right = true });
        all["guarded"] = guarded.Left && guarded.Right;
        ground.Look(platform, Wide, High, At(385, 220), 1600); guarded = ground.Guard(new Walker.Keys { Left = true, Right = true });
        all["guardedEdge"] = guarded.Left && !guarded.Right;
        // Only a named place, and a box that must not be left
        ground = new Ground(true, true, false, null); ground.Stay(new double[] { 200, 100, 400, 300 });
        int goes = 0; bool stops = false;
        for (int i = 0; i < 300; i++) { bool right = ground.Blind(new Walker.Keys { Right = true }, At(300, 200), Wide, 1000 + i * 16).Right; if (right && !stops) goes++; else stops = true; }
        all["blind"] = new[] { goes, stops ? 1 : 0 };

        // Trying out which figure follows the keys
        var movers = new Movers(15); int tried = 0, alone = 0;
        for (double time = 1000; time < 21000; time += 16) if (movers.Try(time, true, true) != 0) tried += 16;
        movers = new Movers(15);
        for (double time = 1000; time < 21000; time += 16) if (movers.Try(time) != 0) alone += 16;
        all["tried"] = new[] { tried, alone };
        movers = new Movers(3); double before = Find(movers, 6, true); movers = new Movers(3); Find(movers, 5, false);
        string figure = movers.Figure; movers = new Movers(3) { Figure = figure };
        all["found"] = new[] { before, Find(movers, 6, true) };
        // Without keys for walking, the own figure is where it was said to be, and nothing to go for.
        int mine = 0, others = 0, without = 0;
        foreach (bool said in new[] { false, true }) { movers = new Movers(0); for (int i = 0; i < 80; i++)
        {
            double x = 200 + i * 2, other = 500 - i * 2;
            var found = new List<Pilot.Seen> { new Pilot.Seen { X = x, Y = 200, W = 24, H = 40, Kind = 2 } };
            if (!said) found.Clear();
            movers.Look(delegate(int px, int py) { return Math.Abs(py - 200) < 20 && Math.Abs(px - x) < 12 ? 0x30C040 : Math.Abs(py - 200) < 20 && Math.Abs(px - other) < 12 ? 0xC03030 : 0x202028; }, Wide, High, 1000 + i * 16, true, false, 0, 0, found);
            foreach (Pilot.Seen one in found) if (one.Kind == 0) { if (Math.Abs(one.X - x) >= 20) { if (said) others++; } else if (said) mine++; else without++; }
        } }
        all["own"] = new[] { without, mine, others };

        // Whether the keys move anything: the figure, the view, or nothing
        var feet = new List<object>();
        foreach (string kind in new[] { "figure", "view", "nothing", "against" })
        {
            var footing = new Footing(); double x = 300, view = 0;
            for (double time = 1000; time < 9000; time += 16)
            {
                int ways = (int)(time / 900) % 2 == 0 ? 1 : 2, sign = ways == 2 ? 1 : -1;
                footing.Press(ways, time);
                if (kind == "figure") x += sign * 2; else if (kind == "view") view += sign * 2; else if (kind == "against") x -= sign * 2;
                double seen = view, place = x;
                if (footing.Due(time)) footing.Look(delegate(int px, int py) { return Math.Abs(px - place) < 12 && Math.Abs(py - 200) < 20 ? 0xFFFFFF : (int)(100 + 60 * Math.Sin((px + seen) / 17) + 40 * Math.Sin((px + seen) / 41 + py)) * 0x10101; }, Wide, High, At(x, 200), time);
            }
            feet.Add(footing.Moves);
        }
        all["moves"] = feet;
        // A won round is a gain and a lost one the opposite.
        var results = new List<double>();
        foreach (int result in new[] { 1, -1, 0 }) { var actor = new Actor(0, new List<Hands.Named> { new Hands.Named { Name = "J", Steps = new List<Hands.Step> { new Hands.Step(Actor.Button, 50) } } }, false, null, null, 1); for (double time = 1000; time < 3000; time += 16) actor.Decide(time, 0); actor.End(result, 3000); results.Add(actor.Total); }
        all["ends"] = results;
        var bar = new Bar(); var health = new List<double>();
        for (int i = 0; i < 200; i++) { var row = new int[100]; for (int k = 0; k < 100; k++) row[k] = k < (i < 50 ? 100 : 60) ? 0x30D030 : 0x202020; bar.See(row); double recent = bar.Recent(1000 + i * 120); if (i == 40 || i == 60 || i == 199) health.Add(Math.Round(recent, 2)); }
        all["health"] = health;
        return all;
    }

    // Four keys of which nobody says when they help. "1" heals when the health is low, "2" frees the figure when it is stuck, "3" does nothing, and
    // "4" hides everything until it is pressed again. Tells how often each was pressed, and how often in its moment.
    private static Dictionary<string, object> Learn(Dictionary<string, object> request)
    {
        var random = new Random((int)request["seed"]);
        bool dead = request.ContainsKey("dead");
        var kit = new Kit(false, false, 15, true, 400);
        var list = new List<Kit.Ability>();
        for (int i = 0; i < 4; i++) list.Add(new Kit.Ability { Name = (i + 1).ToString(), When = "learn", Steps = new List<Hands.Step> { new Hands.Step(Actor.Button << i, 60) } });
        kit.Take(list, null);
        Findings.Recall(request, kit, null, null, null);
        double health = 1, lost = 0, x = 500, y = 200, stuckFrom = 9000, stuckTo = -1, hiddenFor = 0, all = 0, far = 3, low = 0, stuck = 0; int was = 0, way = 2; bool hidden = false;
        // The same game goes on where the round before has ended. Without that, a short round would never last until the figure is stuck.
        var world = request.ContainsKey("world") ? request["world"] as Dictionary<string, object> : null;
        double phase = 0;
        if (world != null) { health = Convert.ToDouble(world["health"]); x = Convert.ToDouble(world["x"]); way = Convert.ToInt32(world["way"]); stuckFrom = Convert.ToDouble(world["from"]); stuckTo = Convert.ToDouble(world["to"]); phase = Convert.ToDouble(world["phase"]); }
        int[] pressed = new int[4], fits = new int[4], late = new int[4];
        double seconds = (int)request["seconds"] * 1000.0;
        for (double now = 1000; now < 1000 + seconds; now += 16)
        {
            all += 16; if (hidden) hiddenFor += 16;
            if (random.NextDouble() < 0.016 / 1.2) { double part = 0.02 + random.NextDouble() * 0.06; health -= part; lost += part; }
            if (health < 0.4) low += 16; if (health <= 0.05) health = 1;
            if (!hidden && random.NextDouble() < 0.016 / 2.5) kit.Gain(1, 0, now);
            if (now > stuckFrom && stuckTo < 0) stuckTo = now + 7000;
            bool held = stuckTo > 0;
            if (held && now > stuckTo) { stuckTo = -1; stuckFrom = now + 5000 + random.Next(5000); held = false; }
            if (held) stuck += 16;
            if (x > 800) way = 1; else if (x < 200) way = 2;
            if (!held) x += way == 2 ? 2 : -2;
            far = 4 + 3.5 * Math.Sin((now + phase) / 5000);
            kit.Feel(health, lost, now);
            kit.Look(At(x, y), hidden ? None : new List<Pilot.Course> { At(x + 32 + far * 32, y, 7) }, None, 0, false, 0, 0, 2000, 400, now);
            kit.Around(way, At(x, y), false, 0, now);
            int keys = kit.Decide(now) / Actor.Button & 15;
            for (int i = 0; i < 4; i++)
            {
                if ((keys & 1 << i) == 0 || (was & 1 << i) != 0) continue;
                pressed[i]++; if (now > 1000 + seconds / 2) late[i]++;
                if (i == 0 && health < 0.4) { fits[0]++; if (!dead) health += 0.3; }
                if (i == 1 && held) { fits[1]++; stuckTo = -1; stuckFrom = now + 5000 + random.Next(5000); }
                if (i == 3) hidden = !hidden;
            }
            was = keys;
        }
        var learned = new Dictionary<string, object> { { "pressed", pressed }, { "late", late }, { "fits", fits }, { "hidden", hiddenFor / all }, { "low", low / all }, { "stuck", stuck / all }, { "foundOut", kit.FoundOut() },
            { "world", new Dictionary<string, object> { { "health", health }, { "x", x }, { "way", way }, { "from", stuckFrom - seconds }, { "to", stuckTo < 0 ? -1 : Math.Max(1, stuckTo - seconds) }, { "phase", phase + seconds } } } };
        Findings.Learned(learned, kit, null, null, null, null);
        return learned;
    }
}
