import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sendCommandToFigma } from "../bridge/client.js";
import { toolResult, looseOutput } from "./_result.js";

/**
 * figma-mcp-server 定制：viewport_get / viewport_set —— 读取与控制 Figma 插件视口。
 */
export function registerViewportTools(server: McpServer) {
    server.registerTool(
        "viewport_get",
        {
            title: "Get Viewport",
            description: "Read the current Figma viewport: center (page coordinates visible in the middle of the screen), zoom (1 = 100%), and bounds (visible rectangle). Read-only; useful before/after `viewport_set` or `view_navigate`. Note: viewport state is per Figma window and may be cached briefly by the broker read cache.",
            inputSchema: z.object({}),
            outputSchema: looseOutput({
                success: z.boolean().optional(),
                center: z.object({ x: z.number(), y: z.number() }).optional().describe("Viewport center in page coordinates"),
                zoom: z.number().optional().describe("Zoom level (1 = 100%)"),
                bounds: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).optional().describe("Visible viewport rectangle"),
            }),
            annotations: {
                readOnlyHint: true,
                openWorldHint: true
            }
        },
        async (params: any) => {
            const result = await sendCommandToFigma("viewport_get", params);
            return toolResult(result);
        }
    );

    server.registerTool(
        "viewport_set",
        {
            title: "Set Viewport",
            description: "Control the Figma viewport: fit one or more nodes into view (`nodeId`/`nodeIds`, scrolls and zooms to them, switching page if needed), or set the viewport `center` (page coordinates) and/or `zoom` (1 = 100%, 0.01–256). At least one target is required; when nodes are given they are fitted first, then center/zoom are applied. Does not modify the document.",
            inputSchema: z.object({
                nodeId: z.string().optional().describe("Single node ID to fit into view"),
                nodeIds: z.array(z.string()).optional().describe("Multiple node IDs to fit into view"),
                center: z.object({ x: z.number(), y: z.number() }).optional().describe("Viewport center in page coordinates"),
                zoom: z.number().positive().optional().describe("Zoom level (1 = 100%, allowed range 0.01–256)"),
            }),
            outputSchema: looseOutput({
                success: z.boolean().optional(),
                center: z.object({ x: z.number(), y: z.number() }).optional().describe("Viewport center in page coordinates"),
                zoom: z.number().optional().describe("Zoom level (1 = 100%)"),
                bounds: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).optional().describe("Visible viewport rectangle"),
                fitNodeIds: z.array(z.string()).optional().describe("Node IDs that were fitted into view"),
            }),
            annotations: {
                openWorldHint: true
            }
        },
        async (params: any) => {
            const result = await sendCommandToFigma("viewport_set", params);
            return toolResult(result);
        }
    );
}
