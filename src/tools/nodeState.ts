import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sendCommandToFigma } from "../bridge/client.js";
import { toolResult, looseOutput, batchResults } from "./_result.js";
import { noDuplicateTargets } from "./_batch.js";

// figma-mcp-server 定制：node_set_visibility —— 批量设置场景节点 visible/locked。
export function registerNodeStateTools(server: McpServer) {
    // Set Node Visibility & Lock Tool
    server.registerTool(
        "node_set_visibility",
        {
            title: "Set Node Visibility & Lock",
            description: "Batch set visible and/or locked on one or more scene nodes in a single call (show/hide layers, lock/unlock layers). Preflight validation (missing nodes, editable scope, nodeName mismatch, locked nodes/ancestors) rejects the whole call before any mutation; once validated, each target is applied independently and a runtime failure is reported in `results` without aborting the rest of the batch. Returns the shared batch envelope (success, status, requestedCount, succeededCount, failedCount, skippedCount) plus one result row per input, in input order. If the status is 'partial_success', report the failed items to the user and retry them.",
            inputSchema: z.object({
                // figma-mcp-server 定制
                strictNames: z.boolean().optional().describe("false 时跳过 nodeName 一致性校验（节点被改名后脚本仍可用，靠 nodeId 定位）"),
                nodes: z
                    .array(
                        z.object({
                            nodeId: z.string().describe("ID of the target node"),
                            nodeName: z.string().describe("The node's current exact name, passed back verbatim from `node_info`."),
                            visible: z.boolean().optional().describe("true = show layer, false = hide layer"),
                            locked: z.boolean().optional().describe("true = lock layer, false = unlock layer"),
                        })
                    )
                    .min(1)
                    .superRefine(noDuplicateTargets)
                    .superRefine((items, ctx) => {
                        items.forEach((it, i) => {
                            if (it.visible === undefined && it.locked === undefined) {
                                ctx.addIssue({
                                    code: z.ZodIssueCode.custom,
                                    path: [i],
                                    message: "Each item must specify at least one of visible or locked",
                                });
                            }
                        });
                    })
                    .describe("Array of target nodes with visibility/lock changes"),
            }),
            outputSchema: looseOutput({
                success: z.boolean().describe("Whether all nodes were updated successfully"),
                status: z.enum(["success", "partial_success", "failed"]).describe("Overall status of the batch operation"),
                requestedCount: z.number().describe("Number of requested nodes"),
                succeededCount: z.number().describe("Number of succeeded nodes"),
                failedCount: z.number().describe("Number of failed nodes"),
                skippedCount: z.number().describe("Number of skipped nodes (always 0 for this tool)"),
                results: batchResults("Results per target node (one row per input, in input order)"),
            }),
            annotations: {
                idempotentHint: true,
                openWorldHint: true
            }
        },
        async (params: any) => {
            const result = await sendCommandToFigma("node_set_visibility", params);
            return toolResult(result);
        }
    );
}
