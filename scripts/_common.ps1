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
# PS 5.1 默认协议栈可能禁用 TLS 1.2，且 Invoke-WebRequest 进度条会大幅拖慢下载
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }
$ProgressPreference = 'SilentlyContinue'

# --- 基础工具 ------------------------------------------------------------------

function Write-JsonNoBom($path, $obj) {
  $json = $obj | ConvertTo-Json -Depth 10
  $tmp = "$path.tmp-" + $PID
  [System.IO.File]::WriteAllText($tmp, $json, (New-Object System.Text.UTF8Encoding($false)))
  Move-Item -LiteralPath $tmp -Destination $path -Force
}

function Get-NormalizedDir([string]$Path) {
  return [System.IO.Path]::GetFullPath($Path).TrimEnd('\', '/')
}

function Resolve-InstallDir([string]$RepoScriptRoot = '') {
  if ($InstallDir) { $script:InstallDir = Get-NormalizedDir $InstallDir; return }
  $userDir = Join-Path $env:USERPROFILE 'figma-mcp-server'
  $repoDir = if ($RepoScriptRoot) { Join-Path $RepoScriptRoot 'release' } else { $null }
  if ($repoDir -and (Test-Path -LiteralPath (Join-Path $repoDir 'versions'))) { $script:InstallDir = Get-NormalizedDir $repoDir }
  elseif (Test-Path -LiteralPath (Join-Path $userDir 'versions')) { $script:InstallDir = Get-NormalizedDir $userDir }
  elseif ($repoDir) { $script:InstallDir = Get-NormalizedDir $repoDir }
  else { $script:InstallDir = Get-NormalizedDir $userDir }
}

function Read-InstallEnv([string]$Path) {
  $result = @{}
  if (-not (Test-Path -LiteralPath $Path)) { return $result }
  foreach ($line in [System.IO.File]::ReadAllLines($Path, [System.Text.Encoding]::UTF8)) {
    $t = $line.Trim()
    if (-not $t -or $t.StartsWith('#')) { continue }
    if ($t.StartsWith('export ')) { $t = $t.Substring(7).Trim() }
    $eq = $t.IndexOf('=')
    if ($eq -le 0) { continue }
    $k = $t.Substring(0, $eq).Trim()
    $v = $t.Substring($eq + 1).Trim()
    if (($v.Length -ge 2) -and (($v[0] -eq '"' -and $v[-1] -eq '"') -or ($v[0] -eq "'" -and $v[-1] -eq "'"))) {
      $v = $v.Substring(1, $v.Length - 2)
    } elseif ($v -match '^([^#]*)\s+#') {
      $v = $Matches[1].Trim()
    }
    $result[$k] = $v
  }
  return $result
}

function Get-BrokerRuntime {
  $envMap = Read-InstallEnv (Join-Path $InstallDir '.env')
  $port = 3056
  $n = 0
  if ($envMap['FIGMA_MCP_BROKER_PORT'] -and [int]::TryParse($envMap['FIGMA_MCP_BROKER_PORT'], [ref]$n) -and $n -gt 0) { $port = $n }
  if ($env:FIGMA_MCP_BROKER_PORT -and [int]::TryParse($env:FIGMA_MCP_BROKER_PORT, [ref]$n) -and $n -gt 0) { $port = $n }
  $stateDir = Join-Path $env:LOCALAPPDATA 'figma-mcp-server'
  if ($envMap['FIGMA_MCP_STATE_DIR']) { $stateDir = $envMap['FIGMA_MCP_STATE_DIR'] }
  if ($env:FIGMA_MCP_STATE_DIR) { $stateDir = $env:FIGMA_MCP_STATE_DIR }
  return @{
    Port      = $port
    StateDir  = $stateDir
    TokenFile = (Join-Path $stateDir 'broker.token')
    PidFile   = (Join-Path $stateDir 'broker.pid')
  }
}

function Get-ListeningPids([int]$Port) {
  $ids = @()
  try {
    $conns = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    if ($conns) { $ids += @($conns | ForEach-Object { [int]$_.OwningProcess }) }
  } catch { }
  if ($ids.Count -eq 0) {
    $pattern = ":$Port\s+.*\sLISTENING\s+(\d+)\s*$"
    foreach ($line in @(netstat -ano 2>$null)) {
      if ($line -match $pattern) { $ids += [int]$Matches[1] }
    }
  }
  return @($ids | Where-Object { $_ -gt 0 } | Sort-Object -Unique)
}

function Get-ProcessRecord([int]$ProcessId) {
  if ($ProcessId -le 0) { return $null }
  try { return Get-CimInstance Win32_Process -Filter "ProcessId=$ProcessId" -ErrorAction Stop } catch { return $null }
}

function Test-BrokerProcessRecord($Record) {
  if (-not $Record) { return $false }
  return ($Record.Name -eq 'node.exe' -and $Record.CommandLine -and
    ($Record.CommandLine -match 'broker\.(mjs|js)|--fe-child='))
}

function Get-CurrentTarget {
  $link = Join-Path $InstallDir 'current'
  if (-not (Test-Path -LiteralPath $link)) { return $null }
  $item = Get-Item -LiteralPath $link -ErrorAction SilentlyContinue
  if (-not $item -or $item.LinkType -ne 'Junction') { return $null }
  $t = @($item.Target)[0]
  if (-not $t) { return $null }
  return (Get-NormalizedDir $t)
}

function Get-InstalledVersion {
  $verFile = Join-Path $InstallDir 'current\VERSION'
  if (Test-Path -LiteralPath $verFile) { return (Get-Content -LiteralPath $verFile -Raw).Trim() }
  return $null
}

function Stop-Broker {
  $rt = Get-BrokerRuntime
  $pids = New-Object 'System.Collections.Generic.HashSet[int]'
  if (Test-Path -LiteralPath $rt.PidFile) {
    $procId = 0
    $rawPid = (Get-Content -LiteralPath $rt.PidFile -Raw).Trim()
    # 防 PID 复用误杀无关进程：只结束确认为 broker 的进程
    if ([int]::TryParse($rawPid, [ref]$procId) -and $procId -gt 0 -and $procId -ne $PID) {
      $rec = Get-ProcessRecord $procId
      if (Test-BrokerProcessRecord $rec) { [void]$pids.Add($procId) }
    }
  }
  foreach ($procId in (Get-ListeningPids $rt.Port)) {
    if ($procId -ne $PID -and (Test-BrokerProcessRecord (Get-ProcessRecord $procId))) { [void]$pids.Add($procId) }
  }
  $wasRunning = ($pids.Count -gt 0)

  # PS 5.1 下 $ErrorActionPreference='Stop' 会把原生命令的 stderr 行当错误终止脚本（taskkill "找不到进程"），
  # 此处临时放宽——kill 本来就是尽力而为
  $prevEAP = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    # 停之前先快照：只收集本次所停 broker 的 --fe-child 子进程（父进程被杀后子进程可能被重新挂到别的 PID 下）；
    # 另外清掉命令行指向本安装目录、但父进程已不存在的孤儿（例如旧版 taskkill /F 未带 /T 留下的桥进程）
    $stoppedPids = @($pids)
    $installNeedle = Get-NormalizedDir $InstallDir
    $nodes = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue)
    $childPids = New-Object 'System.Collections.Generic.HashSet[int]'
    foreach ($proc in $nodes) {
      if (-not $proc.CommandLine -or $proc.CommandLine -notlike '*--fe-child=*') { continue }
      if ($stoppedPids -contains [int]$proc.ParentProcessId) { [void]$childPids.Add([int]$proc.ProcessId); continue }
      $inInstall = $proc.CommandLine.IndexOf($installNeedle, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
      if ($inInstall -and -not (Get-Process -Id ([int]$proc.ParentProcessId) -ErrorAction SilentlyContinue)) {
        [void]$childPids.Add([int]$proc.ProcessId)
      }
    }
    foreach ($procId in @($pids)) { taskkill /PID $procId /F /T 2>&1 | Out-Null }
    foreach ($procId in @($childPids)) { taskkill /PID $procId /F 2>&1 | Out-Null }

    # 等待旧进程退出、端口释放，避免紧接着拉起新 broker 时抢端口或读到半退出状态
    for ($i = 0; $i -lt 25; $i++) {
      $alive = $false
      foreach ($procId in @($pids)) { if (Get-Process -Id $procId -ErrorAction SilentlyContinue) { $alive = $true; break } }
      $own = @(@(Get-ListeningPids $rt.Port) | Where-Object { $pids.Contains([int]$_) })
      if (-not $alive -and $own.Count -eq 0) { break }
      Start-Sleep -Milliseconds 200
    }
  } finally {
    $ErrorActionPreference = $prevEAP
  }
  $left = @(Get-ListeningPids $rt.Port)
  $stuckOurs = @($left | Where-Object { $pids.Contains([int]$_) })
  if ($stuckOurs.Count -gt 0) {
    throw "broker 进程（pid $($stuckOurs -join ', ')）未能结束且仍占用端口 $($rt.Port)；已中止切换以免新旧 broker 混用"
  }
  if ($left.Count -gt 0 -and $wasRunning) {
    Write-Host "[..] 端口 $($rt.Port) 现由进程 $($left -join ', ') 占用（非本次所停 broker），启动新 broker 时可能失败" -ForegroundColor DarkYellow
  }
  if ($wasRunning -and (Test-Path -LiteralPath $rt.PidFile)) {
    Remove-Item -LiteralPath $rt.PidFile -Force -ErrorAction SilentlyContinue
  }
  return $wasRunning
}

function Switch-Current($versionDir) {
  $link = Join-Path $InstallDir 'current'
  $newLink = Join-Path $InstallDir 'current.new'
  $oldLink = Join-Path $InstallDir 'current.old'
  $target = Get-NormalizedDir $versionDir
  if ((Get-CurrentTarget) -eq $target) { return }
  foreach ($rel in @('index.mjs', 'broker.mjs')) {
    if (-not (Test-Path -LiteralPath (Join-Path $target $rel) -PathType Leaf)) {
      throw "目标版本缺少产物 $rel，拒绝切换 current"
    }
  }
  foreach ($tmp in @($newLink, $oldLink)) {
    if (Test-Path -LiteralPath $tmp) { [System.IO.Directory]::Delete($tmp) }
  }
  $null = New-Item -ItemType Junction -Path $newLink -Target $target
  $hadOld = (Test-Path -LiteralPath $link)
  if ($hadOld) {
    $item = Get-Item -LiteralPath $link -Force -ErrorAction SilentlyContinue
    if (-not $item -or $item.LinkType -ne 'Junction') {
      [System.IO.Directory]::Delete($newLink)
      throw "current 不是 Junction（异常目录/文件），已中止切换以免误删数据"
    }
  }
  try {
    if ($hadOld) { Rename-Item -LiteralPath $link -NewName 'current.old' -Force }
    Rename-Item -LiteralPath $newLink -NewName 'current' -Force
  } catch {
    if (Test-Path -LiteralPath $link) { [System.IO.Directory]::Delete($link) }
    if ($hadOld -and (Test-Path -LiteralPath $oldLink)) { Rename-Item -LiteralPath $oldLink -NewName 'current' -Force }
    if (Test-Path -LiteralPath $newLink) { [System.IO.Directory]::Delete($newLink) }
    throw
  }
  # 只删除 Junction 本身（非递归），不触碰目标版本目录内容
  if ($hadOld -and (Test-Path -LiteralPath $oldLink)) { [System.IO.Directory]::Delete($oldLink) }
}

function Test-VersionDir([string]$VersionDir, [string]$ExpectedVersion) {
  if (-not (Test-Path -LiteralPath $VersionDir)) { return $false }
  $required = @('VERSION', 'index.mjs', 'broker.mjs', 'plugin\code.js', 'plugin\manifest.json')
  foreach ($rel in $required) {
    $p = Join-Path $VersionDir $rel
    if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { return $false }
    if ((Get-Item -LiteralPath $p).Length -le 0) { return $false }
  }
  $ver = (Get-Content -LiteralPath (Join-Path $VersionDir 'VERSION') -Raw).Trim()
  if ($ver -ne $ExpectedVersion) { return $false }
  try { $null = Get-Content -LiteralPath (Join-Path $VersionDir 'plugin\manifest.json') -Raw | ConvertFrom-Json } catch { return $false }
  $hashFile = Join-Path $VersionDir 'integrity.json'
  if (Test-Path -LiteralPath $hashFile) {
    try {
      $hashes = Get-Content -LiteralPath $hashFile -Raw | ConvertFrom-Json
      foreach ($prop in $hashes.PSObject.Properties) {
        $p = Join-Path $VersionDir ($prop.Name -replace '/', '\')
        if (-not (Test-Path -LiteralPath $p)) { return $false }
        if ((Get-FileHash -Path $p -Algorithm SHA256).Hash -ne $prop.Value) { return $false }
      }
    } catch { return $false }
  }
  return $true
}

function Write-VersionIntegrity([string]$VersionDir) {
  $hashes = [ordered]@{}
  foreach ($rel in @('index.mjs', 'broker.mjs', 'plugin\code.js', 'plugin\manifest.json')) {
    $hashes[($rel -replace '\\', '/')] = (Get-FileHash -Path (Join-Path $VersionDir $rel) -Algorithm SHA256).Hash.ToLower()
  }
  Write-JsonNoBom (Join-Path $VersionDir 'integrity.json') $hashes
}

function Install-ProductForVersion {
  param([string]$Version, [string]$VersionDir, [string]$RepoRoot, [string]$RepoVersion)
  $useRepoBuild = [bool]$RepoRoot -and ($RepoVersion -eq $Version) -and (Test-Path (Join-Path $RepoRoot 'dist\bundle\index.mjs'))
  if (-not $useRepoBuild -and (Test-VersionDir $VersionDir $Version)) {
    Write-Host "[ok] versions\$Version 已存在且完整性校验通过，直接复用" -ForegroundColor Green
    return
  }
  if (Test-Path -LiteralPath $VersionDir) {
    if ($useRepoBuild) {
      Write-Host "[..] 仓库模式：用本地构建产物刷新 versions\$Version" -ForegroundColor DarkGray
    } else {
      Write-Host "[!!] versions\$Version 已存在但缺少产物/校验失败（可能上次下载中断），将重新准备" -ForegroundColor Yellow
    }
  }
  if ([bool]$RepoRoot -and -not $useRepoBuild -and (Test-Path (Join-Path $RepoRoot 'dist\bundle\index.mjs'))) {
    Write-Host "[..] 目标 v$Version 与仓库版本 v$RepoVersion 不一致，改从 Release 获取对应版本产物" -ForegroundColor DarkGray
  }
  $versionsRoot = Split-Path $VersionDir -Parent
  $staging = Join-Path $versionsRoot (".staging-$Version-" + [guid]::NewGuid().ToString('N').Substring(0, 6))
  $backupDir = Join-Path $versionsRoot (".broken-$Version-" + [guid]::NewGuid().ToString('N').Substring(0, 6))
  $movedOld = $false
  try {
    if ($useRepoBuild) {
      $files = [ordered]@{
        'index.mjs'         = (Join-Path $RepoRoot 'dist\bundle\index.mjs')
        'broker.mjs'        = (Join-Path $RepoRoot 'dist\bundle\broker.mjs')
        'plugin\code.js'    = (Join-Path $RepoRoot 'plugin\code.js')
        'plugin\manifest.json' = (Join-Path $RepoRoot 'plugin\manifest.json')
      }
      foreach ($k in $files.Keys) {
        if (-not (Test-Path -LiteralPath $files[$k] -PathType Leaf)) { throw "仓库缺少产物 $k（请先运行 pnpm run release）" }
      }
      New-Item -ItemType Directory -Force -Path $staging, (Join-Path $staging 'plugin') | Out-Null
      foreach ($k in $files.Keys) { Copy-Item -LiteralPath $files[$k] -Destination (Join-Path $staging $k) -Force }
      Write-Host "[ok] 仓库产物已拷贝到暂存目录" -ForegroundColor Green
    } else {
      Install-ReleaseProduct -Version $Version -VersionDir $staging
    }
    Set-Content -LiteralPath (Join-Path $staging 'VERSION') -Value $Version -NoNewline
    Write-VersionIntegrity $staging
    if (-not (Test-VersionDir $staging $Version)) { throw "v$Version 产物完整性校验未通过，已中止" }
    if (Test-Path -LiteralPath $VersionDir) {
      Move-Item -LiteralPath $VersionDir -Destination $backupDir -Force
      $movedOld = $true
    }
    Move-Item -LiteralPath $staging -Destination $VersionDir -Force
    if ($movedOld -and (Test-Path -LiteralPath $backupDir)) {
      try { Remove-Item -LiteralPath $backupDir -Recurse -Force -ErrorAction Stop }
      catch { Write-Host "[..] 旧目录 $backupDir 清理失败（可稍后手动删除）" -ForegroundColor DarkGray }
    }
    Write-Host "[ok] v$Version 已就绪（产物完整性校验通过） -> $VersionDir" -ForegroundColor Green
  } catch {
    if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue }
    if ($movedOld -and -not (Test-Path -LiteralPath $VersionDir) -and (Test-Path -LiteralPath $backupDir)) {
      Move-Item -LiteralPath $backupDir -Destination $VersionDir -Force -ErrorAction SilentlyContinue
    }
    throw
  }
}

function Get-BrokerInfo {
  param([int]$TimeoutMs = 800)
  $rt = Get-BrokerRuntime
  if (-not (Test-Path -LiteralPath $rt.TokenFile)) { return $null }
  $token = (Get-Content -LiteralPath $rt.TokenFile -Raw).Trim()
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $iar = $client.BeginConnect('127.0.0.1', $rt.Port, $null, $null)
    if (-not $iar.AsyncWaitHandle.WaitOne($TimeoutMs)) { return $null }
    $client.EndConnect($iar)
    $stream = $client.GetStream()
    $stream.ReadTimeout = $TimeoutMs
    $payload = [System.Text.Encoding]::UTF8.GetBytes((@{ type = 'hello'; token = $token; clientName = 'figma-mcp-installer' } | ConvertTo-Json -Compress))
    $lenBytes = [BitConverter]::GetBytes([uint32]$payload.Length)
    [Array]::Reverse($lenBytes)
    $stream.Write($lenBytes, 0, 4)
    $stream.Write($payload, 0, $payload.Length)
    $header = New-Object byte[] 4
    $read = 0
    while ($read -lt 4) {
      $n = $stream.Read($header, $read, 4 - $read)
      if ($n -le 0) { return $null }
      $read += $n
    }
    [Array]::Reverse($header)
    $bodyLen = [BitConverter]::ToInt32($header, 0)
    if ($bodyLen -le 0 -or $bodyLen -gt 1048576) { return $null }
    $body = New-Object byte[] $bodyLen
    $read = 0
    while ($read -lt $bodyLen) {
      $n = $stream.Read($body, $read, $bodyLen - $read)
      if ($n -le 0) { return $null }
      $read += $n
    }
    $msg = [System.Text.Encoding]::UTF8.GetString($body) | ConvertFrom-Json
    if ($msg.type -eq 'welcome') { return $msg }
    return $null
  } catch { return $null }
  finally {
    $client.Close()
    $client.Dispose()
  }
}

function Start-Broker {
  $brokerEntry = Join-Path $InstallDir 'current\broker.mjs'
  if (-not (Test-Path -LiteralPath $brokerEntry -PathType Leaf)) { throw "找不到 broker 入口：$brokerEntry" }
  $nodeExe = (Get-Command node -ErrorAction Stop).Source
  $proc = Start-Process -FilePath $nodeExe -ArgumentList @("`"$brokerEntry`"") -WorkingDirectory $InstallDir -WindowStyle Hidden -PassThru
  Write-Host "[..] 已拉起新 broker (pid=$($proc.Id))，正在校验版本..." -ForegroundColor DarkGray
}

function Ensure-BrokerMatches {
  param([string]$ExpectedVersion, [bool]$WasRunning)
  $cur = Get-BrokerInfo
  if (-not $cur) {
    if (-not $WasRunning) { return }
    Start-Broker
  } elseif ($cur.serverVersion -ne $ExpectedVersion) {
    Write-Host "[..] 运行中的 broker 为 v$($cur.serverVersion)，正在切换到 v$ExpectedVersion ..." -ForegroundColor DarkGray
    Stop-Broker | Out-Null
    Start-Broker
  } else {
    Write-Host "[ok] broker 已运行 v$($cur.serverVersion)（bridge=$($cur.bridge)）" -ForegroundColor Green
    return
  }
  $deadline = (Get-Date).AddSeconds(12)
  while ((Get-Date) -lt $deadline) {
    $cur = Get-BrokerInfo -TimeoutMs 500
    if ($cur -and $cur.serverVersion -eq $ExpectedVersion) {
      Write-Host "[ok] broker 已运行 v$($cur.serverVersion)（bridge=$($cur.bridge)）" -ForegroundColor Green
      return
    }
    if ($cur -and $cur.serverVersion -ne $ExpectedVersion) {
      # 旧会话客户端在重连窗口内把旧版 broker 拉起来了：停掉后重新拉起当前版本
      Write-Host "[..] 检测到旧会话重拉了旧版 broker v$($cur.serverVersion)，重新拉起 v$ExpectedVersion ..." -ForegroundColor DarkYellow
      Stop-Broker | Out-Null
      Start-Broker
    } else {
      Start-Sleep -Milliseconds 300
    }
  }
  throw "broker 未在 12s 内以 v$ExpectedVersion 就绪；请重启 MCP 客户端会话后重试 update.ps1 -Action upgrade"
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
  $rel = $null
  $lastErr = $null
  for ($attempt = 1; $attempt -le 3; $attempt++) {
    try {
      $rel = Invoke-RestMethod -Uri $api -TimeoutSec 15 `
        -Headers @{ 'User-Agent' = 'figma-mcp-server-installer'; 'Accept' = 'application/vnd.github+json' } -ErrorAction Stop
      break
    } catch {
      $lastErr = $_
      if ($attempt -lt 3) { Start-Sleep -Milliseconds (800 * $attempt) }
    }
  }
  if (-not $rel) { throw "获取 Release 元数据失败（重试 3 次）：$($lastErr.Exception.Message)" }
  if ($Version -and ($rel.tag_name -replace '^v', '') -ne $Version) {
    throw "Release 标签不匹配：请求 v$Version，实际返回 $($rel.tag_name)"
  }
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
  $parent = Split-Path $Dest -Parent
  if (-not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
  $tmp = "$Dest.part-" + [guid]::NewGuid().ToString('N').Substring(0, 6)
  try {
    foreach ($prefix in $MirrorPrefixes) {
      $url = "$prefix$($Meta.url)"
      $hostName = if ($prefix) { ([Uri]$prefix).Host } else { 'github.com（直连）' }
      Write-Host "  → 尝试 $hostName ..." -NoNewline
      try {
        if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force }
        Invoke-WebRequest -Uri $url -OutFile $tmp -TimeoutSec 90 -UseBasicParsing `
          -Headers @{ 'User-Agent' = 'figma-mcp-server-installer' } -ErrorAction Stop
        if ((Test-Path -LiteralPath $tmp) -and (Test-AssetIntegrity -Path $tmp -Meta $Meta)) {
          Move-Item -LiteralPath $tmp -Destination $Dest -Force
          Write-Host " 成功" -ForegroundColor Green
          return $true
        }
        Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
      } catch {
        $msg = $_.Exception.Message
        Write-Host " 失败（$($msg.Substring(0, [Math]::Min(60, $msg.Length)))）" -ForegroundColor DarkYellow
        if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
      }
    }
    throw "所有镜像均无法获取 $Name（已尝试 $($MirrorPrefixes.Count) 个源）。可手动下载后放入目录 versions\$VersionLabel 。"
  } finally {
    if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
  }
}

function Install-ReleaseProduct {
  <# 下载 4 个产物到 $VersionDir，全部经 SHA256 校验（供暂存目录调用） #>
  param([string]$Version, [string]$VersionDir)
  if (-not (Test-Path -LiteralPath $VersionDir)) { New-Item -ItemType Directory -Force -Path $VersionDir | Out-Null }
  New-Item -ItemType Directory -Force -Path (Join-Path $VersionDir 'plugin') | Out-Null
  Write-Host "[..] 获取 v$Version 的 release 元数据 ..."
  $info = Get-ReleaseAssets -Version $Version
  if (-not $info.assets.Count) { throw "release v$Version 没有任何资产" }
  $map = @{
    'index.mjs'     = (Join-Path $VersionDir 'index.mjs')
    'broker.mjs'    = (Join-Path $VersionDir 'broker.mjs')
    'code.js'       = (Join-Path $VersionDir 'plugin\code.js')
    'manifest.json' = (Join-Path $VersionDir 'plugin\manifest.json')
  }
  foreach ($name in @('index.mjs', 'broker.mjs', 'code.js', 'manifest.json')) {
    if (-not $info.assets.ContainsKey($name)) { throw "release 缺少资产 $name" }
    Write-Host "[..] 下载 $name"
    Save-ReleaseAsset -Name $name -Meta $info.assets[$name] -Dest $map[$name] -VersionLabel $Version
  }
  Write-Host "[ok] 4 个产物已下载并通过 SHA256 校验" -ForegroundColor Green
}

# --- 客户端注册表 --------------------------------------------------------------
# 各客户端的配置文件位置与写入格式不同（JSON / TOML），逐个探测后再注册。

$mergeJsOpencode = @'
const fs = require('fs');
const [cfgPath, name] = process.argv.slice(1);
let cfg = {};
try {
  let raw = fs.readFileSync(cfgPath, 'utf8');
  if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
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
fs.writeFileSync(cfgPath + '.tmp-' + process.pid, JSON.stringify(cfg, null, 2) + '\n');
fs.renameSync(cfgPath + '.tmp-' + process.pid, cfgPath);
'@

function Register-JsonClient([string]$displayName, [string]$cfgPath, [string]$serversKey, [bool]$remove) {
  if (-not (Test-Path $cfgPath)) {
    if (-not $remove) { Write-Host "[..] 未检测到 $displayName（$cfgPath），跳过" -ForegroundColor DarkGray }
    return $false
  }
  try {
    if (-not (Test-Path -LiteralPath "$cfgPath.bak")) { Copy-Item -LiteralPath $cfgPath -Destination "$cfgPath.bak" -Force }
    # figma-mcp-server 定制: PS 5.1 没有 ConvertFrom-Json -AsHashtable（6.0+ 才有），
    # 用 Node 做 JSON 读写最稳（客户端是 node 生态，且 node 已在前置检查中保证存在）
    $js = @'
const fs = require('fs');
const [cfgPath, key, name, entryPath, remove] = process.argv.slice(1);
let raw = fs.readFileSync(cfgPath, 'utf8');
if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
const cfg = raw.trim() ? JSON.parse(raw) : {};
cfg[key] = cfg[key] || {};
if (remove === '1') { delete cfg[key][name]; }
else { cfg[key][name] = { command: 'node', args: [entryPath] }; }
fs.writeFileSync(cfgPath + '.tmp-' + process.pid, JSON.stringify(cfg, null, 2) + '\n');
fs.renameSync(cfgPath + '.tmp-' + process.pid, cfgPath);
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
    if (-not (Test-Path -LiteralPath "$cfgPath.bak")) { Copy-Item -LiteralPath $cfgPath -Destination "$cfgPath.bak" -Force }
    $lines = [System.IO.File]::ReadAllLines($cfgPath, [System.Text.Encoding]::UTF8)
    $header = "[mcp_servers.$ServerName]"
    $headerRx = '^\s*\[' + [regex]::Escape("mcp_servers.$ServerName") + '\]\s*(#.*)?$'
    $out = New-Object System.Collections.Generic.List[string]
    $skipping = $false
    foreach ($line in $lines) {
      if ($line -match $headerRx) { $skipping = $true; continue }
      if ($skipping) {
        # 下一个 section 开始则结束跳过
        if ($line -match '^\s*\[') { $skipping = $false } else { continue }
      }
      $out.Add($line)
    }
    if (-not $remove) {
      while ($out.Count -gt 0 -and [string]::IsNullOrWhiteSpace($out[$out.Count - 1])) { $out.RemoveAt($out.Count - 1) }
      if ($out.Count -gt 0) { $out.Add('') }
      $out.Add($header)
      $out.Add("command = `"node`"")
      # TOML 双引号字符串中反斜杠是转义符，Windows 路径必须转义（\U 等会导致解析失败）
      $tomlPath = $script:McpEntryPath.Replace('\', '\\').Replace('"', '\"')
      $out.Add("args = [`"$tomlPath`"]")
    }
    $tmp = "$cfgPath.tmp-$PID"
    [System.IO.File]::WriteAllLines($tmp, $out, (New-Object System.Text.UTF8Encoding($false)))
    Move-Item -LiteralPath $tmp -Destination $cfgPath -Force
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
    if (-not (Test-Path -LiteralPath "$cfgPath.bak")) { Copy-Item -LiteralPath $cfgPath -Destination "$cfgPath.bak" -Force }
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
  $home_ = if ($script:ProfileDir) { $script:ProfileDir } else { $env:USERPROFILE }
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
