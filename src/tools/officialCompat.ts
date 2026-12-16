import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sendCommandToFigma } from "../bridge/client.js";
import { toolResult, looseOutput, pageCoverage } from "./_result.js";

/**
 * figma-mcp-server 定制：对齐官方 Figma MCP 的三个只读工具。
 * - get_variable_defs：聚合选中节点绑定的变量定义（设计 token）
 * - get_screenshot：节点 PNG 截图
 * - get_metadata：轻量结构大纲，适合大图导航
 */
export function registerOfficialCompatTools(server: McpServer) {
    server.registerTool(
        "get_variable_defs",
        {
            title: "Get Variable Definitions",
            description: "Return variable (design token) definitions bound to the given node(s) or the editable scope/current page: names, values per mode with alias resolution, collection, scopes, and where each variable is bound. Read-only. Pass `nodeId` or `nodeIds`; omit both to use the editable scope root or current page.",
            inputSchema: z.object({
                nodeId: z.string().optional().describe("Single node ID to collect bound variable definitions for"),
                nodeIds: z.array(z.string()).optional().describe("Multiple node IDs to collect bound variable definitions for"),
            }),
            outputSchema: looseOutput({
                variables: z.array(z.any()).describe("Bound variable definitions with per-mode raw/resolved values and binding locations"),
                missingNodeIds: z.array(z.string()).optional().describe("Requested node IDs that were not found"),
                missingVariableIds: z.array(z.string()).optional().describe("Referenced variable IDs that could not be resolved"),
                pageFailedNodes: z.array(z.any()).optional().describe("Nodes whose containing page failed to load"),
                coverage: pageCoverage,
            }),
            annotations: {
                readOnlyHint: true,
                openWorldHint: true
            }
        },
        async (params: any) => {
            const result = await sendCommandToFigma("get_variable_defs", params);
            return toolResult(result);
        }
    );

    server.registerTool(
        "get_screenshot",
        {
            title: "Get Screenshot",
            description: "Render a node (or the current page) to a PNG screenshot at a given scale and return it as an image content block plus base64 `imageData`. Read-only; useful for visual verification alongside code generation. Pass `nodeId`; omit to capture the current page.",
            inputSchema: z.object({
                nodeId: z.string().optional().describe("Node ID to capture; defaults to the current page"),
                scale: z.number().min(0.1).max(4).default(1).describe("Screenshot scale between 0.1 and 4.0 (default 1)"),
                filePath: z.string().optional().describe("绝对路径，如 C:\\imgs\\shot.png——指定后图片存盘，只回 {filePath,bytes} 不进上下文（省 token）"),
            }),
            outputSchema: looseOutput({
                nodeId: z.string().optional().describe("Captured node ID"),
                nodeName: z.string().optional().describe("Captured node name"),
                nodeType: z.string().optional().describe("Captured node type"),
                format: z.string().optional().describe("Image format (PNG)"),
                scale: z.number().optional().describe("Scale used"),
                mimeType: z.string().optional().describe("MIME type (image/png)"),
                width: z.number().optional().describe("Output width in pixels"),
                height: z.number().optional().describe("Output height in pixels"),
                imageData: z.string().optional().describe("Base64-encoded PNG data"),
            }),
            annotations: {
                readOnlyHint: true,
                openWorldHint: true
            }
        },
        async (params: any) => {
            const result = await sendCommandToFigma("get_screenshot", params);
            return toolResult(result);
        }
    );

    server.registerTool(
        "get_metadata",
        {
            title: "Get Structure Metadata",
            description: "Return a lightweight structural outline (id, name, type, depth, bounding box, childCount, path) of the given node(s) or the editable scope/current page. Use it to navigate large designs before requesting expensive detail (`node_info` / `get_design_context`). Read-only.",
            inputSchema: z.object({
                nodeId: z.string().optional().describe("Single node ID to outline"),
                nodeIds: z.array(z.string()).optional().describe("Multiple node IDs to outline"),
                maxDepth: z.number().int().min(0).default(1).describe("Depth to descend (0 = node only, 1 = node + direct children; default 1)"),
                maxNodes: z.number().int().min(1).max(50000).default(500).describe("Traversal budget before truncating (default 500)"),
            }),
            outputSchema: looseOutput({
                nodes: z.array(z.any()).describe("Lightweight node entries with bounding boxes and optional children"),
                truncated: z.boolean().optional().describe("True when traversal stopped at maxNodes"),
                maxDepth: z.number().optional().describe("Depth used"),
                maxNodes: z.number().optional().describe("Node budget used"),
                missingNodeIds: z.array(z.string()).optional().describe("Requested node IDs that were not found"),
                pageFailedNodes: z.array(z.any()).optional().describe("Nodes whose containing page failed to load"),
                coverage: pageCoverage,
            }),
            annotations: {
                readOnlyHint: true,
                openWorldHint: true
            }
        },
        async (params: any) => {
            const result = await sendCommandToFigma("get_metadata", params);
            return toolResult(result);
        }
    );
}
