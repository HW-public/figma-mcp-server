/**
 * Node state handlers for Figma plugin
 * Handles batch visibility and lock changes on scene nodes
 */

import { yieldToEventLoop } from '../utils/helpers.js';
import { batchEnvelope } from '../utils/batchResult.js';
import { describeError } from '../utils/errors.js';

/**
 * figma-mcp-server 定制：node_set_visibility —— 批量设置场景节点的 visible / locked。
 * 每个条目独立处理（单条失败不中止整批，不跳过后续条目），逐条返回 success/failed 行。
 *
 * @param {Object} params - Parameters object
 * @param {Array} params.nodes - Array of { nodeId, nodeName?, visible?, locked? }
 * @returns {Promise<Object>} Shared batch envelope plus per-node results
 */
export async function setNodeVisibility(params: any) {
    const nodes = params && params.nodes;
    if (!nodes || !Array.isArray(nodes)) {
        throw new Error("Missing or invalid nodes parameter");
    }

    const results: any[] = [];
    let succeeded = 0;
    let failed = 0;

    for (let i = 0; i < nodes.length; i++) {
        const item: any = nodes[i] || {};
        const nodeId = typeof item.nodeId === "string" && item.nodeId.length > 0
            ? item.nodeId
            : "unknown";

        if (nodeId === "unknown") {
            failed++;
            results.push({
                nodeId,
                status: "failed",
                success: false,
                error: "Missing nodeId in nodes entry",
            });
            if ((i + 1) % 25 === 0) {
                await yieldToEventLoop();
            }
            continue;
        }

        const wantsVisible = item.visible !== undefined;
        const wantsLocked = item.locked !== undefined;
        if (!wantsVisible && !wantsLocked) {
            failed++;
            results.push({
                nodeId,
                status: "failed",
                success: false,
                error: "Each item must specify at least one of visible or locked",
            });
            if ((i + 1) % 25 === 0) {
                await yieldToEventLoop();
            }
            continue;
        }

        try {
            const node = await figma.getNodeByIdAsync(nodeId);
            if (!node) {
                failed++;
                results.push({
                    nodeId,
                    status: "failed",
                    success: false,
                    error: `Node not found: ${nodeId}`,
                });
            } else {
                // Validate support for every requested property before mutating
                // so a failed item never leaves a partial state change behind.
                let unsupportedError = "";
                if (wantsVisible && !("visible" in node)) {
                    unsupportedError = `Node type ${node.type} does not support 'visible'`;
                } else if (wantsLocked && !("locked" in node)) {
                    unsupportedError = `Node type ${node.type} does not support 'locked'`;
                }

                if (unsupportedError) {
                    failed++;
                    results.push({
                        nodeId,
                        nodeName: node.name,
                        type: node.type,
                        status: "failed",
                        success: false,
                        error: unsupportedError,
                    });
                } else {
                    const anyNode = node as any;
                    if (wantsVisible) anyNode.visible = !!item.visible;
                    if (wantsLocked) anyNode.locked = !!item.locked;

                    const row: any = {
                        nodeId,
                        nodeName: node.name,
                        type: node.type,
                        status: "success",
                        success: true,
                    };
                    if (wantsVisible) row.visible = anyNode.visible;
                    if (wantsLocked) row.locked = anyNode.locked;
                    results.push(row);
                    succeeded++;
                }
            }
        } catch (error: any) {
            failed++;
            results.push({
                nodeId,
                status: "failed",
                success: false,
                error: describeError(error),
            });
        }

        if ((i + 1) % 25 === 0) {
            await yieldToEventLoop();
        }
    }

    return Object.assign(batchEnvelope(nodes.length, succeeded, failed, 0), {
        results,
    });
}
