import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sendCommandToFigma } from "../bridge/client.js";
import { toolResult, looseOutput } from "./_result.js";

// figma-mcp-server 定制：node_reorder —— 同级 z-order 调整
export function registerReorderTools(server: McpServer) {
    server.registerTool(
        "node_reorder",
        {
            title: "Reorder Node (Z-Order)",
            description: "Change a layer's stacking order within its parent: `front` (topmost), `back` (bottommost), `forward`/`backward` (one step), or `index` (explicit 0-based position among siblings, 0 = back). Only reorders siblings (no reparenting — use `node_insert_child` to move to another parent). Top-level `strictNames: false` skips the nodeName consistency check.",
            inputSchema: z.object({
                nodeId: z.string().describe("ID of the node to reorder"),
                nodeName: z.string().describe("The node's current exact name, passed back verbatim from `node_info`."),
                // figma-mcp-server 定制：false 时跳过节点名一致性校验
                strictNames: z.boolean().optional().describe("false 时跳过 nodeName 一致性校验（节点被改名后脚本仍可用，靠 nodeId 定位）"),
                position: z.enum(["front", "back", "forward", "backward", "index"]).describe("Target position: front/back/forward/backward, or index with the explicit `index`"),
                index: z.number().int().min(0).optional().describe("Required for position='index': 0-based sibling index (0 = bottommost/back, last = topmost/front)"),
            }),
            outputSchema: looseOutput({
                success: z.boolean().optional().describe("Whether the reorder succeeded"),
                id: z.string().optional().describe("Node ID"),
                name: z.string().optional().describe("Node name"),
                type: z.string().optional().describe("Node type"),
                parentId: z.string().optional().describe("Parent container ID"),
                previousIndex: z.number().optional().describe("Index before the operation"),
                index: z.number().optional().describe("Resulting 0-based index"),
                childCount: z.number().optional().describe("Number of siblings in the parent"),
                changed: z.boolean().optional().describe("False when the node was already at the target position"),
            }),
            annotations: {
                idempotentHint: true,
                openWorldHint: true
            }
        },
        async (params: any) => {
            const result = await sendCommandToFigma("node_reorder", params);
            return toolResult(result);
        }
    );
}
