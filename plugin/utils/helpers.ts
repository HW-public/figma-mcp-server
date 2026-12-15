/**
 * General helper utilities for Figma plugin
 */

/**
 * Returns an array with unique items based on a predicate
 * @param {Array} arr - Input array
 * @param {Function|string} predicate - Function or property name to determine uniqueness
 * @returns {Array} Array with unique items
 */
export function uniqBy(arr: any, predicate: any) {
    const cb = typeof predicate === "function" ? predicate : (o: any) => o[predicate];
    return [
        ...arr
            .reduce((map: any, item: any) => {
                const key = item === null || item === undefined ? item : cb(item);

                map.has(key) || map.set(key, item);

                return map;
            }, new Map())
            .values(),
    ];
}

/**
 * Creates a promise that resolves after specified milliseconds
 * @param {number} ms - Milliseconds to delay
 * @returns {Promise} Promise that resolves after delay
 */
export function delay(ms: any) {
    return new Promise((resolve: any) => setTimeout(resolve, ms));
}

/**
 * Yields a macrotask so pending postMessage/progress frames flush without
 * relying on setTimeout, which Chromium throttles (up to 1/min) when the
 * Figma desktop window is backgrounded or occluded.
 */
export function yieldToEventLoop(): Promise<void> {
    if (typeof MessageChannel !== 'undefined') {
        return new Promise((resolve) => {
            const channel = new MessageChannel();
            channel.port1.onmessage = () => {
                channel.port1.close();
                channel.port2.close();
                resolve();
            };
            channel.port2.postMessage(null);
        });
    }
    return new Promise((resolve) => setTimeout(resolve, 0));
}
