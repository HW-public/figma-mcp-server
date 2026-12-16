/**
 * figma-mcp-server 定制：viewport_get / viewport_set —— 读写 Figma 视口。
 *
 * viewport_get 只读返回 center / zoom / bounds（bounds 在不可读时省略）；
 * viewport_set 可将一个或多个节点滚动缩放到视野内（必要时先切换到节点所在页面），
 * 也可直接设置 center 和/或 zoom。仅改变插件视口，不修改文档内容。
 */

import { getContainingPageNode } from '../utils/nodeUtils.js';

function round3(value: number): number {
    return Math.round(value * 1000) / 1000;
}

/**
 * 读取当前视口快照，数值四舍五入到 3 位小数。
 * bounds 读取失败（或运行环境不提供）时省略该字段。
 */
export function snapshotViewport(): {
    center: { x: number; y: number };
    zoom: number;
    bounds?: { x: number; y: number; width: number; height: number };
} {
    const viewport = figma.viewport;
    const snapshot: any = {
        center: {
            x: round3(viewport.center.x),
            y: round3(viewport.center.y),
        },
        zoom: round3(viewport.zoom),
    };
    try {
        const bounds = viewport.bounds;
        if (bounds && typeof bounds === 'object') {
            snapshot.bounds = {
                x: round3(bounds.x),
                y: round3(bounds.y),
                width: round3(bounds.width),
                height: round3(bounds.height),
            };
        }
    } catch {
        // bounds 在当前运行环境不可读时省略该字段
    }
    return snapshot;
}

/**
 * 读取当前 Figma 视口（只读）。
 */
export async function getViewport(_params?: any) {
    return Object.assign({ success: true }, snapshotViewport());
}

/**
 * 控制 Figma 视口：将节点滚动缩放到视野内，和/或设置 center / zoom。
 * 顺序：节点 fit -> center -> zoom。
 * @param {Object} params - Parameters object
 * @param {string} [params.nodeId] - Single node ID to fit into view
 * @param {string[]} [params.nodeIds] - Multiple node IDs to fit into view
 * @param {{x: number, y: number}} [params.center] - Viewport center in page coordinates
 * @param {number} [params.zoom] - Zoom level (1 = 100%, 0.01..256)
 * @returns {Promise<Object>} Viewport snapshot after the change plus fitNodeIds when nodes were fitted
 */
export async function setViewport(params: any) {
    const { nodeId, nodeIds, center, zoom } = params || {};

    const hasNodeId = typeof nodeId === 'string' && nodeId.trim().length > 0;
    const hasNodeIds = Array.isArray(nodeIds) && nodeIds.length > 0;
    const hasCenter = center !== undefined && center !== null;
    const hasZoom = zoom !== undefined && zoom !== null;

    if (!hasNodeId && !hasNodeIds && !hasCenter && !hasZoom) {
        throw new Error("Missing viewport target: provide nodeId/nodeIds or center/zoom");
    }

    // Validate center / zoom before mutating the viewport so an invalid call
    // never leaves a half-applied state behind.
    let targetCenter: { x: number; y: number } | null = null;
    if (hasCenter) {
        if (typeof center !== 'object'
            || Array.isArray(center)
            || typeof center.x !== 'number'
            || !isFinite(center.x)
            || typeof center.y !== 'number'
            || !isFinite(center.y)) {
            throw new Error("Invalid center: expected { x, y } numbers");
        }
        targetCenter = { x: center.x, y: center.y };
    }

    let targetZoom: number | null = null;
    if (hasZoom) {
        if (typeof zoom !== 'number' || !isFinite(zoom) || zoom <= 0) {
            throw new Error("Invalid zoom value: must be a positive number");
        }
        if (zoom < 0.01 || zoom > 256) {
            throw new Error("Invalid zoom value: must be between 0.01 and 256");
        }
        targetZoom = zoom;
    }

    // Collect target node IDs: single nodeId first, then nodeIds; dedupe by id
    // preserving order.
    const requestedIds: string[] = [];
    const collectId = (raw: any) => {
        if (typeof raw !== 'string') return;
        const id = raw.trim();
        if (id.length === 0 || requestedIds.indexOf(id) !== -1) return;
        requestedIds.push(id);
    };
    if (hasNodeId) collectId(nodeId);
    if (Array.isArray(nodeIds)) {
        for (const raw of nodeIds) collectId(raw);
    }

    const resolvedNodes: BaseNode[] = [];
    for (const id of requestedIds) {
        const node = await figma.getNodeByIdAsync(id);
        if (!node) {
            throw new Error(`Node not found with ID: ${id}`);
        }
        if (node.type === 'PAGE' || node.type === 'DOCUMENT') {
            throw new Error(`Cannot fit node type ${node.type} into view; provide scene nodes`);
        }
        resolvedNodes.push(node);
    }

    let fitNodeIds: string[] | undefined;
    if (resolvedNodes.length > 0) {
        // scrollAndZoomIntoView 只接受同一页面的节点；跨页时先明确拒绝，避免逐页切换后传入旧页节点
        const pages: PageNode[] = [];
        for (const node of resolvedNodes) {
            const page = getContainingPageNode(node) as PageNode | null;
            if (page && !pages.some((p) => p.id === page.id)) pages.push(page);
        }
        if (pages.length > 1) {
            throw new Error("Cannot fit nodes from multiple pages in one viewport_set call; group nodeIds by page");
        }
        if (pages.length === 1 && pages[0].id !== figma.currentPage.id) {
            await figma.setCurrentPageAsync(pages[0]);
        }
        figma.viewport.scrollAndZoomIntoView(resolvedNodes);
        fitNodeIds = resolvedNodes.map((node) => node.id);
    }

    if (targetCenter) {
        figma.viewport.center = { x: targetCenter.x, y: targetCenter.y };
    }
    if (targetZoom !== null) {
        figma.viewport.zoom = targetZoom;
    }

    const result: any = Object.assign({ success: true }, snapshotViewport());
    if (fitNodeIds) {
        result.fitNodeIds = fitNodeIds;
    }
    return result;
}
