/**
 * Layout handlers for Figma plugin
 * Handles auto-layout related operations
 */

/**
 * Sets auto-layout properties for a frame.
 * @param {Object} params - Parameters object
 * @param {string} params.nodeId - ID of the node to modify
 * @param {string} [params.layoutMode] - Layout mode (NONE, HORIZONTAL, VERTICAL)
 * @param {string} [params.layoutWrap] - Wrap behavior (NO_WRAP, WRAP)
 * @param {number} [params.paddingTop] - Top padding value
 * @param {number} [params.paddingRight] - Right padding value
 * @param {number} [params.paddingBottom] - Bottom padding value
 * @param {number} [params.paddingLeft] - Left padding value
 * @param {string} [params.primaryAxisAlignItems] - Primary axis alignment (MIN, MAX, CENTER, SPACE_BETWEEN)
 * @param {string} [params.counterAxisAlignItems] - Counter axis alignment (MIN, MAX, CENTER, BASELINE)
 * @param {string} [params.layoutSizingHorizontal] - Horizontal sizing (FIXED, HUG, FILL)
 * @param {string} [params.layoutSizingVertical] - Vertical sizing (FIXED, HUG, FILL)
 * @param {number} [params.itemSpacing] - Space between children
 * @param {number} [params.counterAxisSpacing] - Space between wrapped rows/columns
 * @param {number|null} [params.minWidth] - Minimum width constraint (auto-layout frame or direct auto-layout child; null clears)
 * @param {number|null} [params.minHeight] - Minimum height constraint (auto-layout frame or direct auto-layout child; null clears)
 * @param {number|null} [params.maxWidth] - Maximum width constraint (auto-layout frame or direct auto-layout child; null clears)
 * @param {number|null} [params.maxHeight] - Maximum height constraint (auto-layout frame or direct auto-layout child; null clears)
 * @param {string} [params.layoutAlign] - Counter-axis alignment in parent (MIN, CENTER, MAX, STRETCH, INHERIT); direct auto-layout children only
 * @param {number} [params.layoutGrow] - Primary-axis grow (0 or 1); direct auto-layout children only
 * @param {string} [params.layoutPositioning] - Positioning in parent (AUTO, ABSOLUTE); direct auto-layout children only
 * @returns {Promise<Object>} Result with node info and applied settings
 */
export async function setAutoLayout(params: any) {
    const {
        nodeId,
        layoutMode,
        layoutWrap,
        paddingTop,
        paddingRight,
        paddingBottom,
        paddingLeft,
        primaryAxisAlignItems,
        counterAxisAlignItems,
        layoutSizingHorizontal,
        layoutSizingVertical,
        itemSpacing,
        counterAxisSpacing,
        // figma-mcp-server 定制：自动布局扩展——min/max 尺寸约束 + 子项布局约束参数
        minWidth,
        minHeight,
        maxWidth,
        maxHeight,
        layoutAlign,
        layoutGrow,
        layoutPositioning
    } = params || {};

    // Get the target node
    // figma-mcp-server 定制：放宽节点类型校验以支持非 Frame 的 AL 直系子节点，故按 any 访问
    const node: any = await figma.getNodeByIdAsync(nodeId);
    if (!node) {
        throw new Error(`Node with ID ${nodeId} not found`);
    }

    // 判断是否为直系 Auto-Layout 子节点（父节点具有 layoutMode 且不为 NONE）
    // figma-mcp-server 定制：子项布局约束依赖父级 Auto-Layout 判断
    const parentNode = node.parent;
    const isDirectAutoLayoutChild = !!parentNode && "layoutMode" in parentNode && (parentNode as any).layoutMode !== "NONE";

    // figma-mcp-server 定制：非 Frame 类节点仅在“仅传入子项专属参数且为 Auto-Layout 直系子节点”时放行
    const existingLayoutParams = [
        layoutMode, layoutWrap, paddingTop, paddingRight, paddingBottom, paddingLeft,
        primaryAxisAlignItems, counterAxisAlignItems, layoutSizingHorizontal, layoutSizingVertical,
        itemSpacing, counterAxisSpacing
    ];
    const hasExistingLayoutParam = existingLayoutParams.some((p) => p !== undefined);
    const childOnlyParams = [minWidth, minHeight, maxWidth, maxHeight, layoutAlign, layoutGrow, layoutPositioning];
    const hasChildOnlyParam = childOnlyParams.some((p) => p !== undefined);

    // Check if node is a frame or component that supports auto-layout
    const isFrameType =
        node.type === "FRAME" ||
        node.type === "COMPONENT" ||
        node.type === "COMPONENT_SET" ||
        node.type === "INSTANCE";
    if (!isFrameType) {
        if (!(hasChildOnlyParam && !hasExistingLayoutParam && isDirectAutoLayoutChild)) {
            throw new Error(`Node type ${node.type} does not support auto-layout properties`);
        }
    }

    // 1. Set Layout Mode & Wrap
    // Setting layoutMode to NONE disables auto-layout, so other properties shouldn't be set if it's currently NONE and not being changed, 
    // or if it's being set to NONE.
    if (layoutMode !== undefined) {
        node.layoutMode = layoutMode;
    }

    if (layoutWrap !== undefined) {
        if (node.layoutMode === "NONE") {
            // If layoutMode is NONE, we can't set wrap. 
            // However, if we just set it to HORIZONTAL/VERTICAL above, we are fine.
        } else {
            node.layoutWrap = layoutWrap;
        }
    }

    // Check if we are in auto-layout mode before setting internal layout properties
    const isNone = node.layoutMode === "NONE";
    const internalProps = [paddingTop, paddingRight, paddingBottom, paddingLeft, primaryAxisAlignItems, counterAxisAlignItems, itemSpacing, counterAxisSpacing, layoutWrap];
    
    if (isNone && internalProps.some(p => p !== undefined)) {
        throw new Error(`Operation Denied: Cannot apply padding, alignment, wrap, or spacing to '${node.name}' because its layoutMode is NONE (it is not an Auto-layout frame).`);
    }

    // 2. Set Padding
    if (!isNone) {
        if (paddingTop !== undefined) node.paddingTop = paddingTop;
        if (paddingRight !== undefined) node.paddingRight = paddingRight;
        if (paddingBottom !== undefined) node.paddingBottom = paddingBottom;
        if (paddingLeft !== undefined) node.paddingLeft = paddingLeft;
    }


    // 3. Set Axis Alignment
    if (!isNone) {
        if (primaryAxisAlignItems !== undefined) {
            if (!["MIN", "MAX", "CENTER", "SPACE_BETWEEN"].includes(primaryAxisAlignItems)) {
                throw new Error("Invalid primaryAxisAlignItems value");
            }
            node.primaryAxisAlignItems = primaryAxisAlignItems;
        }

        if (counterAxisAlignItems !== undefined) {
            if (!["MIN", "MAX", "CENTER", "BASELINE"].includes(counterAxisAlignItems)) {
                throw new Error("Invalid counterAxisAlignItems value");
            }
            if (counterAxisAlignItems === "BASELINE" && node.layoutMode !== "HORIZONTAL") {
                throw new Error("BASELINE alignment is only valid for horizontal auto-layout frames");
            }
            node.counterAxisAlignItems = counterAxisAlignItems;
        }
    }

    // 4. Set Layout Sizing (Controls how this node behaves in its parent)
    if (layoutSizingHorizontal !== undefined) {
        if (!["FIXED", "HUG", "FILL"].includes(layoutSizingHorizontal)) {
            throw new Error("Invalid layoutSizingHorizontal value");
        }
        if (layoutSizingHorizontal === "FILL") {
            const parent = node.parent;
            if (!parent || !("layoutMode" in parent) || (parent as any).layoutMode === "NONE") {
                const parentMode = parent && "layoutMode" in parent ? (parent as any).layoutMode : "NONE";
                const parentName = parent ? parent.name : "(none)";
                throw new Error(`Operation Denied: Sizing 'FILL' requires the parent to be an Auto-Layout frame (layoutMode HORIZONTAL or VERTICAL). Parent '${parentName}' has layoutMode '${parentMode}'.`);
            }
        }
        node.layoutSizingHorizontal = layoutSizingHorizontal;
    }

    if (layoutSizingVertical !== undefined) {
        if (!["FIXED", "HUG", "FILL"].includes(layoutSizingVertical)) {
            throw new Error("Invalid layoutSizingVertical value");
        }
        if (layoutSizingVertical === "FILL") {
            const parent = node.parent;
            if (!parent || !("layoutMode" in parent) || (parent as any).layoutMode === "NONE") {
                const parentMode = parent && "layoutMode" in parent ? (parent as any).layoutMode : "NONE";
                const parentName = parent ? parent.name : "(none)";
                throw new Error(`Operation Denied: Sizing 'FILL' requires the parent to be an Auto-Layout frame (layoutMode HORIZONTAL or VERTICAL). Parent '${parentName}' has layoutMode '${parentMode}'.`);
            }
        }
        node.layoutSizingVertical = layoutSizingVertical;
    }

    // 5. Set Spacing
    if (!isNone) {
        if (itemSpacing !== undefined) {
            node.itemSpacing = itemSpacing;
        }

        if (counterAxisSpacing !== undefined) {
            if (node.layoutWrap === "WRAP") {
                node.counterAxisSpacing = counterAxisSpacing;
            } else {
                throw new Error("Counter axis spacing can only be set on frames with layoutWrap set to WRAP");
            }
        }
    }

    // 6. Min/Max Size Constraints & Child Layout Constraints
    // figma-mcp-server 定制：min/max 尺寸约束与子项布局约束校验及应用
    const isAutoLayoutFrame = (node as any).layoutMode !== "NONE" && "layoutMode" in node;
    const hasMinMaxParam =
        minWidth !== undefined ||
        minHeight !== undefined ||
        maxWidth !== undefined ||
        maxHeight !== undefined;
    const hasChildLayoutParam =
        layoutAlign !== undefined ||
        layoutGrow !== undefined ||
        layoutPositioning !== undefined;

    if (hasMinMaxParam && !isAutoLayoutFrame && !isDirectAutoLayoutChild) {
        throw new Error(
            `Operation Denied: minWidth/minHeight/maxWidth/maxHeight can only be applied to auto-layout frames or direct children of auto-layout frames. Node '${node.name}' (${node.type}) is neither.`
        );
    }

    if (hasChildLayoutParam && !isDirectAutoLayoutChild) {
        const parentName = parentNode ? parentNode.name : "(none)";
        throw new Error(
            `Operation Denied: layoutAlign/layoutGrow/layoutPositioning require the parent to be an Auto-Layout frame (layoutMode HORIZONTAL or VERTICAL). Parent '${parentName}' of node '${node.name}' is not an auto-layout frame.`
        );
    }

    // 校验枚举值
    if (layoutAlign !== undefined && ["MIN", "CENTER", "MAX", "STRETCH", "INHERIT"].indexOf(layoutAlign) === -1) {
        throw new Error("Invalid layoutAlign value");
    }
    if (layoutPositioning !== undefined && ["AUTO", "ABSOLUTE"].indexOf(layoutPositioning) === -1) {
        throw new Error("Invalid layoutPositioning value");
    }
    if (layoutGrow !== undefined && layoutGrow !== 0 && layoutGrow !== 1) {
        throw new Error("Invalid layoutGrow value");
    }

    // 校验 min/max 正数及一致性（结合节点现有值）
    const minMaxFields: Array<{ param: any; prop: string }> = [
        { param: minWidth, prop: "minWidth" },
        { param: minHeight, prop: "minHeight" },
        { param: maxWidth, prop: "maxWidth" },
        { param: maxHeight, prop: "maxHeight" }
    ];
    minMaxFields.forEach((field) => {
        if (field.param === undefined) return;
        if (field.param !== null) {
            if (typeof field.param !== "number" || field.param <= 0 || isNaN(field.param)) {
                throw new Error(`${field.prop} must be a positive number or null`);
            }
        }
    });

    const effectiveMinWidth = minWidth !== undefined ? minWidth : ((node as any).minWidth !== undefined ? (node as any).minWidth : null);
    const effectiveMaxWidth = maxWidth !== undefined ? maxWidth : ((node as any).maxWidth !== undefined ? (node as any).maxWidth : null);
    const effectiveMinHeight = minHeight !== undefined ? minHeight : ((node as any).minHeight !== undefined ? (node as any).minHeight : null);
    const effectiveMaxHeight = maxHeight !== undefined ? maxHeight : ((node as any).maxHeight !== undefined ? (node as any).maxHeight : null);
    if (effectiveMinWidth !== null && effectiveMaxWidth !== null && effectiveMinWidth > effectiveMaxWidth) {
        throw new Error(`minWidth (${effectiveMinWidth}) cannot exceed maxWidth (${effectiveMaxWidth})`);
    }
    if (effectiveMinHeight !== null && effectiveMaxHeight !== null && effectiveMinHeight > effectiveMaxHeight) {
        throw new Error(`minHeight (${effectiveMinHeight}) cannot exceed maxHeight (${effectiveMaxHeight})`);
    }

    if (hasMinMaxParam) {
        if (minWidth !== undefined) (node as any).minWidth = minWidth;
        if (minHeight !== undefined) (node as any).minHeight = minHeight;
        if (maxWidth !== undefined) (node as any).maxWidth = maxWidth;
        if (maxHeight !== undefined) (node as any).maxHeight = maxHeight;
    }
    if (layoutAlign !== undefined) (node as any).layoutAlign = layoutAlign;
    if (layoutGrow !== undefined) (node as any).layoutGrow = layoutGrow;
    if (layoutPositioning !== undefined) (node as any).layoutPositioning = layoutPositioning;

    return {
        id: node.id,
        name: node.name,
        layoutMode: node.layoutMode,
        layoutWrap: node.layoutWrap,
        // figma-mcp-server 定制：返回 min/max 尺寸约束与子项布局约束字段（缺失属性返回 null）
        minWidth: (node as any).minWidth !== undefined ? (node as any).minWidth : null,
        minHeight: (node as any).minHeight !== undefined ? (node as any).minHeight : null,
        maxWidth: (node as any).maxWidth !== undefined ? (node as any).maxWidth : null,
        maxHeight: (node as any).maxHeight !== undefined ? (node as any).maxHeight : null,
        layoutAlign: (node as any).layoutAlign !== undefined ? (node as any).layoutAlign : null,
        layoutGrow: (node as any).layoutGrow !== undefined ? (node as any).layoutGrow : null,
        layoutPositioning: (node as any).layoutPositioning !== undefined ? (node as any).layoutPositioning : null,
        // Return other properties? Maybe just name/id/mode is enough.
        // Let's return what we have in the original implementation sort of.
    };
}
