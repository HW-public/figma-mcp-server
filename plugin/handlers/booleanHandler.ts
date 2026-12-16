// figma-mcp-server 定制：node_boolean_op —— 对同级多个节点执行布尔运算（UNION/SUBTRACT/INTERSECT/EXCLUDE）

export async function booleanOp(params: any) {
    const { nodes, operation, name, parentId, index } = params || {};
    if (!Array.isArray(nodes) || nodes.length < 2) {
        throw new Error("At least 2 nodes are required for a boolean operation");
    }
    const ops = ["UNION", "SUBTRACT", "INTERSECT", "EXCLUDE"];
    const op = String(operation || "").toUpperCase();
    if (ops.indexOf(op) === -1) {
        throw new Error(`Invalid operation: expected one of ${ops.join(", ")}`);
    }

    const resolved: any[] = [];
    for (const item of nodes) {
        const id = typeof item === "string" ? item : item && item.nodeId;
        const node = await figma.getNodeByIdAsync(id);
        if (!node) throw new Error(`Node not found with ID: ${id}`);
        if (node.type === "PAGE" || node.type === "DOCUMENT") {
            throw new Error(`Cannot apply boolean operation to node type ${node.type}`);
        }
        resolved.push(node);
    }

    let parent: any;
    let insertIndex: number | undefined;
    if (parentId) {
        parent = await figma.getNodeByIdAsync(parentId);
        if (!parent) throw new Error(`Parent not found with ID: ${parentId}`);
        if (!("children" in parent) || !("insertChild" in parent)) {
            throw new Error(`Parent node cannot have children (type: ${parent.type})`);
        }
        insertIndex = typeof index === "number" ? index : parent.children.length;
    } else {
        parent = resolved[0].parent;
        if (!parent) throw new Error(`Node '${resolved[0].name}' has no parent to place the boolean result in`);
        for (const n of resolved) {
            if (n.parent !== parent) {
                throw new Error(`All nodes must share the same parent (node '${n.name}' does not); reparent them first with node_insert_child or pass parentId`);
            }
        }
        // 用最小原始 index 保持相对层级（结果落在最底层参与节点位置）
        const indices = resolved.map((n) => parent.children.indexOf(n));
        insertIndex = Math.min(...indices);
    }

    let result: BooleanOperationNode;
    if (op === "UNION") result = figma.union(resolved, parent, insertIndex);
    else if (op === "SUBTRACT") result = figma.subtract(resolved, parent, insertIndex);
    else if (op === "INTERSECT") result = figma.intersect(resolved, parent, insertIndex);
    else result = figma.exclude(resolved, parent, insertIndex);

    if (typeof name === "string" && name.length > 0) result.name = name;

    return {
        id: result.id,
        name: result.name,
        type: result.type,
        operation: result.booleanOperation,
        parentId: result.parent ? result.parent.id : null,
        childCount: result.children.length,
    };
}
