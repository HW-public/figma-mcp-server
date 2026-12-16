/**
 * figma-mcp-server 定制：use_figma 最小版本 —— 在插件沙箱内执行 AI 提供的只读脚本。
 *
 * 只读是尽力而为的护栏（不是敌对代码的安全边界）：把顶层 `figma` 和宿主对象包装成
 * 只读 Proxy，只放行只读方法与数据属性，修改类方法与属性赋值一律抛错。脚本需要用户
 * 在插件里显式勾选“允许 AI 执行只读脚本（use_figma）”后才可运行。
 */

const DEFAULT_TIMEOUT_MS = 15000;
const MAX_TIMEOUT_MS = 60000;
const MIN_TIMEOUT_MS = 1000;
const DEFAULT_MAX_RESULT_BYTES = 20000;
const MAX_RESULT_BYTES_CAP = 200000;
const MIN_RESULT_BYTES = 1000;
const MAX_CODE_LENGTH = 100000;
const MAX_LOG_ENTRIES = 100;
const MAX_LOG_ENTRY_CHARS = 1000;

const READONLY_FIGMA_METHODS = new Set([
    "getNodeByIdAsync",
    "getStyleByIdAsync",
    "getLocalPaintStylesAsync",
    "getLocalTextStylesAsync",
    "getLocalEffectStylesAsync",
    "getLocalGridStylesAsync",
    "getLocalCustomAnimationStylesAsync",
    "listAvailableFontsAsync",
]);

const READONLY_FIGMA_PROPS = new Set([
    "root",
    "currentPage",
    "apiVersion",
    "editorType",
    "mode",
    "mixed",
]);

const READONLY_VARIABLES_METHODS = new Set([
    "getVariableByIdAsync",
    "getVariableCollectionByIdAsync",
    "getLocalVariablesAsync",
    "getLocalVariableCollectionsAsync",
]);

const READONLY_NODE_METHODS = new Set([
    "findAll",
    "findOne",
    "findAllWithCriteria",
    "findOneWithCriteria",
    "getMainComponentAsync",
    "getInstancesAsync",
    "getStyledTextSegments",
    "exportAsync",
    "toJSON",
    "getPluginData",
    "getSharedPluginData",
]);

// 只读宿主对象代理 → 原始对象，供序列化时提取可打印数据。
const HOST_PROXY_SOURCE = new WeakMap<object, any>();

function denied(message: string): Error {
    const error: any = new Error(`Operation Denied: use_figma (read-only) ${message}`);
    error.code = "SCRIPT_API_DENIED";
    return error;
}

export interface RunFigmaScriptOptions {
    timeoutMs?: number;
    maxResultBytes?: number;
}

export interface RunFigmaScriptResult {
    result: any;
    logs: string[];
    truncated: boolean;
}

function clampNumber(value: any, fallback: number, min: number, max: number): number {
    if (typeof value !== "number" || !isFinite(value)) return fallback;
    return Math.max(min, Math.min(max, Math.floor(value)));
}

function formatLogArg(arg: any): string {
    if (typeof arg === "string") return arg;
    if (arg === null || arg === undefined) return String(arg);
    if (typeof arg === "symbol") return "mixed";
    if (typeof arg === "object" && typeof arg.id === "string" && typeof arg.type === "string") {
        return `[${arg.type} ${arg.id}${typeof arg.name === "string" && arg.name ? ` "${arg.name}"` : ""}]`;
    }
    try {
        const json = JSON.stringify(arg);
        if (json !== undefined) return json;
    } catch { /* fall through */ }
    try { return String(arg); } catch { return "[unprintable]"; }
}

/**
 * Wraps Figma host objects (nodes/styles/variables) in a read-only Proxy:
 * only whitelisted read methods can be called; property writes and unknown
 * mutating methods throw SCRIPT_API_DENIED.
 */
function createReadonlyHostProxy(api: any, state: {
    seen: WeakMap<object, any>;
    wrap: (value: any) => any;
}) {
    // 注意：Proxy 的 target 必须是可扩展的空对象。Figma 沙箱里的宿主对象是冻结的，
    // 若直接以它为 target，get 陷阱返回包装函数会违反 Proxy 不变量
    // （不可配置且不可写的数据属性必须返回原值）而抛 "proxy: inconsistent get"。
    const proxy: any = new Proxy({}, {
        get(_target: any, prop: string | symbol) {
            if (typeof prop === "symbol") return undefined;
            const value = api[prop];
            if (prop === "toJSON") {
                if (typeof value === "function") {
                    return (...args: any[]) => state.wrap(value.apply(api, args));
                }
                return undefined;
            }
            if (typeof value === "function") {
                if (!READONLY_NODE_METHODS.has(prop)) {
                    throw denied(`cannot call method '${prop}' on a Figma object.`);
                }
                if (prop === "findAll" || prop === "findOne") {
                    // Figma passes raw nodes to the predicate; wrap them so callbacks
                    // can't mutate the document through the raw host object.
                    return (cb: any, ...rest: any[]) => {
                        const wrappedCb = typeof cb === "function"
                            ? (node: any) => cb(state.wrap(node))
                            : cb;
                        return state.wrap(value.apply(api, [wrappedCb, ...rest]));
                    };
                }
                return (...args: any[]) => state.wrap(value.apply(api, args));
            }
            return state.wrap(value);
        },
        set() {
            throw denied("cannot set property on a Figma object.");
        },
        defineProperty() {
            throw denied("cannot define property on a Figma object.");
        },
        deleteProperty() {
            throw denied("cannot delete property on a Figma object.");
        },
    });
    HOST_PROXY_SOURCE.set(proxy, api);
    return proxy;
}

function isThenable(value: any): boolean {
    return !!value && (typeof value === "object" || typeof value === "function")
        && typeof value.then === "function";
}

/**
 * Builds the read-only `figma` facade handed to the script.
 */
export function createReadonlyFigma(figmaApi: any): any {
    const state: {
        seen: WeakMap<object, any>;
        wrap: (value: any) => any;
    } = {
        seen: new WeakMap(),
        wrap: (value: any): any => wrapValue(value),
    };

    function wrapValue(value: any, depth: number = 0): any {
        if (value === null || value === undefined) return value;
        if (HOST_PROXY_SOURCE.has(value)) return value;
        if (typeof value === "function") return value;
        if (typeof value !== "object") return value;
        if (isThenable(value)) {
            return value.then((resolved: any) => wrapValue(resolved, depth));
        }
        if (typeof ArrayBuffer !== "undefined" && (value instanceof ArrayBuffer || ArrayBuffer.isView(value))) {
            return value;
        }
        const cached = state.seen.get(value);
        if (cached) return cached;
        if (Array.isArray(value)) {
            if (depth > 8) return value;
            const arr: any[] = [];
            state.seen.set(value, arr);
            for (let i = 0; i < value.length; i++) {
                arr.push(wrapValue(value[i], depth + 1));
            }
            return arr;
        }
        const isHostObject =
            (typeof value.id === "string" && (typeof value.type === "string" || typeof value.name === "string"))
            || typeof value.toJSON === "function"
            || typeof value.getPluginData === "function"
            || typeof value.remove === "function";
        if (isHostObject) {
            const proxy = createReadonlyHostProxy(value, state);
            state.seen.set(value, proxy);
            return proxy;
        }
        // 普通数据对象：浅克隆并递归包装嵌套的宿主对象，避免脚本拿到裸节点引用。
        if (depth > 8) return value;
        const cloned: Record<string, any> = {};
        state.seen.set(value, cloned);
        let keys: string[];
        try { keys = Object.keys(value); } catch { return value; }
        for (const key of keys) {
            let child: any;
            try { child = (value as any)[key]; } catch { continue; }
            cloned[key] = wrapValue(child, depth + 1);
        }
        return cloned;
    }

    const variablesProxy = new Proxy({}, {
        get(_target: any, prop: string | symbol) {
            if (typeof prop === "symbol") return undefined;
            const value = figmaApi.variables[prop];
            if (typeof value === "function") {
                if (!READONLY_VARIABLES_METHODS.has(prop)) {
                    throw denied(`cannot call figma.variables.${prop}() in read-only mode.`);
                }
                return (...args: any[]) => {
                    const out = value.apply(figmaApi.variables, args);
                    if (isThenable(out)) return out.then((v: any) => wrapValue(v));
                    return wrapValue(out);
                };
            }
            return wrapValue(value);
        },
        set() {
            throw denied("cannot set figma.variables in read-only mode.");
        },
        defineProperty() {
            throw denied("cannot define property on figma.variables in read-only mode.");
        },
        deleteProperty() {
            throw denied("cannot delete property on figma.variables in read-only mode.");
        },
    });

    return new Proxy({}, {
        get(_target: any, prop: string | symbol) {
            if (typeof prop === "symbol") return undefined;
            if (prop === "variables") return variablesProxy;
            const value = figmaApi[prop];
            if (typeof value === "function") {
                if (!READONLY_FIGMA_METHODS.has(prop)) {
                    throw denied(`cannot call figma.${prop}() in read-only mode.`);
                }
                return (...args: any[]) => {
                    const out = value.apply(figmaApi, args);
                    if (isThenable(out)) return out.then((v: any) => wrapValue(v));
                    return wrapValue(out);
                };
            }
            if (!READONLY_FIGMA_PROPS.has(prop)) {
                throw denied(`cannot access figma.${prop} in read-only mode.`);
            }
            return wrapValue(value);
        },
        set() {
            throw denied("cannot set figma in read-only mode.");
        },
        defineProperty() {
            throw denied("cannot define property on figma in read-only mode.");
        },
        deleteProperty() {
            throw denied("cannot delete property on figma in read-only mode.");
        },
    });
}

export async function runFigmaScript(
    figmaApi: any,
    code: any,
    options: RunFigmaScriptOptions = {},
): Promise<RunFigmaScriptResult> {
    if (typeof code !== "string" || code.trim().length === 0) {
        throw new Error("use_figma requires a non-empty `code` string");
    }
    if (code.length > MAX_CODE_LENGTH) {
        throw new Error(`use_figma code is too long (${code.length} chars; max ${MAX_CODE_LENGTH})`);
    }
    const timeoutMs = clampNumber(options.timeoutMs, DEFAULT_TIMEOUT_MS, MIN_TIMEOUT_MS, MAX_TIMEOUT_MS);
    const maxResultBytes = clampNumber(options.maxResultBytes, DEFAULT_MAX_RESULT_BYTES, MIN_RESULT_BYTES, MAX_RESULT_BYTES_CAP);

    const logs: string[] = [];
    const pushLog = (level: string, args: any[]) => {
        if (logs.length >= MAX_LOG_ENTRIES) return;
        let text: string;
        try {
            text = args.map(formatLogArg).join(" ");
        } catch {
            text = "[unprintable]";
        }
        if (text.length > MAX_LOG_ENTRY_CHARS) text = text.slice(0, MAX_LOG_ENTRY_CHARS) + "…";
        logs.push(level === "log" ? text : `[${level}] ${text}`);
    };
    const scriptConsole = {
        log: (...args: any[]) => pushLog("log", args),
        info: (...args: any[]) => pushLog("info", args),
        warn: (...args: any[]) => pushLog("warn", args),
        error: (...args: any[]) => pushLog("error", args),
        debug: (...args: any[]) => pushLog("debug", args),
    };

    const readonlyFigma = createReadonlyFigma(figmaApi);
    // Shadow globalThis so `globalThis.figma` resolves to the read-only facade too.
    const globalObj: any = typeof globalThis !== "undefined" ? globalThis : {};
    const safeGlobal = new Proxy(globalObj, {
        get(target: any, prop: string | symbol) {
            if (prop === "figma") return readonlyFigma;
            return target[prop];
        },
        set(target: any, prop: string | symbol, value: any) {
            if (prop === "figma") throw denied("cannot assign globalThis.figma");
            target[prop] = value;
            return true;
        },
    });
    const runner = new Function(
        "figma",
        "console",
        "globalThis",
        `"use strict"; return (async () => {\n${code}\n})();`,
    );

    let timer: any;
    try {
        const execution = Promise.resolve().then(() => runner(readonlyFigma, scriptConsole, safeGlobal));
        const timeout = new Promise((_, reject) => {
            timer = setTimeout(() => {
                const err: any = new Error(`use_figma script timed out after ${timeoutMs}ms`);
                err.code = "SCRIPT_TIMEOUT";
                reject(err);
            }, timeoutMs);
        });
        const raw = await Promise.race([execution, timeout]);
        return { ...serializeResult(raw, maxResultBytes), logs };
    } finally {
        if (timer !== undefined) clearTimeout(timer);
    }
}

function serializeResult(raw: any, maxResultBytes: number): { result: any; truncated: boolean } {
    let value: any = raw;
    if (value === undefined) value = null;
    // 去掉 Symbol/函数/循环，保证 postMessage 可克隆
    try {
        value = sanitizeValue(value, new WeakSet<object>());
    } catch {
        return { result: safeString(value), truncated: false };
    }
    let serialized: string | undefined;
    try {
        serialized = JSON.stringify(value);
    } catch {
        serialized = undefined;
    }
    if (serialized === undefined) {
        return { result: safeString(value), truncated: false };
    }
    if (serialized.length > maxResultBytes) {
        return { result: serialized.slice(0, maxResultBytes), truncated: true };
    }
    try {
        return { result: JSON.parse(serialized), truncated: false };
    } catch {
        return { result: serialized, truncated: false };
    }
}

function safeString(value: any): string {
    try { return String(value); } catch { return "[unprintable]"; }
}

/**
 * Deep-copies plain data into JSON-friendly values: Symbols become "mixed",
 * functions are dropped, true cycles become undefined.
 */
function sanitizeValue(value: any, seen: WeakSet<object>): any {
    if (typeof value === "symbol") return "mixed";
    if (typeof value === "function") return undefined;
    if (value === null || typeof value !== "object") return value;

    // 脚本返回了宿主节点/样式/变量代理：用原始对象的只读摘要代替，避免暴露裸 API。
    const hostSource = HOST_PROXY_SOURCE.get(value);
    if (hostSource) {
        const summary: Record<string, any> = {};
        for (const key of ["id", "name", "type"]) {
            try {
                const raw = hostSource[key];
                if (typeof raw === "string") summary[key] = raw;
            } catch { /* ignore */ }
        }
        let json: any;
        try {
            if (typeof hostSource.toJSON === "function") json = hostSource.toJSON();
        } catch { json = undefined; }
        if (json && typeof json === "object") {
            return sanitizeValue(json, seen);
        }
        return Object.keys(summary).length > 0 ? summary : null;
    }

    if (seen.has(value)) return undefined;
    seen.add(value);
    if (Array.isArray(value)) {
        const out: any[] = [];
        for (let i = 0; i < value.length; i++) {
            const item = sanitizeValue(value[i], seen);
            out.push(item === undefined ? null : item);
        }
        seen.delete(value);
        return out;
    }
    const out: Record<string, any> = {};
    const keys = Object.keys(value);
    for (const key of keys) {
        let child: any;
        try { child = (value as any)[key]; } catch { continue; }
        const sanitized = sanitizeValue(child, seen);
        if (sanitized !== undefined) out[key] = sanitized;
    }
    seen.delete(value);
    return out;
}
