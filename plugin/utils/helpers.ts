/**
 * General helper utilities for Figma plugin
 */

/**
 * Returns an array with unique items based on a predicate
 * @param {Array} arr - Input array
 * @param {Function|string} predicate - Function or property name to determine uniqueness
 * @returns {Array} Array with unique items
 */
export function uniqBy(arr: any, predicate: any) {
    const cb = typeof predicate === "function" ? predicate : (o: any) => o[predicate];
    return [
        ...arr
            .reduce((map: any, item: any) => {
                const key = item === null || item === undefined ? item : cb(item);

                map.has(key) || map.set(key, item);

                return map;
            }, new Map())
            .values(),
    ];
}

/**
 * Creates a promise that resolves after specified milliseconds
 * @param {number} ms - Milliseconds to delay
 * @returns {Promise} Promise that resolves after delay
 */
export function delay(ms: any) {
    return new Promise((resolve: any) => setTimeout(resolve, ms));
}

// figma-mcp-server 定制：后台让步不依赖 setTimeout。
// 沙箱实测没有 MessageChannel/queueMicrotask，而 setTimeout 在窗口最小化/遮挡时
// 从第 7 次嵌套起被 Chromium 钳到 ~1s/次；改走 figma.ui 与 UI iframe 的
// postMessage 往返（后台实测 200 次往返最长 1ms），无回包时短超时回退。
const YIELD_FALLBACK_MS = 250;
let yieldSeq = 0;
const pendingYields = new Map<string, () => void>();

export function resolveYieldPong(seq: string): void {
    const done = pendingYields.get(seq);
    if (done) {
        pendingYields.delete(seq);
        done();
    }
}

export function yieldToEventLoop(): Promise<void> {
    return new Promise((resolve) => {
        if (typeof figma === "undefined" || !figma.ui || typeof figma.ui.postMessage !== "function") {
            setTimeout(resolve, 0);
            return;
        }
        const seq = `y${++yieldSeq}`;
        let settled = false;
        let timer: any;
        const finish = (): void => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            pendingYields.delete(seq);
            resolve();
        };
        // UI iframe 未响应（极少见）时不能让命令挂死：短超时后按普通宏任务放行。
        timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            pendingYields.delete(seq);
            setTimeout(resolve, 0);
        }, YIELD_FALLBACK_MS);
        pendingYields.set(seq, finish);
        try {
            figma.ui.postMessage({ type: "__yield_ping", seq });
        } catch {
            finish();
        }
    });
}
