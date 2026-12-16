/**
 * figma-mcp-server 定制：use_figma 脚本沙箱 —— 在插件沙箱内执行 AI 提供的脚本。
 *
 * 这是尽力而为的护栏（不是敌对代码的安全边界）：把顶层 `figma`、子命名空间和宿主对象
 * 包装成 Proxy，按白名单放行方法与属性。只读连接仅开放查询；连接了可编辑范围时，
 * 节点写入复用固定工具的编辑范围、锁定节点、组件实例与 scope root 校验；变量与样式
 * 写入分别受插件 UI 对应开关约束；文档级写入要求连接具备可编辑范围。
 * 仅禁用 figma.showUI / figma.closePlugin / figma.ui.close（会替换/关闭 MCP 桥接 UI）。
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
    "getNodeById",
    "getStyleByIdAsync",
    "getStyleById",
    "getLocalPaintStylesAsync",
    "getLocalPaintStyles",
    "getLocalTextStylesAsync",
    "getLocalTextStyles",
    "getLocalEffectStylesAsync",
    "getLocalEffectStyles",
    "getLocalGridStylesAsync",
    "getLocalGridStyles",
    "getLocalCustomAnimationStylesAsync",
    "getLocalCustomAnimationStyles",
    "listAvailableFontsAsync",
    "getFontFamilyVariationAxes",
    "listAvailableShaders",
    "loadAllPagesAsync",
    "getSelectionColors",
    "getImageByHash",
    "getFileThumbnailNode",
    "getFileThumbnailNodeAsync",
    "getCanvasGrid",
    "getSlideGrid",
    "base64Encode",
    "base64Decode",
    "loadFontAsync",
    "loadBrushesAsync",
]);

const EDIT_REQUIRED_FIGMA_METHODS = new Set([
    "saveVersionHistoryAsync",
    "setFileThumbnailNodeAsync",
    "setSlideGrid",
    "setCanvasGrid",
    "moveNodesToCoord",
    "commitUndo",
    "triggerUndo",
    "importComponentByKeyAsync",
    "importComponentSetByKeyAsync",
    "importStyleByKeyAsync",
    "importShaderById",
]);

const READONLY_FIGMA_PROPS = new Set([
    "root",
    "currentPage",
    "apiVersion",
    "editorType",
    "mode",
    "mixed",
    "command",
    "pluginId",
    "widgetId",
    "fileKey",
    "hasMissingFont",
    "currentUser",
    "activeUsers",
    "skipInvisibleInstanceChildren",
]);

const READONLY_VARIABLES_METHODS = new Set([
    "getVariableByIdAsync",
    "getVariableById",
    "getVariableCollectionByIdAsync",
    "getVariableCollectionById",
    "getLocalVariablesAsync",
    "getLocalVariables",
    "getLocalVariableCollectionsAsync",
    "getLocalVariableCollections",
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
    "findChildren",
    "findChild",
    "findWidgetNodesByWidgetId",
    "getMainComponentAsync",
    "getInstancesAsync",
    "getStyledTextSegments",
    "exportAsync",
    "toJSON",
    "toString",
    "getPluginData",
    "getSharedPluginData",
    "getPluginDataKeys",
    "getSharedPluginDataKeys",
    "getRelaunchData",
    "getPublishStatusAsync",
    "getStyleConsumersAsync",
    "getDevResourcesAsync",
    "getMeasurements",
    "getMeasurementsForNode",
    "getSlideTransition",
    "getCSSAsync",
    "getTopLevelFrame",
    "getBytesAsync",
    "getSizeAsync",
    "getAuthorAsync",
    "getTextAsync",
    "cellAt",
    "resolveForConsumer",
    "valuesByModeForCollectionAsync",
]);

const CALLBACK_HOST_METHODS = new Set(["findAll", "findOne", "findChildren", "findChild"]);

const READONLY_PROPERTY_KEYS = new Set([
    "id", "parent", "children", "removed", "type", "key", "remote",
    "resolvedType", "variableCollectionId", "modes", "variableIds", "defaultModeId",
    "isExtension", "instances", "overrides", "componentProperties",
    "componentPropertyDefinitions", "variantProperties", "exposedInstances",
    "boundVariables", "inferredVariables", "resolvedVariableModes",
    "valuesByMode", "codeSyntax", "variableOverrides", "parentVariableCollectionId",
    "rootVariableCollectionId", "detachedInfo", "absoluteBoundingBox",
    "absoluteRenderBounds", "absoluteTransform", "fillGeometry", "strokeGeometry",
    "overlayPositionType", "overlayBackground", "overlayBackgroundInteraction",
    "variantGroupProperties", "defaultVariant", "widgetId", "widgetSyncedState",
    "embedData", "linkUnfurlData", "mediaData", "limitViolations",
    "isPageDivider", "prototypeStartNode", "isAsset",
]);

type NodeWriteOptions = { scopeRoot?: boolean; instance?: string };

const NODE_WRITE_METHODS = new Map<string, NodeWriteOptions>([
    ["remove", { scopeRoot: true, instance: "deleted" }],
    ["resize", { instance: "resized" }],
    ["resizeWithoutConstraints", { instance: "resized" }],
    ["rescale", { instance: "resized" }],
    ["clone", { instance: "cloned" }],
    ["createInstance", {}],
    ["createSlot", {}],
    ["setBoundVariable", {}],
    ["setFillsAsync", {}],
    ["setStrokesAsync", {}],
    ["setVectorNetworkAsync", {}],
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
    ["lockAspectRatio", {}],
    ["unlockAspectRatio", {}],
    ["setGridChildPosition", {}],
    ["setSlideTransition", {}],
    ["reorderRows", {}],
    ["reorderColumns", {}],
    ["insertRow", {}],
    ["insertColumn", {}],
    ["removeRow", {}],
    ["removeColumn", {}],
    ["moveRow", {}],
    ["moveColumn", {}],
    ["resetSlot", {}],
    ["addDevResourceAsync", {}],
    ["editDevResourceAsync", {}],
    ["deleteDevResourceAsync", {}],
    ["setDevResourcePreviewAsync", {}],
    ["applyAnimationStyle", {}],
    ["removeAnimationStyle", {}],
    ["applyManualKeyframeTrack", {}],
    ["removeManualKeyframeTrack", {}],
    ["setTimelineDuration", {}],
    ["cloneWidget", {}],
    ["setWidgetSyncedState", {}],
    ["outlineStroke", {}],
    ["addMeasurement", {}],
    ["editMeasurement", {}],
    ["deleteMeasurement", {}],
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

const STYLE_WRITE_METHODS = new Set([
    "remove",
    "setBoundVariable",
    "addAnimationEntryAsync",
    "removeAnimationEntry",
]);

const ANNOTATION_CATEGORY_WRITE_METHODS = new Set(["setColor", "setLabel", "remove"]);

const ANNOTATION_CATEGORY_PROPS = new Set(["id", "label", "color", "isPreset"]);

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
    "createPage",
    "createPageDivider",
    "createSlide",
    "createSlideRow",
    "createCanvasRow",
    "createNodeFromJSXAsync",
    "createVideoAsync",
    "createLinkPreviewAsync",
    "createGif",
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
    "transformGroup",
]);

type HostKind = "node" | "variable" | "collection" | "style" | "annotationCategory" | "image";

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

interface EventRegistration {
    target: any;
    type: any;
    original: Function;
    wrapped: Function;
}

interface FacadeState {
    seen: WeakMap<object, any>;
    figmaApi: any;
    write?: ScriptWriteContext;
    wrap: (value: any) => any;
    events: EventRegistration[];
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

function assertDocumentEditAllowed(state: FacadeState, action: string): void {
    if (!state.write?.allowEditNode) {
        throw codedError("READ_ONLY_MODE", ERRORS.READ_ONLY_MODE);
    }
    void action;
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
    if (typeof api.setColor === "function" && typeof api.setLabel === "function" && typeof api.isPreset === "boolean") {
        return "annotationCategory";
    }
    if (typeof api.getBytesAsync === "function" && typeof api.hash === "string" && !("type" in api)) {
        return "image";
    }
    if (typeof api.setValueForMode === "function" && "variableCollectionId" in api) return "variable";
    if (typeof api.removeMode === "function" && "variableIds" in api && "modes" in api) return "collection";
    const isTextSublayer = typeof api.getRangeFontSize === "function";
    const isNode =
        (typeof api.id === "string" && (typeof api.type === "string" || typeof api.name === "string"))
        || typeof api.getPluginData === "function"
        || isTextSublayer;
    return isNode ? "node" : null;
}

function isReadonlyHostMethod(prop: string): boolean {
    if (READONLY_HOST_METHODS.has(prop)) return true;
    if (prop.startsWith("getRange")) return true;
    return false;
}

function guardNodeMethod(state: FacadeState, api: any, prop: string, rawArgs: any[] = []): boolean {
    if (prop === "appendChild" || prop === "insertChild" || prop === "appendChildAt") {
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
        if (prop === "createInstance" || prop === "createSlot") {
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

function getHostOwnKeys(api: any, kind: HostKind): string[] {
    if (kind === "annotationCategory") {
        try { return Object.keys(api); } catch { return [...ANNOTATION_CATEGORY_PROPS]; }
    }
    const keys = new Set<string>();
    try {
        for (const key of Object.keys(api)) keys.add(key);
    } catch { /* fall through */ }
    // Figma 宿主对象的属性（fills/name/type 等）大多挂在原型链上，Object.keys(api) 只能拿到少量自有键；
    // 合并原型链属性名并过滤方法，让脚本可以枚举节点/样式/变量的数据属性。
    try {
        let obj = Object.getPrototypeOf(api);
        while (obj && obj !== Object.prototype) {
            for (const key of Object.getOwnPropertyNames(obj)) {
                if (key === "constructor" || key === "__proto__" || keys.has(key)) continue;
                let val: any;
                try { val = api[key]; } catch { continue; }
                if (typeof val !== "function") keys.add(key);
            }
            obj = Object.getPrototypeOf(obj);
        }
    } catch { /* ignore */ }
    keys.delete("then");
    keys.delete("__proto__");
    return [...keys];
}

/**
 * Wraps Figma host objects (nodes/styles/variables/annotations/images) in a Proxy:
 * only whitelisted read methods run unconditionally; mutating methods and
 * property writes run only when the matching plugin permission is enabled.
 */
function createHostProxy(api: any, kind: HostKind, state: FacadeState) {
    let ownKeysCache: string[] | null = null;
    const ownKeys = () => {
        if (!ownKeysCache) ownKeysCache = getHostOwnKeys(api, kind);
        return ownKeysCache;
    };
    const hasProp = (prop: string | symbol): boolean => {
        if (typeof prop === "symbol") return false;
        if (prop === "then" || prop === "__proto__") return false;
        if (kind === "annotationCategory") return ANNOTATION_CATEGORY_PROPS.has(prop);
        try { return prop in api; } catch { return false; }
    };
    // 注意：Proxy 的 target 必须是可扩展的空对象。Figma 沙箱里的宿主对象是冻结的，
    // 若直接以它为 target，get 陷阱返回包装函数会违反 Proxy 不变量
    // （不可配置且不可写的数据属性必须返回原值）而抛 "proxy: inconsistent get"。
    const proxy: any = new Proxy({}, {
        get(_t: any, prop: string | symbol) {
            if (typeof prop === "symbol") return undefined;
            if (prop === "then") return undefined;
            const value = api[prop];
            if (prop === "toJSON") {
                if (typeof value === "function") {
                    return (...args: any[]) => state.wrap(value.apply(api, args));
                }
                return undefined;
            }
            if (typeof value === "function") {
                if (isReadonlyHostMethod(prop)) {
                    if (CALLBACK_HOST_METHODS.has(prop)) {
                        // Figma passes raw nodes to the predicate; wrap them so callbacks
                        // can't mutate the document through the raw host object.
                        return (cb: any, ...rest: any[]) => {
                            const wrappedCb = typeof cb === "function"
                                ? (node: any) => cb(state.wrap(node))
                                : cb;
                            return state.wrap(value.apply(api, [wrappedCb, ...rest.map(unwrapHostArg)]));
                        };
                    }
                    return (...args: any[]) => {
                        const out = value.apply(api, args.map(unwrapHostArg));
                        if (isThenable(out)) return out.then((v: any) => state.wrap(v));
                        return state.wrap(out);
                    };
                }

                // 权限校验延迟到调用时执行，使 typeof / Object.keys / 展开等反射操作可用。
                return (...args: any[]) => {
                    if (kind === "node") {
                        if (!guardNodeMethod(state, api, prop, args)) {
                            throw denied(`cannot call method '${prop}' on node '${api.name ?? api.id ?? ""}'.`);
                        }
                    } else if (kind === "variable" && VARIABLE_WRITE_METHODS.has(prop)) {
                        assertVariableWrite(state, api);
                    } else if (kind === "collection" && COLLECTION_WRITE_METHODS.has(prop)) {
                        assertVariableWrite(state, api);
                    } else if (kind === "style" && STYLE_WRITE_METHODS.has(prop)) {
                        assertStyleWrite(state, api);
                    } else if (kind === "annotationCategory" && ANNOTATION_CATEGORY_WRITE_METHODS.has(prop)) {
                        assertDocumentEditAllowed(state, "modify annotation categories");
                    } else {
                        throw denied(`cannot call method '${prop}' on ${kind} '${api.name ?? api.id ?? ""}'.`);
                    }
                    const out = value.apply(api, args.map(unwrapHostArg));
                    if (isThenable(out)) return out.then((v: any) => state.wrap(v));
                    return state.wrap(out);
                };
            }
            if (kind === "annotationCategory") {
                if (!ANNOTATION_CATEGORY_PROPS.has(prop)) {
                    throw denied(`cannot access '${prop}' on annotation category.`);
                }
                return state.wrap(value);
            }
            return state.wrap(value);
        },
        has(_t: any, prop: string | symbol) {
            return hasProp(prop);
        },
        ownKeys() {
            return ownKeys();
        },
        getOwnPropertyDescriptor(_t: any, prop: string | symbol) {
            if (!hasProp(prop)) return undefined;
            return {
                configurable: true,
                enumerable: true,
                get: () => proxy[prop],
            };
        },
        set(_target: any, prop: string | symbol, newValue: any) {
            if (typeof prop === "symbol" || READONLY_PROPERTY_KEYS.has(prop)) {
                throw denied(`cannot set property '${String(prop)}' on a ${kind} object.`);
            }
            if (kind === "node") {
                if (prop === "selection" || prop === "selectedTextRange") {
                    api[prop] = unwrapHostArg(newValue);
                    return true;
                }
                assertNodeWrite(state, api, {});
            } else if (kind === "variable" || kind === "collection") {
                assertVariableWrite(state, api);
            } else if (kind === "style") {
                assertStyleWrite(state, api);
            } else if (kind === "annotationCategory") {
                throw denied(`cannot set property '${String(prop)}' on an annotation category; use setLabel()/setColor().`);
            } else {
                throw denied(`cannot set property '${String(prop)}' on a ${kind} object.`);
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

interface NamespaceSpec {
    readProps?: string[];
    writableProps?: string[];
    propGuard?: (prop: string, value: any) => void;
    readMethods?: string[];
    writeMethods?: Record<string, (args: any[]) => void>;
    blockedProps?: Record<string, string>;
    blockedMethods?: Record<string, string>;
}

function createNamespaceProxy(state: FacadeState, name: string, target: any, spec: NamespaceSpec): any {
    const invoke = (fn: Function, args: any[]) => {
        const out = fn.apply(target, args.map(unwrapHostArg));
        if (isThenable(out)) return out.then((v: any) => state.wrap(v));
        return state.wrap(out);
    };
    return new Proxy({}, {
        get(_target: any, prop: string | symbol) {
            if (typeof prop === "symbol") return undefined;
            if (prop === "then") return undefined;
            if (spec.blockedProps && Object.prototype.hasOwnProperty.call(spec.blockedProps, prop)) {
                throw denied(spec.blockedProps[prop]);
            }
            const value = target[prop];
            if (value === undefined) return undefined;
            if (typeof value === "function") {
                if (prop === "on" || prop === "once" || prop === "off") {
                    if (spec.readMethods?.includes(prop)) {
                        return (...args: any[]) => {
                            if (prop === "off") {
                                return unregisterEvent(state, target, args[0], args[1]);
                            }
                            return registerEvent(state, target, name, prop as "on" | "once", args[0], args[1]);
                        };
                    }
                }
                if (spec.readMethods?.includes(prop)) {
                    return (...args: any[]) => invoke(value, args);
                }
                if (spec.blockedMethods && Object.prototype.hasOwnProperty.call(spec.blockedMethods, prop)) {
                    throw denied(spec.blockedMethods[prop]);
                }
                const guard = spec.writeMethods?.[prop];
                if (guard) {
                    return (...args: any[]) => {
                        guard(args);
                        return invoke(value, args);
                    };
                }
                throw denied(`cannot call figma.${name}.${prop}().`);
            }
            if (spec.readProps?.includes(prop) || spec.writableProps?.includes(prop)) {
                return state.wrap(value);
            }
            throw denied(`cannot access figma.${name}.${prop}.`);
        },
        set(_target: any, prop: string | symbol, newValue: any) {
            if (typeof prop === "symbol" || !spec.writableProps?.includes(prop)) {
                throw denied(`cannot set figma.${name}.${String(prop)}.`);
            }
            spec.propGuard?.(prop, newValue);
            target[prop] = unwrapHostArg(newValue);
            return true;
        },
        defineProperty() {
            throw denied(`cannot define property on figma.${name}.`);
        },
        deleteProperty() {
            throw denied(`cannot delete property on figma.${name}.`);
        },
    });
}

function registerEvent(
    state: FacadeState,
    target: any,
    label: string,
    method: "on" | "once",
    type: any,
    callback: any,
): void {
    if (typeof callback !== "function") {
        throw new Error(`figma.${label}.${method} requires a callback function`);
    }
    const entry: EventRegistration = { target, type, original: callback, wrapped: () => undefined };
    entry.wrapped = (...args: any[]) => {
        if (method === "once") {
            const idx = state.events.indexOf(entry);
            if (idx >= 0) state.events.splice(idx, 1);
        }
        return callback(...args.map((a) => state.wrap(a)));
    };
    state.events.push(entry);
    target[method](type, entry.wrapped);
}

function unregisterEvent(state: FacadeState, target: any, type: any, callback: any): void {
    const idx = state.events.findIndex((e) => e.target === target && e.type === type && e.original === callback);
    if (idx < 0) return;
    const [entry] = state.events.splice(idx, 1);
    try {
        target.off(type, entry.wrapped);
    } catch { /* best effort */ }
}

function cleanupEvents(state: FacadeState): void {
    const remaining = state.events.splice(0, state.events.length);
    for (const entry of remaining) {
        try {
            entry.target.off(entry.type, entry.wrapped);
        } catch { /* best effort */ }
    }
}

/**
 * Builds the permission-guarded `figma` facade handed to the script.
 */
export function createScriptFigma(figmaApi: any, write?: ScriptWriteContext): any {
    const state: FacadeState = {
        seen: new WeakMap(),
        write,
        figmaApi,
        events: [],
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
            if (prop === "then") return undefined;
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

    const namespaceProxies: Record<string, any> = {};

    function getNamespaceProxy(prop: string): any {
        if (Object.prototype.hasOwnProperty.call(namespaceProxies, prop)) {
            return namespaceProxies[prop];
        }
        const target = figmaApi[prop];
        const optional = prop === "textreview" || prop === "timer" || prop === "vscode"
            || prop === "buzz" || prop === "motion" || prop === "payments"
            || prop === "devResources" || prop === "codegen" || prop === "parameters";
        if (!target || typeof target !== "object") {
            if (optional) return undefined;
            throw denied(`figma.${prop} is not available.`);
        }
        let proxy: any;
        switch (prop) {
            case "viewport":
                proxy = createNamespaceProxy(state, prop, target, {
                    readProps: ["center", "zoom", "bounds", "slidesView", "canvasView"],
                    writableProps: ["center", "zoom"],
                    readMethods: ["scrollAndZoomIntoView"],
                });
                break;
            case "util":
                proxy = createNamespaceProxy(state, prop, target, {
                    readMethods: ["rgb", "rgba", "solidPaint", "normalizeMarkdown"],
                });
                break;
            case "constants":
                proxy = createNamespaceProxy(state, prop, target, {
                    readProps: ["colors"],
                });
                break;
            case "clientStorage":
                proxy = createNamespaceProxy(state, prop, target, {
                    readMethods: ["getAsync", "keysAsync"],
                    writeMethods: {
                        setAsync: (args) => {
                            if (args[0] === "settings") throw denied("cannot modify plugin settings key 'settings'.");
                        },
                        deleteAsync: (args) => {
                            if (args[0] === "settings") throw denied("cannot delete plugin settings key 'settings'.");
                        },
                    },
                });
                break;
            case "teamLibrary":
                proxy = createNamespaceProxy(state, prop, target, {
                    readMethods: ["getAvailableLibraryVariableCollectionsAsync", "getVariablesInLibraryCollectionAsync"],
                });
                break;
            case "annotations":
                proxy = createNamespaceProxy(state, prop, target, {
                    readMethods: ["getAnnotationCategoriesAsync", "getAnnotationCategoryByIdAsync"],
                    writeMethods: {
                        addAnnotationCategoryAsync: () => assertDocumentEditAllowed(state, "add annotation categories"),
                    },
                });
                break;
            case "motion":
                proxy = createNamespaceProxy(state, prop, target, {
                    readProps: ["playheadPosition"],
                    readMethods: ["figmaAnimationStyles", "physicalSpringToNormalized"],
                });
                break;
            case "payments":
                proxy = createNamespaceProxy(state, prop, target, {
                    readProps: ["status"],
                    readMethods: [
                        "getUserFirstRanSecondsAgo",
                        "initiateCheckoutAsync",
                        "requestCheckout",
                        "getPluginPaymentTokenAsync",
                        "setPaymentStatusInDevelopment",
                    ],
                });
                break;
            case "codegen":
                proxy = createNamespaceProxy(state, prop, target, {
                    readProps: ["preferences"],
                    readMethods: ["refresh", "on", "once", "off"],
                });
                break;
            case "devResources":
                proxy = createNamespaceProxy(state, prop, target, { readMethods: ["on", "once", "off"] });
                break;
            case "parameters":
                proxy = createNamespaceProxy(state, prop, target, { readMethods: ["on", "once", "off"] });
                break;
            case "textreview":
                proxy = createNamespaceProxy(state, prop, target, {
                    readProps: ["isEnabled"],
                    readMethods: ["requestToBeEnabledAsync", "requestToBeDisabledAsync"],
                });
                break;
            case "timer":
                proxy = createNamespaceProxy(state, prop, target, {
                    readProps: ["remaining", "total", "state"],
                    readMethods: ["pause", "resume", "start", "stop"],
                });
                break;
            case "vscode":
                proxy = createNamespaceProxy(state, prop, target, {});
                break;
            case "buzz":
                proxy = createNamespaceProxy(state, prop, target, {
                    readMethods: ["getBuzzAssetTypeForNode", "getTextContent", "getMediaContent"],
                    writeMethods: {
                        createFrame: () => assertCreationAllowed(state),
                        createInstance: () => assertCreationAllowed(state),
                        setBuzzAssetTypeForNode: (args) => {
                            assertNodeWrite(state, unwrapHostArg(args[0]), {});
                        },
                        smartResize: (args) => {
                            assertNodeWrite(state, unwrapHostArg(args[0]), { instance: "resized" });
                        },
                    },
                });
                break;
            case "ui":
                proxy = createNamespaceProxy(state, prop, target, {
                    readMethods: ["show", "hide", "resize", "reposition", "getPosition", "postMessage", "on", "once", "off"],
                    blockedMethods: {
                        close: "figma.ui.close() would close the MCP plugin UI and disconnect the bridge.",
                    },
                    blockedProps: {
                        onmessage: "cannot access figma.ui.onmessage.",
                    },
                });
                break;
            default:
                throw denied(`cannot access figma.${prop}.`);
        }
        namespaceProxies[prop] = proxy;
        return proxy;
    }

    const requireEdit = () => assertDocumentEditAllowed(state, "edit document");

    const facade = new Proxy({}, {
        get(_target: any, prop: string | symbol) {
            if (typeof prop === "symbol") return undefined;
            if (prop === "then") return undefined;
            if (prop === "variables") return variablesProxy;
            if (prop === "viewport" || prop === "util" || prop === "constants" || prop === "clientStorage"
                || prop === "teamLibrary" || prop === "annotations" || prop === "motion"
                || prop === "payments" || prop === "codegen" || prop === "devResources"
                || prop === "parameters" || prop === "textreview" || prop === "timer"
                || prop === "vscode" || prop === "buzz" || prop === "ui") {
                return getNamespaceProxy(prop);
            }
            const value = figmaApi[prop];
            if (value === undefined) return undefined;
            if (typeof value === "function") {
                if (READONLY_FIGMA_METHODS.has(prop)) {
                    return (...args: any[]) => {
                        const out = value.apply(figmaApi, args.map(unwrapHostArg));
                        if (isThenable(out)) return out.then((v: any) => wrapValue(v));
                        return wrapValue(out);
                    };
                }
                if (EDIT_REQUIRED_FIGMA_METHODS.has(prop)) {
                    return (...args: any[]) => {
                        requireEdit();
                        const out = value.apply(figmaApi, args.map(unwrapHostArg));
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
                            if (prop === "group" || prop === "transformGroup") {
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
                if (prop === "notify") {
                    return (...args: any[]) => {
                        const handler = value.apply(figmaApi, args);
                        if (handler && typeof handler.cancel === "function") {
                            return { cancel: () => handler.cancel() };
                        }
                        return handler;
                    };
                }
                if (prop === "openExternal") {
                    return (...args: any[]) => {
                        const url = args[0];
                        if (typeof url !== "string" || !/^https?:\/\//i.test(url)) {
                            throw denied("openExternal only allows http(s) URLs.");
                        }
                        return value.apply(figmaApi, [url]);
                    };
                }
                if (prop === "on" || prop === "once" || prop === "off") {
                    return (...args: any[]) => {
                        if (prop === "off") {
                            return unregisterEvent(state, figmaApi, args[0], args[1]);
                        }
                        return registerEvent(state, figmaApi, "figma", prop as "on" | "once", args[0], args[1]);
                    };
                }
                if (prop === "showUI") {
                    throw denied("figma.showUI() would replace the MCP plugin UI and disconnect the bridge.");
                }
                if (prop === "closePlugin") {
                    throw denied("figma.closePlugin() would close the plugin and disconnect the bridge; use the plugin UI instead.");
                }
                throw denied(`cannot call figma.${prop}().`);
            }
            if (!READONLY_FIGMA_PROPS.has(prop)) {
                throw denied(`cannot access figma.${prop}.`);
            }
            return wrapValue(value);
        },
        set(_target: any, prop: string | symbol, value: any) {
            if (prop === "skipInvisibleInstanceChildren" && typeof value === "boolean") {
                figmaApi.skipInvisibleInstanceChildren = value;
                return true;
            }
            throw denied(`cannot set figma.${String(prop)}.`);
        },
        defineProperty() {
            throw denied("cannot define property on figma.");
        },
        deleteProperty() {
            throw denied("cannot delete property on figma.");
        },
    });
    FACADE_STATE.set(facade, state);
    return facade;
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

    // 暴露给事件清理用的 state：createScriptFigma 内部会复用同一个 figmaApi，
    // 这里通过包装 globalThis 事件无法拿到内部 state，因此在 createScriptFigma
    // 外部维护清理由 createScriptFigma 返回的代理完成：见下方 facadeCleanup。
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
        cleanupEventsForFacade(scriptFigma);
    }
}

// 清理在脚本结束后执行：事件监听统一在 finally 里注销。
const FACADE_STATE = new WeakMap<object, FacadeState>();

function cleanupEventsForFacade(facade: any): void {
    const state = FACADE_STATE.get(facade);
    if (state) cleanupEvents(state);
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
        for (const key of ["id", "name", "type", "hash"]) {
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
