// figma-mcp-server 定制：selection_get 读取当前页选中节点（只读，不改动画布）

function round3(value: number): number {
    return Math.round(value * 1000) / 1000;
}

export async function getSelection(_params?: any) {
    const page = figma.currentPage;
    const selected = page.selection || [];
    const nodes = selected.map((node) => {
        const entry: any = { id: node.id, name: node.name, type: node.type };
        try {
            const bbox = node.absoluteBoundingBox;
            if (bbox && typeof bbox === "object") {
                entry.bbox = {
                    x: round3(bbox.x),
                    y: round3(bbox.y),
                    width: round3(bbox.width),
                    height: round3(bbox.height),
                };
            }
        } catch {
            // 个别节点类型在动态页面下可能读不到包围盒，省略 bbox 不影响主体结果
        }
        return entry;
    });

    return {
        success: true,
        pageId: page.id,
        pageName: page.name,
        count: nodes.length,
        nodes,
    };
}
