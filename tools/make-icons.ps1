# Genera les icones PNG de l'app (sortidor de gasolina blanc sobre fons verd petroli).
# Ús: powershell -ExecutionPolicy Bypass -File tools\make-icons.ps1
Add-Type -AssemblyName System.Drawing
$out = Join-Path (Split-Path $PSScriptRoot -Parent) 'icons'
New-Item -ItemType Directory -Force $out | Out-Null

function RoundRect([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $r * 2
  $p.AddArc($x, $y, $d, $d, 180, 90)
  $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $p.CloseFigure()
  return $p
}

# Dibuixa en un llenç de 512x512 lògic i l'escala a la mida final.
# $maskable: fons a sang (sense cantonades) i contingut reduït per a la zona segura d'Android.
function MakeIcon([int]$size, [string]$file, [bool]$maskable) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.Clear([System.Drawing.Color]::Transparent)
  $g.ScaleTransform($size / 512.0, $size / 512.0)

  $yellow = [System.Drawing.Color]::FromArgb(255, 255, 222, 33) # #FFDE21
  $ink = [System.Drawing.Color]::FromArgb(255, 22, 22, 29)      # #16161D
  $bgBrush = New-Object System.Drawing.SolidBrush $yellow
  if ($maskable) { $g.FillRectangle($bgBrush, 0, 0, 512, 512) }
  else { $g.FillPath($bgBrush, (RoundRect 0 0 512 512 118)) }

  # Contingut centrat; a la versió maskable es redueix al 78%
  $scale = if ($maskable) { 0.78 } else { 1.0 }
  $g.TranslateTransform(256, 256)
  $g.ScaleTransform($scale, $scale)
  $g.TranslateTransform(-256, -256)

  # Indicador de dipòsit: arc i agulla negre tinta
  $cx = 256; $cy = 318; $r = 146
  $arc = New-Object System.Drawing.Pen $ink, 46
  $arc.StartCap = 'Round'; $arc.EndCap = 'Round'
  $g.DrawArc($arc, $cx - $r, $cy - $r, 2 * $r, 2 * $r, 180, 180)
  $needle = New-Object System.Drawing.Pen $ink, 32
  $needle.StartCap = 'Round'; $needle.EndCap = 'Round'
  $g.DrawLine($needle, $cx, $cy, $cx + 62, $cy - 75)
  $g.FillEllipse((New-Object System.Drawing.SolidBrush $ink), $cx - 41, $cy - 41, 82, 82)

  $g.Dispose()
  $bmp.Save((Join-Path $out $file), [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

MakeIcon 192 'icon-192.png' $false
MakeIcon 512 'icon-512.png' $false
MakeIcon 512 'icon-maskable-512.png' $true
MakeIcon 180 'apple-touch-icon.png' $true
MakeIcon 32 'favicon-32.png' $false
Write-Host "Icones generades a $out"
