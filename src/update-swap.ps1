# Puts a new WormDive in place of the old one. Only files that the new version brings are replaced.
# Anything else in the folder stays. If one file cannot be replaced, everything is put back.
param([int]$AppId, [string]$Program)
$ErrorActionPreference = 'Stop'
$work = $PSScriptRoot
$Folder = Split-Path -Parent $work
$new = Join-Path $work 'new'
$old = Join-Path $work 'old'

function Move-Patiently([string]$From, [string]$To) {
    # A closing program or a virus scanner can hold a file for a moment.
    for ($attempt = 1; ; $attempt++) {
        try {
            if (Test-Path -LiteralPath $From -PathType Container) { [IO.Directory]::Move($From, $To) } else { [IO.File]::Move($From, $To) }
            return
        } catch {
            if ($attempt -ge 40) { throw }
            Start-Sleep -Milliseconds 500
        }
    }
}

$done = New-Object System.Collections.ArrayList
$result = @{ ok = $true; error = '' }
try {
    try { Wait-Process -Id $AppId -Timeout 60 } catch [Microsoft.PowerShell.Commands.ProcessCommandException] { }
    if (Get-Process -Id $AppId -ErrorAction SilentlyContinue) { throw 'WormDive did not close.' }
    New-Item -ItemType Directory -Path $old | Out-Null
    foreach ($entry in @(Get-ChildItem -LiteralPath $new -Force)) {
        $target = Join-Path $Folder $entry.Name
        $step = @{ target = $target; name = $entry.Name; saved = $false; placed = $false }
        [void]$done.Add($step)
        if (Test-Path -LiteralPath $target) { Move-Patiently $target (Join-Path $old $entry.Name); $step.saved = $true }
        Move-Patiently $entry.FullName $target
        $step.placed = $true
    }
} catch {
    $result = @{ ok = $false; error = $_.Exception.Message }
    for ($index = $done.Count - 1; $index -ge 0; $index--) {
        $step = $done[$index]
        try {
            if ($step.placed) { Move-Patiently $step.target (Join-Path $new $step.name) }
            if ($step.saved) { Move-Patiently (Join-Path $old $step.name) $step.target }
        } catch { $result.error += ' ' + $_.Exception.Message }
    }
}
[IO.File]::WriteAllText((Join-Path $work 'result.json'), ($result | ConvertTo-Json -Compress))
Start-Process -FilePath (Join-Path $Folder $Program) -WorkingDirectory $Folder
