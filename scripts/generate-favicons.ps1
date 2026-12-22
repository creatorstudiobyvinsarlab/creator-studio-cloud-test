Add-Type -AssemblyName System.Drawing
$root = Join-Path $PSScriptRoot '..\studio'
$scale = 8
$large = 32 * $scale
$image = [System.Drawing.Bitmap]::new($large, $large, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$graphics = [System.Drawing.Graphics]::FromImage($image)
$graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$graphics.ScaleTransform($scale, $scale)
$background = [System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml('#23382b'))
$orange = [System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml('#ffb46e'))
$rotation = [System.Drawing.Drawing2D.Matrix]::new()
$rotation.RotateAt(-6, [System.Drawing.PointF]::new(16, 16))
$outline = [System.Drawing.Drawing2D.GraphicsPath]::new()
$outline.AddArc(0, 0, 18, 18, 180, 90)
$outline.AddArc(14, 0, 18, 18, 270, 90)
$outline.AddArc(14, 14, 18, 18, 0, 90)
$outline.AddArc(0, 14, 18, 18, 90, 90)
$outline.CloseFigure()
$outline.Transform($rotation)
$graphics.FillPath($background, $outline)
$triangle = [System.Drawing.Drawing2D.GraphicsPath]::new()
$triangle.AddPolygon([System.Drawing.PointF[]]@(
  [System.Drawing.PointF]::new(11, 8),
  [System.Drawing.PointF]::new(24, 16),
  [System.Drawing.PointF]::new(11, 24)
))
$triangle.Transform($rotation)
$graphics.FillPath($orange, $triangle)
$graphics.Dispose()

foreach ($size in 16, 32, 48) {
  $bitmap = [System.Drawing.Bitmap]::new($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $canvas = [System.Drawing.Graphics]::FromImage($bitmap)
  $canvas.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $canvas.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $canvas.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $canvas.DrawImage($image, [System.Drawing.Rectangle]::new(0, 0, $size, $size))
  $bitmap.Save((Join-Path $root "favicon-$size.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  $canvas.Dispose()
  $bitmap.Dispose()
}
$image.Dispose()
$outline.Dispose()
$triangle.Dispose()
$rotation.Dispose()
$background.Dispose()
$orange.Dispose()
