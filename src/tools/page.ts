import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sendCommandToFigma } from "../bridge/client.js";
import { toolResult, looseOutput, pageCoverage } from "./_result.js";

export function registerPageTools(server: McpServer) {
    server.registerTool(
        "page_info",
        {
            title: "Get Pages",
            // figma-mcp-server 定制：实现无批量上限，描述与实际一致
            description: "List the document's pages; no args → all pages (no children), or pass `pageIds` → those pages with their top-level children, any number of page ids, loaded serially. Inspect `coverage`: a failed page is omitted with a structured `pageErrors` row while other pages still return.",
            inputSchema: z.object({
                pageIds: z
                    .array(z.string())
                    .optional()
                    .describe("Array of page IDs to inspect"),
            }),
            outputSchema: looseOutput({
                documentId: z.string().describe("ID of the Figma document"),
                documentName: z.string().describe("Name of the Figma document"),
                pageCount: z.number().describe("Total page count"),
                pages: z.array(z.object({
                    pageId: z.string().describe("ID of the page"),
                    pageName: z.string().describe("Name of the page"),
                    descendantCount: z.number().optional().describe("Total recursive descendants inside this page"),
                    children: z.array(z.object({
                        id: z.string().describe("Child node ID"),
                        name: z.string().describe("Child node name"),
                        type: z.string().describe("Child node type"),
                    })).optional().describe("Top-level children in the page"),
                })).describe("List of page objects"),
                missingPageIds: z.array(z.string()).optional().describe("Every requested page ID absent from `pages`, whatever the cause; `coverage.pageErrors` carries the structured reason for each"),
                coverage: pageCoverage,
            }),
            annotations: {
                readOnlyHint: true,
                openWorldHint: true
            }
        },
        async ({ pageIds }: any) => {
            const result = await sendCommandToFigma("page_info", { pageIds });
            return toolResult(result);
        }
    );

    // figma-mcp-server 定制：page_manage —— 页面新建/重命名/排序/删除
    server.registerTool(
        "page_manage",
        {
            title: "Manage Pages",
            description: "Create, rename, reorder, or delete pages in the Figma document: `create` (`name` required; switches to the new page), `rename` (`pageId` + `name`), `move` (`pageId` + 0-based `index` among document pages), `delete` (`pageId`; refuses to delete the last remaining page and switches away first if deleting the active page). Destructive for `delete` — page contents are removed; call `page_info` first to confirm the page and its contents. Requires an editable plugin connection (not read-only mode); page operations are restricted to the editable scope's page.",
            inputSchema: z.object({
                action: z.enum(["create", "rename", "delete", "move"]).describe("Page operation to perform"),
                pageId: z.string().optional().describe("Target page ID (required for rename, delete, move; use page_info to list)"),
                name: z.string().optional().describe("Page name (required for create and rename)"),
                index: z.number().int().min(0).optional().describe("Zero-based target page index (required for move)"),
            }),
            outputSchema: looseOutput({
                success: z.boolean().optional().describe("Whether the page operation succeeded"),
                action: z.string().optional().describe("Operation performed"),
                pageId: z.string().optional().describe("Affected page ID"),
                pageName: z.string().optional().describe("Affected page name"),
                deletedPageId: z.string().optional().describe("Deleted page ID"),
                deletedPageName: z.string().optional().describe("Deleted page name"),
                pageIndex: z.number().optional().describe("New zero-based page index"),
                pageCount: z.number().optional().describe("Resulting page count"),
                currentPageId: z.string().optional().describe("Active page ID after the operation"),
                pages: z.array(z.object({ pageId: z.string(), pageName: z.string() })).optional().describe("Document pages in order"),
            }),
            annotations: {
                openWorldHint: true
            }
        },
        async (params: any) => {
            const result = await sendCommandToFigma("page_manage", params);
            return toolResult(result);
        }
    );
}
