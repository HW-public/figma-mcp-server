import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sendCommandToFigma } from "../bridge/client.js";
import { toolResult, looseOutput } from "./_result.js";

// figma-mcp-server 定制：list_fonts —— 查询可用字体（只读缓存）
export function registerFontTools(server: McpServer) {
    server.registerTool(
        "list_fonts",
        {
            title: "List Available Fonts",
            description: "List fonts available in Figma (`figma.listAvailableFontsAsync`), optionally filtered by a family/style substring (`filter` or `family`). Returns matching `fonts` (family + style), a `families` map grouped by family, and `total`/`matched`/`returned` counts with `limit` truncation. Read-only; use it to pick valid font names for `create_text` / `text_set_style` / `text_set_range_style`.",
            inputSchema: z.object({
                family: z.string().optional().describe("Optional filter substring matched (case-insensitively) against family name"),
                filter: z.string().optional().describe("Alias for `family`: case-insensitive substring matched against family or style"),
                limit: z.number().int().min(1).max(5000).default(500).describe("Maximum fonts returned (default 500); `families` still lists all matches"),
            }),
            outputSchema: looseOutput({
                total: z.number().describe("Total fonts available in Figma"),
                matched: z.number().describe("Fonts matching the filter"),
                returned: z.number().describe("Fonts included in `fonts`"),
                truncated: z.boolean().describe("True when more matches exist than were returned"),
                fonts: z.array(z.object({ family: z.string(), style: z.string() })).describe("Matching fonts (truncated by limit)"),
                families: z.record(z.string(), z.array(z.string())).describe("All matched families mapped to their style list"),
            }),
            annotations: {
                readOnlyHint: true,
                openWorldHint: true
            }
        },
        async (params: any) => {
            const result = await sendCommandToFigma("list_fonts", params);
            return toolResult(result);
        }
    );
}
