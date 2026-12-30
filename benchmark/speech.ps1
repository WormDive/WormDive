# Makes a sound file from lines such as "A|Good morning." on the standard input. Nothing is played.
# A and B are two voices if Windows has two. The last line of the output says which were used.
param([string]$File)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$speaker = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voices = @($speaker.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq 'en' } | ForEach-Object { $_.VoiceInfo.Name })
if (-not $voices.Count) { throw 'Windows has no English voice for the sound file.' }
$speaker.SetOutputToWaveFile($File, [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(16000, 'Sixteen', 'Mono'))
$prompt = New-Object System.Speech.Synthesis.PromptBuilder
$prompt.AppendBreak([TimeSpan]::FromMilliseconds(600))
foreach ($line in [Console]::In.ReadToEnd().Split("`n")) {
  $who, $text = $line.Trim().Split('|', 2)
  if (-not $text) { continue }
  $prompt.StartVoice($voices[[Math]::Min([int]($who -eq 'B'), $voices.Count - 1)]); $prompt.AppendText($text); $prompt.EndVoice()
  $prompt.AppendBreak([TimeSpan]::FromMilliseconds(700))
}
$speaker.Speak($prompt); $speaker.Dispose()
($voices | Select-Object -First 2) -join '|'
