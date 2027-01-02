const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

test('a picture that moves all the time is not waited for, and one in which something new comes is', { skip: process.platform !== 'win32' }, (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wormdive-lively-')), program = path.join(folder, 'world.exe');
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const source = readFileSync(path.resolve(__dirname, '../native/Screen.cs'), 'utf8').replaceAll('\r\n', '\n'), from = source.indexOf('    private sealed class Lively'), lively = source.slice(from, source.indexOf('\n    }\n', from) + 7);
  writeFileSync(path.join(folder, 'world.cs'), `using System; using System.Drawing; using System.Drawing.Imaging; using System.Runtime.InteropServices;
internal static class World {
${lively}
  // When it is settled, for a scene that moves, a small sign that turns, and a scene that is exchanged after three seconds
  private static void Main() {
    foreach (string scene in new[] { "game", "sign", "later", "sparks", "next" }) {
      var lively = new Lively(); var luck = new Random(3); double at = -1;
      using (var picture = new Bitmap(640, 360, PixelFormat.Format32bppRgb)) using (Graphics on = Graphics.FromImage(picture))
        for (double now = 0; now < 12000 && at < 0; now += 60) {
          on.Clear(Color.Navy);
          if (scene == "game") for (int i = 0; i < 24; i++) on.FillRectangle(i % 2 == 0 ? Brushes.White : Brushes.Green, (i * 40 + (int)(now / 6)) % 960 - 40, 0, 20, 360);
          if (scene == "sign") on.FillRectangle(Brushes.White, 300 + (int)(now / 60) % 3 * 12, 180, 12, 12);
          if (scene == "later" && now > 3000) on.Clear(Color.Gray);
          // Sparks come anywhere, as in the menu of a game, and never twice in the same place soon
          if (scene == "sparks" || scene == "next") { if (scene == "next" && now > 1500) on.Clear(Color.Gray); for (int i = 0; i < 14; i++) on.FillRectangle(Brushes.White, luck.Next(620), luck.Next(340), 24, 24); }
          lively.See(picture, now);
          if (lively.Settled(now, 1000)) at = now;
        }
      Console.WriteLine(at);
    }
  }
}`);
  const built = spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/out:' + program, path.join(folder, 'world.cs')], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout);
  const [game, sign, later, sparks, next] = spawnSync(program, { encoding: 'utf8' }).stdout.trim().split(/\s+/).map(Number);
  assert.ok(game > 800 && game < 2600, 'A game is ready as soon as it runs: ' + game);
  assert.ok(sign >= 4000 && sign < 5500, 'Something may still load: ' + sign);
  assert.ok(later > 6500, 'The new scene counts: ' + later);
  assert.ok(sparks > 800 && sparks < 5500, 'Sparks are nothing new after a while: ' + sparks);
  assert.ok(next > 2400 && next < 7500, 'A new scene behind the sparks counts: ' + next);
});
