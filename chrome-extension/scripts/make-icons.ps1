# scripts/make-icons.ps1 — draws the ServiceDesk4u mark (the blue ticket with a
# white tick, from client/public/brand/mark-light.svg) as the PNG sizes Chrome
# needs. Windows only (System.Drawing); the PNGs are committed, so this only
# needs running again if the mark changes.
Add-Type -AssemblyName System.Drawing

$out = Join-Path $PSScriptRoot "..\static\icons"
New-Item -ItemType Directory -Force $out | Out-Null

foreach ($size in 16, 32, 48, 128) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.Clear([System.Drawing.Color]::Transparent)

  # The SVG's viewBox is 4..60 (56 units) square.
  $s = $size / 56.0
  $x = { param($v) [single](($v - 4) * $s) }

  # Ticket: rounded rectangle 4,10 – 60,54 (corner radius 10) with a half-circle
  # notch (radius 7) in the middle of each side, centred at y=32.
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $r = 10 * $s
  $p.AddArc((& $x 4), (& $x 10), 2 * $r, 2 * $r, 180, 90)
  $p.AddArc((& $x 60) - 2 * $r, (& $x 10), 2 * $r, 2 * $r, 270, 90)
  $n = 7 * $s
  $p.AddArc((& $x 60) - $n, (& $x 32) - $n, 2 * $n, 2 * $n, 270, -180)
  $p.AddArc((& $x 60) - 2 * $r, (& $x 54) - 2 * $r, 2 * $r, 2 * $r, 0, 90)
  $p.AddArc((& $x 4), (& $x 54) - 2 * $r, 2 * $r, 2 * $r, 90, 90)
  $p.AddArc((& $x 4) - $n, (& $x 32) - $n, 2 * $n, 2 * $n, 90, -180)
  $p.CloseFigure()
  $blue = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 0x1F, 0x52, 0xD6))
  $g.FillPath($blue, $p)

  # Tick: 22,32.5 → 29,39.5 → 43,25, stroke 6.5, round caps.
  $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), ([single](6.5 * $s))
  $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $pen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
  $pts = [System.Drawing.PointF[]]@(
    (New-Object System.Drawing.PointF (& $x 22), (& $x 32.5)),
    (New-Object System.Drawing.PointF (& $x 29), (& $x 39.5)),
    (New-Object System.Drawing.PointF (& $x 43), (& $x 25))
  )
  $g.DrawLines($pen, $pts)

  $file = Join-Path $out "icon$size.png"
  $bmp.Save($file, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
  Write-Output "wrote $file"
}
