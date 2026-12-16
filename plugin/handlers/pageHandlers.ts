// figma-mcp-server 定制：page_manage —— 页面新建/重命名/排序/删除（受可编辑连接与范围约束）

import { describeError } from "../utils/errors.js";

function summarizePages(action: string, extra: Record<string, any> = {}) {
    return Object.assign({
        success: true,
        action,
        pageCount: figma.root.children.length,
        currentPageId: figma.currentPage.id,
        pages: figma.root.children.map((p) => ({ pageId: p.id, pageName: p.name })),
    }, extra);
}

export async function managePage(params: any) {
    const { action, pageId, name, index } = params || {};
    const validActions = ["create", "rename", "delete", "move"];
    if (validActions.indexOf(action) === -1) {
        throw new Error(`Invalid action: expected one of ${validActions.join(", ")}`);
    }

    try {
        if (action === "create") {
            if (typeof name !== "string" || name.trim().length === 0) {
                throw new Error("Missing or empty page name (required for create)");
            }
            const page = figma.createPage();
            page.name = name;
            await figma.setCurrentPageAsync(page);
            return summarizePages(action, { pageId: page.id, pageName: page.name });
        }

        if (typeof pageId !== "string" || pageId.length === 0) {
            throw new Error(`Missing pageId parameter for action '${action}'`);
        }
        const target = figma.root.children.find((p) => p.id === pageId);
        if (!target) {
            throw new Error(`Page not found with ID: ${pageId}`);
        }

        if (action === "rename") {
            if (typeof name !== "string" || name.trim().length === 0) {
                throw new Error("Missing or empty page name (required for rename)");
            }
            target.name = name;
            return summarizePages(action, { pageId: target.id, pageName: target.name });
        }

        if (action === "delete") {
            if (figma.root.children.length <= 1) {
                throw new Error("Operation Denied: Cannot delete the last remaining page in the document.");
            }
            const deletedPageId = target.id;
            const deletedPageName = target.name;
            if (deletedPageId === figma.currentPage.id) {
                const idx = figma.root.children.indexOf(target);
                const fallback = figma.root.children[idx + 1] || figma.root.children[idx - 1];
                await figma.setCurrentPageAsync(fallback);
            }
            target.remove();
            return summarizePages(action, { deletedPageId, deletedPageName });
        }

        // action === "move"
        if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= figma.root.children.length) {
            throw new Error(`Invalid page index: expected an integer between 0 and ${figma.root.children.length - 1}`);
        }
        // dynamic-page 模式下需先加载全部页面，否则 root.insertChild 静默无效
        if (typeof (figma as any).loadAllPagesAsync === "function") {
            await (figma as any).loadAllPagesAsync();
        }
        const orderBefore = figma.root.children.map((p) => p.id).join(",");
        (figma.root as any).insertChild(index, target);
        const actualIndex = figma.root.children.findIndex((p) => p.id === target.id);
        const orderAfter = figma.root.children.map((p) => p.id).join(",");
        if (orderAfter === orderBefore || actualIndex !== index) {
            throw new Error(`Figma did not apply the page reorder (expected index ${index}, landed at ${actualIndex}); page order was left unchanged.`);
        }
        return summarizePages(action, { pageId: target.id, pageName: target.name, pageIndex: actualIndex });
    } catch (error: any) {
        throw new Error(`page_manage ${action} failed: ${describeError(error)}`);
    }
}
