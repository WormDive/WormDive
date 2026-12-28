# Makes the app icon and the logo used in the interface from the full-size picture in assets.
Add-Type -AssemblyName System.Drawing
$root = Split-Path $PSScriptRoot
$source = [System.Drawing.Bitmap]::FromFile("$root\assets\wormdive-evil-logo-charcoal-red-eyes.png")

# Trim the empty border, so the logo fills small icons.
$left = $source.Width; $top = $source.Height; $right = 0; $bottom = 0
for ($y = 0; $y -lt $source.Height; $y += 2) { for ($x = 0; $x -lt $source.Width; $x += 2) {
  if ($source.GetPixel($x, $y).A -gt 40) {
    if ($x -lt $left) { $left = $x }; if ($x -gt $right) { $right = $x }
    if ($y -lt $top) { $top = $y }; if ($y -gt $bottom) { $bottom = $y }
  }
} }
$side = [Math]::Max($right - $left, $bottom - $top) + 8
$area = New-Object System.Drawing.RectangleF (($left + $right - $side) / 2), (($top + $bottom - $side) / 2), $side, $side

function Get-Png([int]$size) {
  $image = New-Object System.Drawing.Bitmap $size, $size
  $canvas = [System.Drawing.Graphics]::FromImage($image)
  $canvas.InterpolationMode = 'HighQualityBicubic'; $canvas.PixelOffsetMode = 'HighQuality'; $canvas.SmoothingMode = 'HighQuality'
  $canvas.DrawImage($source, (New-Object System.Drawing.RectangleF 0, 0, $size, $size), $area, 'Pixel')
  $stream = New-Object System.IO.MemoryStream
  $image.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
  $canvas.Dispose(); $image.Dispose()
  , $stream.ToArray()
}

[System.IO.File]::WriteAllBytes("$root\src\ui\logo.png", (Get-Png 128))
$sizes = 16, 20, 24, 32, 40, 48, 64, 128, 256
$images = $sizes | ForEach-Object { , (Get-Png $_) }
$out = New-Object System.IO.BinaryWriter ([System.IO.File]::Create("$root\src\wormdive.ico"))
$out.Write([uint16]0); $out.Write([uint16]1); $out.Write([uint16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $edge = [byte]($sizes[$i] % 256)
  $out.Write($edge); $out.Write($edge); $out.Write([uint16]0); $out.Write([uint16]1); $out.Write([uint16]32)
  $out.Write([uint32]$images[$i].Length); $out.Write([uint32]$offset)
  $offset += $images[$i].Length
}
foreach ($image in $images) { $out.Write([byte[]]$image) }
$out.Close(); $source.Dispose()
