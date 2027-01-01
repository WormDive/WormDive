const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const os = require('node:os');
const test = require('node:test');
const { Commands, onlyReads, gone, hideKeys } = require('../src/commands.cjs');
const { Controller } = require('../src/controller.cjs');

test('Only commands that surely just read run without a question', () => {
  for (const command of [
    'Get-ChildItem', 'Get-ChildItem C:\\Users -Recurse -Filter *.pdf | Where-Object { $_.Length -gt 5MB } | Sort-Object Length -Descending | Select-Object -First 5 Name, Length',
    "gci 'C:\\My Files' | Select-Object Name,@{n='KB';e={[math]::Round($_.Length/1KB, 1)}} | Format-Table", '(Get-Content notes.txt | Measure-Object -Line).Lines', '$x = Get-Process; $x | sort CPU | select -Last 3',
    'git status', 'git -C src log --oneline -5; git diff --stat', 'git branch -a', 'node --version; npm ls', 'Get-ChildItem x 2>$null | % { $_.Name }', 'Get-Content a.txt 2>&1',
    String.raw`$root = Join-Path $HOME 'Downloads'; $f = @(Get-ChildItem -LiteralPath $root -File -Recurse -Force -ErrorAction SilentlyContinue); $total = ($f | Measure-Object Length -Sum).Sum; 'Total: {0:N2} GB ({1} files)' -f ($total/1e9),$f.Count; $f | Group-Object { ($_.FullName.Substring($root.Length+1) -split '\\',2)[0] } | ForEach-Object { [pscustomobject]@{Name=$_.Name; Bytes=($_.Group | Measure-Object Length -Sum).Sum} } | Sort-Object Bytes -Descending | Select-Object -First 7 | ForEach-Object { '{0:N2} GB  {1}' -f ($_.Bytes/1e9),$_.Name }`,
    "$desktop = [Environment]::GetFolderPath('DesktopDirectory'); $rows = foreach ($dir in Get-ChildItem -LiteralPath $desktop -Directory -Force) { $scanErrors = @(); $m = Get-ChildItem -LiteralPath $dir.FullName -Recurse -File -ErrorAction SilentlyContinue -ErrorVariable +scanErrors | Measure-Object -Property Length -Sum; [pscustomobject]@{Folder=$dir.Name; Bytes=[long]$m.Sum; Files=$m.Count} }; $rows | Sort-Object Bytes -Descending | ConvertTo-Json -Depth 3",
    'foreach ($x in gci) { if ($x.Length -gt 5) { $x.Name } else { 0 } }',
    'gci | ? { $_.LastWriteTime -gt (Get-Date).AddDays(-7) }', "gci | % { $_.Name.ToLower().Trim() }",
  ]) assert.equal(onlyReads(command, 'powershell'), true, command);
  for (const command of [
    'du -sh src/* | sort -rh | head -5', "ls -la | awk '$5 > 1000 {print $9}' | column -t", "awk -F, '$3 >= 1.5 {s += $3} END {print s}' data.csv", 'sleep 2 && ls', 'echo hi',
    'ls -la src && wc -l src/*.cjs', "grep -rn 'a|b; rm' src | head -5", "sed -n '1,20p' README.md", "awk -F, '{print $1}' data.csv | sort | uniq -c", 'find . -name "*.js" -size +10k 2>/dev/null | wc -l', 'cat a.json | jq .name', 'cd src; pwd; ls',
  ]) assert.equal(onlyReads(command, 'bash'), true, command);
  for (const command of [
    'Set-Content a.txt hi', 'foreach ($x in tool) { $x }', 'foreach ($x in gci) { tool }', "gps x | foreach ('Kill')", 'if (tool) { 1 }', 'if (1) { gci } else { tool }', '[Environment]::Exit(1)', '[string]tool', '$x = 1; if ($x = tool) { 1 }', '@{ a = tool }', '@{ a = (tool = 1) }', 'tool = 1', 'gci | % { tool = 1 }', 'gci | % { $_.Replace("a", "b") }', 'gci | % { $_.CopyTo("a") }', 'gci | % { $_.Name.Trim().Invoke() }', '[pscustomobject]@{ a = 1; b = & tool }', '@{ a = 1 } ; b = 2', "gc (('' -split '\\\\') + '\\\\server')", 'Get-Content a > b', 'Get-Process x | Stop-Process', 'gps x | % Kill', "gps x | % ('Kill')", 'gps x | % { $_.Kill() }', "gps x | % { $_.'Kill'() }", '[IO.File]::WriteAllText("a","b")', '.\\tool.exe', '& "tool.exe"', 'tool --version extra', '. .\\a.ps1',
    'gci | % { $_.IsReadOnly = $false }', 'if ($true) { gci } tool', 'Invoke-WebRequest https://example.com', 'curl https://example.com', 'git push', 'git branch new', 'git -c alias.x=!calc x', 'git diff --output=a', 'git config user.name x', 'npm install', 'Get-Credential', 'Get-Clipboard',
    'gc \\\\server\\share\\a', "gc ('\\' + '\\server\\a')", 'gc ([char]92 + "x")', 'gc ~/.ssh/config', 'gc .env', 'gci env:', 'gc "$(tool)"', 'gci `\ntool', 'gci # it\'s\ntool', 'gci “a”; tool', '$function:ls = { tool }; ls', 'gci & tool', 'Start-Process notepad', 'Get-Content a -Wait',
  ]) assert.equal(onlyReads(command, 'powershell'), false, command);
  for (const command of [
    'ls > a', 'ls >/dev/null2', 'find . -delete', 'find . -exec tool {} \\;', 'sort -o a b', 'sort -uo a b', 'uniq a b', "sed -i 's/a/b/' x", "sed 's/a/b/w out' x", "sed -n '1e tool' x", "awk 'BEGIN{system(\"tool\")}'", "awk '{print > \"a\"}' x", "awk '{print > 5}' x", "awk '$1 > 5 {print > 5}' x", 'cat $(tool)', 'cat `tool`', 'cat <(tool)',
    "ls # '\ntool #'", "echo $'a\\'; tool '", 'ls | xargs tool', 'ls | tee a', '"tool" x', 'X=1 ls', 'env', 'rg --pre tool x', 'ls & tool', 'l\\s', 'cat //server/a', 'cat /$x/server/a', 'cat /""/server/a', 'cat <<E\nE', 'date -s 1', 'python a.py', 'bash a.sh',
  ]) assert.equal(onlyReads(command, 'bash'), false, command);
});

test('What deletes for good is recognized, and the Recycle Bin is not', () => {
  for (const command of ['rm a', 'cd x; rm -rf y', 'Remove-Item a -Recurse', 'gci | ri', 'cmd /c del a', 'rd /s x', 'git clean -fd', 'git reset --hard', 'git reset HEAD~1 --hard', 'git checkout -- a', 'git push origin main --force', 'find . -delete', 'python -c "import shutil; shutil.rmtree(\'a\')"',
    'node -e "fs.rmSync(\'a\')"', '[IO.File]::Delete("a")', 'robocopy a b /MIR', 'Clear-RecycleBin', 'format d:', 'reg delete HKCU\\x', 'sqlite3 a "drop table b"', 'powershell -enc SQBFAFgAIAB4AHkAegA=', "ls | xargs rm", '[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile("a")']) assert.equal(gone(command), true, command);
  for (const command of ['git reset a', 'git checkout main', 'git push', 'npm run format', 'Format-Table', 'Get-ChildItem model', 'mkdir a', "[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('a','OnlyErrorDialogs','SendToRecycleBin')"]) assert.equal(gone(command), false, command);
});

test('Keys never leave the PC in what a command prints', () => {
  const env = { MY_TOKEN: 'abcdefghijklmnop', PATH: 'C:\\abcdefghijklmnop', TOKENS: 'short' };
  assert.equal(hideKeys('a abcdefghijklmnop b sk-abcdefghijklmnopqrst short', env), 'a [hidden] b [hidden] short');
  assert.equal(hideKeys('const password = readPassword(token);', {}), 'const password = readPassword(token);', 'Code stays as it is');
});

test('A command returns what it printed, how it ended, and does not run too long', { skip: process.platform !== 'win32' }, async () => {
  const commands = new Commands({ home: os.tmpdir(), resolve: (folder) => folder });
  const [fine, wrong, late, long] = await Promise.all([
    commands.run({ shell: 'powershell', command: '"é 你 \'x\'"; (Get-Location).Path' }), commands.run({ shell: 'powershell', command: 'node -e "process.exit(4)"' }),
    commands.run({ shell: 'powershell', command: '"begun"; Start-Sleep 30', seconds: 2 }), commands.run({ shell: 'powershell', command: "'a' * 50000; 'end'" }),
  ]);
  assert.equal(fine.exitCode, 0);
  assert.match(fine.output, /^é 你 'x'\n/);
  assert.equal(fine.warning, undefined);
  assert.equal(wrong.exitCode, 4);
  assert.ok(wrong.warning);
  assert.match(late.warning, /stopped after 2 seconds/);
  assert.ok(late.seconds < 8);
  assert.ok(long.output.length < 13_000 && long.output.endsWith('end') && /characters left out/.test(long.output));
  const abort = new AbortController(), running = commands.run({ shell: 'powershell', command: 'Start-Sleep 30' }, abort.signal);
  setTimeout(() => abort.abort(), 300);
  await assert.rejects(running, { name: 'AbortError' });
  const server = await commands.run({ shell: 'powershell', command: '"up"; Start-Sleep 60', background: true });
  assert.equal(server.running, true);
  assert.match(await commands.about(), /still running: 1 /);
  assert.equal((await commands.job(server.job, true)).stopped, true);
  await assert.rejects(commands.job(server.job), /no background command/);
});

function desk(approvals, { source = 'Test', reply = false, useCommands } = {}) {
  const asked = [], ran = [];
  const controller = new Controller(Object.assign(new EventEmitter(), { arm() {}, request: async () => true }), { speed: 'fast', approvals, useCommands });
  controller.display = 'D';
  controller.pump = async () => {};
  controller.commands = Object.assign(new Commands({ home: os.tmpdir(), resolve: (folder) => folder }), { run: async ({ command }) => { ran.push(command); return { performed: true, exitCode: 0, output: '' }; } });
  controller.on('attention', () => { const { id, reason, detail } = controller.review; asked.push(reason + '\n' + detail); assert.ok(!detail || controller.snapshot().review.detail === detail); setImmediate(() => controller.answerReview(id, reply)); });
  const session = controller.start(source, 'Test', 'control');
  return { asked, ran, session, run: (command) => controller.runTool(session, 'run_command', { command }).then(({ text }) => text) };
}

test('Commands follow the approval setting, and the question shows the whole command', async () => {
  const important = desk('important'), long = 'Set-Content a ' + 'x'.repeat(3000) + ' END';
  await important.run('Get-Date');
  assert.equal(important.asked.length, 0);
  assert.equal((await important.run(long)).declined, true);
  assert.ok(important.asked[0].endsWith(long));
  assert.deepEqual(important.ran, ['Get-Date']);
  const full = desk('never');
  await full.run('Set-Content a b');
  assert.equal((await full.run('Remove-Item a')).performed, false, 'Deleting for good is asked about even with full access');
  assert.deepEqual(full.ran, ['Set-Content a b']);
  for (const strict of [desk('always'), desk('never', { source: 'MCP client' })]) { await strict.run('Get-Date'); assert.equal(strict.asked.length, 1); assert.equal(strict.ran.length, 0); }
  const allowed = desk('important', { reply: true });
  assert.equal((await allowed.run('Remove-Item a')).performed, true);
  assert.deepEqual(allowed.session.log, ['ran “Remove-Item a”']);
  await assert.rejects(desk('never', { useCommands: false }).run('Get-Date'), /turned off commands/);
});
