/**
 * 插件构建：esbuild 打包 + 把 ui.html 内联为 __html__ 定义，
 * 使产物 plugin/code.js 成为自包含单文件（Figma 只需要 code.js + manifest.json）。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as esbuild from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, 'ui.html'), 'utf-8');
// 版本单一来源：项目的 package.json（与 figma-mcp-server 同版本）
const { version: APP_VERSION } = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf-8'));

await esbuild.build({
    entryPoints: [join(here, 'src', 'main.ts')],
    bundle: true,
    outfile: join(here, 'code.js'),
    format: 'iife',
    target: ['es2018'],
    platform: 'browser',
    define: {
        __PLUGIN_VERSION__: JSON.stringify(APP_VERSION),
        __html__: JSON.stringify(html),
    },
    logLevel: 'warning',
});

// 内联校验：产物必须包含 UI 特征串，否则 showUI(__html__) 会拿到 undefined
let out = readFileSync(join(here, 'code.js'), 'utf-8');
if (!out.includes('channel-card')) {
    console.error('[plugin:build] 校验失败: code.js 未内联 ui.html');
    process.exit(1);
}

// figma-mcp-server 定制：esbuild 会把 __html__ 内联成多行模板字符串，把 HTML 里的换行还原为
// 字面 \r\n 转义，保证不同平台/版本的构建输出逐字节一致（CI 的定制清单行号校验依赖这一点）
const openMarker = 'figma.showUI(`';
const closeMarker = '`, { width: 350, height: 450 });';
const start = out.indexOf(openMarker);
const end = start >= 0 ? out.indexOf(closeMarker, start) : -1;
if (start >= 0 && end >= 0) {
    const bodyStart = start + openMarker.length;
    const body = out.slice(bodyStart, end);
    const escaped = body.replace(/\r?\n/g, '\\r\\n');
    out = out.slice(0, bodyStart) + escaped + out.slice(end);
    writeFileSync(join(here, 'code.js'), out, 'utf-8');
}
console.log('[plugin:build] code.js 构建完成，UI 已内联（自包含单文件）');
