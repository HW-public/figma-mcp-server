import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sendCommandToFigma } from "../bridge/client.js";
import { toolResult, looseOutput } from "./_result.js";

// figma-mcp-server 定制：node_set_properties —— 杂项节点属性（透明度/混合模式/裁剪/遮罩/圆角平滑）
export function registerPropertyTools(server: McpServer) {
    server.registerTool(
        "node_set_properties",
        {
            title: "Set Node Properties",
            description: "Set miscellaneous layer properties in one call: `opacity` (0–1), `blendMode` (NORMAL, MULTIPLY, SCREEN, OVERLAY, …), `clipsContent` (frames/components), `isMask` (mask layers), `cornerSmoothing` (0–1, iOS-style squircle). Properties are validated for support on the node type before any mutation. Top-level `strictNames: false` skips the nodeName consistency check.",
            inputSchema: z.object({
                nodeId: z.string().describe("ID of the node to modify"),
                nodeName: z.string().describe("The node's current exact name, passed back verbatim from `node_info`."),
                // figma-mcp-server 定制：false 时跳过节点名一致性校验
                strictNames: z.boolean().optional().describe("false 时跳过 nodeName 一致性校验（节点被改名后脚本仍可用，靠 nodeId 定位）"),
                opacity: z.number().min(0).max(1).optional().describe("Layer opacity, 0–1 (e.g. 0.5 = 50%)"),
                blendMode: z.enum(["PASS_THROUGH", "NORMAL", "DARKEN", "MULTIPLY", "LINEAR_BURN", "COLOR_BURN", "LIGHTEN", "SCREEN", "LINEAR_DODGE", "COLOR_DODGE", "OVERLAY", "SOFT_LIGHT", "HARD_LIGHT", "DIFFERENCE", "EXCLUSION", "HUE", "SATURATION", "COLOR", "LUMINOSITY"]).optional().describe("Layer blend mode"),
                clipsContent: z.boolean().optional().describe("Whether a frame/component clips its content to bounds"),
                isMask: z.boolean().optional().describe("Whether the layer acts as a mask"),
                cornerSmoothing: z.number().min(0).max(1).optional().describe("Corner smoothing 0–1 (0 = standard rounded corners)"),
            }),
            outputSchema: looseOutput({
                success: z.boolean().optional().describe("Whether the properties were applied"),
                id: z.string().optional().describe("Node ID"),
                name: z.string().optional().describe("Node name"),
                type: z.string().optional().describe("Node type"),
                applied: z.array(z.string()).optional().describe("Property names applied"),
                opacity: z.number().optional().describe("Resulting opacity"),
                blendMode: z.string().optional().describe("Resulting blend mode"),
                clipsContent: z.boolean().optional().describe("Resulting clipsContent"),
                isMask: z.boolean().optional().describe("Resulting isMask"),
                cornerSmoothing: z.number().optional().describe("Resulting cornerSmoothing"),
            }),
            annotations: {
                idempotentHint: true,
                openWorldHint: true
            }
        },
        async (params: any) => {
            const result = await sendCommandToFigma("node_set_properties", params);
            return toolResult(result);
        }
    );
}
