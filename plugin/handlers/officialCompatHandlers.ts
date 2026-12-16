/**
 * figma-mcp-server 定制：三个从官方 Figma MCP 对齐的只读工具插件端实现。
 *
 * - get_variable_defs：选中节点聚合已绑定变量（设计 token）定义与当前模式解析值。
 * - get_screenshot：节点 PNG 截图（默认 1x，可调 scale）。
 * - get_metadata：轻量结构大纲（id/name/type/bbox），大图先导航再深入。
 *
 * 三者均为只读，不要求可编辑范围；节点在其它页面时按 dynamic-page 先加载所在页。
 */

import { buildPathArray, countDescendants, getContainingPageNode } from '../utils/nodeUtils.js';
import { createPageLoadCoordinator, PageLoadCoordinator, StructuredPageError } from '../utils/pageLoad.js';
import { describeError } from '../utils/errors.js';
import { customBase64Encode } from '../utils/exportUtils.js';

export interface ResolvedTargets {
    nodes: any[];
    missingNodeIds: string[];
    pageFailedNodes: { nodeId: string; pageId: string; error?: StructuredPageError }[];
}

async function resolveTargetNodes(
    params: any,
    pageLoads: PageLoadCoordinator,
): Promise<ResolvedTargets> {
    const ids: string[] = [];
    const pushId = (id: any) => {
        if (typeof id !== 'string') return;
        const trimmed = id.trim();
        if (trimmed.length > 0 && ids.indexOf(trimmed) === -1) ids.push(trimmed);
    };
    pushId(params?.nodeId);
    if (Array.isArray(params?.nodeIds)) {
        for (const id of params.nodeIds) pushId(id);
    }
    if (ids.length === 0 && figma.currentPage) {
        ids.push(figma.currentPage.id);
    }

    const nodes: any[] = [];
    const missingNodeIds: string[] = [];
    const pageFailedNodes: { nodeId: string; pageId: string; error?: StructuredPageError }[] = [];

    for (const id of ids) {
        let node: any;
        try {
            node = await figma.getNodeByIdAsync(id);
        } catch {
            missingNodeIds.push(id);
            continue;
        }
        if (!node) {
            missingNodeIds.push(id);
            continue;
        }
        const containingPage = getContainingPageNode(node) as PageNode | null;
        if (containingPage) {
            const loaded = await pageLoads.load(containingPage);
            if (!loaded.ok) {
                pageFailedNodes.push({ nodeId: id, pageId: containingPage.id, error: loaded.error });
                continue;
            }
        }
        nodes.push(node);
    }
    return { nodes, missingNodeIds, pageFailedNodes };
}

function roundNumber(value: any, digits = 3): any {
    if (typeof value !== 'number' || !isFinite(value)) return value;
    const factor = Math.pow(10, digits);
    return Math.round(value * factor) / factor;
}

function resolveValueForMode(
    variable: any,
    modeId: string,
    variableCache: Map<string, Promise<any>>,
    seen: Set<string>,
): Promise<any> {
    const valuesByMode = variable.valuesByMode && typeof variable.valuesByMode === 'object'
        ? variable.valuesByMode
        : {};
    const raw = valuesByMode[modeId];
    if (raw === undefined) return Promise.resolve(undefined);
    if (raw && typeof raw === 'object' && raw.type === 'VARIABLE_ALIAS' && typeof raw.id === 'string') {
        if (seen.has(raw.id)) return Promise.resolve({ type: 'VARIABLE_ALIAS', id: raw.id });
        let pending = variableCache.get(raw.id);
        if (!pending) {
            pending = figma.variables.getVariableByIdAsync(raw.id).catch(() => null);
            variableCache.set(raw.id, pending);
        }
        return pending.then((target: any) => {
            if (!target) return { type: 'VARIABLE_ALIAS', id: raw.id };
            const nextSeen = new Set(seen);
            nextSeen.add(raw.id);
            const targetModes = target.valuesByMode && typeof target.valuesByMode === 'object'
                ? target.valuesByMode
                : {};
            const aliasMode = modeId in targetModes ? modeId : Object.keys(targetModes)[0];
            return resolveValueForMode(target, aliasMode, variableCache, nextSeen).then((resolved: any) => ({
                type: 'VARIABLE_ALIAS',
                id: raw.id,
                name: target.name,
                resolved: resolved === undefined ? null : resolved,
            }));
        });
    }
    return Promise.resolve(raw);
}

function collectNodeVariableRefs(node: any, refs: Map<string, any[]>): void {
    const push = (variableId: string, binding: any) => {
        if (!variableId || typeof variableId !== 'string') return;
        const list = refs.get(variableId) || [];
        list.push(binding);
        refs.set(variableId, list);
    };
    const visitBinding = (binding: any, field: string) => {
        if (!binding) return;
        if (Array.isArray(binding)) {
            binding.forEach((item: any, index: number) => {
                if (item && typeof item === 'object' && typeof item.id === 'string') {
                    push(item.id, { field, index });
                }
            });
            return;
        }
        if (typeof binding === 'object' && typeof binding.id === 'string') {
            push(binding.id, { field });
        }
    };

    const bound = node.boundVariables;
    if (!bound || typeof bound !== 'object') return;
    for (const key of Object.keys(bound)) {
        if (key === 'componentProperties' && bound[key] && typeof bound[key] === 'object') {
            for (const propName of Object.keys(bound[key])) {
                visitBinding(bound[key][propName], `componentProperties.${propName}`);
            }
            continue;
        }
        visitBinding(bound[key], key);
    }
}

export async function getVariableDefs(params: any) {
    const pageLoads = createPageLoadCoordinator();
    const targets = await resolveTargetNodes(params, pageLoads);
    const refs = new Map<string, any[]>();
    for (const node of targets.nodes) {
        if (node.type === 'PAGE' || node.type === 'DOCUMENT') continue;
        try {
            collectNodeVariableRefs(node, refs);
        } catch { /* ignore unreadable node */ }
    }

    const variableCache = new Map<string, Promise<any>>();
    const loadVariable = (id: string) => {
        let pending = variableCache.get(id);
        if (!pending) {
            pending = figma.variables.getVariableByIdAsync(id).catch(() => null);
            variableCache.set(id, pending);
        }
        return pending;
    };

    const entries: any[] = [];
    const missingVariableIds: string[] = [];
    for (const [variableId, bindings] of refs.entries()) {
        const variable = await loadVariable(variableId);
        if (!variable) {
            missingVariableIds.push(variableId);
            continue;
        }
        let collection: any = null;
        try {
            collection = await figma.variables.getVariableCollectionByIdAsync(variable.variableCollectionId);
        } catch { /* ignore */ }
        const valuesByMode = variable.valuesByMode && typeof variable.valuesByMode === 'object'
            ? variable.valuesByMode
            : {};
        const modes: any[] = [];
        for (const modeId of Object.keys(valuesByMode)) {
            const resolved = await resolveValueForMode(variable, modeId, variableCache, new Set([variableId]));
            const modeName = collection && Array.isArray(collection.modes)
                ? (collection.modes.find((m: any) => m.modeId === modeId)?.name ?? modeId)
                : modeId;
            modes.push({
                modeId,
                modeName,
                raw: valuesByMode[modeId] === undefined ? null : valuesByMode[modeId],
                resolved: resolved === undefined ? null : resolved,
            });
        }
        entries.push({
            id: variable.id,
            name: variable.name,
            key: variable.key,
            type: variable.resolvedType,
            description: variable.description,
            collectionId: variable.variableCollectionId,
            collectionName: collection ? collection.name : undefined,
            remote: variable.remote,
            scopes: variable.scopes,
            valuesByMode,
            modes,
            boundTo: bindings,
        });
    }

    return {
        variables: entries,
        missingNodeIds: targets.missingNodeIds.length > 0 ? targets.missingNodeIds : undefined,
        missingVariableIds: missingVariableIds.length > 0 ? missingVariableIds : undefined,
        pageFailedNodes: targets.pageFailedNodes.length > 0 ? targets.pageFailedNodes : undefined,
        coverage: pageLoads.coverage(),
    };
}

export async function getScreenshot(params: any) {
    const pageLoads = createPageLoadCoordinator();
    const targets = await resolveTargetNodes(params, pageLoads);
    if (targets.nodes.length === 0) {
        if (targets.pageFailedNodes[0]?.error) throw targets.pageFailedNodes[0].error;
        throw new Error(`Node not found with ID: ${targets.missingNodeIds[0] ?? params?.nodeId ?? ''}`);
    }
    const node = targets.nodes[0];
    if (!('exportAsync' in node)) {
        throw new Error(`Node does not support exporting: ${node.id}`);
    }
    const rawScale = typeof params?.scale === 'number' ? params.scale : 1;
    const scale = Math.max(0.1, Math.min(4, rawScale));
    const bytes = await node.exportAsync({
        format: 'PNG',
        constraint: { type: 'SCALE', value: scale },
    });
    const width = (node as any).width;
    const height = (node as any).height;
    return {
        nodeId: node.id,
        nodeName: node.name,
        nodeType: node.type,
        format: 'PNG',
        scale,
        mimeType: 'image/png',
        width: typeof width === 'number' ? Math.round(width * scale) : undefined,
        height: typeof height === 'number' ? Math.round(height * scale) : undefined,
        imageData: customBase64Encode(bytes),
        missingNodeIds: targets.missingNodeIds.length > 0 ? targets.missingNodeIds : undefined,
        coverage: pageLoads.coverage(),
    };
}

export async function getMetadata(params: any) {
    const pageLoads = createPageLoadCoordinator();
    const targets = await resolveTargetNodes(params, pageLoads);
    const maxDepth = typeof params?.maxDepth === 'number' && params.maxDepth >= 0
        ? Math.floor(params.maxDepth)
        : 1;
    const rawMaxNodes = typeof params?.maxNodes === 'number' && params.maxNodes >= 1
        ? Math.floor(params.maxNodes)
        : 500;
    const maxNodes = Math.max(1, Math.min(50000, rawMaxNodes));
    const budget = { visited: 0, truncated: false };

    const describeNode = (node: any, depth: number, includeChildren: boolean): any => {
        const entry: any = {
            id: node.id,
            name: node.name,
            type: node.type,
            depth,
        };
        if (node.type !== 'PAGE' && node.type !== 'DOCUMENT') {
            const bbox = node.absoluteBoundingBox;
            if (bbox && typeof bbox === 'object') {
                entry.x = roundNumber(bbox.x);
                entry.y = roundNumber(bbox.y);
                entry.width = roundNumber(bbox.width);
                entry.height = roundNumber(bbox.height);
            } else {
                if (typeof node.x === 'number') entry.x = roundNumber(node.x);
                if (typeof node.y === 'number') entry.y = roundNumber(node.y);
                if (typeof node.width === 'number') entry.width = roundNumber(node.width);
                if (typeof node.height === 'number') entry.height = roundNumber(node.height);
            }
        }
        let children: any[] = [];
        try {
            if ('children' in node && Array.isArray((node as any).children)) {
                children = (node as any).children;
            }
        } catch { /* unloaded page children */ }
        if (children.length > 0) entry.childCount = children.length;
        if (!includeChildren) return entry;

        if (children.length > 0) {
            const outChildren: any[] = [];
            for (const child of children) {
                if (budget.visited >= maxNodes) {
                    budget.truncated = true;
                    entry.truncated = true;
                    break;
                }
                budget.visited++;
                try {
                    outChildren.push(describeNode(child, depth + 1, depth + 1 < maxDepth));
                } catch (error: any) {
                    outChildren.push({ id: child.id, name: child.name ?? '', type: child.type, error: describeError(error) });
                }
            }
            if (outChildren.length > 0) entry.children = outChildren;
        }
        return entry;
    };

    const nodes: any[] = [];
    for (const node of targets.nodes) {
        if (budget.visited >= maxNodes) {
            budget.truncated = true;
            break;
        }
        budget.visited++;
        const entry = describeNode(node, 0, maxDepth > 0);
        try {
            entry.path = buildPathArray(node);
            if (node.type !== 'DOCUMENT' && maxDepth === 0) {
                entry.descendantCount = countDescendants(node);
            }
        } catch { /* ignore */ }
        nodes.push(entry);
    }

    return {
        nodes,
        truncated: budget.truncated || undefined,
        maxDepth,
        maxNodes,
        missingNodeIds: targets.missingNodeIds.length > 0 ? targets.missingNodeIds : undefined,
        pageFailedNodes: targets.pageFailedNodes.length > 0 ? targets.pageFailedNodes : undefined,
        coverage: pageLoads.coverage(),
    };
}
