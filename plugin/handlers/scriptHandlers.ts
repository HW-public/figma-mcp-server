import { getPluginState } from '../src/main.js';
import { runFigmaScript } from '../utils/scriptSandbox.js';

/**
 * figma-mcp-server 定制：use_figma 脚本入口。
 * 需要用户在插件 UI 显式勾选“允许 AI 执行脚本”并重新连接；
 * 写入权限复用可编辑范围、锁定/实例校验及变量/样式开关。
 */
export async function executeFigmaScript(params: any) {
    const state = getPluginState();
    if (!state.allowUseFigma) {
        const error: any = new Error(
            "Operation Denied: use_figma is disabled. Ask the user to tick '允许 AI 执行脚本' in the Figma plugin and reconnect.",
        );
        error.code = "SCRIPT_EXECUTION_DISABLED";
        throw error;
    }
    const { code, timeoutMs, maxResultBytes } = params || {};
    return runFigmaScript(figma, code, {
        timeoutMs,
        maxResultBytes,
        write: {
            allowEditNode: state.allowEditNode,
            allowEditVariable: !!state.allowEditVariable,
            allowEditStyle: !!state.allowEditStyle,
            scopeRootId: state.scopeRootId,
        },
    });
}
