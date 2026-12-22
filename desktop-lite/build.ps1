# בונה את dist\OtzariaEditor.exe עם המהדר שמגיע עם Windows (בלי הורדות ובלי התקנות).
$ErrorActionPreference = 'Stop'
$dist = Join-Path $PSScriptRoot 'dist'
New-Item -ItemType Directory -Force $dist | Out-Null
$icon = Join-Path $PSScriptRoot 'icon.ico'

$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$output = Join-Path $dist 'OtzariaEditor.exe'
& $csc /nologo /target:winexe /optimize+ /codepage:65001 `
    /reference:System.Windows.Forms.dll `
    "/win32icon:$icon" "/out:$output" (Join-Path $PSScriptRoot 'OtzariaEditor.cs')
if ($LASTEXITCODE -ne 0) { throw "הקומפילציה נכשלה ($LASTEXITCODE)" }

'{0}  ({1:N0} KB)' -f $output, ((Get-Item $output).Length / 1KB)
