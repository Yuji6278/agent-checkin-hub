param([string]$OutputPath = '')
$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($OutputPath)) {
    $OutputPath = Join-Path $PSScriptRoot '..\..\dist\AgentCheckin.exe'
}
$OutputPath = [IO.Path]::GetFullPath($OutputPath)
$refDir = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319'
$csc = @(
    'D:\AI\BuildTools\VS2022\MSBuild\Current\Bin\Roslyn\csc.exe'
    'D:\BuildTools\VS2022\MSBuild\Current\Bin\Roslyn\csc.exe'
    "$refDir\csc.exe"
) | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if (!$csc) { throw 'Cannot locate csc.exe' }
[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($OutputPath)) | Out-Null
$sources = (Get-ChildItem -LiteralPath $PSScriptRoot -Filter '*.cs' -File).FullName
$options = @(
    '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001',
    '/warn:4', '/warnaserror+', "/lib:$refDir", "/out:$OutputPath",
    "/win32manifest:$PSScriptRoot\app.manifest", "/win32icon:$PSScriptRoot\app.ico",
    '/reference:System.dll,System.Core.dll,System.Drawing.dll,System.Windows.Forms.dll,System.Web.Extensions.dll,System.Security.dll,Microsoft.CSharp.dll'
)
Write-Host "Compiler: $csc"
& $csc @options @sources
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host "Build OK: $OutputPath ($((Get-Item -LiteralPath $OutputPath).Length) bytes)"
