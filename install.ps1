#Requires -Version 5.1
<#
.SYNOPSIS
  figma-mcp-server 安装脚本。只负责「安装 / 回滚 / 卸载」，更新请用 update.ps1。

.DESCRIPTION
  安装目录布局：
    <InstallDir>\versions\<x.y.z>\{index.mjs, broker.mjs, plugin\, VERSION}
    <InstallDir>\current  → Junction → versions\<x.y.z>
    <InstallDir>\.env     （跨版本保留）
  .claude.json 等客户端配置固定注册 current\index.mjs，升级/回滚无需重新注册。

  动作：
    install   全新安装（或补装指定 -Version 到 versions\ 下）
    rollback  切回已存在的旧版本（-Version 必填）
    uninstall 卸载（删除安装目录 + 注销各客户端配置）
    auto（默认）无 current → install；已安装 → 提示改用 update.ps1

  更新请用：update.ps1 -Action check | upgrade

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
  powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -Action rollback -Version 1.0.1
  powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -Action uninstall
#>
param(
  [string]$InstallDir = '',
  [ValidateSet('auto','install','rollback','uninstall')]
  [string]$Action = 'auto',
  [string]$Version = 'latest',
  [switch]$Prerelease,
  [string]$ProfileDir = $env:USERPROFILE,
  [string[]]$Clients = @(),  # 空 = 自动探测全部；否则只注册指定显示名（如 'Claude Code','Cursor'）
  [switch]$NoRegister        # 只装文件、不改任何客户端配置（测试/多实例场景用）
)

$ErrorActionPreference = 'Stop'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }
$ProgressPreference = 'SilentlyContinue'
$ServerName = 'figma-mcp-server'
$script:ClientFilter = $Clients
$script:ProfileDir = if ($ProfileDir) { $ProfileDir } else { $env:USERPROFILE }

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
$InstallDir = Resolve-InstallDir $PSScriptRoot

# --- 0. 前置 ------------------------------------------------------------------
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'Node.js was not found on PATH. Install Node.js 20+ first: https://nodejs.org'
}
$nodeMajor = 0
if (-not [int]::TryParse((node -p "process.versions.node.split('.')[0]").Trim(), [ref]$nodeMajor) -or $nodeMajor -lt 20) {
  throw "需要 Node.js 20+（当前 $(node -v)），请先升级 Node.js: https://nodejs.org"
}
$repoMode = [bool]$PSScriptRoot
$repoVersion = $null
# iex 模式下 $PSScriptRoot 为空串，Join-Path 必须只在仓库模式执行（空 Path 会直接报错）
if ($repoMode -and (Test-Path (Join-Path $PSScriptRoot 'package.json'))) {
  $repoVersion = (Get-Content (Join-Path $PSScriptRoot 'package.json') -Raw | ConvertFrom-Json).version
}

$installedVersion = Get-InstalledVersion

# --- uninstall 早退 -----------------------------------------------------------
if ($Action -eq 'uninstall') {
  $script:McpEntryPath = Join-Path $InstallDir 'current\index.mjs'
  if ($NoRegister) {
    Write-Host "[..] -NoRegister：跳过客户端注销" -ForegroundColor DarkGray
  } else {
    Write-Host "[..] 注销客户端注册 ..."
    # 空 InstallDir 目录也照样注销（路径记录在客户端配置里）
    $null = Register-AllClients $true
  }
  Stop-Broker
  if (Test-Path $InstallDir) {
    Remove-Item $InstallDir -Recurse -Force
    Write-Host "[ok] 已删除 $InstallDir" -ForegroundColor Green
  } else {
    Write-Host "[..] $InstallDir 不存在，跳过目录删除" -ForegroundColor DarkGray
  }
  Write-Host "[ok] 卸载完成（.env 中的 FIGMA_API_KEY 已随目录删除）" -ForegroundColor Green
  return
}

# --- 解析目标版本 --------------------------------------------------------------
# 显式 -Version 优先（rollback 必需）；否则仓库模式取 package.json；否则取 GitHub latest
$targetVersion = $null
if ($Version -ne 'latest') {
  $targetVersion = $Version -replace '^v',''
  if ($targetVersion -notmatch '^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$') { throw "非法版本号：$Version" }
} elseif ($Action -eq 'rollback') {
  throw "回滚必须显式指定 -Version <x.y.z>（可用版本目录：versions\）"
} elseif ($repoMode -and $repoVersion) {
  $targetVersion = $repoVersion
  Write-Host "[..] 仓库模式：版本 = $targetVersion（package.json）"
} else {
  try {
    if ($Prerelease) { throw 'prerelease 需显式 -Version' }
    $rel = Invoke-RestMethod -Uri 'https://api.github.com/repos/HW-public/figma-mcp-server/releases/latest' -TimeoutSec 15 `
      -Headers @{ 'User-Agent' = 'figma-mcp-server-installer'; 'Accept' = 'application/vnd.github+json' }
    $targetVersion = $rel.tag_name -replace '^v',''
  } catch {
    throw "获取 latest release 失败（离线？）：$($_.Exception.Message)`n可显式 -Version x.y.z 指定。"
  }
}

# --- auto：已安装就引导去 update.ps1 -------------------------------------------
if ($Action -eq 'auto') {
  if (-not $installedVersion) {
    $Action = 'install'
  } elseif ($installedVersion -ne $targetVersion) {
    Write-Host "已装 v$installedVersion，最新 v$targetVersion" -ForegroundColor Yellow
    Write-Host "  → 更新请用：update.ps1 -Action upgrade" -ForegroundColor Yellow
    Write-Host "  → 覆盖重装请用：install.ps1 -Action install -Version $targetVersion" -ForegroundColor Yellow
    return
  } else {
    Write-Host "[ok] 已装 v$installedVersion 即目标版本 → 继续校验并补注册（幂等）" -ForegroundColor Green
    $Action = 'install'
  }
}

# --- rollback 校验 -------------------------------------------------------------
$versionsDir = Join-Path $InstallDir 'versions'
if ($Action -eq 'rollback') {
  $rollbackDir = Join-Path $versionsDir $targetVersion
  if (-not (Test-VersionDir $rollbackDir $targetVersion)) {
    $existing = @(Get-ChildItem $versionsDir -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -notlike '.*' }).Name -join ', '
    throw "versions\$targetVersion 不存在或不完整，无法回滚。现有版本：$existing"
  }
  $previousTarget = Get-CurrentTarget
  $wasRunning = Stop-Broker
  try {
    Switch-Current $rollbackDir
  } catch {
    if ($previousTarget) {
      try { Switch-Current $previousTarget } catch { }
      if ($wasRunning) { try { Ensure-BrokerMatches -ExpectedVersion $installedVersion -WasRunning $true } catch { } }
    }
    throw
  }
  Ensure-BrokerMatches -ExpectedVersion $targetVersion -WasRunning $wasRunning
  Write-Host "[ok] 已回滚到 v$targetVersion（Junction 已切换）" -ForegroundColor Green
  Write-Host "  已打开的 MCP 客户端会话会自动重连；如需加载旧版客户端代码，请重启会话。" -ForegroundColor Yellow
  return
}

# --- install：准备 versions\<v> 目录（先暂存校验，全部通过再落位） ---------------
$versionDir = Join-Path $versionsDir $targetVersion
Install-ProductForVersion -Version $targetVersion -VersionDir $versionDir -RepoRoot $(if ($repoMode) { $PSScriptRoot } else { $null }) -RepoVersion $repoVersion

# --- 旧平铺布局迁移（一次性） ----------------------------------------------------
if ((Test-Path (Join-Path $InstallDir 'index.mjs')) -and -not (Test-Path (Join-Path $InstallDir 'current'))) {
  $legacyDir = Join-Path $versionsDir 'legacy'
  New-Item -ItemType Directory -Force -Path $legacyDir | Out-Null
  Move-Item (Join-Path $InstallDir 'index.mjs') $legacyDir -Force
  Move-Item (Join-Path $InstallDir 'broker.mjs') $legacyDir -Force -ErrorAction SilentlyContinue
  if (Test-Path (Join-Path $InstallDir 'plugin')) { Move-Item (Join-Path $InstallDir 'plugin') (Join-Path $legacyDir 'plugin') -Force }
  Write-Host "[ok] 旧平铺布局已迁移到 versions\legacy" -ForegroundColor Yellow
}

# --- 停旧 broker + 原子切换（current 已指向目标时跳过，纯重注册/校验不打扰运行） ---
$previousTarget = Get-CurrentTarget
$alreadyCurrent = $previousTarget -eq (Get-NormalizedDir $versionDir)
$wasRunning = $false
if ($alreadyCurrent) {
  Write-Host "[ok] current 已指向 versions\$targetVersion，无需切换" -ForegroundColor Green
} else {
  $wasRunning = Stop-Broker
  try {
    Switch-Current $versionDir
  } catch {
    if ($previousTarget) {
      try { Switch-Current $previousTarget } catch { }
      if ($wasRunning) { try { Ensure-BrokerMatches -ExpectedVersion $installedVersion -WasRunning $true } catch { } }
    }
    throw
  }
  Write-Host "[ok] current → versions\$targetVersion" -ForegroundColor Green
}

# --- 注册前自检：current\index.mjs 必须真实可达（防 Junction 失效/资产缺失时注册坏路径） ---
$probeEntry = Join-Path $InstallDir 'current\index.mjs'
$probeBroker = Join-Path $InstallDir 'current\broker.mjs'
if (-not (Test-Path -LiteralPath $probeEntry) -or -not (Test-Path -LiteralPath $probeBroker)) {
  throw "注册自检失败：current 下缺少产物 ($probeEntry / $probeBroker)。Junction 或资产异常，已中止注册；安装目录保留待排查。"
}
Write-Host "[ok] 产物自检通过（index.mjs + broker.mjs 可达）" -ForegroundColor Green
Ensure-BrokerMatches -ExpectedVersion $targetVersion -WasRunning $wasRunning

# --- .env（跨版本保留，不覆盖） ---------------------------------------------------
$envFile = Join-Path $InstallDir '.env'
if (-not (Test-Path $envFile)) {
  # iex 模式下 $PSScriptRoot 为空串，Join-Path 只在仓库模式执行
  $template = $(if ($repoMode) { Join-Path $PSScriptRoot '.env.example' } else { '' })
  if ($template -and (Test-Path $template)) {
    Copy-Item $template $envFile
  } else {
    [System.IO.File]::WriteAllText($envFile, "# Figma REST API token（可选，仅 REST 通道需要）`r`n# FIGMA_API_KEY=`r`n", (New-Object System.Text.UTF8Encoding($false)))
  }
  Write-Host "[ok] 已创建 $envFile -- 需要 REST 通道时填入 FIGMA_API_KEY" -ForegroundColor Yellow
}

# --- 客户端动态分发注册（探测到配置才注册；路径固定 current\index.mjs，升级无需重注册） ---
$script:McpEntryPath = Join-Path $InstallDir 'current\index.mjs'
$script:McpEntryJson = (@{ command = 'node'; args = @($script:McpEntryPath) } | ConvertTo-Json -Depth 5 -Compress)
$registeredClients = if ($NoRegister) {
  Write-Host "[..] -NoRegister：跳过客户端注册" -ForegroundColor DarkGray
  @()
} else { Register-AllClients $false }
if ($registeredClients.Count -eq 0 -and -not $NoRegister) {
  Write-Host "[!!] 警告：未检测到任何支持的 AI 客户端配置（Claude Code / Cursor / Windsurf / Gemini / Codex），已跳过注册。" -ForegroundColor Yellow
  Write-Host "     先启动过一次对应客户端让其生成配置，再重跑本脚本即可自动补上。" -ForegroundColor Yellow
}

# --- 清理旧版本（保留最近 $KeepVersions 个） --------------------------------------
try {
  $allVersions = @(Get-ChildItem $versionsDir -Directory | Where-Object { $_.Name -notlike '.*' } | Sort-Object -Descending {
    $v = $null
    if ([version]::TryParse(($_.Name -replace '-.+$',''), [ref]$v)) { $v } else { [version]'0.0.0' }
  })
  if ($allVersions.Count -gt $KeepVersions) {
    $currentTarget = Get-CurrentTarget
    $allVersions | Select-Object -Skip $KeepVersions | Where-Object { (Get-NormalizedDir $_.FullName) -ne $currentTarget } | ForEach-Object {
      try {
        Remove-Item $_.FullName -Recurse -Force -ErrorAction Stop
        Write-Host "[ok] 已清理旧版本 $($_.Name)" -ForegroundColor Yellow
      } catch {
        Write-Host "[..] 旧版本 $($_.Name) 仍被占用，跳过清理" -ForegroundColor DarkGray
      }
    }
  }
} catch {
  Write-Host "[..] 旧版本清理跳过（不影响安装）" -ForegroundColor DarkGray
}

# --- 提示 ------------------------------------------------------------------------
Write-Host ""
Write-Host "Done. v$targetVersion 就绪。" -ForegroundColor Green
Write-Host ""
Write-Host "Figma 插件（首次 30 秒）：" -ForegroundColor Yellow
Write-Host "  1. Figma desktop -> Plugins -> Development -> Import plugin from manifest..." -ForegroundColor Yellow
Write-Host "  2. 选择: $(Join-Path $InstallDir 'current\plugin\manifest.json')" -ForegroundColor Yellow
Write-Host "  3. 日常：打开插件点 Connect 即可（频道码持久化，Claude 自动加入）" -ForegroundColor Yellow
Write-Host ""
Write-Host "更新版本：update.ps1 -Action upgrade" -ForegroundColor Yellow
Write-Host "检查更新：update.ps1 -Action check" -ForegroundColor Yellow
Write-Host "回滚版本：install.ps1 -Action rollback -Version <旧版本>" -ForegroundColor Yellow
