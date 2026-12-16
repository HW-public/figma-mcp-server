// figma-mcp-server 定制：node_set_constraints —— 非自动布局子节点的经典 Figma 布局约束

const CONSTRAINT_VALUES = ["MIN", "CENTER", "MAX", "STRETCH", "SCALE"];

export async function setNodeConstraints(params: any) {
    const { nodeId, horizontal, vertical } = params || {};
    if (!nodeId) {
        throw new Error("Missing nodeId parameter");
    }
    if (horizontal === undefined && vertical === undefined) {
        throw new Error("Missing constraint parameter: provide horizontal and/or vertical");
    }
    if (horizontal !== undefined && CONSTRAINT_VALUES.indexOf(horizontal) === -1) {
        throw new Error("Invalid horizontal constraint value");
    }
    if (vertical !== undefined && CONSTRAINT_VALUES.indexOf(vertical) === -1) {
        throw new Error("Invalid vertical constraint value");
    }

    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) {
        throw new Error(`Node with ID ${nodeId} not found`);
    }

    const parent = node.parent;
    if (parent && "layoutMode" in parent && (parent as any).layoutMode !== "NONE") {
        throw new Error(
            `Operation Denied: Node '${node.name}' is a direct child of an auto-layout frame; Figma ignores classic constraints there. Use layoutAlign/layoutGrow/layoutPositioning (or layoutPositioning: "ABSOLUTE") via node_set_auto_layout instead.`
        );
    }
    if (!("constraints" in node)) {
        throw new Error(
            `Node type ${node.type} does not support constraints (Group/BooleanOperation nodes constrain their children instead; target a child or frame layer).`
        );
    }

    const current = (node as any).constraints || {};
    const next = {
        horizontal: horizontal ?? current.horizontal ?? "MIN",
        vertical: vertical ?? current.vertical ?? "MIN",
    };
    (node as any).constraints = next;

    return {
        success: true,
        id: node.id,
        name: node.name,
        type: node.type,
        constraints: (node as any).constraints,
    };
}
