// figma-mcp-server 定制：list_fonts —— 查询可用字体（支持按 family 前缀/名称过滤与 limit 截断）

export async function listFonts(params: any) {
    const { family, filter, limit } = params || {};
    const needle = String(filter || family || "").trim().toLowerCase();
    let fonts: any[];
    try {
        fonts = await figma.listAvailableFontsAsync();
    } catch (error: any) {
        throw new Error(`listAvailableFontsAsync failed: ${error && error.message ? error.message : String(error)}`);
    }
    const filtered = needle.length === 0
        ? fonts
        : fonts.filter((f) => {
            const fn = f && f.fontName ? f.fontName : {};
            return String(fn.family || "").toLowerCase().indexOf(needle) !== -1
                || String(fn.style || "").toLowerCase().indexOf(needle) !== -1;
        });
    const max = typeof limit === "number" && limit > 0 ? Math.floor(limit) : 500;
    const returned = filtered.slice(0, max);
    const families: Record<string, string[]> = {};
    for (const f of filtered) {
        const fn = f.fontName || {};
        if (!fn.family) continue;
        if (!families[fn.family]) families[fn.family] = [];
        families[fn.family].push(fn.style);
    }
    return {
        total: fonts.length,
        matched: filtered.length,
        returned: returned.length,
        truncated: filtered.length > returned.length,
        fonts: returned.map((f) => ({ family: f.fontName.family, style: f.fontName.style })),
        families,
    };
}
