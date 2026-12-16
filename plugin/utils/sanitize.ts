/**
 * Sanitize a handler result before it crosses `figma.ui.postMessage`.
 *
 * Figma's `figma.mixed` is a unique Symbol (returned by any field that has mixed
 * values across a node's range — cornerRadius, fontSize, letterSpacing, …). A
 * Symbol can't be structured-cloned, so posting a result that contains one throws
 * "Cannot unwrap symbol" / DataCloneError — failing the whole command even when
 * the mutation succeeded. This deep-replaces Symbols with the string `"mixed"`
 * (and drops functions, another non-cloneable) so every handler response is safe
 * to post. Plain data passes through structurally unchanged.
 *
 * Implemented with an explicit stack: deep node trees (node_info on a large
 * subtree) would otherwise overflow the sandbox call stack.
 */
type LeafResult = { isLeaf: true; value: any } | { isLeaf: false; value: undefined };

export function sanitizeForPostMessage(value: any): any {
    const classify = (v: any): LeafResult => {
        if (typeof v === "symbol") return { isLeaf: true, value: "mixed" };
        if (typeof v === "function") return { isLeaf: true, value: undefined };
        if (v === null || typeof v !== "object") return { isLeaf: true, value: v };
        return { isLeaf: false, value: undefined };
    };

    const root = classify(value);
    if (root.isLeaf) return root.value;

    // Only ancestors on the current path count as cycles; shared references
    // (the same object appearing in several result rows) must be preserved.
    const ancestors = new WeakSet<object>();
    const makeContainer = (src: any) => (Array.isArray(src) ? [] : {});
    const rootOut = makeContainer(value);
    ancestors.add(value);

    interface Frame {
        src: any;
        out: any;
        isArray: boolean;
        keys: string[];
        index: number;
    }

    const stack: Frame[] = [{
        src: value,
        out: rootOut,
        isArray: Array.isArray(value),
        keys: Array.isArray(value) ? [] : Object.keys(value),
        index: 0,
    }];

    while (stack.length > 0) {
        const frame = stack[stack.length - 1];
        const length = frame.isArray ? frame.src.length : frame.keys.length;
        if (frame.index >= length) {
            ancestors.delete(frame.src);
            stack.pop();
            continue;
        }
        const idx = frame.index++;
        const key: any = frame.isArray ? idx : frame.keys[idx];
        const childSrc = frame.src[key];
        const leaf = classify(childSrc);
        if (leaf.isLeaf) {
            frame.out[key] = leaf.value;
            continue;
        }
        if (ancestors.has(childSrc)) {
            frame.out[key] = undefined; // defensive: break true cycles only
            continue;
        }
        ancestors.add(childSrc);
        const childOut = makeContainer(childSrc);
        frame.out[key] = childOut;
        stack.push({
            src: childSrc,
            out: childOut,
            isArray: Array.isArray(childSrc),
            keys: Array.isArray(childSrc) ? [] : Object.keys(childSrc),
            index: 0,
        });
    }

    return rootOut;
}
