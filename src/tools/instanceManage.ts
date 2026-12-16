/**
 * figma-mcp-server 定制：instance_manage —— 单个组件实例的生命周期管理工具。
 * 支持 detach（分离为主组件外的 frame）、reset_overrides / remove_overrides
 * （清除全部覆盖）、swap_component（替换主组件）。
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sendCommandToFigma } from "../bridge/client.js";
import { toolResult, looseOutput } from "./_result.js";

export function registerInstanceManageTools(server: McpServer) {
    server.registerTool(
        "instance_manage",
        {
            title: "Manage Component Instance",
            description: "Perform a lifecycle operation on a single component instance: `detach` (detach from main component, turning it into a frame), `reset_overrides` / `remove_overrides` (clear all overrides on the instance, restoring the main component's appearance), or `swap_component` (swap the instance's main component to another COMPONENT node; requires `mainComponentId`, preserves overrides per Figma's heuristics). Only targets INSTANCE nodes; detaching a nested instance inside another instance is rejected. `strictNames: false` skips the nodeName consistency check. For setting a single property (boolean/text/INSTANCE_SWAP) use `instance_set_property`; for bulk override transfer use `instance_set_overrides`.",
            inputSchema: z.object({
                nodeId: z.string().describe("ID of the INSTANCE node"),
                nodeName: z.string().describe("The instance's current exact name, passed back verbatim from `node_info`."),
                // figma-mcp-server 定制：false 时跳过 nodeName 一致性校验（节点被改名后脚本仍可用，靠 nodeId 定位）
                strictNames: z.boolean().optional().describe("false 时跳过 nodeName 一致性校验（节点被改名后脚本仍可用，靠 nodeId 定位）"),
                action: z.enum(["detach", "reset_overrides", "remove_overrides", "swap_component"]).describe("Operation to perform"),
                mainComponentId: z.string().optional().describe("Required for action='swap_component': node ID of the target COMPONENT (not COMPONENT_SET) to swap to"),
            }),
            outputSchema: looseOutput({
                success: z.boolean().optional().describe("Whether the instance operation succeeded"),
                action: z.string().optional().describe("The action that was performed"),
                id: z.string().optional().describe("Node ID of the affected node (detached frame for detach, instance otherwise)"),
                name: z.string().optional().describe("Name of the affected node"),
                type: z.string().optional().describe("Node type of the affected node"),
                mainComponentId: z.string().optional().describe("Main component ID after swap_component"),
                mainComponentName: z.string().optional().describe("Main component name after swap_component"),
            }),
            annotations: {
                openWorldHint: true
            }
        },
        async (params: any) => {
            const result = await sendCommandToFigma("instance_manage", params);
            return toolResult(result);
        }
    );
}
