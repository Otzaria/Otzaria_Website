# בונה את dist\OtzariaEditor.exe עם המהדר שמגיע עם Windows (בלי הורדות ובלי התקנות).
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$dist = Join-Path $PSScriptRoot 'dist'
New-Item -ItemType Directory -Force $dist | Out-Null

# אייקון: קובץ ICO שמכיל תמונות PNG בכמה גדלים
$source = [System.Drawing.Image]::FromFile((Join-Path $PSScriptRoot 'icon.png'))
$sizes = 16, 32, 48, 256
$images = foreach ($size in $sizes) {
    $bitmap = New-Object System.Drawing.Bitmap $source, $size, $size
    $stream = New-Object System.IO.MemoryStream
    $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
    $bitmap.Dispose()
    , $stream.ToArray()
}
$source.Dispose()

$icon = Join-Path $dist 'icon.ico'
$writer = New-Object System.IO.BinaryWriter ([System.IO.File]::Create($icon))
$writer.Write([uint16]0); $writer.Write([uint16]1); $writer.Write([uint16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
    $edge = [byte]($sizes[$i] % 256)   # 256 נכתב כ-0
    $writer.Write($edge); $writer.Write($edge); $writer.Write([byte]0); $writer.Write([byte]0)
    $writer.Write([uint16]1); $writer.Write([uint16]32)
    $writer.Write([uint32]$images[$i].Length); $writer.Write([uint32]$offset)
    $offset += $images[$i].Length
}
foreach ($image in $images) { $writer.Write($image) }
$writer.Close()

$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$output = Join-Path $dist 'OtzariaEditor.exe'
& $csc /nologo /target:winexe /optimize+ /codepage:65001 `
    /reference:System.Windows.Forms.dll `
    "/win32icon:$icon" "/out:$output" (Join-Path $PSScriptRoot 'OtzariaEditor.cs')
if ($LASTEXITCODE -ne 0) { throw "הקומפילציה נכשלה ($LASTEXITCODE)" }

Remove-Item $icon
'{0}  ({1:N0} KB)' -f $output, ((Get-Item $output).Length / 1KB)
