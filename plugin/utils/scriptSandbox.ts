/**
 * figma-mcp-server 定制：use_figma 脚本沙箱 —— 在插件沙箱内执行 AI 提供的脚本。
 *
 * 这是尽力而为的护栏（不是敌对代码的安全边界）：把顶层 `figma` 和宿主对象包装成
 * Proxy，只放行白名单方法与属性赋值。只读连接仅开放查询；连接了可编辑范围时，
 * 节点写入复用固定工具的编辑范围、锁定节点、组件实例与 scope root 校验；变量与样式
 * 写入分别受插件 UI 对应开关约束。脚本需勾选“允许 AI 执行脚本”后才可运行。
 */

import {
    assertNotInstanceInterior,
    assertNotInstanceParent,
    assertNotLocked,
} from "./nodeUtils.js";
import { ERRORS, formatScopeError } from "./errors.js";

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

const VARIABLES_PURE_METHODS = new Set([
    "createVariableAlias",
    "createVariableAliasByIdAsync",
    "setBoundVariableForPaint",
    "setBoundVariableForEffect",
    "setBoundVariableForLayoutGrid",
]);

const VARIABLES_WRITE_METHODS = new Set([
    "createVariable",
    "createVariableCollection",
    "extendLibraryCollectionByKeyAsync",
    "importVariableByKeyAsync",
]);

const READONLY_HOST_METHODS = new Set([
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
    "getPublishStatusAsync",
    "getStyleConsumersAsync",
    "resolveForConsumer",
]);

const READONLY_PROPERTY_KEYS = new Set([
    "id", "parent", "children", "removed", "type", "key", "remote",
    "resolvedType", "variableCollectionId", "modes", "variableIds", "defaultModeId",
    "isExtension", "mainComponent", "instances",
]);

type NodeWriteOptions = { scopeRoot?: boolean; instance?: string };

const NODE_WRITE_METHODS = new Map<string, NodeWriteOptions>([
    ["remove", { scopeRoot: true, instance: "deleted" }],
    ["resize", { instance: "resized" }],
    ["resizeWithoutConstraints", { instance: "resized" }],
    ["rescale", { instance: "resized" }],
    ["clone", { instance: "cloned" }],
    ["createInstance", {}],
    ["setBoundVariable", {}],
    ["setReactionsAsync", {}],
    ["setPluginData", {}],
    ["setSharedPluginData", {}],
    ["setRelaunchData", {}],
    ["setTextStyleIdAsync", {}],
    ["setTextStyleId", {}],
    ["setEffectStyleIdAsync", {}],
    ["setEffectStyleId", {}],
    ["setFillStyleIdAsync", {}],
    ["setFillStyleId", {}],
    ["setStrokeStyleIdAsync", {}],
    ["setStrokeStyleId", {}],
    ["setGridStyleIdAsync", {}],
    ["setGridStyleId", {}],
    ["setExplicitVariableModeForCollection", {}],
    ["clearExplicitVariableModeForCollection", {}],
    ["setProperties", {}],
    ["swapComponent", {}],
    ["detachInstance", {}],
    ["resetOverrides", {}],
    ["removeOverrides", {}],
    ["addComponentProperty", {}],
    ["editComponentProperty", {}],
    ["deleteComponentProperty", {}],
]);

const NODE_TEXT_WRITE_METHODS = new Set([
    "insertCharacters",
    "deleteCharacters",
    "setRangeFontSize",
    "setRangeFontName",
    "setRangeTextCase",
    "setRangeLetterSpacing",
    "setRangeHyperlink",
    "setRangeFills",
    "setRangeTextStyleIdAsync",
    "setRangeTextStyleId",
    "setRangeFillStyleIdAsync",
    "setRangeFillStyleId",
    "setRangeBoundVariable",
    "setRangeTextDecoration",
    "setRangeTextDecorationStyle",
    "setRangeTextDecorationOffset",
    "setRangeTextDecorationThickness",
    "setRangeTextDecorationColor",
    "setRangeTextDecorationSkipInk",
    "setRangeLineHeight",
    "setRangeListOptions",
    "setRangeListSpacing",
    "setRangeIndentation",
    "setRangeParagraphIndent",
    "setRangeParagraphSpacing",
    "setRangeTextWrapStyle",
    "resizeRow",
    "resizeColumn",
]);

const VARIABLE_WRITE_METHODS = new Set([
    "setValueForMode",
    "remove",
    "setVariableCodeSyntax",
    "removeVariableCodeSyntax",
    "removeOverrideForMode",
]);

const COLLECTION_WRITE_METHODS = new Set([
    "addMode",
    "renameMode",
    "removeMode",
    "remove",
    "extend",
    "removeOverridesForVariable",
]);

const FIGMA_NODE_CREATORS = new Set([
    "createRectangle",
    "createLine",
    "createEllipse",
    "createPolygon",
    "createStar",
    "createVector",
    "createText",
    "createFrame",
    "createComponent",
    "createSlice",
    "createSticky",
    "createConnector",
    "createShapeWithText",
    "createCodeBlock",
    "createSection",
    "createTable",
    "createTextPath",
    "createNodeFromSvg",
    "createBooleanOperation",
    "createComponentFromNode",
    "createImage",
    "createImageAsync",
]);

const FIGMA_STYLE_CREATORS = new Set([
    "createPaintStyle",
    "createTextStyle",
    "createEffectStyle",
    "createGridStyle",
    "createCustomAnimationStyle",
]);

const FIGMA_MULTI_NODE_OPS = new Set([
    "group",
    "flatten",
    "combineAsVariants",
    "union",
    "subtract",
    "intersect",
    "exclude",
]);

type HostKind = "node" | "variable" | "collection" | "style";

export interface ScriptWriteContext {
    allowEditNode: boolean | "page" | "node";
    allowEditVariable: boolean;
    allowEditStyle: boolean;
    scopeRootId: string | null;
}

export interface RunFigmaScriptOptions {
    timeoutMs?: number;
    maxResultBytes?: number;
    write?: ScriptWriteContext;
}

export interface RunFigmaScriptResult {
    result: any;
    logs: string[];
    truncated: boolean;
}

interface FacadeState {
    seen: WeakMap<object, any>;
    figmaApi: any;
    write?: ScriptWriteContext;
    wrap: (value: any) => any;
}

// 宿主对象代理 → 原始对象，供调用宿主 API 前还原参数、序列化时提取可打印数据。
const HOST_PROXY_SOURCE = new WeakMap<object, any>();

function denied(message: string): Error {
    const error: any = new Error(`Operation Denied: use_figma ${message}`);
    error.code = "SCRIPT_API_DENIED";
    return error;
}

function codedError(code: string, message: string): Error {
    const error: any = new Error(message);
    error.code = code;
    return error;
}

function isInScopeSync(node: any, scopeRootId: string | null): boolean {
    if (!scopeRootId || !node) return false;
    let curr = node;
    while (curr) {
        if (curr.id === scopeRootId) return true;
        if (curr.type === "DOCUMENT") return false;
        curr = curr.parent;
    }
    return false;
}

function assertNodeWrite(state: FacadeState, node: any, options: NodeWriteOptions = {}): void {
    const write = state.write;
    if (!write?.allowEditNode) {
        throw codedError("READ_ONLY_MODE", ERRORS.READ_ONLY_MODE);
    }
    if (!isInScopeSync(node, write.scopeRootId)) {
        throw codedError("OUTSIDE_SCOPE", formatScopeError(ERRORS.OUTSIDE_SCOPE, write.scopeRootId));
    }
    assertNotLocked(node);
    if (options.scopeRoot && node.id === write.scopeRootId) {
        throw denied(`cannot delete/flatten/ungroup/convert '${node.name}' because it is the current Editable Scope root. Re-scope to a parent first.`);
    }
    if (options.instance) {
        assertNotInstanceInterior(node, options.instance);
    }
}

function assertParentWrite(state: FacadeState, parent: any, verb: string): void {
    const write = state.write;
    if (!write?.allowEditNode) {
        throw codedError("READ_ONLY_MODE", ERRORS.READ_ONLY_MODE);
    }
    if (!isInScopeSync(parent, write.scopeRootId)) {
        throw codedError("OUTSIDE_SCOPE", formatScopeError(ERRORS.PARENT_OUTSIDE_SCOPE, write.scopeRootId));
    }
    assertNotLocked(parent);
    assertNotInstanceParent(parent, verb);
}

function assertCreationAllowed(state: FacadeState): void {
    const write = state.write;
    if (!write?.allowEditNode) {
        throw codedError("READ_ONLY_MODE", ERRORS.READ_ONLY_MODE);
    }
    if (!isInScopeSync(state.figmaApi.currentPage, write.scopeRootId)) {
        throw codedError("OUTSIDE_SCOPE", formatScopeError(
            "Operation Denied: creating nodes in use_figma requires the current page to be inside editable scope. Reconnect with the page link in Link to Selection.",
            write.scopeRootId,
        ));
    }
}

function assertVariableWrite(state: FacadeState, asset?: any): void {
    if (!state.write?.allowEditVariable) {
        throw codedError("VARIABLE_EDITS_DISABLED", ERRORS.VARIABLE_EDITS_DISABLED);
    }
    if (asset?.remote) {
        throw denied(`cannot modify remote library variable/collection '${asset.name}' in this file.`);
    }
}

function assertStyleWrite(state: FacadeState, style?: any): void {
    if (!state.write?.allowEditStyle) {
        throw codedError("STYLE_EDITS_DISABLED", ERRORS.STYLE_EDITS_DISABLED);
    }
    if (style?.remote) {
        throw denied(`cannot modify remote library style '${style.name}' in this file.`);
    }
}

function unwrapHostArg(arg: any): any {
    if (!arg || typeof arg !== "object") return arg;
    const raw = HOST_PROXY_SOURCE.get(arg);
    if (raw) return raw;
    if (Array.isArray(arg)) return arg.map(unwrapHostArg);
    return arg;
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

function detectHostKind(api: any): HostKind | null {
    if (!api || typeof api !== "object") return null;
    if (typeof api.getStyleConsumersAsync === "function") return "style";
    if (typeof api.setValueForMode === "function" && "variableCollectionId" in api) return "variable";
    if (typeof api.addMode === "function" && "variableIds" in api && "modes" in api) return "collection";
    const isNode =
        (typeof api.id === "string" && (typeof api.type === "string" || typeof api.name === "string"))
        || typeof api.getPluginData === "function";
    return isNode ? "node" : null;
}

function guardNodeMethod(state: FacadeState, api: any, prop: string, rawArgs: any[] = []): boolean {
    if (prop === "appendChild" || prop === "insertChild") {
        assertParentWrite(state, api, "inserted into");
        const child = rawArgs[prop === "insertChild" ? 1 : 0];
        if (child) {
            if (!isInScopeSync(child, state.write?.scopeRootId ?? null)) {
                assertNodeWrite(state, child, { instance: "reparented" });
            } else {
                assertNotLocked(child);
                assertNotInstanceInterior(child, "reparented");
            }
        }
        return true;
    }
    const options = NODE_WRITE_METHODS.get(prop);
    if (options) {
        assertNodeWrite(state, api, options);
        if (prop === "clone" && api.parent) {
            assertParentWrite(state, api.parent, "appended to");
        }
        if (prop === "createInstance") {
            assertCreationAllowed(state);
        }
        return true;
    }
    if (NODE_TEXT_WRITE_METHODS.has(prop)) {
        assertNodeWrite(state, api, {});
        return true;
    }
    return false;
}

/**
 * Wraps Figma host objects (nodes/styles/variables) in a Proxy:
 * only whitelisted read methods run unconditionally; mutating methods and
 * property writes run only when the matching plugin permission is enabled.
 */
function createHostProxy(api: any, kind: HostKind, state: FacadeState) {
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
                if (READONLY_HOST_METHODS.has(prop)) {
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

                if (kind === "node") {
                    if (!guardNodeMethod(state, api, prop)) {
                        throw denied(`cannot call method '${prop}' on node '${api.name ?? api.id ?? ""}'.`);
                    }
                } else if (kind === "variable" && VARIABLE_WRITE_METHODS.has(prop)) {
                    assertVariableWrite(state, api);
                } else if (kind === "collection" && COLLECTION_WRITE_METHODS.has(prop)) {
                    assertVariableWrite(state, api);
                } else if (kind === "style" && prop === "remove") {
                    assertStyleWrite(state, api);
                } else {
                    throw denied(`cannot call method '${prop}' on ${kind} '${api.name ?? api.id ?? ""}'.`);
                }
                return (...args: any[]) => {
                    if (kind === "node") guardNodeMethod(state, api, prop, args);
                    const out = value.apply(api, args.map(unwrapHostArg));
                    if (isThenable(out)) return out.then((v: any) => state.wrap(v));
                    return state.wrap(out);
                };
            }
            return state.wrap(value);
        },
        set(_target: any, prop: string | symbol, newValue: any) {
            if (typeof prop === "symbol" || READONLY_PROPERTY_KEYS.has(prop)) {
                throw denied(`cannot set property '${String(prop)}' on a ${kind} object.`);
            }
            if (kind === "node") {
                assertNodeWrite(state, api, {});
            } else if (kind === "variable" || kind === "collection") {
                assertVariableWrite(state, api);
            } else if (kind === "style") {
                assertStyleWrite(state, api);
            }
            api[prop] = unwrapHostArg(newValue);
            return true;
        },
        defineProperty() {
            throw denied(`cannot define property on a ${kind} object.`);
        },
        deleteProperty() {
            throw denied(`cannot delete property on a ${kind} object.`);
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
 * Builds the permission-guarded `figma` facade handed to the script.
 */
export function createScriptFigma(figmaApi: any, write?: ScriptWriteContext): any {
    const state: FacadeState = {
        seen: new WeakMap(),
        write,
        figmaApi,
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
        const kind = detectHostKind(value);
        if (kind) {
            const proxy = createHostProxy(value, kind, state);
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
                if (READONLY_VARIABLES_METHODS.has(prop) || VARIABLES_PURE_METHODS.has(prop)) {
                    return (...args: any[]) => {
                        const out = value.apply(figmaApi.variables, args.map(unwrapHostArg));
                        if (isThenable(out)) return out.then((v: any) => wrapValue(v));
                        return wrapValue(out);
                    };
                }
                if (VARIABLES_WRITE_METHODS.has(prop)) {
                    return (...args: any[]) => {
                        assertVariableWrite(state, args[1]);
                        const out = value.apply(figmaApi.variables, args.map(unwrapHostArg));
                        if (isThenable(out)) return out.then((v: any) => wrapValue(v));
                        return wrapValue(out);
                    };
                }
                throw denied(`cannot call figma.variables.${prop}().`);
            }
            return wrapValue(value);
        },
        set() {
            throw denied("cannot set figma.variables.");
        },
        defineProperty() {
            throw denied("cannot define property on figma.variables.");
        },
        deleteProperty() {
            throw denied("cannot delete property on figma.variables.");
        },
    });

    return new Proxy({}, {
        get(_target: any, prop: string | symbol) {
            if (typeof prop === "symbol") return undefined;
            if (prop === "variables") return variablesProxy;
            const value = figmaApi[prop];
            if (typeof value === "function") {
                if (READONLY_FIGMA_METHODS.has(prop)) {
                    return (...args: any[]) => {
                        const out = value.apply(figmaApi, args);
                        if (isThenable(out)) return out.then((v: any) => wrapValue(v));
                        return wrapValue(out);
                    };
                }
                if (FIGMA_NODE_CREATORS.has(prop)) {
                    return (...args: any[]) => {
                        assertCreationAllowed(state);
                        const out = value.apply(figmaApi, args.map(unwrapHostArg));
                        if (isThenable(out)) return out.then((v: any) => wrapValue(v));
                        return wrapValue(out);
                    };
                }
                if (FIGMA_STYLE_CREATORS.has(prop)) {
                    return (...args: any[]) => {
                        assertStyleWrite(state);
                        const out = value.apply(figmaApi, args);
                        if (isThenable(out)) return out.then((v: any) => wrapValue(v));
                        return wrapValue(out);
                    };
                }
                if (FIGMA_MULTI_NODE_OPS.has(prop)) {
                    return (...args: any[]) => {
                        assertParentWrite(state, unwrapHostArg(args[1]), "grouped under");
                        const nodes = Array.isArray(args[0]) ? args[0].map(unwrapHostArg) : [];
                        for (const node of nodes) {
                            if (prop === "group") {
                                assertNodeWrite(state, node, { instance: "grouped" });
                            } else if (prop === "flatten") {
                                assertNodeWrite(state, node, { scopeRoot: true, instance: "flattened" });
                            } else {
                                assertNodeWrite(state, node, { instance: "combined" });
                            }
                        }
                        const out = value.apply(figmaApi, [nodes, unwrapHostArg(args[1]), ...args.slice(2)]);
                        if (isThenable(out)) return out.then((v: any) => wrapValue(v));
                        return wrapValue(out);
                    };
                }
                if (prop === "ungroup") {
                    return (...args: any[]) => {
                        const target = unwrapHostArg(args[0]);
                        assertNodeWrite(state, target, { scopeRoot: true, instance: "ungrouped" });
                        const out = value.apply(figmaApi, [target]);
                        if (isThenable(out)) return out.then((v: any) => wrapValue(v));
                        return wrapValue(out);
                    };
                }
                if (prop === "setCurrentPageAsync") {
                    return (...args: any[]) => {
                        const page = unwrapHostArg(args[0]);
                        assertNodeWrite(state, page, {});
                        const out = value.apply(figmaApi, [page]);
                        if (isThenable(out)) return out.then((v: any) => wrapValue(v));
                        return wrapValue(out);
                    };
                }
                if (prop === "loadFontAsync") {
                    return (...args: any[]) => {
                        if (!write?.allowEditNode && !write?.allowEditStyle) {
                            throw codedError("READ_ONLY_MODE", ERRORS.READ_ONLY_MODE);
                        }
                        return value.apply(figmaApi, args);
                    };
                }
                throw denied(`cannot call figma.${prop}().`);
            }
            if (!READONLY_FIGMA_PROPS.has(prop)) {
                throw denied(`cannot access figma.${prop}.`);
            }
            return wrapValue(value);
        },
        set() {
            throw denied("cannot set figma.");
        },
        defineProperty() {
            throw denied("cannot define property on figma.");
        },
        deleteProperty() {
            throw denied("cannot delete property on figma.");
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

    const scriptFigma = createScriptFigma(figmaApi, options.write);
    // Shadow globalThis so `globalThis.figma` resolves to the same guarded facade.
    const globalObj: any = typeof globalThis !== "undefined" ? globalThis : {};
    const safeGlobal = new Proxy(globalObj, {
        get(target: any, prop: string | symbol) {
            if (prop === "figma") return scriptFigma;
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
        const execution = Promise.resolve().then(() => runner(scriptFigma, scriptConsole, safeGlobal));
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
