import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sendCommandToFigma } from "../bridge/client.js";
import { toolResult, looseOutput } from "./_result.js";

// figma-mcp-server 定制：selection_get —— 读取当前页选中节点
export function registerSelectionTools(server: McpServer) {
    server.registerTool(
        "selection_get",
        {
            title: "Get Selection",
            description: "Read the user's current selection on the active Figma page: pageId/pageName plus id/name/type/bounding box for each selected node. Read-only and zero-mutation — ideal for 'apply this change to what I have selected' workflows without asking the user to copy node IDs. If count is 0, ask the user to select a layer in Figma or pass explicit nodeIds. Note: selection state may be cached briefly (default 1.5s) by the broker read cache.",
            inputSchema: z.object({}),
            outputSchema: looseOutput({
                success: z.boolean().optional(),
                pageId: z.string().optional().describe("Active page ID"),
                pageName: z.string().optional().describe("Active page name"),
                count: z.number().optional().describe("Number of selected nodes"),
                nodes: z.array(z.object({
                    id: z.string(),
                    name: z.string(),
                    type: z.string(),
                    bbox: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).optional().describe("Absolute bounding box"),
                })).optional().describe("Selected nodes in selection order"),
            }),
            annotations: {
                readOnlyHint: true,
                openWorldHint: true
            }
        },
        async (params: any) => {
            const result = await sendCommandToFigma("selection_get", params);
            return toolResult(result);
        }
    );
}
