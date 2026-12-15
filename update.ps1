#Requires -Version 5.1
<#
.SYNOPSIS
  figma-mcp-server 更新脚本：检查新版本 / 升级到新版本。

.DESCRIPTION
  与 install.ps1 分离，只处理「版本更新」这一件事：
    check    报告当前版本与最新版本（不下载、不修改）
    upgrade  下载新版本并切换（默认 latest；-Version 可指定）

  下载走多镜像降级 + SHA256 校验：本机实测 github.com 直连不通，
  因此依次尝试 ghfast.top / gh-proxy.com / edgeone / hk / ghproxy.net，
  每个产物都用 GitHub API 返回的 digest 校验，防止镜像返回旧缓存或错误页。

  首次安装请用 install.ps1。

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\update.ps1
  powershell -NoProfile -ExecutionPolicy Bypass -File .\update.ps1 -Action check
  powershell -NoProfile -ExecutionPolicy Bypass -File .\update.ps1 -Action upgrade -Version 1.0.3
#>
param(
  [string]$InstallDir = $(if ($PSScriptRoot) { Join-Path $PSScriptRoot 'release' } else { Join-Path $env:USERPROFILE 'figma-mcp-server' }),
  [ValidateSet('auto','check','upgrade')]
  [string]$Action = 'auto',
  [string]$Version = 'latest',
  [string]$ProfileDir = $env:USERPROFILE,
  [string[]]$Clients = @(),
  [switch]$NoRegister        # 只切版本、不改任何客户端配置
)

$ErrorActionPreference = 'Stop'
$ServerName = 'figma-mcp-server'
$script:ClientFilter = $Clients

# 共享逻辑（基础工具 / 镜像下载 / 客户端注册）
# 本地找不到 _common.ps1 时（iex 单行安装 / 只下载了单脚本时），按多镜像降级从远程拉取
$commonPath = $null
if ($PSScriptRoot) {
  foreach ($rel in @('scripts\_common.ps1', '_common.ps1')) {
    $p = Join-Path $PSScriptRoot $rel
    if (Test-Path $p) { $commonPath = $p; break }
  }
}
$script:CommonIsTemp = $false
if (-not $commonPath) {
  Write-Host "[..] 本地无 scripts\_common.ps1，从远程拉取（多镜像降级）..." -ForegroundColor DarkGray
  $bases = @(
    '',
    'https://ghfast.top/',
    'https://gh-proxy.com/',
    'https://edgeone.gh-proxy.com/',
    'https://hk.gh-proxy.com/',
    'https://ghproxy.net/'
  )
  $tmpCommon = Join-Path $env:TEMP ("figma-mcp-common-{0}.ps1" -f ([guid]::NewGuid().ToString('N').Substring(0, 8)))
  foreach ($b in $bases) {
    $url = "$b" + "https://raw.githubusercontent.com/HW-public/figma-mcp-server/master/scripts/_common.ps1"
    try {
      Invoke-WebRequest -Uri $url -OutFile $tmpCommon -TimeoutSec 20 -UseBasicParsing `
        -Headers @{ 'User-Agent' = 'figma-mcp-server-installer' } -ErrorAction Stop
      if ((Test-Path $tmpCommon) -and ((Get-Item $tmpCommon).Length -gt 1000)) { $commonPath = $tmpCommon; break }
    } catch {
      if (Test-Path $tmpCommon) { Remove-Item $tmpCommon -Force -ErrorAction SilentlyContinue }
    }
  }
  if (-not $commonPath) {
    throw "缺少共享模块 scripts\_common.ps1，且无法从远程拉取（镜像均不可达）。请克隆仓库或手动下载 scripts\_common.ps1。"
  }
  $script:CommonIsTemp = $true
  Write-Host "[ok] 已从远程获取 _common.ps1" -ForegroundColor Green
}
. $commonPath
if ($script:CommonIsTemp) { Remove-Item $commonPath -Force -ErrorAction SilentlyContinue }

# --- 前置 ----------------------------------------------------------------------
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'Node.js was not found on PATH. Install Node.js 20+ first: https://nodejs.org'
}
$repoMode = [bool]$PSScriptRoot
$repoVersion = $null
if ($repoMode -and (Test-Path (Join-Path $PSScriptRoot 'package.json'))) {
  $repoVersion = (Get-Content (Join-Path $PSScriptRoot 'package.json') -Raw | ConvertFrom-Json).version
}

$installedVersion = Get-InstalledVersion
if (-not $installedVersion) {
  Write-Host "[!!] $InstallDir 下没有已安装版本。" -ForegroundColor Yellow
  Write-Host "     首次安装请运行：install.ps1" -ForegroundColor Yellow
  if ($Action -eq 'upgrade') { exit 1 }
}

# --- 解析目标版本 --------------------------------------------------------------
$targetVersion = $null
if ($Version -ne 'latest') {
  $targetVersion = $Version -replace '^v',''
} else {
  try {
    $rel = Invoke-RestMethod -Uri 'https://api.github.com/repos/HW-public/figma-mcp-server/releases/latest' `
      -TimeoutSec 10 -Headers @{ 'User-Agent'='figma-mcp-server-updater'; 'Accept'='application/vnd.github+json' }
    $targetVersion = $rel.tag_name -replace '^v',''
  } catch {
    throw "获取 latest release 失败（离线/限流？）：$($_.Exception.Message)`n可显式 -Version x.y.z 指定。"
  }
}

function Compare-Version([string]$a, [string]$b) {
  $pa = $a -split '\.' | ForEach-Object { [int]($_ -replace '\D.*$','') }
  $pb = $b -split '\.' | ForEach-Object { [int]($_ -replace '\D.*$','') }
  $n = [Math]::Max($pa.Count, $pb.Count)
  for ($i = 0; $i -lt $n; $i++) {
    $x = if ($i -lt $pa.Count) { $pa[$i] } else { 0 }
    $y = if ($i -lt $pb.Count) { $pb[$i] } else { 0 }
    if ($x -ne $y) { return $x - $y }
  }
  return 0
}

$hasUpdate = $installedVersion -and ((Compare-Version $targetVersion $installedVersion) -gt 0)

# --- check：只报告 --------------------------------------------------------------
if ($Action -eq 'check' -or $Action -eq 'auto') {
  $cur = if ($installedVersion) { "v$installedVersion" } else { '(未安装)' }
  Write-Host "当前版本: $cur"
  Write-Host "最新发布: v$targetVersion"
  if (-not $installedVersion) {
    Write-Host "  → 首次安装请用 install.ps1" -ForegroundColor Yellow
  } elseif ($targetVersion -eq $installedVersion) {
    Write-Host "  [ok] 已是最新版本" -ForegroundColor Green
  } elseif ($hasUpdate) {
    Write-Host "  → 有新版本，运行：update.ps1 -Action upgrade" -ForegroundColor Yellow
  } else {
    Write-Host "  [ok] 本地版本不低于线上发布" -ForegroundColor Green
  }
  if ($Action -eq 'check') { return }
  # auto + 无更新 → 结束
  if (-not $hasUpdate) { return }
  $answer = Read-Host "现在升级到 v$targetVersion? [Y/n]"
  if ($answer -ne '' -and $answer -notmatch '^[Yy]') { Write-Host '已取消。'; return }
}

# --- upgrade ------------------------------------------------------------------
if ($targetVersion -eq $installedVersion) {
  Write-Host "[ok] 已是 v$targetVersion，无需升级" -ForegroundColor Green
  return
}

$versionsDir = Join-Path $InstallDir 'versions'
$versionDir = Join-Path $versionsDir $targetVersion

if (Test-Path $versionDir) {
  Write-Host "[ok] versions\$targetVersion 已存在，直接切换" -ForegroundColor Green
} else {
  New-Item -ItemType Directory -Force -Path $versionDir, (Join-Path $versionDir 'plugin') | Out-Null
  if ($repoMode -and (Test-Path (Join-Path $PSScriptRoot 'dist\bundle\index.mjs'))) {
    # 在仓库里跑：直接拷本地构建产物（版本必须与 package.json 一致，否则会装错内容）
    Copy-Item (Join-Path $PSScriptRoot 'dist\bundle\index.mjs') (Join-Path $versionDir 'index.mjs') -Force
    Copy-Item (Join-Path $PSScriptRoot 'dist\bundle\broker.mjs') (Join-Path $versionDir 'broker.mjs') -Force
    Copy-Item (Join-Path $PSScriptRoot 'plugin\code.js') (Join-Path $versionDir 'plugin\code.js') -Force
    Copy-Item (Join-Path $PSScriptRoot 'plugin\manifest.json') (Join-Path $versionDir 'plugin\manifest.json') -Force
    Write-Host "[ok] 仓库产物已拷贝 -> $versionDir" -ForegroundColor Green
  } else {
    Install-ReleaseProduct -Version $targetVersion -VersionDir $versionDir
  }
  Set-Content (Join-Path $versionDir 'VERSION') $targetVersion -NoNewline
}

# --- 停 broker + 原子切换 ------------------------------------------------------
$curLink = Join-Path $InstallDir 'current'
$alreadyCurrent = (Test-Path $curLink) -and ((Get-Item $curLink -ErrorAction SilentlyContinue).Target[0] -eq $versionDir)
if (-not $alreadyCurrent) {
  Stop-Broker
  Switch-Current $versionDir
  Write-Host "[ok] current → versions\$targetVersion" -ForegroundColor Green
}

# --- 自检 + 客户端注册（路径未变，幂等补注册） ----------------------------------
$probeEntry = Join-Path $InstallDir 'current\index.mjs'
$probeBroker = Join-Path $InstallDir 'current\broker.mjs'
if (-not (Test-Path $probeEntry) -or -not (Test-Path $probeBroker)) {
  throw "自检失败：current 下缺少产物。Junction 或资产异常，已中止；安装目录保留待排查。"
}

$script:McpEntryPath = $probeEntry
$script:McpEntryJson = (@{ command = 'node'; args = @($probeEntry) } | ConvertTo-Json -Depth 5 -Compress)
if ($NoRegister) {
  Write-Host "[..] -NoRegister：跳过客户端注册" -ForegroundColor DarkGray
} else { $null = Register-AllClients $false }

# --- 清理旧版本 ----------------------------------------------------------------
$allVersions = Get-ChildItem $versionsDir -Directory | Sort-Object -Descending {
  $v = $null
  if ([version]::TryParse(($_.Name -replace '-.+$',''), [ref]$v)) { $v } else { [version]'0.0.0' }
}
if ($allVersions.Count -gt $KeepVersions) {
  $currentTarget = (Get-Item $curLink).Target[0]
  $allVersions | Select-Object -Skip $KeepVersions | Where-Object { $_.FullName -ne $currentTarget } | ForEach-Object {
    Remove-Item $_.FullName -Recurse -Force
    Write-Host "[ok] 已清理旧版本 $($_.Name)" -ForegroundColor Yellow
  }
}

Write-Host ""
Write-Host "Done. 已升级到 v$targetVersion（重启 Claude Code 生效）。" -ForegroundColor Green
Write-Host "回滚：install.ps1 -Action rollback -Version $installedVersion" -ForegroundColor Yellow
