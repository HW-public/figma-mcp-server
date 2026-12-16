// figma-mcp-server 定制：node_reorder —— 同级 z-order 调整（置顶/置底/上移/下移/指定 index）

export async function reorderNode(params: any) {
    const { nodeId, position, index } = params || {};
    if (!nodeId) throw new Error("Missing nodeId parameter");
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) throw new Error(`Node not found with ID: ${nodeId}`);

    const parent: any = node.parent;
    if (!parent || !("children" in parent) || !("insertChild" in parent)) {
        throw new Error(`node_reorder: '${node.name}' has no parent container that supports ordering`);
    }
    const children: any[] = parent.children;
    const currentIndex = children.indexOf(node);
    if (currentIndex < 0) {
        throw new Error(`node_reorder: '${node.name}' is no longer a child of its parent`);
    }
    const lastIndex = children.length - 1;
    let targetIndex: number;
    if (position === "front") targetIndex = lastIndex;
    else if (position === "back") targetIndex = 0;
    else if (position === "forward") targetIndex = Math.min(lastIndex, currentIndex + 1);
    else if (position === "backward") targetIndex = Math.max(0, currentIndex - 1);
    else if (position === "index") {
        if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index > lastIndex) {
            throw new Error(`Invalid index: expected an integer between 0 and ${lastIndex}`);
        }
        targetIndex = index;
    } else {
        throw new Error(`Invalid position: expected one of front, back, forward, backward, index (got '${position}')`);
    }

    if (targetIndex === currentIndex) {
        return { success: true, id: node.id, name: node.name, type: node.type, parentId: parent.id, previousIndex: currentIndex, index: currentIndex, childCount: children.length, changed: false };
    }

    // Figma 对同父已有子节点 insertChild 的语义：索引按“移除前”的兄弟数组计算，
    // 因此向后移动时需传 targetIndex + 1 才能落到期望位置（实测确认）。
    const insertIndex = targetIndex > currentIndex ? targetIndex + 1 : targetIndex;
    parent.insertChild(Math.min(insertIndex, children.length), node as SceneNode);
    const actualIndex = parent.children.indexOf(node as SceneNode);
    return {
        success: true,
        id: node.id,
        name: node.name,
        type: node.type,
        parentId: parent.id,
        previousIndex: currentIndex,
        index: actualIndex,
        childCount: parent.children.length,
        changed: actualIndex !== currentIndex,
    };
}
