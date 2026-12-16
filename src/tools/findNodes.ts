import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sendCommandToFigma } from "../bridge/client.js";
import { toolResult, looseOutput, pageCoverage } from "./_result.js";

const predicateSchema = z.object({
    field: z.string().min(1).describe("Node property path to test, e.g. `type`, `lineHeight.unit`, `minHeight`, `fontName.family`, `layoutMode`"),
    op: z.enum(["eq", "ne", "in", "notIn", "exists", "missing", "gt", "gte", "lt", "lte", "contains", "regex"]).optional().describe("Comparison operator (default `eq`); `exists` matches only when the field is present and not null/undefined, `missing` is its complement; string comparisons `in`/`notIn`/`contains` are case-insensitive"),
    value: z.any().optional().describe("Expected value for the operator (omit for `exists`/`missing`)"),
});

/**
 * figma-mcp-server 定制：find_nodes —— 按属性谓词筛选节点的扁平只读查询工具。
 * 补齐 node_info.filter 只能按 type/layoutMode 过滤的短板。
 */
export function registerFindNodesTool(server: McpServer) {
    server.registerTool(
        "find_nodes",
        {
            title: "Find Nodes by Property",
            description: "Traverse the given node(s) (or the editable scope/current page) and return a FLAT list of nodes matching property predicates — e.g. all TEXT nodes whose `lineHeight.unit` is `PIXELS`, auto-layout frames with `minHeight` set, or nodes with a specific `fontName.family`. Each match carries id/name/type/depth/path/bbox plus optional `properties`. Supports `filter` (same shape as `node_info.filter`: `{ type: [...], layoutMode: [...], <dotted property>: [...] }`), `types`, `properties` selection, `maxDepth`, `maxNodes` traversal budget, `limit`/`offset` paging, and yields during long walks. Combinable predicates are AND by default (`matchAll: false` = OR). Read-only. Prefer this over pulling full `node_info` trees when filtering by property values.",
            inputSchema: z.object({
                nodeId: z.string().optional().describe("Single root node ID to search under"),
                nodeIds: z.array(z.string()).optional().describe("Multiple root node IDs to search under; omit both to search the editable scope/current page"),
                predicates: z.array(predicateSchema).optional().describe("Property predicates (AND by default). Field paths may use dots, e.g. `lineHeight.unit`, `fontName.family`, `fills.0.type`; `figma.mixed` reads as the string `mixed`"),
                matchAll: z.boolean().optional().describe("true (default) = every predicate must match; false = any predicate may match"),
                types: z.array(z.string()).optional().describe("Restrict matches to these node types, e.g. `[\"TEXT\"]`"),
                filter: z.record(z.string(), z.array(z.string())).optional().describe("Shorthand filter, same shape as `node_info.filter`: values within a key are OR, keys are AND. `type` matches node types, `layoutMode` matches auto-layout mode (missing → NONE); any other key matches a dotted node property path (e.g. `lineHeight.unit: [\"PIXELS\"]`). Combined with `types`/`predicates`"),
                properties: z.array(z.string()).optional().describe("Optional property paths to include in each match's `properties` object"),
                maxDepth: z.number().int().min(0).optional().describe("Maximum depth to descend from each root (0 = root only); omit for unlimited"),
                maxNodes: z.number().int().min(1).max(50000).default(5000).describe("Traversal node budget before truncating (default 5000)"),
                limit: z.number().int().min(1).max(5000).default(500).describe("Maximum matches returned per call (default 500); use offset to page"),
                offset: z.number().int().min(0).default(0).describe("Skip this many matches before collecting (default 0)"),
                includeSelf: z.boolean().optional().describe("Include each root node itself when it matches (non-page roots are always considered; default false only affects page/document roots in predicate-less listing)"),
            }),
            outputSchema: looseOutput({
                matches: z.array(z.any()).describe("Flat list of matching nodes: id/name/type/depth/path/bbox (+ optional properties)"),
                totalMatches: z.number().optional().describe("Total matches found during traversal (before limit/offset)"),
                returned: z.number().optional().describe("Number of matches returned in this response"),
                offset: z.number().optional().describe("Offset applied"),
                limit: z.number().optional().describe("Limit applied"),
                maxDepth: z.any().optional().describe("Max depth applied (null = unlimited)"),
                maxNodes: z.number().optional().describe("Traversal budget used"),
                visited: z.number().optional().describe("Nodes visited during traversal"),
                truncated: z.boolean().optional().describe("True when traversal stopped at maxNodes; narrow nodeIds/predicates or raise maxNodes"),
                missingNodeIds: z.array(z.string()).optional().describe("Requested root node IDs that were not found"),
                pageFailedNodes: z.array(z.any()).optional().describe("Nodes whose containing page failed to load"),
                coverage: pageCoverage,
            }),
            annotations: {
                readOnlyHint: true,
                openWorldHint: true
            }
        },
        async (params: any) => {
            const result = await sendCommandToFigma("find_nodes", params);
            return toolResult(result);
        }
    );
}
