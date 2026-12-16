/**
 * Text handlers for Figma plugin
 * Handles text scanning and modification operations
 */

import { generateCommandId, sendProgressUpdate } from '../utils/progressUtils.js';
import { yieldToEventLoop } from '../utils/helpers.js';
import { setCharacters } from '../utils/textUtils.js';
import { collectNodesToProcess, findLockedAncestor, getContainingPageNode } from '../utils/nodeUtils.js';
import { batchEnvelope } from '../utils/batchResult.js';
import { describeError, ERRORS } from '../utils/errors.js';
import { createPageLoadCoordinator } from '../utils/pageLoad.js';



/**
 * Sets text content for multiple text nodes.
 *
 * `deps.setCharacters` is an injectable seam (defaults to the real utility) —
 * the module-level `setCharacters` import is globally replaced by bun's
 * `mock.module` in other test files and cannot be un-mocked per-file, so this
 * seam lets the fault-path tests drive a controlled font-mutation-then-failure
 * deterministically. Production always uses the default.
 *
 * @param {Object} params - Parameters object
 * @param {Array} params.text - Array of {nodeId, characters} objects
 * @returns {Promise<Object>} Results of the operations
 */
export async function setMultipleTextContents(params: any, deps: { setCharacters?: typeof setCharacters } = {}) {
    const applyChars = deps.setCharacters || setCharacters;
    const { text } = params || {};
    const commandId = params.commandId || generateCommandId();

    if (!text || !Array.isArray(text)) {
        const errorMsg = "Missing required parameters: text array";

        // Send error progress update
        await sendProgressUpdate(
            commandId,
            "set_multiple_text_contents",
            "error",
            0,
            0,
            0,
            errorMsg,
            { error: errorMsg }
        );

        throw new Error(errorMsg);
    }

    console.log(
        `Starting text replacement with ${text.length} text replacements`
    );

    // Send started progress update
    await sendProgressUpdate(
        commandId,
        "set_multiple_text_contents",
        "started",
        0,
        text.length,
        0,
        `Starting text replacement for ${text.length} nodes`,
        { requestedCount: text.length }
    );

    const results: any[] = [];
    let successCount = 0;
    let failureCount = 0;
    let skippedCount = 0;
    let hasFailed = false;

    for (let i = 0; i < text.length; i++) {
        const replacement = text[i];
        if (hasFailed) {
            skippedCount++;
            results.push({
                success: false,
                status: "skipped",
                nodeId: replacement.nodeId || "unknown",
                error: "Skipped due to previous failure in batch",
            });
            continue;
        }

        if (!replacement.nodeId || replacement.characters === undefined) {
            hasFailed = true;
            failureCount++;
            results.push({
                success: false,
                status: "failed",
                nodeId: replacement.nodeId || "unknown",
                error: "Missing nodeId or characters in replacement entry",
            });
            continue;
        }

        let originalText = "";
        // C1: the report is loop-scoped so the catch can read it even when
        // setTextContent throws (a character-assignment failure after the font
        // was mutated). setCharacters fills beforeFont before any mutation.
        const report: { fontMutated?: boolean; beforeFont?: any } = {};
        try {
            console.log(`Attempting to replace text in node: ${replacement.nodeId}`);
            const textNode = await figma.getNodeByIdAsync(replacement.nodeId);

            if (!textNode) {
                hasFailed = true;
                failureCount++;
                results.push({
                    success: false,
                    status: "failed",
                    nodeId: replacement.nodeId,
                    error: `Node not found: ${replacement.nodeId}`,
                });
                continue;
            }

            if (textNode.type !== "TEXT") {
                hasFailed = true;
                failureCount++;
                results.push({
                    success: false,
                    status: "failed",
                    nodeId: replacement.nodeId,
                    error: `Node is not a text node: ${replacement.nodeId} (type: ${textNode.type})`,
                });
                continue;
            }

            originalText = textNode.characters;
            // Apply directly to the already-validated node (no redundant re-fetch)
            // and forward the Q24 report so a font mutation before a failed
            // character assignment is disclosed.
            const ok = await applyChars(textNode, replacement.characters, undefined, report);
            if (!ok) {
                throw new Error(`Failed to set characters on node ${replacement.nodeId}`);
            }

            successCount++;
            results.push({
                success: true,
                status: "success",
                nodeId: replacement.nodeId,
                originalText: originalText,
                translatedText: replacement.characters,
            });

            // Send in progress update
            await sendProgressUpdate(
                commandId,
                "set_multiple_text_contents",
                "in_progress",
                Math.round(((i + 1) / text.length) * 100),
                text.length,
                successCount + failureCount + skippedCount,
                `Processed ${i + 1}/${text.length} text replacements`
            );
            await yieldToEventLoop();

        } catch (error: any) {
            const errorMessage = describeError(error);
            console.error(`Error replacing text in node ${replacement.nodeId}: ${errorMessage}`);
            hasFailed = true;
            failureCount++;
            // Q24 (as corrected for C1/C2): disclose partial mutation whenever
            // setCharacters actually changed the node's font before the character
            // assignment failed — the fallback path AND the mixed-font
            // normalization path both mutate `fontName`. The before-value is the
            // pre-mutation font snapshot. Clean failures (node gone, not TEXT,
            // char-assign failure with no font change) carry no flag.
            const row: any = {
                success: false,
                status: "failed",
                nodeId: replacement.nodeId,
                error: `Error applying replacement: ${errorMessage}`,
            };
            if (report.fontMutated) {
                row.partialMutation = true;
                row.whatChanged = "the node's font was changed to satisfy the text edit before the character assignment failed";
                row.before = { fontName: report.beforeFont };
            }
            results.push(row);
            continue;
        }
    }

    // Send completed/error progress update
    await sendProgressUpdate(
        commandId,
        "set_multiple_text_contents",
        failureCount > 0 ? "error" : "completed",
        100,
        text.length,
        successCount + failureCount + skippedCount,
        `Text replacement complete: ${successCount} successful, ${failureCount} failed, ${skippedCount} skipped`,
        {
            // Q26: only the shared envelope counts — the legacy `totalReplacements`
            // / `replacementsApplied` progress copies are dropped.
            requestedCount: text.length,
            succeededCount: successCount,
            failedCount: failureCount,
            skippedCount: skippedCount,
            results: results,
        }
    );

    return {
        ...batchEnvelope(text.length, successCount, failureCount, skippedCount),
        results: results,
        commandId,
    };
}

async function loadAllFontsForNode(node: any) {
    if (node.fontName !== figma.mixed) return;
    
    const segments = node.getStyledTextSegments(['fontName']);
    const uniqueFonts: any[] = [];
    const seen = new Set<string>();
    
    for (const segment of segments) {
        const font = segment.fontName;
        const key = `${font.family}-${font.style}`;
        if (!seen.has(key)) {
            seen.add(key);
            uniqueFonts.push(font);
        }
    }
    
    for (const font of uniqueFonts) {
        try {
            await figma.loadFontAsync(font);
        } catch (error: any) {
            throw new Error(`Failed to load font ${font.family} ${font.style}: ${error.message}`);
        }
    }
}

/**
 * Sets unified text style properties for a node
 * @param {Object} params - Style parameters
 * @returns {Promise<Object>} Result
 */
export async function setTextStyle(params: any) {
    const { nodeId, fontName, fontSize,
        letterSpacing, lineHeight, paragraphSpacing, textCase,
        textDecoration, textAlignHorizontal, textAlignVertical, paragraphIndent } = params;

    const node = await figma.getNodeByIdAsync(nodeId);

    if (!node) {
        throw new Error(`Node with ID ${nodeId} not found`);
    }

    // Type check
    if (node.type !== "TEXT") {
        throw new Error(`Node is not a text node (got ${node.type})`);
    }

    // Optimization: Conditional Font Loading
    if (fontName) {
        const targetFamily = fontName.family;
        const targetStyle = fontName.style;
        
        try {
            await figma.loadFontAsync({ family: targetFamily, style: targetStyle });
        } catch (error: any) {
            throw new Error(`Failed to load requested font ${targetFamily} ${targetStyle}: ${error.message}`);
        }
        node.fontName = { family: targetFamily, style: targetStyle };
    } else {
        // Ensure current font is loaded before modifying other properties
        if (node.fontName !== figma.mixed) {
            try {
                await figma.loadFontAsync(node.fontName);
            } catch (error: any) {
                throw new Error(`Failed to load current font ${node.fontName.family} ${node.fontName.style}: ${error.message}`);
            }
        } else {
            await loadAllFontsForNode(node);
        }
    }

    // Apply only provided properties
    if (fontSize !== undefined) node.fontSize = fontSize;
    if (letterSpacing !== undefined) node.letterSpacing = letterSpacing;
    if (lineHeight !== undefined) node.lineHeight = lineHeight;
    if (paragraphSpacing !== undefined) node.paragraphSpacing = paragraphSpacing;
    if (paragraphIndent !== undefined) node.paragraphIndent = paragraphIndent;
    if (textCase !== undefined) node.textCase = textCase;
    if (textDecoration !== undefined) node.textDecoration = textDecoration;
    if (textAlignHorizontal !== undefined) node.textAlignHorizontal = textAlignHorizontal;
    if (textAlignVertical !== undefined) node.textAlignVertical = textAlignVertical;

    return {
        success: true,
        id: node.id,
        name: node.name,
        type: node.type,
        fontName: node.fontName !== figma.mixed ? node.fontName : "Mixed",
        fontSize: node.fontSize !== figma.mixed ? node.fontSize : "Mixed"
    };
}

// figma-mcp-server 定制：text_replace —— 跨节点文本查找替换（literal / regex）
const TEXT_REPLACE_DEFAULT_MAX_NODES = 5000;
const TEXT_REPLACE_MAX_NODES = 50000;
const TEXT_REPLACE_YIELD_EVERY = 100;

function readChildNodes(node: any): any[] {
    try {
        if ('children' in node && Array.isArray(node.children)) return node.children;
    } catch { /* unloaded page children */ }
    return [];
}

function applyLiteralReplacement(
    before: string,
    find: string,
    replace: string,
    caseSensitive: boolean,
    all: boolean
): { after: string; count: number } {
    if (find.length === 0) return { after: before, count: 0 };
    const haystack = caseSensitive ? before : before.toLowerCase();
    const needle = caseSensitive ? find : find.toLowerCase();
    let result = "";
    let cursor = 0;
    let count = 0;
    while (true) {
        const idx = haystack.indexOf(needle, cursor);
        if (idx === -1) break;
        result += before.slice(cursor, idx) + replace;
        cursor = idx + needle.length;
        count++;
        if (!all) break;
    }
    if (count === 0) return { after: before, count: 0 };
    result += before.slice(cursor);
    return { after: result, count };
}

function applyRegexReplacement(
    before: string,
    compiled: RegExp,
    replace: string,
    all: boolean
): { after: string; count: number } {
    const flags = all ? compiled.flags : compiled.flags.replace("g", "");
    const re = new RegExp(compiled.source, flags);
    let count = 0;
    const after = before.replace(re, () => {
        count++;
        return replace;
    });
    return { after, count };
}

/**
 * figma-mcp-server 定制：text_replace
 * 在给定根节点（或可编辑范围 / 当前页）下的所有 TEXT 节点中做查找替换。
 * 支持字面量与正则、大小写敏感开关、每节点全部/首个匹配替换、dryRun 预览、
 * maxNodes 遍历预算与单节点失败时的 partialMutation 披露。
 */
export async function textReplace(params: any) {
    const p = params || {};
    const find = p.find;
    if (typeof find !== "string" || find.length === 0) {
        throw new Error("Missing or empty find parameter");
    }
    const replace = p.replace;
    if (typeof replace !== "string") {
        throw new Error("Missing replace parameter");
    }
    const useRegex = p.regex === true;
    const caseSensitive = p.caseSensitive !== false;
    const all = p.all !== false;
    const dryRun = p.dryRun === true;
    const scopeRootId = typeof p.scopeRootId === "string" && p.scopeRootId.length > 0 ? p.scopeRootId : null;
    const rawMaxNodes = typeof p.maxNodes === "number" && isFinite(p.maxNodes)
        ? Math.floor(p.maxNodes)
        : TEXT_REPLACE_DEFAULT_MAX_NODES;
    const maxNodes = Math.max(1, Math.min(TEXT_REPLACE_MAX_NODES, rawMaxNodes));

    if (!dryRun && !p.allowEdit) {
        throw new Error(ERRORS.READ_ONLY_MODE);
    }

    let compiled: RegExp | null = null;
    if (useRegex) {
        try {
            compiled = new RegExp(find, "g" + (caseSensitive ? "" : "i"));
        } catch (error: any) {
            throw new Error(`Invalid regex pattern: ${describeError(error)}`);
        }
    }

    const roots: string[] = [];
    const pushRoot = (id: any) => {
        if (typeof id !== "string") return;
        const trimmed = id.trim();
        if (trimmed.length > 0 && roots.indexOf(trimmed) === -1) roots.push(trimmed);
    };
    pushRoot(p.nodeId);
    if (Array.isArray(p.nodeIds)) {
        for (const id of p.nodeIds) pushRoot(id);
    }
    if (roots.length === 0) {
        if (scopeRootId) pushRoot(scopeRootId);
        else if (figma.currentPage) pushRoot(figma.currentPage.id);
    }

    const pageLoads = createPageLoadCoordinator();
    const results: any[] = [];
    const missingNodeIds: string[] = [];
    const pageFailedNodes: { nodeId: string; pageId: string; error?: any }[] = [];
    let scannedTextNodes = 0;
    let matchedNodes = 0;
    let totalReplacements = 0;
    let succeeded = 0;
    let failed = 0;
    let skipped = 0;
    let visited = 0;
    let truncated = false;

    const isInScope = (node: any): boolean => {
        if (!scopeRootId) return true;
        let current: any = node;
        while (current && current.type !== "DOCUMENT") {
            if (current.id === scopeRootId) return true;
            current = current.parent;
        }
        return false;
    };

    const processTextNode = async (node: any): Promise<void> => {
        const nodeId = node.id;
        const nodeName = node.name;
        const before: string = node.characters;
        let after = before;
        let replacedCount = 0;
        if (useRegex && compiled) {
            const res = applyRegexReplacement(before, compiled, replace, all);
            after = res.after;
            replacedCount = res.count;
        } else {
            const res = applyLiteralReplacement(before, find, replace, caseSensitive, all);
            after = res.after;
            replacedCount = res.count;
        }
        if (after === before) return;

        if (!isInScope(node)) {
            skipped++;
            results.push({
                nodeId,
                nodeName,
                status: "skipped",
                success: false,
                error: "Node is outside the editable scope",
            });
            return;
        }

        const lockedAncestor = findLockedAncestor(node);
        if (lockedAncestor) {
            skipped++;
            results.push({
                nodeId,
                nodeName,
                status: "skipped",
                success: false,
                error: `Node is locked (or inside locked ancestor '${lockedAncestor.name}'); unlock it before editing`,
            });
            return;
        }

        matchedNodes++;
        totalReplacements += replacedCount;

        if (dryRun) {
            succeeded++;
            results.push({
                nodeId,
                nodeName,
                status: "success",
                success: true,
                applied: false,
                replacedCount,
                before,
                after,
            });
            return;
        }

        const report: { fontMutated?: boolean; beforeFont?: any } = {};
        try {
            const ok = await setCharacters(node, after, undefined, report);
            if (!ok) {
                throw new Error(`Failed to set characters on node ${nodeId}`);
            }
            succeeded++;
            results.push({
                nodeId,
                nodeName,
                status: "success",
                success: true,
                applied: true,
                replacedCount,
                before,
                after,
            });
        } catch (error: any) {
            failed++;
            const row: any = {
                nodeId,
                nodeName,
                status: "failed",
                success: false,
                error: `Error applying replacement: ${describeError(error)}`,
                before,
            };
            if (report.fontMutated) {
                row.partialMutation = true;
                row.whatChanged = "the node's font was changed to satisfy the text edit before the character assignment failed";
                row.before = { fontName: report.beforeFont };
            }
            results.push(row);
        }
    };

    const walkRoot = async (root: any): Promise<void> => {
        const stack: any[] = [root];
        let sinceYield = 0;
        while (stack.length > 0) {
            if (visited >= maxNodes) {
                truncated = true;
                break;
            }
            const current = stack.pop();
            visited++;
            sinceYield++;
            if (current.type === "TEXT") {
                scannedTextNodes++;
                await processTextNode(current);
            }
            if (sinceYield >= TEXT_REPLACE_YIELD_EVERY) {
                sinceYield = 0;
                await yieldToEventLoop();
            }
            const children = readChildNodes(current);
            for (let i = children.length - 1; i >= 0; i--) {
                stack.push(children[i]);
            }
        }
    };

    for (const id of roots) {
        if (truncated) break;
        let root: any;
        try {
            root = await figma.getNodeByIdAsync(id);
        } catch {
            missingNodeIds.push(id);
            continue;
        }
        if (!root) {
            missingNodeIds.push(id);
            continue;
        }
        if (root.type === "DOCUMENT") {
            const pages = readChildNodes(root);
            for (const page of pages) {
                if (truncated) break;
                const loaded = await pageLoads.load(page as PageNode);
                if (!loaded.ok) {
                    pageFailedNodes.push({ nodeId: page.id, pageId: page.id, error: loaded.error });
                    continue;
                }
                await walkRoot(page);
            }
            continue;
        }
        const containingPage = getContainingPageNode(root) as PageNode | null;
        if (containingPage) {
            const loaded = await pageLoads.load(containingPage);
            if (!loaded.ok) {
                pageFailedNodes.push({ nodeId: id, pageId: containingPage.id, error: loaded.error });
                continue;
            }
        }
        await walkRoot(root);
    }

    // 零匹配是成功的 no-op；batchEnvelope 的 failed 语义只适用于“有目标但全部失败”
    const envelope = results.length === 0
        ? { success: true, status: "success", requestedCount: 0, succeededCount: 0, failedCount: 0, skippedCount: 0 }
        : batchEnvelope(results.length, succeeded, failed, skipped);

    return Object.assign({}, envelope, {
        results,
        scannedTextNodes,
        matchedNodes,
        totalReplacements,
        dryRun,
        truncated: truncated || undefined,
        missingNodeIds: missingNodeIds.length ? missingNodeIds : undefined,
        pageFailedNodes: pageFailedNodes.length ? pageFailedNodes : undefined,
        coverage: pageLoads.coverage(),
    });
}

// figma-mcp-server 定制：text_set_range_style —— 子串/显式区间富文本样式（先加载全部字体再 setRange*）
export async function setTextRangeStyle(params: any) {
    const {
        nodeId, ranges, find, caseSensitive = true, all = true,
        fontName, fontSize, color, textDecoration, textCase, letterSpacing, lineHeight, hyperlink
    } = params || {};

    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) {
        throw new Error(`Node with ID ${nodeId} not found`);
    }
    if (node.type !== "TEXT") {
        throw new Error(`Node is not a text node (got ${node.type})`);
    }
    const textNode = node as TextNode;
    const chars = textNode.characters;
    const hasRanges = Array.isArray(ranges) && ranges.length > 0;
    const hasFind = typeof find === "string" && find.length > 0;
    if (hasRanges === hasFind) {
        throw new Error("Provide exactly one of `ranges` or `find` to select the text range");
    }

    const resolvedRanges: Array<{ start: number; end: number }> = [];
    if (hasRanges) {
        for (const r of ranges) {
            if (!r || !Number.isInteger(r.start) || !Number.isInteger(r.end)
                || r.start < 0 || r.end <= r.start || r.end > chars.length) {
                throw new Error(`Invalid range [${r && r.start}, ${r && r.end}) for node '${textNode.name}' (character count: ${chars.length})`);
            }
            resolvedRanges.push({ start: r.start, end: r.end });
        }
    } else {
        const haystack = caseSensitive ? chars : chars.toLowerCase();
        const needle = caseSensitive ? find : find.toLowerCase();
        let cursor = 0;
        while (true) {
            const idx = haystack.indexOf(needle, cursor);
            if (idx === -1) break;
            resolvedRanges.push({ start: idx, end: idx + find.length });
            if (!all) break;
            cursor = idx + Math.max(1, find.length);
        }
        if (resolvedRanges.length === 0) {
            throw new Error(`No matching text range found for '${find}' in node '${textNode.name}'`);
        }
    }

    const applied: string[] = [];
    if (fontName !== undefined) {
        if (!fontName || typeof fontName.family !== "string" || typeof fontName.style !== "string") {
            throw new Error("Invalid fontName: expected { family, style }");
        }
        applied.push("fontName");
    }
    if (fontSize !== undefined) {
        if (typeof fontSize !== "number" || !(fontSize > 0) || !isFinite(fontSize)) {
            throw new Error("fontSize must be a positive number");
        }
        applied.push("fontSize");
    }
    let solidPaint: any = null;
    if (color !== undefined) {
        const opacity = color && color.a === undefined ? 1 : (color && color.a);
        const channels = [color && color.r, color && color.g, color && color.b, opacity];
        if (!channels.every((v) => typeof v === "number" && isFinite(v) && v >= 0 && v <= 1)) {
            throw new Error("Invalid color: r/g/b (and optional a) must be numbers between 0 and 1");
        }
        solidPaint = [{ type: "SOLID", color: { r: channels[0], g: channels[1], b: channels[2] }, opacity: channels[3] }];
        applied.push("color");
    }
    if (textDecoration !== undefined) {
        if (["NONE", "UNDERLINE", "STRIKETHROUGH"].indexOf(textDecoration) === -1) {
            throw new Error("Invalid textDecoration value");
        }
        applied.push("textDecoration");
    }
    if (textCase !== undefined) {
        if (["ORIGINAL", "UPPER", "LOWER", "TITLE", "SMALL_CAPS", "SMALL_CAPS_FORCED"].indexOf(textCase) === -1) {
            throw new Error("Invalid textCase value");
        }
        applied.push("textCase");
    }
    if (letterSpacing !== undefined) {
        if (!letterSpacing || typeof letterSpacing.value !== "number" || !isFinite(letterSpacing.value)
            || (letterSpacing.unit !== "PIXELS" && letterSpacing.unit !== "PERCENT")) {
            throw new Error("Invalid letterSpacing: expected { value, unit: 'PIXELS' | 'PERCENT' }");
        }
        applied.push("letterSpacing");
    }
    if (lineHeight !== undefined) {
        const validLineHeight = lineHeight && (lineHeight.unit === "AUTO"
            || ((lineHeight.unit === "PIXELS" || lineHeight.unit === "PERCENT")
                && typeof lineHeight.value === "number" && isFinite(lineHeight.value) && lineHeight.value > 0));
        if (!validLineHeight) {
            throw new Error("Invalid lineHeight: expected { unit: 'AUTO' } or { value: positive number, unit: 'PIXELS' | 'PERCENT' }");
        }
        applied.push("lineHeight");
    }
    if (hyperlink !== undefined) {
        if (hyperlink !== null && (typeof hyperlink !== "string" || hyperlink.length === 0)) {
            throw new Error("Invalid hyperlink: expected a non-empty URL string or null");
        }
        applied.push("hyperlink");
    }
    if (applied.length === 0) {
        throw new Error("Missing style parameter: provide at least one of fontName, fontSize, color, textDecoration, textCase, letterSpacing, lineHeight, hyperlink");
    }

    try {
        if (textNode.fontName === figma.mixed) {
            await loadAllFontsForNode(textNode);
        } else {
            await figma.loadFontAsync(textNode.fontName);
        }
        if (fontName) {
            await figma.loadFontAsync({ family: fontName.family, style: fontName.style });
        }
    } catch (error: any) {
        throw new Error(`Failed to load font for range styling: ${describeError(error)}`);
    }

    try {
        for (const r of resolvedRanges) {
            if (fontName) textNode.setRangeFontName(r.start, r.end, { family: fontName.family, style: fontName.style });
            if (fontSize !== undefined) textNode.setRangeFontSize(r.start, r.end, fontSize);
            if (solidPaint) textNode.setRangeFills(r.start, r.end, solidPaint);
            if (textDecoration !== undefined) textNode.setRangeTextDecoration(r.start, r.end, textDecoration);
            if (textCase !== undefined) textNode.setRangeTextCase(r.start, r.end, textCase);
            if (letterSpacing !== undefined) textNode.setRangeLetterSpacing(r.start, r.end, letterSpacing);
            if (lineHeight !== undefined) textNode.setRangeLineHeight(r.start, r.end, lineHeight);
            if (hyperlink !== undefined) textNode.setRangeHyperlink(r.start, r.end, hyperlink);
        }
    } catch (error: any) {
        throw new Error(`Failed to set text range style on '${textNode.name}': ${describeError(error)}`);
    }

    return {
        success: true,
        id: textNode.id,
        name: textNode.name,
        type: "TEXT",
        characterCount: chars.length,
        rangesApplied: resolvedRanges.length,
        ranges: resolvedRanges.map((r) => ({ start: r.start, end: r.end, text: chars.slice(r.start, r.end) })),
        applied,
    };
}
