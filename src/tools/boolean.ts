import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sendCommandToFigma } from "../bridge/client.js";
import { toolResult, looseOutput } from "./_result.js";

// figma-mcp-server 定制：node_boolean_op —— 同级节点布尔运算
export function registerBooleanTools(server: McpServer) {
    server.registerTool(
        "node_boolean_op",
        {
            title: "Boolean Operation",
            description: "Combine two or more sibling nodes with a Figma boolean operation: `UNION` (merge), `SUBTRACT` (first node minus the rest), `INTERSECT` (overlap), or `EXCLUDE` (XOR). Nodes must share the same parent unless `parentId` is given. The operation creates a new BOOLEAN_OPERATION node in place of the inputs (inputs are nested inside it, non-destructively — you can still inspect its children).",
            inputSchema: z.object({
                nodes: z.array(z.object({
                    nodeId: z.string().describe("ID of a node to combine"),
                    nodeName: z.string().describe("The node's current exact name, passed back verbatim from `node_info`."),
                })).min(2).describe("Nodes to combine (ordering matters for SUBTRACT: first = base, rest = cutters)"),
                operation: z.enum(["UNION", "SUBTRACT", "INTERSECT", "EXCLUDE"]).describe("Boolean operation to apply"),
                name: z.string().optional().describe("Optional name for the resulting BOOLEAN_OPERATION node"),
                parentId: z.string().optional().describe("Optional explicit parent container ID for the result (defaults to the nodes' shared parent)"),
                parentNodeName: z.string().optional().describe("Required when parentId is given: the parent's current exact name"),
                index: z.number().int().min(0).optional().describe("Optional insertion index inside the parent"),
                strictNames: z.boolean().optional().describe("false 时跳过 nodeName 一致性校验（节点被改名后脚本仍可用，靠 nodeId 定位）"),
            }),
            outputSchema: looseOutput({
                id: z.string().describe("ID of the resulting BOOLEAN_OPERATION node"),
                name: z.string().describe("Name of the resulting node"),
                type: z.string().describe("Node type (BOOLEAN_OPERATION)"),
                operation: z.string().optional().describe("Operation applied"),
                parentId: z.string().nullable().optional().describe("Parent container ID"),
                childCount: z.number().optional().describe("Number of operands nested inside"),
            }),
            annotations: {
                openWorldHint: true
            }
        },
        async (params: any) => {
            const result = await sendCommandToFigma("node_boolean_op", params);
            return toolResult(result);
        }
    );
}
