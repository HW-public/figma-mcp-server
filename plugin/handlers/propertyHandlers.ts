// figma-mcp-server 定制：node_set_properties —— 一次设置 opacity/blendMode/clipsContent/isMask/cornerSmoothing

const BLEND_MODES = [
    "PASS_THROUGH", "NORMAL", "DARKEN", "MULTIPLY", "LINEAR_BURN", "COLOR_BURN",
    "LIGHTEN", "SCREEN", "LINEAR_DODGE", "COLOR_DODGE", "OVERLAY", "SOFT_LIGHT",
    "HARD_LIGHT", "DIFFERENCE", "EXCLUSION", "HUE", "SATURATION", "COLOR", "LUMINOSITY"
];

export async function setNodeProperties(params: any) {
    const { nodeId, opacity, blendMode, clipsContent, isMask, cornerSmoothing } = params || {};
    if (!nodeId) throw new Error("Missing nodeId parameter");
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) throw new Error(`Node with ID ${nodeId} not found`);
    const anyNode: any = node;

    if (opacity !== undefined) {
        if (typeof opacity !== "number" || !isFinite(opacity) || opacity < 0 || opacity > 1) {
            throw new Error("Invalid opacity: expected a number between 0 and 1");
        }
    }
    if (blendMode !== undefined && BLEND_MODES.indexOf(blendMode) === -1) {
        throw new Error("Invalid blendMode value");
    }
    if (clipsContent !== undefined && typeof clipsContent !== "boolean") {
        throw new Error("Invalid clipsContent: expected a boolean");
    }
    if (isMask !== undefined && typeof isMask !== "boolean") {
        throw new Error("Invalid isMask: expected a boolean");
    }
    if (cornerSmoothing !== undefined) {
        if (typeof cornerSmoothing !== "number" || !isFinite(cornerSmoothing) || cornerSmoothing < 0 || cornerSmoothing > 1) {
            throw new Error("Invalid cornerSmoothing: expected a number between 0 and 1");
        }
    }

    // 先校验属性支持性，避免部分写入
    if (opacity !== undefined && !("opacity" in anyNode)) throw new Error(`Node type ${node.type} does not support 'opacity'`);
    if (blendMode !== undefined && !("blendMode" in anyNode)) throw new Error(`Node type ${node.type} does not support 'blendMode'`);
    if (clipsContent !== undefined && !("clipsContent" in anyNode)) throw new Error(`Node type ${node.type} does not support 'clipsContent'`);
    if (isMask !== undefined && !("isMask" in anyNode)) throw new Error(`Node type ${node.type} does not support 'isMask'`);
    if (cornerSmoothing !== undefined && !("cornerSmoothing" in anyNode)) throw new Error(`Node type ${node.type} does not support 'cornerSmoothing'`);

    const applied: string[] = [];
    if (opacity !== undefined) { anyNode.opacity = opacity; applied.push("opacity"); }
    if (blendMode !== undefined) { anyNode.blendMode = blendMode; applied.push("blendMode"); }
    if (clipsContent !== undefined) { anyNode.clipsContent = clipsContent; applied.push("clipsContent"); }
    if (isMask !== undefined) { anyNode.isMask = isMask; applied.push("isMask"); }
    if (cornerSmoothing !== undefined) { anyNode.cornerSmoothing = cornerSmoothing; applied.push("cornerSmoothing"); }
    if (applied.length === 0) {
        throw new Error("Missing property: provide at least one of opacity, blendMode, clipsContent, isMask, cornerSmoothing");
    }

    const out: any = { success: true, id: node.id, name: node.name, type: node.type, applied };
    if (opacity !== undefined) out.opacity = anyNode.opacity;
    if (blendMode !== undefined) out.blendMode = anyNode.blendMode;
    if (clipsContent !== undefined) out.clipsContent = anyNode.clipsContent;
    if (isMask !== undefined) out.isMask = anyNode.isMask;
    if (cornerSmoothing !== undefined) out.cornerSmoothing = anyNode.cornerSmoothing;
    return out;
}
