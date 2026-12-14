param(
    [string]$TargetDir = 'D:\System Tools\AgentCheckin',
    [switch]$IncludePortableNode,
    [switch]$PublicOnly,
    [string]$PackageZipPath = ''
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot

Write-Host "1. 编译超薄 C# 托盘壳..."
$builtExe = Join-Path $repoRoot 'dist\AgentCheckin.exe'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $repoRoot 'src\tray\build.ps1') -OutputPath $builtExe
if ($LASTEXITCODE -ne 0) { throw '托盘壳编译失败。' }

Write-Host "2. 同步运行文件至部署目录: $TargetDir"
New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null
Copy-Item -Force $builtExe (Join-Path $TargetDir 'AgentCheckin.exe')
Copy-Item -Force (Join-Path $repoRoot 'package.json') (Join-Path $TargetDir 'package.json')
Copy-Item -Force (Join-Path $repoRoot 'README.md') (Join-Path $TargetDir 'README.md')

foreach ($sub in @('src\core', 'src\cli', 'web', 'contracts', 'plugins\example', 'plugins\skland')) {
    $srcPath = Join-Path $repoRoot $sub
    $dstPath = Join-Path $TargetDir $sub
    if (Test-Path $dstPath) { Remove-Item -Recurse -Force $dstPath }
    New-Item -ItemType Directory -Force -Path $dstPath | Out-Null
    Copy-Item -Recurse -Force (Join-Path $srcPath '*') $dstPath
}

if (-not $PublicOnly) {
    $localPluginsRoot = Join-Path $repoRoot 'local-plugins'
    if (Test-Path $localPluginsRoot) {
        foreach ($dir in (Get-ChildItem -Directory $localPluginsRoot)) {
            $dstPath = Join-Path $TargetDir (Join-Path 'plugins' $dir.Name)
            if (Test-Path $dstPath) { Remove-Item -Recurse -Force $dstPath }
            New-Item -ItemType Directory -Force -Path $dstPath | Out-Null
            Copy-Item -Recurse -Force (Join-Path $dir.FullName '*') $dstPath
            Write-Host ("   已部署本机私有插件: " + $dir.Name)
        }
    }
}

if ($IncludePortableNode) {
    $nodeCmd = Get-Command node.exe -ErrorAction Stop
    $nodeDir = Join-Path $TargetDir 'runtime\node'
    New-Item -ItemType Directory -Force -Path $nodeDir | Out-Null
    Copy-Item -Force $nodeCmd.Source (Join-Path $nodeDir 'node.exe')
    Write-Host ("   已内置便携 node.exe (" + [math]::Round((Get-Item (Join-Path $nodeDir 'node.exe')).Length / 1MB, 1) + " MB)")
}

if ($PackageZipPath) {
    $zipDir = Split-Path -Parent $PackageZipPath
    if ($zipDir) { New-Item -ItemType Directory -Force -Path $zipDir | Out-Null }
    if (Test-Path $PackageZipPath) { Remove-Item -Force $PackageZipPath }
    Compress-Archive -Path (Join-Path $TargetDir '*') -DestinationPath $PackageZipPath -CompressionLevel Optimal
    Write-Host ("3. 便携压缩包已生成: $PackageZipPath (" + [math]::Round((Get-Item $PackageZipPath).Length / 1MB, 1) + " MB)")
}

Write-Host "部署完成: $TargetDir"
