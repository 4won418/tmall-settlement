param([string]$src, [string]$dst, [int]$x, [int]$y, [int]$w, [int]$h)
Add-Type -AssemblyName System.Drawing
$img = [System.Drawing.Image]::FromFile($src)
if ($x + $w -gt $img.Width) { $w = $img.Width - $x }
if ($y + $h -gt $img.Height) { $h = $img.Height - $y }
$out = New-Object System.Drawing.Bitmap $w, $h
$g = [System.Drawing.Graphics]::FromImage($out)
$g.DrawImage($img, (New-Object System.Drawing.Rectangle 0, 0, $w, $h), (New-Object System.Drawing.Rectangle $x, $y, $w, $h), [System.Drawing.GraphicsUnit]::Pixel)
$g.Dispose(); $img.Dispose()
$out.Save($dst, [System.Drawing.Imaging.ImageFormat]::Png); $out.Dispose()
"$w x $h"
