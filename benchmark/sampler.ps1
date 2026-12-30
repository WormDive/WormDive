# Looks from outside, a few times a second, which program is in front, and every two seconds how much WormDive uses.
# Every line is one look: f, program, title - or n, open and minimized windows of Notepad - or p, process, processor seconds, megabytes - or g, busiest part of the graphics card in percent.
param([string]$Names = 'WormDive,WormDiveNative', [int]$GraphicsEvery = 0)
Add-Type -Namespace Bench -Name Front -MemberDefinition '
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr window, System.Text.StringBuilder text, int most);'
$list = $Names.Split(','); $last = ''; $lastPad = ''; $turn = 0; [uint32]$id = 0; $text = New-Object System.Text.StringBuilder 300
while ($true) {
  $window = [Bench.Front]::GetForegroundWindow(); [void][Bench.Front]::GetWindowThreadProcessId($window, [ref]$id); [void]$text.Clear(); [void][Bench.Front]::GetWindowText($window, $text, 300)
  $now = "$id $text"
  if ($now -ne $last) { $last = $now; [Console]::WriteLine("f`t" + (Get-Process -Id $id -ErrorAction SilentlyContinue).ProcessName + "`t" + $text) }
  $pads = @(Get-Process -Name notepad -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 })
  $pad = "n`t" + $pads.Count + "`t" + @($pads | Where-Object { [Bench.Front]::IsIconic($_.MainWindowHandle) }).Count
  if ($pad -ne $lastPad) { $lastPad = $pad; [Console]::WriteLine($pad) }
  if ($turn % 8 -eq 0) {
    $all = @(Get-Process -Name $list -ErrorAction SilentlyContinue)
    foreach ($one in $all) { [Console]::WriteLine("p`t" + $one.Id + "`t" + $one.TotalProcessorTime.TotalSeconds.ToString([cultureinfo]::InvariantCulture) + "`t" + [int]($one.WorkingSet64 / 1MB)) }
    [Console]::WriteLine('t')
  }
  # This question costs the PC a third of a second, so it is asked rarely.
  if ($GraphicsEvery -and $turn % ($GraphicsEvery * 4) -eq 0 -and $all.Count) {
    $ids = ($all | ForEach-Object { 'pid_' + $_.Id + '_' })
    $use = Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -ErrorAction SilentlyContinue | Where-Object { $name = $_.Name; $ids | Where-Object { $name.StartsWith($_) } } | Measure-Object UtilizationPercentage -Maximum
    [Console]::WriteLine("g`t" + [int]$use.Maximum)
  }
  $turn++; Start-Sleep -Milliseconds 250
}
