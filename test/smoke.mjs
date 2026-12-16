// 冒烟测试（环境隔离版）：独立端口 + 临时 state dir 拉起独立 broker，
// 结果不受运行中的生产 broker 影响，CI 与本地输出确定一致。
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const bundleEntry = join(root, 'dist', 'bundle', 'index.mjs');
const tscEntry = join(root, 'dist', 'index.js');
const serverEntry = (await import('node:fs')).existsSync(bundleEntry) ? bundleEntry : tscEntry;

/** 让 OS 分配空闲端口 */
function freePort() {
    return new Promise((resolve, reject) => {
        const s = createServer().listen(0, '127.0.0.1', () => {
            const port = s.address().port;
            s.close(() => resolve(port));
        });
        s.on('error', reject);
    });
}

const BROKER_PORT = await freePort();
const BRIDGE_PORT = await freePort();
const stateDir = mkdtempSync(join(tmpdir(), 'figma-mcp-smoke-'));

const child = spawn(process.execPath, [serverEntry], {
    stdio: ['pipe', 'pipe', 'inherit'],
    env: {
        ...process.env,
        FIGMA_MCP_STATE_DIR: stateDir,
        FIGMA_EDIT_BRIDGE_PORT: String(BRIDGE_PORT),
        FIGMA_MCP_BROKER_PORT: String(BROKER_PORT),
        FIGMA_MCP_BROKER_IDLE_EXIT_MS: '4000', // 冒烟后 broker 快速自退
    },
});

child.on('exit', (code) => console.error(`[smoke] server 进程退出, code=${code}`));
child.on('error', (e) => console.error(`[smoke] server 进程错误: ${e.message}`));
process.on('uncaughtException', (e) => {
    console.error(`[smoke] 未捕获异常: ${e.message}`);
    process.exit(1);
});

let nextId = 1;
const pending = new Map();
const buffer = { chunks: [] };

child.stdout.on('data', (chunk) => {
    buffer.chunks.push(chunk);
    let buf = Buffer.concat(buffer.chunks);
    for (;;) {
        const idx = buf.indexOf(0x0a);
        if (idx < 0) break;
        const line = buf.subarray(0, idx).toString('utf-8').trim();
        buffer.chunks = [buf.subarray(idx + 1)];
        buf = buffer.chunks[0];
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.id && pending.has(msg.id)) {
            pending.get(msg.id)(msg);
            pending.delete(msg.id);
        }
    }
});

function send(method, params) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
        pending.set(id, resolve);
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
        setTimeout(() => {
            if (pending.has(id)) {
                pending.delete(id);
                reject(new Error(`请求超时: ${method}`));
            }
        }, 60000);
    });
}

// ---- broker 原始 TCP 客户端（验证多客户端并发） ----
function encodeFrame(obj) {
    const payload = Buffer.from(JSON.stringify(obj), 'utf-8');
    const header = Buffer.alloc(4);
    header.writeUInt32BE(payload.length, 0);
    return Buffer.concat([header, payload]);
}

function brokerCall(token, msg) {
    return new Promise((resolve, reject) => {
        const socket = connect({ host: '127.0.0.1', port: BROKER_PORT }, () => {
            socket.write(encodeFrame({ type: 'hello', token, clientName: 'smoke-raw-client' }));
        });
        let buf = Buffer.alloc(0);
        let authed = false;
        let callId = 0;
        socket.on('data', (chunk) => {
            buf = Buffer.concat([buf, chunk]);
            while (buf.length >= 4) {
                const len = buf.readUInt32BE(0);
                if (buf.length < 4 + len) break;
                const raw = JSON.parse(buf.subarray(4, 4 + len).toString('utf-8'));
                buf = buf.subarray(4 + len);
                if (raw.type === 'welcome') {
                    authed = true;
                    callId = 1;
                    socket.write(encodeFrame({ ...msg, id: callId }));
                } else if ((raw.type === 'result' || raw.type === 'tools') && authed) {
                    socket.destroy();
                    resolve(raw);
                } else if (raw.type === 'error' || raw.type === 'invalid') {
                    socket.destroy();
                    reject(new Error(raw.message ?? 'broker error'));
                }
            }
        });
        socket.on('error', reject);
        setTimeout(() => { socket.destroy(); reject(new Error('broker 调用超时')); }, 20000);
    });
}

let failed = false;
try {
    await send('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'smoke', version: '0.0.1' },
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

    // figma-mcp-server 定制: 桥/子进程就绪有约 1s 启动窗——轮询到 live 工具表推全再硬断言，
    // 消除"认证时空表推送"竞态（断言强度不变：仍是精确计数）
    let toolsRes;
    let names = [];
    for (let i = 0; i < 50; i++) {
        toolsRes = await send('tools/list', {});
        names = (toolsRes.result?.tools ?? []).map((t) => t.name);
        if (names.length >= 70) break;
        await new Promise((r) => setTimeout(r, 300));
    }
    console.log(`工具总数: ${names.length}`);
    console.log(`REST 工具: ${['get_design_context', 'download_images'].filter((n) => names.includes(n)).join(', ')}`);
    const liveOnes = names.filter((n) => ['channel_join', 'page_info', 'create_frame', 'node_info'].includes(n));
    console.log(`Live 工具样例: ${liveOnes.join(', ') || '(未连接)'}`);
    // figma-mcp-server 定制: broker 本地工具 channel_list/channel_use/update_status，live 46→64（含 use_figma + 官方兼容三工具 + find_nodes + 13 项新工具），直连 49→67
    if (names.length !== 70) { console.log(`✘ 工具总数异常（期望 70）`); failed = true; }

    const callRes = await send('tools/call', {
        name: 'get_design_context',
        arguments: { fileKey: 'dummy' },
    });
    const text = JSON.stringify(callRes.result ?? callRes.error);
    const ok = text.includes('REST_NOT_CONFIGURED');
    console.log(`未配 token 调用结果: ${ok ? '✔ 结构化错误符合预期' : '✘ 异常: ' + text.slice(0, 200)}`);
    if (!ok) failed = true;

    // 多客户端：第二个 TCP 客户端直连隔离 broker（broker 已由 server 按需拉起，token 在隔离 state dir）
    const token = readFileSync(join(stateDir, 'broker.token'), 'utf-8').trim();
    // figma-mcp-server 定制: 同上就绪竞态——轮询到子进程工具表推全（≥67）再断言
    let raw;
    let brokerToolCount = 0;
    for (let i = 0; i < 50 && brokerToolCount < 67; i++) {
        raw = await brokerCall(token, { type: 'tools/list' });
        brokerToolCount = raw.tools?.length ?? 0;
        if (brokerToolCount < 67) await new Promise((r) => setTimeout(r, 300));
    }
    const countOk = brokerToolCount >= 67;
    console.log(`并发客户端直连 broker: ${brokerToolCount} 个 live 工具 ${countOk ? '✔' : '✘ 数量异常'}`);
    if (!countOk) failed = true;

    console.log(failed ? 'SMOKE FAIL（断言未过）' : 'SMOKE PASS');
} catch (e) {
    console.error('SMOKE FAIL:', e.message);
    failed = true;
} finally {
    child.kill();
    // broker 带 FIGMA_MCP_BROKER_IDLE_EXIT_MS=4000 会自行闲置退出；延迟清理临时 state dir
    setTimeout(() => { try { rmSync(stateDir, { recursive: true, force: true }); } catch { /* ignore */ } }, 5000);
    setTimeout(() => process.exit(failed ? 1 : 0), 100);
    process.exitCode = failed ? 1 : 0;
}
