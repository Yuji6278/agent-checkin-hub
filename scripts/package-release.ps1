param(
    [string]$Version = '0.1.0',
    [string]$OutDir = '',
    [switch]$IncludeLocalPlugins
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
if ([string]::IsNullOrWhiteSpace($OutDir)) {
    $OutDir = Join-Path $repoRoot 'dist\release'
}
$OutDir = [IO.Path]::GetFullPath($OutDir)
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

# 1. Compile native tray exe
Write-Host "1. 编译超薄 C# 原生托盘壳..."
$builtExe = Join-Path $repoRoot 'dist\AgentCheckin.exe'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $repoRoot 'src\tray\build.ps1') -OutputPath $builtExe
if ($LASTEXITCODE -ne 0) { throw '托盘壳编译失败。' }

# 2. Build Core Portable App ZIP (WITHOUT bundled plugins)
Write-Host "2. 打包软件本体绿色便携包（不含插件）..."
$stage = Join-Path $env:TEMP ('ach-release-stage-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
$appStage = Join-Path $stage 'app'
try {
    New-Item -ItemType Directory -Force -Path $appStage, (Join-Path $appStage 'plugins') | Out-Null
    Copy-Item -Force $builtExe (Join-Path $appStage 'AgentCheckin.exe')
    foreach ($f in @('package.json', 'README.md', 'LICENSE')) {
        Copy-Item -Force (Join-Path $repoRoot $f) (Join-Path $appStage $f)
    }
    foreach ($sub in @('src\core', 'src\cli', 'web', 'contracts')) {
        $dst = Join-Path $appStage $sub
        New-Item -ItemType Directory -Force -Path $dst | Out-Null
        Copy-Item -Recurse -Force (Join-Path $repoRoot "$sub\*") $dst
    }
    $nodeCmd = Get-Command node.exe -ErrorAction Stop
    $nodeDir = Join-Path $appStage 'runtime\node'
    New-Item -ItemType Directory -Force -Path $nodeDir | Out-Null
    Copy-Item -Force $nodeCmd.Source (Join-Path $nodeDir 'node.exe')

    $appZip = Join-Path $OutDir ("AgentCheckin-v$Version-win64-portable.zip")
    if (Test-Path $appZip) { Remove-Item -Force $appZip }
    Compress-Archive -Path (Join-Path $appStage '*') -DestinationPath $appZip -CompressionLevel Optimal
    Write-Host ("   已生成本体包: $appZip (" + [math]::Round((Get-Item $appZip).Length / 1MB, 2) + " MB)")

    # 3. Build Separate Plugin ZIPs (directly draggable into Web UI or CLI install)
    Write-Host "3. 打包独立插件压缩包..."
    $pluginDirs = @()
    foreach ($dir in (Get-ChildItem -Directory (Join-Path $repoRoot 'plugins'))) {
        if (Test-Path (Join-Path $dir.FullName 'plugin.json')) {
            $pluginDirs += $dir.FullName
        }
    }
    if ($IncludeLocalPlugins) {
        $localRoot = Join-Path $repoRoot 'local-plugins'
        if (Test-Path $localRoot) {
            foreach ($dir in (Get-ChildItem -Directory $localRoot)) {
                if (Test-Path (Join-Path $dir.FullName 'plugin.json')) {
                    $pluginDirs += $dir.FullName
                }
            }
        }
    }
    foreach ($pDir in $pluginDirs) {
        $manifest = Get-Content (Join-Path $pDir 'plugin.json') -Raw -Encoding UTF8 | ConvertFrom-Json
        $pluginId = $manifest.id
        $pVer = $manifest.version
        $pZip = Join-Path $OutDir ("plugin-$pluginId-v$pVer.zip")
        if (Test-Path $pZip) { Remove-Item -Force $pZip }
        Compress-Archive -Path (Join-Path $pDir '*') -DestinationPath $pZip -CompressionLevel Optimal
        Write-Host ("   已生成插件包: $pZip (" + [math]::Round((Get-Item $pZip).Length / 1KB, 1) + " KB)")
    }
} finally {
    if (Test-Path $stage) { Remove-Item -Recurse -Force $stage -ErrorAction SilentlyContinue }
}

Write-Host "Release 分离打包完成: $OutDir"
Get-ChildItem $OutDir -Filter '*.zip' | Select-Object Name, Length | Format-Table -AutoSize
