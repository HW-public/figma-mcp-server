import { getPluginState } from '../src/main.js';
import { runFigmaScript } from '../utils/scriptSandbox.js';

/**
 * figma-mcp-server 定制：use_figma 最小版本入口。
 * 需要用户在插件 UI 显式勾选“允许 AI 执行只读脚本（use_figma）”并重新连接；
 * 未授权时直接拒绝，不执行任何脚本。
 */
export async function executeFigmaScript(params: any) {
    const state = getPluginState();
    if (!state.allowUseFigma) {
        const error: any = new Error(
            "Operation Denied: use_figma is disabled. Ask the user to tick '允许 AI 执行只读脚本（use_figma）' in the Figma plugin and reconnect.",
        );
        error.code = "SCRIPT_EXECUTION_DISABLED";
        throw error;
    }
    const { code, timeoutMs, maxResultBytes } = params || {};
    return runFigmaScript(figma, code, { timeoutMs, maxResultBytes });
}
