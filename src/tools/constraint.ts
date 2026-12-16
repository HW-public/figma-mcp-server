import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sendCommandToFigma } from "../bridge/client.js";
import { toolResult, looseOutput } from "./_result.js";

// figma-mcp-server 定制：node_set_constraints —— 非自动布局子节点的经典布局约束
export function registerConstraintTools(server: McpServer) {
    server.registerTool(
        "node_set_constraints",
        {
            title: "Set Node Constraints",
            description: "Set classic Figma layout constraints (`horizontal` and/or `vertical`: MIN, CENTER, MAX, STRETCH, SCALE) on a non-auto-layout child layer so it responds to parent frame resizing (e.g. left/right/top/bottom/scale pinning). MIN = left/top, CENTER = center, MAX = right/bottom, STRETCH = both edges, SCALE = proportional scaling. Only one of the two axes needs to be supplied; the other keeps its current value. Rejected on direct children of auto-layout frames (use `node_set_auto_layout` with layoutAlign/layoutGrow/layoutPositioning there) and on groups/boolean operations. Top-level `strictNames: false` skips the nodeName consistency check.",
            inputSchema: z.object({
                nodeId: z.string().describe("ID of the layer to set constraints on"),
                nodeName: z.string().describe("The node's current exact name, passed back verbatim from `node_info`."),
                // figma-mcp-server 定制：false 时跳过节点名一致性校验
                strictNames: z.boolean().optional().describe("false 时跳过 nodeName 一致性校验（节点被改名后脚本仍可用，靠 nodeId 定位）"),
                horizontal: z.enum(["MIN", "CENTER", "MAX", "STRETCH", "SCALE"]).optional().describe("Horizontal constraint (MIN=left, CENTER=center, MAX=right, STRETCH=left+right, SCALE=proportional)"),
                vertical: z.enum(["MIN", "CENTER", "MAX", "STRETCH", "SCALE"]).optional().describe("Vertical constraint (MIN=top, CENTER=center, MAX=bottom, STRETCH=top+bottom, SCALE=proportional)"),
            }),
            outputSchema: looseOutput({
                success: z.boolean().optional().describe("Whether the constraints were applied"),
                id: z.string().optional().describe("ID of the modified node"),
                name: z.string().optional().describe("Name of the modified node"),
                type: z.string().optional().describe("Node type"),
                constraints: z.object({ horizontal: z.string(), vertical: z.string() }).optional().describe("Resulting constraints"),
            }),
            annotations: {
                idempotentHint: true,
                openWorldHint: true
            }
        },
        async (params: any) => {
            const result = await sendCommandToFigma("node_set_constraints", params);
            return toolResult(result);
        }
    );
}
