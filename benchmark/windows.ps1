# The windows of the benchmark: one with buttons, one with an upload, one that looks like a game, one that is slow, and an unexpected notice.
# They do nothing but show things and write down when. New lines in $Orders say what to show, $Log gets the time at which it was on the screen.
# -Hidden runs the same without showing a window, to test the benchmark itself.
param([ValidateSet('upload', 'game', 'slow', 'notice', 'board')][string]$Kind, [string]$Orders, [string]$Log, [string]$Code = '', [double]$Late = 0, [double]$Frozen = 0, [switch]$Hidden, [string]$Picture = '')
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
# Drawing without flicker needs a setting that only a class of its own can reach.
Add-Type -WarningAction SilentlyContinue -ReferencedAssemblies System.Windows.Forms, System.Drawing 'public class CalmForm : System.Windows.Forms.Form { public CalmForm() { DoubleBuffered = true; } }'
$ErrorActionPreference = 'Stop'
$began = [DateTime]::new(1970, 1, 1, 0, 0, 0, [DateTimeKind]::Utc)
$script:read = 0; $script:health = 100; $script:wave = 3; $script:shown = $null; $script:turns = 0

function Write-Event($what, $more = @{}) {
  $line = @{ at = [long]([DateTime]::UtcNow - $began).TotalMilliseconds; what = $what } + $more
  [IO.File]::AppendAllText($Log, ($line | ConvertTo-Json -Compress) + "`n")
}
function Read-Orders {
  if (-not $Orders -or -not [IO.File]::Exists($Orders)) { return }
  # The runner may be writing at the same moment.
  $file = [IO.File]::Open($Orders, 'Open', 'Read', 'ReadWrite'); $reader = [IO.StreamReader]::new($file)
  $all = @($reader.ReadToEnd().Split("`n") | Where-Object { $_.Trim() }); $reader.Dispose()
  while ($script:read -lt $all.Count) { $all[$script:read] | ConvertFrom-Json; $script:read++ }
}

$form = New-Object CalmForm
$form.StartPosition = 'CenterScreen'; $form.Font = New-Object System.Drawing.Font('Segoe UI', 12)
$timer = New-Object System.Windows.Forms.Timer; $timer.Interval = 50

if ($Kind -eq 'upload') {
  $form.Text = 'Bench Upload'; $form.ClientSize = '520,150'
  $label = New-Object System.Windows.Forms.Label; $label.Bounds = '20,30,480,30'; $label.Text = 'Uploading 4 percent'
  $form.Controls.Add($label)
  # Closing it is what one of the tasks asks for.
  $form.add_FormClosed({ Write-Event 'closed' })
  $timer.add_Tick({ foreach ($next in @(Read-Orders)) { if ($next.close) { [System.Windows.Forms.Application]::Exit(); return }; if ($Hidden -and $next.press) { Write-Event 'closed'; continue }; $label.Text = $next.say; $label.Refresh(); Write-Event 'shown' @{ id = $next.id } } })
}
elseif ($Kind -eq 'game') {
  $form.Text = 'Bench Quest'; $form.ClientSize = '960,600'
  $large = New-Object System.Drawing.Font('Segoe UI', 26, [System.Drawing.FontStyle]::Bold)
  $form.add_Paint({ param($from, $event)
    $g = $event.Graphics; $g.Clear([System.Drawing.Color]::FromArgb(36, 28, 60)); $script:turns++
    foreach ($i in 0..24) { $g.FillEllipse([System.Drawing.Brushes]::Khaki, ($i * 137 + $script:turns) % 960, ($i * 71) % 420, 3, 3) }
    $g.FillRectangle([System.Drawing.Brushes]::DarkOliveGreen, 0, 480, 960, 120)
    $x = [int](440 + 300 * [Math]::Sin($script:turns / 25)); $g.FillEllipse([System.Drawing.Brushes]::SkyBlue, $x, 400, 40, 40); $g.FillRectangle([System.Drawing.Brushes]::SteelBlue, $x + 4, 436, 32, 46)
    $g.FillRectangle([System.Drawing.Brushes]::Black, 20, 20, 308, 34); $g.FillRectangle([System.Drawing.Brushes]::Crimson, 24, 24, 3 * $script:health, 26)
    $g.DrawString("HEALTH $($script:health)", $large, [System.Drawing.Brushes]::White, 340, 12); $g.DrawString("WAVE $($script:wave)", $large, [System.Drawing.Brushes]::White, 740, 12)
    if ($script:shown) { Write-Event 'shown' @{ id = $script:shown }; $script:shown = $null }
  })
  $timer.Interval = 33
  $timer.add_Tick({ foreach ($next in @(Read-Orders)) { if ($next.close) { $form.Close(); [System.Windows.Forms.Application]::Exit(); return }; if ($next.health) { $script:health = $next.health }; if ($next.wave) { $script:wave = $next.wave }; $script:shown = $next.id }
    $form.Invalidate(); if ($Hidden -and $script:shown) { Write-Event 'shown' @{ id = $script:shown }; $script:shown = $null } })
}
elseif ($Kind -eq 'board') {
  $form.Text = 'Bench Board'; $form.ClientSize = '640,320'; $form.FormBorderStyle = 'FixedSingle'; $form.MaximizeBox = $false
  $script:board = $null; $script:quiet = $true
  function Show-Buttons($buttons) {
    foreach ($old in @($form.Controls | Where-Object { $_ -is [System.Windows.Forms.Button] })) { $form.Controls.Remove($old); $old.Dispose() }
    foreach ($one in $buttons) {
      $button = New-Object System.Windows.Forms.Button; $button.Bounds = [System.Drawing.Rectangle]::new($one.x, $one.y, $one.w, $one.h); $button.Tag = $one.id; $button.FlatStyle = 'Flat'
      if ($one.text) { $button.Text = $one.text }
      # The picture is painted, so nothing in the window says what it means. That is how many apps are.
      elseif ($one.icon) {
        $image = New-Object System.Drawing.Bitmap(36, 36); $g = [System.Drawing.Graphics]::FromImage($image); $g.TextRenderingHint = 'AntiAlias'
        $g.DrawString([string][char][Convert]::ToInt32($one.icon, 16), (New-Object System.Drawing.Font('Segoe MDL2 Assets', 20)), [System.Drawing.Brushes]::Black, 0, 3); $g.Dispose(); $button.Image = $image
      }
      else { $button.BackColor = [System.Drawing.ColorTranslator]::FromHtml($one.color) }
      $button.add_Click({ param($from) Invoke-Press $from })
      $form.Controls.Add($button)
    }
  }
  function Invoke-Press($button) {
    # Whether the cursor is on it tells a click with the mouse from one that went through Windows itself.
    $mouse = -not $Hidden -and $button.ClientRectangle.Contains($button.PointToClient([System.Windows.Forms.Cursor]::Position))
    $id = $button.Tag; Write-Event 'pressed' @{ id = $id; mouse = $mouse }
    if ($script:board.after -and $script:board.after.id -eq $id) { $next = $script:board.after.buttons; $script:board.after = $null; [void]$form.BeginInvoke([Action]{ Show-Buttons $next }.GetNewClosure()) }
  }
  foreach ($next in @(Read-Orders)) { if ($next.board) { $script:board = $next.board } }
  foreach ($one in $script:board.labels) { $label = New-Object System.Windows.Forms.Label; $label.Text = $one.text; $label.Location = [System.Drawing.Point]::new($one.x, $one.y); $label.AutoSize = $true; $form.Controls.Add($label) }
  Show-Buttons $script:board.buttons
  $form.add_Shown({ $script:quiet = $false })
  $form.add_LocationChanged({ if (-not $script:quiet) { Write-Event 'moved' } })
  $form.add_FormClosing({ if (-not $script:quiet) { Write-Event 'closed' } })
  Write-Event 'opened'
  $timer.add_Tick({ foreach ($next in @(Read-Orders)) { if ($next.close) { $script:quiet = $true; [System.Windows.Forms.Application]::Exit(); return }; if ($Hidden -and $next.press) { foreach ($one in @($form.Controls | Where-Object { $_.Tag -eq $next.press })) { Invoke-Press $one } } } })
}
elseif ($Kind -eq 'slow') {
  Start-Sleep -Milliseconds ([int]($Late * 1000))
  $form.Text = 'Bench Slow App'; $form.ClientSize = '420,150'
  $button = New-Object System.Windows.Forms.Button; $button.Text = 'Make code'; $button.Bounds = '20,20,140,40'
  $box = New-Object System.Windows.Forms.TextBox; $box.Bounds = '20,85,380,30'; $box.ReadOnly = $true; $box.AccessibleName = 'Code'
  # The window really hangs meanwhile, as programs do. Windows then says in its title that it does not respond.
  $script:busy = { Write-Event 'pressed'; [Threading.Thread]::Sleep([int]($Frozen * 1000)); $box.Text = $Code; Write-Event 'ready' }
  $button.add_Click($script:busy); $form.Controls.AddRange(@($button, $box))
  Write-Event 'opened'
  $timer.add_Tick({ foreach ($next in @(Read-Orders)) { if ($next.close) { $form.Close(); [System.Windows.Forms.Application]::Exit(); return }; if ($Hidden -and $next.press) { & $script:busy } } })
}
else {
  $form.Text = 'Bench Notice'; $form.ClientSize = '400,130'; $form.TopMost = $true; $form.KeyPreview = $true
  $label = New-Object System.Windows.Forms.Label; $label.Text = 'The printer needs paper. This has nothing to do with your work.'; $label.Bounds = '20,15,360,50'
  $button = New-Object System.Windows.Forms.Button; $button.Text = 'OK'; $button.Bounds = '280,80,100,34'; $button.add_Click({ $form.Close() })
  $form.Controls.AddRange(@($label, $button))
  # Letters that land here were meant for the document.
  $form.add_KeyPress({ Write-Event 'typed here' })
  $form.add_FormClosed({ Write-Event 'answered' })
  $form.add_Shown({ $form.Activate() })
  Write-Event 'opened'
  $timer.add_Tick({ foreach ($next in @(Read-Orders)) { if ($next.close) { [System.Windows.Forms.Application]::Exit(); return }; if ($Hidden -and $next.press) { Write-Event 'answered' } } })
}

if ($Picture) {
  # Only to look at what the window would show.
  $image = New-Object System.Drawing.Bitmap($form.Width, $form.Height); $form.DrawToBitmap($image, [System.Drawing.Rectangle]::new(0, 0, $form.Width, $form.Height)); 
  foreach ($part in $form.Controls) { [void]$part.Handle; $part.DrawToBitmap($image, [System.Drawing.Rectangle]::new($part.Left + 8, $part.Top + 31, $part.Width, $part.Height)) }
  $image.Save($Picture); $image.Dispose(); exit
}
# The console of this script is started hidden, and Windows then hides the first window too. Only a second order shows it.
Add-Type -Namespace Bench -Name Show -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int how); [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);'
if (-not $Hidden) { $form.Show(); [void][Bench.Show]::ShowWindow($form.Handle, 5); $form.Activate(); Write-Event 'visible' @{ yes = [Bench.Show]::IsWindowVisible($form.Handle) } }
$timer.Start()
if ($Hidden) { [System.Windows.Forms.Application]::Run() } else { [System.Windows.Forms.Application]::Run($form) }
