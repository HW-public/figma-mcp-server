/**
 * Component instance lifecycle handlers for Figma plugin.
 *
 * figma-mcp-server 定制：instance_manage —— 单个组件实例的生命周期操作：
 * detach（分离为主组件外的 frame）、reset_overrides / remove_overrides（清除全部覆盖）、
 * swap_component（替换主组件，按 Figma 启发式保留覆盖）。
 *
 * The dispatcher validates edit-mode, scope, nodeName and locked state before
 * calling `manageInstance`; this handler does runtime validation of nodeId,
 * action, node type and mainComponentId.
 */

import { describeError } from '../utils/errors.js';
import { findInstanceAncestor } from '../utils/nodeUtils.js';

const VALID_ACTIONS = ['detach', 'reset_overrides', 'remove_overrides', 'swap_component'];

export async function manageInstance(params: any) {
    const nodeId = params ? params.nodeId : undefined;
    const action = params ? params.action : undefined;

    if (typeof nodeId !== 'string' || nodeId.length === 0) {
        throw new Error("missing nodeId parameter");
    }
    if (VALID_ACTIONS.indexOf(action) === -1) {
        throw new Error(`invalid action parameter: '${action}'. Use one of: ${VALID_ACTIONS.join(', ')}`);
    }

    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) {
        throw new Error(`Node not found with ID: ${nodeId}`);
    }
    if (node.type !== "INSTANCE") {
        throw new Error(`Target node must be an INSTANCE, got ${node.type}`);
    }

    const instance = node as InstanceNode;

    try {
        if (action === "detach") {
            const instanceAncestor = findInstanceAncestor(instance);
            if (instanceAncestor) {
                throw new Error(`Operation Denied: Cannot detach '${instance.name}' because detaching a nested instance would also detach its ancestor instances ('${instanceAncestor.name}'). Detach the outermost instance instead or edit the main component.`);
            }
            const detached = instance.detachInstance();
            return {
                success: true,
                action,
                id: detached.id,
                name: detached.name,
                type: detached.type,
                previousType: "INSTANCE",
            };
        }

        if (action === "reset_overrides") {
            if (typeof (instance as any).resetOverrides !== 'function') {
                throw new Error("resetOverrides is not available on this instance");
            }
            instance.resetOverrides();
            return {
                success: true,
                action,
                id: instance.id,
                name: instance.name,
                type: "INSTANCE",
            };
        }

        if (action === "remove_overrides") {
            if (typeof (instance as any).removeOverrides !== 'function') {
                throw new Error("removeOverrides is not available on this instance");
            }
            instance.removeOverrides();
            return {
                success: true,
                action,
                id: instance.id,
                name: instance.name,
                type: "INSTANCE",
            };
        }

        // action === "swap_component"
        const mainComponentId = params ? params.mainComponentId : undefined;
        if (typeof mainComponentId !== 'string' || mainComponentId.length === 0) {
            throw new Error("Missing mainComponentId parameter (required for swap_component)");
        }
        const component = await figma.getNodeByIdAsync(mainComponentId);
        if (!component) {
            throw new Error(`Main component not found with ID: ${mainComponentId}`);
        }
        if (component.type !== "COMPONENT") {
            throw new Error(`Target mainComponentId must reference a COMPONENT node, got ${component.type}. A COMPONENT_SET is not directly swappable; pass a component within the set instead.`);
        }
        instance.swapComponent(component as ComponentNode);

        let main: ComponentNode | null = null;
        try {
            main = await instance.getMainComponentAsync();
        } catch {
            // Defensive: fall back to the requested component when the read fails.
            main = null;
        }

        return {
            success: true,
            action,
            id: instance.id,
            name: instance.name,
            type: "INSTANCE",
            mainComponentId: main ? main.id : mainComponentId,
            mainComponentName: main ? main.name : component.name,
        };
    } catch (error: any) {
        throw new Error(`instance_manage ${action} failed: ${describeError(error)}`);
    }
}
