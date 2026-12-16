/**
 * figma-mcp-server 定制：find_nodes —— 按属性谓词筛选节点的扁平只读查询工具。
 *
 * 补齐 node_info 的短板：
 * - node_info 的 filter 只支持 type / layoutMode，按 lineHeight、minHeight、字体等属性筛选
 *   只能全量拉属性并自行过滤；
 * - node_info 返回树形嵌套结构，结果里夹带大量不需要的节点。
 * find_nodes 一次遍历返回扁平轻量列表（id/name/type/depth/path/bbox + properties），支持
 * 属性谓词、类型过滤、maxDepth、maxNodes 预算、limit/offset 分页，遍历中周期性
 * yieldToEventLoop 避免大文档阻塞插件队列。
 */

import { buildPathArray, getContainingPageNode } from '../utils/nodeUtils.js';
import { createPageLoadCoordinator, PageLoadCoordinator, StructuredPageError } from '../utils/pageLoad.js';
import { describeError } from '../utils/errors.js';
import { yieldToEventLoop } from '../utils/helpers.js';

const DEFAULT_MAX_NODES = 5000;
const MAX_MAX_NODES = 50000;
const DEFAULT_LIMIT = 500;
const MAX_LIMIT = 5000;
const YIELD_EVERY = 250;

export interface FindNodesPredicate {
    field: string;
    op?: string;
    value?: any;
}

function toFiniteNumber(v: any): number | null {
    return typeof v === 'number' && isFinite(v) ? v : null;
}

function deepEqual(a: any, b: any): boolean {
    if (a === b) return true;
    if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-9;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a)) {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) {
            if (!deepEqual(a[i], b[i])) return false;
        }
        return true;
    }
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length) return false;
    for (const k of aKeys) {
        if (!(k in b) || !deepEqual(a[k], b[k])) return false;
    }
    return true;
}

function stringInList(value: any, list: any[], ignoreCase: boolean): boolean {
    for (const item of list) {
        if (deepEqual(value, item)) return true;
        if (ignoreCase && typeof value === 'string' && typeof item === 'string' && value.toLowerCase() === item.toLowerCase()) {
            return true;
        }
    }
    return false;
}

function normalizeComparable(raw: any): any {
    if (raw === figma.mixed || typeof raw === 'symbol') return 'mixed';
    return raw;
}

function readDotPath(node: any, path: string): { found: boolean; value: any } {
    const parts = path.split('.');
    let cur: any = node;
    for (let i = 0; i < parts.length; i++) {
        if (cur === null || cur === undefined || typeof cur !== 'object') return { found: false, value: undefined };
        try {
            if (!(parts[i] in cur)) return { found: false, value: undefined };
            cur = cur[parts[i]];
        } catch {
            return { found: false, value: undefined };
        }
    }
    return { found: true, value: normalizeComparable(cur) };
}

function matchPredicate(node: any, pred: FindNodesPredicate): boolean {
    const field = typeof pred.field === 'string' ? pred.field.trim() : '';
    if (!field) return false;
    const op = String(pred.op || 'eq').toLowerCase();
    const { found, value } = readDotPath(node, field);
    const expected = pred.value;
    // null / undefined 视为“不存在”（如 minHeight 在非自动布局节点上为 null）
    const present = found && value !== null && value !== undefined;

    switch (op) {
        case 'exists':
            if (expected === false || expected === 'false') return !present;
            return present;
        case 'missing':
            return !present;
        case 'eq':
            return found && deepEqual(value, expected);
        case 'ne':
            return !found || !deepEqual(value, expected);
        case 'in': {
            if (!found) return false;
            const list = Array.isArray(expected) ? expected : [expected];
            return stringInList(value, list, true);
        }
        case 'notin': {
            if (!found) return true;
            const list = Array.isArray(expected) ? expected : [expected];
            return !stringInList(value, list, true);
        }
        case 'contains': {
            if (!found) return false;
            if (typeof value === 'string') {
                return value.toLowerCase().includes(String(expected ?? '').toLowerCase());
            }
            if (Array.isArray(value)) {
                return value.some((item: any) =>
                    deepEqual(item, expected)
                    || (typeof item === 'string' && typeof expected === 'string' && item.toLowerCase().includes(expected.toLowerCase())));
            }
            return false;
        }
        case 'regex': {
            if (!found || typeof value !== 'string') return false;
            try {
                return new RegExp(String(expected ?? '')).test(value);
            } catch {
                return false;
            }
        }
        case 'gt':
        case 'gte':
        case 'lt':
        case 'lte': {
            if (!found) return false;
            const a = toFiniteNumber(value);
            const b = toFiniteNumber(typeof expected === 'string' && expected.trim() !== '' ? Number(expected) : expected);
            if (a === null || b === null) return false;
            if (op === 'gt') return a > b;
            if (op === 'gte') return a >= b;
            if (op === 'lt') return a < b;
            return a <= b;
        }
        default:
            return false;
    }
}

function readSelectedProperties(node: any, properties: string[]): Record<string, any> | undefined {
    const out: Record<string, any> = {};
    for (const prop of properties) {
        if (prop === 'id' || prop === 'name' || prop === 'type' || prop === 'children') continue;
        const { found, value } = readDotPath(node, prop);
        if (found) out[prop] = value;
    }
    return Object.keys(out).length > 0 ? out : undefined;
}

function roundNumber(value: any): any {
    if (typeof value !== 'number' || !isFinite(value)) return value;
    return Math.round(value * 1000) / 1000;
}

function readBBox(node: any): Record<string, number> | undefined {
    if (node.type === 'PAGE' || node.type === 'DOCUMENT') return undefined;
    const bbox = node.absoluteBoundingBox;
    if (bbox && typeof bbox === 'object') {
        return { x: roundNumber(bbox.x), y: roundNumber(bbox.y), width: roundNumber(bbox.width), height: roundNumber(bbox.height) };
    }
    return undefined;
}

function readChildren(node: any): any[] {
    try {
        if ('children' in node && Array.isArray((node as any).children)) return (node as any).children;
    } catch { /* unloaded page children */ }
    return [];
}

interface FilterEntry {
    key: string;
    values: string[];
}

function parseFilter(raw: any): FilterEntry[] {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
    const entries: FilterEntry[] = [];
    for (const key of Object.keys(raw)) {
        const values = raw[key];
        if (!Array.isArray(values) || values.length === 0) continue;
        entries.push({ key, values: values.filter((v: any) => v !== null && v !== undefined).map((v: any) => String(v)) });
    }
    return entries.filter((e) => e.values.length > 0);
}

function matchesFilter(node: any, entries: FilterEntry[]): boolean {
    for (const entry of entries) {
        if (entry.key === 'type') {
            if (entry.values.indexOf(node.type) === -1) return false;
            continue;
        }
        if (entry.key === 'layoutMode') {
            const layoutMode = node.layoutMode || 'NONE';
            if (entry.values.indexOf(layoutMode) === -1) return false;
            continue;
        }
        const { found, value } = readDotPath(node, entry.key);
        if (!found || value === null || value === undefined) return false;
        const text = typeof value === 'string' ? value : String(value);
        const hit = entry.values.some((v) =>
            text === v
            || (typeof value === 'string' && value.toLowerCase() === v.toLowerCase())
            || (typeof value === 'number' && v !== '' && isFinite(Number(v)) && Math.abs(value - Number(v)) < 1e-9));
        if (!hit) return false;
    }
    return true;
}

export async function findNodes(params: any, pageLoads: PageLoadCoordinator = createPageLoadCoordinator()) {
    const requestedIds: string[] = [];
    const pushId = (id: any) => {
        if (typeof id !== 'string') return;
        const trimmed = id.trim();
        if (trimmed.length > 0 && requestedIds.indexOf(trimmed) === -1) requestedIds.push(trimmed);
    };
    pushId(params?.nodeId);
    if (Array.isArray(params?.nodeIds)) {
        for (const id of params.nodeIds) pushId(id);
    }
    if (requestedIds.length === 0 && figma.currentPage) {
        requestedIds.push(figma.currentPage.id);
    }

    const predicates: FindNodesPredicate[] = Array.isArray(params?.predicates)
        ? params.predicates.filter((p: any) => p && typeof p === 'object' && typeof p.field === 'string')
        : [];
    const anyMatch = params?.matchAll === false || params?.match === 'any';
    const filterTypes: string[] = Array.isArray(params?.types)
        ? params.types.filter((t: any) => typeof t === 'string')
        : [];
    const filterEntries: FilterEntry[] = parseFilter(params?.filter);
    const maxDepth = typeof params?.maxDepth === 'number' && params.maxDepth >= 0
        ? Math.floor(params.maxDepth)
        : undefined;
    const rawMaxNodes = typeof params?.maxNodes === 'number' && params.maxNodes >= 1
        ? Math.floor(params.maxNodes)
        : DEFAULT_MAX_NODES;
    const maxNodes = Math.max(1, Math.min(MAX_MAX_NODES, rawMaxNodes));
    const rawLimit = typeof params?.limit === 'number' && params.limit >= 1
        ? Math.floor(params.limit)
        : DEFAULT_LIMIT;
    const limit = Math.max(1, Math.min(MAX_LIMIT, rawLimit));
    const offset = typeof params?.offset === 'number' && params.offset >= 0 ? Math.floor(params.offset) : 0;
    const properties: string[] = Array.isArray(params?.properties)
        ? params.properties.filter((p: any) => typeof p === 'string' && p.trim().length > 0)
        : [];
    const includeSelf = params?.includeSelf === true;

    const budget = { visited: 0, matched: 0, truncated: false };
    const matches: any[] = [];
    const missingNodeIds: string[] = [];
    const pageFailedNodes: { nodeId: string; pageId: string; error?: StructuredPageError }[] = [];

    const matchesPredicates = (node: any): boolean => {
        if (predicates.length === 0) return true;
        if (anyMatch) {
            for (const pred of predicates) {
                if (matchPredicate(node, pred)) return true;
            }
            return false;
        }
        for (const pred of predicates) {
            if (!matchPredicate(node, pred)) return false;
        }
        return true;
    };

    const consider = (node: any, depth: number): void => {
        const typeOk = filterTypes.length === 0 || filterTypes.indexOf(node.type) !== -1;
        const filterOk = filterEntries.length === 0 || matchesFilter(node, filterEntries);
        // 无谓词时等价于“列出节点”：默认不含起点自身，避免 PAGE 根混进结果
        const predicateOk = predicates.length === 0
            ? (depth > 0 || includeSelf)
            : matchesPredicates(node);
        if (!typeOk || !filterOk || !predicateOk) return;
        budget.matched++;
        if (budget.matched <= offset || matches.length >= limit) return;
        const entry: any = {
            id: node.id,
            name: node.name,
            type: node.type,
            depth,
        };
        try { entry.path = buildPathArray(node); } catch { /* ignore */ }
        const bbox = readBBox(node);
        if (bbox) entry.bbox = bbox;
        const props = properties.length > 0 ? readSelectedProperties(node, properties) : undefined;
        if (props) entry.properties = props;
        matches.push(entry);
    };

    const walkRoot = async (root: any, selfDepth: number | null): Promise<void> => {
        const stack: { node: any; depth: number }[] = [];
        if (selfDepth !== null) {
            consider(root, selfDepth);
        }
        const startDepth = root.type === 'PAGE' ? 1 : (selfDepth === null ? 0 : 1);
        const children = readChildren(root);
        for (let i = children.length - 1; i >= 0; i--) {
            stack.push({ node: children[i], depth: startDepth });
        }
        let yieldedAt = budget.visited;
        while (stack.length > 0) {
            if (budget.visited >= maxNodes) {
                budget.truncated = true;
                break;
            }
            const item = stack.pop()!;
            budget.visited++;
            try { consider(item.node, item.depth); } catch { /* 单节点属性读取失败不阻断遍历 */ }

            if (maxDepth === undefined || item.depth < maxDepth) {
                const kids = readChildren(item.node);
                for (let i = kids.length - 1; i >= 0; i--) {
                    stack.push({ node: kids[i], depth: item.depth + 1 });
                }
            }
            if (budget.visited - yieldedAt >= YIELD_EVERY) {
                yieldedAt = budget.visited;
                await yieldToEventLoop();
            }
        }
    };

    for (const id of requestedIds) {
        if (budget.truncated) break;
        let root: any;
        try {
            root = await figma.getNodeByIdAsync(id);
        } catch {
            missingNodeIds.push(id);
            continue;
        }
        if (!root) {
            missingNodeIds.push(id);
            continue;
        }
        const containingPage = getContainingPageNode(root) as PageNode | null;
        if (containingPage) {
            const loaded = await pageLoads.load(containingPage);
            if (!loaded.ok) {
                pageFailedNodes.push({ nodeId: id, pageId: containingPage.id, error: loaded.error });
                continue;
            }
        }
        if (root.type === 'DOCUMENT') {
            for (const page of root.children || []) {
                if (budget.truncated) break;
                const loaded = await pageLoads.load(page as PageNode);
                if (!loaded.ok) {
                    pageFailedNodes.push({ nodeId: page.id, pageId: page.id, error: loaded.error });
                    continue;
                }
                await walkRoot(page, includeSelf ? 0 : null);
            }
        } else if (root.type === 'PAGE') {
            await walkRoot(root, includeSelf ? 0 : null);
        } else {
            await walkRoot(root, 0);
        }
    }

    return {
        matches,
        totalMatches: budget.matched,
        returned: matches.length,
        offset,
        limit,
        maxDepth: maxDepth === undefined ? null : maxDepth,
        maxNodes,
        visited: budget.visited,
        truncated: budget.truncated || undefined,
        missingNodeIds: missingNodeIds.length > 0 ? missingNodeIds : undefined,
        pageFailedNodes: pageFailedNodes.length > 0 ? pageFailedNodes : undefined,
        coverage: pageLoads.coverage(),
    };
}
