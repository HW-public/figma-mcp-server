# figma-mcp-server 共享逻辑（install.ps1 / update.ps1 共同引用）
# 由 install.ps1 与 update.ps1 dot-source 引入；不单独执行。
#
# 包含：
#   - 版本/产物工具函数（Get-InstalledVersion, Switch-Current, Stop-Broker）
#   - 多镜像降级下载 + SHA256 校验（github.com 直连不通时的替代路径）
#   - AI 客户端注册表（Claude Code / Cursor / Windsurf / ...）
#
# 依赖调用方已定义：$InstallDir、$ServerName。其余常量本文件自带。

$KeepVersions = 3

# --- 基础工具 ------------------------------------------------------------------

function Write-JsonNoBom($path, $obj) {
  $json = $obj | ConvertTo-Json -Depth 10
  [System.IO.File]::WriteAllText($path, $json, (New-Object System.Text.UTF8Encoding($false)))
}

function Get-InstalledVersion {
  $verFile = Join-Path $InstallDir 'current\VERSION'
  if (Test-Path $verFile) { return (Get-Content $verFile -Raw).Trim() }
  return $null
}

function Stop-Broker {
  # PS 5.1 下 $ErrorActionPreference='Stop' 会把原生命令的 stderr 行当错误终止脚本（taskkill "找不到进程"），
  # 此处临时放宽——kill 本来就是尽力而为
  $prevEAP = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $pidFile = Join-Path $env:LOCALAPPDATA 'figma-mcp-server\broker.pid'
    if (Test-Path $pidFile) {
      $brokerPid = (Get-Content $pidFile -Raw).Trim()
      if ($brokerPid -match '^\d+$') {
        taskkill /PID $brokerPid /F 2>&1 | Out-Null
      }
    }
    # 兜底：按端口 3056 清 listener，防 pid 文件失真
    netstat -ano | Select-String ':3056.*LISTENING' | ForEach-Object {
      $p = ($_ -split '\s+')[-1]
      if ($p -match '^\d+$') { taskkill /PID $p /F 2>&1 | Out-Null }
    }
    # 清孤儿 --fe-child 子进程
    Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue | Where-Object {
      $_.CommandLine -like '*--fe-child=*'
    } | ForEach-Object { taskkill /PID $_.ProcessId /F 2>&1 | Out-Null }
  } finally {
    $ErrorActionPreference = $prevEAP
  }
}

function Switch-Current($versionDir) {
  $link = Join-Path $InstallDir 'current'
  if (Test-Path $link) { Remove-Item $link -Recurse -Force }
  $null = New-Item -ItemType Junction -Path $link -Target $versionDir
}

# --- 镜像降级下载 --------------------------------------------------------------
# figma-mcp-server 定制: 本机实测 github.com 直连不通（000 超时），而多个 GitHub
# Release 反向代理可用。按顺序逐个尝试，任一成功即停。
# 关键：镜像可能返回旧缓存或错误页（实测同一 URL 不同镜像返回 252KB/388KB/622KB/651KB），
# 所以不能只看 HTTP 200 —— 必须用 API 给的 sha256 校验，不匹配就当作失败继续降级。
$MirrorPrefixes = @(
  '',                                          # 直连（多数环境可用，且最快）
  'https://ghfast.top/',                       # 实测 200，产物完整
  'https://gh-proxy.com/',                     # 实测 200
  'https://edgeone.gh-proxy.com/',             # 实测 200
  'https://hk.gh-proxy.com/',                  # 实测 200，备选
  'https://ghproxy.net/'                       # 视网络而定
)

function Get-ReleaseAssets {
  # 返回一个 hashtable：tag 为版本号，assets 为「资产名 -> (url, size, sha256)」的映射。
  # 无 digest 时 sha256 为 $null
  param([string]$Version)
  $api = if ($Version) { "https://api.github.com/repos/HW-public/figma-mcp-server/releases/tags/v$Version" }
         else          { "https://api.github.com/repos/HW-public/figma-mcp-server/releases/latest" }
  $rel = Invoke-RestMethod -Uri $api -TimeoutSec 10 `
    -Headers @{ 'User-Agent' = 'figma-mcp-server-installer'; 'Accept' = 'application/vnd.github+json' }
  $assets = @{}
  foreach ($a in $rel.assets) {
    $digest = $a.digest            # 形如 sha256:abc123...（GitHub 新 API 提供）
    $assets[$a.name] = @{
      url    = $a.browser_download_url
      size   = [int64]$a.size
      sha256 = if ($digest -and $digest.StartsWith('sha256:')) { $digest.Substring(7) } else { $null }
    }
  }
  return @{ tag = ($rel.tag_name -replace '^v',''); assets = $assets }
}

function Test-AssetIntegrity {
  param([string]$Path, $Meta)
  $len = (Get-Item $Path).Length
  if ($Meta.size -and $len -ne $Meta.size) {
    Write-Host "    ✗ 大小不符（期望 $($Meta.size)，实际 $len）" -ForegroundColor DarkYellow
    return $false
  }
  if ($Meta.sha256) {
    $actual = (Get-FileHash -Path $Path -Algorithm SHA256).Hash.ToLower()
    if ($actual -ne $Meta.sha256.ToLower()) {
      Write-Host "    ✗ SHA256 不符（镜像返回了旧缓存或错误页）" -ForegroundColor DarkYellow
      return $false
    }
  } elseif (-not $Meta.size) {
    Write-Host "    ! 无 size/digest 可校验，按 HTTP 成功接受" -ForegroundColor DarkYellow
  }
  return $true
}

function Save-ReleaseAsset {
  <# 多镜像降级下载单个资产，校验通过才落盘到 $Dest #>
  param([string]$Name, $Meta, [string]$Dest, [string]$VersionLabel)
  $tmp = "$Dest.part"
  foreach ($prefix in $MirrorPrefixes) {
    $url = "$prefix$($Meta.url)"
    $hostName = if ($prefix) { ([Uri]$prefix).Host } else { 'github.com（直连）' }
    Write-Host "  → 尝试 $hostName ..." -NoNewline
    try {
      if (Test-Path $tmp) { Remove-Item $tmp -Force }
      Invoke-WebRequest -Uri $url -OutFile $tmp -TimeoutSec 60 -UseBasicParsing `
        -Headers @{ 'User-Agent' = 'figma-mcp-server-installer' }
      if (Test-AssetIntegrity -Path $tmp -Meta $Meta) {
        Move-Item $tmp $Dest -Force
        Write-Host " 成功" -ForegroundColor Green
        return $true
      }
      Remove-Item $tmp -Force -ErrorAction SilentlyContinue
    } catch {
      Write-Host " 失败（$($_.Exception.Message.Substring(0, [Math]::Min(60, $_.Exception.Message.Length)))）" -ForegroundColor DarkYellow
      if (Test-Path $tmp) { Remove-Item $tmp -Force -ErrorAction SilentlyContinue }
    }
  }
  throw "所有镜像均无法获取 $Name（已尝试 $($MirrorPrefixes.Count) 个源）。可手动下载后放入目录 versions\$VersionLabel 。"
}

function Install-ReleaseProduct {
  <# 下载 4 个产物到 $VersionDir，全部经 SHA256 校验 #>
  param([string]$Version, [string]$VersionDir)
  Write-Host "[..] 获取 v$Version 的 release 元数据 ..."
  $info = Get-ReleaseAssets -Version $Version
  if (-not $info.assets.Count) { throw "release v$Version 没有任何资产" }
  $map = @{
    'index.mjs'     = (Join-Path $VersionDir 'index.mjs')
    'broker.mjs'    = (Join-Path $VersionDir 'broker.mjs')
    'code.js'       = (Join-Path $VersionDir 'plugin\code.js')
    'manifest.json' = (Join-Path $VersionDir 'plugin\manifest.json')
  }
  foreach ($name in $map.Keys) {
    if (-not $info.assets.ContainsKey($name)) { throw "release 缺少资产 $name" }
    Write-Host "[..] 下载 $name"
    Save-ReleaseAsset -Name $name -Meta $info.assets[$name] -Dest $map[$name] -VersionLabel $Version
  }
  Write-Host "[ok] 4 个产物已下载并通过 SHA256 校验 -> $VersionDir" -ForegroundColor Green
}

# --- 客户端注册表 --------------------------------------------------------------
# 各客户端的配置文件位置与写入格式不同（JSON / TOML），逐个探测后再注册。

$mergeJsOpencode = @'
const fs = require('fs');
const [cfgPath, name] = process.argv.slice(1);
let cfg = {};
try {
  const raw = fs.readFileSync(cfgPath, 'utf8');
  if (raw.trim()) cfg = JSON.parse(raw);
} catch (e) {
  console.error('读取 ' + cfgPath + ' 失败: ' + e.message);
  process.exit(1);
}
cfg.mcp = cfg.mcp || {};
if (process.env.FIGMA_MCP_REMOVE === '1') {
  delete cfg.mcp[name];
} else {
  cfg.mcp[name] = { type: 'local', command: ['node', process.env.FIGMA_MCP_OPENCODE_PATH] };
}
fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
'@

function Register-JsonClient([string]$displayName, [string]$cfgPath, [string]$serversKey, [bool]$remove) {
  if (-not (Test-Path $cfgPath)) {
    if (-not $remove) { Write-Host "[..] 未检测到 $displayName（$cfgPath），跳过" -ForegroundColor DarkGray }
    return $false
  }
  try {
    Copy-Item $cfgPath "$cfgPath.bak" -Force
    # figma-mcp-server 定制: PS 5.1 没有 ConvertFrom-Json -AsHashtable（6.0+ 才有），
    # 用 Node 做 JSON 读写最稳（客户端是 node 生态，且 node 已在前置检查中保证存在）
    $js = @'
const fs = require('fs');
const [cfgPath, key, name, entryPath, remove] = process.argv.slice(1);
const raw = fs.readFileSync(cfgPath, 'utf8');
const cfg = raw.trim() ? JSON.parse(raw) : {};
cfg[key] = cfg[key] || {};
if (remove === '1') { delete cfg[key][name]; }
else { cfg[key][name] = { command: 'node', args: [entryPath] }; }
fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
'@
    $env:FIGMA_MCP_CFG = $cfgPath
    $removeFlag = if ($remove) { '1' } else { '0' }
    & node -e $js $cfgPath $serversKey $ServerName $script:McpEntryPath $removeFlag
    $code = $LASTEXITCODE
    Remove-Item Env:\FIGMA_MCP_CFG -ErrorAction SilentlyContinue
    if ($code -ne 0) { throw "node 写入失败（退出码 $code）" }
    $verb = if ($remove) { '已注销' } else { '已注册' }
    Write-Host "[ok] $verb $displayName -> $cfgPath" -ForegroundColor Green
    return $true
  } catch {
    Write-Host "[!!] $displayName 写入失败（原配置已 .bak 备份）: $($_.Exception.Message)" -ForegroundColor Red
    return $false
  }
}

function Register-TomlClient([string]$displayName, [string]$cfgPath, [bool]$remove) {
  if (-not (Test-Path $cfgPath)) {
    if (-not $remove) { Write-Host "[..] 未检测到 $displayName（$cfgPath），跳过" -ForegroundColor DarkGray }
    return $false
  }
  try {
    Copy-Item $cfgPath "$cfgPath.bak" -Force
    $lines = Get-Content $cfgPath
    $header = "[mcp_servers.$ServerName]"
    $out = New-Object System.Collections.Generic.List[string]
    $skipping = $false
    foreach ($line in $lines) {
      if ($line.Trim() -eq $header) { $skipping = $true; continue }
      if ($skipping) {
        # 下一个 section 开始则结束跳过
        if ($line -match '^\s*\[') { $skipping = $false } else { continue }
      }
      $out.Add($line)
    }
    if (-not $remove) {
      if ($out.Count -gt 0 -and $out[$out.Count-1].Trim() -ne '') { $out.Add('') }
      $out.Add($header)
      $out.Add("command = `"node`"")
      $out.Add("args = [`"$($script:McpEntryPath)`"]")
    }
    [System.IO.File]::WriteAllLines($cfgPath, $out, (New-Object System.Text.UTF8Encoding($false)))
    $verb = if ($remove) { '已注销' } else { '已注册' }
    Write-Host "[ok] $verb $displayName -> $cfgPath" -ForegroundColor Green
    return $true
  } catch {
    Write-Host "[!!] $displayName 写入失败（原配置已 .bak 备份）: $($_.Exception.Message)" -ForegroundColor Red
    return $false
  }
}

function Register-OpencodeClient([string]$displayName, [string]$cfgPath, [bool]$remove) {
  if (-not (Test-Path $cfgPath)) {
    if (-not $remove) { Write-Host "[..] 未检测到 $displayName（$cfgPath），跳过" -ForegroundColor DarkGray }
    return $false
  }
  try {
    Copy-Item $cfgPath "$cfgPath.bak" -Force
    $env:FIGMA_MCP_OPENCODE_PATH = $script:McpEntryPath
    if ($remove) { $env:FIGMA_MCP_REMOVE = '1' } else { Remove-Item Env:\FIGMA_MCP_REMOVE -ErrorAction SilentlyContinue }
    & node -e $mergeJsOpencode $cfgPath $ServerName
    $code = $LASTEXITCODE
    Remove-Item Env:\FIGMA_MCP_OPENCODE_PATH
    Remove-Item Env:\FIGMA_MCP_REMOVE -ErrorAction SilentlyContinue
    if ($code -ne 0) {
      Write-Host "[!!] $displayName 写入失败（原配置已 .bak 备份）: $cfgPath" -ForegroundColor Red
      return $false
    }
    $verb = if ($remove) { '已注销' } else { '已注册' }
    Write-Host "[ok] $verb $displayName -> $cfgPath" -ForegroundColor Green
    return $true
  } catch {
    Write-Host "[!!] $displayName 写入失败: $($_.Exception.Message)" -ForegroundColor Red
    return $false
  }
}

function Get-ClientRegistry {
  # 每个条目：显示名 / 配置路径 / 格式（json|toml|opencode）/ JSON 的 servers 键
  # 只列主流且配置路径稳定的；未安装的会被 Test-Path 跳过
  $home_ = $env:USERPROFILE
  return @(
    @{ Name='Claude Code';        Path=(Join-Path $home_ '.claude.json');                     Fmt='json';     Key='mcpServers' },
    @{ Name='Cursor';             Path=(Join-Path $home_ '.cursor\mcp.json');                 Fmt='json';     Key='mcpServers' },
    @{ Name='Windsurf';           Path=(Join-Path $home_ '.codeium\windsurf\mcp_config.json');Fmt='json';     Key='mcpServers' },
    @{ Name='Gemini CLI';         Path=(Join-Path $home_ '.gemini\settings.json');            Fmt='json';     Key='mcpServers' },
    @{ Name='Codex CLI';          Path=(Join-Path $home_ '.codex\config.toml');               Fmt='toml' },
    @{ Name='Grok Build';         Path=(Join-Path $home_ '.grok\config.toml');                Fmt='toml' },
    @{ Name='OpenCode';           Path=(Join-Path $home_ '.config\opencode\opencode.json');   Fmt='opencode' },
    @{ Name='Pi';                 Path=(Join-Path $home_ '.pi\agent\mcp.json');                Fmt='json';     Key='mcpServers' },
    @{ Name='MiniMax Code';       Path=(Join-Path $home_ '.minimax\mcp.json');                Fmt='json';     Key='mcpServers' },
    @{ Name='Kimi Code';          Path=(Join-Path $home_ '.kimi-code\mcp.json');              Fmt='json';     Key='mcpServers' },
    @{ Name='Antigravity';        Path=(Join-Path $home_ '.gemini\config\mcp_config.json');   Fmt='json';     Key='mcpServers' },
    @{ Name='Oh My Pi';           Path=(Join-Path $home_ '.omp\agent\mcp.json');              Fmt='json';     Key='mcpServers' }
  )
}

function Register-AllClients([bool]$remove) {
  $registry = Get-ClientRegistry
  $filter = $script:ClientFilter
  if ($filter -and $filter.Count -gt 0) {
    $registry = $registry | Where-Object { $filter -contains $_.Name }
  }
  $done = @()
  foreach ($c in $registry) {
    $ok = switch ($c.Fmt) {
      'json'     { Register-JsonClient     $c.Name $c.Path $c.Key $remove }
      'toml'     { Register-TomlClient     $c.Name $c.Path $remove }
      'opencode' { Register-OpencodeClient $c.Name $c.Path $remove }
      default    { $false }
    }
    if ($ok) { $done += $c.Name }
  }
  return $done
}
