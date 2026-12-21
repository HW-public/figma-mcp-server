# figma-mcp-server

统一 Figma MCP server：**REST 无头读** + **插件桥实时读写** 双通道，REST 与 live 工具按通道各司其职、互不降级。

## 架构设计

### 全景图

```
┌─ 会话侧（每个 Claude 会话各一个进程，Claude Code spawn） ─────────────────────┐
│                                                                              │
│  Claude Code ◀── stdio (MCP 协议) ──▶ index.ts → server.ts → 工具路由         │
│                                        ├─ REST 无头读 ──┐                     │
│                                        └─ live / 本地工具 ┤                   │
│                                                          ▼                   │
│                                        client/（会话通道）                     │
│                                        ├─ live.ts   瘦客户端（TCP 分帧）      │
│                                        └─ rest-*.ts HTTPS → Figma REST API   │
└──────────────────────────────────────────────────────────────────────────────┘
                    │ 按需拉起 + TCP 127.0.0.1:3056（token 认证）
                    ▼
┌─ broker/（进程编排，全机唯一守护进程） ────────────────────────────────────────┐
│  端口抢占 → 频道池/会话绑定 → 每频道独立 FIFO 队列（跨频道并行）→ 批处理互斥     │
│  ├─ 只读缓存（16 工具，TTL 1500ms）     ├─ 更新探测 · update_status            │
│  ├─ 本地工具：channel_list / channel_use / update_status · batch_execute      │
│  ├─ 自愈：桥 2s 重拉 · 子进程 WS 重建 · channel.json 池自动接回                │
│  └─ spawn 自身 + --fe-child 路由（子进程代码已打进 broker.mjs）                │
│        ├─ --fe-child=server → bridge/server.ts（MCP child，stdio）            │
│        └─ --fe-child=socket → bridge/socket.ts（WS 桥 :3055，多频道）          │
└──────────────────────────────────────────────────────────────────────────────┘
                    │ WS 频道握手：频道码 ↔ 插件实例（一窗口一插件一频道）
                    ▼
┌─ Figma 插件（plugin/，Figma 沙箱内） ──────────────────────────────────────────┐
│  UI（频道卡/范围选择）→ handlers/（原子操作）→ 护栏：范围锁定/节点名校验/坐标系   │
└──────────────────────────────────────────────────────────────────────────────┘
        protocol/ = 频道协议 + 错误码 + 节点类型 + 版本（broker/bridge/tools 共用）
```

### 分层职责

| 层 | 目录 | 职责 | 实例数 |
|---|---|---|---|
| 入口 | `index.ts` `server.ts` `config.ts` | 每会话 MCP server 组装、双通道路由、env 配置 | 每会话 1 |
| 会话通道 | `client/` | live 瘦客户端（broker 通信）+ REST 读通道（Figma API） | 每会话 1 |
| 进程编排 | `broker/` | 守护进程：端口抢占、子进程生命周期、每频道独立 FIFO 队列（批处理全局互斥锁）、频道池持久化、只读缓存、工具表推送、更新探测与自愈 | 全机 1 |
| 插件桥 | `bridge/` | 连接 Figma 插件的子进程对（MCP child + WS 桥）及其支撑模块 | 全机 1 对 |
| 工具层 | `tools/` | 64 个 live 工具的 zod schema 定义（bridge/server.ts 注册）；渠道/更新等 broker 本地工具在 `broker/` | — |
| 协议层 | `protocol/` | 频道握手协议、错误码、节点类型、版本常量（多方共用，无依赖） | — |
| 插件端 | `plugin/` | Figma 沙箱内运行的插件（UI/频道卡/handler），一窗口一插件一频道 | Figma 内 1 |

依赖单向无环：`入口 → client → broker`；`bridge → tools/protocol`；`protocol` 不依赖任何层。

### 关键机制

- **多会话并发安全（画布单写者）**：broker 内**每频道一条独立 FIFO 队列**——同一文档串行保序、跨文档并行；批处理走全局互斥锁（批内 `@opN`/`clientRef` 引用要求全局有序）。客户端断开自动清理其未执行的调用
- **broker 生命周期**：首个会话按需 detached 拉起（无需 hook/开机自启）→ 无客户端闲置 30 分钟自退 → 被杀后任意会话下次调用自愈；启动先抢 3056 端口再拉子进程，并发唤醒的败者空手退出，杜绝孤儿抢占频道
- **单文件进程模型**：bridge 两套代码由 `scripts/bundle.mjs` 一并打进 broker.mjs，broker 以 `--fe-child=server|socket` spawn 自身完成路由——分发物只有 `index.mjs` + `broker.mjs`
- **版本握手**：broker spawn 子进程时经 env 注入构建版本，频道握手 serverVersion 与插件同源比对，不一致即 VERSION_MISMATCH 拒连
- **工具表推送**：broker 在客户端认证时和桥就绪时主动推送工具表，瘦客户端不会停留在空表（消除启动竞态）
- **插件桥双进程**：socket.ts 持有 WS 桥（:3055，插件唯一接入点），server.ts 是 MCP child（stdio），两者经 WS 中继命令/回执，崩溃由 broker 重拉
- **风暴读缓存**：16 个只读工具（node_info/page_info/get_metadata/find_nodes/viewport_get/selection_get/list_fonts 等，schema 带 readOnlyHint）按 工具+规范化参数 缓存 TTL 毫秒（`FIGMA_MCP_READ_CACHE_TTL_MS`，默认 1500，≤0 禁用）；任何写工具成功即整表清空，读响应带 `fromCache`/`snapshotAgeMs` 可自查是否命中缓存
- **多频道**：一个 MCP 同时服务多个 Figma 窗口（多文档并行）。`channel_list` 看频道池 + 文档名映射 + 本会话绑定；`channel_use` 把本会话绑定到频道；路由优先级 `args.channel` > 会话绑定 > 默认频道；未 join 的频道返回 `CHANNEL_NOT_JOINED`；batch 每个 op 可带 `channel`
- **崩溃自愈**：socket 桥退出 2 秒自动重拉并同步重建 MCP 子进程（EADDRINUSE/正常退出不重拉）；子进程内部 WS 死亡（含 `Not connected to Figma`）自动重建（复用重试+重进频道）；`channel.json` 持久化频道池，broker 重启自动接回；池内未接回频道静默退避补 join（5s→15s→60s），插件断开后摘除标记、重连自动接回；pid 文件在抢端口成功后才写
- **更新检测**：broker 启动时异步探测 GitHub Releases（3s 超时、失败静默）；有新版写 `update-available.json`（含各资产 size + sha256）并推送提示给已连接客户端（瘦客户端 stderr → MCP 宿主日志/界面可见）。用 `update_status` 工具可随时查询（`refresh:true` 强制重查）

### 状态与配置

- 运行状态集中 `%LOCALAPPDATA%\figma-mcp-server\`（log 5MB 轮转 / pid / token / channel.json / update-available.json），与安装目录解耦
- 全部端口与路径 env 可覆盖（`FIGMA_MCP_BROKER_PORT` / `FIGMA_EDIT_BRIDGE_PORT` / `FIGMA_MCP_STATE_DIR` / `FIGMA_MCP_BROKER_IDLE_EXIT_MS`），测试与多实例友好

## Figma 插件（随本项目自带，单文件分发）

插件构建产物 `plugin/code.js` 是**自包含单文件**（UI 已内联，`plugin/build.mjs` 构建时注入 `__html__` 并自检），分发只需 `code.js` + `manifest.json` 两个文件。

**一次性导入**（install.ps1 已自动把这两个文件放到安装目录）：

1. Figma 桌面版 → `Plugins → Development → Import plugin from manifest…`
2. 选择 `<安装目录>\plugin\manifest.json`（一键安装模式脚本输出会打印完整路径）
3. 以后使用：`Plugins → Development → Figma Edit MCP` → 点 **Connect** → 插件窗口别关（可点"–"缩成小条）

插件改动后用 `pnpm plugin:build` 重新打包（Figma 里重开插件生效）。

**频道码固定持久化**：频道码的权威载体是**文档内插件数据**（`figma.root.setPluginData`，跟 .fig 文件走）——重开插件、文档改名、清插件存储、换机器都不变；`clientStorage` 仅作迁移/缓存。每个文档一个码（多窗口不撞码）。插件界面顶部频道卡大字显示 + 一键复制；broker 侧频道池持久化在 `%LOCALAPPDATA%\figma-mcp-server\channel.json`，重启自动接回。日常 = 开 Figma → 点一下插件。

日常动作只有两个：**开 Figma → 点一下插件**。其余全自动。

## 快速开始

**前提**：Node.js 20+（`node -v`）；Figma 桌面版。`FIGMA_API_KEY` 可选——只有 REST 通道需要，不配置 live 通道照常工作。

### 1. 安装

**推荐：不克隆仓库，一行命令**（装到 `%USERPROFILE%\figma-mcp-server`）。脚本会在本地没有 `scripts/_common.ps1` 时自动按多镜像降级从远程拉取：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -Command "iex ((New-Object System.Net.WebClient).DownloadString('https://raw.githubusercontent.com/HW-public/figma-mcp-server/master/install.ps1'))"
```

**已克隆仓库**：直接跑本地脚本（优先用仓库本地 `dist/bundle`，更快）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

安装脚本自动完成：下载 `index.mjs` + `broker.mjs` + 插件 → 装到 `versions\<x.y.z>\` 并以 `current` Junction 指向 → 生成 `.env` → 探测并注册 12 个 AI 客户端（Claude Code / Cursor / Windsurf / Gemini CLI / Codex CLI / OpenCode / Pi / MiniMax Code / Kimi Code / Antigravity / Oh My Pi / Grok Build，存在的才注册；改配置前自动 `.bak`）。**幂等可重跑**。按需加参数：

| 参数 | 说明 |
|---|---|
| `-Version 1.0.6` | 指定版本（默认 latest） |
| `-InstallDir <路径>` | 自定义安装目录（默认 `%USERPROFILE%\figma-mcp-server`） |
| `-Clients 'Claude Code'` | 只注册指定客户端 |
| `-NoRegister` | 只装文件、不改任何客户端配置（测试 / 多实例） |

装完后按上面「Figma 插件」导入 `<安装目录>\current\plugin\manifest.json`，重启 Claude Code 会话。

### 2. 更新

与安装分开，用 `update.ps1`（远程一行或本地均可）：

```powershell
# 远程（未克隆仓库）
powershell -NoProfile -ExecutionPolicy Bypass -Command "iex ((New-Object System.Net.WebClient).DownloadString('https://raw.githubusercontent.com/HW-public/figma-mcp-server/master/update.ps1'))"

# 本地仓库
powershell -NoProfile -ExecutionPolicy Bypass -File .\update.ps1 -Action check    # 只报告当前/最新版本
powershell -NoProfile -ExecutionPolicy Bypass -File .\update.ps1 -Action upgrade  # 升级到最新
```

- 升级 = 下载到暂存目录并校验完整性（多镜像降级 + **SHA256** + 落位前全量复核）→ **原子切换** `current` → 重启运行中的 broker 并**握手校验 broker 版本**；已连接的会话会自动重连新 broker，重启会话可加载新版客户端代码；失败自动回退原 `current` 与 broker
- 下载走**多镜像降级**（直连 → ghfast.top → gh-proxy.com → edgeone.gh-proxy.com → hk.gh-proxy.com → ghproxy.net），每个资产用 GitHub API 返回的 **SHA256 校验**（镜像可能返回旧缓存或错误页），下载中断不会留下被误判为可用的半成品目录
- 运行中也能查：工具 `update_status`（或直接问 AI）；broker 启动时发现新版会在日志里提示

> GitHub 直连不通时，把 `https://raw.githubusercontent.com/...` 换成镜像前缀（`https://ghfast.top/https://raw.githubusercontent.com/...` 等）；改完后脚本内部同样按此顺序降级。

### 3. 回滚 / 卸载

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -Action rollback -Version 1.0.3
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -Action uninstall
```

### 4. 开发者：从源码手动运行

```bash
pnpm install
cp .env.example .env        # 填入 FIGMA_API_KEY（REST 通道需要；live 通道不需要）
pnpm build
claude mcp add figma-mcp-server -- node <仓库路径>\dist\index.js
```

## CI/CD

- **CI**（push/PR 到 main）：Windows 跑 `lint → typecheck → build → bundle → plugin:build → smoke` 全门禁
- **Release**（推 `v*` tag）：全门禁通过后 `gh release create` 发布四个资产：`index.mjs`（MCP server 单文件）+ `broker.mjs`（进程编排单文件）+ `code.js`（插件单文件）+ `manifest.json`（插件清单）。发布正文优先取仓库内 `release-notes/v<tag>.md`，无则退化为 `--generate-notes`；同 tag 重发会先删旧 Release 再建
- 发版流程：改 `package.json` version → 构建（`pnpm run bundle && pnpm run plugin:build`）→ 提交版本号与 release notes → `git tag vX.Y.Z` → push tag

安装脚本会生成 `<安装目录>\.env`（跨版本保留，程序无论从哪个项目目录启动都会加载它，环境变量优先级更高）。各变量如下：

| 变量 | 默认 | 说明 |
|---|---|---|
| `FIGMA_API_KEY` | 空 | Figma REST token（Settings → Security），不配置则 REST 工具返回结构化错误 |
| `FIGMA_BASE_URL` | `https://api.figma.com/v1` | REST base url |
| `FIGMA_EDIT_BRIDGE_PORT` | `3055` | socket 桥端口 |
| `FIGMA_MCP_CHANNEL` | 空 | 固定频道码；留空则读 `%LOCALAPPDATA%\figma-mcp-server\channel.json`（旧版 `~/.figma-mcp-server.json` 首次运行自动迁移；人工 join 成功后自动写入） |
| `FIGMA_ASSETS_DIR` | `./figma-assets` | 图片导出默认目录 |
| `FIGMA_MCP_BROKER_PORT` | `3056` | broker 监听端口（客户端经此与 broker 通信） |
| `FIGMA_MCP_STATE_DIR` | `%LOCALAPPDATA%\figma-mcp-server` | 运行状态目录（log/pid/token/channel.json 等） |
| `FIGMA_MCP_BROKER_IDLE_EXIT_MS` | `1800000` | broker 无客户端闲置自退阈值（毫秒） |
| `FIGMA_MCP_AUDIT_LOG` | `on` | 工具调用审计日志开关（`off` 关闭） |
| `FIGMA_MCP_READ_CACHE_TTL_MS` | `1500` | broker 风暴读缓存 TTL（毫秒，≤0 完全禁用；读工具响应携带 `fromCache`/`snapshotAgeMs` 元信息） |
| `FIGMA_MCP_AUTO_REJOIN` | `on` | 池内频道自动补 join 开关（`off` 关闭；插件未上线时静默退避重试，上线自动接回） |
| `FIGMA_MCP_REJOIN_INTERVAL_MS` | `5000` | 自动补 join 基础间隔（毫秒；≤0 禁用；离线退避 5s→15s→60s 封顶，有会话连接才扫描） |

## 工具

**REST 通道（自实现）**
- `get_design_context` — 传 Figma URL 或 fileKey，返回裁剪后的结构/尺寸/颜色/文本/自动布局（面向代码生成）
- `download_images` — 批量导出节点图片（png/jpg/svg/pdf，支持 scale）

**Live 通道（figma-edit-mcp 代理，64 个）**
- `channel_join` — 一般无需手动，broker 自动管理持久化频道；换频道直接再调一次 `channel_join` 即可
- `page_info` / `node_info` — 读当前打开的文件（写操作前先 discover）
- `find_nodes` — **按属性谓词筛选节点**：扁平返回匹配节点（id/name/type/depth/path/bbox + properties），支持 `filter`（与 `node_info.filter` 同形：`{type:[...], layoutMode:[...], <点号属性路径>:[...]}`，键间 AND、值内 OR，如 `{type:["TEXT"], "lineHeight.unit":["PIXELS"]}`）、`lineHeight.unit`、`minHeight`、`fontName.family` 等点号路径谓词（eq/ne/in/notIn/exists/missing/gt/gte/lt/lte/contains/regex，exists/missing 将 null/undefined 视为不存在）、`types`、`maxDepth`、`maxNodes` 预算与 `limit`/`offset` 分页；遍历中周期性让步不阻塞插件队列，属于只读缓存工具
- `get_metadata` — **结构大纲**：轻量遍历给定节点（或可编辑范围/当前页），返回 id/name/type/depth/坐标/尺寸/childCount/path，支持 `maxDepth` 与 `maxNodes` 预算截断，适合大图导航
- `get_variable_defs` — **设计 token 聚合**：收集节点绑定的变量定义（按 mode 解析别名、collection、scopes、绑定位置），适合对齐设计系统变量
- `get_screenshot` — **节点截图**：按 scale 导出 PNG，返回 image content block + base64 `imageData`；指定 `filePath` 时由 broker 落盘只回路径与字节数
- `use_figma` — **受控脚本沙箱**：在插件沙箱内执行一段 async 函数体脚本，注入权限受控的 `figma` 门面；只读连接仅可查询，连接可编辑范围后可创建/修改/删除范围内节点（复用锁定、组件实例与 scope root 校验），并开放 `viewport`、`util`、`constants`、`clientStorage`、`teamLibrary`、`annotations`、`motion`、`payments`、`codegen`、`devResources`、`parameters`、`textreview`、`timer`、`buzz`、`ui`（禁用 `ui.close`/`showUI`/`closePlugin`）等命名空间及事件监听；变量/样式写入分别受“允许 AI 修改变量/修改样式”开关约束；需在插件 UI 勾选“允许 AI 执行脚本”并重连，默认 15s 超时、结果超过 `maxResultBytes` 截断为字符串
- `create_frame` / `create_shape` / `create_text` / `create_component` 等 — 画布写入
- `node_set_fill` / `node_set_corner_radius` / `text_set_content` 等 — 修改
- `node_set_auto_layout` — 自动布局配置，并支持尺寸约束 `minWidth`/`minHeight`/`maxWidth`/`maxHeight`（`null` 清除，适用于自动布局容器及其直接子节点）与子节点布局约束 `layoutAlign` / `layoutGrow` / `layoutPositioning`
- `node_set_visibility` — 批量设置节点的 `visible`（显示/隐藏）与 `locked`（锁定/解锁），逐项返回结果（失败不中断批次）；解锁自身允许对已锁定节点操作
- `instance_manage` — 实例生命周期操作：`detach`（分离为 Frame）、`reset_overrides` / `remove_overrides`（清除覆盖）、`swap_component`（换主组件，需 `mainComponentId` 指向 COMPONENT）
- `text_replace` — 全局查找替换：遍历范围内 TEXT 节点，支持字面量/正则、大小写开关、`all:false` 仅首处、`maxNodes` 预算与 `dryRun` 预览；锁定/范围外节点记为 skipped
- `viewport_get` / `viewport_set` — 读取视口（center/zoom/bounds）；设置视口（把节点滚动缩放至可见、切换页面、设置 center/zoom），不改文档内容，`viewport_get` 属只读缓存工具
- `text_set_range_style` — 局部富文本样式：按显式 UTF-16 字符区间或字面量子串设置字体/字号/颜色/装饰线/大小写/字距/行高/超链接，自动加载相关字体
- `node_set_constraints` — 经典布局约束（非自动布局子节点的 horizontal/vertical：MIN/CENTER/MAX/STRETCH/SCALE），自动布局子节点请用 `node_set_auto_layout`
- `selection_get` — 读取当前页选中节点（id/name/type/bbox），只读缓存工具，便于“对用户当前选中节点操作”
- `page_manage` — 页面新建/重命名/排序/删除（`create`/`rename`/`move`/`delete`，拒绝删除最后一页；删除为破坏性操作）
- `node_reorder` — 同级图层 z-order 调整：`front`/`back`/`forward`/`backward`/`index`
- `node_boolean_op` — 同级节点布尔运算：`UNION`/`SUBTRACT`/`INTERSECT`/`EXCLUDE`（生成 BOOLEAN_OPERATION 节点，操作数嵌套其中）
- `node_set_properties` — 杂项图层属性：`opacity`、`blendMode`、`clipsContent`、`isMask`、`cornerSmoothing`
- `list_fonts` — 查询可用字体（按 family/style 过滤、分组返回），只读缓存工具
- `batch_execute` — **批量执行**：一次调用传 ops 数组（≤200 项），broker 内串行执行并逐项返回结果；写大量节点时优先用它替代循环单调
- `channel_list` / `channel_use` — broker 本地工具：查看已接回频道（`joinedChannels`）、池内未接回频道（`offlineChannels`）、文档名映射与本会话绑定 / 把本会话绑定到某频道（池内未接回会先即时补 join）
- `update_status` — broker 本地工具：查询是否有新版本（读启动缓存；`refresh:true` 现场重查）

工具总数 70：2 REST + 64 live + `batch_execute` + 3 broker 本地（`channel_list` / `channel_use` / `update_status`）。完整清单可用 MCP 客户端 `tools/list` 查看。

## 路由

不存在自动降级，两个通道各走各的：

- REST 通道的两个工具（`get_design_context` / `download_images`）永远走无头 REST，按 URL/fileKey 定位节点，不依赖当前打开的画布
- Live 通道的 64 个工具永远操作当前打开的文件，是否传 URL/fileKey 都不影响通道选择；`channel_list` / `channel_use` / `update_status` 与 `batch_execute` 不经 Figma 链路，由 broker 本地处理
- 写操作仅 live 通道（Figma REST API 本身不支持写）；REST 收到写需求时请改用 live 工具
- Live 未连接 → live 工具（含读操作）返回 `LIVE_NOT_CONNECTED` 及修复提示，REST 工具不受影响
- 未配 `FIGMA_API_KEY` → REST 工具返回 `REST_NOT_CONFIGURED`，live 不受影响
- 两通道相互独立，一个不可用不影响另一个

## 连接生命周期

会话内的 MCP server 不 spawn 任何进程；一切由 broker 按需编排：

```
首个会话首次 live 调用
  ├─ 按需拉起 broker（抢占 3056 端口，全机唯一）
  ├─ broker spawn --fe-child=socket → WS 桥 (:3055)
  ├─ broker spawn --fe-child=server → MCP child 经 WS 重试连接 → 枚举 64 个工具（+ 3 个 broker 本地工具）
  └─ 读取 channel.json 的频道池 → 默认频道与池内频道逐个自动 channel_join（插件在线的接回）
        ├─ 成功 → 全程无感
        └─ 失败（码已轮换）→ 等人工 join 一次，成功后重新持久化
```

首次配对只需一次：Figma 插件状态栏的频道码 → `channel_join` → 之后永久自动。

## 故障排查

| 现象 | 原因与解法 |
|---|---|
| `CHANNEL_NOT_BOUND` | 插件未连：broker 会先用持久化频道码自动重 join 并重试一次，仍失败则 Figma 里打开插件点 Connect；频道 join 由 broker 自动管理，一般无需再手动 join |
| `LIVE_NOT_CONNECTED` | broker 未起来：任意会话再调一次 live 工具会自动按需拉起；看 `%LOCALAPPDATA%\figma-mcp-server\broker.log` |
| 工具只剩 2 个（REST） | 到 broker 的连接断了：3 秒自动重连，稍等再试；持续不行就 `taskkill` broker 进程让它重生 |
| 多会话都想写 Figma | 直接都用 —— 同文档串行保序、跨文档并行，天然不冲突 |
| 有新版怎么看 | 问 AI 调 `update_status`；或 `update.ps1 -Action check`；或看 broker 启动日志（有新版会推 stderr 提示） |
| 升级下载失败 | `update.ps1 -Action upgrade` 自动多镜像降级 + SHA256 校验；若全挂可手动下载资产放入 `versions\<v>\` 后切换 current |
| `EADDRINUSE :3055/:3056` | 残留进程：`netstat -ano \| findstr "3055 3056"` 找到 PID 杀掉，下次调用自愈 |
| broker 一直不退 | 有客户端连着属正常；全部会话关闭后最多 30 分钟自退（`FIGMA_MCP_BROKER_IDLE_EXIT_MS` 可调） |
| 插件窗口关了 | WS 即断：重开插件 + 重新 Connect |
| 电脑睡眠后断了 | 唤醒后插件里重新 Connect；broker 若被杀会自动重拉 |
| IDEA 里 SDK 类型一片红 | IDEA 的 TS 版本切到 Project（WebStorm 2023.3 内置 TS 5.3 解析不了 MCP SDK ≥1.32 的类型） |

## 开发

```bash
pnpm dev        # tsx 直跑 src
pnpm lint       # eslint（CI 门禁之一）
pnpm lint:fix
pnpm typecheck
pnpm smoke      # 冒烟：MCP 握手 + 工具枚举 + 错误路径
pnpm release    # build + esbuild 单文件 bundle（dist/bundle/index.mjs）
pnpm run sync:local   # 本地开发一键：bundle → 拷 current → 杀 broker → 重启（scripts/dev-sync.ps1）
pnpm run customizations  # 重新生成 scripts/CUSTOMIZATIONS.md 定制基线（改过带标记代码后必须跑）
```

工程约定同 ssh-mcp-server：pnpm、ESM、strict TS、esbuild bundle、发版走 version + git tag。

**版本与兼容**：语义化版本——工具 schema 新增 = minor，删除/重命名 = major，修复 = patch。
插件与 server 的频道握手要求版本精确一致才放行（unknown 放行），不一致即 VERSION_MISMATCH 拒连（守卫在 channel 层）。
发版：`pnpm run release:check` 全绿（工作区干净/全门禁/定制清单一致）→ 打 `v*` tag 推远端触发
Release 工作流（发布正文优先用 `release-notes/<tag>.md`，无则 `--generate-notes`）。
定制清单 `pnpm run customizations`（升级 runbook 见本地 .omc/UPSTREAM-UPGRADE.md）。

**自维护组件**：figma-edit-mcp server 端源码已并入主工程，按职责分布在 `src/bridge/`（插件桥进程对）、
`src/tools/`（64 工具 schema）、`src/protocol/`（频道协议）（上游基线 2.3.3，MIT，LICENSE 在仓库根；
定制以 `// figma-mcp-server 定制` 标记，清单 `pnpm run customizations` 生成
`scripts/CUSTOMIZATIONS.md` 并受 CI 护栏保护；升级 runbook 见本地 `.omc/UPSTREAM-UPGRADE.md`）。
子进程代码由 `scripts/bundle.mjs` 一并打进 broker.mjs，broker 以 `--fe-child=server|socket` spawn
自身完成路由——无任何独立产物，分发物只有 `index.mjs` + `broker.mjs` 两个文件。
Figma 插件端定制在 `plugin/`（Figma 必须从文件导入，无法内嵌）。

## 已知限制

- live 写入受 figma-edit-mcp 安全模型约束（scope 锁定/批量校验/频道配对码），错误码结构化透传
- 插件频道码的权威数据存在文档内插件数据（`figma.root.setPluginData('fe-channel')`，跟 .fig 走），`clientStorage` 只是缓存/迁移来源；如需换码可在 Figma 控制台执行 `figma.root.setPluginData('fe-channel', '')` 后重开插件重新生成
- REST 通道为只读（Figma REST API 不支持写）
