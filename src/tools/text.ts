import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sendCommandToFigma } from "../bridge/client.js";
import { toolResult, looseOutput, batchResults, pageCoverage } from "./_result.js";
import { noDuplicateTargets } from "./_batch.js";

export function registerTextTools(server: McpServer) {
    // 1. Set Text Contents Tool
    server.registerTool(
        "text_set_content",
        {
            title: "Set Text Contents",
            description: "Set the text of one or more text nodes in a single batched, per-item-validated call. If the status is 'partial_success', treat it as an incomplete operation, report the failed and skipped items to the user, and retry every non-success item (both failed and skipped).",
            inputSchema: z.object({
                // figma-mcp-server 定制
                strictNames: z.boolean().optional().describe("false 时跳过 nodeName 一致性校验（节点被改名后脚本仍可用，靠 nodeId 定位）"),
                text: z
                    .array(
                        z.object({
                            nodeId: z.string().describe("ID of the text node"),
                            nodeName: z.string().describe("The node's current exact name, passed back verbatim from `node_info`."),
                            characters: z.string().describe("New text content"),
                        })
                    )
                    .min(1)
                    .superRefine(noDuplicateTargets)
                    .describe("Array of text objects"),
            }),
            outputSchema: looseOutput({
                success: z.boolean().describe("Whether all replacements succeeded"),
                status: z.enum(["success", "partial_success", "failed"]).describe("Overall status of the batch operation"),
                requestedCount: z.number().describe("Number of requested text replacements"),
                succeededCount: z.number().describe("Number of succeeded text replacements"),
                failedCount: z.number().describe("Number of failed text replacements"),
                skippedCount: z.number().describe("Number of skipped text replacements"),
                results: batchResults(),
            }),
            annotations: {
                idempotentHint: true,
                openWorldHint: true
            }
        },
        async ({ text }: any) => {
            const result = await sendCommandToFigma("text_set_content", { text });
            return toolResult(result);
        }
    );

    // 2. Set Text Style Tool
    server.registerTool(
        "text_set_style",
        {
            title: "Set Text Style",
            description: "Set any combination of typography properties (font, size, weight, spacing, decoration, …) on a text node.",
            inputSchema: z.object({
                // figma-mcp-server 定制
                strictNames: z.boolean().optional().describe("false 时跳过 nodeName 一致性校验（节点被改名后脚本仍可用，靠 nodeId 定位）"),
                nodeId: z.string().describe("The ID of the text node to modify"),
                nodeName: z.string().describe("The node's current exact name, passed back verbatim from `node_info`."),
                // figma-mcp-server 定制：与 style_manage 对齐
                fontSize: z.number().positive().optional().describe("Font size"),
                fontName: z
                    .object({
                        family: z.string().describe("Font family name"),
                        style: z.string().describe("Font style name (e.g. Regular, Bold)"),
                    })
                    .optional()
                    .describe("Font family and style"),
                lineHeight: z
                    .union([
                        z.object({
                            unit: z.literal("AUTO").describe("Auto line height"),
                        }),
                        z.object({
                            value: z.number().describe("Line height value"),
                            unit: z.enum(["PIXELS", "PERCENT"]).describe("Line height unit"),
                        })
                    ])
                    .optional()
                    .describe("Line height settings"),
                letterSpacing: z
                    .object({
                        value: z.number().describe("Letter spacing value"),
                        unit: z.enum(["PIXELS", "PERCENT"]).describe("Letter spacing unit"),
                    })
                    .optional()
                    .describe("Letter spacing settings"),
                paragraphIndent: z.number().optional().describe("Paragraph indent in pixels"),
                paragraphSpacing: z.number().optional().describe("Paragraph spacing in pixels"),
                textCase: z
                    .enum(["ORIGINAL", "UPPER", "LOWER", "TITLE", "SMALL_CAPS", "SMALL_CAPS_FORCED"])
                    .optional()
                    .describe("Case transformation on the text"),
                textDecoration: z
                    .enum(["NONE", "UNDERLINE", "STRIKETHROUGH"])
                    .optional()
                    .describe("Text decoration"),
                textAlignHorizontal: z
                    .enum(["LEFT", "CENTER", "RIGHT", "JUSTIFIED"])
                    .optional()
                    .describe("Horizontal text alignment"),
                textAlignVertical: z
                    .enum(["TOP", "CENTER", "BOTTOM"])
                    .optional()
                    .describe("Vertical text alignment"),
            }),
            outputSchema: looseOutput({
                // figma-mcp-server 定制：handler 不返回 success，插件侧恒补 true
                success: z.boolean().optional().describe("Always true (the plugin handler never returns it; it is filled in as true on success)"),
                name: z.string().optional().describe("Name of the modified node"),
            }),
            annotations: {
                idempotentHint: true,
                openWorldHint: true
            }
        },
        async (params: any) => {
            const result = await sendCommandToFigma("text_set_style", params);
            return toolResult(result);
        }
    );

    // 3. Replace Text Tool
    // figma-mcp-server 定制：text_replace —— 跨 TEXT 节点的文档/范围级查找替换
    server.registerTool(
        "text_replace",
        {
            title: "Replace Text",
            description: "Find and replace across all TEXT nodes under the given roots (or the editable scope/current page when omitted). Supports literal substring search (default) or regex (`regex: true`), case-insensitive matching (`caseSensitive: false`), replace-all or first-only per node (`all: false`), a traversal budget (`maxNodes`, default 5000) with `truncated` flag, and `dryRun: true` to preview without mutating. Locked nodes and nodes outside the editable scope are reported as skipped rows; per-node failures carry partialMutation disclosure when the font was changed before a failed assignment. Returns per-node rows plus scannedTextNodes/matchedNodes/totalReplacements. Only operates on TEXT nodes; for known node IDs and exact content use `text_set_content` instead.",
            inputSchema: z.object({
                find: z.string().min(1).describe("Literal text (or regex pattern when regex=true) to search for"),
                replace: z.string().describe("Replacement text (may be empty to delete matches)"),
                regex: z.boolean().optional().describe("Treat `find` as a JavaScript regular expression (default false = literal)"),
                caseSensitive: z.boolean().optional().describe("Case-sensitive matching (default true)"),
                all: z.boolean().optional().describe("Replace all occurrences in each node (default true); false replaces only the first match per node"),
                nodeId: z.string().optional().describe("Single root node ID to search under"),
                nodeIds: z.array(z.string()).optional().describe("Multiple root node IDs to search under; omit both nodeId/nodeIds to search the editable scope/current page"),
                maxNodes: z.number().int().min(1).max(50000).default(5000).describe("Traversal node budget before truncating (default 5000)"),
                dryRun: z.boolean().optional().describe("true = only report matches and would-be results without modifying the document"),
            }),
            outputSchema: looseOutput({
                success: z.boolean().describe("Whether all matched nodes succeeded (or would succeed in dryRun)"),
                status: z.enum(["success", "partial_success", "failed"]).describe("Overall status of the batch operation"),
                requestedCount: z.number().describe("Number of matched nodes processed"),
                succeededCount: z.number().describe("Number of nodes successfully updated (or would be in dryRun)"),
                failedCount: z.number().describe("Number of nodes that failed"),
                skippedCount: z.number().describe("Number of matched nodes skipped (locked/outside scope)"),
                results: batchResults("Results per matched text node, in traversal order"),
                scannedTextNodes: z.number().optional().describe("Number of TEXT nodes visited"),
                matchedNodes: z.number().optional().describe("Number of TEXT nodes whose text changed (or would change)"),
                totalReplacements: z.number().optional().describe("Total replacements made (or would be made)"),
                dryRun: z.boolean().optional(),
                truncated: z.boolean().optional().describe("True when traversal stopped at maxNodes"),
                missingNodeIds: z.array(z.string()).optional(),
                pageFailedNodes: z.array(z.any()).optional(),
                coverage: pageCoverage,
            }),
            annotations: {
                openWorldHint: true
            }
        },
        async (params: any) => {
            const result = await sendCommandToFigma("text_replace", params);
            return toolResult(result);
        }
    );

    // 4. Set Text Range Style Tool
    // figma-mcp-server 定制：text_set_range_style —— 子串/显式区间的局部富文本样式
    server.registerTool(
        "text_set_range_style",
        {
            title: "Set Text Range Style",
            description: "Apply rich-text styling to a substring of a TEXT node instead of the whole node: target by explicit UTF-16 character `ranges` (`[{start, end}]`) or by literal `find` text (`caseSensitive`, `all: false` for first match only). Supports partial `fontName` (family + style), `fontSize`, solid `color` ({r,g,b,a}), `textDecoration`, `textCase`, `letterSpacing`, `lineHeight`, and `hyperlink` (string URL, or null to clear). Automatically loads existing and target fonts before editing. Use `text_set_style` for whole-node typography; for `find` search-and-replace of content use `text_replace`.",
            inputSchema: z.object({
                nodeId: z.string().describe("The ID of the text node to modify"),
                nodeName: z.string().describe("The node's current exact name, passed back verbatim from `node_info`."),
                // figma-mcp-server 定制
                strictNames: z.boolean().optional().describe("false 时跳过 nodeName 一致性校验（节点被改名后脚本仍可用，靠 nodeId 定位）"),
                ranges: z.array(z.object({
                    start: z.number().int().min(0).describe("Start character index (0-based, inclusive)"),
                    end: z.number().int().min(1).describe("End character index (0-based, exclusive)"),
                })).min(1).optional().describe("Explicit UTF-16 character ranges; mutually exclusive with find"),
                find: z.string().min(1).optional().describe("Literal substring to style; mutually exclusive with ranges"),
                caseSensitive: z.boolean().optional().describe("For find mode: case-sensitive matching (default true)"),
                all: z.boolean().optional().describe("For find mode: style all occurrences (default true); false = first only"),
                fontName: z.object({
                    family: z.string().describe("Font family name"),
                    style: z.string().describe("Font style name (e.g. Bold, Italic)"),
                }).optional().describe("Target font family and style"),
                fontSize: z.number().positive().optional().describe("Target font size"),
                color: z.object({
                    r: z.number().min(0).max(1).describe("Red channel (0-1)"),
                    g: z.number().min(0).max(1).describe("Green channel (0-1)"),
                    b: z.number().min(0).max(1).describe("Blue channel (0-1)"),
                    a: z.number().min(0).max(1).optional().describe("Alpha channel (0-1, default 1)"),
                }).optional().describe("Solid text color"),
                textDecoration: z.enum(["NONE", "UNDERLINE", "STRIKETHROUGH"]).optional().describe("Text decoration"),
                textCase: z.enum(["ORIGINAL", "UPPER", "LOWER", "TITLE", "SMALL_CAPS", "SMALL_CAPS_FORCED"]).optional().describe("Case transformation"),
                letterSpacing: z.object({
                    value: z.number().describe("Letter spacing value"),
                    unit: z.enum(["PIXELS", "PERCENT"]).describe("Letter spacing unit"),
                }).optional().describe("Letter spacing"),
                lineHeight: z.union([
                    z.object({ unit: z.literal("AUTO").describe("Auto line height") }),
                    z.object({ value: z.number().positive().describe("Line height value"), unit: z.enum(["PIXELS", "PERCENT"]).describe("Line height unit") }),
                ]).optional().describe("Line height"),
                hyperlink: z.union([z.string().min(1), z.null()]).optional().describe("Hyperlink URL, or null to clear"),
            }),
            outputSchema: looseOutput({
                success: z.boolean().optional().describe("Whether range styling succeeded"),
                id: z.string().optional().describe("ID of the modified text node"),
                name: z.string().optional().describe("Name of the modified text node"),
                characterCount: z.number().optional().describe("Total character count of the node"),
                rangesApplied: z.number().optional().describe("Number of ranges styled"),
                ranges: z.array(z.object({ start: z.number(), end: z.number(), text: z.string() })).optional().describe("Styled ranges"),
                applied: z.array(z.string()).optional().describe("Style fields applied"),
            }),
            annotations: {
                idempotentHint: true,
                openWorldHint: true
            }
        },
        async (params: any) => {
            const result = await sendCommandToFigma("text_set_range_style", params);
            return toolResult(result);
        }
    );
}
