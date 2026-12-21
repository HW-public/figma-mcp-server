"use strict";
(() => {
  // plugin/utils/errors.ts
  var UNKNOWN_ERROR = "UNKNOWN_ERROR";
  var ERRORS = {
    // Editable Scope Errors
    READ_ONLY_MODE: "Operation Denied: Figma Plugin in Read-Only Mode. Verify if user intends for changes to be made. If so, advise user to disconnect plugin, paste a link to the page/layer to be edited into Link to Selection field, then reconnect plugin.",
    OUTSIDE_SCOPE: "Operation Denied: Node outside editable scope. Verify if user intends for changes to be made to this particular node. If so, advise user to disconnect plugin, paste a link to this page/layer into Link to Selection field, then reconnect plugin.",
    PARENT_OUTSIDE_SCOPE: "Operation Denied: Parent outside editable scope. Verify if user intends for changes to be made to the parent node. If so, advise user to disconnect plugin, paste a link to the parent page/layer into Link to Selection field, then reconnect plugin.",
    CLONING_SOURCE_NODE_OUTSIDE_SCOPE: "Operation Denied: Node to be cloned is outside editable scope. Verify if user intends for this node to be cloned. If so, advise user to disconnect plugin, paste a link to this page/layer into Link to Selection field, then reconnect plugin.",
    SCOPE_DELETED: "Operation Denied: The specific Node set as the Editable Scope no longer exists/cannot be found. Advise user to disconnect the plugin and Select a new Editable Scope.",
    VARIABLE_EDITS_DISABLED: "Operation Denied: Variable editing is disabled. Ask the user to tick 'Allow AI Agent to modify Variables' in the Figma plugin and reconnect.",
    STYLE_EDITS_DISABLED: "Operation Denied: Style editing is disabled. Ask the user to tick 'Allow AI Agent to modify Styles' in the Figma plugin and reconnect.",
    // Node ID Errors
    NAME_MISMATCH: "Operation Denied: nodeName does not match name of nodeId. Refresh context & recheck to ensure correct nodeId is passed in.",
    // PARENT_NAME_MISSING / PARENT_NAME_MISMATCH moved to the REFUSALS factory
    // registry below (Q22, Rev 31 — distinct-cause coded pair). The merged
    // string that was here is superseded.
    // Parameter Errors
    MISSING_NODE_IDS: "Missing or Invalid nodeIds parameter",
    MISSING_TARGET_NODE_IDS: "Missing targetNodeIds parameter",
    MISSING_SOURCE_INSTANCE_ID: "Missing sourceInstanceId parameter",
    INVALID_TARGET_NODE_IDS: "targetNodeIds must be an array"
  };
  function formatFailedPageOperand(pageErrors) {
    if (!Array.isArray(pageErrors) || pageErrors.length === 0) {
      return "one or more pages";
    }
    const ids = [];
    for (const entry of pageErrors) {
      try {
        const id = entry && typeof entry === "object" ? entry.pageId : void 0;
        if (typeof id === "string" && id.length > 0) ids.push(id);
      } catch (e) {
      }
    }
    if (ids.length === 0) return `${pageErrors.length} page(s)`;
    return `page(s) ${ids.map((id) => `"${id}"`).join(", ")}`;
  }
  var REFUSALS = {
    // Phase 9's four D13 codes are NOT here by design (Change 5, P9-F3). They
    // are channel-admission refusals decided by the socket bridge before any
    // frame reaches Figma, so the plugin has no throw site for them and a
    // bundle-side copy would be dead weight in `code.js`. They live only in
    // `src/shared/channelProtocol.ts`; a regression asserts their absence here.
    // Phase 10's page-load entries are raised through pageLoad.ts and belong in
    // this plugin-origin registry.
    //
    // Page codes are operational failures, not safety refusals — no "Operation
    // Denied:" prefix (D9 reserves the prefix for policy/verification refusals).
    PAGE_LOAD_FAILED: (pageId, cause) => ({
      code: "PAGE_LOAD_FAILED",
      message: `Failed to load Figma page${pageId ? ` "${pageId}"` : ""} \u2014 it may be too large or temporarily unavailable. Retry the call; if the page keeps failing, list pages with page_info and continue with the pages that load.`,
      ...pageId || cause ? { details: { ...pageId ? { pageId } : {}, ...cause ? { cause } : {} } } : {}
    }),
    PAGE_NOT_FOUND: (pageId) => ({
      code: "PAGE_NOT_FOUND",
      message: `Page not found${pageId ? `: "${pageId}"` : ""} does not exist in this document. List pages with page_info and pass a page ID back verbatim.`,
      ...pageId ? { details: { pageId } } : {}
    }),
    TARGET_NOT_PAGE: (pageId, actualType) => ({
      code: "TARGET_NOT_PAGE",
      message: `Target${pageId ? ` "${pageId}"` : ""} is not a PAGE${actualType ? ` (resolved type: ${actualType})` : ""}. List pages with page_info and pass a page ID, not a node ID.`,
      ...pageId || actualType ? { details: { ...pageId ? { pageId } : {}, ...actualType ? { actualType } : {} } } : {}
    }),
    PAGE_LOAD_TIMEOUT: (pageId, timeoutMs) => ({
      code: "PAGE_LOAD_TIMEOUT",
      message: `Figma page${pageId ? ` "${pageId}"` : ""} did not load within the bounded per-page timeout. Retry the call; if the page keeps timing out, continue with the other pages and report the failing page to the user.`,
      ...pageId || timeoutMs ? { details: { ...pageId ? { pageId } : {}, ...timeoutMs ? { timeoutMs } : {} } } : {}
    }),
    // Change 8 (F2): a page that LOADED and then failed while being read is a
    // different cause from a page that would not load, and D9 requires distinct
    // causes to carry distinct codes and distinct recovery (the rule that split
    // PARENT_NAME_MISSING from PARENT_NAME_MISMATCH). Reusing PAGE_LOAD_FAILED
    // here told the agent to retry a page that had already loaded fine, which
    // is the wrong retry for a deterministic read failure.
    PAGE_SCAN_FAILED: (pageId, cause) => ({
      code: "PAGE_SCAN_FAILED",
      message: `Figma page${pageId ? ` "${pageId}"` : ""} loaded but could not be read to completion${cause ? ` (${cause})` : ""}. This is a read failure, not a load failure: retrying the identical call usually reproduces it. Narrow the request (a single page, a specific nodeId, or fewer properties) and report the failing page to the user if it persists.`,
      ...pageId || cause ? { details: { ...pageId ? { pageId } : {}, ...cause ? { cause } : {} } } : {}
    }),
    // The failing page IDs belong in the MESSAGE, not only in `details`: the
    // message is what an agent reads first, and "resolve the failing page in
    // Figma" is unfollowable without knowing which page. Retry is named first
    // because a page load can fail transiently — live on channel `gf32`
    // (2026-08-02) this refusal fired twice on a document whose pages all read
    // cleanly, and the third identical call succeeded.
    DOCUMENT_SCAN_INCOMPLETE: (pageErrors) => ({
      code: "DOCUMENT_SCAN_INCOMPLETE",
      message: `Operation Denied: Document scan incomplete because ${formatFailedPageOperand(pageErrors)} could not be loaded and read \u2014 a page error can never mean zero consumers, so the destructive operation was aborted. Nothing was deleted. Retry the same call: a page load can fail transiently. If it keeps failing, open ${Array.isArray(pageErrors) && pageErrors.length > 0 ? "that page" : "the failing page"} in Figma and retry once it loads; details.coverage.pageErrors carries each page's structured reason.`,
      ...Array.isArray(pageErrors) && pageErrors.length > 0 ? {
        details: {
          coverage: {
            complete: false,
            pageErrors
          }
        }
      } : {}
    }),
    // Change 8 (C1): the sibling outcome of the DOCUMENT_SCAN_INCOMPLETE gate.
    // "The scan completed and found consumers" was the one refusal on this tool
    // that returned a NON-error result carrying a bare `error` string, so the
    // model had to key on two different shapes for `error` and parse prose to
    // learn which nodes to unbind. It is a policy refusal like every other
    // "Operation Denied", so it is coded, thrown, and carries its consumer
    // evidence in `details` where the model can read it structurally.
    // The summary is a multi-line consumer listing that does not end in
    // punctuation, so the recovery gets its own line — live output on channel
    // 8mvc read "...on fields: fills Nothing was deleted."
    VARIABLE_IN_USE: (summary, variablesInUse) => ({
      code: "VARIABLE_IN_USE",
      message: `Operation Denied: ${summary}

Nothing was deleted. Read each listed consumer's current state with node_info (nodes), style_list (styles), or variable_list (aliasing variables), clear or rebind that reference, then retry this exact call. details.variablesInUse lists every consumer by variable ID.`,
      details: { variablesInUse }
    }),
    VARIABLE_NAME_MISSING: () => ({
      code: "VARIABLE_NAME_MISSING",
      message: "Operation Denied: currentVariableName is missing. Read the variable's current exact name with variable_list and pass it back verbatim."
    }),
    VARIABLE_NAME_MISMATCH: (storedName, received) => ({
      code: "VARIABLE_NAME_MISMATCH",
      message: `Operation Denied: currentVariableName does not match the variable's stored name \u2014 stored name "${storedName}", received currentVariableName "${received}". Read the current name with variable_list and pass it back verbatim.`
    }),
    COLLECTION_NAME_MISSING: () => ({
      code: "COLLECTION_NAME_MISSING",
      message: "Operation Denied: collectionName is missing. Read the collection's current exact name with variable_list and pass it back verbatim."
    }),
    COLLECTION_NAME_MISMATCH: (storedName, received) => ({
      code: "COLLECTION_NAME_MISMATCH",
      message: `Operation Denied: collectionName does not match the resolved collection's stored name \u2014 stored name "${storedName}", received collectionName "${received}". Read the current name with variable_list and pass it back verbatim.`
    }),
    STYLE_NAME_MISSING: () => ({
      code: "STYLE_NAME_MISSING",
      message: "Operation Denied: currentStyleName is missing. Read the style's current exact name with style_list and pass it back verbatim."
    }),
    STYLE_NAME_MISMATCH: (storedName, received) => ({
      code: "STYLE_NAME_MISMATCH",
      message: `Operation Denied: currentStyleName does not match the resolved style's stored name \u2014 stored name "${storedName}", received currentStyleName "${received}". Read the current name with style_list and pass it back verbatim.`
    }),
    VARIABLE_SCOPES_MISSING: () => ({
      code: "VARIABLE_SCOPES_MISSING",
      message: "Operation Denied: scopes is missing for CREATE_VARIABLE. Pass the allowed scopes explicitly \u2014 supply an empty array to deliberately set none; omission is rejected."
    }),
    // D6 parent verification (Q22, Rev 31) — distinct causes, so an agent that
    // omits the name is not steered into swapping a correct parentId.
    PARENT_NAME_MISSING: () => ({
      code: "PARENT_NAME_MISSING",
      message: "Operation Denied: parentNodeName is missing. Read the parent node's current exact name with node_info and pass it back verbatim."
    }),
    PARENT_NAME_MISMATCH: (storedName, received) => ({
      code: "PARENT_NAME_MISMATCH",
      message: `Operation Denied: parentNodeName does not match the parent's stored name \u2014 stored name "${storedName}", received parentNodeName "${received}". Read the parent's current name with node_info and pass it back verbatim.`
    }),
    // D10 annotation-category verification (Q30, Rev 46). A category ID can only
    // be checked against the document, so — unlike a duplicate target (Q23) —
    // this is a coded execution refusal, not a Layer 1 payload rejection.
    ANNOTATION_CATEGORY_NOT_FOUND: (received) => ({
      code: "ANNOTATION_CATEGORY_NOT_FOUND",
      message: `Operation Denied: categoryId does not resolve to an annotation category in this document \u2014 received categoryId "${received}". List the file's categories with annotation_list (includeCategories: true) and pass a returned category ID back verbatim, or omit categoryId entirely.`
    })
  };
  function withPartialDisclosure(e, whatChanged, before) {
    const base = getStructuredError(e);
    return {
      code: base.code,
      message: `${base.message} Partial mutation: ${whatChanged}`,
      details: { ...base.details || {}, partialMutation: true, whatChanged, before }
    };
  }
  function formatScopeError(errorMessage, scopeRootId) {
    return `${errorMessage} (Current Editable Scope Node ID: ${scopeRootId || "None"})`;
  }
  function describeError(e) {
    const fallback = "Error executing command";
    if (e == null) return fallback;
    if (typeof e === "string") {
      const message = e.trim();
      return message || fallback;
    }
    let rawMessage;
    let rawName;
    try {
      rawMessage = e.message;
      rawName = e.name;
    } catch (e2) {
    }
    if (typeof rawMessage === "string") {
      const message = rawMessage.trim();
      if (!message) return fallback;
      const name2 = typeof rawName === "string" ? rawName.trim() : "";
      return name2 && name2 !== "Error" ? `${name2}: ${message}` : message;
    }
    try {
      if (typeof e.toString === "function") {
        const rendered = e.toString();
        if (typeof rendered === "string") {
          const message = rendered.trim();
          if (message && message !== "[object Object]") return message;
        }
      }
    } catch (e2) {
    }
    try {
      const json = JSON.stringify(e);
      if (json && json !== "{}") return json;
    } catch (e2) {
    }
    const name = typeof rawName === "string" ? rawName.trim() : "";
    return name || fallback;
  }
  function notifyBestEffort(message) {
    try {
      figma.notify(message);
    } catch (error) {
      console.warn(`Notification delivery failed (ignored): ${describeError(error)}`);
    }
  }
  function readErrorProperty(value, property) {
    try {
      return {
        readable: true,
        value: value[property]
      };
    } catch (e) {
      return { readable: false };
    }
  }
  function copyReadableErrorDetails(value) {
    if (value === void 0) return void 0;
    if (value === null || typeof value !== "object") return value;
    try {
      if (Array.isArray(value)) return [...value];
      return { ...value };
    } catch (e) {
      return void 0;
    }
  }
  function structuredErrorFromObject(value) {
    if (value === null || typeof value !== "object") return null;
    const codeRead = readErrorProperty(value, "code");
    if (!codeRead.readable || typeof codeRead.value !== "string") return null;
    const messageRead = readErrorProperty(value, "message");
    const detailsRead = readErrorProperty(value, "details");
    const result = {
      code: codeRead.value,
      message: messageRead.readable && typeof messageRead.value === "string" && messageRead.value.length > 0 ? messageRead.value : "Error executing command"
    };
    if (detailsRead.readable) {
      const details = copyReadableErrorDetails(detailsRead.value);
      if (details !== void 0) result.details = details;
    }
    return result;
  }
  function getStructuredError(e) {
    const direct = structuredErrorFromObject(e);
    if (direct) return direct;
    if (e !== null && typeof e === "object") {
      const nestedRead = readErrorProperty(e, "error");
      if (nestedRead.readable) {
        const nested = structuredErrorFromObject(nestedRead.value);
        if (nested) return nested;
      }
    }
    return { code: UNKNOWN_ERROR, message: describeError(e) };
  }

  // plugin/utils/helpers.ts
  function uniqBy(arr, predicate) {
    const cb = typeof predicate === "function" ? predicate : (o) => o[predicate];
    return [
      ...arr.reduce((map, item) => {
        const key = item === null || item === void 0 ? item : cb(item);
        map.has(key) || map.set(key, item);
        return map;
      }, /* @__PURE__ */ new Map()).values()
    ];
  }
  var YIELD_FALLBACK_MS = 250;
  var yieldSeq = 0;
  var pendingYields = /* @__PURE__ */ new Map();
  function resolveYieldPong(seq) {
    const done = pendingYields.get(seq);
    if (done) {
      pendingYields.delete(seq);
      done();
    }
  }
  function yieldToEventLoop() {
    return new Promise((resolve) => {
      if (typeof figma === "undefined" || !figma.ui || typeof figma.ui.postMessage !== "function") {
        setTimeout(resolve, 0);
        return;
      }
      const seq = `y${++yieldSeq}`;
      let settled = false;
      let timer;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        pendingYields.delete(seq);
        resolve();
      };
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        pendingYields.delete(seq);
        setTimeout(resolve, 0);
      }, YIELD_FALLBACK_MS);
      pendingYields.set(seq, finish);
      try {
        figma.ui.postMessage({ type: "__yield_ping", seq });
      } catch (e) {
        finish();
      }
    });
  }

  // plugin/utils/progressUtils.ts
  function generateCommandId() {
    return "cmd_" + Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
  }
  async function sendProgressUpdate(commandId, commandType, status, progress, totalItems, processedItems, message, payload = null) {
    const update = {
      type: "command_progress",
      commandId,
      commandType,
      status,
      progress,
      totalItems,
      processedItems,
      message,
      timestamp: Date.now()
    };
    if (payload) {
      if (payload.currentChunk !== void 0 && payload.totalChunks !== void 0) {
        update.currentChunk = payload.currentChunk;
        update.totalChunks = payload.totalChunks;
        update.chunkSize = payload.chunkSize;
      }
      update.payload = payload;
    }
    try {
      figma.ui.postMessage(update);
      await yieldToEventLoop();
    } catch (err) {
      console.warn(`Progress update delivery failed (ignored): ${describeError(err)}`);
    }
    console.log(`Progress update: ${status} - ${progress}% - ${message}`);
    return update;
  }

  // plugin/utils/sanitize.ts
  function sanitizeForPostMessage(value) {
    const classify = (v) => {
      if (typeof v === "symbol") return { isLeaf: true, value: "mixed" };
      if (typeof v === "function") return { isLeaf: true, value: void 0 };
      if (v === null || typeof v !== "object") return { isLeaf: true, value: v };
      return { isLeaf: false, value: void 0 };
    };
    const root = classify(value);
    if (root.isLeaf) return root.value;
    const ancestors = /* @__PURE__ */ new WeakSet();
    const makeContainer = (src) => Array.isArray(src) ? [] : {};
    const rootOut = makeContainer(value);
    ancestors.add(value);
    const stack = [{
      src: value,
      out: rootOut,
      isArray: Array.isArray(value),
      keys: Array.isArray(value) ? [] : Object.keys(value),
      index: 0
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
      const key = frame.isArray ? idx : frame.keys[idx];
      const childSrc = frame.src[key];
      const leaf = classify(childSrc);
      if (leaf.isLeaf) {
        frame.out[key] = leaf.value;
        continue;
      }
      if (ancestors.has(childSrc)) {
        frame.out[key] = void 0;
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
        index: 0
      });
    }
    return rootOut;
  }

  // plugin/utils/nodeFields.generated.ts
  var NODE_DATA_FIELDS = [
    "absoluteBoundingBox",
    "absoluteRenderBounds",
    "absoluteTransform",
    "annotations",
    "arcData",
    "authorName",
    "authorVisible",
    "autoRename",
    "backgroundStyleId",
    "backgrounds",
    "blendMode",
    "booleanOperation",
    "bottomLeftRadius",
    "bottomRightRadius",
    "boundVariables",
    "characters",
    "clipsContent",
    "code",
    "codeLanguage",
    "complexStrokeProperties",
    "componentProperties",
    "componentPropertyDefinitions",
    "componentPropertyReferences",
    "connectorEnd",
    "connectorEndStrokeCap",
    "connectorLineType",
    "connectorStart",
    "connectorStartStrokeCap",
    "constrainProportions",
    "constraints",
    "cornerRadius",
    "cornerSmoothing",
    "counterAxisAlignContent",
    "counterAxisAlignItems",
    "counterAxisSizingMode",
    "counterAxisSpacing",
    "dashPattern",
    "description",
    "descriptionMarkdown",
    "detachedInfo",
    "devStatus",
    "documentationLinks",
    "effectStyleId",
    "effects",
    "embedData",
    "expanded",
    "explicitVariableModes",
    "exportSettings",
    "fillGeometry",
    "fillStyleId",
    "fills",
    "fontName",
    "fontSize",
    "fontWeight",
    "gridChildHorizontalAlign",
    "gridChildVerticalAlign",
    "gridColumnAnchorIndex",
    "gridColumnCount",
    "gridColumnGap",
    "gridColumnSizes",
    "gridColumnSpan",
    "gridRowAnchorIndex",
    "gridRowCount",
    "gridRowGap",
    "gridRowSizes",
    "gridRowSpan",
    "gridStyleId",
    "guides",
    "handleMirroring",
    "hangingList",
    "hangingPunctuation",
    "hasMissingFont",
    "height",
    "horizontalPadding",
    "hyperlink",
    "inferredAutoLayout",
    "inferredVariables",
    "innerRadius",
    "interactiveSlideElementType",
    "isAsset",
    "isExposedInstance",
    "isMask",
    "isSkippedSlide",
    "isWideWidth",
    "itemReverseZIndex",
    "itemSpacing",
    "key",
    "layoutAlign",
    "layoutGrids",
    "layoutGrow",
    "layoutMode",
    "layoutPositioning",
    "layoutSizingHorizontal",
    "layoutSizingVertical",
    "layoutWrap",
    "leadingTrim",
    "letterSpacing",
    "lineHeight",
    "linkUnfurlData",
    "listSpacing",
    "locked",
    "maskType",
    "maxHeight",
    "maxLines",
    "maxWidth",
    "mediaData",
    "minHeight",
    "minWidth",
    "numColumns",
    "numRows",
    "numberOfFixedChildren",
    "opacity",
    "openTypeFeatures",
    "overflowDirection",
    "overlayBackground",
    "overlayBackgroundInteraction",
    "overlayPositionType",
    "overrides",
    "paddingBottom",
    "paddingLeft",
    "paddingRight",
    "paddingTop",
    "paragraphIndent",
    "paragraphSpacing",
    "pointCount",
    "primaryAxisAlignItems",
    "primaryAxisSizingMode",
    "reactions",
    "relativeTransform",
    "remote",
    "removed",
    "resolvedVariableModes",
    "rotation",
    "scaleFactor",
    "sectionContentsHidden",
    "shapeType",
    "strokeAlign",
    "strokeBottomWeight",
    "strokeCap",
    "strokeGeometry",
    "strokeJoin",
    "strokeLeftWeight",
    "strokeMiterLimit",
    "strokeRightWeight",
    "strokeStyleId",
    "strokeTopWeight",
    "strokeWeight",
    "strokes",
    "strokesIncludedInLayout",
    "targetAspectRatio",
    "textAlignHorizontal",
    "textAlignVertical",
    "textAutoResize",
    "textCase",
    "textDecoration",
    "textDecorationColor",
    "textDecorationOffset",
    "textDecorationSkipInk",
    "textDecorationStyle",
    "textDecorationThickness",
    "textPathStartData",
    "textStyleId",
    "textTruncation",
    "topLeftRadius",
    "topRightRadius",
    "transformModifiers",
    "variableWidthStrokeProperties",
    "variantGroupProperties",
    "variantProperties",
    "vectorNetwork",
    "vectorPaths",
    "verticalPadding",
    "visible",
    "widgetId",
    "widgetSyncedState",
    "width",
    "x",
    "y"
  ];

  // plugin/utils/nodeUtils.ts
  var RESOLVED_NODE_REFS = [
    "parent",
    "mainComponent",
    "instances",
    "exposedInstances",
    "stuckNodes",
    "attachedConnectors"
  ];
  var SAFE_LIST_PROPERTIES = /* @__PURE__ */ new Set([
    "id",
    "name",
    "type",
    "children",
    ...NODE_DATA_FIELDS,
    ...RESOLVED_NODE_REFS
  ]);
  function buildPathArray(node) {
    const path = [];
    let current = node.parent;
    while (current && current.type !== "DOCUMENT") {
      path.unshift([current.type, current.id, current.name]);
      if (current.type === "PAGE") break;
      current = current.parent;
    }
    return path;
  }
  function getContainingPageNode(node) {
    let current = node;
    while (current) {
      if (current.type === "PAGE") {
        return current;
      }
      if (current.type === "DOCUMENT") {
        return null;
      }
      current = current.parent;
    }
    return null;
  }
  function countDescendants(node) {
    let count = 0;
    if (!node || !("children" in node) || !Array.isArray(node.children)) {
      return 0;
    }
    const stack = node.children.slice();
    while (stack.length > 0) {
      const current = stack.pop();
      count++;
      if (current && "children" in current && Array.isArray(current.children)) {
        for (const child of current.children) {
          stack.push(child);
        }
      }
    }
    return count;
  }
  function findLockedAncestor(node) {
    let current = node;
    while (current && current.type !== "DOCUMENT") {
      if (current.locked === true) {
        return current;
      }
      current = current.parent;
    }
    return null;
  }
  function findInstanceAncestor(node) {
    let current = node == null ? void 0 : node.parent;
    while (current && current.type !== "DOCUMENT") {
      if (current.type === "INSTANCE") {
        return current;
      }
      current = current.parent;
    }
    return null;
  }
  function assertNotLocked(node) {
    const lockedAncestor = findLockedAncestor(node);
    if (lockedAncestor) {
      throw new Error(`Operation Denied: Node '${node.name}' (or one of its ancestors, '${lockedAncestor.name}') is locked. Unlock the layer in Figma, or ask the user to unlock it, before editing.`);
    }
  }
  function assertNotInstanceInterior(node, verb) {
    const instanceAncestor = findInstanceAncestor(node);
    if (instanceAncestor) {
      throw new Error(`Operation Denied: Node '${node.name}' is inside a component instance ('${instanceAncestor.name}') and cannot be ${verb} directly. Edit the main component, or use instance overrides.`);
    }
  }
  function assertNotInstanceParent(parent, verb) {
    if (parent.type === "INSTANCE") {
      throw new Error(`Operation Denied: Node '${parent.name}' is a component instance and cannot be ${verb} directly. Edit the main component, or use instance overrides.`);
    }
    assertNotInstanceInterior(parent, verb);
  }
  function isAncestorOf(maybeAncestor, node) {
    if (!maybeAncestor || !node) return false;
    let current = node == null ? void 0 : node.parent;
    while (current && current.type !== "DOCUMENT") {
      if (current.id === maybeAncestor.id) {
        return true;
      }
      current = current.parent;
    }
    return false;
  }
  function readDuringRecovery(reader, fallback) {
    try {
      return reader();
    } catch (e) {
      return fallback;
    }
  }
  function reportRecoveryError(...args) {
    try {
      console.error(...args);
    } catch (e) {
    }
  }
  function removeUncommitted(node, context) {
    if (!node) return true;
    if (readDuringRecovery(() => node.removed === true, false)) return true;
    const remove = readDuringRecovery(
      () => typeof node.remove === "function" ? node.remove : null,
      null
    );
    if (!remove) {
      reportRecoveryError(`${context}: the uncommitted node has no readable remove() method; cleanup could not be confirmed`);
      return false;
    }
    try {
      remove.call(node);
    } catch (cleanupError) {
      reportRecoveryError(`${context}: failed to remove the uncommitted node during cleanup`, cleanupError);
      return false;
    }
    if (readDuringRecovery(() => node.removed === true, false)) return true;
    reportRecoveryError(`${context}: remove() returned but the uncommitted node still survives`);
    return false;
  }
  function getCreatorSurvivorEvidence(node, verifiedParentId) {
    const unreadableParent = {};
    const parent = readDuringRecovery(
      () => node.parent,
      unreadableParent
    );
    let survivingParentState;
    let survivingParentId;
    if (parent === unreadableParent || parent === void 0) {
      survivingParentState = "unknown";
      survivingParentId = null;
    } else if (parent === null) {
      survivingParentState = "detached";
      survivingParentId = null;
    } else {
      const unreadableParentId = {};
      const parentId = readDuringRecovery(
        () => typeof parent.id === "string" ? parent.id : unreadableParentId,
        unreadableParentId
      );
      if (parentId === unreadableParentId) {
        survivingParentState = "unknown";
        survivingParentId = null;
      } else {
        survivingParentState = "located";
        survivingParentId = parentId;
      }
    }
    return {
      survivingNodeId: readDuringRecovery(
        () => typeof node.id === "string" ? node.id : "unknown",
        "unknown"
      ),
      survivingNodeName: readDuringRecovery(
        () => typeof node.name === "string" ? node.name : "unknown",
        "unknown"
      ),
      survivingNodeType: readDuringRecovery(
        () => typeof node.type === "string" ? node.type : "unknown",
        "unknown"
      ),
      survivingParentState,
      survivingParentId,
      verifiedParentId
    };
  }
  function describeCreatorSurvivorParent(evidence) {
    if (evidence.survivingParentState === "located") {
      return `'${evidence.survivingParentId}'`;
    }
    if (evidence.survivingParentState === "detached") {
      return "detached/null";
    }
    return "unknown (the parent could not be read safely)";
  }
  async function getAbsoluteOffset(node) {
    let offsetX = 0;
    let offsetY = 0;
    let current = node;
    while (current && current.type !== "PAGE" && current.type !== "DOCUMENT") {
      if ("x" in current && "y" in current) {
        offsetX += current.x;
        offsetY += current.y;
      }
      current = current.parent;
    }
    return { x: offsetX, y: offsetY };
  }
  function rethrowAfterCreatorCleanup(error, node, context, verifiedParentId) {
    if (removeUncommitted(node, context)) {
      throw error;
    }
    const evidence = getCreatorSurvivorEvidence(node, verifiedParentId);
    throw withPartialDisclosure(
      error,
      `${context} created node '${evidence.survivingNodeName}' (${evidence.survivingNodeId}) survives because cleanup could not remove it; its current parent is ${describeCreatorSurvivorParent(evidence)}.`,
      evidence
    );
  }

  // plugin/utils/pageLoad.ts
  var PAGE_LOAD_TIMEOUT_MS = 1e4;
  function toConnectPayloadError(error) {
    return {
      errorCode: error.code,
      errorMessage: error.message,
      ...error.details !== void 0 ? { details: error.details } : {}
    };
  }
  function createPageLoadCoordinator(timeoutMs = PAGE_LOAD_TIMEOUT_MS) {
    const boundedTimeoutMs = Math.max(1, timeoutMs);
    const pageLoads = /* @__PURE__ */ new Map();
    const pageResolutions = /* @__PURE__ */ new Map();
    const pageErrors = /* @__PURE__ */ new Map();
    const attemptedPages = /* @__PURE__ */ new Set();
    const recordError = (pageId, error, reason) => {
      attemptedPages.add(pageId);
      if (!pageErrors.has(pageId)) {
        pageErrors.set(pageId, { pageId, error });
      }
      return { ok: false, error, reason };
    };
    const load = (page) => {
      attemptedPages.add(page.id);
      const cached = pageLoads.get(page.id);
      if (cached) return cached;
      const attempt = new Promise((resolve) => {
        let acceptingSettlement = true;
        const finish = (result) => {
          if (!acceptingSettlement) return;
          acceptingSettlement = false;
          clearTimeout(timer);
          resolve(result);
        };
        const timer = setTimeout(() => {
          if (!acceptingSettlement) return;
          acceptingSettlement = false;
          resolve(recordError(
            page.id,
            REFUSALS.PAGE_LOAD_TIMEOUT(page.id, boundedTimeoutMs),
            "timeout"
          ));
        }, boundedTimeoutMs);
        Promise.resolve().then(() => page.loadAsync()).then(
          () => finish({ ok: true, page }),
          (error) => finish(recordError(
            page.id,
            REFUSALS.PAGE_LOAD_FAILED(page.id, describeError(error)),
            "load_failed"
          ))
        );
      });
      pageLoads.set(page.id, attempt);
      return attempt;
    };
    const resolvePage = (pageId) => {
      const cached = pageResolutions.get(pageId);
      if (cached) return cached;
      const resolution = (async () => {
        var _a;
        attemptedPages.add(pageId);
        let node;
        try {
          node = await figma.getNodeByIdAsync(pageId);
        } catch (error) {
          return recordError(
            pageId,
            REFUSALS.PAGE_LOAD_FAILED(pageId, describeError(error)),
            "load_failed"
          );
        }
        if (!node) {
          return recordError(
            pageId,
            REFUSALS.PAGE_NOT_FOUND(pageId),
            "not_found"
          );
        }
        if (node.type !== "PAGE") {
          return recordError(
            pageId,
            REFUSALS.TARGET_NOT_PAGE(pageId, node.type),
            "not_page"
          );
        }
        let documentRootId;
        try {
          documentRootId = figma.root.id;
        } catch (error) {
          return recordError(
            pageId,
            REFUSALS.PAGE_LOAD_FAILED(
              pageId,
              `document root identity could not be verified: ${describeError(error)}`
            ),
            "load_failed"
          );
        }
        let parentId;
        try {
          parentId = (_a = node.parent) == null ? void 0 : _a.id;
        } catch (error) {
          return recordError(
            pageId,
            REFUSALS.PAGE_LOAD_FAILED(
              pageId,
              `direct document parent could not be verified: ${describeError(error)}`
            ),
            "load_failed"
          );
        }
        if (parentId !== documentRootId) {
          return recordError(
            pageId,
            REFUSALS.TARGET_NOT_PAGE(
              pageId,
              "PAGE, but not a direct child of the document root"
            ),
            "not_page"
          );
        }
        return load(node);
      })();
      pageResolutions.set(pageId, resolution);
      return resolution;
    };
    return {
      load,
      resolve: resolvePage,
      async require(pageId) {
        const result = await resolvePage(pageId);
        if (!result.ok) {
          throw result.error;
        }
        return result.page;
      },
      // Every caller of `fail` has already loaded the page successfully and
      // then failed while READING it, so this is PAGE_SCAN_FAILED, not
      // PAGE_LOAD_FAILED (Change 8, F2). The originating cause is preserved
      // in `details.cause` either way.
      fail(pageId, cause) {
        return recordError(
          pageId,
          REFUSALS.PAGE_SCAN_FAILED(pageId, describeError(cause)),
          "scan_failed"
        );
      },
      coverage() {
        const errors = Array.from(pageErrors.values());
        return {
          complete: errors.length === 0,
          pagesAttempted: attemptedPages.size,
          pageErrors: errors
        };
      }
    };
  }

  // plugin/handlers/nodeReaders.ts
  var DEFAULT_MAX_NODES = 1e3;
  var MAX_MAX_NODES = 5e4;
  var BUDGET_EXHAUSTED = /* @__PURE__ */ Symbol("BUDGET_EXHAUSTED");
  function createPropertyLookupContext() {
    return {
      exportCache: /* @__PURE__ */ new Map(),
      styleNames: /* @__PURE__ */ new Map(),
      variableNames: /* @__PURE__ */ new Map(),
      variableCollections: /* @__PURE__ */ new Map()
    };
  }
  function resolveVariableName(variableId, context) {
    let pending = context.variableNames.get(variableId);
    if (!pending) {
      pending = figma.variables.getVariableByIdAsync(variableId).then((variable) => variable ? variable.name : "Unknown Variable").catch(() => "Unknown Variable");
      context.variableNames.set(variableId, pending);
    }
    return pending;
  }
  function resolveStyleName(styleId, context) {
    let pending = context.styleNames.get(styleId);
    if (!pending) {
      pending = figma.getStyleByIdAsync(styleId).then((style) => style ? style.name : "Unknown Style").catch(() => "Unknown Style");
      context.styleNames.set(styleId, pending);
    }
    return pending;
  }
  function resolveVariableCollection(collectionId, context) {
    let pending = context.variableCollections.get(collectionId);
    if (!pending) {
      pending = figma.variables.getVariableCollectionByIdAsync(collectionId).catch(() => null);
      context.variableCollections.set(collectionId, pending);
    }
    return pending;
  }
  async function getPagesInfo(params, pageLoads = createPageLoadCoordinator()) {
    const { pageIds, commandId } = params || {};
    const documentId = figma.root.id;
    const documentName = figma.root.name;
    const pageCount = figma.root.children.length;
    if (!pageIds || !Array.isArray(pageIds) || pageIds.length === 0) {
      const pages2 = figma.root.children.map((p) => ({
        pageId: p.id,
        pageName: p.name
      }));
      return {
        documentId,
        documentName,
        pageCount,
        pages: pages2,
        coverage: pageLoads.coverage()
      };
    }
    const seen = /* @__PURE__ */ new Set();
    const orderedIds = pageIds.filter((id) => !seen.has(id) && (seen.add(id), true));
    const pages = [];
    const missingPageIds = [];
    if (commandId) {
      await sendProgressUpdate(
        commandId,
        "get_pages_info",
        "started",
        0,
        orderedIds.length,
        0,
        `Starting page info retrieval for ${orderedIds.length} pages`
      );
    }
    let processedItems = 0;
    for (const id of orderedIds) {
      const loaded = await pageLoads.resolve(id);
      if (loaded.ok) {
        const node = loaded.page;
        try {
          pages.push({
            pageId: node.id,
            pageName: node.name,
            descendantCount: countDescendants(node),
            children: node.children.map((child) => ({
              id: child.id,
              name: child.name,
              type: child.type
            }))
          });
        } catch (error) {
          pageLoads.fail(node.id, error);
          missingPageIds.push(id);
        }
      } else {
        missingPageIds.push(id);
      }
      processedItems++;
      if (commandId) {
        await sendProgressUpdate(
          commandId,
          "get_pages_info",
          "in_progress",
          Math.round(processedItems / orderedIds.length * 100),
          orderedIds.length,
          processedItems,
          `Processed ${processedItems}/${orderedIds.length} pages`
        );
      }
    }
    if (commandId) {
      await sendProgressUpdate(
        commandId,
        "get_pages_info",
        "completed",
        100,
        orderedIds.length,
        processedItems,
        `Completed retrieving page info`
      );
    }
    return {
      documentId,
      documentName,
      pageCount,
      pages,
      missingPageIds,
      coverage: pageLoads.coverage()
    };
  }
  async function getNodesInfoParallel(uniqueIds, properties, filter, maxDepth, concurrencyLimit, commandId, context, stats, pageLoads, budget) {
    const results = new Array(uniqueIds.length);
    let nextIndex = 0;
    let completedCount = 0;
    let lastEmittedPercentage = 0;
    const runWorker = async () => {
      while (true) {
        const index = nextIndex++;
        if (index >= uniqueIds.length) {
          break;
        }
        const id = uniqueIds[index];
        let containingPage = null;
        try {
          const node = await figma.getNodeByIdAsync(id);
          if (!node) {
            results[index] = { missing: true, id };
          } else {
            containingPage = getContainingPageNode(node);
            if (containingPage) {
              const loaded = await pageLoads.load(containingPage);
              if (!loaded.ok) {
                results[index] = {
                  pageFailed: true,
                  id,
                  pageId: containingPage.id
                };
                continue;
              }
            }
            const mappedSubtree = await mapNodeRecursive(
              node,
              0,
              maxDepth,
              properties,
              filter,
              context,
              stats,
              pageLoads,
              budget
            );
            let entry;
            if (mappedSubtree === BUDGET_EXHAUSTED) {
              entry = {
                id: node.id,
                name: node.name,
                type: node.type,
                truncated: true
              };
            } else {
              entry = mappedSubtree;
              if (!entry) {
                entry = {
                  id: node.id,
                  name: node.name,
                  type: node.type
                };
                if (Array.isArray(properties) && properties.length > 0) {
                  const props = await extractProperties(node, properties, context);
                  if (Object.keys(props).length > 0) {
                    entry.properties = props;
                  }
                }
              }
            }
            entry.path = buildPathArray(node);
            if (node.type !== "DOCUMENT" && entry.descendantCount === void 0) {
              entry.descendantCount = countDescendants(node);
            }
            results[index] = entry;
          }
        } catch (error) {
          console.error(`[getNodesInfoParallel] Error processing node ${id}: ${describeError(error)}`);
          if (containingPage) {
            pageLoads.fail(containingPage.id, error);
            results[index] = {
              pageFailed: true,
              id,
              pageId: containingPage.id
            };
          } else {
            results[index] = { missing: true, id };
          }
        } finally {
          completedCount++;
          if (commandId && uniqueIds.length > 1) {
            const rawPercentage = Math.round(completedCount / uniqueIds.length * 100);
            const progressPercent = Math.max(lastEmittedPercentage, rawPercentage);
            lastEmittedPercentage = progressPercent;
            await sendProgressUpdate(
              commandId,
              "get_nodes_info",
              "in_progress",
              progressPercent,
              uniqueIds.length,
              completedCount,
              `Processed ${completedCount}/${uniqueIds.length} top-level nodes`
            );
            await yieldToEventLoop();
          }
        }
      }
    };
    const poolLimit = Math.min(concurrencyLimit, uniqueIds.length);
    const workers = [];
    for (let i = 0; i < poolLimit; i++) {
      workers.push(runWorker());
    }
    await Promise.all(workers);
    const nodes = [];
    const missingNodeIds = [];
    const pageFailedNodes = [];
    for (let i = 0; i < uniqueIds.length; i++) {
      const res = results[i];
      if (res && res.missing) {
        missingNodeIds.push(res.id);
      } else if (res && res.pageFailed) {
        pageFailedNodes.push({ nodeId: res.id, pageId: res.pageId });
      } else if (res) {
        nodes.push(res);
      }
    }
    return { nodes, missingNodeIds, pageFailedNodes, truncated: budget.truncated };
  }
  async function getNodesInfo(params, pageLoads = createPageLoadCoordinator()) {
    const {
      nodeIds = [],
      properties = [],
      filter = {},
      maxDepth,
      concurrencyLimit = 4,
      maxNodes,
      commandId
    } = params || {};
    try {
      const seen = /* @__PURE__ */ new Set();
      const uniqueIds = (Array.isArray(nodeIds) ? nodeIds : []).filter(
        (id) => id && typeof id === "string" && !seen.has(id) && (seen.add(id), true)
      );
      if (commandId) {
        await sendProgressUpdate(
          commandId,
          "get_nodes_info",
          "started",
          0,
          uniqueIds.length,
          0,
          `Starting node info retrieval for ${uniqueIds.length} nodes`
        );
      }
      const context = createPropertyLookupContext();
      const stats = { processed: 0, commandId };
      const limit = Math.max(1, typeof concurrencyLimit === "number" ? concurrencyLimit : 4);
      const requestedMaxNodes = typeof maxNodes === "number" && Number.isFinite(maxNodes) ? Math.floor(maxNodes) : DEFAULT_MAX_NODES;
      const budget = {
        maxNodes: Math.max(1, Math.min(MAX_MAX_NODES, requestedMaxNodes)),
        visited: 0,
        truncated: false
      };
      const { nodes, missingNodeIds, pageFailedNodes, truncated } = await getNodesInfoParallel(
        uniqueIds,
        properties,
        filter,
        maxDepth,
        limit,
        commandId,
        context,
        stats,
        pageLoads,
        budget
      );
      if (commandId) {
        await sendProgressUpdate(
          commandId,
          "get_nodes_info",
          "completed",
          100,
          uniqueIds.length,
          uniqueIds.length,
          `Successfully processed ${nodes.length} nodes (${missingNodeIds.length} missing, ${pageFailedNodes.length} unreadable)`
        );
      }
      return {
        nodes,
        missingNodeIds: missingNodeIds.length > 0 ? missingNodeIds : void 0,
        pageFailedNodes: pageFailedNodes.length > 0 ? pageFailedNodes : void 0,
        truncated: truncated || void 0,
        coverage: pageLoads.coverage()
      };
    } catch (error) {
      console.error(`[getNodesInfo] Error: ${describeError(error)}`);
      throw error;
    }
  }
  async function mapNodeRecursive(node, depth, maxDepth, requestedProps, filter, context, progressTracker, pageLoads, budget) {
    if (node.type === "PAGE") {
      const loaded = await pageLoads.load(node);
      if (!loaded.ok) {
        return null;
      }
    }
    progressTracker.processed++;
    if (progressTracker.processed % 25 === 0) {
      if (progressTracker.commandId) {
        await sendProgressUpdate(
          progressTracker.commandId,
          "get_nodes_info",
          "in_progress",
          0,
          // Global percentage is hard to calculate for recursive walk
          0,
          progressTracker.processed,
          `Traversed ${progressTracker.processed} total nodes...`
        );
      }
      await yieldToEventLoop();
    }
    const matchesFilter2 = checkFilterMatch(node, filter);
    const hasChildren = "children" in node && node.children.length > 0;
    const shouldRecurse = maxDepth === void 0 || depth < maxDepth;
    const children = [];
    let hasMatchingDescendant = false;
    let truncated = false;
    if (hasChildren && shouldRecurse) {
      for (const child of node.children) {
        if (budget.visited >= budget.maxNodes) {
          budget.truncated = true;
          truncated = true;
          break;
        }
        budget.visited++;
        let mappedChild;
        try {
          mappedChild = await mapNodeRecursive(
            child,
            depth + 1,
            maxDepth,
            requestedProps,
            filter,
            context,
            progressTracker,
            pageLoads,
            budget
          );
        } catch (error) {
          if (child.type === "PAGE") {
            pageLoads.fail(child.id, error);
            mappedChild = null;
          } else {
            throw error;
          }
        }
        if (mappedChild === BUDGET_EXHAUSTED) {
          truncated = true;
          break;
        }
        if (mappedChild) {
          children.push(mappedChild);
          hasMatchingDescendant = true;
        }
      }
    }
    if (!matchesFilter2 && !hasMatchingDescendant) {
      return truncated ? BUDGET_EXHAUSTED : null;
    }
    let properties;
    if (matchesFilter2 && requestedProps.length > 0) {
      properties = await extractProperties(node, requestedProps, context);
    }
    const entry = {
      id: node.id,
      name: node.name,
      type: node.type
    };
    if (children.length > 0) {
      entry.children = children;
    }
    if (truncated) {
      entry.truncated = true;
    }
    if (properties && Object.keys(properties).length > 0) {
      entry.properties = properties;
    }
    if (!shouldRecurse && node.type !== "DOCUMENT") {
      entry.descendantCount = hasChildren ? countDescendants(node) : 0;
    }
    return entry;
  }
  function checkFilterMatch(node, filter) {
    if (!filter || Object.keys(filter).length === 0) return true;
    if (filter.type && Array.isArray(filter.type) && filter.type.length > 0) {
      if (!filter.type.includes(node.type)) return false;
    }
    if (filter.layoutMode && Array.isArray(filter.layoutMode) && filter.layoutMode.length > 0) {
      const nodeLayoutMode = node.layoutMode || "NONE";
      if (!filter.layoutMode.includes(nodeLayoutMode)) return false;
    }
    return true;
  }
  async function resolveVariableAliases(obj, context) {
    if (obj === null || obj === void 0) {
      return obj;
    }
    if (Array.isArray(obj)) {
      const items = await Promise.all(obj.map((item) => resolveVariableAliases(item, context)));
      return items;
    }
    if (typeof obj === "object") {
      if (obj.type === "VARIABLE_ALIAS" && typeof obj.id === "string") {
        return {
          id: obj.id,
          name: await resolveVariableName(obj.id, context)
        };
      }
      const entries = await Promise.all(
        Object.entries(obj).map(async ([key, value]) => [key, await resolveVariableAliases(value, context)])
      );
      const resolved = {};
      for (const [key, value] of entries) {
        resolved[key] = value;
      }
      return resolved;
    }
    return obj;
  }
  async function extractProperties(node, requestedProps, context) {
    const props = {};
    const needsExport = requestedProps.some((p) => !SAFE_LIST_PROPERTIES.has(p));
    let exportedData = null;
    if (needsExport) {
      if (!context.exportCache.has(node.id)) {
        const promise = node.exportAsync({
          format: "JSON_REST_V1"
        }).then((r) => r.document);
        context.exportCache.set(node.id, promise);
      }
      exportedData = await context.exportCache.get(node.id);
    }
    const STRUCTURAL_KEYS = /* @__PURE__ */ new Set(["id", "name", "type", "children", "path"]);
    for (const key of requestedProps) {
      if (STRUCTURAL_KEYS.has(key)) continue;
      if (key === "parent") {
        props["parent"] = node.parent ? node.parent.id : null;
      } else if (key === "mainComponent") {
        if ("getMainComponentAsync" in node && typeof node.getMainComponentAsync === "function") {
          const mainComp = await node.getMainComponentAsync();
          props["mainComponent"] = mainComp ? mainComp.id : null;
        } else {
          props["mainComponent"] = null;
        }
      } else if (key === "instances") {
        if ("getInstancesAsync" in node && typeof node.getInstancesAsync === "function") {
          const instances = await node.getInstancesAsync();
          props["instances"] = instances ? instances.map((inst) => inst.id) : [];
        } else {
          props["instances"] = [];
        }
      } else if (key === "exposedInstances") {
        const expInst = node.exposedInstances;
        props["exposedInstances"] = expInst ? expInst.map((inst) => inst.id) : [];
      } else if (key === "stuckNodes") {
        const stuck = node.stuckNodes;
        props["stuckNodes"] = stuck ? stuck.map((n) => n.id) : [];
      } else if (key === "attachedConnectors") {
        const conn = node.attachedConnectors;
        props["attachedConnectors"] = conn ? conn.map((c) => c.id) : [];
      } else if (key.endsWith("StyleId")) {
        const styleId = node[key];
        if (styleId && typeof styleId === "string" && styleId !== "") {
          props[key] = { id: styleId, name: await resolveStyleName(styleId, context) };
        } else {
          props[key] = null;
        }
      } else if (key === "boundVariables") {
        const boundVars = node.boundVariables;
        if (boundVars && Object.keys(boundVars).length > 0) {
          props["boundVariables"] = await resolveVariableAliases(boundVars, context);
        } else {
          props["boundVariables"] = {};
        }
      } else if (key === "explicitVariableModes") {
        const modes = node.explicitVariableModes;
        if (modes && Object.keys(modes).length > 0) {
          const entries = await Promise.all(
            Object.entries(modes).map(async ([colId, modeId]) => {
              const col = await resolveVariableCollection(colId, context);
              const m = col ? col.modes.find((mode) => mode.modeId === modeId) : null;
              return [colId, {
                id: modeId,
                name: m ? `${col.name}: ${m.name}` : "Unknown Mode"
              }];
            })
          );
          const resolvedModes = {};
          for (const [colId, resolved] of entries) {
            resolvedModes[colId] = resolved;
          }
          props["explicitVariableModes"] = resolvedModes;
        } else {
          props["explicitVariableModes"] = {};
        }
      } else if (SAFE_LIST_PROPERTIES.has(key)) {
        const val = node[key];
        if (val !== void 0 && val !== null) {
          props[key] = typeof val === "symbol" ? "mixed" : val;
        }
      } else if (exportedData && exportedData[key] !== void 0) {
        props[key] = exportedData[key];
      }
    }
    return props;
  }

  // plugin/utils/scriptSandbox.ts
  var DEFAULT_TIMEOUT_MS = 15e3;
  var MAX_TIMEOUT_MS = 6e4;
  var MIN_TIMEOUT_MS = 1e3;
  var DEFAULT_MAX_RESULT_BYTES = 2e4;
  var MAX_RESULT_BYTES_CAP = 2e5;
  var MIN_RESULT_BYTES = 1e3;
  var MAX_CODE_LENGTH = 1e5;
  var MAX_LOG_ENTRIES = 100;
  var MAX_LOG_ENTRY_CHARS = 1e3;
  var READONLY_FIGMA_METHODS = /* @__PURE__ */ new Set([
    "getNodeByIdAsync",
    "getNodeById",
    "getStyleByIdAsync",
    "getStyleById",
    "getLocalPaintStylesAsync",
    "getLocalPaintStyles",
    "getLocalTextStylesAsync",
    "getLocalTextStyles",
    "getLocalEffectStylesAsync",
    "getLocalEffectStyles",
    "getLocalGridStylesAsync",
    "getLocalGridStyles",
    "getLocalCustomAnimationStylesAsync",
    "getLocalCustomAnimationStyles",
    "listAvailableFontsAsync",
    "getFontFamilyVariationAxes",
    "listAvailableShaders",
    "loadAllPagesAsync",
    "getSelectionColors",
    "getImageByHash",
    "getFileThumbnailNode",
    "getFileThumbnailNodeAsync",
    "getCanvasGrid",
    "getSlideGrid",
    "base64Encode",
    "base64Decode",
    "loadFontAsync",
    "loadBrushesAsync"
  ]);
  var EDIT_REQUIRED_FIGMA_METHODS = /* @__PURE__ */ new Set([
    "saveVersionHistoryAsync",
    "setFileThumbnailNodeAsync",
    "setSlideGrid",
    "setCanvasGrid",
    "moveNodesToCoord",
    "commitUndo",
    "triggerUndo",
    "importComponentByKeyAsync",
    "importComponentSetByKeyAsync",
    "importStyleByKeyAsync",
    "importShaderById"
  ]);
  var READONLY_FIGMA_PROPS = /* @__PURE__ */ new Set([
    "root",
    "currentPage",
    "apiVersion",
    "editorType",
    "mode",
    "mixed",
    "command",
    "pluginId",
    "widgetId",
    "fileKey",
    "hasMissingFont",
    "currentUser",
    "activeUsers",
    "skipInvisibleInstanceChildren"
  ]);
  var READONLY_VARIABLES_METHODS = /* @__PURE__ */ new Set([
    "getVariableByIdAsync",
    "getVariableById",
    "getVariableCollectionByIdAsync",
    "getVariableCollectionById",
    "getLocalVariablesAsync",
    "getLocalVariables",
    "getLocalVariableCollectionsAsync",
    "getLocalVariableCollections"
  ]);
  var VARIABLES_PURE_METHODS = /* @__PURE__ */ new Set([
    "createVariableAlias",
    "createVariableAliasByIdAsync",
    "setBoundVariableForPaint",
    "setBoundVariableForEffect",
    "setBoundVariableForLayoutGrid"
  ]);
  var VARIABLES_WRITE_METHODS = /* @__PURE__ */ new Set([
    "createVariable",
    "createVariableCollection",
    "extendLibraryCollectionByKeyAsync",
    "importVariableByKeyAsync"
  ]);
  var READONLY_HOST_METHODS = /* @__PURE__ */ new Set([
    "findAll",
    "findOne",
    "findAllWithCriteria",
    "findOneWithCriteria",
    "findChildren",
    "findChild",
    "findWidgetNodesByWidgetId",
    "getMainComponentAsync",
    "getInstancesAsync",
    "getStyledTextSegments",
    "exportAsync",
    "toJSON",
    "toString",
    "getPluginData",
    "getSharedPluginData",
    "getPluginDataKeys",
    "getSharedPluginDataKeys",
    "getRelaunchData",
    "getPublishStatusAsync",
    "getStyleConsumersAsync",
    "getDevResourcesAsync",
    "getMeasurements",
    "getMeasurementsForNode",
    "getSlideTransition",
    "getCSSAsync",
    "getTopLevelFrame",
    "getBytesAsync",
    "getSizeAsync",
    "getAuthorAsync",
    "getTextAsync",
    "cellAt",
    "resolveForConsumer",
    "valuesByModeForCollectionAsync"
  ]);
  var CALLBACK_HOST_METHODS = /* @__PURE__ */ new Set(["findAll", "findOne", "findChildren", "findChild"]);
  var READONLY_PROPERTY_KEYS = /* @__PURE__ */ new Set([
    "id",
    "parent",
    "children",
    "removed",
    "type",
    "key",
    "remote",
    "resolvedType",
    "variableCollectionId",
    "modes",
    "variableIds",
    "defaultModeId",
    "isExtension",
    "instances",
    "overrides",
    "componentProperties",
    "componentPropertyDefinitions",
    "variantProperties",
    "exposedInstances",
    "boundVariables",
    "inferredVariables",
    "resolvedVariableModes",
    "valuesByMode",
    "codeSyntax",
    "variableOverrides",
    "parentVariableCollectionId",
    "rootVariableCollectionId",
    "detachedInfo",
    "absoluteBoundingBox",
    "absoluteRenderBounds",
    "absoluteTransform",
    "fillGeometry",
    "strokeGeometry",
    "overlayPositionType",
    "overlayBackground",
    "overlayBackgroundInteraction",
    "variantGroupProperties",
    "defaultVariant",
    "widgetId",
    "widgetSyncedState",
    "embedData",
    "linkUnfurlData",
    "mediaData",
    "limitViolations",
    "isPageDivider",
    "prototypeStartNode",
    "isAsset"
  ]);
  var NODE_WRITE_METHODS = /* @__PURE__ */ new Map([
    ["remove", { scopeRoot: true, instance: "deleted" }],
    ["resize", { instance: "resized" }],
    ["resizeWithoutConstraints", { instance: "resized" }],
    ["rescale", { instance: "resized" }],
    ["clone", { instance: "cloned" }],
    ["createInstance", {}],
    ["createSlot", {}],
    ["setBoundVariable", {}],
    ["setFillsAsync", {}],
    ["setStrokesAsync", {}],
    ["setVectorNetworkAsync", {}],
    ["setReactionsAsync", {}],
    ["setPluginData", {}],
    ["setSharedPluginData", {}],
    ["setRelaunchData", {}],
    ["setTextStyleIdAsync", {}],
    ["setTextStyleId", {}],
    ["setEffectStyleIdAsync", {}],
    ["setEffectStyleId", {}],
    ["setFillStyleIdAsync", {}],
    ["setFillStyleId", {}],
    ["setStrokeStyleIdAsync", {}],
    ["setStrokeStyleId", {}],
    ["setGridStyleIdAsync", {}],
    ["setGridStyleId", {}],
    ["setExplicitVariableModeForCollection", {}],
    ["clearExplicitVariableModeForCollection", {}],
    ["setProperties", {}],
    ["swapComponent", {}],
    ["detachInstance", {}],
    ["resetOverrides", {}],
    ["removeOverrides", {}],
    ["addComponentProperty", {}],
    ["editComponentProperty", {}],
    ["deleteComponentProperty", {}],
    ["lockAspectRatio", {}],
    ["unlockAspectRatio", {}],
    ["setGridChildPosition", {}],
    ["setSlideTransition", {}],
    ["reorderRows", {}],
    ["reorderColumns", {}],
    ["insertRow", {}],
    ["insertColumn", {}],
    ["removeRow", {}],
    ["removeColumn", {}],
    ["moveRow", {}],
    ["moveColumn", {}],
    ["resetSlot", {}],
    ["addDevResourceAsync", {}],
    ["editDevResourceAsync", {}],
    ["deleteDevResourceAsync", {}],
    ["setDevResourcePreviewAsync", {}],
    ["applyAnimationStyle", {}],
    ["removeAnimationStyle", {}],
    ["applyManualKeyframeTrack", {}],
    ["removeManualKeyframeTrack", {}],
    ["setTimelineDuration", {}],
    ["cloneWidget", {}],
    ["setWidgetSyncedState", {}],
    ["outlineStroke", {}],
    ["addMeasurement", {}],
    ["editMeasurement", {}],
    ["deleteMeasurement", {}]
  ]);
  var NODE_TEXT_WRITE_METHODS = /* @__PURE__ */ new Set([
    "insertCharacters",
    "deleteCharacters",
    "setRangeFontSize",
    "setRangeFontName",
    "setRangeTextCase",
    "setRangeLetterSpacing",
    "setRangeHyperlink",
    "setRangeFills",
    "setRangeTextStyleIdAsync",
    "setRangeTextStyleId",
    "setRangeFillStyleIdAsync",
    "setRangeFillStyleId",
    "setRangeBoundVariable",
    "setRangeTextDecoration",
    "setRangeTextDecorationStyle",
    "setRangeTextDecorationOffset",
    "setRangeTextDecorationThickness",
    "setRangeTextDecorationColor",
    "setRangeTextDecorationSkipInk",
    "setRangeLineHeight",
    "setRangeListOptions",
    "setRangeListSpacing",
    "setRangeIndentation",
    "setRangeParagraphIndent",
    "setRangeParagraphSpacing",
    "setRangeTextWrapStyle",
    "resizeRow",
    "resizeColumn"
  ]);
  var VARIABLE_WRITE_METHODS = /* @__PURE__ */ new Set([
    "setValueForMode",
    "remove",
    "setVariableCodeSyntax",
    "removeVariableCodeSyntax",
    "removeOverrideForMode"
  ]);
  var COLLECTION_WRITE_METHODS = /* @__PURE__ */ new Set([
    "addMode",
    "renameMode",
    "removeMode",
    "remove",
    "extend",
    "removeOverridesForVariable"
  ]);
  var STYLE_WRITE_METHODS = /* @__PURE__ */ new Set([
    "remove",
    "setBoundVariable",
    "addAnimationEntryAsync",
    "removeAnimationEntry"
  ]);
  var ANNOTATION_CATEGORY_WRITE_METHODS = /* @__PURE__ */ new Set(["setColor", "setLabel", "remove"]);
  var ANNOTATION_CATEGORY_PROPS = /* @__PURE__ */ new Set(["id", "label", "color", "isPreset"]);
  var FIGMA_NODE_CREATORS = /* @__PURE__ */ new Set([
    "createRectangle",
    "createLine",
    "createEllipse",
    "createPolygon",
    "createStar",
    "createVector",
    "createText",
    "createFrame",
    "createComponent",
    "createSlice",
    "createSticky",
    "createConnector",
    "createShapeWithText",
    "createCodeBlock",
    "createSection",
    "createTable",
    "createTextPath",
    "createNodeFromSvg",
    "createBooleanOperation",
    "createComponentFromNode",
    "createImage",
    "createImageAsync",
    "createPage",
    "createPageDivider",
    "createSlide",
    "createSlideRow",
    "createCanvasRow",
    "createNodeFromJSXAsync",
    "createVideoAsync",
    "createLinkPreviewAsync",
    "createGif"
  ]);
  var FIGMA_STYLE_CREATORS = /* @__PURE__ */ new Set([
    "createPaintStyle",
    "createTextStyle",
    "createEffectStyle",
    "createGridStyle",
    "createCustomAnimationStyle"
  ]);
  var FIGMA_MULTI_NODE_OPS = /* @__PURE__ */ new Set([
    "group",
    "flatten",
    "combineAsVariants",
    "union",
    "subtract",
    "intersect",
    "exclude",
    "transformGroup"
  ]);
  var HOST_PROXY_SOURCE = /* @__PURE__ */ new WeakMap();
  function denied(message) {
    const error = new Error(`Operation Denied: use_figma ${message}`);
    error.code = "SCRIPT_API_DENIED";
    return error;
  }
  function codedError(code, message) {
    const error = new Error(message);
    error.code = code;
    return error;
  }
  function isInScopeSync(node, scopeRootId) {
    if (!scopeRootId || !node) return false;
    let curr = node;
    while (curr) {
      if (curr.id === scopeRootId) return true;
      if (curr.type === "DOCUMENT") return false;
      curr = curr.parent;
    }
    return false;
  }
  function assertNodeWrite(state2, node, options = {}) {
    const write = state2.write;
    if (!(write == null ? void 0 : write.allowEditNode)) {
      throw codedError("READ_ONLY_MODE", ERRORS.READ_ONLY_MODE);
    }
    if (!isInScopeSync(node, write.scopeRootId)) {
      throw codedError("OUTSIDE_SCOPE", formatScopeError(ERRORS.OUTSIDE_SCOPE, write.scopeRootId));
    }
    assertNotLocked(node);
    if (options.scopeRoot && node.id === write.scopeRootId) {
      throw denied(`cannot delete/flatten/ungroup/convert '${node.name}' because it is the current Editable Scope root. Re-scope to a parent first.`);
    }
    if (options.instance) {
      assertNotInstanceInterior(node, options.instance);
    }
  }
  function assertParentWrite(state2, parent, verb) {
    const write = state2.write;
    if (!(write == null ? void 0 : write.allowEditNode)) {
      throw codedError("READ_ONLY_MODE", ERRORS.READ_ONLY_MODE);
    }
    if (!isInScopeSync(parent, write.scopeRootId)) {
      throw codedError("OUTSIDE_SCOPE", formatScopeError(ERRORS.PARENT_OUTSIDE_SCOPE, write.scopeRootId));
    }
    assertNotLocked(parent);
    assertNotInstanceParent(parent, verb);
  }
  function assertCreationAllowed(state2) {
    const write = state2.write;
    if (!(write == null ? void 0 : write.allowEditNode)) {
      throw codedError("READ_ONLY_MODE", ERRORS.READ_ONLY_MODE);
    }
    if (!isInScopeSync(state2.figmaApi.currentPage, write.scopeRootId)) {
      throw codedError("OUTSIDE_SCOPE", formatScopeError(
        "Operation Denied: creating nodes in use_figma requires the current page to be inside editable scope. Reconnect with the page link in Link to Selection.",
        write.scopeRootId
      ));
    }
  }
  function assertDocumentEditAllowed(state2, action) {
    var _a;
    if (!((_a = state2.write) == null ? void 0 : _a.allowEditNode)) {
      throw codedError("READ_ONLY_MODE", ERRORS.READ_ONLY_MODE);
    }
    void action;
  }
  function assertVariableWrite(state2, asset) {
    var _a;
    if (!((_a = state2.write) == null ? void 0 : _a.allowEditVariable)) {
      throw codedError("VARIABLE_EDITS_DISABLED", ERRORS.VARIABLE_EDITS_DISABLED);
    }
    if (asset == null ? void 0 : asset.remote) {
      throw denied(`cannot modify remote library variable/collection '${asset.name}' in this file.`);
    }
  }
  function assertStyleWrite(state2, style) {
    var _a;
    if (!((_a = state2.write) == null ? void 0 : _a.allowEditStyle)) {
      throw codedError("STYLE_EDITS_DISABLED", ERRORS.STYLE_EDITS_DISABLED);
    }
    if (style == null ? void 0 : style.remote) {
      throw denied(`cannot modify remote library style '${style.name}' in this file.`);
    }
  }
  function unwrapHostArg(arg) {
    if (!arg || typeof arg !== "object") return arg;
    const raw = HOST_PROXY_SOURCE.get(arg);
    if (raw) return raw;
    if (Array.isArray(arg)) return arg.map(unwrapHostArg);
    return arg;
  }
  function clampNumber(value, fallback, min, max) {
    if (typeof value !== "number" || !isFinite(value)) return fallback;
    return Math.max(min, Math.min(max, Math.floor(value)));
  }
  function formatLogArg(arg) {
    if (typeof arg === "string") return arg;
    if (arg === null || arg === void 0) return String(arg);
    if (typeof arg === "symbol") return "mixed";
    if (typeof arg === "object" && typeof arg.id === "string" && typeof arg.type === "string") {
      return `[${arg.type} ${arg.id}${typeof arg.name === "string" && arg.name ? ` "${arg.name}"` : ""}]`;
    }
    try {
      const json = JSON.stringify(arg);
      if (json !== void 0) return json;
    } catch (e) {
    }
    try {
      return String(arg);
    } catch (e) {
      return "[unprintable]";
    }
  }
  function detectHostKind(api) {
    if (!api || typeof api !== "object") return null;
    if (typeof api.getStyleConsumersAsync === "function") return "style";
    if (typeof api.setColor === "function" && typeof api.setLabel === "function" && typeof api.isPreset === "boolean") {
      return "annotationCategory";
    }
    if (typeof api.getBytesAsync === "function" && typeof api.hash === "string" && !("type" in api)) {
      return "image";
    }
    if (typeof api.setValueForMode === "function" && "variableCollectionId" in api) return "variable";
    if (typeof api.removeMode === "function" && "variableIds" in api && "modes" in api) return "collection";
    const isTextSublayer = typeof api.getRangeFontSize === "function";
    const isNode = typeof api.id === "string" && (typeof api.type === "string" || typeof api.name === "string") || typeof api.getPluginData === "function" || isTextSublayer;
    return isNode ? "node" : null;
  }
  function isReadonlyHostMethod(prop) {
    if (READONLY_HOST_METHODS.has(prop)) return true;
    if (prop.startsWith("getRange")) return true;
    return false;
  }
  function guardNodeMethod(state2, api, prop, rawArgs = []) {
    var _a, _b;
    if (prop === "appendChild" || prop === "insertChild" || prop === "appendChildAt") {
      assertParentWrite(state2, api, "inserted into");
      const child = rawArgs[prop === "insertChild" ? 1 : 0];
      if (child) {
        if (!isInScopeSync(child, (_b = (_a = state2.write) == null ? void 0 : _a.scopeRootId) != null ? _b : null)) {
          assertNodeWrite(state2, child, { instance: "reparented" });
        } else {
          assertNotLocked(child);
          assertNotInstanceInterior(child, "reparented");
        }
      }
      return true;
    }
    const options = NODE_WRITE_METHODS.get(prop);
    if (options) {
      assertNodeWrite(state2, api, options);
      if (prop === "clone" && api.parent) {
        assertParentWrite(state2, api.parent, "appended to");
      }
      if (prop === "createInstance" || prop === "createSlot") {
        assertCreationAllowed(state2);
      }
      return true;
    }
    if (NODE_TEXT_WRITE_METHODS.has(prop)) {
      assertNodeWrite(state2, api, {});
      return true;
    }
    return false;
  }
  function getHostOwnKeys(api, kind) {
    if (kind === "annotationCategory") {
      try {
        return Object.keys(api);
      } catch (e) {
        return [...ANNOTATION_CATEGORY_PROPS];
      }
    }
    const keys = /* @__PURE__ */ new Set();
    try {
      for (const key of Object.keys(api)) keys.add(key);
    } catch (e) {
    }
    try {
      let obj = Object.getPrototypeOf(api);
      while (obj && obj !== Object.prototype) {
        for (const key of Object.getOwnPropertyNames(obj)) {
          if (key === "constructor" || key === "__proto__" || keys.has(key)) continue;
          let val;
          try {
            val = api[key];
          } catch (e) {
            continue;
          }
          if (typeof val !== "function") keys.add(key);
        }
        obj = Object.getPrototypeOf(obj);
      }
    } catch (e) {
    }
    keys.delete("then");
    keys.delete("__proto__");
    return [...keys];
  }
  function createHostProxy(api, kind, state2) {
    let ownKeysCache = null;
    const ownKeys = () => {
      if (!ownKeysCache) ownKeysCache = getHostOwnKeys(api, kind);
      return ownKeysCache;
    };
    const hasProp = (prop) => {
      if (typeof prop === "symbol") return false;
      if (prop === "then" || prop === "__proto__") return false;
      if (kind === "annotationCategory") return ANNOTATION_CATEGORY_PROPS.has(prop);
      try {
        return prop in api;
      } catch (e) {
        return false;
      }
    };
    const proxy = new Proxy({}, {
      get(_t, prop) {
        if (typeof prop === "symbol") return void 0;
        if (prop === "then") return void 0;
        const value = api[prop];
        if (prop === "toJSON") {
          if (typeof value === "function") {
            return (...args) => state2.wrap(value.apply(api, args));
          }
          return void 0;
        }
        if (typeof value === "function") {
          if (isReadonlyHostMethod(prop)) {
            if (CALLBACK_HOST_METHODS.has(prop)) {
              return (cb, ...rest) => {
                const wrappedCb = typeof cb === "function" ? (node) => cb(state2.wrap(node)) : cb;
                return state2.wrap(value.apply(api, [wrappedCb, ...rest.map(unwrapHostArg)]));
              };
            }
            return (...args) => {
              const out = value.apply(api, args.map(unwrapHostArg));
              if (isThenable(out)) return out.then((v) => state2.wrap(v));
              return state2.wrap(out);
            };
          }
          return (...args) => {
            var _a, _b, _c, _d;
            if (kind === "node") {
              if (!guardNodeMethod(state2, api, prop, args)) {
                throw denied(`cannot call method '${prop}' on node '${(_b = (_a = api.name) != null ? _a : api.id) != null ? _b : ""}'.`);
              }
            } else if (kind === "variable" && VARIABLE_WRITE_METHODS.has(prop)) {
              assertVariableWrite(state2, api);
            } else if (kind === "collection" && COLLECTION_WRITE_METHODS.has(prop)) {
              assertVariableWrite(state2, api);
            } else if (kind === "style" && STYLE_WRITE_METHODS.has(prop)) {
              assertStyleWrite(state2, api);
            } else if (kind === "annotationCategory" && ANNOTATION_CATEGORY_WRITE_METHODS.has(prop)) {
              assertDocumentEditAllowed(state2, "modify annotation categories");
            } else {
              throw denied(`cannot call method '${prop}' on ${kind} '${(_d = (_c = api.name) != null ? _c : api.id) != null ? _d : ""}'.`);
            }
            const out = value.apply(api, args.map(unwrapHostArg));
            if (isThenable(out)) return out.then((v) => state2.wrap(v));
            return state2.wrap(out);
          };
        }
        if (kind === "annotationCategory") {
          if (!ANNOTATION_CATEGORY_PROPS.has(prop)) {
            throw denied(`cannot access '${prop}' on annotation category.`);
          }
          return state2.wrap(value);
        }
        return state2.wrap(value);
      },
      has(_t, prop) {
        return hasProp(prop);
      },
      ownKeys() {
        return ownKeys();
      },
      getOwnPropertyDescriptor(_t, prop) {
        if (!hasProp(prop)) return void 0;
        return {
          configurable: true,
          enumerable: true,
          get: () => proxy[prop]
        };
      },
      set(_target, prop, newValue) {
        if (typeof prop === "symbol" || READONLY_PROPERTY_KEYS.has(prop)) {
          throw denied(`cannot set property '${String(prop)}' on a ${kind} object.`);
        }
        if (kind === "node") {
          if (prop === "selection" || prop === "selectedTextRange") {
            api[prop] = unwrapHostArg(newValue);
            return true;
          }
          assertNodeWrite(state2, api, {});
        } else if (kind === "variable" || kind === "collection") {
          assertVariableWrite(state2, api);
        } else if (kind === "style") {
          assertStyleWrite(state2, api);
        } else if (kind === "annotationCategory") {
          throw denied(`cannot set property '${String(prop)}' on an annotation category; use setLabel()/setColor().`);
        } else {
          throw denied(`cannot set property '${String(prop)}' on a ${kind} object.`);
        }
        api[prop] = unwrapHostArg(newValue);
        return true;
      },
      defineProperty() {
        throw denied(`cannot define property on a ${kind} object.`);
      },
      deleteProperty() {
        throw denied(`cannot delete property on a ${kind} object.`);
      }
    });
    HOST_PROXY_SOURCE.set(proxy, api);
    return proxy;
  }
  function isThenable(value) {
    return !!value && (typeof value === "object" || typeof value === "function") && typeof value.then === "function";
  }
  function createNamespaceProxy(state2, name, target, spec) {
    const invoke = (fn, args) => {
      const out = fn.apply(target, args.map(unwrapHostArg));
      if (isThenable(out)) return out.then((v) => state2.wrap(v));
      return state2.wrap(out);
    };
    return new Proxy({}, {
      get(_target, prop) {
        var _a, _b, _c, _d, _e;
        if (typeof prop === "symbol") return void 0;
        if (prop === "then") return void 0;
        if (spec.blockedProps && Object.prototype.hasOwnProperty.call(spec.blockedProps, prop)) {
          throw denied(spec.blockedProps[prop]);
        }
        const value = target[prop];
        if (value === void 0) return void 0;
        if (typeof value === "function") {
          if (prop === "on" || prop === "once" || prop === "off") {
            if ((_a = spec.readMethods) == null ? void 0 : _a.includes(prop)) {
              return (...args) => {
                if (prop === "off") {
                  return unregisterEvent(state2, target, args[0], args[1]);
                }
                return registerEvent(state2, target, name, prop, args[0], args[1]);
              };
            }
          }
          if ((_b = spec.readMethods) == null ? void 0 : _b.includes(prop)) {
            return (...args) => invoke(value, args);
          }
          if (spec.blockedMethods && Object.prototype.hasOwnProperty.call(spec.blockedMethods, prop)) {
            throw denied(spec.blockedMethods[prop]);
          }
          const guard = (_c = spec.writeMethods) == null ? void 0 : _c[prop];
          if (guard) {
            return (...args) => {
              guard(args);
              return invoke(value, args);
            };
          }
          throw denied(`cannot call figma.${name}.${prop}().`);
        }
        if (((_d = spec.readProps) == null ? void 0 : _d.includes(prop)) || ((_e = spec.writableProps) == null ? void 0 : _e.includes(prop))) {
          return state2.wrap(value);
        }
        throw denied(`cannot access figma.${name}.${prop}.`);
      },
      set(_target, prop, newValue) {
        var _a, _b;
        if (typeof prop === "symbol" || !((_a = spec.writableProps) == null ? void 0 : _a.includes(prop))) {
          throw denied(`cannot set figma.${name}.${String(prop)}.`);
        }
        (_b = spec.propGuard) == null ? void 0 : _b.call(spec, prop, newValue);
        target[prop] = unwrapHostArg(newValue);
        return true;
      },
      defineProperty() {
        throw denied(`cannot define property on figma.${name}.`);
      },
      deleteProperty() {
        throw denied(`cannot delete property on figma.${name}.`);
      }
    });
  }
  function registerEvent(state2, target, label, method, type, callback) {
    if (typeof callback !== "function") {
      throw new Error(`figma.${label}.${method} requires a callback function`);
    }
    const entry = { target, type, original: callback, wrapped: () => void 0 };
    entry.wrapped = (...args) => {
      if (method === "once") {
        const idx = state2.events.indexOf(entry);
        if (idx >= 0) state2.events.splice(idx, 1);
      }
      return callback(...args.map((a) => state2.wrap(a)));
    };
    state2.events.push(entry);
    target[method](type, entry.wrapped);
  }
  function unregisterEvent(state2, target, type, callback) {
    const idx = state2.events.findIndex((e) => e.target === target && e.type === type && e.original === callback);
    if (idx < 0) return;
    const [entry] = state2.events.splice(idx, 1);
    try {
      target.off(type, entry.wrapped);
    } catch (e) {
    }
  }
  function cleanupEvents(state2) {
    const remaining = state2.events.splice(0, state2.events.length);
    for (const entry of remaining) {
      try {
        entry.target.off(entry.type, entry.wrapped);
      } catch (e) {
      }
    }
  }
  function createScriptFigma(figmaApi, write) {
    const state2 = {
      seen: /* @__PURE__ */ new WeakMap(),
      write,
      figmaApi,
      events: [],
      wrap: (value) => wrapValue(value)
    };
    function wrapValue(value, depth = 0) {
      if (value === null || value === void 0) return value;
      if (HOST_PROXY_SOURCE.has(value)) return value;
      if (typeof value === "function") return value;
      if (typeof value !== "object") return value;
      if (isThenable(value)) {
        return value.then((resolved) => wrapValue(resolved, depth));
      }
      if (typeof ArrayBuffer !== "undefined" && (value instanceof ArrayBuffer || ArrayBuffer.isView(value))) {
        return value;
      }
      const cached = state2.seen.get(value);
      if (cached) return cached;
      if (Array.isArray(value)) {
        if (depth > 8) return value;
        const arr = [];
        state2.seen.set(value, arr);
        for (let i = 0; i < value.length; i++) {
          arr.push(wrapValue(value[i], depth + 1));
        }
        return arr;
      }
      const kind = detectHostKind(value);
      if (kind) {
        const proxy = createHostProxy(value, kind, state2);
        state2.seen.set(value, proxy);
        return proxy;
      }
      if (depth > 8) return value;
      const cloned = {};
      state2.seen.set(value, cloned);
      let keys;
      try {
        keys = Object.keys(value);
      } catch (e) {
        return value;
      }
      for (const key of keys) {
        let child;
        try {
          child = value[key];
        } catch (e) {
          continue;
        }
        cloned[key] = wrapValue(child, depth + 1);
      }
      return cloned;
    }
    const variablesProxy = new Proxy({}, {
      get(_target, prop) {
        if (typeof prop === "symbol") return void 0;
        if (prop === "then") return void 0;
        const value = figmaApi.variables[prop];
        if (typeof value === "function") {
          if (READONLY_VARIABLES_METHODS.has(prop) || VARIABLES_PURE_METHODS.has(prop)) {
            return (...args) => {
              const out = value.apply(figmaApi.variables, args.map(unwrapHostArg));
              if (isThenable(out)) return out.then((v) => wrapValue(v));
              return wrapValue(out);
            };
          }
          if (VARIABLES_WRITE_METHODS.has(prop)) {
            return (...args) => {
              assertVariableWrite(state2, args[1]);
              const out = value.apply(figmaApi.variables, args.map(unwrapHostArg));
              if (isThenable(out)) return out.then((v) => wrapValue(v));
              return wrapValue(out);
            };
          }
          throw denied(`cannot call figma.variables.${prop}().`);
        }
        return wrapValue(value);
      },
      set() {
        throw denied("cannot set figma.variables.");
      },
      defineProperty() {
        throw denied("cannot define property on figma.variables.");
      },
      deleteProperty() {
        throw denied("cannot delete property on figma.variables.");
      }
    });
    const namespaceProxies = {};
    function getNamespaceProxy(prop) {
      if (Object.prototype.hasOwnProperty.call(namespaceProxies, prop)) {
        return namespaceProxies[prop];
      }
      const target = figmaApi[prop];
      const optional = prop === "textreview" || prop === "timer" || prop === "vscode" || prop === "buzz" || prop === "motion" || prop === "payments" || prop === "devResources" || prop === "codegen" || prop === "parameters";
      if (!target || typeof target !== "object") {
        if (optional) return void 0;
        throw denied(`figma.${prop} is not available.`);
      }
      let proxy;
      switch (prop) {
        case "viewport":
          proxy = createNamespaceProxy(state2, prop, target, {
            readProps: ["center", "zoom", "bounds", "slidesView", "canvasView"],
            writableProps: ["center", "zoom"],
            readMethods: ["scrollAndZoomIntoView"]
          });
          break;
        case "util":
          proxy = createNamespaceProxy(state2, prop, target, {
            readMethods: ["rgb", "rgba", "solidPaint", "normalizeMarkdown"]
          });
          break;
        case "constants":
          proxy = createNamespaceProxy(state2, prop, target, {
            readProps: ["colors"]
          });
          break;
        case "clientStorage":
          proxy = createNamespaceProxy(state2, prop, target, {
            readMethods: ["getAsync", "keysAsync"],
            writeMethods: {
              setAsync: (args) => {
                if (args[0] === "settings") throw denied("cannot modify plugin settings key 'settings'.");
              },
              deleteAsync: (args) => {
                if (args[0] === "settings") throw denied("cannot delete plugin settings key 'settings'.");
              }
            }
          });
          break;
        case "teamLibrary":
          proxy = createNamespaceProxy(state2, prop, target, {
            readMethods: ["getAvailableLibraryVariableCollectionsAsync", "getVariablesInLibraryCollectionAsync"]
          });
          break;
        case "annotations":
          proxy = createNamespaceProxy(state2, prop, target, {
            readMethods: ["getAnnotationCategoriesAsync", "getAnnotationCategoryByIdAsync"],
            writeMethods: {
              addAnnotationCategoryAsync: () => assertDocumentEditAllowed(state2, "add annotation categories")
            }
          });
          break;
        case "motion":
          proxy = createNamespaceProxy(state2, prop, target, {
            readProps: ["playheadPosition"],
            readMethods: ["figmaAnimationStyles", "physicalSpringToNormalized"]
          });
          break;
        case "payments":
          proxy = createNamespaceProxy(state2, prop, target, {
            readProps: ["status"],
            readMethods: [
              "getUserFirstRanSecondsAgo",
              "initiateCheckoutAsync",
              "requestCheckout",
              "getPluginPaymentTokenAsync",
              "setPaymentStatusInDevelopment"
            ]
          });
          break;
        case "codegen":
          proxy = createNamespaceProxy(state2, prop, target, {
            readProps: ["preferences"],
            readMethods: ["refresh", "on", "once", "off"]
          });
          break;
        case "devResources":
          proxy = createNamespaceProxy(state2, prop, target, { readMethods: ["on", "once", "off"] });
          break;
        case "parameters":
          proxy = createNamespaceProxy(state2, prop, target, { readMethods: ["on", "once", "off"] });
          break;
        case "textreview":
          proxy = createNamespaceProxy(state2, prop, target, {
            readProps: ["isEnabled"],
            readMethods: ["requestToBeEnabledAsync", "requestToBeDisabledAsync"]
          });
          break;
        case "timer":
          proxy = createNamespaceProxy(state2, prop, target, {
            readProps: ["remaining", "total", "state"],
            readMethods: ["pause", "resume", "start", "stop"]
          });
          break;
        case "vscode":
          proxy = createNamespaceProxy(state2, prop, target, {});
          break;
        case "buzz":
          proxy = createNamespaceProxy(state2, prop, target, {
            readMethods: ["getBuzzAssetTypeForNode", "getTextContent", "getMediaContent"],
            writeMethods: {
              createFrame: () => assertCreationAllowed(state2),
              createInstance: () => assertCreationAllowed(state2),
              setBuzzAssetTypeForNode: (args) => {
                assertNodeWrite(state2, unwrapHostArg(args[0]), {});
              },
              smartResize: (args) => {
                assertNodeWrite(state2, unwrapHostArg(args[0]), { instance: "resized" });
              }
            }
          });
          break;
        case "ui":
          proxy = createNamespaceProxy(state2, prop, target, {
            readMethods: ["show", "hide", "resize", "reposition", "getPosition", "postMessage", "on", "once", "off"],
            blockedMethods: {
              close: "figma.ui.close() would close the MCP plugin UI and disconnect the bridge."
            },
            blockedProps: {
              onmessage: "cannot access figma.ui.onmessage."
            }
          });
          break;
        default:
          throw denied(`cannot access figma.${prop}.`);
      }
      namespaceProxies[prop] = proxy;
      return proxy;
    }
    const requireEdit = () => assertDocumentEditAllowed(state2, "edit document");
    const facade = new Proxy({}, {
      get(_target, prop) {
        if (typeof prop === "symbol") return void 0;
        if (prop === "then") return void 0;
        if (prop === "variables") return variablesProxy;
        if (prop === "viewport" || prop === "util" || prop === "constants" || prop === "clientStorage" || prop === "teamLibrary" || prop === "annotations" || prop === "motion" || prop === "payments" || prop === "codegen" || prop === "devResources" || prop === "parameters" || prop === "textreview" || prop === "timer" || prop === "vscode" || prop === "buzz" || prop === "ui") {
          return getNamespaceProxy(prop);
        }
        const value = figmaApi[prop];
        if (value === void 0) return void 0;
        if (typeof value === "function") {
          if (READONLY_FIGMA_METHODS.has(prop)) {
            return (...args) => {
              const out = value.apply(figmaApi, args.map(unwrapHostArg));
              if (isThenable(out)) return out.then((v) => wrapValue(v));
              return wrapValue(out);
            };
          }
          if (EDIT_REQUIRED_FIGMA_METHODS.has(prop)) {
            return (...args) => {
              requireEdit();
              const out = value.apply(figmaApi, args.map(unwrapHostArg));
              if (isThenable(out)) return out.then((v) => wrapValue(v));
              return wrapValue(out);
            };
          }
          if (FIGMA_NODE_CREATORS.has(prop)) {
            return (...args) => {
              assertCreationAllowed(state2);
              const out = value.apply(figmaApi, args.map(unwrapHostArg));
              if (isThenable(out)) return out.then((v) => wrapValue(v));
              return wrapValue(out);
            };
          }
          if (FIGMA_STYLE_CREATORS.has(prop)) {
            return (...args) => {
              assertStyleWrite(state2);
              const out = value.apply(figmaApi, args);
              if (isThenable(out)) return out.then((v) => wrapValue(v));
              return wrapValue(out);
            };
          }
          if (FIGMA_MULTI_NODE_OPS.has(prop)) {
            return (...args) => {
              assertParentWrite(state2, unwrapHostArg(args[1]), "grouped under");
              const nodes = Array.isArray(args[0]) ? args[0].map(unwrapHostArg) : [];
              for (const node of nodes) {
                if (prop === "group" || prop === "transformGroup") {
                  assertNodeWrite(state2, node, { instance: "grouped" });
                } else if (prop === "flatten") {
                  assertNodeWrite(state2, node, { scopeRoot: true, instance: "flattened" });
                } else {
                  assertNodeWrite(state2, node, { instance: "combined" });
                }
              }
              const out = value.apply(figmaApi, [nodes, unwrapHostArg(args[1]), ...args.slice(2)]);
              if (isThenable(out)) return out.then((v) => wrapValue(v));
              return wrapValue(out);
            };
          }
          if (prop === "ungroup") {
            return (...args) => {
              const target = unwrapHostArg(args[0]);
              assertNodeWrite(state2, target, { scopeRoot: true, instance: "ungrouped" });
              const out = value.apply(figmaApi, [target]);
              if (isThenable(out)) return out.then((v) => wrapValue(v));
              return wrapValue(out);
            };
          }
          if (prop === "setCurrentPageAsync") {
            return (...args) => {
              const page = unwrapHostArg(args[0]);
              assertNodeWrite(state2, page, {});
              const out = value.apply(figmaApi, [page]);
              if (isThenable(out)) return out.then((v) => wrapValue(v));
              return wrapValue(out);
            };
          }
          if (prop === "notify") {
            return (...args) => {
              const handler = value.apply(figmaApi, args);
              if (handler && typeof handler.cancel === "function") {
                return { cancel: () => handler.cancel() };
              }
              return handler;
            };
          }
          if (prop === "openExternal") {
            return (...args) => {
              const url = args[0];
              if (typeof url !== "string" || !/^https?:\/\//i.test(url)) {
                throw denied("openExternal only allows http(s) URLs.");
              }
              return value.apply(figmaApi, [url]);
            };
          }
          if (prop === "on" || prop === "once" || prop === "off") {
            return (...args) => {
              if (prop === "off") {
                return unregisterEvent(state2, figmaApi, args[0], args[1]);
              }
              return registerEvent(state2, figmaApi, "figma", prop, args[0], args[1]);
            };
          }
          if (prop === "showUI") {
            throw denied("figma.showUI() would replace the MCP plugin UI and disconnect the bridge.");
          }
          if (prop === "closePlugin") {
            throw denied("figma.closePlugin() would close the plugin and disconnect the bridge; use the plugin UI instead.");
          }
          throw denied(`cannot call figma.${prop}().`);
        }
        if (!READONLY_FIGMA_PROPS.has(prop)) {
          throw denied(`cannot access figma.${prop}.`);
        }
        return wrapValue(value);
      },
      set(_target, prop, value) {
        if (prop === "skipInvisibleInstanceChildren" && typeof value === "boolean") {
          figmaApi.skipInvisibleInstanceChildren = value;
          return true;
        }
        throw denied(`cannot set figma.${String(prop)}.`);
      },
      defineProperty() {
        throw denied("cannot define property on figma.");
      },
      deleteProperty() {
        throw denied("cannot delete property on figma.");
      }
    });
    FACADE_STATE.set(facade, state2);
    return facade;
  }
  async function runFigmaScript(figmaApi, code, options = {}) {
    if (typeof code !== "string" || code.trim().length === 0) {
      throw new Error("use_figma requires a non-empty `code` string");
    }
    if (code.length > MAX_CODE_LENGTH) {
      throw new Error(`use_figma code is too long (${code.length} chars; max ${MAX_CODE_LENGTH})`);
    }
    const timeoutMs = clampNumber(options.timeoutMs, DEFAULT_TIMEOUT_MS, MIN_TIMEOUT_MS, MAX_TIMEOUT_MS);
    const maxResultBytes = clampNumber(options.maxResultBytes, DEFAULT_MAX_RESULT_BYTES, MIN_RESULT_BYTES, MAX_RESULT_BYTES_CAP);
    const logs = [];
    const pushLog = (level, args) => {
      if (logs.length >= MAX_LOG_ENTRIES) return;
      let text;
      try {
        text = args.map(formatLogArg).join(" ");
      } catch (e) {
        text = "[unprintable]";
      }
      if (text.length > MAX_LOG_ENTRY_CHARS) text = text.slice(0, MAX_LOG_ENTRY_CHARS) + "\u2026";
      logs.push(level === "log" ? text : `[${level}] ${text}`);
    };
    const scriptConsole = {
      log: (...args) => pushLog("log", args),
      info: (...args) => pushLog("info", args),
      warn: (...args) => pushLog("warn", args),
      error: (...args) => pushLog("error", args),
      debug: (...args) => pushLog("debug", args)
    };
    const scriptFigma = createScriptFigma(figmaApi, options.write);
    const globalObj = typeof globalThis !== "undefined" ? globalThis : {};
    const safeGlobal = new Proxy(globalObj, {
      get(target, prop) {
        if (prop === "figma") return scriptFigma;
        return target[prop];
      },
      set(target, prop, value) {
        if (prop === "figma") throw denied("cannot assign globalThis.figma");
        target[prop] = value;
        return true;
      }
    });
    const runner = new Function(
      "figma",
      "console",
      "globalThis",
      `"use strict"; return (async () => {
${code}
})();`
    );
    let timer;
    try {
      const execution = Promise.resolve().then(() => runner(scriptFigma, scriptConsole, safeGlobal));
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          const err = new Error(`use_figma script timed out after ${timeoutMs}ms`);
          err.code = "SCRIPT_TIMEOUT";
          reject(err);
        }, timeoutMs);
      });
      const raw = await Promise.race([execution, timeout]);
      return { ...serializeResult(raw, maxResultBytes), logs };
    } finally {
      if (timer !== void 0) clearTimeout(timer);
      cleanupEventsForFacade(scriptFigma);
    }
  }
  var FACADE_STATE = /* @__PURE__ */ new WeakMap();
  function cleanupEventsForFacade(facade) {
    const state2 = FACADE_STATE.get(facade);
    if (state2) cleanupEvents(state2);
  }
  function serializeResult(raw, maxResultBytes) {
    let value = raw;
    if (value === void 0) value = null;
    try {
      value = sanitizeValue(value, /* @__PURE__ */ new WeakSet());
    } catch (e) {
      return { result: safeString(value), truncated: false };
    }
    let serialized;
    try {
      serialized = JSON.stringify(value);
    } catch (e) {
      serialized = void 0;
    }
    if (serialized === void 0) {
      return { result: safeString(value), truncated: false };
    }
    if (serialized.length > maxResultBytes) {
      return { result: serialized.slice(0, maxResultBytes), truncated: true };
    }
    try {
      return { result: JSON.parse(serialized), truncated: false };
    } catch (e) {
      return { result: serialized, truncated: false };
    }
  }
  function safeString(value) {
    try {
      return String(value);
    } catch (e) {
      return "[unprintable]";
    }
  }
  function sanitizeValue(value, seen) {
    if (typeof value === "symbol") return "mixed";
    if (typeof value === "function") return void 0;
    if (value === null || typeof value !== "object") return value;
    const hostSource = HOST_PROXY_SOURCE.get(value);
    if (hostSource) {
      const summary = {};
      for (const key of ["id", "name", "type", "hash"]) {
        try {
          const raw = hostSource[key];
          if (typeof raw === "string") summary[key] = raw;
        } catch (e) {
        }
      }
      let json;
      try {
        if (typeof hostSource.toJSON === "function") json = hostSource.toJSON();
      } catch (e) {
        json = void 0;
      }
      if (json && typeof json === "object") {
        return sanitizeValue(json, seen);
      }
      return Object.keys(summary).length > 0 ? summary : null;
    }
    if (seen.has(value)) return void 0;
    seen.add(value);
    if (Array.isArray(value)) {
      const out2 = [];
      for (let i = 0; i < value.length; i++) {
        const item = sanitizeValue(value[i], seen);
        out2.push(item === void 0 ? null : item);
      }
      seen.delete(value);
      return out2;
    }
    const out = {};
    const keys = Object.keys(value);
    for (const key of keys) {
      let child;
      try {
        child = value[key];
      } catch (e) {
        continue;
      }
      const sanitized = sanitizeValue(child, seen);
      if (sanitized !== void 0) out[key] = sanitized;
    }
    seen.delete(value);
    return out;
  }

  // plugin/handlers/scriptHandlers.ts
  async function executeFigmaScript(params) {
    const state2 = getPluginState();
    if (!state2.allowUseFigma) {
      const error = new Error(
        "Operation Denied: use_figma is disabled. Ask the user to tick '\u5141\u8BB8 AI \u6267\u884C\u811A\u672C' in the Figma plugin and reconnect."
      );
      error.code = "SCRIPT_EXECUTION_DISABLED";
      throw error;
    }
    const { code, timeoutMs, maxResultBytes } = params || {};
    return runFigmaScript(figma, code, {
      timeoutMs,
      maxResultBytes,
      write: {
        allowEditNode: state2.allowEditNode,
        allowEditVariable: !!state2.allowEditVariable,
        allowEditStyle: !!state2.allowEditStyle,
        scopeRootId: state2.scopeRootId
      }
    });
  }

  // plugin/utils/textUtils.ts
  var getDelimiterPos = (str, delimiter, startIdx = 0, endIdx = str.length) => {
    const indices = [];
    let temp = startIdx;
    for (let i = startIdx; i < endIdx; i++) {
      if (str[i] === delimiter && i + startIdx !== endIdx && temp !== i + startIdx) {
        indices.push([temp, i + startIdx]);
        temp = i + startIdx + 1;
      }
    }
    temp !== endIdx && indices.push([temp, endIdx]);
    return indices.filter(Boolean);
  };
  var buildLinearOrder = (node) => {
    const fontTree = [];
    const newLinesPos = getDelimiterPos(node.characters, "\n");
    newLinesPos.forEach(([newLinesRangeStart, newLinesRangeEnd], n) => {
      const newLinesRangeFont = node.getRangeFontName(
        newLinesRangeStart,
        newLinesRangeEnd
      );
      if (newLinesRangeFont === figma.mixed) {
        const spacesPos = getDelimiterPos(
          node.characters,
          " ",
          newLinesRangeStart,
          newLinesRangeEnd
        );
        spacesPos.forEach(([spacesRangeStart, spacesRangeEnd], s) => {
          const spacesRangeFont = node.getRangeFontName(
            spacesRangeStart,
            spacesRangeEnd
          );
          if (spacesRangeFont === figma.mixed) {
            const spacesRangeFont2 = node.getRangeFontName(
              spacesRangeStart,
              spacesRangeStart[0]
            );
            fontTree.push({
              start: spacesRangeStart,
              delimiter: " ",
              family: spacesRangeFont2.family,
              style: spacesRangeFont2.style
            });
          } else {
            fontTree.push({
              start: spacesRangeStart,
              delimiter: " ",
              family: spacesRangeFont.family,
              style: spacesRangeFont.style
            });
          }
        });
      } else {
        fontTree.push({
          start: newLinesRangeStart,
          delimiter: "\n",
          family: newLinesRangeFont.family,
          style: newLinesRangeFont.style
        });
      }
    });
    return fontTree.sort((a, b) => +a.start - +b.start).map(({ family, style, delimiter }) => ({ family, style, delimiter }));
  };
  var setCharacters = async (node, characters, options, report) => {
    const fallbackFont = options && options.fallbackFont || {
      family: "Inter",
      style: "Regular"
    };
    if (report) report.beforeFont = captureFontSnapshot(node);
    try {
      if (node.fontName === figma.mixed) {
        if (options && options.smartStrategy === "prevail") {
          const fontHashTree = {};
          for (let i = 1; i < node.characters.length; i++) {
            const charFont = node.getRangeFontName(i - 1, i);
            const key = `${charFont.family}::${charFont.style}`;
            fontHashTree[key] = fontHashTree[key] ? fontHashTree[key] + 1 : 1;
          }
          const prevailedTreeItem = Object.entries(fontHashTree).sort(
            (a, b) => b[1] - a[1]
          )[0];
          const [family, style] = prevailedTreeItem[0].split("::");
          const prevailedFont = {
            family,
            style
          };
          await figma.loadFontAsync(prevailedFont);
          node.fontName = prevailedFont;
          if (report) report.fontMutated = true;
        } else if (options && options.smartStrategy === "strict") {
          return setCharactersWithStrictMatchFont(node, characters, fallbackFont);
        } else if (options && options.smartStrategy === "experimental") {
          return setCharactersWithSmartMatchFont(node, characters, fallbackFont);
        } else {
          const firstCharFont = node.getRangeFontName(0, 1);
          await figma.loadFontAsync(firstCharFont);
          node.fontName = firstCharFont;
          if (report) report.fontMutated = true;
        }
      } else {
        await figma.loadFontAsync({
          family: node.fontName.family,
          style: node.fontName.style
        });
      }
    } catch (err) {
      console.warn(
        `Failed to load "${node.fontName["family"]} ${node.fontName["style"]}" font and replaced with fallback "${fallbackFont.family} ${fallbackFont.style}"`,
        err
      );
      await figma.loadFontAsync(fallbackFont);
      node.fontName = fallbackFont;
      if (report) report.fontMutated = true;
    }
    try {
      node.characters = characters;
      return true;
    } catch (err) {
      console.warn(`Failed to set characters. Skipped.`, err);
      return false;
    }
  };
  function captureFontSnapshot(node) {
    const fn = node.fontName;
    if (fn && typeof fn === "object" && "family" in fn) {
      return { family: fn.family, style: fn.style };
    }
    try {
      if (typeof node.getStyledTextSegments === "function") {
        const segments = node.getStyledTextSegments(["fontName"]).map((s) => ({
          start: s.start,
          end: s.end,
          fontName: s.fontName
        }));
        return { mixed: true, segments };
      }
    } catch (e) {
    }
    return { mixed: true };
  }
  var setCharactersWithStrictMatchFont = async (node, characters, fallbackFont) => {
    const fontHashTree = {};
    for (let i = 1; i < node.characters.length; i++) {
      const startIdx = i - 1;
      const startCharFont = node.getRangeFontName(startIdx, i);
      const startCharFontVal = `${startCharFont.family}::${startCharFont.style}`;
      while (i < node.characters.length) {
        i++;
        const charFont = node.getRangeFontName(i - 1, i);
        if (startCharFontVal !== `${charFont.family}::${charFont.style}`) {
          break;
        }
      }
      fontHashTree[`${startIdx}_${i}`] = startCharFontVal;
    }
    await figma.loadFontAsync(fallbackFont);
    node.fontName = fallbackFont;
    node.characters = characters;
    console.log(fontHashTree);
    await Promise.all(
      Object.keys(fontHashTree).map(async (range) => {
        console.log(range, fontHashTree[range]);
        const [start, end] = range.split("_");
        const [family, style] = fontHashTree[range].split("::");
        const matchedFont = {
          family,
          style
        };
        await figma.loadFontAsync(matchedFont);
        return node.setRangeFontName(Number(start), Number(end), matchedFont);
      })
    );
    return true;
  };
  var setCharactersWithSmartMatchFont = async (node, characters, fallbackFont) => {
    const rangeTree = buildLinearOrder(node);
    const fontsToLoad = uniqBy(
      rangeTree,
      ({ family, style }) => `${family}::${style}`
    ).map(({ family, style }) => ({
      family,
      style
    }));
    await Promise.all([...fontsToLoad, fallbackFont].map(figma.loadFontAsync));
    node.fontName = fallbackFont;
    node.characters = characters;
    let prevPos = 0;
    rangeTree.forEach(({ family, style, delimiter }) => {
      if (prevPos < node.characters.length) {
        const delimeterPos = node.characters.indexOf(delimiter, prevPos);
        const endPos = delimeterPos > prevPos ? delimeterPos : node.characters.length;
        const matchedFont = {
          family,
          style
        };
        node.setRangeFontName(prevPos, endPos, matchedFont);
        prevPos = endPos + 1;
      }
    });
    return true;
  };

  // plugin/utils/creatorValidation.ts
  function assertNonEmptyExplicitName(value, parameterName, command, recovery) {
    if (value === "") {
      throw new Error(
        `${command}: ${parameterName} must not be empty. ${recovery}`
      );
    }
  }

  // plugin/handlers/nodeCreators.ts
  async function resolveAppendableParent(parentId, command) {
    if (!parentId) throw new Error(`${command}: missing parentId parameter.`);
    const parent = await figma.getNodeByIdAsync(parentId);
    if (!parent) throw new Error(`${command}: parent node not found with ID: ${parentId}.`);
    if (!("appendChild" in parent)) {
      throw new Error(`${command}: parent '${parent.name}' (type ${parent.type}) cannot contain children.`);
    }
    return parent;
  }
  async function createShape(params) {
    var _a, _b, _c;
    const {
      type,
      x = 0,
      y = 0,
      width = 100,
      height = 100,
      name,
      parentId,
      useAbsolutePosition = false,
      fillColor,
      strokeColor,
      arcData,
      pointCount,
      innerRadius,
      cornerRadius,
      coordinateSpace = "parent"
    } = params || {};
    if (!type) {
      throw new Error("Missing shape type parameter");
    }
    if (cornerRadius !== void 0) {
      if (typeof cornerRadius !== "number" || cornerRadius < 0) {
        throw new Error(`create_shape: cornerRadius must be a non-negative number, got ${cornerRadius}`);
      }
      if (type.toUpperCase() !== "RECTANGLE") {
        throw new Error(`create_shape: cornerRadius is only supported for RECTANGLE, got ${type}`);
      }
    }
    assertNonEmptyExplicitName(
      name,
      "name",
      "create_shape",
      "Omit name to use the default name."
    );
    const upperType = type.toUpperCase();
    if (arcData !== void 0 && upperType !== "ELLIPSE") {
      throw new Error(`arcData is only supported for shape type ELLIPSE, got ${type}`);
    }
    if ((upperType === "POLYGON" || upperType === "STAR") && pointCount === void 0) {
      throw new Error(`pointCount is required for shape type ${type}`);
    }
    if (innerRadius !== void 0 && upperType !== "STAR") {
      throw new Error(`innerRadius is only supported for shape type STAR, got ${type}`);
    }
    const parent = await resolveAppendableParent(parentId, "create_shape");
    let posX = x;
    let posY = y;
    if (coordinateSpace === "canvas") {
      const offset = await getAbsoluteOffset(parent);
      posX = x - offset.x;
      posY = y - offset.y;
    }
    if ((upperType === "POLYGON" || upperType === "STAR") && pointCount < 3) {
      throw new Error(`${upperType === "POLYGON" ? "Polygons" : "Stars"} require pointCount >= 3`);
    }
    let createNode;
    switch (upperType) {
      case "RECTANGLE":
        createNode = () => figma.createRectangle();
        break;
      case "ELLIPSE":
        createNode = () => figma.createEllipse();
        break;
      case "POLYGON":
        createNode = () => figma.createPolygon();
        break;
      case "STAR":
        createNode = () => figma.createStar();
        break;
      default:
        throw new Error(`Unsupported shape type: ${type}`);
    }
    const node = createNode();
    try {
      parent.appendChild(node);
      if (upperType === "ELLIPSE" && arcData) {
        node.arcData = {
          startingAngle: (_a = arcData.startingAngle) != null ? _a : 0,
          endingAngle: (_b = arcData.endingAngle) != null ? _b : Math.PI * 2,
          innerRadius: (_c = arcData.innerRadius) != null ? _c : 0
        };
      }
      if ((upperType === "POLYGON" || upperType === "STAR") && pointCount !== void 0) {
        node.pointCount = pointCount;
      }
      if (upperType === "STAR" && innerRadius !== void 0) {
        node.innerRadius = innerRadius;
      }
      node.x = posX;
      node.y = posY;
      node.resize(width, height);
      if (name !== void 0) {
        node.name = name;
      } else {
        node.name = type.charAt(0).toUpperCase() + type.slice(1).toLowerCase();
      }
      if (cornerRadius !== void 0 && upperType === "RECTANGLE") {
        node.cornerRadius = cornerRadius;
      }
      if (fillColor) {
        node.fills = [{
          type: "SOLID",
          color: {
            r: parseFloat(fillColor.r) || 0,
            g: parseFloat(fillColor.g) || 0,
            b: parseFloat(fillColor.b) || 0
          },
          opacity: typeof fillColor.a === "number" ? fillColor.a : 1
        }];
      }
      if (strokeColor) {
        node.strokes = [{
          type: "SOLID",
          color: {
            r: parseFloat(strokeColor.r) || 0,
            g: parseFloat(strokeColor.g) || 0,
            b: parseFloat(strokeColor.b) || 0
          },
          opacity: typeof strokeColor.a === "number" ? strokeColor.a : 1
        }];
      }
      if (typeof (params == null ? void 0 : params.strokeWeight) === "number" && params.strokeWeight > 0) {
        node.strokeWeight = params.strokeWeight;
      }
      if (useAbsolutePosition && parentId) {
        if (parent && (parent.layoutMode === "HORIZONTAL" || parent.layoutMode === "VERTICAL")) {
          node.layoutPositioning = "ABSOLUTE";
          node.x = posX;
          node.y = posY;
        }
      }
      const result = {
        id: node.id,
        name: node.name,
        type: node.type,
        x: node.x,
        y: node.y,
        width: node.width,
        height: node.height,
        parentId: node.parent ? node.parent.id : void 0
      };
      return result;
    } catch (error) {
      rethrowAfterCreatorCleanup(error, node, "create_shape", parentId);
    }
  }
  async function createFrame(params) {
    const {
      x = 0,
      y = 0,
      width = 100,
      height = 100,
      name = "Frame",
      parentId,
      fillColor,
      strokeColor,
      strokeWeight,
      layoutMode = "NONE",
      layoutWrap = "NO_WRAP",
      paddingTop = 10,
      paddingRight = 10,
      paddingBottom = 10,
      paddingLeft = 10,
      primaryAxisAlignItems = "MIN",
      counterAxisAlignItems = "MIN",
      layoutSizingHorizontal = "FIXED",
      layoutSizingVertical = "FIXED",
      itemSpacing = 0,
      cornerRadius,
      coordinateSpace = "parent"
    } = params || {};
    assertNonEmptyExplicitName(
      name,
      "name",
      "create_frame",
      "Omit name to use the default name."
    );
    const parentNode = await resolveAppendableParent(parentId, "create_frame");
    let frameX = x;
    let frameY = y;
    if (coordinateSpace === "canvas") {
      const offset = await getAbsoluteOffset(parentNode);
      frameX = x - offset.x;
      frameY = y - offset.y;
    }
    const frame = figma.createFrame();
    try {
      parentNode.appendChild(frame);
      frame.x = frameX;
      frame.y = frameY;
      frame.resize(width, height);
      frame.name = name;
      if (cornerRadius !== void 0) {
        if (typeof cornerRadius !== "number" || cornerRadius < 0) {
          throw new Error(`create_frame: cornerRadius must be a non-negative number, got ${cornerRadius}`);
        }
        frame.cornerRadius = cornerRadius;
      }
      if (layoutMode !== "NONE") {
        frame.layoutMode = layoutMode;
        frame.layoutWrap = layoutWrap;
        frame.paddingTop = paddingTop;
        frame.paddingRight = paddingRight;
        frame.paddingBottom = paddingBottom;
        frame.paddingLeft = paddingLeft;
        frame.primaryAxisAlignItems = primaryAxisAlignItems;
        frame.counterAxisAlignItems = counterAxisAlignItems;
        frame.layoutSizingHorizontal = layoutSizingHorizontal;
        frame.layoutSizingVertical = layoutSizingVertical;
        frame.itemSpacing = itemSpacing;
      }
      if (fillColor) {
        const paintStyle = {
          type: "SOLID",
          color: {
            r: parseFloat(fillColor.r) || 0,
            g: parseFloat(fillColor.g) || 0,
            b: parseFloat(fillColor.b) || 0
          },
          opacity: typeof fillColor.a === "number" ? fillColor.a : 1
        };
        frame.fills = [paintStyle];
      }
      if (strokeColor) {
        const strokeStyle = {
          type: "SOLID",
          color: {
            r: parseFloat(strokeColor.r) || 0,
            g: parseFloat(strokeColor.g) || 0,
            b: parseFloat(strokeColor.b) || 0
          },
          opacity: typeof strokeColor.a === "number" ? strokeColor.a : 1
        };
        frame.strokes = [strokeStyle];
      }
      if (strokeWeight !== void 0) {
        frame.strokeWeight = strokeWeight;
      }
      const result = {
        id: frame.id,
        name: frame.name,
        x: frame.x,
        y: frame.y,
        width: frame.width,
        height: frame.height,
        fills: frame.fills,
        strokes: frame.strokes,
        strokeWeight: frame.strokeWeight,
        layoutMode: frame.layoutMode,
        layoutWrap: frame.layoutWrap,
        parentId: frame.parent ? frame.parent.id : void 0
      };
      return result;
    } catch (error) {
      rethrowAfterCreatorCleanup(error, frame, "create_frame", parentId);
    }
  }
  async function createSection(params) {
    const {
      x = 0,
      y = 0,
      width = 1e3,
      height = 1e3,
      name = "Section",
      parentId,
      coordinateSpace = "parent"
    } = params || {};
    assertNonEmptyExplicitName(
      name,
      "name",
      "create_section",
      "Omit name to use the default name."
    );
    const parentNode = await resolveAppendableParent(parentId, "create_section");
    let sectionX = x;
    let sectionY = y;
    if (coordinateSpace === "canvas") {
      const offset = await getAbsoluteOffset(parentNode);
      sectionX = x - offset.x;
      sectionY = y - offset.y;
    }
    const section = figma.createSection();
    try {
      parentNode.appendChild(section);
      section.x = sectionX;
      section.y = sectionY;
      section.resizeWithoutConstraints(width, height);
      section.name = name;
      const result = {
        id: section.id,
        name: section.name,
        width: section.width,
        height: section.height,
        parentId: section.parent ? section.parent.id : void 0
      };
      return result;
    } catch (error) {
      rethrowAfterCreatorCleanup(error, section, "create_section", parentId);
    }
  }
  function getFontStyle(weight) {
    switch (weight) {
      case 100:
        return "Thin";
      case 200:
        return "Extra Light";
      case 300:
        return "Light";
      case 400:
        return "Regular";
      case 500:
        return "Medium";
      case 600:
        return "Semi Bold";
      case 700:
        return "Bold";
      case 800:
        return "Extra Bold";
      case 900:
        return "Black";
      default:
        throw new Error(`Unsupported fontWeight ${weight}; expected one of 100, 200, 300, 400, 500, 600, 700, 800, or 900.`);
    }
  }
  async function createText(params) {
    const {
      x = 0,
      y = 0,
      text = "Text",
      fontSize = 14,
      fontWeight = 400,
      fontColor = { r: 0, g: 0, b: 0, a: 1 },
      // Default to black
      name,
      parentId,
      width,
      textAlign,
      textAlignHorizontal,
      lineHeight,
      letterSpacing,
      coordinateSpace = "parent"
    } = params || {};
    assertNonEmptyExplicitName(
      name,
      "name",
      "create_text",
      "Omit name to use the default name."
    );
    const fontStyle = getFontStyle(fontWeight);
    const parentNode = await resolveAppendableParent(parentId, "create_text");
    let textX = x;
    let textY = y;
    if (coordinateSpace === "canvas") {
      const offset = await getAbsoluteOffset(parentNode);
      textX = x - offset.x;
      textY = y - offset.y;
    }
    const textNode = figma.createText();
    try {
      parentNode.appendChild(textNode);
      textNode.x = textX;
      textNode.y = textY;
      textNode.name = name !== void 0 ? name : text;
      await figma.loadFontAsync({
        family: "Inter",
        style: fontStyle
      });
      textNode.fontName = { family: "Inter", style: fontStyle };
      textNode.fontSize = fontSize;
      if (lineHeight !== void 0) {
        if (typeof lineHeight === "number") {
          textNode.lineHeight = { unit: "PIXELS", value: lineHeight };
        } else if (lineHeight && typeof lineHeight === "object") {
          const unitMap = { PIXELS: "PIXELS", PERCENT: "PERCENT", AUTO: "AUTO" };
          const unit = unitMap[String(lineHeight.unit || "PIXELS").toUpperCase()];
          if (!unit) throw new Error(`create_text: lineHeight.unit must be PIXELS/PERCENT/AUTO`);
          textNode.lineHeight = unit === "AUTO" ? { unit: "AUTO" } : { unit, value: Number(lineHeight.value) || 0 };
        }
      }
      if (letterSpacing !== void 0) {
        const spValue = typeof letterSpacing === "number" ? { unit: "PIXELS", value: letterSpacing } : { unit: String(letterSpacing.unit || "PIXELS").toUpperCase() === "PERCENT" ? "PERCENT" : "PIXELS", value: Number(letterSpacing.value) || 0 };
        textNode.letterSpacing = spValue;
      }
      if (width !== void 0) {
        if (typeof width !== "number" || width <= 0) {
          throw new Error(`create_text: width must be a positive number, got ${width}`);
        }
        textNode.textAutoResize = "HEIGHT";
        textNode.resize(width, textNode.height);
      }
      const alignInput = textAlignHorizontal != null ? textAlignHorizontal : textAlign;
      if (alignInput !== void 0) {
        const alignMap = { LEFT: "LEFT", CENTER: "CENTER", RIGHT: "RIGHT", JUSTIFIED: "JUSTIFIED" };
        const align = alignMap[String(alignInput).toUpperCase()];
        if (!align) throw new Error(`create_text: textAlignHorizontal must be LEFT/CENTER/RIGHT/JUSTIFIED, got ${alignInput}`);
        textNode.textAlignHorizontal = align;
      }
      await setCharacters(textNode, text);
      const paintStyle = {
        type: "SOLID",
        color: {
          r: parseFloat(fontColor.r) || 0,
          g: parseFloat(fontColor.g) || 0,
          b: parseFloat(fontColor.b) || 0
        },
        opacity: typeof fontColor.a === "number" ? fontColor.a : 1
      };
      textNode.fills = [paintStyle];
      const result = {
        id: textNode.id,
        name: textNode.name,
        x: textNode.x,
        y: textNode.y,
        width: textNode.width,
        height: textNode.height,
        characters: textNode.characters,
        fontSize: textNode.fontSize,
        fontWeight,
        fontColor,
        fontName: textNode.fontName,
        fills: textNode.fills,
        parentId: textNode.parent ? textNode.parent.id : void 0
      };
      return result;
    } catch (error) {
      rethrowAfterCreatorCleanup(error, textNode, "create_text", parentId);
    }
  }
  async function cloneNode(params) {
    const { nodeId, x, y } = params || {};
    if (!nodeId) {
      throw new Error("Missing nodeId parameter");
    }
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) {
      throw new Error(`Node not found with ID: ${nodeId}`);
    }
    const parent = node.parent;
    if (!parent) {
      throw new Error(`node_clone: '${node.name}' has no parent and cannot be cloned.`);
    }
    if (!("appendChild" in parent)) {
      throw new Error(`node_clone: parent '${parent.name}' (type ${parent.type}) cannot accept cloned children.`);
    }
    const verifiedParentId = parent.id;
    const clone = node.clone();
    try {
      parent.appendChild(clone);
      if (x !== void 0 && y !== void 0) {
        clone.x = x;
        clone.y = y;
      }
      const result = {
        id: clone.id,
        name: clone.name,
        x: "x" in clone ? clone.x : void 0,
        y: "y" in clone ? clone.y : void 0,
        width: "width" in clone ? clone.width : void 0,
        height: "height" in clone ? clone.height : void 0,
        // D11: report where the node actually landed, so the caller can
        // confirm containment from the response instead of re-reading.
        parentId: clone.parent ? clone.parent.id : void 0
      };
      return result;
    } catch (error) {
      rethrowAfterCreatorCleanup(error, clone, "node_clone", verifiedParentId);
    }
  }

  // plugin/utils/batchResult.ts
  function deriveBatchStatus(succeeded, failed, skipped) {
    if (succeeded > 0 && failed === 0 && skipped === 0) return "success";
    if (succeeded > 0) return "partial_success";
    return "failed";
  }
  function batchEnvelope(requested, succeeded, failed, skipped) {
    const status = deriveBatchStatus(succeeded, failed, skipped);
    return {
      success: status === "success",
      status,
      requestedCount: requested,
      succeededCount: succeeded,
      failedCount: failed,
      skippedCount: skipped
    };
  }

  // plugin/handlers/nodeModifiers.ts
  async function transformNode(params) {
    const { nodeId, x, y, width, height, coordinateSpace = "parent" } = params || {};
    if (!nodeId) {
      throw new Error("Missing nodeId parameter");
    }
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) {
      throw new Error(`Node not found with ID: ${nodeId}`);
    }
    const warnings = [];
    if (x !== void 0 || y !== void 0) {
      if (!("x" in node) || !("y" in node)) {
        throw new Error(`Node does not support position: ${nodeId}`);
      }
      const parent = node.parent;
      if (parent && "layoutMode" in parent && parent.layoutMode !== "NONE") {
        const isAbsolute = "layoutPositioning" in node && node.layoutPositioning === "ABSOLUTE";
        if (!isAbsolute) {
          throw new Error(`Operation Denied: Cannot set x/y on node '${node.name}' because its parent ('${parent.name}') has Auto-layout applied and the node is not absolutely positioned. To reposition this node, either change its order in the parent's children array, set its layoutPositioning to "ABSOLUTE", or remove Auto-layout from the parent.`);
        }
      }
      let targetX = x;
      let targetY = y;
      if (coordinateSpace === "canvas") {
        const offset = await getAbsoluteOffset(parent);
        if (x !== void 0) targetX = x - offset.x;
        if (y !== void 0) targetY = y - offset.y;
      }
      if (targetX !== void 0) node.x = targetX;
      if (targetY !== void 0) node.y = targetY;
    }
    if (width !== void 0 || height !== void 0) {
      if (!("resize" in node)) {
        throw new Error(`Node does not support resizing: ${nodeId}`);
      }
      let newWidth = width !== void 0 ? width : node.width;
      let newHeight = height !== void 0 ? height : node.height;
      const parent = node.parent;
      if (parent && "layoutMode" in parent && parent.layoutMode !== "NONE") {
        const isAbsolute = "layoutPositioning" in node && node.layoutPositioning === "ABSOLUTE";
        if (!isAbsolute) {
          if (width !== void 0 && "layoutSizingHorizontal" in node && node.layoutSizingHorizontal !== "FIXED") {
            warnings.push(`Horizontal resize applied to '${node.name}', which reverted its layoutSizingHorizontal from ${node.layoutSizingHorizontal} to FIXED.`);
          }
          if (height !== void 0 && "layoutSizingVertical" in node && node.layoutSizingVertical !== "FIXED") {
            warnings.push(`Vertical resize applied to '${node.name}', which reverted its layoutSizingVertical from ${node.layoutSizingVertical} to FIXED.`);
          }
        }
      } else if (!parent || "layoutMode" in parent && parent.layoutMode === "NONE") {
        if (width !== void 0 && "layoutSizingHorizontal" in node && node.layoutSizingHorizontal !== "FIXED") {
          warnings.push(`Horizontal resize applied to '${node.name}', which reverted its layoutSizingHorizontal from ${node.layoutSizingHorizontal} to FIXED.`);
        }
        if (height !== void 0 && "layoutSizingVertical" in node && node.layoutSizingVertical !== "FIXED") {
          warnings.push(`Vertical resize applied to '${node.name}', which reverted its layoutSizingVertical from ${node.layoutSizingVertical} to FIXED.`);
        }
      }
      node.resize(newWidth, newHeight);
    }
    const result = {
      id: node.id,
      name: node.name,
      x: "x" in node ? node.x : void 0,
      y: "y" in node ? node.y : void 0,
      width: "width" in node ? node.width : void 0,
      height: "height" in node ? node.height : void 0
    };
    if (warnings.length > 0) result.warnings = warnings;
    return result;
  }
  function alreadyGoneRecovery(nodeId) {
    return `Node ${nodeId} no longer exists, so the deletion you asked for is already in effect. The usual cause is that this batch also named one of its ancestors, and removing the ancestor removed this node too. Do NOT retry this row \u2014 dispatcher prevalidation refuses the whole command for an unresolvable node. Confirm with node_info (an absent node comes back in missingNodeIds) and treat this target as deleted.`;
  }
  function alreadyGoneReason(nodeId) {
    return `Node not found: ${nodeId}. ${alreadyGoneRecovery(nodeId)}`;
  }
  async function deleteMultipleNodes(params) {
    const { nodeIds } = params || {};
    const commandId = generateCommandId();
    if (!nodeIds || !Array.isArray(nodeIds) || nodeIds.length === 0) {
      const errorMsg = "Missing or invalid nodeIds parameter";
      await sendProgressUpdate(
        commandId,
        "node_delete",
        "error",
        0,
        0,
        0,
        errorMsg,
        { error: errorMsg }
      );
      throw new Error(errorMsg);
    }
    console.log(`Starting deletion of ${nodeIds.length} nodes`);
    await sendProgressUpdate(
      commandId,
      "node_delete",
      "started",
      0,
      nodeIds.length,
      0,
      `Starting deletion of ${nodeIds.length} nodes`,
      { requestedCount: nodeIds.length }
    );
    const results = [];
    let successCount = 0;
    let failureCount = 0;
    const CHUNK_SIZE = 50;
    const chunks = [];
    for (let i = 0; i < nodeIds.length; i += CHUNK_SIZE) {
      chunks.push(nodeIds.slice(i, i + CHUNK_SIZE));
    }
    console.log(`Split ${nodeIds.length} deletions into ${chunks.length} chunks`);
    await sendProgressUpdate(
      commandId,
      "node_delete",
      "in_progress",
      5,
      nodeIds.length,
      0,
      `Preparing to delete ${nodeIds.length} nodes using ${chunks.length} chunks`,
      {
        requestedCount: nodeIds.length,
        chunks: chunks.length,
        chunkSize: CHUNK_SIZE
      }
    );
    for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
      const chunk = chunks[chunkIndex];
      console.log(
        `Processing chunk ${chunkIndex + 1}/${chunks.length} with ${chunk.length} nodes`
      );
      await sendProgressUpdate(
        commandId,
        "node_delete",
        "in_progress",
        Math.round(5 + chunkIndex / chunks.length * 90),
        nodeIds.length,
        successCount + failureCount,
        `Processing deletion chunk ${chunkIndex + 1}/${chunks.length}`,
        {
          currentChunk: chunkIndex + 1,
          totalChunks: chunks.length,
          // Q26/R9: progress uses the shared envelope count names — no second
          // count vocabulary. Local vars stay `successCount`/`failureCount`.
          succeededCount: successCount,
          failedCount: failureCount
        }
      );
      const chunkPromises = chunk.map(async (nodeId) => {
        try {
          const node = await figma.getNodeByIdAsync(nodeId);
          if (!node) {
            console.error(`Node not found: ${nodeId}`);
            return {
              success: false,
              nodeId,
              error: alreadyGoneReason(nodeId)
            };
          }
          const nodeInfo = {
            id: node.id,
            name: node.name,
            type: node.type
          };
          node.remove();
          console.log(`Successfully deleted node: ${nodeId}`);
          return {
            success: true,
            nodeId,
            nodeInfo
          };
        } catch (error) {
          const errorMessage = describeError(error);
          console.error(`Error deleting node ${nodeId}: ${errorMessage}`);
          return {
            success: false,
            nodeId,
            error: /does not exist|already (been )?removed/i.test(errorMessage) ? `${errorMessage}. ${alreadyGoneRecovery(nodeId)}` : errorMessage
          };
        }
      });
      const chunkResults = await Promise.all(chunkPromises);
      chunkResults.forEach((result) => {
        if (result.success) {
          successCount++;
        } else {
          failureCount++;
        }
        results.push(result);
      });
      await sendProgressUpdate(
        commandId,
        "node_delete",
        "in_progress",
        Math.round(5 + (chunkIndex + 1) / chunks.length * 90),
        nodeIds.length,
        successCount + failureCount,
        `Completed chunk ${chunkIndex + 1}/${chunks.length}. ${successCount} successful, ${failureCount} failed so far.`,
        {
          currentChunk: chunkIndex + 1,
          totalChunks: chunks.length,
          // Q26/R9: shared envelope count names in progress, not a second vocabulary.
          succeededCount: successCount,
          failedCount: failureCount,
          chunkResults
        }
      );
      if (chunkIndex < chunks.length - 1) {
        await yieldToEventLoop();
      }
    }
    console.log(
      `Deletion complete: ${successCount} successful, ${failureCount} failed`
    );
    await sendProgressUpdate(
      commandId,
      "node_delete",
      "completed",
      100,
      nodeIds.length,
      successCount + failureCount,
      `Node deletion complete: ${successCount} successful, ${failureCount} failed`,
      {
        // Q26: only the shared envelope counts in the progress payload.
        requestedCount: nodeIds.length,
        succeededCount: successCount,
        failedCount: failureCount,
        completedInChunks: chunks.length,
        results
      }
    );
    const formattedResults = results.map((r) => ({
      success: r.success,
      status: r.success ? "success" : "failed",
      nodeId: r.nodeId,
      error: r.error,
      nodeInfo: r.nodeInfo
    }));
    return {
      ...batchEnvelope(nodeIds.length, successCount, failureCount, 0),
      results: formattedResults,
      completedInChunks: chunks.length,
      commandId
    };
  }
  async function viewNavigate(params) {
    if (!params || !params.ids || !Array.isArray(params.ids)) {
      throw new Error("Missing or invalid ids parameter");
    }
    if (params.ids.length === 0) {
      throw new Error("ids array cannot be empty");
    }
    const resolvedNodes = [];
    const pageNodes = [];
    for (const id of params.ids) {
      const node = await figma.getNodeByIdAsync(id);
      if (!node) {
        throw new Error(`Node not found with ID: ${id}`);
      }
      if (node.type === "DOCUMENT") {
        throw new Error("Cannot navigate to DOCUMENT root");
      }
      if (node.type === "PAGE") {
        pageNodes.push(node);
      } else {
        resolvedNodes.push(node);
      }
    }
    if (pageNodes.length > 0) {
      if (pageNodes.length > 1 || resolvedNodes.length > 0) {
        throw new Error("Cannot navigate to mixed targets or multiple pages");
      }
      const page = pageNodes[0];
      await figma.setCurrentPageAsync(page);
      return {
        pageId: page.id,
        pageName: page.name
      };
    } else {
      const pages = resolvedNodes.map((node) => {
        const page = getContainingPageNode(node);
        if (!page) {
          throw new Error(`Node ${node.id} is detached and not on a page`);
        }
        return page;
      });
      const firstPage = pages[0];
      for (const page of pages) {
        if (page.id !== firstPage.id) {
          throw new Error("Selected nodes must belong to the same page");
        }
      }
      await figma.setCurrentPageAsync(firstPage);
      figma.currentPage.selection = resolvedNodes;
      figma.viewport.scrollAndZoomIntoView(resolvedNodes);
      const selectedNodes = resolvedNodes.map((node) => ({
        name: node.name,
        id: node.id
      }));
      return {
        success: true,
        count: resolvedNodes.length,
        selectedNodes,
        message: `Selected ${resolvedNodes.length} nodes`
      };
    }
  }
  async function setNodeName(params) {
    const { nodeId, name } = params || {};
    if (!nodeId) {
      throw new Error("Missing nodeId parameter");
    }
    if (name === void 0) {
      throw new Error("Missing name parameter");
    }
    assertNonEmptyExplicitName(
      name,
      "name",
      "node_rename",
      "Supply a non-empty name."
    );
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) {
      throw new Error(`Node not found with ID: ${nodeId}`);
    }
    const oldName = node.name;
    node.name = name;
    return {
      id: node.id,
      name: node.name,
      oldName
    };
  }
  async function groupNodes(params) {
    const { nodes, name } = params;
    if (!nodes || nodes.length < 2) {
      throw new Error("At least 2 nodes are required to create a group");
    }
    assertNonEmptyExplicitName(
      name,
      "name",
      "node_group",
      "Omit name to use Figma's default group name."
    );
    const resolvedNodes = [];
    for (const { nodeId } of nodes) {
      const node = await figma.getNodeByIdAsync(nodeId);
      if (node) resolvedNodes.push(node);
    }
    if (resolvedNodes.length < 2) {
      throw new Error("Could not resolve enough nodes to group");
    }
    const parent = resolvedNodes[0].parent;
    if (!parent) {
      throw new Error("Nodes must have a parent to be grouped");
    }
    for (const node of resolvedNodes) {
      if (node.parent !== parent) {
        throw new Error("All nodes must have the same parent to be grouped");
      }
    }
    const group = figma.group(resolvedNodes, parent);
    if (name !== void 0) group.name = name;
    return { id: group.id, name: group.name, childCount: group.children.length };
  }
  async function ungroupNodes(params) {
    const { nodeId } = params;
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) throw new Error(`Node not found with ID: ${nodeId}`);
    if (node.type !== "GROUP") {
      throw new Error(`Node is not a group (got ${node.type})`);
    }
    const parent = node.parent;
    const children = [...node.children];
    const childIds = children.map((c) => ({ id: c.id, name: c.name }));
    figma.ungroup(node);
    return { ungroupedChildren: childIds, parentId: parent ? parent.id : null };
  }
  async function flattenNode(params) {
    const { nodeId } = params;
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) throw new Error(`Node not found with ID: ${nodeId}`);
    const parent = node.parent;
    if (!parent || !("children" in parent) || !("insertChild" in parent)) {
      throw new Error(`node_flatten: '${node.name}' has no valid parent container.`);
    }
    const index = parent.children.indexOf(node);
    if (index < 0) {
      throw new Error(`node_flatten: '${node.name}' is no longer a child of its resolved parent.`);
    }
    const flattened = figma.flatten([node], parent, index);
    return {
      id: flattened.id,
      name: flattened.name,
      type: flattened.type,
      parentId: flattened.parent ? flattened.parent.id : null
    };
  }
  async function insertChild(params) {
    const { parentId, childId, index } = params;
    const parent = await figma.getNodeByIdAsync(parentId);
    if (!parent) throw new Error(`Parent not found: ${parentId}`);
    if (!("children" in parent)) {
      throw new Error(`Parent node cannot have children (type: ${parent.type})`);
    }
    const child = await figma.getNodeByIdAsync(childId);
    if (!child) throw new Error(`Child not found: ${childId}`);
    if (parentId === childId) {
      throw new Error(`Operation Denied: A node cannot be inserted into itself.`);
    }
    if (isAncestorOf(child, parent)) {
      throw new Error(`Operation Denied: Cannot insert node '${child.name}' into '${parent.name}' \u2014 the parent is a descendant of the node (cyclic hierarchy).`);
    }
    if (child.type === "PAGE" && parent.type !== "DOCUMENT") {
      throw new Error(`Operation Denied: A PAGE node can only be inserted into a DOCUMENT.`);
    }
    if (child.type !== "PAGE" && parent.type === "DOCUMENT") {
      throw new Error(`Operation Denied: Only PAGE nodes can be inserted directly into a DOCUMENT.`);
    }
    if (index !== void 0) {
      const length = parent.children.length;
      if (index < 0 || index > length) {
        throw new Error(`Operation Denied: index ${index} is out of range for parent '${parent.name}' (valid: 0\u2013${length}). Omit 'index' to append.`);
      }
      parent.insertChild(index, child);
    } else {
      parent.appendChild(child);
    }
    return { childId: child.id, newParentId: parent.id, index: parent.children.indexOf(child) };
  }

  // plugin/utils/exportUtils.ts
  function customBase64Encode(bytes) {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let base64 = "";
    const byteLength = bytes.byteLength;
    const byteRemainder = byteLength % 3;
    const mainLength = byteLength - byteRemainder;
    let a, b, c, d;
    let chunk;
    for (let i = 0; i < mainLength; i = i + 3) {
      chunk = bytes[i] << 16 | bytes[i + 1] << 8 | bytes[i + 2];
      a = (chunk & 16515072) >> 18;
      b = (chunk & 258048) >> 12;
      c = (chunk & 4032) >> 6;
      d = chunk & 63;
      base64 += chars[a] + chars[b] + chars[c] + chars[d];
    }
    if (byteRemainder === 1) {
      chunk = bytes[mainLength];
      a = (chunk & 252) >> 2;
      b = (chunk & 3) << 4;
      base64 += chars[a] + chars[b] + "==";
    } else if (byteRemainder === 2) {
      chunk = bytes[mainLength] << 8 | bytes[mainLength + 1];
      a = (chunk & 64512) >> 10;
      b = (chunk & 1008) >> 4;
      c = (chunk & 15) << 2;
      base64 += chars[a] + chars[b] + chars[c] + "=";
    }
    return base64;
  }
  function base64ToBytes(b64) {
    let base64 = b64.replace(/\s/g, "").replace(/^data:.*?;base64,/, "");
    while (base64.length % 4 !== 0) {
      base64 += "=";
    }
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) {
      throw new Error("Invalid base64 string");
    }
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const lookup = new Uint8Array(256);
    for (let i = 0; i < chars.length; i++) {
      lookup[chars.charCodeAt(i)] = i;
    }
    let bufferLength = base64.length * 0.75;
    if (base64[base64.length - 1] === "=") bufferLength--;
    if (base64[base64.length - 2] === "=") bufferLength--;
    const bytes = new Uint8Array(bufferLength);
    let p = 0;
    for (let i = 0; i < base64.length; i += 4) {
      const encoded1 = lookup[base64.charCodeAt(i)];
      const encoded2 = lookup[base64.charCodeAt(i + 1)];
      const encoded3 = lookup[base64.charCodeAt(i + 2)];
      const encoded4 = lookup[base64.charCodeAt(i + 3)];
      bytes[p++] = encoded1 << 2 | encoded2 >> 4;
      if (base64[i + 2] !== "=") {
        bytes[p++] = (encoded2 & 15) << 4 | encoded3 >> 2;
        if (base64[i + 3] !== "=") {
          bytes[p++] = (encoded3 & 3) << 6 | encoded4 & 63;
        }
      }
    }
    return bytes;
  }
  function bytesToUtf8(bytes) {
    if (typeof TextDecoder !== "undefined") {
      return new TextDecoder("utf-8").decode(bytes);
    }
    let out = "";
    let i = 0;
    const len = bytes.length;
    while (i < len) {
      const b1 = bytes[i++];
      if (b1 < 128) {
        out += String.fromCharCode(b1);
      } else if (b1 >= 192 && b1 < 224) {
        const b2 = bytes[i++];
        out += String.fromCharCode((b1 & 31) << 6 | b2 & 63);
      } else if (b1 >= 224 && b1 < 240) {
        const b2 = bytes[i++];
        const b3 = bytes[i++];
        out += String.fromCharCode((b1 & 15) << 12 | (b2 & 63) << 6 | b3 & 63);
      } else {
        const b2 = bytes[i++];
        const b3 = bytes[i++];
        const b4 = bytes[i++];
        let cp = (b1 & 7) << 18 | (b2 & 63) << 12 | (b3 & 63) << 6 | b4 & 63;
        cp -= 65536;
        out += String.fromCharCode(55296 + (cp >> 10), 56320 + (cp & 1023));
      }
    }
    return out;
  }

  // plugin/handlers/stylingHandlers.ts
  async function setFillColor(params) {
    console.log("setFillColor", params);
    const { nodeId, color, image, gradient, clear } = params || {};
    if (!nodeId) {
      throw new Error("Missing nodeId parameter");
    }
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) {
      throw new Error(`Node not found with ID: ${nodeId}`);
    }
    if (clear) {
      if (!("fills" in node)) {
        throw new Error(`node_set_fill: '${node.name}' (type ${node.type}) has no 'fills' property to clear.`);
      }
      node.fills = [];
      return {
        id: node.id,
        name: node.name,
        fills: []
      };
    }
    if (!("fills" in node)) {
      throw new Error(`node_set_fill: '${node.name}' (type ${node.type}) has no 'fills' property to set a fill on.`);
    }
    const fillModes = [color, image, gradient].filter(Boolean).length;
    if (fillModes > 1) {
      throw new Error("node_set_fill: provide exactly one of: a solid color (r,g,b[,a]), an image, a gradient, or clear:true.");
    }
    if (fillModes === 0) {
      throw new Error("node_set_fill: provide exactly one of: a solid color (r,g,b[,a]), an image, a gradient, or clear:true.");
    }
    let paintStyle;
    if (color) {
      const { r, g, b, a } = color;
      const rgbColor = {
        r: parseFloat(r) || 0,
        g: parseFloat(g) || 0,
        b: parseFloat(b) || 0,
        a: a !== void 0 ? parseFloat(a) : 1
      };
      paintStyle = {
        type: "SOLID",
        color: {
          r: parseFloat(rgbColor.r),
          g: parseFloat(rgbColor.g),
          b: parseFloat(rgbColor.b)
        },
        opacity: parseFloat(rgbColor.a)
      };
    } else if (gradient) {
      const gTypeMap = {
        LINEAR: "GRADIENT_LINEAR",
        GRADIENT_LINEAR: "GRADIENT_LINEAR",
        RADIAL: "GRADIENT_RADIAL",
        GRADIENT_RADIAL: "GRADIENT_RADIAL",
        ANGULAR: "GRADIENT_ANGULAR",
        GRADIENT_ANGULAR: "GRADIENT_ANGULAR",
        DIAMOND: "GRADIENT_DIAMOND",
        GRADIENT_DIAMOND: "GRADIENT_DIAMOND"
      };
      const gType = gTypeMap[String(gradient.type || "LINEAR").toUpperCase()];
      if (!gType) throw new Error(`node_set_fill: unsupported gradient type '${gradient.type}' (use LINEAR/RADIAL/ANGULAR/DIAMOND)`);
      let gradientTransform = gradient.gradientTransform || [[1, 0, 0], [0, 1, 0]];
      let gradientTransformNote = "";
      const angleDeg = typeof gradientTransform === "number" ? gradientTransform : !Array.isArray(gradientTransform) && typeof (gradientTransform == null ? void 0 : gradientTransform.angle) === "number" ? gradientTransform.angle : typeof gradient.angle === "number" ? gradient.angle : null;
      if (angleDeg !== null) {
        const rad = angleDeg * Math.PI / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        gradientTransform = [
          [cos, -sin, 0.5 - 0.5 * cos + 0.5 * sin],
          [sin, cos, 0.5 - 0.5 * sin - 0.5 * cos]
        ];
        gradientTransformNote = ` | received gradientTransform: ${JSON.stringify(gradient.gradientTransform)}; converted angle ${angleDeg}\xB0 -> ${JSON.stringify(gradientTransform)}`;
      }
      const stops = Array.isArray(gradient.stops) ? gradient.stops : [];
      if (stops.length < 2) throw new Error(`node_set_fill: gradient requires at least 2 stops [{position,color:{r,g,b,a}}]${gradientTransformNote}`);
      paintStyle = {
        type: gType,
        gradientTransform,
        gradientStops: stops.map((st) => {
          var _a, _b, _c, _d;
          return {
            position: Math.min(1, Math.max(0, Number(st.position) || 0)),
            color: {
              r: Math.min(1, Math.max(0, Number((_a = st.color) == null ? void 0 : _a.r) || 0)),
              g: Math.min(1, Math.max(0, Number((_b = st.color) == null ? void 0 : _b.g) || 0)),
              b: Math.min(1, Math.max(0, Number((_c = st.color) == null ? void 0 : _c.b) || 0)),
              a: ((_d = st.color) == null ? void 0 : _d.a) !== void 0 ? Math.min(1, Math.max(0, Number(st.color.a))) : 1
            }
          };
        })
      };
    } else {
      const { url, bytesBase64, scaleMode, opacity } = image;
      if (url && bytesBase64) {
        throw new Error("node_set_fill: image requires exactly one of 'url' or 'bytesBase64'.");
      }
      if (!url && !bytesBase64) {
        throw new Error("node_set_fill: image requires exactly one of 'url' or 'bytesBase64'.");
      }
      let figmaImage;
      try {
        if (url) {
          try {
            figmaImage = await figma.createImageAsync(url);
          } catch (e) {
            if (e.message && (e.message.includes("is too large") || e.message.includes("type is unsupported") || e.message.includes("is too small"))) {
              throw e;
            }
            throw new Error(`node_set_fill: could not fetch image from URL '${url}' (network/CORS). createImageAsync needs a directly fetchable, public URL to a PNG/JPEG/GIF.`);
          }
        } else {
          let bytes;
          try {
            bytes = base64ToBytes(bytesBase64);
          } catch (e) {
            throw new Error("node_set_fill: 'bytesBase64' is not valid base64. Provide base64-encoded raw PNG/JPEG/GIF bytes.");
          }
          figmaImage = figma.createImage(bytes);
        }
      } catch (e) {
        let msg = e.message || String(e);
        if (msg.startsWith("node_set_fill:")) {
          throw e;
        }
        throw new Error(`node_set_fill: Figma rejected the image \u2014 '${msg}'. Images must be PNG/JPEG/GIF, \u22644096px per side. PNG/JPEG bytes are auto-resized; this typically means an oversized 'url' image, an oversized GIF, or an unsupported/too-small image \u2014 pre-resize or convert it.`);
      }
      paintStyle = {
        type: "IMAGE",
        imageHash: figmaImage.hash,
        scaleMode: scaleMode || "FILL"
      };
      if (opacity !== void 0) {
        paintStyle.opacity = opacity;
      }
    }
    console.log("paintStyle", paintStyle);
    node.fills = [paintStyle];
    return {
      id: node.id,
      name: node.name,
      fills: [paintStyle]
    };
  }
  async function setStroke(params) {
    const {
      nodeId,
      color: { r, g, b, a },
      weight = 1,
      strokeTopWeight,
      strokeBottomWeight,
      strokeLeftWeight,
      strokeRightWeight
    } = params || {};
    if (!nodeId) {
      throw new Error("Missing nodeId parameter");
    }
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) {
      throw new Error(`Node not found with ID: ${nodeId}`);
    }
    if (!("strokes" in node)) {
      throw new Error(`Node does not support strokes: ${nodeId}`);
    }
    const rgbColor = {
      r: r !== void 0 ? r : 0,
      g: g !== void 0 ? g : 0,
      b: b !== void 0 ? b : 0,
      a: a !== void 0 ? a : 1
    };
    const paintStyle = {
      type: "SOLID",
      color: {
        r: rgbColor.r,
        g: rgbColor.g,
        b: rgbColor.b
      },
      opacity: rgbColor.a
    };
    node.strokes = [paintStyle];
    const hasIndividualWeights = strokeTopWeight !== void 0 || strokeBottomWeight !== void 0 || strokeLeftWeight !== void 0 || strokeRightWeight !== void 0;
    if (hasIndividualWeights) {
      if ("strokeTopWeight" in node) {
        node.strokeTopWeight = strokeTopWeight !== void 0 ? strokeTopWeight : 0;
        node.strokeBottomWeight = strokeBottomWeight !== void 0 ? strokeBottomWeight : 0;
        node.strokeLeftWeight = strokeLeftWeight !== void 0 ? strokeLeftWeight : 0;
        node.strokeRightWeight = strokeRightWeight !== void 0 ? strokeRightWeight : 0;
      } else {
        throw new Error(`Node does not support individual stroke weights: ${nodeId}`);
      }
    } else if ("strokeWeight" in node) {
      node.strokeWeight = weight;
    }
    const strokeWeightValue = "strokeWeight" in node ? node.strokeWeight === figma.mixed ? "mixed" : node.strokeWeight : void 0;
    return {
      id: node.id,
      name: node.name,
      strokes: node.strokes,
      strokeWeight: strokeWeightValue,
      strokeTopWeight: "strokeTopWeight" in node ? node.strokeTopWeight : void 0,
      strokeBottomWeight: "strokeBottomWeight" in node ? node.strokeBottomWeight : void 0,
      strokeLeftWeight: "strokeLeftWeight" in node ? node.strokeLeftWeight : void 0,
      strokeRightWeight: "strokeRightWeight" in node ? node.strokeRightWeight : void 0
    };
  }
  async function setCornerRadius(params) {
    const { nodeId, radius, corners } = params || {};
    if (!nodeId) {
      throw new Error("Missing nodeId parameter");
    }
    if (radius === void 0) {
      throw new Error("Missing radius parameter");
    }
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) {
      throw new Error(`Node not found with ID: ${nodeId}`);
    }
    if (!("cornerRadius" in node)) {
      throw new Error(`Node does not support corner radius: ${nodeId}`);
    }
    if (corners && Array.isArray(corners) && corners.length === 4) {
      if ("topLeftRadius" in node) {
        if (corners[0]) node.topLeftRadius = radius;
        if (corners[1]) node.topRightRadius = radius;
        if (corners[2]) node.bottomRightRadius = radius;
        if (corners[3]) node.bottomLeftRadius = radius;
      } else {
        node.cornerRadius = radius;
      }
    } else {
      node.cornerRadius = radius;
    }
    return {
      id: node.id,
      name: node.name,
      cornerRadius: "cornerRadius" in node ? node.cornerRadius : void 0,
      topLeftRadius: "topLeftRadius" in node ? node.topLeftRadius : void 0,
      topRightRadius: "topRightRadius" in node ? node.topRightRadius : void 0,
      bottomRightRadius: "bottomRightRadius" in node ? node.bottomRightRadius : void 0,
      bottomLeftRadius: "bottomLeftRadius" in node ? node.bottomLeftRadius : void 0
    };
  }
  var KNOWN_EFFECT_TYPES = [
    "DROP_SHADOW",
    "INNER_SHADOW",
    "LAYER_BLUR",
    "BACKGROUND_BLUR",
    "NOISE",
    "TEXTURE",
    "GLASS"
  ];
  function normalizeEffects(effects) {
    return effects.map((effect) => {
      if (!effect.type) {
        throw new Error("Each effect must have a type (DROP_SHADOW, INNER_SHADOW, LAYER_BLUR, BACKGROUND_BLUR, NOISE, TEXTURE, GLASS)");
      }
      if (!KNOWN_EFFECT_TYPES.includes(effect.type)) {
        return effect;
      }
      const normalized = Object.assign({}, effect, {
        visible: effect.visible !== void 0 ? effect.visible : true
      });
      if (effect.type === "DROP_SHADOW" || effect.type === "INNER_SHADOW") {
        normalized.color = effect.color || { r: 0, g: 0, b: 0, a: 0.25 };
        normalized.offset = effect.offset || { x: 0, y: 4 };
        normalized.radius = effect.radius !== void 0 ? effect.radius : 4;
        normalized.spread = effect.spread !== void 0 ? effect.spread : 0;
        normalized.blendMode = effect.blendMode || "NORMAL";
        if (effect.type === "DROP_SHADOW") {
          normalized.showShadowBehindNode = effect.showShadowBehindNode !== void 0 ? effect.showShadowBehindNode : false;
        } else {
          delete normalized.showShadowBehindNode;
        }
      } else if (effect.type === "LAYER_BLUR" || effect.type === "BACKGROUND_BLUR") {
        normalized.radius = effect.radius !== void 0 ? effect.radius : 4;
      }
      return normalized;
    });
  }
  async function setEffects(params) {
    const { nodeId, effects } = params || {};
    if (!nodeId) {
      throw new Error("Missing nodeId parameter");
    }
    if (!effects || !Array.isArray(effects)) {
      throw new Error("Missing effects parameter or it is not an array");
    }
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) {
      throw new Error(`Node not found with ID: ${nodeId}`);
    }
    if (!("effects" in node)) {
      throw new Error(`Node does not support effects: ${nodeId}`);
    }
    const processedEffects = normalizeEffects(effects);
    node.effects = processedEffects;
    return {
      id: node.id,
      name: node.name,
      effects: node.effects
    };
  }

  // plugin/handlers/layoutHandlers.ts
  async function setAutoLayout(params) {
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
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) {
      throw new Error(`Node with ID ${nodeId} not found`);
    }
    const parentNode = node.parent;
    const isDirectAutoLayoutChild = !!parentNode && "layoutMode" in parentNode && parentNode.layoutMode !== "NONE";
    const existingLayoutParams = [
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
      counterAxisSpacing
    ];
    const hasExistingLayoutParam = existingLayoutParams.some((p) => p !== void 0);
    const childOnlyParams = [minWidth, minHeight, maxWidth, maxHeight, layoutAlign, layoutGrow, layoutPositioning];
    const hasChildOnlyParam = childOnlyParams.some((p) => p !== void 0);
    const isFrameType = node.type === "FRAME" || node.type === "COMPONENT" || node.type === "COMPONENT_SET" || node.type === "INSTANCE";
    if (!isFrameType) {
      if (!(hasChildOnlyParam && !hasExistingLayoutParam && isDirectAutoLayoutChild)) {
        throw new Error(`Node type ${node.type} does not support auto-layout properties`);
      }
    }
    if (layoutMode !== void 0) {
      node.layoutMode = layoutMode;
    }
    if (layoutWrap !== void 0) {
      if (node.layoutMode === "NONE") {
      } else {
        node.layoutWrap = layoutWrap;
      }
    }
    const isNone = node.layoutMode === "NONE";
    const internalProps = [paddingTop, paddingRight, paddingBottom, paddingLeft, primaryAxisAlignItems, counterAxisAlignItems, itemSpacing, counterAxisSpacing, layoutWrap];
    if (isNone && internalProps.some((p) => p !== void 0)) {
      throw new Error(`Operation Denied: Cannot apply padding, alignment, wrap, or spacing to '${node.name}' because its layoutMode is NONE (it is not an Auto-layout frame).`);
    }
    if (!isNone) {
      if (paddingTop !== void 0) node.paddingTop = paddingTop;
      if (paddingRight !== void 0) node.paddingRight = paddingRight;
      if (paddingBottom !== void 0) node.paddingBottom = paddingBottom;
      if (paddingLeft !== void 0) node.paddingLeft = paddingLeft;
    }
    if (!isNone) {
      if (primaryAxisAlignItems !== void 0) {
        if (!["MIN", "MAX", "CENTER", "SPACE_BETWEEN"].includes(primaryAxisAlignItems)) {
          throw new Error("Invalid primaryAxisAlignItems value");
        }
        node.primaryAxisAlignItems = primaryAxisAlignItems;
      }
      if (counterAxisAlignItems !== void 0) {
        if (!["MIN", "MAX", "CENTER", "BASELINE"].includes(counterAxisAlignItems)) {
          throw new Error("Invalid counterAxisAlignItems value");
        }
        if (counterAxisAlignItems === "BASELINE" && node.layoutMode !== "HORIZONTAL") {
          throw new Error("BASELINE alignment is only valid for horizontal auto-layout frames");
        }
        node.counterAxisAlignItems = counterAxisAlignItems;
      }
    }
    if (layoutSizingHorizontal !== void 0) {
      if (!["FIXED", "HUG", "FILL"].includes(layoutSizingHorizontal)) {
        throw new Error("Invalid layoutSizingHorizontal value");
      }
      if (layoutSizingHorizontal === "FILL") {
        const parent = node.parent;
        if (!parent || !("layoutMode" in parent) || parent.layoutMode === "NONE") {
          const parentMode = parent && "layoutMode" in parent ? parent.layoutMode : "NONE";
          const parentName = parent ? parent.name : "(none)";
          throw new Error(`Operation Denied: Sizing 'FILL' requires the parent to be an Auto-Layout frame (layoutMode HORIZONTAL or VERTICAL). Parent '${parentName}' has layoutMode '${parentMode}'.`);
        }
      }
      node.layoutSizingHorizontal = layoutSizingHorizontal;
    }
    if (layoutSizingVertical !== void 0) {
      if (!["FIXED", "HUG", "FILL"].includes(layoutSizingVertical)) {
        throw new Error("Invalid layoutSizingVertical value");
      }
      if (layoutSizingVertical === "FILL") {
        const parent = node.parent;
        if (!parent || !("layoutMode" in parent) || parent.layoutMode === "NONE") {
          const parentMode = parent && "layoutMode" in parent ? parent.layoutMode : "NONE";
          const parentName = parent ? parent.name : "(none)";
          throw new Error(`Operation Denied: Sizing 'FILL' requires the parent to be an Auto-Layout frame (layoutMode HORIZONTAL or VERTICAL). Parent '${parentName}' has layoutMode '${parentMode}'.`);
        }
      }
      node.layoutSizingVertical = layoutSizingVertical;
    }
    if (!isNone) {
      if (itemSpacing !== void 0) {
        node.itemSpacing = itemSpacing;
      }
      if (counterAxisSpacing !== void 0) {
        if (node.layoutWrap === "WRAP") {
          node.counterAxisSpacing = counterAxisSpacing;
        } else {
          throw new Error("Counter axis spacing can only be set on frames with layoutWrap set to WRAP");
        }
      }
    }
    const isAutoLayoutFrame = node.layoutMode !== "NONE" && "layoutMode" in node;
    const hasMinMaxParam = minWidth !== void 0 || minHeight !== void 0 || maxWidth !== void 0 || maxHeight !== void 0;
    const hasChildLayoutParam = layoutAlign !== void 0 || layoutGrow !== void 0 || layoutPositioning !== void 0;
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
    if (layoutAlign !== void 0 && ["MIN", "CENTER", "MAX", "STRETCH", "INHERIT"].indexOf(layoutAlign) === -1) {
      throw new Error("Invalid layoutAlign value");
    }
    if (layoutPositioning !== void 0 && ["AUTO", "ABSOLUTE"].indexOf(layoutPositioning) === -1) {
      throw new Error("Invalid layoutPositioning value");
    }
    if (layoutGrow !== void 0 && layoutGrow !== 0 && layoutGrow !== 1) {
      throw new Error("Invalid layoutGrow value");
    }
    const minMaxFields = [
      { param: minWidth, prop: "minWidth" },
      { param: minHeight, prop: "minHeight" },
      { param: maxWidth, prop: "maxWidth" },
      { param: maxHeight, prop: "maxHeight" }
    ];
    minMaxFields.forEach((field) => {
      if (field.param === void 0) return;
      if (field.param !== null) {
        if (typeof field.param !== "number" || field.param <= 0 || isNaN(field.param)) {
          throw new Error(`${field.prop} must be a positive number or null`);
        }
      }
    });
    const effectiveMinWidth = minWidth !== void 0 ? minWidth : node.minWidth !== void 0 ? node.minWidth : null;
    const effectiveMaxWidth = maxWidth !== void 0 ? maxWidth : node.maxWidth !== void 0 ? node.maxWidth : null;
    const effectiveMinHeight = minHeight !== void 0 ? minHeight : node.minHeight !== void 0 ? node.minHeight : null;
    const effectiveMaxHeight = maxHeight !== void 0 ? maxHeight : node.maxHeight !== void 0 ? node.maxHeight : null;
    if (effectiveMinWidth !== null && effectiveMaxWidth !== null && effectiveMinWidth > effectiveMaxWidth) {
      throw new Error(`minWidth (${effectiveMinWidth}) cannot exceed maxWidth (${effectiveMaxWidth})`);
    }
    if (effectiveMinHeight !== null && effectiveMaxHeight !== null && effectiveMinHeight > effectiveMaxHeight) {
      throw new Error(`minHeight (${effectiveMinHeight}) cannot exceed maxHeight (${effectiveMaxHeight})`);
    }
    if (hasMinMaxParam) {
      if (minWidth !== void 0) node.minWidth = minWidth;
      if (minHeight !== void 0) node.minHeight = minHeight;
      if (maxWidth !== void 0) node.maxWidth = maxWidth;
      if (maxHeight !== void 0) node.maxHeight = maxHeight;
    }
    if (layoutAlign !== void 0) node.layoutAlign = layoutAlign;
    if (layoutGrow !== void 0) node.layoutGrow = layoutGrow;
    if (layoutPositioning !== void 0) node.layoutPositioning = layoutPositioning;
    return {
      id: node.id,
      name: node.name,
      layoutMode: node.layoutMode,
      layoutWrap: node.layoutWrap,
      // figma-mcp-server 定制：返回 min/max 尺寸约束与子项布局约束字段（缺失属性返回 null）
      minWidth: node.minWidth !== void 0 ? node.minWidth : null,
      minHeight: node.minHeight !== void 0 ? node.minHeight : null,
      maxWidth: node.maxWidth !== void 0 ? node.maxWidth : null,
      maxHeight: node.maxHeight !== void 0 ? node.maxHeight : null,
      layoutAlign: node.layoutAlign !== void 0 ? node.layoutAlign : null,
      layoutGrow: node.layoutGrow !== void 0 ? node.layoutGrow : null,
      layoutPositioning: node.layoutPositioning !== void 0 ? node.layoutPositioning : null
      // Return other properties? Maybe just name/id/mode is enough.
      // Let's return what we have in the original implementation sort of.
    };
  }

  // plugin/handlers/componentHandlers.ts
  async function getStyles() {
    const styles = {
      colors: await figma.getLocalPaintStylesAsync(),
      texts: await figma.getLocalTextStylesAsync(),
      effects: await figma.getLocalEffectStylesAsync(),
      grids: await figma.getLocalGridStylesAsync()
    };
    return {
      colors: styles.colors.map((style) => ({
        id: style.id,
        name: style.name,
        key: style.key,
        paint: style.paints[0]
      })),
      texts: styles.texts.map((style) => ({
        id: style.id,
        name: style.name,
        key: style.key,
        fontSize: style.fontSize,
        fontName: style.fontName
      })),
      effects: styles.effects.map((style) => ({
        id: style.id,
        name: style.name,
        key: style.key
      })),
      grids: styles.grids.map((style) => ({
        id: style.id,
        name: style.name,
        key: style.key
      }))
    };
  }
  async function getComponents(params, pageLoads = createPageLoadCoordinator()) {
    const { filter, scope = "document", pageId, commandId } = params || {};
    const isStreaming = scope === "document";
    if (commandId && isStreaming) {
      await sendProgressUpdate(
        commandId,
        "get_components",
        "started",
        0,
        0,
        0,
        `Starting get_components in ${scope} scope`
      );
    }
    const allComponents = [];
    if (scope === "page") {
      if (!pageId) {
        throw new Error("pageId is required when scope is 'page'");
      }
      const pageNode = await pageLoads.require(pageId);
      try {
        const components = pageNode.findAllWithCriteria({
          types: ["COMPONENT", "COMPONENT_SET"]
        });
        allComponents.push(...components);
      } catch (error) {
        throw pageLoads.fail(pageNode.id, error).error;
      }
    } else {
      const pages = figma.root.children;
      for (const [index, page] of pages.entries()) {
        const loaded = await pageLoads.load(page);
        if (loaded.ok) {
          try {
            const components = page.findAllWithCriteria({
              types: ["COMPONENT", "COMPONENT_SET"]
            });
            allComponents.push(...components);
          } catch (error) {
            pageLoads.fail(page.id, error);
          }
        }
        if (commandId) {
          await sendProgressUpdate(
            commandId,
            "get_components",
            "in_progress",
            Math.round((index + 1) / pages.length * 100),
            pages.length,
            index + 1,
            `Searching page ${index + 1}/${pages.length}: ${page.name}`
          );
        }
      }
    }
    let filtered = allComponents;
    if (filter === "local") {
      filtered = allComponents.filter((c) => !c.remote);
    } else if (filter === "remote") {
      filtered = allComponents.filter((c) => c.remote);
    }
    const mapped = filtered.map((component) => ({
      id: component.id,
      name: component.name,
      key: component.key,
      remote: component.remote,
      type: component.type,
      pageId: getContainingPageId(component)
    }));
    if (commandId && isStreaming) {
      await sendProgressUpdate(
        commandId,
        "get_components",
        "completed",
        100,
        1,
        1,
        `Found ${mapped.length} components/sets`
      );
    }
    return {
      count: mapped.length,
      scope,
      components: mapped,
      coverage: pageLoads.coverage()
    };
  }
  function getContainingPageId(node) {
    var _a, _b;
    return (_b = (_a = getContainingPageNode(node)) == null ? void 0 : _a.id) != null ? _b : "unknown";
  }
  async function validateComponentPropertyValue(node, propertyName, propertyType, value) {
    var _a;
    if (propertyType === "BOOLEAN") {
      if (typeof value === "string") {
        const lower = value.toLowerCase();
        if (lower === "true") return true;
        if (lower === "false") return false;
      }
      if (typeof value === "boolean") return value;
      throw new Error(`Operation Denied: BOOLEAN property '${propertyName}' requires true or false.`);
    }
    if (propertyType === "TEXT") {
      if (typeof value !== "string") throw new Error(`Operation Denied: TEXT property '${propertyName}' requires a string.`);
      return value;
    }
    if (propertyType === "VARIANT") {
      let componentSet = null;
      if (node.type === "INSTANCE") {
        const mainComponent = await node.getMainComponentAsync();
        if (mainComponent && mainComponent.parent && mainComponent.parent.type === "COMPONENT_SET") {
          componentSet = mainComponent.parent;
        }
      } else if (node.type === "COMPONENT" && node.parent && node.parent.type === "COMPONENT_SET") {
        componentSet = node.parent;
      } else if (node.type === "COMPONENT_SET") {
        componentSet = node;
      }
      if (componentSet) {
        const options = (_a = componentSet.variantGroupProperties[propertyName]) == null ? void 0 : _a.values;
        if (options && !options.includes(String(value))) {
          throw new Error(`Operation Denied: '${value}' is not a valid value for variant property '${propertyName}'. Valid values: ${options.join(", ")}.`);
        }
      }
      return value;
    }
    if (propertyType === "INSTANCE_SWAP") {
      if (typeof value !== "string" || value.trim() === "") {
        throw new Error(`Operation Denied: INSTANCE_SWAP property '${propertyName}' requires a non-empty string.`);
      }
      let target = null;
      try {
        target = await figma.getNodeByIdAsync(value);
      } catch (e) {
      }
      if (target && target.type !== "COMPONENT" && target.type !== "COMPONENT_SET") {
        throw new Error(`Operation Denied: INSTANCE_SWAP value must refer to a component, got ${target.type}`);
      }
      return value;
    }
    return value;
  }
  var IMPORT_TIMEOUT_MS = 15e3;
  async function createComponentInstance(params) {
    const { componentId, x = 0, y = 0, parentId, componentKey } = params || {};
    if (!componentId && !componentKey) {
      throw new Error("create_instance: missing componentId or componentKey parameter.");
    }
    let component;
    if (componentId) {
      const node = await figma.getNodeByIdAsync(componentId);
      if (!node) {
        throw new Error(`create_instance: component node not found with ID: ${componentId}.`);
      }
      if (node.type === "COMPONENT_SET") {
        const defaultVariant = node.defaultVariant;
        throw new Error(`create_instance: '${node.name}' is a COMPONENT_SET; pass one of its variant COMPONENTs \u2014 e.g. its default variant '${defaultVariant.name}' (${defaultVariant.id}).`);
      }
      if (node.type !== "COMPONENT") {
        throw new Error(`create_instance: '${node.name}' (${componentId}) is not a COMPONENT (got ${node.type}).`);
      }
      component = node;
    } else {
      let timeoutId;
      try {
        const importPromise = figma.importComponentByKeyAsync(componentKey);
        const timeoutPromise = new Promise((_, reject) => {
          timeoutId = setTimeout(() => {
            reject(new Error(`import timed out after ${IMPORT_TIMEOUT_MS}ms`));
          }, IMPORT_TIMEOUT_MS);
        });
        component = await Promise.race([importPromise, timeoutPromise]);
      } catch (error) {
        const raw = (error == null ? void 0 : error.message) || String(error);
        throw new Error(`create_instance: failed to import remote component with key '${componentKey}': ${raw}. Read the key from an existing instance's mainComponent (component_list does not list remote library keys); confirm the source library is enabled for this file; a component-set key needs a variant's key.`);
      } finally {
        clearTimeout(timeoutId);
      }
    }
    const parentNode = await resolveAppendableParent(parentId, "create_instance");
    const instance = component.createInstance();
    try {
      parentNode.appendChild(instance);
      instance.x = x;
      instance.y = y;
      const result = {
        id: instance.id,
        name: instance.name,
        x: instance.x,
        y: instance.y,
        width: instance.width,
        height: instance.height,
        componentId: component.id,
        // D11: report where the node actually landed, so the caller can
        // confirm containment from the response instead of re-reading.
        parentId: instance.parent ? instance.parent.id : void 0
      };
      return result;
    } catch (error) {
      rethrowAfterCreatorCleanup(error, instance, "create_instance", parentId);
    }
  }
  async function exportNodeAsImage(params) {
    var _a, _b;
    const { nodeId, scale = 1 } = params || {};
    const maxDimension = typeof (params == null ? void 0 : params.maxDimension) === "number" && params.maxDimension > 0 ? params.maxDimension : null;
    const format = (params == null ? void 0 : params.format) ? String(params.format).toUpperCase() : "PNG";
    if (!nodeId) {
      throw new Error("Missing nodeId parameter");
    }
    if (!["PNG", "JPG", "SVG", "PDF"].includes(format)) {
      throw new Error(`Unsupported export format: ${format}. Use PNG, JPG, SVG, or PDF.`);
    }
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) {
      throw new Error(`Node not found with ID: ${nodeId}`);
    }
    if (!("exportAsync" in node)) {
      throw new Error(`Node does not support exporting: ${nodeId}`);
    }
    let effectiveScale = scale;
    if (maxDimension && (format === "PNG" || format === "JPG")) {
      const w = (_a = node.width) != null ? _a : 0;
      const h = (_b = node.height) != null ? _b : 0;
      const longest = Math.max(w, h);
      if (longest > 0) {
        const cap = maxDimension / longest;
        if (cap < effectiveScale) effectiveScale = Math.max(cap, 0.1);
      }
    }
    try {
      const isRaster = format === "PNG" || format === "JPG";
      const settings = isRaster ? { format, constraint: { type: "SCALE", value: effectiveScale } } : { format };
      const bytes = await node.exportAsync(settings);
      let mimeType;
      switch (format) {
        case "PNG":
          mimeType = "image/png";
          break;
        case "JPG":
          mimeType = "image/jpeg";
          break;
        case "SVG":
          mimeType = "image/svg+xml";
          break;
        case "PDF":
          mimeType = "application/pdf";
          break;
        default:
          mimeType = "application/octet-stream";
      }
      if (format === "SVG") {
        return {
          nodeId,
          format,
          mimeType,
          svg: bytesToUtf8(bytes)
        };
      }
      return {
        nodeId,
        format,
        scale: isRaster ? scale : void 0,
        mimeType,
        imageData: customBase64Encode(bytes)
      };
    } catch (error) {
      throw new Error(`Error exporting node as image: ${error.message}`);
    }
  }
  async function getInstanceOverrides(instanceNode) {
    console.log("=== getInstanceOverrides called ===");
    if (!instanceNode) {
      throw new Error("Missing instance node parameter");
    }
    if (instanceNode.type !== "INSTANCE") {
      console.error("Provided node is not an instance");
      figma.notify("Provided node is not a component instance");
      return { success: false, message: "Provided node is not a component instance" };
    }
    const sourceInstance = instanceNode;
    try {
      console.log(`Getting instance information:`);
      console.log(sourceInstance);
      const overrides = sourceInstance.overrides || [];
      console.log(`  Raw Overrides:`, overrides);
      const mainComponent = await sourceInstance.getMainComponentAsync();
      if (!mainComponent) {
        console.error("Failed to get main component");
        figma.notify("Failed to get main component");
        return { success: false, message: "Failed to get main component" };
      }
      const returnData = {
        success: true,
        message: `Got component information from "${sourceInstance.name}" for overrides.length: ${overrides.length}`,
        sourceInstanceId: sourceInstance.id,
        mainComponentId: mainComponent.id,
        overridesCount: overrides.length
      };
      console.log("Data to return to MCP server:", returnData);
      figma.notify(`Got component information from "${sourceInstance.name}"`);
      return returnData;
    } catch (error) {
      console.error("Error in getInstanceOverrides:", error);
      figma.notify(`Error: ${error.message}`);
      return {
        success: false,
        message: `Error: ${error.message}`
      };
    }
  }
  function checkTargetPredicates(node, requestedId, expectedName, scopeRoot) {
    if (!node) {
      return `Target instance ${requestedId} is no longer available or is not an instance (it may have changed since validation). Re-read the instances with node_info and resend.`;
    }
    if (node.removed === true) {
      return `Target instance ${requestedId} was removed since validation. Re-read the instances with node_info and resend.`;
    }
    if (scopeRoot && scopeRoot.removed === true) {
      return `The editable scope root ${scopeRoot.id} was removed since validation. Reconnect with a valid editable scope, then re-read the instances with node_info and resend.`;
    }
    if (node.id !== requestedId) {
      return `Target instance ${requestedId} resolved to a different node (${node.id}) since validation. Re-read it with node_info and resend.`;
    }
    if (node.type !== "INSTANCE") {
      return `Target instance ${requestedId} is no longer available or is not an instance (it may have changed since validation). Re-read the instances with node_info and resend.`;
    }
    if (expectedName !== void 0 && node.name !== expectedName) {
      return `Target instance ${requestedId} was renamed to "${node.name}" (expected "${expectedName}") since validation. Re-read it with node_info and resend.`;
    }
    if (scopeRoot && !(node.id === scopeRoot.id || isAncestorOf(scopeRoot, node))) {
      return `Target instance ${requestedId} moved outside the editable scope since validation. Re-read it with node_info and resend.`;
    }
    try {
      assertNotLocked(node);
    } catch (lockErr) {
      return `${describeError(lockErr)} (locked since validation \u2014 re-read with node_info and resend.)`;
    }
    return null;
  }
  async function captureOriginalMainComponentId(targetInstance, requestedId) {
    let originalMain;
    try {
      originalMain = await targetInstance.getMainComponentAsync();
    } catch (error) {
      throw new Error(
        `Failed to capture the original main component for target instance ${requestedId}: ${describeError(error)}. No swap was attempted. Re-read the instance with node_info and resend.`
      );
    }
    if (!originalMain || typeof originalMain.id !== "string" || originalMain.id.length === 0) {
      throw new Error(
        `Failed to capture the original main component for target instance ${requestedId}: no main component was returned. No swap was attempted. Re-read the instance with node_info and resend.`
      );
    }
    return originalMain.id;
  }
  async function getValidTargetInstances(targetItems, scopeRoot) {
    if (!Array.isArray(targetItems)) {
      return { success: false, message: "Invalid target node IDs provided" };
    }
    if (targetItems.length === 0) {
      return { success: false, message: "No instances provided" };
    }
    const targetInstances = [];
    for (const item of targetItems) {
      const nodeId = typeof item === "string" ? item : item && item.nodeId;
      const expectedName = typeof item === "string" ? void 0 : item && item.nodeName;
      const targetNode = await figma.getNodeByIdAsync(nodeId);
      const drift = checkTargetPredicates(targetNode, nodeId, expectedName, scopeRoot);
      if (drift) {
        return { success: false, message: drift };
      }
      targetInstances.push(targetNode);
    }
    return { success: true, message: "Valid target instances provided", targetInstances };
  }
  async function getSourceInstanceData(sourceInstanceId) {
    if (!sourceInstanceId) {
      return { success: false, message: "Missing source instance ID" };
    }
    const sourceInstance = await figma.getNodeByIdAsync(sourceInstanceId);
    if (!sourceInstance) {
      return {
        success: false,
        message: "Source instance not found. The original instance may have been deleted."
      };
    }
    if (sourceInstance.type !== "INSTANCE") {
      return {
        success: false,
        message: "Source node is not a component instance."
      };
    }
    const mainComponent = await sourceInstance.getMainComponentAsync();
    if (!mainComponent) {
      return {
        success: false,
        message: "Failed to get main component from source instance."
      };
    }
    return {
      success: true,
      sourceInstance,
      mainComponent,
      overrides: sourceInstance.overrides || []
    };
  }
  async function setInstanceOverrides(targetInstances, sourceResult, guard) {
    var _a, _b, _c;
    const expectationFor = (idx) => {
      const item = guard && guard.items ? guard.items[idx] : void 0;
      if (!item) return null;
      const requestedId = typeof item === "string" ? item : item.nodeId;
      const expectedName = typeof item === "string" ? void 0 : item.nodeName;
      return { requestedId, expectedName };
    };
    const assertNoDrift = () => {
      if (!guard) return;
      for (let i = 0; i < targetInstances.length; i++) {
        const exp = expectationFor(i);
        if (!exp) continue;
        const drift = checkTargetPredicates(targetInstances[i], exp.requestedId, exp.expectedName, guard.scopeRoot);
        if (drift) throw new Error(drift);
      }
    };
    assertNoDrift();
    for (let targetIdx = 0; targetIdx < targetInstances.length; targetIdx++) {
      const exp = expectationFor(targetIdx);
      await captureOriginalMainComponentId(
        targetInstances[targetIdx],
        exp ? exp.requestedId : (_a = targetInstances[targetIdx]) == null ? void 0 : _a.id
      );
    }
    assertNoDrift();
    let firstTargetOriginalMainComponentId = null;
    if (targetInstances.length > 0) {
      const firstExp = expectationFor(0);
      firstTargetOriginalMainComponentId = await captureOriginalMainComponentId(
        targetInstances[0],
        firstExp ? firstExp.requestedId : (_b = targetInstances[0]) == null ? void 0 : _b.id
      );
      assertNoDrift();
    }
    try {
      const { sourceInstance, mainComponent, overrides } = sourceResult;
      console.log(`Processing ${targetInstances.length} instances with ${overrides.length} overrides`);
      console.log(`Source instance: ${sourceInstance.id}, Main component: ${mainComponent.id}`);
      console.log(`Overrides:`, overrides);
      const results = [];
      let totalAppliedCount = 0;
      let successCount = 0;
      let failureCount = 0;
      let skippedCount = 0;
      let hasFailed = false;
      for (let targetIdx = 0; targetIdx < targetInstances.length; targetIdx++) {
        const targetInstance = targetInstances[targetIdx];
        if (hasFailed) {
          skippedCount++;
          results.push({
            success: false,
            status: "skipped",
            nodeId: targetInstance.id,
            instanceName: targetInstance.name,
            error: "Skipped due to previous failure in batch"
          });
          continue;
        }
        let appliedCount = 0;
        let hasFailure = false;
        let failureMsg = "";
        let swapped = false;
        const appliedFields = [];
        let originalMainComponentId = null;
        try {
          const exp = expectationFor(targetIdx);
          originalMainComponentId = targetIdx === 0 ? firstTargetOriginalMainComponentId : await captureOriginalMainComponentId(
            targetInstance,
            exp ? exp.requestedId : targetInstance == null ? void 0 : targetInstance.id
          );
          const lateDrift = guard && exp ? checkTargetPredicates(targetInstance, exp.requestedId, exp.expectedName, guard.scopeRoot) : null;
          if (lateDrift) {
            throw new Error(lateDrift);
          }
          try {
            targetInstance.swapComponent(mainComponent);
            swapped = true;
            console.log(`Swapped component for instance "${targetInstance.name}"`);
          } catch (error) {
            hasFailure = true;
            failureMsg = `Swap component error: ${describeError(error)}`;
          }
          if (!hasFailure) {
            for (const override of overrides) {
              if (!override.id || !override.overriddenFields || override.overriddenFields.length === 0) {
                continue;
              }
              const overrideNodeId = override.id.replace(sourceInstance.id, targetInstance.id);
              const overrideNode = await figma.getNodeByIdAsync(overrideNodeId);
              if (!overrideNode) {
                hasFailure = true;
                failureMsg = `Override target node not found: ${overrideNodeId}`;
                break;
              }
              const sourceNode = await figma.getNodeByIdAsync(override.id);
              if (!sourceNode) {
                hasFailure = true;
                failureMsg = `Override source node not found: ${override.id}`;
                break;
              }
              for (const field of override.overriddenFields) {
                let fieldApplied = false;
                let beforeValue = void 0;
                try {
                  if (field === "componentProperties") {
                    if (sourceNode.componentProperties && overrideNode.componentProperties) {
                      const properties = {};
                      for (const key in sourceNode.componentProperties) {
                        properties[key] = sourceNode.componentProperties[key].value;
                      }
                      overrideNode.setProperties(properties);
                      fieldApplied = true;
                    }
                  } else if (field === "characters" && overrideNode.type === "TEXT") {
                    beforeValue = overrideNode.characters;
                    await figma.loadFontAsync(overrideNode.fontName);
                    overrideNode.characters = sourceNode.characters;
                    fieldApplied = true;
                  } else if (field in overrideNode) {
                    beforeValue = overrideNode[field];
                    overrideNode[field] = sourceNode[field];
                    fieldApplied = true;
                  }
                } catch (fieldError) {
                  hasFailure = true;
                  failureMsg = `Field ${field} error: ${describeError(fieldError)}`;
                  break;
                }
                if (!fieldApplied) {
                  hasFailure = true;
                  failureMsg = `Requested override field '${field}' could not be applied on ${overrideNodeId}`;
                  break;
                }
                appliedFields.push({ nodeId: overrideNodeId, field, before: beforeValue });
              }
              if (hasFailure) {
                break;
              }
              appliedCount++;
            }
          }
        } catch (instanceError) {
          hasFailure = true;
          failureMsg = describeError(instanceError);
        }
        if (hasFailure) {
          hasFailed = true;
          failureCount++;
          const rowResult = {
            success: false,
            status: "failed",
            nodeId: targetInstance.id,
            instanceName: targetInstance.name,
            error: `Error: ${failureMsg}`
          };
          if (swapped || appliedFields.length > 0) {
            rowResult.partialMutation = true;
            const changes = [];
            if (swapped) changes.push(`main component swapped to ${mainComponent.id}`);
            if (appliedFields.length > 0) changes.push(`${appliedFields.length} override field(s) applied`);
            rowResult.whatChanged = `${changes.join(" and ")} before the operation failed`;
            rowResult.before = {
              ...swapped ? { mainComponentId: originalMainComponentId } : {},
              ...appliedFields.length > 0 ? { appliedFields } : {}
            };
          }
          results.push(rowResult);
        } else {
          successCount++;
          totalAppliedCount += appliedCount;
          results.push({
            success: true,
            status: "success",
            nodeId: targetInstance.id,
            instanceName: targetInstance.name,
            appliedCount
          });
        }
      }
      const envelope = batchEnvelope(targetInstances.length, successCount, failureCount, skippedCount);
      const message = envelope.status === "success" ? `Applied ${totalAppliedCount} overrides to ${successCount} instances` : failureCount > 0 ? `Failed to apply overrides: ${(_c = results.find((r) => r.status === "failed")) == null ? void 0 : _c.error}` : "No overrides applied to any instance";
      notifyBestEffort(message);
      return {
        ...envelope,
        totalAppliedCount,
        message,
        results
      };
    } catch (error) {
      console.error("Error in setInstanceOverrides:", error);
      const message = `Error: ${describeError(error)}`;
      notifyBestEffort(message);
      const targets = Array.isArray(targetInstances) ? targetInstances : [];
      const rows = targets.map((t) => ({
        success: false,
        status: "failed",
        nodeId: t ? t.id : "unknown",
        instanceName: t ? t.name : void 0,
        error: message
      }));
      return {
        ...batchEnvelope(targets.length, 0, targets.length, 0),
        totalAppliedCount: 0,
        message,
        results: rows
      };
    }
  }
  async function createComponent(params) {
    const { nodeId } = params || {};
    if (!nodeId) {
      throw new Error("Missing nodeId parameter");
    }
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) {
      throw new Error(`Node not found with ID: ${nodeId}`);
    }
    if (node.type !== "FRAME") {
      throw new Error(`Target node must be a FRAME, got ${node.type}`);
    }
    assertNotInstanceInterior(node, "converted to a component");
    const parentNode = node.parent;
    if (!parentNode) {
      throw new Error("create_component: parent node not found.");
    }
    if (!("appendChild" in parentNode)) {
      throw new Error(`create_component: parent '${parentNode.name}' (type ${parentNode.type}) cannot contain children.`);
    }
    if (!("insertChild" in parentNode)) {
      throw new Error(`create_component: parent '${parentNode.name}' (type ${parentNode.type}) cannot preserve the source frame's child index.`);
    }
    const verifiedParentId = parentNode.id;
    const index = parentNode.children.indexOf(node);
    if (index < 0) {
      throw new Error(`create_component: source frame '${node.name}' is no longer a child of its resolved parent.`);
    }
    const childrenToMove = [...node.children];
    const component = figma.createComponent();
    try {
      parentNode.insertChild(index, component);
      component.name = node.name;
      component.resize(node.width, node.height);
      component.x = node.x;
      component.y = node.y;
      component.fills = node.fills;
      component.strokes = node.strokes;
      component.strokeWeight = node.strokeWeight;
      component.strokeAlign = node.strokeAlign;
      component.strokeCap = node.strokeCap;
      component.strokeJoin = node.strokeJoin;
      component.dashPattern = node.dashPattern;
      component.effects = node.effects;
      component.layoutGrids = node.layoutGrids;
      component.opacity = node.opacity;
      component.blendMode = node.blendMode;
      component.isMask = node.isMask;
      if (node.cornerRadius !== figma.mixed) {
        component.cornerRadius = node.cornerRadius;
      } else {
        component.topLeftRadius = node.topLeftRadius;
        component.topRightRadius = node.topRightRadius;
        component.bottomLeftRadius = node.bottomLeftRadius;
        component.bottomRightRadius = node.bottomRightRadius;
      }
      if (node.layoutMode !== "NONE") {
        component.layoutMode = node.layoutMode;
        component.primaryAxisSizingMode = node.primaryAxisSizingMode;
        component.counterAxisSizingMode = node.counterAxisSizingMode;
        component.primaryAxisAlignItems = node.primaryAxisAlignItems;
        component.counterAxisAlignItems = node.counterAxisAlignItems;
        component.paddingLeft = node.paddingLeft;
        component.paddingRight = node.paddingRight;
        component.paddingTop = node.paddingTop;
        component.paddingBottom = node.paddingBottom;
        component.itemSpacing = node.itemSpacing;
      }
      for (const child of childrenToMove) {
        component.appendChild(child);
      }
      const result = {
        id: component.id,
        name: component.name,
        type: "COMPONENT",
        // D11: report where the node actually landed, so the caller can
        // confirm containment from the response instead of re-reading.
        parentId: component.parent ? component.parent.id : void 0
      };
      node.remove();
      return result;
    } catch (error) {
      const inspectChildParent = (child) => {
        try {
          const currentParent = child.parent;
          if (currentParent === node) return { kind: "source" };
          if (currentParent === component) return { kind: "component" };
          return {
            kind: "relocated",
            currentParentId: readDuringRecovery(
              () => typeof (currentParent == null ? void 0 : currentParent.id) === "string" ? currentParent.id : null,
              null
            )
          };
        } catch (e) {
          return { kind: "unknown" };
        }
      };
      const childId = (child) => readDuringRecovery(
        () => typeof child.id === "string" ? child.id : "unknown",
        "unknown"
      );
      const sourceFrameRemovalState = readDuringRecovery(
        () => {
          const removed = node.removed;
          if (removed === false) return "live";
          if (removed === true) return "removed";
          return "unknown";
        },
        "unknown"
      );
      const sourceFrameRemoved = sourceFrameRemovalState === "removed" ? true : sourceFrameRemovalState === "live" ? false : null;
      const restorationFailures = [];
      if (sourceFrameRemovalState === "live") {
        for (let childIndex = 0; childIndex < childrenToMove.length; childIndex++) {
          const child = childrenToMove[childIndex];
          if (inspectChildParent(child).kind !== "component") continue;
          const currentSourceChildren = readDuringRecovery(
            () => Array.isArray(node.children) ? [...node.children] : null,
            null
          );
          if (currentSourceChildren === null) {
            restorationFailures.push({
              childId: childId(child),
              attemptedIndex: null
            });
            reportRecoveryError(
              "create_component: source children were unreadable; skipped a child restore rather than guessing an insertion index"
            );
            continue;
          }
          let safeInsertionIndex = currentSourceChildren.length;
          for (let laterIndex = childIndex + 1; laterIndex < childrenToMove.length; laterIndex++) {
            const siblingIndex = currentSourceChildren.indexOf(
              childrenToMove[laterIndex]
            );
            if (siblingIndex >= 0) {
              safeInsertionIndex = siblingIndex;
              break;
            }
          }
          try {
            node.insertChild(safeInsertionIndex, child);
          } catch (restoreError) {
            restorationFailures.push({
              childId: childId(child),
              attemptedIndex: safeInsertionIndex
            });
            reportRecoveryError("create_component: failed to restore a moved child after conversion failure", restoreError);
          }
        }
      }
      const restoredChildIds = [];
      const survivingChildIds = [];
      const unknownParentChildIds = [];
      const relocatedChildren = [];
      for (const child of childrenToMove) {
        const id = childId(child);
        const parentState = inspectChildParent(child);
        if (parentState.kind === "source") {
          restoredChildIds.push(id);
        } else if (parentState.kind === "component") {
          survivingChildIds.push(id);
        } else if (parentState.kind === "relocated") {
          relocatedChildren.push({
            childId: id,
            currentParentId: parentState.currentParentId
          });
        } else {
          unknownParentChildIds.push(id);
        }
      }
      const componentChildCount = readDuringRecovery(
        () => Array.isArray(component.children) ? component.children.length : null,
        null
      );
      const everyOriginalChildConfirmedRestored = restoredChildIds.length === childrenToMove.length && survivingChildIds.length === 0 && unknownParentChildIds.length === 0 && relocatedChildren.length === 0;
      const componentConfirmedEmpty = componentChildCount === 0;
      const cleanupIsSafe = sourceFrameRemovalState === "live" && everyOriginalChildConfirmedRestored && componentConfirmedEmpty;
      if (cleanupIsSafe) {
        const componentRemoved = removeUncommitted(component, "create_component");
        if (componentRemoved) {
          throw error;
        }
        const survivor2 = getCreatorSurvivorEvidence(component, verifiedParentId);
        const sourceFrameId2 = readDuringRecovery(() => node.id, "unknown");
        const sourceFrameName2 = readDuringRecovery(() => node.name, "unknown");
        throw withPartialDisclosure(
          error,
          `component '${survivor2.survivingNodeName}' (${survivor2.survivingNodeId}) survives because cleanup could not remove it; its current parent is ${describeCreatorSurvivorParent(survivor2)}.`,
          {
            sourceFrameId: sourceFrameId2,
            sourceFrameName: sourceFrameName2,
            sourceFrameRemoved,
            survivingComponentId: survivor2.survivingNodeId,
            survivingComponentParentState: survivor2.survivingParentState,
            survivingComponentParentId: survivor2.survivingParentId,
            verifiedParentId: survivor2.verifiedParentId,
            sourceFrameRemovalState,
            restoredChildIds,
            movedChildIds: survivingChildIds,
            unknownParentChildIds,
            relocatedChildren,
            restorationFailures,
            componentChildCount
          }
        );
      }
      const survivor = getCreatorSurvivorEvidence(component, verifiedParentId);
      const sourceFrameId = readDuringRecovery(() => node.id, "unknown");
      const sourceFrameName = readDuringRecovery(() => node.name, "unknown");
      throw withPartialDisclosure(
        error,
        sourceFrameRemovalState === "removed" ? `the source frame '${sourceFrameName}' was already removed and component '${survivor.survivingNodeName}' (${survivor.survivingNodeId}) survives in its place.` : sourceFrameRemovalState === "unknown" ? `the source frame '${sourceFrameName}' removal state could not be read, so component '${survivor.survivingNodeName}' (${survivor.survivingNodeId}) was not removed.` : `component '${survivor.survivingNodeName}' (${survivor.survivingNodeId}) was not removed because one or more children could not be restored or confirmed on the source, or component emptiness could not be confirmed.`,
        {
          sourceFrameId,
          sourceFrameName,
          sourceFrameRemoved,
          survivingComponentId: survivor.survivingNodeId,
          survivingComponentParentState: survivor.survivingParentState,
          survivingComponentParentId: survivor.survivingParentId,
          verifiedParentId: survivor.verifiedParentId,
          sourceFrameRemovalState,
          restoredChildIds,
          movedChildIds: survivingChildIds,
          unknownParentChildIds,
          relocatedChildren,
          restorationFailures,
          componentChildCount
        }
      );
    }
  }
  async function validateCreateComponentSetPlan(params, scopeRoot) {
    const { components, properties, componentSetName, parentId } = params;
    assertNonEmptyExplicitName(
      componentSetName,
      "componentSetName",
      "create_component_set",
      "Omit componentSetName to use Figma's default component-set name."
    );
    if (!components || !Array.isArray(components) || components.length === 0) {
      throw new Error("components must be a non-empty array");
    }
    if (!properties || !Array.isArray(properties) || properties.length === 0) {
      throw new Error("properties must be a non-empty array");
    }
    const propNamesSeen = /* @__PURE__ */ new Set();
    for (const prop of properties) {
      if (typeof prop !== "string" || prop.trim() === "") {
        throw new Error("Property names must be non-empty strings");
      }
      if (propNamesSeen.has(prop)) {
        throw new Error(`Duplicate property name found: '${prop}'`);
      }
      propNamesSeen.add(prop);
    }
    const resolvedComponents = [];
    const seenIds = /* @__PURE__ */ new Set();
    let firstContainingPage = null;
    for (const comp of components) {
      if (!comp || !comp.nodeId) {
        throw new Error("Missing component nodeId");
      }
      const node = await figma.getNodeByIdAsync(comp.nodeId);
      if (!node) {
        throw new Error(`Node ${comp.nodeId} not found`);
      }
      if (seenIds.has(node.id)) {
        throw new Error(`create_component_set: component '${node.name}' (${node.id}) is listed more than once in components.`);
      }
      seenIds.add(node.id);
      const inScope = node.id === scopeRoot.id || isAncestorOf(scopeRoot, node);
      if (!inScope) {
        throw new Error(formatScopeError(ERRORS.OUTSIDE_SCOPE, scopeRoot.id));
      }
      if (node.name !== comp.nodeName) {
        throw new Error(ERRORS.NAME_MISMATCH);
      }
      if (node.type !== "COMPONENT") {
        throw new Error(`create_component_set: '${node.name}' (${node.id}) must be a COMPONENT, got ${node.type}.`);
      }
      assertNotLocked(node);
      assertNotInstanceInterior(node, "combined");
      if ("remote" in node && node.remote === true) {
        throw new Error(`create_component_set: '${node.name}' is a remote shared-library component and cannot be combined into a local component set.`);
      }
      if (!comp.propertyValues || comp.propertyValues.length !== properties.length) {
        throw new Error(`Property values count mismatch for component ${node.name}`);
      }
      for (const val of comp.propertyValues) {
        if (typeof val !== "string" || val.trim() === "" || val.includes("=") || val.includes(",")) {
          throw new Error(`create_component_set: property value '${val}' for '${node.name}' must be non-empty and must not contain '=' or ','.`);
        }
      }
      if (node.parent && node.parent.type === "COMPONENT_SET") {
        throw new Error(`create_component_set: '${node.name}' is already a variant in component set '${node.parent.name}'. Combining it would break that set.`);
      }
      const page = getContainingPageNode(node);
      if (!page) {
        throw new Error(`create_component_set: component '${node.name}' (${node.id}) is not on a page (detached).`);
      }
      if (!firstContainingPage) {
        firstContainingPage = page;
      } else if (page.id !== firstContainingPage.id) {
        throw new Error("create_component_set: all components must be on the same page before combining variants.");
      }
      resolvedComponents.push(node);
    }
    const seenVariants = /* @__PURE__ */ new Map();
    const computedVariantNames = [];
    for (let i = 0; i < resolvedComponents.length; i++) {
      const node = resolvedComponents[i];
      const compData = components[i];
      const nameParts = properties.map((prop, idx) => `${prop}=${compData.propertyValues[idx]}`);
      const variantName = nameParts.join(", ");
      if (seenVariants.has(variantName)) {
        throw new Error(`Operation Denied: Duplicate variant combination '${variantName}' across components '${seenVariants.get(variantName)}' and '${node.name}'. Each component in a set must have a unique property-value combination.`);
      }
      seenVariants.set(variantName, node.name);
      computedVariantNames.push(variantName);
    }
    if (parentId == null) {
      throw new Error("create_component_set: parentId is missing. Read the target with node_info and supply the appendable parent container's ID as parentId and its exact current name as parentNodeName (both passed back verbatim from node_info).");
    }
    if (params.parentNodeName == null) {
      throw REFUSALS.PARENT_NAME_MISSING();
    }
    const parent = await figma.getNodeByIdAsync(parentId);
    if (!parent) {
      throw new Error(`Node ${parentId} not found`);
    }
    const parentInScope = parent.id === scopeRoot.id || isAncestorOf(scopeRoot, parent);
    if (!parentInScope) {
      throw new Error(formatScopeError(ERRORS.PARENT_OUTSIDE_SCOPE, scopeRoot.id));
    }
    if (parent.name !== params.parentNodeName) {
      throw REFUSALS.PARENT_NAME_MISMATCH(parent.name, params.parentNodeName);
    }
    if (!("appendChild" in parent)) {
      throw new Error(`create_component_set: parent '${parent.name}' (type ${parent.type}) cannot contain a component set.`);
    }
    assertNotLocked(parent);
    assertNotInstanceParent(parent, "appended to");
    for (const node of resolvedComponents) {
      if (parent.id === node.id || isAncestorOf(node, parent)) {
        throw new Error(`create_component_set: parent '${parent.name}' is one of the components being combined (or is inside one) and cannot receive the component set.`);
      }
    }
    const resolvedParent = parent;
    return {
      components: resolvedComponents.map((node, idx) => ({
        node,
        originalName: node.name,
        variantName: computedVariantNames[idx],
        propertyValues: components[idx].propertyValues
      })),
      properties,
      parent: resolvedParent,
      componentSetName
    };
  }
  async function createComponentSet(plan) {
    var _a;
    assertNonEmptyExplicitName(
      plan.componentSetName,
      "componentSetName",
      "create_component_set",
      "Omit componentSetName to use Figma's default component-set name."
    );
    let componentSet;
    const successfullyRenamed = /* @__PURE__ */ new Set();
    const verifiedParentId = readDuringRecovery(
      () => plan.parent && typeof plan.parent.id === "string" ? plan.parent.id : "unknown",
      "unknown"
    );
    const originalPlacementByNode = /* @__PURE__ */ new Map();
    for (const c of plan.components) {
      const unreadableParent = {};
      const originalParent = readDuringRecovery(
        () => {
          var _a2;
          return c.node ? (_a2 = c.node.parent) != null ? _a2 : null : null;
        },
        unreadableParent
      );
      if (originalParent === unreadableParent) {
        originalPlacementByNode.set(c.node, {
          readable: false,
          parentId: null
        });
      } else {
        const unreadableParentId = {};
        const originalParentId = originalParent ? readDuringRecovery(
          () => typeof originalParent.id === "string" ? originalParent.id : null,
          unreadableParentId
        ) : null;
        originalPlacementByNode.set(c.node, {
          readable: originalParentId !== unreadableParentId,
          parentId: originalParentId === unreadableParentId ? null : originalParentId
        });
      }
    }
    try {
      for (const c of plan.components) {
        c.node.name = c.variantName;
        successfullyRenamed.add(c.node);
      }
      componentSet = figma.combineAsVariants(plan.components.map((c) => c.node), plan.parent);
    } catch (error) {
      const appliedComponents = [];
      const restoredComponents = [];
      const unrestoredComponents = [];
      const removedComponents = [];
      const unknownRemovalComponents = [];
      const reparentedComponents = [];
      const unverifiedPlacementComponents = [];
      const retainedVariantComponents = [];
      const unconfirmedVariantComponents = [];
      const survivingSetByNode = /* @__PURE__ */ new Map();
      for (const c of plan.components) {
        if (c.node) {
          const componentId = readDuringRecovery(() => c.node.id, "unknown");
          const componentRemovalState = readDuringRecovery(
            () => {
              const removed = c.node.removed;
              if (removed === false) return "live";
              if (removed === true) return "removed";
              return "unknown";
            },
            "unknown"
          );
          const observedNameBeforeRestore = readDuringRecovery(
            () => typeof c.node.name === "string" ? c.node.name : null,
            null
          );
          const wasApplied = successfullyRenamed.has(c.node) || observedNameBeforeRestore !== null && observedNameBeforeRestore !== c.originalName;
          const appliedEvidence = {
            componentId,
            originalName: c.originalName,
            variantName: c.variantName,
            observedNameBeforeRestore
          };
          if (wasApplied) {
            appliedComponents.push(appliedEvidence);
          }
          if (componentRemovalState === "removed") {
            removedComponents.push({
              componentId,
              originalName: c.originalName,
              variantName: c.variantName
            });
            continue;
          }
          if (componentRemovalState === "unknown") {
            unknownRemovalComponents.push({
              componentId,
              originalName: c.originalName,
              variantName: c.variantName
            });
          }
          const originalPlacement = (_a = originalPlacementByNode.get(c.node)) != null ? _a : {
            readable: false,
            parentId: null
          };
          const originalParentId = originalPlacement.parentId;
          const unreadableParent = {};
          const currentParent = readDuringRecovery(
            () => {
              var _a2;
              return (_a2 = c.node.parent) != null ? _a2 : null;
            },
            unreadableParent
          );
          if (currentParent === unreadableParent || !originalPlacement.readable) {
            unverifiedPlacementComponents.push({
              componentId,
              originalParentId
            });
            continue;
          }
          const unreadableParentId = {};
          const currentParentId = currentParent ? readDuringRecovery(
            () => typeof currentParent.id === "string" ? currentParent.id : null,
            unreadableParentId
          ) : null;
          if (currentParentId === unreadableParentId) {
            unverifiedPlacementComponents.push({
              componentId,
              originalParentId
            });
            continue;
          }
          const currentParentName = readDuringRecovery(
            () => typeof (currentParent == null ? void 0 : currentParent.name) === "string" ? currentParent.name : "unknown",
            "unknown"
          );
          const currentParentType = readDuringRecovery(
            () => currentParent === null ? "DETACHED" : typeof (currentParent == null ? void 0 : currentParent.type) === "string" ? currentParent.type : "unknown",
            "unknown"
          );
          const placementChanged = currentParentId !== originalParentId;
          if (placementChanged) {
            reparentedComponents.push({
              componentId,
              originalParentId,
              currentParentId,
              currentParentName,
              currentParentType
            });
          }
          if (placementChanged && currentParentType === "unknown") {
            unverifiedPlacementComponents.push({
              componentId,
              originalParentId
            });
            continue;
          }
          if (placementChanged && currentParentType === "COMPONENT_SET") {
            const componentSetId2 = currentParentId != null ? currentParentId : "unknown";
            let setEvidence = survivingSetByNode.get(currentParent);
            if (!setEvidence) {
              setEvidence = {
                componentSetId: componentSetId2,
                componentSetName: currentParentName,
                parentId: readDuringRecovery(
                  () => {
                    var _a2;
                    return typeof ((_a2 = currentParent == null ? void 0 : currentParent.parent) == null ? void 0 : _a2.id) === "string" ? currentParent.parent.id : null;
                  },
                  null
                ),
                memberIds: []
              };
              survivingSetByNode.set(currentParent, setEvidence);
            }
            setEvidence.memberIds.push(componentId);
            if (observedNameBeforeRestore !== c.variantName) {
              try {
                c.node.name = c.variantName;
              } catch (confirmError) {
                reportRecoveryError(
                  `create_component_set: failed to confirm variant name for surviving set member '${componentId}'`,
                  confirmError
                );
              }
            }
            const currentName2 = readDuringRecovery(
              () => typeof c.node.name === "string" ? c.node.name : null,
              null
            );
            const setMemberEvidence = {
              componentId,
              componentSetId: componentSetId2,
              originalName: c.originalName,
              variantName: c.variantName,
              observedNameBeforeConfirmation: observedNameBeforeRestore,
              currentName: currentName2
            };
            if (currentName2 === c.variantName) {
              retainedVariantComponents.push(setMemberEvidence);
            } else {
              unconfirmedVariantComponents.push(setMemberEvidence);
            }
            continue;
          }
          let restoreError = null;
          try {
            c.node.name = c.originalName;
          } catch (caught) {
            restoreError = caught;
            reportRecoveryError(
              `create_component_set: failed to restore component '${componentId}' to its original name`,
              caught
            );
          }
          const currentName = readDuringRecovery(
            () => typeof c.node.name === "string" ? c.node.name : null,
            null
          );
          if (currentName !== c.originalName) {
            unrestoredComponents.push({
              ...appliedEvidence,
              currentName
            });
          } else if (wasApplied) {
            restoredComponents.push({
              ...appliedEvidence,
              currentName
            });
          }
          if (restoreError && currentName === c.originalName) {
            reportRecoveryError(
              `create_component_set: component '${componentId}' restored despite its setter reporting an error`,
              restoreError
            );
          }
        }
      }
      const survivingComponentSets = Array.from(survivingSetByNode.values());
      if (unrestoredComponents.length > 0 || removedComponents.length > 0 || unknownRemovalComponents.length > 0 || reparentedComponents.length > 0 || unverifiedPlacementComponents.length > 0 || survivingComponentSets.length > 0 || unconfirmedVariantComponents.length > 0) {
        throw withPartialDisclosure(
          error,
          `${appliedComponents.length} component variant name(s) were applied before create_component_set failed; ${retainedVariantComponents.length} remain valid members of ${survivingComponentSets.length} surviving set(s), ${unconfirmedVariantComponents.length} surviving-set member name(s) could not be confirmed, ${restoredComponents.length} ordinary member name(s) were restored, ${unrestoredComponents.length} could not be restored, ${removedComponents.length} component(s) were removed, ${unknownRemovalComponents.length} have unreadable removal state, ${reparentedComponents.length} remain under a different parent, and ${unverifiedPlacementComponents.length} have unreadable placement.`,
          {
            appliedComponents,
            restoredComponents,
            unrestoredComponents,
            removedComponents,
            unknownRemovalComponents,
            reparentedComponents,
            unverifiedPlacementComponents,
            survivingComponentSets,
            retainedVariantComponents,
            unconfirmedVariantComponents
          }
        );
      }
      throw error;
    }
    const unreadableSetValue = {};
    const componentSetId = readDuringRecovery(
      () => typeof componentSet.id === "string" ? componentSet.id : unreadableSetValue,
      unreadableSetValue
    );
    const initialComponentSetName = readDuringRecovery(
      () => typeof componentSet.name === "string" ? componentSet.name : unreadableSetValue,
      unreadableSetValue
    );
    const componentSetParentId = readDuringRecovery(
      () => {
        var _a2;
        return typeof ((_a2 = componentSet.parent) == null ? void 0 : _a2.id) === "string" ? componentSet.parent.id : null;
      },
      unreadableSetValue
    );
    if (componentSetId === unreadableSetValue || initialComponentSetName === unreadableSetValue || componentSetParentId === unreadableSetValue || componentSetParentId !== verifiedParentId) {
      throw withPartialDisclosure(
        new Error(
          componentSetParentId !== unreadableSetValue && componentSetParentId !== verifiedParentId ? `create_component_set: Figma created the set under parent '${componentSetParentId != null ? componentSetParentId : "detached/null"}' instead of verified parent '${verifiedParentId}'.` : "create_component_set: the created set's identity or parent could not be read safely."
        ),
        "the component set was already created and its members already carry their variant names, but the set's identity/location could not be confirmed for a normal success response.",
        {
          componentSetId: componentSetId === unreadableSetValue ? "unknown" : componentSetId,
          componentSetName: initialComponentSetName === unreadableSetValue ? "unknown" : initialComponentSetName,
          componentSetParentId: componentSetParentId === unreadableSetValue ? null : componentSetParentId,
          verifiedParentId,
          variantNames: plan.components.map((c) => c.variantName),
          originalComponentNames: plan.components.map((c) => c.originalName)
        }
      );
    }
    let finalComponentSetName = initialComponentSetName;
    if (plan.componentSetName !== void 0) {
      try {
        componentSet.name = plan.componentSetName;
      } catch (error) {
        const observedName2 = readDuringRecovery(
          () => typeof componentSet.name === "string" ? componentSet.name : "unknown",
          "unknown"
        );
        throw withPartialDisclosure(
          error,
          `component set '${observedName2}' (${componentSetId}) was already created from the listed components and their names were changed to variant names; only the set's own rename failed.`,
          {
            componentSetId,
            componentSetName: observedName2,
            componentSetParentId,
            verifiedParentId,
            variantNames: plan.components.map((c) => c.variantName),
            originalComponentNames: plan.components.map((c) => c.originalName)
          }
        );
      }
      const observedName = readDuringRecovery(
        () => typeof componentSet.name === "string" ? componentSet.name : unreadableSetValue,
        unreadableSetValue
      );
      if (observedName === unreadableSetValue || observedName !== plan.componentSetName) {
        throw withPartialDisclosure(
          new Error(
            observedName === unreadableSetValue ? "create_component_set: the set rename completed but its resulting name could not be read safely." : `create_component_set: the requested set name '${plan.componentSetName}' did not persist; observed '${observedName}'.`
          ),
          "the component set was already created and its members already carry their variant names, but the requested set name could not be confirmed.",
          {
            componentSetId,
            componentSetName: observedName === unreadableSetValue ? "unknown" : observedName,
            componentSetParentId,
            verifiedParentId,
            requestedComponentSetName: plan.componentSetName,
            variantNames: plan.components.map((c) => c.variantName),
            originalComponentNames: plan.components.map((c) => c.originalName)
          }
        );
      }
      finalComponentSetName = observedName;
    }
    let variantGroupProperties = void 0;
    let childCount = void 0;
    const warnings = [];
    try {
      variantGroupProperties = componentSet.variantGroupProperties;
    } catch (err) {
      warnings.push(`Failed to read variant properties: ${describeError(err)}`);
    }
    try {
      childCount = componentSet.children.length;
    } catch (err) {
      warnings.push(`Failed to read component-set child count: ${describeError(err)}`);
    }
    return {
      id: componentSetId,
      name: finalComponentSetName,
      type: "COMPONENT_SET",
      // D11: report where the set actually landed, so the caller can confirm
      // containment from the response instead of re-reading.
      parentId: componentSetParentId,
      childCount,
      variantProperties: variantGroupProperties,
      warning: warnings.length > 0 ? warnings.join(" ") : void 0
    };
  }
  async function setComponentInstanceProperty(params) {
    const { nodeId, propertyName, value } = params || {};
    if (!nodeId || !propertyName || value === void 0) {
      throw new Error("Missing nodeId, propertyName, or value parameter");
    }
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) {
      throw new Error(`Node not found with ID: ${nodeId}`);
    }
    if (node.type !== "INSTANCE") {
      throw new Error(`Target node must be an INSTANCE, got ${node.type}`);
    }
    const instance = node;
    const properties = instance.componentProperties;
    let qualifiedName = null;
    let propType = null;
    const validNames = [];
    for (const key in properties) {
      const parts = key.split("#");
      const readableName = parts[0];
      validNames.push(readableName);
      if (readableName === propertyName) {
        qualifiedName = key;
        propType = properties[key].type;
        break;
      }
    }
    if (!qualifiedName || !propType) {
      throw new Error(`Property "${propertyName}" not found. Available properties: ${validNames.join(", ")}`);
    }
    try {
      const validatedValue = await validateComponentPropertyValue(instance, propertyName, propType, value);
      instance.setProperties({ [qualifiedName]: validatedValue });
      return {
        id: instance.id,
        name: instance.name,
        type: instance.type,
        updatedProperty: propertyName,
        value: validatedValue
      };
    } catch (error) {
      throw new Error(`Error setting component instance property: ${error.message}`);
    }
  }
  async function manageComponentProperty(params) {
    var _a;
    const {
      nodeId,
      action,
      propertyName,
      newPropertyName,
      propertyType,
      defaultValue,
      newDefaultValue,
      preferredValues
    } = params || {};
    if (!nodeId || !action || propertyName == null) {
      throw new Error("Missing nodeId, action, or propertyName parameter");
    }
    if (action === "ADD") {
      assertNonEmptyExplicitName(
        propertyName,
        "propertyName",
        "component_manage_property ADD",
        "Supply a non-empty propertyName."
      );
    }
    assertNonEmptyExplicitName(
      newPropertyName,
      "newPropertyName",
      "component_manage_property EDIT",
      "Omit newPropertyName to leave the component property's name unchanged."
    );
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) {
      throw new Error(`Node not found with ID: ${nodeId}`);
    }
    if (node.type !== "COMPONENT" && node.type !== "COMPONENT_SET") {
      throw new Error(`Target node must be a COMPONENT or COMPONENT_SET, got ${node.type}`);
    }
    if (node.type === "COMPONENT" && ((_a = node.parent) == null ? void 0 : _a.type) === "COMPONENT_SET") {
      throw new Error(`Operation Denied: '${node.name}' is a variant inside a component set; manage properties on the set ('${node.parent.name}'), not the individual variant.`);
    }
    const targetNode = node;
    const properties = targetNode.componentPropertyDefinitions;
    let qualifiedName = null;
    let existingPropType = null;
    const validNames = [];
    for (const key in properties) {
      const parts = key.split("#");
      const readableName = parts[0];
      validNames.push(readableName);
      if (readableName === propertyName) {
        qualifiedName = key;
        existingPropType = properties[key].type;
      }
    }
    try {
      if (action === "ADD") {
        if (validNames.includes(propertyName)) {
          throw new Error(`Property "${propertyName}" already exists. Available properties: ${validNames.join(", ")}`);
        }
        if (!propertyType || defaultValue === void 0) {
          throw new Error("propertyType and defaultValue are required for ADD action");
        }
        if (propertyType === "VARIANT") {
          throw new Error("VARIANT properties cannot be added manually. Use create_component_set instead.");
        }
        const validatedDefault = await validateComponentPropertyValue(targetNode, propertyName, propertyType, defaultValue);
        const options = {};
        if (preferredValues) options.preferredValues = preferredValues;
        targetNode.addComponentProperty(propertyName, propertyType, validatedDefault, options);
        return {
          id: targetNode.id,
          name: targetNode.name,
          action: "ADD",
          propertyName,
          propertyType,
          defaultValue: validatedDefault
        };
      } else if (action === "EDIT") {
        if (!qualifiedName || !existingPropType) {
          throw new Error(`Property "${propertyName}" not found. Available properties: ${validNames.join(", ")}`);
        }
        const options = {};
        if (newPropertyName !== void 0) options.name = newPropertyName;
        if (newDefaultValue !== void 0) {
          options.defaultValue = await validateComponentPropertyValue(targetNode, propertyName, existingPropType, newDefaultValue);
        }
        if (preferredValues !== void 0) options.preferredValues = preferredValues;
        targetNode.editComponentProperty(qualifiedName, options);
        return {
          id: targetNode.id,
          name: targetNode.name,
          action: "EDIT",
          propertyName: newPropertyName || propertyName,
          updated: true
        };
      } else {
        throw new Error(`Invalid action: ${action}. Use delete_property tool for deletion.`);
      }
    } catch (error) {
      throw new Error(`Error managing component property: ${error.message}`);
    }
  }
  async function deleteComponentProperty(params) {
    const { nodeId, propertyName } = params || {};
    if (!nodeId || !propertyName) {
      throw new Error("Missing nodeId or propertyName parameter");
    }
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) {
      throw new Error(`Node not found with ID: ${nodeId}`);
    }
    if (node.type !== "COMPONENT" && node.type !== "COMPONENT_SET") {
      throw new Error(`Target node must be a COMPONENT or COMPONENT_SET, got ${node.type}`);
    }
    const targetNode = node;
    const properties = targetNode.componentPropertyDefinitions;
    let qualifiedName = null;
    const validNames = [];
    for (const key in properties) {
      const parts = key.split("#");
      const readableName = parts[0];
      validNames.push(readableName);
      if (readableName === propertyName) {
        qualifiedName = key;
      }
    }
    if (!qualifiedName) {
      throw new Error(`Property "${propertyName}" not found. Available properties: ${validNames.join(", ")}`);
    }
    try {
      targetNode.deleteComponentProperty(qualifiedName);
      return {
        id: targetNode.id,
        name: targetNode.name,
        propertyName
      };
    } catch (error) {
      throw new Error(`Error deleting component property: ${error.message}`);
    }
  }

  // plugin/handlers/prototypingHandlers.ts
  async function getReactions(nodeIds) {
    try {
      let getNodePath2 = function(node) {
        const path = [];
        let current = node;
        while (current && current.parent) {
          path.unshift(current.name);
          current = current.parent;
        }
        return path.join(" > ");
      };
      var getNodePath = getNodePath2;
      const commandId = generateCommandId();
      await sendProgressUpdate(
        commandId,
        "get_reactions",
        "started",
        0,
        nodeIds.length,
        0,
        `Starting deep search for reactions in ${nodeIds.length} nodes and their children`
      );
      let walked = 0;
      async function findNodesWithReactions(node, processedNodes = /* @__PURE__ */ new Set(), depth = 0, results = []) {
        if (processedNodes.has(node.id)) {
          return results;
        }
        processedNodes.add(node.id);
        if (++walked % 500 === 0) await yieldToEventLoop();
        let filteredReactions = [];
        if (node.reactions && node.reactions.length > 0) {
          filteredReactions = node.reactions.filter((reaction) => {
            if (reaction.action && reaction.action.navigation === "CHANGE_TO") {
              return false;
            }
            if (Array.isArray(reaction.actions)) {
              return !reaction.actions.some(
                (action) => action.navigation === "CHANGE_TO"
              );
            }
            return true;
          });
        }
        if (filteredReactions.length > 0) {
          results.push({
            id: node.id,
            name: node.name,
            type: node.type,
            depth,
            hasReactions: true,
            reactions: filteredReactions,
            path: getNodePath2(node)
          });
        }
        if (node.children) {
          for (const child of node.children) {
            await findNodesWithReactions(
              child,
              processedNodes,
              depth + 1,
              results
            );
          }
        }
        return results;
      }
      let allResults = [];
      let processedCount = 0;
      const totalCount = nodeIds.length;
      for (let i = 0; i < nodeIds.length; i++) {
        try {
          const nodeId = nodeIds[i];
          const node = await figma.getNodeByIdAsync(nodeId);
          if (!node) {
            processedCount++;
            await sendProgressUpdate(
              commandId,
              "get_reactions",
              "in_progress",
              processedCount / totalCount,
              totalCount,
              processedCount,
              `Node not found: ${nodeId}`
            );
            continue;
          }
          const processedNodes = /* @__PURE__ */ new Set();
          const nodeResults = await findNodesWithReactions(
            node,
            processedNodes
          );
          allResults = allResults.concat(nodeResults);
          processedCount++;
          await sendProgressUpdate(
            commandId,
            "get_reactions",
            "in_progress",
            processedCount / totalCount,
            totalCount,
            processedCount,
            `Processed node ${processedCount}/${totalCount}, found ${nodeResults.length} nodes with reactions`
          );
        } catch (error) {
          processedCount++;
          await sendProgressUpdate(
            commandId,
            "get_reactions",
            "in_progress",
            processedCount / totalCount,
            totalCount,
            processedCount,
            `Error processing node: ${error.message}`
          );
        }
      }
      await sendProgressUpdate(
        commandId,
        "get_reactions",
        "completed",
        1,
        totalCount,
        totalCount,
        `Completed deep search: found ${allResults.length} nodes with reactions.`
      );
      return {
        nodesCount: nodeIds.length,
        nodesWithReactions: allResults.length,
        nodes: allResults
      };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`Failed to get reactions: ${detail}`);
    }
  }
  async function findTopLevelFrame(node) {
    let curr = node;
    while (curr.parent && curr.parent.type !== "PAGE" && curr.parent.type !== "SECTION") {
      curr = curr.parent;
    }
    return curr;
  }
  function pageOf(node) {
    let curr = node;
    while (curr) {
      if (curr.type === "PAGE") return curr;
      curr = curr.parent;
    }
    return null;
  }
  async function updateReactions(params) {
    var _a, _b;
    const { nodeId, reactions } = params || {};
    if (!nodeId) {
      throw new Error("Missing nodeId parameter");
    }
    if (!reactions || !Array.isArray(reactions)) {
      throw new Error("Missing or invalid reactions parameter");
    }
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) {
      throw new Error(`[\u6E90\u8282\u70B9\u4E0D\u5B58\u5728] nodeId=${nodeId}\uFF1A\u5148\u7528 node_info \u6838\u5BF9\uFF0Cid \u4F1A\u968F\u589E\u5220\u53D8\u5316`);
    }
    if (!("reactions" in node)) {
      throw new Error(`[\u6E90\u8282\u70B9\u7C7B\u578B\u4E0D\u652F\u6301] ${node.name} (${node.type}) \u4E0D\u80FD\u6302\u4EA4\u4E92\uFF0Creactions \u4EC5\u652F\u6301 FRAME/COMPONENT/INSTANCE \u7B49\u8282\u70B9`);
    }
    const sourceTop = await findTopLevelFrame(node);
    for (const reaction of reactions) {
      const actions = (_a = reaction == null ? void 0 : reaction.actions) != null ? _a : (reaction == null ? void 0 : reaction.action) ? [reaction.action] : [];
      for (const action of actions) {
        if ((action == null ? void 0 : action.type) !== "NODE" || !action.destinationId) continue;
        const dest = await figma.getNodeByIdAsync(action.destinationId);
        if (!dest) {
          throw new Error(`[\u76EE\u6807\u4E0D\u5B58\u5728] destinationId=${action.destinationId}\uFF1A\u8BE5\u8282\u70B9\u5DF2\u88AB\u5220\u9664\u6216 id \u5DF2\u53D8\u5316\uFF0C\u5148 node_info \u91CD\u67E5`);
        }
        const destTop = await findTopLevelFrame(dest);
        if (destTop.id === sourceTop.id) {
          throw new Error(`[\u76EE\u6807\u662F\u6E90\u8282\u70B9\u81EA\u8EAB] ${dest.name}\uFF1ANAVIGATE \u7EC8\u70B9\u5FC5\u987B\u4E0E\u8D77\u70B9\u5C4F\u4E0D\u540C`);
        }
        const destPage = pageOf(destTop);
        const sourcePage = pageOf(sourceTop);
        if (destPage && sourcePage && destPage.id !== sourcePage.id) {
          throw new Error(`[\u8DE8\u9875\u8DF3\u8F6C] \u76EE\u6807\u5728\u300C${destPage.name}\u300D\uFF0C\u6E90\u5728\u300C${sourcePage.name}\u300D\uFF1ANAVIGATE \u53EA\u652F\u6301\u540C\u9875`);
        }
        if (destTop.id !== dest.id && destTop.type !== "SECTION") {
          throw new Error(`[\u76EE\u6807\u4E0D\u662F\u9876\u5C42\u5E27] ${dest.name} \u7684\u9876\u5C42\u5BB9\u5668\u662F ${destTop.name}(${destTop.type})\u3002Figma \u8981\u6C42 NAVIGATE \u7EC8\u70B9\u4E3A PAGE \u76F4\u63A5\u5B50\u5E27\uFF1B\u82E5\u9876\u5C42\u5BB9\u5668\u662F FRAME\uFF0C\u8BF7\u628A\u5B83\u8F6C\u4E3A SECTION\uFF08\u5206\u533A\uFF09\u6216\u79FB\u51FA\u5230\u9875\u9762\u9876\u5C42`);
        }
      }
    }
    try {
      await node.setReactionsAsync(reactions);
      return { success: true, message: `Successfully updated reactions for node ${nodeId}` };
    } catch (e) {
      const detail = e instanceof Error ? (_b = e.stack) != null ? _b : e.message : e === void 0 ? "undefined (Figma API \u672A\u7ED9\u51FA\u539F\u56E0)" : String(e);
      const clarified = /Unable to establish connection to Figma/i.test(detail) ? `${detail}\uFF08\u6CE8\uFF1A\u6B64\u9519\u8BEF\u662F Figma \u684C\u9762\u7AEF\u5185\u90E8\u8FDE\u63A5\u4E2D\u65AD\uFF0C\u975E\u5916\u7F51\u95EE\u9898\u2014\u2014\u901A\u5E38\u662F\u63D2\u4EF6 WS \u65AD\u5F00\u6216 Figma \u8FDB\u7A0B\u5047\u6B7B\uFF0C\u91CD\u5F00\u63D2\u4EF6\u5373\u53EF\uFF09` : detail;
      throw new Error(`Failed to update reactions: ${clarified}`);
    }
  }

  // plugin/handlers/textHandlers.ts
  async function setMultipleTextContents(params, deps = {}) {
    const applyChars = deps.setCharacters || setCharacters;
    const { text } = params || {};
    const commandId = params.commandId || generateCommandId();
    if (!text || !Array.isArray(text)) {
      const errorMsg = "Missing required parameters: text array";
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
    const results = [];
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
          error: "Skipped due to previous failure in batch"
        });
        continue;
      }
      if (!replacement.nodeId || replacement.characters === void 0) {
        hasFailed = true;
        failureCount++;
        results.push({
          success: false,
          status: "failed",
          nodeId: replacement.nodeId || "unknown",
          error: "Missing nodeId or characters in replacement entry"
        });
        continue;
      }
      let originalText = "";
      const report = {};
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
            error: `Node not found: ${replacement.nodeId}`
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
            error: `Node is not a text node: ${replacement.nodeId} (type: ${textNode.type})`
          });
          continue;
        }
        originalText = textNode.characters;
        const ok = await applyChars(textNode, replacement.characters, void 0, report);
        if (!ok) {
          throw new Error(`Failed to set characters on node ${replacement.nodeId}`);
        }
        successCount++;
        results.push({
          success: true,
          status: "success",
          nodeId: replacement.nodeId,
          originalText,
          translatedText: replacement.characters
        });
        await sendProgressUpdate(
          commandId,
          "set_multiple_text_contents",
          "in_progress",
          Math.round((i + 1) / text.length * 100),
          text.length,
          successCount + failureCount + skippedCount,
          `Processed ${i + 1}/${text.length} text replacements`
        );
        await yieldToEventLoop();
      } catch (error) {
        const errorMessage = describeError(error);
        console.error(`Error replacing text in node ${replacement.nodeId}: ${errorMessage}`);
        hasFailed = true;
        failureCount++;
        const row = {
          success: false,
          status: "failed",
          nodeId: replacement.nodeId,
          error: `Error applying replacement: ${errorMessage}`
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
        skippedCount,
        results
      }
    );
    return {
      ...batchEnvelope(text.length, successCount, failureCount, skippedCount),
      results,
      commandId
    };
  }
  async function loadAllFontsForNode(node) {
    if (node.fontName !== figma.mixed) return;
    const segments = node.getStyledTextSegments(["fontName"]);
    const uniqueFonts = [];
    const seen = /* @__PURE__ */ new Set();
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
      } catch (error) {
        throw new Error(`Failed to load font ${font.family} ${font.style}: ${error.message}`);
      }
    }
  }
  async function setTextStyle(params) {
    const {
      nodeId,
      fontName,
      fontSize,
      letterSpacing,
      lineHeight,
      paragraphSpacing,
      textCase,
      textDecoration,
      textAlignHorizontal,
      textAlignVertical,
      paragraphIndent
    } = params;
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) {
      throw new Error(`Node with ID ${nodeId} not found`);
    }
    if (node.type !== "TEXT") {
      throw new Error(`Node is not a text node (got ${node.type})`);
    }
    if (fontName) {
      const targetFamily = fontName.family;
      const targetStyle = fontName.style;
      try {
        await figma.loadFontAsync({ family: targetFamily, style: targetStyle });
      } catch (error) {
        throw new Error(`Failed to load requested font ${targetFamily} ${targetStyle}: ${error.message}`);
      }
      node.fontName = { family: targetFamily, style: targetStyle };
    } else {
      if (node.fontName !== figma.mixed) {
        try {
          await figma.loadFontAsync(node.fontName);
        } catch (error) {
          throw new Error(`Failed to load current font ${node.fontName.family} ${node.fontName.style}: ${error.message}`);
        }
      } else {
        await loadAllFontsForNode(node);
      }
    }
    if (fontSize !== void 0) node.fontSize = fontSize;
    if (letterSpacing !== void 0) node.letterSpacing = letterSpacing;
    if (lineHeight !== void 0) node.lineHeight = lineHeight;
    if (paragraphSpacing !== void 0) node.paragraphSpacing = paragraphSpacing;
    if (paragraphIndent !== void 0) node.paragraphIndent = paragraphIndent;
    if (textCase !== void 0) node.textCase = textCase;
    if (textDecoration !== void 0) node.textDecoration = textDecoration;
    if (textAlignHorizontal !== void 0) node.textAlignHorizontal = textAlignHorizontal;
    if (textAlignVertical !== void 0) node.textAlignVertical = textAlignVertical;
    return {
      success: true,
      id: node.id,
      name: node.name,
      type: node.type,
      fontName: node.fontName !== figma.mixed ? node.fontName : "Mixed",
      fontSize: node.fontSize !== figma.mixed ? node.fontSize : "Mixed"
    };
  }
  var TEXT_REPLACE_DEFAULT_MAX_NODES = 5e3;
  var TEXT_REPLACE_MAX_NODES = 5e4;
  var TEXT_REPLACE_YIELD_EVERY = 100;
  function readChildNodes(node) {
    try {
      if ("children" in node && Array.isArray(node.children)) return node.children;
    } catch (e) {
    }
    return [];
  }
  function applyLiteralReplacement(before, find, replace, caseSensitive, all) {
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
  function applyRegexReplacement(before, compiled, replace, all) {
    const flags = all ? compiled.flags : compiled.flags.replace("g", "");
    const re = new RegExp(compiled.source, flags);
    let count = 0;
    const after = before.replace(re, () => {
      count++;
      return replace;
    });
    return { after, count };
  }
  async function textReplace(params) {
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
    const rawMaxNodes = typeof p.maxNodes === "number" && isFinite(p.maxNodes) ? Math.floor(p.maxNodes) : TEXT_REPLACE_DEFAULT_MAX_NODES;
    const maxNodes = Math.max(1, Math.min(TEXT_REPLACE_MAX_NODES, rawMaxNodes));
    if (!dryRun && !p.allowEdit) {
      throw new Error(ERRORS.READ_ONLY_MODE);
    }
    let compiled = null;
    if (useRegex) {
      try {
        compiled = new RegExp(find, "g" + (caseSensitive ? "" : "i"));
      } catch (error) {
        throw new Error(`Invalid regex pattern: ${describeError(error)}`);
      }
    }
    const roots = [];
    const pushRoot = (id) => {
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
    const results = [];
    const missingNodeIds = [];
    const pageFailedNodes = [];
    let scannedTextNodes = 0;
    let matchedNodes = 0;
    let totalReplacements = 0;
    let succeeded = 0;
    let failed = 0;
    let skipped = 0;
    let visited = 0;
    let truncated = false;
    const isInScope = (node) => {
      if (!scopeRootId) return true;
      let current = node;
      while (current && current.type !== "DOCUMENT") {
        if (current.id === scopeRootId) return true;
        current = current.parent;
      }
      return false;
    };
    const processTextNode = async (node) => {
      const nodeId = node.id;
      const nodeName = node.name;
      const before = node.characters;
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
          error: "Node is outside the editable scope"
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
          error: `Node is locked (or inside locked ancestor '${lockedAncestor.name}'); unlock it before editing`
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
          after
        });
        return;
      }
      const report = {};
      try {
        const ok = await setCharacters(node, after, void 0, report);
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
          after
        });
      } catch (error) {
        failed++;
        const row = {
          nodeId,
          nodeName,
          status: "failed",
          success: false,
          error: `Error applying replacement: ${describeError(error)}`,
          before
        };
        if (report.fontMutated) {
          row.partialMutation = true;
          row.whatChanged = "the node's font was changed to satisfy the text edit before the character assignment failed";
          row.before = { fontName: report.beforeFont };
        }
        results.push(row);
      }
    };
    const walkRoot = async (root) => {
      const stack = [root];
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
      let root;
      try {
        root = await figma.getNodeByIdAsync(id);
      } catch (e) {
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
          const loaded = await pageLoads.load(page);
          if (!loaded.ok) {
            pageFailedNodes.push({ nodeId: page.id, pageId: page.id, error: loaded.error });
            continue;
          }
          await walkRoot(page);
        }
        continue;
      }
      const containingPage = getContainingPageNode(root);
      if (containingPage) {
        const loaded = await pageLoads.load(containingPage);
        if (!loaded.ok) {
          pageFailedNodes.push({ nodeId: id, pageId: containingPage.id, error: loaded.error });
          continue;
        }
      }
      await walkRoot(root);
    }
    const envelope = results.length === 0 ? { success: true, status: "success", requestedCount: 0, succeededCount: 0, failedCount: 0, skippedCount: 0 } : batchEnvelope(results.length, succeeded, failed, skipped);
    return Object.assign({}, envelope, {
      results,
      scannedTextNodes,
      matchedNodes,
      totalReplacements,
      dryRun,
      truncated: truncated || void 0,
      missingNodeIds: missingNodeIds.length ? missingNodeIds : void 0,
      pageFailedNodes: pageFailedNodes.length ? pageFailedNodes : void 0,
      coverage: pageLoads.coverage()
    });
  }
  async function setTextRangeStyle(params) {
    const {
      nodeId,
      ranges,
      find,
      caseSensitive = true,
      all = true,
      fontName,
      fontSize,
      color,
      textDecoration,
      textCase,
      letterSpacing,
      lineHeight,
      hyperlink
    } = params || {};
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) {
      throw new Error(`Node with ID ${nodeId} not found`);
    }
    if (node.type !== "TEXT") {
      throw new Error(`Node is not a text node (got ${node.type})`);
    }
    const textNode = node;
    const chars = textNode.characters;
    const hasRanges = Array.isArray(ranges) && ranges.length > 0;
    const hasFind = typeof find === "string" && find.length > 0;
    if (hasRanges === hasFind) {
      throw new Error("Provide exactly one of `ranges` or `find` to select the text range");
    }
    const resolvedRanges = [];
    if (hasRanges) {
      for (const r of ranges) {
        if (!r || !Number.isInteger(r.start) || !Number.isInteger(r.end) || r.start < 0 || r.end <= r.start || r.end > chars.length) {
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
    const applied = [];
    if (fontName !== void 0) {
      if (!fontName || typeof fontName.family !== "string" || typeof fontName.style !== "string") {
        throw new Error("Invalid fontName: expected { family, style }");
      }
      applied.push("fontName");
    }
    if (fontSize !== void 0) {
      if (typeof fontSize !== "number" || !(fontSize > 0) || !isFinite(fontSize)) {
        throw new Error("fontSize must be a positive number");
      }
      applied.push("fontSize");
    }
    let solidPaint = null;
    if (color !== void 0) {
      const opacity = color && color.a === void 0 ? 1 : color && color.a;
      const channels = [color && color.r, color && color.g, color && color.b, opacity];
      if (!channels.every((v) => typeof v === "number" && isFinite(v) && v >= 0 && v <= 1)) {
        throw new Error("Invalid color: r/g/b (and optional a) must be numbers between 0 and 1");
      }
      solidPaint = [{ type: "SOLID", color: { r: channels[0], g: channels[1], b: channels[2] }, opacity: channels[3] }];
      applied.push("color");
    }
    if (textDecoration !== void 0) {
      if (["NONE", "UNDERLINE", "STRIKETHROUGH"].indexOf(textDecoration) === -1) {
        throw new Error("Invalid textDecoration value");
      }
      applied.push("textDecoration");
    }
    if (textCase !== void 0) {
      if (["ORIGINAL", "UPPER", "LOWER", "TITLE", "SMALL_CAPS", "SMALL_CAPS_FORCED"].indexOf(textCase) === -1) {
        throw new Error("Invalid textCase value");
      }
      applied.push("textCase");
    }
    if (letterSpacing !== void 0) {
      if (!letterSpacing || typeof letterSpacing.value !== "number" || !isFinite(letterSpacing.value) || letterSpacing.unit !== "PIXELS" && letterSpacing.unit !== "PERCENT") {
        throw new Error("Invalid letterSpacing: expected { value, unit: 'PIXELS' | 'PERCENT' }");
      }
      applied.push("letterSpacing");
    }
    if (lineHeight !== void 0) {
      const validLineHeight = lineHeight && (lineHeight.unit === "AUTO" || (lineHeight.unit === "PIXELS" || lineHeight.unit === "PERCENT") && typeof lineHeight.value === "number" && isFinite(lineHeight.value) && lineHeight.value > 0);
      if (!validLineHeight) {
        throw new Error("Invalid lineHeight: expected { unit: 'AUTO' } or { value: positive number, unit: 'PIXELS' | 'PERCENT' }");
      }
      applied.push("lineHeight");
    }
    if (hyperlink !== void 0) {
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
    } catch (error) {
      throw new Error(`Failed to load font for range styling: ${describeError(error)}`);
    }
    try {
      for (const r of resolvedRanges) {
        if (fontName) textNode.setRangeFontName(r.start, r.end, { family: fontName.family, style: fontName.style });
        if (fontSize !== void 0) textNode.setRangeFontSize(r.start, r.end, fontSize);
        if (solidPaint) textNode.setRangeFills(r.start, r.end, solidPaint);
        if (textDecoration !== void 0) textNode.setRangeTextDecoration(r.start, r.end, textDecoration);
        if (textCase !== void 0) textNode.setRangeTextCase(r.start, r.end, textCase);
        if (letterSpacing !== void 0) textNode.setRangeLetterSpacing(r.start, r.end, letterSpacing);
        if (lineHeight !== void 0) textNode.setRangeLineHeight(r.start, r.end, lineHeight);
        if (hyperlink !== void 0) textNode.setRangeHyperlink(r.start, r.end, hyperlink);
      }
    } catch (error) {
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
      applied
    };
  }

  // plugin/handlers/annotationHandlers.ts
  function withAnnotationPropertyRecovery(message) {
    if (typeof message !== "string") return message;
    if (!/Invalid property\s+"[^"]*"\s+for a\b/.test(message)) return message;
    return `${message}. Annotation property validity is decided by Figma per node type, and this tool's enum is the full catalogue rather than the subset valid for this node \u2014 drop that entry from 'properties' (or annotate a node that has it) and resend only the non-success rows.`;
  }
  function normalizeExistingAnnotation(annotation) {
    if (annotation === null || typeof annotation !== "object") return annotation;
    if (!("label" in annotation) || !("labelMarkdown" in annotation)) return annotation;
    if (annotation.labelMarkdown === void 0 || annotation.labelMarkdown === null) {
      return annotation;
    }
    const { label: _label, ...rest } = annotation;
    return rest;
  }
  function annotationDisclosure(beforeCount, beforeCountVerified, after, appendAttempted) {
    if (!appendAttempted) return {};
    if (!after.verified || after.count === null || !beforeCountVerified || beforeCount === null) {
      return {
        // Fail safe: the write crossed the setter boundary and mutation
        // cannot be ruled out. `outcomeUnknown` distinguishes this from a
        // confirmed count delta while retaining the shared Q9 recovery flag.
        partialMutation: true,
        outcomeUnknown: true,
        whatChanged: "the annotation append was attempted, but the post-attempt annotation count could not be verified; the append may have committed.",
        ...beforeCountVerified && beforeCount !== null ? { before: { annotationCount: beforeCount } } : {},
        ...after.error ? { postStateError: after.error } : {}
      };
    }
    if (after.count === beforeCount) return {};
    return {
      partialMutation: true,
      whatChanged: `the annotation was appended before the failure occurred \u2014 the node's annotation count went from ${beforeCount} to ${after.count}.`,
      before: { annotationCount: beforeCount }
    };
  }
  function observeAnnotationCount(node) {
    try {
      if (!node || !("annotations" in node)) {
        return {
          count: null,
          verified: false,
          error: "the target does not expose a readable annotations collection"
        };
      }
      const annotations = node.annotations;
      if (!annotations || typeof annotations.length !== "number") {
        return {
          count: null,
          verified: false,
          error: "the target's annotations collection has no readable length"
        };
      }
      return { count: annotations.length, verified: true };
    } catch (error) {
      return {
        count: null,
        verified: false,
        error: `post-attempt annotation count read failed: ${describeError(error)}`
      };
    }
  }
  async function getAnnotations(params, pageLoads = createPageLoadCoordinator()) {
    try {
      const { nodeId, pageId, includeCategories = true } = params || {};
      if (nodeId && pageId || !nodeId && !pageId) {
        throw new Error("Exactly one of pageId or nodeId is required");
      }
      let categoriesMap = {};
      if (includeCategories) {
        const categories = await figma.annotations.getAnnotationCategoriesAsync();
        categoriesMap = categories.reduce((map, category) => {
          map[category.id] = {
            id: category.id,
            label: category.label,
            color: category.color,
            isPreset: category.isPreset
          };
          return map;
        }, {});
      }
      if (pageId) {
        const page = await pageLoads.require(pageId);
        const annotations = [];
        let visited = 0;
        const processNode = async (node) => {
          if (++visited % 500 === 0) await yieldToEventLoop();
          if ("annotations" in node && node.annotations && node.annotations.length > 0) {
            annotations.push({
              nodeId: node.id,
              name: node.name,
              annotations: node.annotations
            });
          }
          if ("children" in node) {
            for (const child of node.children) {
              await processNode(child);
            }
          }
        };
        try {
          await processNode(page);
        } catch (error) {
          throw pageLoads.fail(page.id, error).error;
        }
        const result = {
          annotatedNodes: annotations,
          coverage: pageLoads.coverage()
        };
        if (includeCategories) {
          result.categories = Object.values(categoriesMap);
        }
        return result;
      } else {
        const node = await figma.getNodeByIdAsync(nodeId);
        if (!node) {
          throw new Error(`Node not found: ${nodeId}`);
        }
        const containingPage = getContainingPageNode(node);
        if (containingPage) {
          const loaded = await pageLoads.load(containingPage);
          if (!loaded.ok) throw loaded.error;
        }
        const annotatedNodes = [];
        let walked = 0;
        const collect = async (n) => {
          if (++walked % 500 === 0) await yieldToEventLoop();
          if ("annotations" in n && n.annotations && n.annotations.length > 0) {
            annotatedNodes.push({
              nodeId: n.id,
              name: n.name,
              annotations: n.annotations
            });
          }
          if ("children" in n) {
            for (const child of n.children) {
              await collect(child);
            }
          }
        };
        try {
          await collect(node);
        } catch (error) {
          if (containingPage) {
            throw pageLoads.fail(containingPage.id, error).error;
          }
          throw error;
        }
        const result = {
          annotatedNodes,
          coverage: pageLoads.coverage()
        };
        if (includeCategories) {
          result.categories = Object.values(categoriesMap);
        }
        return result;
      }
    } catch (error) {
      console.error("Error in getAnnotations:", error);
      throw error;
    }
  }
  async function setAnnotation(params, report = {}) {
    const { nodeId, labelMarkdown, categoryId, properties } = params || {};
    let node = null;
    let beforeCount = null;
    let beforeCountVerified = false;
    let afterCount = null;
    let afterCountVerified = false;
    let appendAttempted = false;
    if (!nodeId) {
      return {
        success: false,
        error: "Missing nodeId parameter",
        beforeCount,
        afterCount,
        beforeCountVerified,
        afterCountVerified
      };
    }
    if (typeof labelMarkdown !== "string" || labelMarkdown.trim().length === 0) {
      return {
        success: false,
        error: "Missing or blank labelMarkdown parameter",
        beforeCount,
        afterCount,
        beforeCountVerified,
        afterCountVerified
      };
    }
    try {
      node = await figma.getNodeByIdAsync(nodeId);
      if (!node) {
        return {
          success: false,
          error: `Node not found: ${nodeId}`,
          beforeCount,
          afterCount,
          beforeCountVerified,
          afterCountVerified
        };
      }
      if (!("annotations" in node)) {
        return {
          success: false,
          error: `Node type ${node.type} does not support annotations`,
          beforeCount,
          afterCount,
          beforeCountVerified,
          afterCountVerified
        };
      }
      const existingAnnotations = node.annotations || [];
      const verifiedBeforeCount = existingAnnotations.length;
      beforeCount = verifiedBeforeCount;
      beforeCountVerified = true;
      afterCount = verifiedBeforeCount;
      afterCountVerified = true;
      report.beforeCount = verifiedBeforeCount;
      const annotationObj = {
        labelMarkdown
      };
      if (categoryId) {
        annotationObj.categoryId = categoryId;
      }
      if (properties && Array.isArray(properties)) {
        annotationObj.properties = properties;
      }
      appendAttempted = true;
      report.appendAttempted = true;
      node.annotations = [
        ...existingAnnotations.map(normalizeExistingAnnotation),
        annotationObj
      ];
      afterCount = node.annotations.length;
      afterCountVerified = true;
      return {
        success: true,
        nodeId,
        beforeCount,
        afterCount,
        beforeCountVerified,
        afterCountVerified
      };
    } catch (error) {
      const initiatingError = withAnnotationPropertyRecovery(describeError(error));
      try {
        console.error("Error in setAnnotation:", error);
      } catch (e) {
      }
      const observedAfter = observeAnnotationCount(node);
      afterCount = observedAfter.count;
      afterCountVerified = observedAfter.verified;
      return {
        success: false,
        error: initiatingError,
        beforeCount,
        afterCount,
        beforeCountVerified,
        afterCountVerified,
        ...annotationDisclosure(
          beforeCount,
          beforeCountVerified,
          observedAfter,
          appendAttempted
        )
      };
    }
  }
  async function readAnnotationCount(nodeId) {
    try {
      const node = await figma.getNodeByIdAsync(nodeId);
      if (!node) {
        return {
          count: null,
          verified: false,
          error: `annotation target '${nodeId}' could not be resolved during count verification`
        };
      }
      return observeAnnotationCount(node);
    } catch (error) {
      return {
        count: null,
        verified: false,
        error: `annotation count verification failed: ${describeError(error)}`
      };
    }
  }
  async function verifyAnnotationCategories(annotations) {
    const verified = /* @__PURE__ */ new Set();
    for (const annotation of annotations) {
      if (annotation.categoryId === void 0 || verified.has(annotation.categoryId)) {
        continue;
      }
      const category = await figma.annotations.getAnnotationCategoryByIdAsync(annotation.categoryId);
      if (!category || category.id !== annotation.categoryId) {
        throw REFUSALS.ANNOTATION_CATEGORY_NOT_FOUND(String(annotation.categoryId));
      }
      verified.add(annotation.categoryId);
    }
  }
  async function setMultipleAnnotations(params) {
    var _a;
    console.log("=== setMultipleAnnotations Debug Start ===");
    console.log("Input params:", JSON.stringify(params, null, 2));
    const { nodeId, annotations } = params;
    if (!annotations || !Array.isArray(annotations) || annotations.length === 0) {
      throw new Error("Missing or invalid annotations parameter: annotation_set requires at least one annotation entry.");
    }
    console.log(
      `Processing ${annotations.length} annotations for node ${nodeId}`
    );
    await verifyAnnotationCategories(annotations);
    const results = [];
    let successCount = 0;
    let failureCount = 0;
    let skippedCount = 0;
    let hasFailed = false;
    for (let i = 0; i < annotations.length; i++) {
      const annotation = annotations[i];
      if (hasFailed) {
        const annotationCount = await readAnnotationCount(annotation.nodeId);
        skippedCount++;
        results.push({
          success: false,
          status: "skipped",
          nodeId: annotation.nodeId || "unknown",
          error: "Skipped due to previous failure in batch",
          beforeCount: annotationCount.count,
          afterCount: annotationCount.count,
          beforeCountVerified: annotationCount.verified,
          afterCountVerified: annotationCount.verified,
          ...!annotationCount.verified && annotationCount.error ? { postStateError: annotationCount.error } : {}
        });
        continue;
      }
      console.log(
        `
Processing annotation ${i + 1}/${annotations.length}:`,
        JSON.stringify(annotation, null, 2)
      );
      const report = {};
      try {
        console.log("Calling setAnnotation with params:", {
          nodeId: annotation.nodeId,
          labelMarkdown: annotation.labelMarkdown,
          categoryId: annotation.categoryId,
          properties: annotation.properties
        });
        const result = await setAnnotation({
          nodeId: annotation.nodeId,
          labelMarkdown: annotation.labelMarkdown,
          categoryId: annotation.categoryId,
          properties: annotation.properties
        }, report);
        console.log("setAnnotation result:", JSON.stringify(result, null, 2));
        if (result.success) {
          results.push({
            success: true,
            status: "success",
            nodeId: annotation.nodeId,
            beforeCount: result.beforeCount,
            afterCount: result.afterCount,
            beforeCountVerified: result.beforeCountVerified,
            afterCountVerified: result.afterCountVerified
          });
          successCount++;
          console.log(`\u2713 Annotation ${i + 1} applied successfully`);
        } else {
          results.push({
            success: false,
            status: "failed",
            // Q25 identity is a required row key; an item that never
            // supplied one still gets a schema-valid, honest placeholder
            // (the same guard `text_set_content` applies).
            nodeId: annotation.nodeId || "unknown",
            error: result.error,
            beforeCount: result.beforeCount,
            afterCount: result.afterCount,
            beforeCountVerified: result.beforeCountVerified,
            afterCountVerified: result.afterCountVerified,
            ...result.partialMutation ? { partialMutation: true } : {},
            ...result.outcomeUnknown ? { outcomeUnknown: true } : {},
            ...result.whatChanged ? { whatChanged: result.whatChanged } : {},
            ...result.before ? { before: result.before } : {},
            ...result.postStateError ? { postStateError: result.postStateError } : {}
          });
          hasFailed = true;
          failureCount++;
          console.error(`\u2717 Annotation ${i + 1} failed:`, result.error);
        }
      } catch (error) {
        const observedCount = await readAnnotationCount(annotation.nodeId);
        const beforeCount = (_a = report.beforeCount) != null ? _a : null;
        const beforeCountVerified = report.beforeCount !== void 0;
        hasFailed = true;
        failureCount++;
        results.push({
          success: false,
          status: "failed",
          nodeId: annotation.nodeId || "unknown",
          error: describeError(error),
          beforeCount,
          afterCount: observedCount.count,
          beforeCountVerified,
          afterCountVerified: observedCount.verified,
          ...annotationDisclosure(
            beforeCount,
            beforeCountVerified,
            observedCount,
            report.appendAttempted === true
          )
        });
        console.error(`\u2717 Annotation ${i + 1} failed with error:`, error);
      }
    }
    const summary = {
      ...batchEnvelope(annotations.length, successCount, failureCount, skippedCount),
      results
    };
    console.log("\n=== setMultipleAnnotations Summary ===");
    console.log(JSON.stringify(summary, null, 2));
    console.log("=== setMultipleAnnotations Debug End ===");
    return summary;
  }

  // plugin/handlers/variableHandlers.ts
  async function findStyleConsumers(variableIds) {
    const consumerMap = /* @__PURE__ */ new Map();
    const [paintStyles, textStyles, effectStyles, gridStyles] = await Promise.all([
      figma.getLocalPaintStylesAsync(),
      figma.getLocalTextStylesAsync(),
      figma.getLocalEffectStylesAsync(),
      figma.getLocalGridStylesAsync()
    ]);
    function processStyles(styles, type) {
      for (const style of styles) {
        const boundVars = style.boundVariables;
        if (boundVars) {
          const matchesByVarId = /* @__PURE__ */ new Map();
          for (const [field, binding] of Object.entries(boundVars)) {
            if (binding && binding.id && variableIds.has(binding.id)) {
              const vid = binding.id;
              if (!matchesByVarId.has(vid)) matchesByVarId.set(vid, []);
              matchesByVarId.get(vid).push(field);
            }
            if (Array.isArray(binding)) {
              for (const item of binding) {
                if (item && item.id && variableIds.has(item.id)) {
                  if (!matchesByVarId.has(item.id)) matchesByVarId.set(item.id, []);
                  matchesByVarId.get(item.id).push(field);
                  break;
                }
              }
            }
          }
          for (const [vid, fields] of matchesByVarId.entries()) {
            if (!consumerMap.has(vid)) consumerMap.set(vid, []);
            consumerMap.get(vid).push({
              styleId: style.id,
              styleName: style.name,
              styleType: type,
              fields
            });
          }
        }
      }
    }
    processStyles(paintStyles, "PAINT");
    processStyles(textStyles, "TEXT");
    processStyles(effectStyles, "EFFECT");
    processStyles(gridStyles, "GRID");
    return consumerMap;
  }
  async function findAliasConsumers(variableIds) {
    const consumerMap = /* @__PURE__ */ new Map();
    const variables = await figma.variables.getLocalVariablesAsync();
    for (const variable of variables) {
      const matchesByVarId = /* @__PURE__ */ new Map();
      for (const [modeId, value] of Object.entries(variable.valuesByMode)) {
        if (value && typeof value === "object" && value.type === "VARIABLE_ALIAS") {
          const targetId = value.id;
          if (variableIds.has(targetId)) {
            if (!matchesByVarId.has(targetId)) matchesByVarId.set(targetId, []);
            matchesByVarId.get(targetId).push(modeId);
          }
        }
      }
      for (const [targetId, modes] of matchesByVarId.entries()) {
        if (!consumerMap.has(targetId)) consumerMap.set(targetId, []);
        consumerMap.get(targetId).push({
          variableId: variable.id,
          variableName: variable.name,
          variableType: variable.resolvedType,
          modes
        });
      }
    }
    return consumerMap;
  }
  async function findVariableConsumers(rootNode, variableIds, commandId, commandType = "variable_delete") {
    const consumerMap = /* @__PURE__ */ new Map();
    let walkCount = 0;
    let lastYield = Date.now();
    let lastHeartbeat = Date.now();
    async function walk(node) {
      var _a;
      walkCount++;
      const now = Date.now();
      if (now - lastYield >= 50 || walkCount % 500 === 0) {
        await yieldToEventLoop();
        lastYield = Date.now();
        if (commandId && Date.now() - lastHeartbeat >= 1e3) {
          await sendProgressUpdate(
            commandId,
            commandType,
            "in_progress",
            50,
            1,
            0,
            `Scanning nodes for consumers (checked ${walkCount} so far)...`
          );
          lastHeartbeat = Date.now();
        }
      }
      const boundVars = node.boundVariables;
      if (boundVars) {
        const matchesByVarId = /* @__PURE__ */ new Map();
        for (const [field, binding] of Object.entries(boundVars)) {
          if (binding && binding.id && variableIds.has(binding.id)) {
            const vid = binding.id;
            if (!matchesByVarId.has(vid)) matchesByVarId.set(vid, []);
            matchesByVarId.get(vid).push(field);
          }
          if (Array.isArray(binding)) {
            for (const item of binding) {
              if (item && item.id && variableIds.has(item.id)) {
                if (!matchesByVarId.has(item.id)) matchesByVarId.set(item.id, []);
                matchesByVarId.get(item.id).push(field);
                break;
              }
            }
          }
        }
        for (const [vid, fields] of matchesByVarId.entries()) {
          if (!consumerMap.has(vid)) consumerMap.set(vid, []);
          consumerMap.get(vid).push({
            nodeId: node.id,
            nodeName: node.name,
            nodeType: node.type,
            fields
          });
        }
      }
      if (node.type === "COMPONENT_SET" || node.type === "COMPONENT" && ((_a = node.parent) == null ? void 0 : _a.type) !== "COMPONENT_SET") {
        const defs = node.componentPropertyDefinitions;
        if (defs) {
          const matchesByVarId = /* @__PURE__ */ new Map();
          for (const [propName, def] of Object.entries(defs)) {
            const boundVars2 = def.boundVariables;
            if (boundVars2) {
              for (const [field, binding] of Object.entries(boundVars2)) {
                if (binding && binding.id && variableIds.has(binding.id)) {
                  const vid = binding.id;
                  if (!matchesByVarId.has(vid)) matchesByVarId.set(vid, []);
                  matchesByVarId.get(vid).push(`componentProperty:${propName}`);
                }
                if (Array.isArray(binding)) {
                  for (const item of binding) {
                    if (item && item.id && variableIds.has(item.id)) {
                      if (!matchesByVarId.has(item.id)) matchesByVarId.set(item.id, []);
                      matchesByVarId.get(item.id).push(`componentProperty:${propName}`);
                      break;
                    }
                  }
                }
              }
            }
          }
          for (const [vid, fields] of matchesByVarId.entries()) {
            if (!consumerMap.has(vid)) consumerMap.set(vid, []);
            consumerMap.get(vid).push({
              nodeId: node.id,
              nodeName: node.name,
              nodeType: node.type,
              fields
            });
          }
        }
      }
      if (node.type === "INSTANCE") {
        const props = node.componentProperties;
        if (props) {
          const matchesByVarId = /* @__PURE__ */ new Map();
          for (const [propName, propVal] of Object.entries(props)) {
            const boundVars2 = propVal.boundVariables;
            if (boundVars2) {
              for (const [field, binding] of Object.entries(boundVars2)) {
                if (binding && binding.id && variableIds.has(binding.id)) {
                  const vid = binding.id;
                  if (!matchesByVarId.has(vid)) matchesByVarId.set(vid, []);
                  matchesByVarId.get(vid).push(`componentProperty:${propName}`);
                }
                if (Array.isArray(binding)) {
                  for (const item of binding) {
                    if (item && item.id && variableIds.has(item.id)) {
                      if (!matchesByVarId.has(item.id)) matchesByVarId.set(item.id, []);
                      matchesByVarId.get(item.id).push(`componentProperty:${propName}`);
                      break;
                    }
                  }
                }
              }
            }
          }
          for (const [vid, fields] of matchesByVarId.entries()) {
            if (!consumerMap.has(vid)) consumerMap.set(vid, []);
            consumerMap.get(vid).push({
              nodeId: node.id,
              nodeName: node.name,
              nodeType: node.type,
              fields
            });
          }
        }
      }
      if ("reactions" in node) {
        const reactions = node.reactions;
        if (Array.isArray(reactions)) {
          let walkExpression2 = function(expr) {
            if (!expr) return;
            if (expr.type === "VARIABLE_ALIAS" && expr.id && variableIds.has(expr.id)) {
              if (!matchesByVarId.has(expr.id)) matchesByVarId.set(expr.id, []);
              matchesByVarId.get(expr.id).push("reactions:expression");
            }
            if (expr.type === "EXPRESSION" && Array.isArray(expr.expressionArguments)) {
              for (const arg of expr.expressionArguments) {
                walkExpression2(arg);
              }
            }
          }, walkAction2 = function(action) {
            if (!action) return;
            if (action.type === "SET_VARIABLE") {
              if (action.variableId && variableIds.has(action.variableId)) {
                if (!matchesByVarId.has(action.variableId)) matchesByVarId.set(action.variableId, []);
                matchesByVarId.get(action.variableId).push("reactions:SET_VARIABLE");
              }
              if (action.variableValue) {
                if (action.variableValue.type === "VARIABLE_ALIAS" && action.variableValue.id && variableIds.has(action.variableValue.id)) {
                  if (!matchesByVarId.has(action.variableValue.id)) matchesByVarId.set(action.variableValue.id, []);
                  matchesByVarId.get(action.variableValue.id).push("reactions:SET_VARIABLE:value");
                } else if (action.variableValue.type === "EXPRESSION") {
                  walkExpression2(action.variableValue);
                }
              }
            } else if (action.type === "CONDITIONAL" && Array.isArray(action.conditionalBlocks)) {
              for (const block of action.conditionalBlocks) {
                if (block.condition) {
                  if (block.condition.type === "VARIABLE_ALIAS" && block.condition.id && variableIds.has(block.condition.id)) {
                    if (!matchesByVarId.has(block.condition.id)) matchesByVarId.set(block.condition.id, []);
                    matchesByVarId.get(block.condition.id).push("reactions:CONDITIONAL:condition");
                  } else if (block.condition.type === "EXPRESSION") {
                    walkExpression2(block.condition);
                  }
                }
                if (Array.isArray(block.actions)) {
                  for (const a of block.actions) {
                    walkAction2(a);
                  }
                }
              }
            }
          };
          var walkExpression = walkExpression2, walkAction = walkAction2;
          const matchesByVarId = /* @__PURE__ */ new Map();
          for (const reaction of reactions) {
            if (reaction.action) {
              walkAction2(reaction.action);
            }
            if (Array.isArray(reaction.actions)) {
              for (const a of reaction.actions) {
                walkAction2(a);
              }
            }
          }
          for (const [vid, fields] of matchesByVarId.entries()) {
            if (!consumerMap.has(vid)) consumerMap.set(vid, []);
            consumerMap.get(vid).push({
              nodeId: node.id,
              nodeName: node.name,
              nodeType: node.type,
              fields: [...new Set(fields)]
            });
          }
        }
      }
      if ("children" in node) {
        for (const child of node.children) {
          await walk(child);
        }
      }
    }
    await walk(rootNode);
    return consumerMap;
  }
  async function getVariables(params, pageLoads = createPageLoadCoordinator()) {
    const { variableId, includeConsumers, pageId, commandId } = params || {};
    try {
      if (variableId && variableId.length > 0) {
        const variables2 = [];
        const missingIds = [];
        const idSet = new Set(variableId);
        const isStreaming = includeConsumers === "document";
        if (commandId && isStreaming) {
          await sendProgressUpdate(
            commandId,
            "get_variables",
            "started",
            0,
            variableId.length,
            0,
            `Fetching details for ${variableId.length} variables`
          );
        }
        for (const [index, id] of variableId.entries()) {
          const variable = await figma.variables.getVariableByIdAsync(id);
          if (!variable) {
            missingIds.push(id);
            continue;
          }
          const collection = await figma.variables.getVariableCollectionByIdAsync(
            variable.variableCollectionId
          );
          variables2.push({
            id: variable.id,
            name: variable.name,
            key: variable.key,
            type: variable.resolvedType,
            description: variable.description,
            collectionId: variable.variableCollectionId,
            collectionName: collection ? collection.name : "Unknown",
            remote: variable.remote,
            scopes: variable.scopes,
            valuesByMode: variable.valuesByMode
          });
        }
        if (includeConsumers) {
          const stylePromise = findStyleConsumers(idSet);
          const aliasPromise = findAliasConsumers(idSet);
          let nodeConsumerMap = /* @__PURE__ */ new Map();
          if (includeConsumers === "page") {
            if (!pageId) {
              throw new Error("pageId is required when includeConsumers is 'page'");
            }
            const pageNode = await pageLoads.require(pageId);
            try {
              nodeConsumerMap = await findVariableConsumers(pageNode, idSet, commandId, "get_variables");
            } catch (error) {
              throw pageLoads.fail(pageNode.id, error).error;
            }
          } else {
            const pages = figma.root.children;
            for (const [index, page] of pages.entries()) {
              const loaded = await pageLoads.load(page);
              if (loaded.ok) {
                try {
                  const pageConsumers = await findVariableConsumers(page, idSet, commandId, "get_variables");
                  for (const [vid, entries] of pageConsumers) {
                    const existing = nodeConsumerMap.get(vid) || [];
                    nodeConsumerMap.set(vid, existing.concat(entries));
                  }
                } catch (error) {
                  pageLoads.fail(page.id, error);
                }
              }
              if (commandId) {
                await sendProgressUpdate(
                  commandId,
                  "get_variables",
                  "in_progress",
                  Math.round((index + 1) / pages.length * 100),
                  pages.length,
                  index + 1,
                  `Scanning page ${index + 1}/${pages.length} for consumers: ${page.name}`
                );
              }
            }
          }
          const styleConsumerMap = await stylePromise;
          const aliasConsumerMap = await aliasPromise;
          for (const v of variables2) {
            v.nodeConsumers = nodeConsumerMap.get(v.id) || [];
            v.styleConsumers = styleConsumerMap.get(v.id) || [];
            v.aliasConsumers = aliasConsumerMap.get(v.id) || [];
          }
        }
        if (commandId && isStreaming) {
          await sendProgressUpdate(
            commandId,
            "get_variables",
            "completed",
            100,
            1,
            1,
            `Completed fetching variable information`
          );
        }
        return missingIds.length > 0 ? { variables: variables2, missingIds, coverage: pageLoads.coverage() } : { variables: variables2, coverage: pageLoads.coverage() };
      }
      const collections = await figma.variables.getLocalVariableCollectionsAsync();
      const variables = await figma.variables.getLocalVariablesAsync();
      return {
        collections: collections.map((c) => ({
          id: c.id,
          name: c.name,
          key: c.key,
          modes: c.modes,
          defaultModeId: c.defaultModeId,
          remote: c.remote,
          variableIds: c.variableIds
        })),
        variables: variables.map((v) => ({
          id: v.id,
          name: v.name,
          key: v.key,
          type: v.resolvedType,
          collectionId: v.variableCollectionId,
          valuesByMode: v.valuesByMode,
          description: v.description
        })),
        coverage: pageLoads.coverage()
      };
    } catch (err) {
      let isStructured = false;
      try {
        isStructured = err !== null && typeof err === "object" && typeof err.code === "string";
      } catch (e) {
      }
      if (isStructured) throw err;
      throw new Error(`Error getting variables: ${describeError(err)}`);
    }
  }
  async function deleteVariables(params, pageLoads = createPageLoadCoordinator()) {
    var _a;
    const { variableIds, variableNames, collectionId, collectionName, commandId } = params || {};
    if (variableIds && collectionId) {
      throw new Error("Provide either variableIds or collectionId, not both");
    }
    if (!variableIds && !collectionId) {
      throw new Error("Must provide either variableIds or collectionId");
    }
    let idsToCheck;
    let collection = null;
    if (collectionId) {
      if (!collectionName) {
        throw new Error("collectionName is required when deleting a collection by collectionId");
      }
      collection = await figma.variables.getVariableCollectionByIdAsync(collectionId);
      if (!collection) throw new Error(`Collection not found: ${collectionId}`);
      if (collection.name !== collectionName) {
        throw new Error(`Operation Denied: collectionName '${collectionName}' does not match name of collectionId '${collection.name}'`);
      }
      if (collection.remote) {
        throw new Error(`Operation Denied: '${collection.name}' is a remote library asset (style/variable/component) and is read-only in this file. Edit it in its source library.`);
      }
      idsToCheck = collection.variableIds || [];
    } else {
      if (!Array.isArray(variableIds) || variableIds.length === 0) {
        throw new Error("variableIds must be a non-empty array");
      }
      if (!Array.isArray(variableNames) || variableNames.length !== variableIds.length) {
        throw new Error("variableNames must be provided as a parallel array of the same length as variableIds");
      }
      idsToCheck = variableIds;
    }
    const variables = await Promise.all(
      idsToCheck.map((id) => figma.variables.getVariableByIdAsync(id))
    );
    for (let i = 0; i < idsToCheck.length; i++) {
      const v = variables[i];
      if (!v) throw new Error(`Variable not found: ${idsToCheck[i]}`);
      if (variableIds && v.name !== variableNames[i]) {
        throw new Error(`Operation Denied: variableName '${variableNames[i]}' does not match name of variableId '${v.name}'`);
      }
      if (v.remote) {
        throw new Error(`Operation Denied: '${v.name}' is a remote library asset (style/variable/component) and is read-only in this file. Edit it in its source library.`);
      }
    }
    const idSet = new Set(idsToCheck);
    const stylePromise = findStyleConsumers(idSet);
    const aliasPromise = findAliasConsumers(idSet);
    const nodeMapsResults = [];
    for (const page of figma.root.children) {
      const loaded = await pageLoads.load(page);
      if (!loaded.ok) {
        nodeMapsResults.push(/* @__PURE__ */ new Map());
        continue;
      }
      if (idSet.size === 0) {
        nodeMapsResults.push(/* @__PURE__ */ new Map());
        continue;
      }
      try {
        nodeMapsResults.push(await findVariableConsumers(page, idSet, commandId, "variable_delete"));
      } catch (error) {
        pageLoads.fail(page.id, error);
        nodeMapsResults.push(/* @__PURE__ */ new Map());
      }
    }
    const [styleConsumerMap, _aliasConsumerMap] = await Promise.all([
      stylePromise,
      aliasPromise
    ]);
    const _nodeMaps = nodeMapsResults;
    const coverage = pageLoads.coverage();
    if (!coverage.complete) {
      throw REFUSALS.DOCUMENT_SCAN_INCOMPLETE(coverage.pageErrors);
    }
    const nodeConsumerMap = /* @__PURE__ */ new Map();
    for (const pageResults of _nodeMaps) {
      for (const [vid, entries] of pageResults) {
        const existing = nodeConsumerMap.get(vid) || [];
        nodeConsumerMap.set(vid, existing.concat(entries));
      }
    }
    let aliasConsumerMap = _aliasConsumerMap;
    if (collectionId) {
      aliasConsumerMap = /* @__PURE__ */ new Map();
      for (const [targetVid, consumers] of _aliasConsumerMap) {
        const filteredConsumers = consumers.filter((c) => !idSet.has(c.variableId));
        if (filteredConsumers.length > 0) {
          aliasConsumerMap.set(targetVid, filteredConsumers);
        }
      }
    }
    let hasConsumers = false;
    for (const vid of idsToCheck) {
      if ((nodeConsumerMap.get(vid) || []).length > 0 || (styleConsumerMap.get(vid) || []).length > 0 || (aliasConsumerMap.get(vid) || []).length > 0) {
        hasConsumers = true;
        break;
      }
    }
    if (hasConsumers) {
      const variablesInUse = {};
      for (const vid of idsToCheck) {
        const nodeConsumers = nodeConsumerMap.get(vid) || [];
        const styleConsumers = styleConsumerMap.get(vid) || [];
        const aliasConsumers = aliasConsumerMap.get(vid) || [];
        if (nodeConsumers.length > 0 || styleConsumers.length > 0 || aliasConsumers.length > 0) {
          variablesInUse[vid] = {
            nodeConsumers,
            styleConsumers,
            aliasConsumers
          };
        }
      }
      let errorMsg = collectionId ? `Cannot delete collection '${collection.name}': variable(s) in it are still in use.
` : `Cannot delete: variable(s) are still in use.
`;
      for (const [vid, consumers] of Object.entries(variablesInUse)) {
        const varName = ((_a = variables.find((v) => v && v.id === vid)) == null ? void 0 : _a.name) || vid;
        errorMsg += `- Variable '${varName}' (${vid}) is used by:
`;
        for (const n of consumers.nodeConsumers) {
          errorMsg += `  - Node '${n.nodeName}' (${n.nodeType}, ${n.nodeId}) on fields: ${n.fields.join(", ")}
`;
        }
        for (const s of consumers.styleConsumers) {
          const styleTypeName = s.styleType === "PAINT" ? "Paint" : s.styleType === "TEXT" ? "Text" : s.styleType === "EFFECT" ? "Effect" : s.styleType === "GRID" ? "Grid" : "Style";
          errorMsg += `  - ${styleTypeName} style '${s.styleName}' (${s.styleId}) on fields: ${s.fields.join(", ")}
`;
        }
        for (const a of consumers.aliasConsumers) {
          errorMsg += `  - Aliased by variable '${a.variableName}' (${a.variableId}) in modes: ${a.modes.join(", ")}
`;
        }
      }
      throw REFUSALS.VARIABLE_IN_USE(errorMsg.trim(), variablesInUse);
    }
    if (collectionId) {
      collection.remove();
      return { success: true, deleted: idsToCheck, deletedCollection: collectionId };
    } else {
      for (const variable of variables) {
        variable.remove();
      }
      return { success: true, deleted: idsToCheck };
    }
  }
  function describeError2(e) {
    if (e == null) return String(e);
    if (typeof e === "string") return e;
    if (typeof e.message === "string" && e.message.length > 0) {
      return e.name && e.name !== "Error" ? `${e.name}: ${e.message}` : e.message;
    }
    if (typeof e.toString === "function") {
      const s = e.toString();
      if (s && s !== "[object Object]") return s;
    }
    try {
      const json = JSON.stringify(e);
      if (json && json !== "{}") return json;
    } catch (e2) {
    }
    if (e.name) return e.name;
    return "unknown error (no message)";
  }
  var AUTOLAYOUT_FIELDS = /* @__PURE__ */ new Set([
    "paddingLeft",
    "paddingRight",
    "paddingTop",
    "paddingBottom",
    "itemSpacing",
    "counterAxisSpacing"
  ]);
  async function setBoundVariable(params) {
    var _a;
    const { nodeId, bindVariables, explicitVariableModes } = params || {};
    if (!nodeId) {
      throw new Error("Missing nodeId parameter");
    }
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) {
      throw new Error(`Node not found with ID: ${nodeId}`);
    }
    const hasBindings = bindVariables && Object.keys(bindVariables).length > 0;
    const hasModes = explicitVariableModes && Object.keys(explicitVariableModes).length > 0;
    if (!hasBindings && !hasModes) {
      throw new Error("Must provide bindVariables (property \u2192 variableId) or explicitVariableModes (collectionId \u2192 modeId)");
    }
    const results = [];
    if (hasModes) {
      for (const [collectionId, modeId] of Object.entries(explicitVariableModes)) {
        try {
          const collection = await figma.variables.getVariableCollectionByIdAsync(collectionId);
          if (!collection) throw new Error(`Collection ${collectionId} not found`);
          await node.setExplicitVariableModeForCollection(collection, modeId);
          results.push(`Set mode ${modeId} for collection ${collectionId}`);
        } catch (e) {
          throw new Error(`Failed to set explicit variable mode for collection ${collectionId}: ${describeError2(e)}`);
        }
      }
    }
    if (hasBindings) {
      for (const [field, variableId] of Object.entries(bindVariables)) {
        try {
          let variable = null;
          if (variableId) {
            variable = await figma.variables.getVariableByIdAsync(variableId);
            if (!variable) throw new Error(`Variable ${variableId} not found`);
          }
          if (field === "fills" || field === "strokes") {
            if (!(field in node)) {
              throw new Error(`node_bind_variable: '${node.name}' (type ${node.type}) has no '${field}' property to bind.`);
            }
            if (node[field] === figma.mixed) {
              throw new Error(`node_bind_variable: '${field}' on '${node.name}' is mixed (multiple values); bind on a node with a single ${field} value.`);
            }
            if (variable && variable.resolvedType !== "COLOR") {
              throw new Error(`node_bind_variable: cannot bind a non-color variable ('${variable.name}', ${variable.resolvedType}) to ${field}; ${field} requires a COLOR variable.`);
            }
            const rawPaints = node[field];
            if (rawPaints.length === 0) {
              if (variable) {
                const bound = figma.variables.setBoundVariableForPaint(
                  { type: "SOLID", color: { r: 0, g: 0, b: 0 } },
                  "color",
                  variable
                );
                node[field] = [bound];
                results.push(`Bound ${field} to variable ${variable.name} (created solid paint)`);
              } else {
                results.push(`nothing to unbind in ${field}`);
              }
              continue;
            }
            const paints = JSON.parse(JSON.stringify(rawPaints));
            let modified = false;
            for (let i = 0; i < paints.length; i++) {
              if (paints[i].type === "SOLID") {
                paints[i] = figma.variables.setBoundVariableForPaint(paints[i], "color", variable);
                modified = true;
              }
            }
            if (modified) {
              node[field] = paints;
              results.push(variable ? `Bound ${field} to variable ${variable.name}` : `Unbound variable from ${field}`);
            } else {
              if (variable) {
                throw new Error(`node_bind_variable: '${node.name}' has a non-solid ${field} (image/gradient) and no SOLID paint to bind a color token to. Set a solid fill first, or unbind the existing paint.`);
              } else {
                results.push(`nothing to unbind in ${field}`);
              }
            }
            continue;
          }
          if (AUTOLAYOUT_FIELDS.has(field)) {
            if (!("layoutMode" in node)) {
              throw new Error(
                `node_bind_variable: cannot bind '${field}' on '${node.name}' \u2014 '${field}' is an auto-layout property that only exists on auto-layout frames, and a ${node.type} cannot have auto-layout. Bind '${field}' on an auto-layout frame instead.`
              );
            }
            if (node.layoutMode === "NONE") {
              throw new Error(
                `node_bind_variable: cannot bind '${field}' on '${node.name}' \u2014 auto-layout is off (layoutMode is NONE). Turn it on first with node_set_auto_layout (layoutMode HORIZONTAL or VERTICAL), then bind '${field}'.`
              );
            }
          }
          node.setBoundVariable(field, variable);
          results.push(variable ? `Bound ${field} to variable ${variable.name}` : `Unbound variable from ${field}`);
        } catch (e) {
          if ((_a = e == null ? void 0 : e.message) == null ? void 0 : _a.startsWith("node_bind_variable:")) throw e;
          throw new Error(`Failed to set bound variable for ${field}: ${describeError2(e)}`);
        }
      }
    }
    return { success: true, name: node.name, message: results.join("; ") };
  }
  async function handleVariableRequest(params) {
    const { action } = params || {};
    if (!action) {
      throw new Error("Missing action parameter");
    }
    switch (action) {
      case "CREATE_COLLECTION": {
        const { name, modeName } = params;
        if (!name) throw new Error("Missing name for collection");
        assertNonEmptyExplicitName(
          modeName,
          "modeName",
          "variable_manage CREATE_COLLECTION",
          "Omit modeName to keep the collection's default mode name."
        );
        const collection = figma.variables.createVariableCollection(name);
        if (modeName) {
          collection.renameMode(collection.modes[0].modeId, modeName);
        }
        return {
          id: collection.id,
          name: collection.name,
          defaultModeId: collection.defaultModeId,
          modes: collection.modes
        };
      }
      case "CREATE_VARIABLE": {
        const { collectionId, collectionName, name, type, value, scopes } = params;
        if (!collectionId || !name || !type) throw new Error("Missing required parameters for variable creation");
        if (scopes === void 0) {
          throw REFUSALS.VARIABLE_SCOPES_MISSING();
        }
        if (!collectionName) {
          throw REFUSALS.COLLECTION_NAME_MISSING();
        }
        let resolvedType;
        if (type === "FLOAT") resolvedType = "FLOAT";
        else if (type === "COLOR") resolvedType = "COLOR";
        else if (type === "STRING") resolvedType = "STRING";
        else if (type === "BOOLEAN") resolvedType = "BOOLEAN";
        else throw new Error(`Invalid variable type: ${type}`);
        const collection = await figma.variables.getVariableCollectionByIdAsync(collectionId);
        if (!collection) {
          throw new Error(`Collection not found: ${collectionId}`);
        }
        if (collection.name !== collectionName) {
          throw REFUSALS.COLLECTION_NAME_MISMATCH(collection.name, collectionName);
        }
        const variable = figma.variables.createVariable(name, collection, resolvedType);
        try {
          if (scopes !== void 0) {
            variable.scopes = scopes;
          }
          if (value !== void 0) {
            const defaultModeId = collection.defaultModeId;
            let parsedValue = value;
            if (resolvedType === "COLOR" && typeof value === "object") {
              parsedValue = {
                r: value.r || 0,
                g: value.g || 0,
                b: value.b || 0,
                a: value.a !== void 0 ? value.a : 1
              };
            }
            variable.setValueForMode(defaultModeId, parsedValue);
          }
        } catch (e) {
          try {
            variable.remove();
          } catch (e2) {
          }
          throw e;
        }
        return {
          id: variable.id,
          name: variable.name,
          key: variable.key,
          type: variable.resolvedType
        };
      }
      case "ADD_MODE": {
        const { collectionId, modeName } = params;
        if (!collectionId) throw new Error("Missing collectionId for ADD_MODE");
        assertNonEmptyExplicitName(
          modeName,
          "modeName",
          "variable_manage ADD_MODE",
          "modeName is required to create a new mode."
        );
        const collection = await figma.variables.getVariableCollectionByIdAsync(collectionId);
        if (!collection) throw new Error(`Collection not found: ${collectionId}`);
        if (collection.remote) {
          throw new Error(`Operation Denied: '${collection.name}' is a remote library asset (style/variable/component) and is read-only in this file. Edit it in its source library.`);
        }
        const existing = collection.modes.find((m) => m.name === modeName);
        if (existing) {
          return { modeId: existing.modeId, created: false, modes: collection.modes };
        }
        const modeId = collection.addMode(modeName);
        return { modeId, created: true, modes: collection.modes };
      }
      case "UPDATE_VARIABLE": {
        const { variableId, name, value, modeId, description, currentVariableName, scopes } = params;
        if (!variableId) throw new Error("Missing variableId for update");
        assertNonEmptyExplicitName(
          name,
          "name",
          "variable_manage UPDATE_VARIABLE",
          "Omit name to leave the variable's name unchanged."
        );
        if (!currentVariableName) {
          throw REFUSALS.VARIABLE_NAME_MISSING();
        }
        const variable = await figma.variables.getVariableByIdAsync(variableId);
        if (!variable) throw new Error(`Variable ${variableId} not found`);
        if (variable.name !== currentVariableName) {
          throw REFUSALS.VARIABLE_NAME_MISMATCH(variable.name, currentVariableName);
        }
        if (variable.remote) {
          throw new Error(`Operation Denied: '${variable.name}' is a remote library asset (style/variable/component) and is read-only in this file. Edit it in its source library.`);
        }
        if (value !== void 0) {
          if (!modeId) throw new Error("Missing modeId for setting variable value");
          const collection = await figma.variables.getVariableCollectionByIdAsync(variable.variableCollectionId);
          if (!collection) {
            throw new Error(`Collection not found for variable: ${variable.variableCollectionId}`);
          }
          const isValidMode = collection.modes.some((m) => m.modeId === modeId);
          if (!isValidMode) {
            throw new Error(`Invalid modeId: "${modeId}" is not a valid mode in collection "${collection.name}"`);
          }
          if (typeof value === "object" && value !== null && value.type === "VARIABLE_ALIAS") {
            const aliasTarget = await figma.variables.getVariableByIdAsync(value.id);
            if (!aliasTarget) {
              throw new Error(`Alias target variable not found: "${value.id}". Read a valid variable ID with variable_list and pass it back verbatim.`);
            }
          }
        }
        const before = { name: variable.name, description: variable.description };
        const applied = [];
        try {
          if (name) {
            variable.name = name;
            applied.push(`name (was "${before.name}")`);
          }
          if (description !== void 0) {
            variable.description = description;
            applied.push("description");
          }
          if (scopes !== void 0) {
            variable.scopes = scopes;
            applied.push("scopes");
          }
          if (value !== void 0) {
            if (typeof value === "object" && value.type === "VARIABLE_ALIAS") {
              variable.setValueForMode(modeId, {
                type: "VARIABLE_ALIAS",
                id: value.id
              });
            } else {
              let parsedValue = value;
              if (variable.resolvedType === "COLOR" && typeof value === "object" && value !== null) {
                parsedValue = {
                  r: value.r || 0,
                  g: value.g || 0,
                  b: value.b || 0,
                  a: value.a !== void 0 ? value.a : 1
                };
              }
              variable.setValueForMode(modeId, parsedValue);
            }
          }
        } catch (e) {
          if (applied.length > 0) {
            throw withPartialDisclosure(e, `the variable's ${applied.join(", ")} had already been updated when the failure occurred.`, before);
          }
          throw e;
        }
        return {
          success: true,
          id: variable.id,
          name: variable.name,
          key: variable.key,
          type: variable.resolvedType,
          description: variable.description,
          updatedValue: value !== void 0
        };
      }
      default:
        throw new Error(`Unknown variable action: ${action}`);
    }
  }

  // plugin/handlers/styleHandlers.ts
  async function createStyle(params) {
    const { type, name, description, properties, styleId, currentStyleName, bindVariables } = params;
    if (!type) {
      throw new Error("Missing required parameter: type is required.");
    }
    if (name === "") {
      const recovery = styleId === void 0 ? "Supply a non-empty name for the new style." : "Omit name to leave the style's name unchanged.";
      throw new Error(`Style name must not be empty. ${recovery}`);
    }
    if (styleId !== void 0) {
      if (!currentStyleName) {
        throw REFUSALS.STYLE_NAME_MISSING();
      }
    } else {
      if (!name) {
        throw new Error("Missing required parameter: name is required to create a style.");
      }
    }
    const resolvedVariables = {};
    if (bindVariables && typeof bindVariables === "object") {
      const entries = Object.entries(bindVariables);
      for (const [field, variableId] of entries) {
        if (variableId !== null) {
          const variable = await figma.variables.getVariableByIdAsync(variableId);
          if (!variable) {
            throw new Error(`Variable with ID "${variableId}" not found (for field "${field}").`);
          }
          resolvedVariables[field] = variable;
        } else {
          resolvedVariables[field] = null;
        }
      }
    }
    let style = null;
    if (styleId !== void 0) {
      style = await figma.getStyleByIdAsync(styleId);
      if (!style) {
        throw new Error(`Style with ID ${styleId} not found.`);
      }
      if (style.name !== currentStyleName) {
        throw REFUSALS.STYLE_NAME_MISMATCH(style.name, currentStyleName);
      }
      if (style.type !== type.toUpperCase()) {
        throw new Error(`Style parameter type ${type} does not match retrieved style type ${style.type}`);
      }
      if (style.remote) {
        throw new Error(`Operation Denied: '${style.name}' is a remote library asset (style/variable/component) and is read-only in this file. Edit it in its source library.`);
      }
    }
    if (style && type.toUpperCase() === "PAINT" && bindVariables && typeof bindVariables === "object" && Object.keys(bindVariables).length > 0) {
      const effectivePaints = properties && properties.paints !== void 0 ? properties.paints : style.paints;
      if (!effectivePaints || effectivePaints.length === 0) {
        throw new Error("Cannot bind/unbind variables on a paint style with no paints. Set paints first via properties.");
      }
    }
    if (type.toUpperCase() === "TEXT" && properties && style) {
      await figma.loadFontAsync(properties.fontName ? properties.fontName : style.fontName);
    }
    let isNew = false;
    if (!style) {
      isNew = true;
      switch (type.toUpperCase()) {
        case "TEXT":
          style = figma.createTextStyle();
          break;
        case "PAINT":
          style = figma.createPaintStyle();
          break;
        case "EFFECT":
          style = figma.createEffectStyle();
          break;
        case "GRID":
          style = figma.createGridStyle();
          break;
        default:
          throw new Error(`Unsupported style type: ${type}`);
      }
    }
    const before = isNew ? {} : { name: style.name, description: style.description };
    const applied = [];
    try {
      if (isNew && type.toUpperCase() === "TEXT" && properties) {
        await figma.loadFontAsync(properties.fontName ? properties.fontName : style.fontName);
      }
      if (isNew) {
        style.name = name;
      } else if (name !== void 0) {
        style.name = name;
        applied.push(`name (was "${before.name}")`);
      }
      if (description !== void 0) {
        style.description = description;
        applied.push("description");
      }
      if (properties) {
        switch (type.toUpperCase()) {
          case "TEXT": {
            const s = style;
            if (properties.fontName) {
              s.fontName = properties.fontName;
              applied.push("fontName");
            }
            if (properties.fontSize) {
              s.fontSize = properties.fontSize;
              applied.push("fontSize");
            }
            if (properties.lineHeight) {
              s.lineHeight = properties.lineHeight;
              applied.push("lineHeight");
            }
            if (properties.letterSpacing) {
              s.letterSpacing = properties.letterSpacing;
              applied.push("letterSpacing");
            }
            if (properties.paragraphIndent) {
              s.paragraphIndent = properties.paragraphIndent;
              applied.push("paragraphIndent");
            }
            if (properties.paragraphSpacing) {
              s.paragraphSpacing = properties.paragraphSpacing;
              applied.push("paragraphSpacing");
            }
            if (properties.textCase) {
              s.textCase = properties.textCase;
              applied.push("textCase");
            }
            if (properties.textDecoration) {
              s.textDecoration = properties.textDecoration;
              applied.push("textDecoration");
            }
            break;
          }
          case "PAINT": {
            const s = style;
            if (properties.paints) {
              s.paints = properties.paints;
              applied.push("paints");
            }
            break;
          }
          case "EFFECT": {
            const s = style;
            if (properties.effects) {
              s.effects = normalizeEffects(properties.effects);
              applied.push("effects");
            }
            break;
          }
          case "GRID": {
            const s = style;
            if (properties.layoutGrids) {
              s.layoutGrids = properties.layoutGrids;
              applied.push("layoutGrids");
            }
            break;
          }
        }
      }
      const bindingEntries = Object.entries(resolvedVariables);
      if (bindingEntries.length > 0) {
        if (type.toUpperCase() === "PAINT") {
          const paintStyle = style;
          const paints = [...paintStyle.paints];
          if (paints.length === 0) {
            throw new Error("Cannot bind/unbind variables on a paint style with no paints. Set paints first via properties.");
          }
          for (const [field, variable] of bindingEntries) {
            paints[0] = figma.variables.setBoundVariableForPaint(paints[0], field, variable);
          }
          paintStyle.paints = paints;
          applied.push("variable bindings");
        } else {
          for (const [field, variable] of bindingEntries) {
            style.setBoundVariable(field, variable);
            applied.push(`variable binding "${field}"`);
          }
        }
      }
    } catch (e) {
      if (isNew) {
        try {
          style.remove();
        } catch (e2) {
        }
        throw e;
      }
      if (applied.length > 0) {
        throw withPartialDisclosure(e, `the style's ${applied.join(", ")} had already been updated when the failure occurred.`, before);
      }
      throw e;
    }
    return {
      id: style.id,
      name: style.name,
      type: style.type
    };
  }
  async function applyStyle(params) {
    const { nodeId, styleId, styleType } = params;
    if (!nodeId || !styleId || !styleType) {
      throw new Error("Missing required parameters: nodeId, styleId, and styleType are required.");
    }
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) {
      throw new Error(`Node with ID ${nodeId} not found.`);
    }
    switch (styleType.toUpperCase()) {
      case "TEXT":
        if (node.type !== "TEXT") throw new Error("Target node must be a Text node to apply specific text styles.");
        await node.setTextStyleIdAsync(styleId);
        break;
      case "FILL":
        if (!("fillStyleId" in node)) throw new Error("Target node does not support fill styles.");
        await node.setFillStyleIdAsync(styleId);
        break;
      case "STROKE":
        if (!("strokeStyleId" in node)) throw new Error("Target node does not support stroke styles.");
        await node.setStrokeStyleIdAsync(styleId);
        break;
      case "EFFECT":
        if (!("effectStyleId" in node)) throw new Error("Target node does not support effect styles.");
        await node.setEffectStyleIdAsync(styleId);
        break;
      case "GRID":
        if (!("gridStyleId" in node)) throw new Error("Target node does not support grid styles.");
        await node.setGridStyleIdAsync(styleId);
        break;
      default:
        throw new Error(`Unsupported style type target: ${styleType}`);
    }
    return {
      success: true,
      message: `Style ${styleId} applied to node ${nodeId}`
    };
  }
  async function deleteStyle(params) {
    const { styleId, styleName } = params || {};
    if (!styleId) {
      throw new Error("Missing styleId parameter");
    }
    const style = await figma.getStyleByIdAsync(styleId);
    if (!style) {
      throw new Error(`Style with ID ${styleId} not found.`);
    }
    if (!styleName || style.name !== styleName) {
      throw new Error("Operation Denied: styleName does not match name of styleId. Refresh context & recheck to ensure correct styleId is passed in.");
    }
    if (style.remote) {
      throw new Error(`Operation Denied: '${style.name}' is a remote library asset (style/variable/component) and is read-only in this file. Edit it in its source library.`);
    }
    style.remove();
    return {
      success: true,
      message: `Style ${styleId} ("${styleName}") successfully deleted.`
    };
  }

  // plugin/handlers/vectorHandlers.ts
  async function createNodeFromSvg(params) {
    const { parentId, svg, name, x = 0, y = 0, coordinateSpace = "parent" } = params || {};
    if (!svg) {
      throw new Error("Missing required parameter: svg string.");
    }
    assertNonEmptyExplicitName(
      name,
      "name",
      "create_svg",
      "Omit name to use the default name."
    );
    const parentNode = await resolveAppendableParent(parentId, "create_svg");
    let svgX = x;
    let svgY = y;
    if (coordinateSpace === "canvas") {
      const offset = await getAbsoluteOffset(parentNode);
      svgX = x - offset.x;
      svgY = y - offset.y;
    }
    const node = figma.createNodeFromSvg(svg);
    try {
      parentNode.appendChild(node);
      if (name !== void 0) {
        node.name = name;
      }
      node.x = svgX;
      node.y = svgY;
      const result = {
        id: node.id,
        name: node.name,
        type: node.type,
        // D11: report where the node actually landed, so the caller can
        // confirm containment from the response instead of re-reading.
        parentId: node.parent ? node.parent.id : void 0
      };
      return result;
    } catch (error) {
      rethrowAfterCreatorCleanup(error, node, "create_svg", parentId);
    }
  }

  // plugin/handlers/connectHandlers.ts
  async function getConnectPayload(pageLoads = createPageLoadCoordinator()) {
    try {
      const state2 = getPluginState();
      const basePayload = {
        allowEditNode: state2.allowEditNode,
        allowEditVariable: state2.allowEditVariable,
        allowEditStyle: state2.allowEditStyle,
        editableScopeType: state2.allowEditNode || "readonly",
        documentId: figma.root.id,
        documentName: figma.root.name
      };
      if (!state2.allowEditNode) {
        const pages = figma.root.children.map((page) => ({
          pageId: page.id,
          pageName: page.name
        }));
        return Object.assign({}, basePayload, {
          pageCount: figma.root.children.length,
          pages
        });
      }
      if (state2.scopeRootId) {
        const scopeNode = await figma.getNodeByIdAsync(state2.scopeRootId);
        if (!scopeNode) {
          return {
            errorCode: "SCOPE_DELETED",
            errorMessage: "The node previously set as the editable scope no longer exists. Disconnect the plugin and select a new editable scope via the 'Link to Selection' field."
          };
        }
        if (state2.allowEditNode === "page") {
          const loaded = await pageLoads.load(scopeNode);
          if (!loaded.ok) {
            return toConnectPayloadError(loaded.error);
          }
          const children = ("children" in scopeNode ? scopeNode.children : []).map((child) => ({
            id: child.id,
            name: child.name,
            type: child.type
          }));
          return Object.assign({}, basePayload, {
            pageCount: figma.root.children.length,
            pages: [{
              pageId: scopeNode.id,
              pageName: scopeNode.name,
              descendantCount: countDescendants(scopeNode),
              children
            }]
          });
        } else if (state2.allowEditNode === "node") {
          let children = [];
          if ("children" in scopeNode) {
            children = scopeNode.children.map((child) => ({
              id: child.id,
              name: child.name,
              type: child.type
            }));
          }
          return Object.assign({}, basePayload, {
            node: {
              nodeId: scopeNode.id,
              nodeName: scopeNode.name,
              type: scopeNode.type,
              path: buildPathArray(scopeNode),
              descendantCount: countDescendants(scopeNode),
              children
            }
          });
        }
      }
      return {
        errorCode: "SCOPE_INVALID",
        errorMessage: "The plugin reported an unrecognized editable scope state. Disconnect and reconnect the plugin to reset its scope."
      };
    } catch (e) {
      return {
        errorCode: UNKNOWN_ERROR,
        errorMessage: `An unexpected error occurred while joining the channel: ${e.message || String(e)}.`
      };
    }
  }

  // plugin/handlers/officialCompatHandlers.ts
  async function resolveTargetNodes(params, pageLoads) {
    const ids = [];
    const pushId = (id) => {
      if (typeof id !== "string") return;
      const trimmed = id.trim();
      if (trimmed.length > 0 && ids.indexOf(trimmed) === -1) ids.push(trimmed);
    };
    pushId(params == null ? void 0 : params.nodeId);
    if (Array.isArray(params == null ? void 0 : params.nodeIds)) {
      for (const id of params.nodeIds) pushId(id);
    }
    if (ids.length === 0 && figma.currentPage) {
      ids.push(figma.currentPage.id);
    }
    const nodes = [];
    const missingNodeIds = [];
    const pageFailedNodes = [];
    for (const id of ids) {
      let node;
      try {
        node = await figma.getNodeByIdAsync(id);
      } catch (e) {
        missingNodeIds.push(id);
        continue;
      }
      if (!node) {
        missingNodeIds.push(id);
        continue;
      }
      const containingPage = getContainingPageNode(node);
      if (containingPage) {
        const loaded = await pageLoads.load(containingPage);
        if (!loaded.ok) {
          pageFailedNodes.push({ nodeId: id, pageId: containingPage.id, error: loaded.error });
          continue;
        }
      }
      nodes.push(node);
    }
    return { nodes, missingNodeIds, pageFailedNodes };
  }
  function roundNumber(value, digits = 3) {
    if (typeof value !== "number" || !isFinite(value)) return value;
    const factor = Math.pow(10, digits);
    return Math.round(value * factor) / factor;
  }
  function resolveValueForMode(variable, modeId, variableCache, seen) {
    const valuesByMode = variable.valuesByMode && typeof variable.valuesByMode === "object" ? variable.valuesByMode : {};
    const raw = valuesByMode[modeId];
    if (raw === void 0) return Promise.resolve(void 0);
    if (raw && typeof raw === "object" && raw.type === "VARIABLE_ALIAS" && typeof raw.id === "string") {
      if (seen.has(raw.id)) return Promise.resolve({ type: "VARIABLE_ALIAS", id: raw.id });
      let pending = variableCache.get(raw.id);
      if (!pending) {
        pending = figma.variables.getVariableByIdAsync(raw.id).catch(() => null);
        variableCache.set(raw.id, pending);
      }
      return pending.then((target) => {
        if (!target) return { type: "VARIABLE_ALIAS", id: raw.id };
        const nextSeen = new Set(seen);
        nextSeen.add(raw.id);
        const targetModes = target.valuesByMode && typeof target.valuesByMode === "object" ? target.valuesByMode : {};
        const aliasMode = modeId in targetModes ? modeId : Object.keys(targetModes)[0];
        return resolveValueForMode(target, aliasMode, variableCache, nextSeen).then((resolved) => ({
          type: "VARIABLE_ALIAS",
          id: raw.id,
          name: target.name,
          resolved: resolved === void 0 ? null : resolved
        }));
      });
    }
    return Promise.resolve(raw);
  }
  function collectNodeVariableRefs(node, refs) {
    const push = (variableId, binding) => {
      if (!variableId || typeof variableId !== "string") return;
      const list = refs.get(variableId) || [];
      list.push(binding);
      refs.set(variableId, list);
    };
    const visitBinding = (binding, field) => {
      if (!binding) return;
      if (Array.isArray(binding)) {
        binding.forEach((item, index) => {
          if (item && typeof item === "object" && typeof item.id === "string") {
            push(item.id, { field, index });
          }
        });
        return;
      }
      if (typeof binding === "object" && typeof binding.id === "string") {
        push(binding.id, { field });
      }
    };
    const bound = node.boundVariables;
    if (!bound || typeof bound !== "object") return;
    for (const key of Object.keys(bound)) {
      if (key === "componentProperties" && bound[key] && typeof bound[key] === "object") {
        for (const propName of Object.keys(bound[key])) {
          visitBinding(bound[key][propName], `componentProperties.${propName}`);
        }
        continue;
      }
      visitBinding(bound[key], key);
    }
  }
  async function getVariableDefs(params) {
    var _a, _b;
    const pageLoads = createPageLoadCoordinator();
    const targets = await resolveTargetNodes(params, pageLoads);
    const refs = /* @__PURE__ */ new Map();
    for (const node of targets.nodes) {
      if (node.type === "PAGE" || node.type === "DOCUMENT") continue;
      try {
        collectNodeVariableRefs(node, refs);
      } catch (e) {
      }
    }
    const variableCache = /* @__PURE__ */ new Map();
    const loadVariable = (id) => {
      let pending = variableCache.get(id);
      if (!pending) {
        pending = figma.variables.getVariableByIdAsync(id).catch(() => null);
        variableCache.set(id, pending);
      }
      return pending;
    };
    const entries = [];
    const missingVariableIds = [];
    for (const [variableId, bindings] of refs.entries()) {
      const variable = await loadVariable(variableId);
      if (!variable) {
        missingVariableIds.push(variableId);
        continue;
      }
      let collection = null;
      try {
        collection = await figma.variables.getVariableCollectionByIdAsync(variable.variableCollectionId);
      } catch (e) {
      }
      const valuesByMode = variable.valuesByMode && typeof variable.valuesByMode === "object" ? variable.valuesByMode : {};
      const modes = [];
      for (const modeId of Object.keys(valuesByMode)) {
        const resolved = await resolveValueForMode(variable, modeId, variableCache, /* @__PURE__ */ new Set([variableId]));
        const modeName = collection && Array.isArray(collection.modes) ? (_b = (_a = collection.modes.find((m) => m.modeId === modeId)) == null ? void 0 : _a.name) != null ? _b : modeId : modeId;
        modes.push({
          modeId,
          modeName,
          raw: valuesByMode[modeId] === void 0 ? null : valuesByMode[modeId],
          resolved: resolved === void 0 ? null : resolved
        });
      }
      entries.push({
        id: variable.id,
        name: variable.name,
        key: variable.key,
        type: variable.resolvedType,
        description: variable.description,
        collectionId: variable.variableCollectionId,
        collectionName: collection ? collection.name : void 0,
        remote: variable.remote,
        scopes: variable.scopes,
        valuesByMode,
        modes,
        boundTo: bindings
      });
    }
    return {
      variables: entries,
      missingNodeIds: targets.missingNodeIds.length > 0 ? targets.missingNodeIds : void 0,
      missingVariableIds: missingVariableIds.length > 0 ? missingVariableIds : void 0,
      pageFailedNodes: targets.pageFailedNodes.length > 0 ? targets.pageFailedNodes : void 0,
      coverage: pageLoads.coverage()
    };
  }
  async function getScreenshot(params) {
    var _a, _b, _c;
    const pageLoads = createPageLoadCoordinator();
    const targets = await resolveTargetNodes(params, pageLoads);
    if (targets.nodes.length === 0) {
      if ((_a = targets.pageFailedNodes[0]) == null ? void 0 : _a.error) throw targets.pageFailedNodes[0].error;
      throw new Error(`Node not found with ID: ${(_c = (_b = targets.missingNodeIds[0]) != null ? _b : params == null ? void 0 : params.nodeId) != null ? _c : ""}`);
    }
    const node = targets.nodes[0];
    if (!("exportAsync" in node)) {
      throw new Error(`Node does not support exporting: ${node.id}`);
    }
    const rawScale = typeof (params == null ? void 0 : params.scale) === "number" ? params.scale : 1;
    const scale = Math.max(0.1, Math.min(4, rawScale));
    const bytes = await node.exportAsync({
      format: "PNG",
      constraint: { type: "SCALE", value: scale }
    });
    const width = node.width;
    const height = node.height;
    return {
      nodeId: node.id,
      nodeName: node.name,
      nodeType: node.type,
      format: "PNG",
      scale,
      mimeType: "image/png",
      width: typeof width === "number" ? Math.round(width * scale) : void 0,
      height: typeof height === "number" ? Math.round(height * scale) : void 0,
      imageData: customBase64Encode(bytes),
      missingNodeIds: targets.missingNodeIds.length > 0 ? targets.missingNodeIds : void 0,
      coverage: pageLoads.coverage()
    };
  }
  async function getMetadata(params) {
    const pageLoads = createPageLoadCoordinator();
    const targets = await resolveTargetNodes(params, pageLoads);
    const maxDepth = typeof (params == null ? void 0 : params.maxDepth) === "number" && params.maxDepth >= 0 ? Math.floor(params.maxDepth) : 1;
    const rawMaxNodes = typeof (params == null ? void 0 : params.maxNodes) === "number" && params.maxNodes >= 1 ? Math.floor(params.maxNodes) : 500;
    const maxNodes = Math.max(1, Math.min(5e4, rawMaxNodes));
    const budget = { visited: 0, truncated: false };
    const describeNode = (node, depth, includeChildren) => {
      var _a;
      const entry = {
        id: node.id,
        name: node.name,
        type: node.type,
        depth
      };
      if (node.type !== "PAGE" && node.type !== "DOCUMENT") {
        const bbox = node.absoluteBoundingBox;
        if (bbox && typeof bbox === "object") {
          entry.x = roundNumber(bbox.x);
          entry.y = roundNumber(bbox.y);
          entry.width = roundNumber(bbox.width);
          entry.height = roundNumber(bbox.height);
        } else {
          if (typeof node.x === "number") entry.x = roundNumber(node.x);
          if (typeof node.y === "number") entry.y = roundNumber(node.y);
          if (typeof node.width === "number") entry.width = roundNumber(node.width);
          if (typeof node.height === "number") entry.height = roundNumber(node.height);
        }
      }
      let children = [];
      try {
        if ("children" in node && Array.isArray(node.children)) {
          children = node.children;
        }
      } catch (e) {
      }
      if (children.length > 0) entry.childCount = children.length;
      if (!includeChildren) return entry;
      if (children.length > 0) {
        const outChildren = [];
        for (const child of children) {
          if (budget.visited >= maxNodes) {
            budget.truncated = true;
            entry.truncated = true;
            break;
          }
          budget.visited++;
          try {
            outChildren.push(describeNode(child, depth + 1, depth + 1 < maxDepth));
          } catch (error) {
            outChildren.push({ id: child.id, name: (_a = child.name) != null ? _a : "", type: child.type, error: describeError(error) });
          }
        }
        if (outChildren.length > 0) entry.children = outChildren;
      }
      return entry;
    };
    const nodes = [];
    for (const node of targets.nodes) {
      if (budget.visited >= maxNodes) {
        budget.truncated = true;
        break;
      }
      budget.visited++;
      const entry = describeNode(node, 0, maxDepth > 0);
      try {
        entry.path = buildPathArray(node);
        if (node.type !== "DOCUMENT" && maxDepth === 0) {
          entry.descendantCount = countDescendants(node);
        }
      } catch (e) {
      }
      nodes.push(entry);
    }
    return {
      nodes,
      truncated: budget.truncated || void 0,
      maxDepth,
      maxNodes,
      missingNodeIds: targets.missingNodeIds.length > 0 ? targets.missingNodeIds : void 0,
      pageFailedNodes: targets.pageFailedNodes.length > 0 ? targets.pageFailedNodes : void 0,
      coverage: pageLoads.coverage()
    };
  }

  // plugin/handlers/findNodesHandler.ts
  var DEFAULT_MAX_NODES2 = 5e3;
  var MAX_MAX_NODES2 = 5e4;
  var DEFAULT_LIMIT = 500;
  var MAX_LIMIT = 5e3;
  var YIELD_EVERY = 250;
  function toFiniteNumber(v) {
    return typeof v === "number" && isFinite(v) ? v : null;
  }
  function deepEqual(a, b) {
    if (a === b) return true;
    if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) < 1e-9;
    if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a)) {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) {
        if (!deepEqual(a[i], b[i])) return false;
      }
      return true;
    }
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length) return false;
    for (const k of aKeys) {
      if (!(k in b) || !deepEqual(a[k], b[k])) return false;
    }
    return true;
  }
  function stringInList(value, list, ignoreCase) {
    for (const item of list) {
      if (deepEqual(value, item)) return true;
      if (ignoreCase && typeof value === "string" && typeof item === "string" && value.toLowerCase() === item.toLowerCase()) {
        return true;
      }
    }
    return false;
  }
  function normalizeComparable(raw) {
    if (raw === figma.mixed || typeof raw === "symbol") return "mixed";
    return raw;
  }
  function readDotPath(node, path) {
    const parts = path.split(".");
    let cur = node;
    for (let i = 0; i < parts.length; i++) {
      if (cur === null || cur === void 0 || typeof cur !== "object") return { found: false, value: void 0 };
      try {
        if (!(parts[i] in cur)) return { found: false, value: void 0 };
        cur = cur[parts[i]];
      } catch (e) {
        return { found: false, value: void 0 };
      }
    }
    return { found: true, value: normalizeComparable(cur) };
  }
  function matchPredicate(node, pred) {
    const field = typeof pred.field === "string" ? pred.field.trim() : "";
    if (!field) return false;
    const op = String(pred.op || "eq").toLowerCase();
    const { found, value } = readDotPath(node, field);
    const expected = pred.value;
    const present = found && value !== null && value !== void 0;
    switch (op) {
      case "exists":
        if (expected === false || expected === "false") return !present;
        return present;
      case "missing":
        return !present;
      case "eq":
        return found && deepEqual(value, expected);
      case "ne":
        return !found || !deepEqual(value, expected);
      case "in": {
        if (!found) return false;
        const list = Array.isArray(expected) ? expected : [expected];
        return stringInList(value, list, true);
      }
      case "notin": {
        if (!found) return true;
        const list = Array.isArray(expected) ? expected : [expected];
        return !stringInList(value, list, true);
      }
      case "contains": {
        if (!found) return false;
        if (typeof value === "string") {
          return value.toLowerCase().includes(String(expected != null ? expected : "").toLowerCase());
        }
        if (Array.isArray(value)) {
          return value.some((item) => deepEqual(item, expected) || typeof item === "string" && typeof expected === "string" && item.toLowerCase().includes(expected.toLowerCase()));
        }
        return false;
      }
      case "regex": {
        if (!found || typeof value !== "string") return false;
        try {
          return new RegExp(String(expected != null ? expected : "")).test(value);
        } catch (e) {
          return false;
        }
      }
      case "gt":
      case "gte":
      case "lt":
      case "lte": {
        if (!found) return false;
        const a = toFiniteNumber(value);
        const b = toFiniteNumber(typeof expected === "string" && expected.trim() !== "" ? Number(expected) : expected);
        if (a === null || b === null) return false;
        if (op === "gt") return a > b;
        if (op === "gte") return a >= b;
        if (op === "lt") return a < b;
        return a <= b;
      }
      default:
        return false;
    }
  }
  function readSelectedProperties(node, properties) {
    const out = {};
    for (const prop of properties) {
      if (prop === "id" || prop === "name" || prop === "type" || prop === "children") continue;
      const { found, value } = readDotPath(node, prop);
      if (found) out[prop] = value;
    }
    return Object.keys(out).length > 0 ? out : void 0;
  }
  function roundNumber2(value) {
    if (typeof value !== "number" || !isFinite(value)) return value;
    return Math.round(value * 1e3) / 1e3;
  }
  function readBBox(node) {
    if (node.type === "PAGE" || node.type === "DOCUMENT") return void 0;
    const bbox = node.absoluteBoundingBox;
    if (bbox && typeof bbox === "object") {
      return { x: roundNumber2(bbox.x), y: roundNumber2(bbox.y), width: roundNumber2(bbox.width), height: roundNumber2(bbox.height) };
    }
    return void 0;
  }
  function readChildren(node) {
    try {
      if ("children" in node && Array.isArray(node.children)) return node.children;
    } catch (e) {
    }
    return [];
  }
  function parseFilter(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
    const entries = [];
    for (const key of Object.keys(raw)) {
      const values = raw[key];
      if (!Array.isArray(values) || values.length === 0) continue;
      entries.push({ key, values: values.filter((v) => v !== null && v !== void 0).map((v) => String(v)) });
    }
    return entries.filter((e) => e.values.length > 0);
  }
  function matchesFilter(node, entries) {
    for (const entry of entries) {
      if (entry.key === "type") {
        if (entry.values.indexOf(node.type) === -1) return false;
        continue;
      }
      if (entry.key === "layoutMode") {
        const layoutMode = node.layoutMode || "NONE";
        if (entry.values.indexOf(layoutMode) === -1) return false;
        continue;
      }
      const { found, value } = readDotPath(node, entry.key);
      if (!found || value === null || value === void 0) return false;
      const text = typeof value === "string" ? value : String(value);
      const hit = entry.values.some((v) => text === v || typeof value === "string" && value.toLowerCase() === v.toLowerCase() || typeof value === "number" && v !== "" && isFinite(Number(v)) && Math.abs(value - Number(v)) < 1e-9);
      if (!hit) return false;
    }
    return true;
  }
  async function findNodes(params, pageLoads = createPageLoadCoordinator()) {
    const requestedIds = [];
    const pushId = (id) => {
      if (typeof id !== "string") return;
      const trimmed = id.trim();
      if (trimmed.length > 0 && requestedIds.indexOf(trimmed) === -1) requestedIds.push(trimmed);
    };
    pushId(params == null ? void 0 : params.nodeId);
    if (Array.isArray(params == null ? void 0 : params.nodeIds)) {
      for (const id of params.nodeIds) pushId(id);
    }
    if (requestedIds.length === 0 && figma.currentPage) {
      requestedIds.push(figma.currentPage.id);
    }
    const predicates = Array.isArray(params == null ? void 0 : params.predicates) ? params.predicates.filter((p) => p && typeof p === "object" && typeof p.field === "string") : [];
    const anyMatch = (params == null ? void 0 : params.matchAll) === false || (params == null ? void 0 : params.match) === "any";
    const filterTypes = Array.isArray(params == null ? void 0 : params.types) ? params.types.filter((t) => typeof t === "string") : [];
    const filterEntries = parseFilter(params == null ? void 0 : params.filter);
    const maxDepth = typeof (params == null ? void 0 : params.maxDepth) === "number" && params.maxDepth >= 0 ? Math.floor(params.maxDepth) : void 0;
    const rawMaxNodes = typeof (params == null ? void 0 : params.maxNodes) === "number" && params.maxNodes >= 1 ? Math.floor(params.maxNodes) : DEFAULT_MAX_NODES2;
    const maxNodes = Math.max(1, Math.min(MAX_MAX_NODES2, rawMaxNodes));
    const rawLimit = typeof (params == null ? void 0 : params.limit) === "number" && params.limit >= 1 ? Math.floor(params.limit) : DEFAULT_LIMIT;
    const limit = Math.max(1, Math.min(MAX_LIMIT, rawLimit));
    const offset = typeof (params == null ? void 0 : params.offset) === "number" && params.offset >= 0 ? Math.floor(params.offset) : 0;
    const properties = Array.isArray(params == null ? void 0 : params.properties) ? params.properties.filter((p) => typeof p === "string" && p.trim().length > 0) : [];
    const includeSelf = (params == null ? void 0 : params.includeSelf) === true;
    const budget = { visited: 0, matched: 0, truncated: false };
    const matches = [];
    const missingNodeIds = [];
    const pageFailedNodes = [];
    const matchesPredicates = (node) => {
      if (predicates.length === 0) return true;
      if (anyMatch) {
        for (const pred of predicates) {
          if (matchPredicate(node, pred)) return true;
        }
        return false;
      }
      for (const pred of predicates) {
        if (!matchPredicate(node, pred)) return false;
      }
      return true;
    };
    const consider = (node, depth) => {
      const typeOk = filterTypes.length === 0 || filterTypes.indexOf(node.type) !== -1;
      const filterOk = filterEntries.length === 0 || matchesFilter(node, filterEntries);
      const predicateOk = predicates.length === 0 ? depth > 0 || includeSelf : matchesPredicates(node);
      if (!typeOk || !filterOk || !predicateOk) return;
      budget.matched++;
      if (budget.matched <= offset || matches.length >= limit) return;
      const entry = {
        id: node.id,
        name: node.name,
        type: node.type,
        depth
      };
      try {
        entry.path = buildPathArray(node);
      } catch (e) {
      }
      const bbox = readBBox(node);
      if (bbox) entry.bbox = bbox;
      const props = properties.length > 0 ? readSelectedProperties(node, properties) : void 0;
      if (props) entry.properties = props;
      matches.push(entry);
    };
    const walkRoot = async (root, selfDepth) => {
      const stack = [];
      if (selfDepth !== null) {
        consider(root, selfDepth);
      }
      const startDepth = root.type === "PAGE" ? 1 : selfDepth === null ? 0 : 1;
      const children = readChildren(root);
      for (let i = children.length - 1; i >= 0; i--) {
        stack.push({ node: children[i], depth: startDepth });
      }
      let yieldedAt = budget.visited;
      while (stack.length > 0) {
        if (budget.visited >= maxNodes) {
          budget.truncated = true;
          break;
        }
        const item = stack.pop();
        budget.visited++;
        try {
          consider(item.node, item.depth);
        } catch (e) {
        }
        if (maxDepth === void 0 || item.depth < maxDepth) {
          const kids = readChildren(item.node);
          for (let i = kids.length - 1; i >= 0; i--) {
            stack.push({ node: kids[i], depth: item.depth + 1 });
          }
        }
        if (budget.visited - yieldedAt >= YIELD_EVERY) {
          yieldedAt = budget.visited;
          await yieldToEventLoop();
        }
      }
    };
    for (const id of requestedIds) {
      if (budget.truncated) break;
      let root;
      try {
        root = await figma.getNodeByIdAsync(id);
      } catch (e) {
        missingNodeIds.push(id);
        continue;
      }
      if (!root) {
        missingNodeIds.push(id);
        continue;
      }
      const containingPage = getContainingPageNode(root);
      if (containingPage) {
        const loaded = await pageLoads.load(containingPage);
        if (!loaded.ok) {
          pageFailedNodes.push({ nodeId: id, pageId: containingPage.id, error: loaded.error });
          continue;
        }
      }
      if (root.type === "DOCUMENT") {
        for (const page of root.children || []) {
          if (budget.truncated) break;
          const loaded = await pageLoads.load(page);
          if (!loaded.ok) {
            pageFailedNodes.push({ nodeId: page.id, pageId: page.id, error: loaded.error });
            continue;
          }
          await walkRoot(page, includeSelf ? 0 : null);
        }
      } else if (root.type === "PAGE") {
        await walkRoot(root, includeSelf ? 0 : null);
      } else {
        await walkRoot(root, 0);
      }
    }
    return {
      matches,
      totalMatches: budget.matched,
      returned: matches.length,
      offset,
      limit,
      maxDepth: maxDepth === void 0 ? null : maxDepth,
      maxNodes,
      visited: budget.visited,
      truncated: budget.truncated || void 0,
      missingNodeIds: missingNodeIds.length > 0 ? missingNodeIds : void 0,
      pageFailedNodes: pageFailedNodes.length > 0 ? pageFailedNodes : void 0,
      coverage: pageLoads.coverage()
    };
  }

  // plugin/handlers/nodeStateHandlers.ts
  async function setNodeVisibility(params) {
    const nodes = params && params.nodes;
    if (!nodes || !Array.isArray(nodes)) {
      throw new Error("Missing or invalid nodes parameter");
    }
    const results = [];
    let succeeded = 0;
    let failed = 0;
    for (let i = 0; i < nodes.length; i++) {
      const item = nodes[i] || {};
      const nodeId = typeof item.nodeId === "string" && item.nodeId.length > 0 ? item.nodeId : "unknown";
      if (nodeId === "unknown") {
        failed++;
        results.push({
          nodeId,
          status: "failed",
          success: false,
          error: "Missing nodeId in nodes entry"
        });
        if ((i + 1) % 25 === 0) {
          await yieldToEventLoop();
        }
        continue;
      }
      const wantsVisible = item.visible !== void 0;
      const wantsLocked = item.locked !== void 0;
      if (!wantsVisible && !wantsLocked) {
        failed++;
        results.push({
          nodeId,
          status: "failed",
          success: false,
          error: "Each item must specify at least one of visible or locked"
        });
        if ((i + 1) % 25 === 0) {
          await yieldToEventLoop();
        }
        continue;
      }
      try {
        const node = await figma.getNodeByIdAsync(nodeId);
        if (!node) {
          failed++;
          results.push({
            nodeId,
            status: "failed",
            success: false,
            error: `Node not found: ${nodeId}`
          });
        } else {
          let unsupportedError = "";
          if (wantsVisible && !("visible" in node)) {
            unsupportedError = `Node type ${node.type} does not support 'visible'`;
          } else if (wantsLocked && !("locked" in node)) {
            unsupportedError = `Node type ${node.type} does not support 'locked'`;
          }
          if (unsupportedError) {
            failed++;
            results.push({
              nodeId,
              nodeName: node.name,
              type: node.type,
              status: "failed",
              success: false,
              error: unsupportedError
            });
          } else {
            const anyNode = node;
            if (wantsVisible) anyNode.visible = !!item.visible;
            if (wantsLocked) anyNode.locked = !!item.locked;
            const row = {
              nodeId,
              nodeName: node.name,
              type: node.type,
              status: "success",
              success: true
            };
            if (wantsVisible) row.visible = anyNode.visible;
            if (wantsLocked) row.locked = anyNode.locked;
            results.push(row);
            succeeded++;
          }
        }
      } catch (error) {
        failed++;
        results.push({
          nodeId,
          status: "failed",
          success: false,
          error: describeError(error)
        });
      }
      if ((i + 1) % 25 === 0) {
        await yieldToEventLoop();
      }
    }
    return Object.assign(batchEnvelope(nodes.length, succeeded, failed, 0), {
      results
    });
  }

  // plugin/handlers/instanceManageHandlers.ts
  var VALID_ACTIONS = ["detach", "reset_overrides", "remove_overrides", "swap_component"];
  async function manageInstance(params) {
    const nodeId = params ? params.nodeId : void 0;
    const action = params ? params.action : void 0;
    if (typeof nodeId !== "string" || nodeId.length === 0) {
      throw new Error("missing nodeId parameter");
    }
    if (VALID_ACTIONS.indexOf(action) === -1) {
      throw new Error(`invalid action parameter: '${action}'. Use one of: ${VALID_ACTIONS.join(", ")}`);
    }
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) {
      throw new Error(`Node not found with ID: ${nodeId}`);
    }
    if (node.type !== "INSTANCE") {
      throw new Error(`Target node must be an INSTANCE, got ${node.type}`);
    }
    const instance = node;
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
          previousType: "INSTANCE"
        };
      }
      if (action === "reset_overrides") {
        if (typeof instance.resetOverrides !== "function") {
          throw new Error("resetOverrides is not available on this instance");
        }
        instance.resetOverrides();
        return {
          success: true,
          action,
          id: instance.id,
          name: instance.name,
          type: "INSTANCE"
        };
      }
      if (action === "remove_overrides") {
        if (typeof instance.removeOverrides !== "function") {
          throw new Error("removeOverrides is not available on this instance");
        }
        instance.removeOverrides();
        return {
          success: true,
          action,
          id: instance.id,
          name: instance.name,
          type: "INSTANCE"
        };
      }
      const mainComponentId = params ? params.mainComponentId : void 0;
      if (typeof mainComponentId !== "string" || mainComponentId.length === 0) {
        throw new Error("Missing mainComponentId parameter (required for swap_component)");
      }
      const component = await figma.getNodeByIdAsync(mainComponentId);
      if (!component) {
        throw new Error(`Main component not found with ID: ${mainComponentId}`);
      }
      if (component.type !== "COMPONENT") {
        throw new Error(`Target mainComponentId must reference a COMPONENT node, got ${component.type}. A COMPONENT_SET is not directly swappable; pass a component within the set instead.`);
      }
      instance.swapComponent(component);
      let main = null;
      try {
        main = await instance.getMainComponentAsync();
      } catch (e) {
        main = null;
      }
      return {
        success: true,
        action,
        id: instance.id,
        name: instance.name,
        type: "INSTANCE",
        mainComponentId: main ? main.id : mainComponentId,
        mainComponentName: main ? main.name : component.name
      };
    } catch (error) {
      throw new Error(`instance_manage ${action} failed: ${describeError(error)}`);
    }
  }

  // plugin/handlers/viewportHandlers.ts
  function round3(value) {
    return Math.round(value * 1e3) / 1e3;
  }
  function snapshotViewport() {
    const viewport = figma.viewport;
    const snapshot = {
      center: {
        x: round3(viewport.center.x),
        y: round3(viewport.center.y)
      },
      zoom: round3(viewport.zoom)
    };
    try {
      const bounds = viewport.bounds;
      if (bounds && typeof bounds === "object") {
        snapshot.bounds = {
          x: round3(bounds.x),
          y: round3(bounds.y),
          width: round3(bounds.width),
          height: round3(bounds.height)
        };
      }
    } catch (e) {
    }
    return snapshot;
  }
  async function getViewport(_params) {
    return Object.assign({ success: true }, snapshotViewport());
  }
  async function setViewport(params) {
    const { nodeId, nodeIds, center, zoom } = params || {};
    const hasNodeId = typeof nodeId === "string" && nodeId.trim().length > 0;
    const hasNodeIds = Array.isArray(nodeIds) && nodeIds.length > 0;
    const hasCenter = center !== void 0 && center !== null;
    const hasZoom = zoom !== void 0 && zoom !== null;
    if (!hasNodeId && !hasNodeIds && !hasCenter && !hasZoom) {
      throw new Error("Missing viewport target: provide nodeId/nodeIds or center/zoom");
    }
    let targetCenter = null;
    if (hasCenter) {
      if (typeof center !== "object" || Array.isArray(center) || typeof center.x !== "number" || !isFinite(center.x) || typeof center.y !== "number" || !isFinite(center.y)) {
        throw new Error("Invalid center: expected { x, y } numbers");
      }
      targetCenter = { x: center.x, y: center.y };
    }
    let targetZoom = null;
    if (hasZoom) {
      if (typeof zoom !== "number" || !isFinite(zoom) || zoom <= 0) {
        throw new Error("Invalid zoom value: must be a positive number");
      }
      if (zoom < 0.01 || zoom > 256) {
        throw new Error("Invalid zoom value: must be between 0.01 and 256");
      }
      targetZoom = zoom;
    }
    const requestedIds = [];
    const collectId = (raw) => {
      if (typeof raw !== "string") return;
      const id = raw.trim();
      if (id.length === 0 || requestedIds.indexOf(id) !== -1) return;
      requestedIds.push(id);
    };
    if (hasNodeId) collectId(nodeId);
    if (Array.isArray(nodeIds)) {
      for (const raw of nodeIds) collectId(raw);
    }
    const resolvedNodes = [];
    for (const id of requestedIds) {
      const node = await figma.getNodeByIdAsync(id);
      if (!node) {
        throw new Error(`Node not found with ID: ${id}`);
      }
      if (node.type === "PAGE" || node.type === "DOCUMENT") {
        throw new Error(`Cannot fit node type ${node.type} into view; provide scene nodes`);
      }
      resolvedNodes.push(node);
    }
    let fitNodeIds;
    if (resolvedNodes.length > 0) {
      const pages = [];
      for (const node of resolvedNodes) {
        const page = getContainingPageNode(node);
        if (page && !pages.some((p) => p.id === page.id)) pages.push(page);
      }
      if (pages.length > 1) {
        throw new Error("Cannot fit nodes from multiple pages in one viewport_set call; group nodeIds by page");
      }
      if (pages.length === 1 && pages[0].id !== figma.currentPage.id) {
        await figma.setCurrentPageAsync(pages[0]);
      }
      figma.viewport.scrollAndZoomIntoView(resolvedNodes);
      fitNodeIds = resolvedNodes.map((node) => node.id);
    }
    if (targetCenter) {
      figma.viewport.center = { x: targetCenter.x, y: targetCenter.y };
    }
    if (targetZoom !== null) {
      figma.viewport.zoom = targetZoom;
    }
    const result = Object.assign({ success: true }, snapshotViewport());
    if (fitNodeIds) {
      result.fitNodeIds = fitNodeIds;
    }
    return result;
  }

  // plugin/handlers/constraintHandlers.ts
  var CONSTRAINT_VALUES = ["MIN", "CENTER", "MAX", "STRETCH", "SCALE"];
  async function setNodeConstraints(params) {
    var _a, _b;
    const { nodeId, horizontal, vertical } = params || {};
    if (!nodeId) {
      throw new Error("Missing nodeId parameter");
    }
    if (horizontal === void 0 && vertical === void 0) {
      throw new Error("Missing constraint parameter: provide horizontal and/or vertical");
    }
    if (horizontal !== void 0 && CONSTRAINT_VALUES.indexOf(horizontal) === -1) {
      throw new Error("Invalid horizontal constraint value");
    }
    if (vertical !== void 0 && CONSTRAINT_VALUES.indexOf(vertical) === -1) {
      throw new Error("Invalid vertical constraint value");
    }
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) {
      throw new Error(`Node with ID ${nodeId} not found`);
    }
    const parent = node.parent;
    if (parent && "layoutMode" in parent && parent.layoutMode !== "NONE") {
      throw new Error(
        `Operation Denied: Node '${node.name}' is a direct child of an auto-layout frame; Figma ignores classic constraints there. Use layoutAlign/layoutGrow/layoutPositioning (or layoutPositioning: "ABSOLUTE") via node_set_auto_layout instead.`
      );
    }
    if (!("constraints" in node)) {
      throw new Error(
        `Node type ${node.type} does not support constraints (Group/BooleanOperation nodes constrain their children instead; target a child or frame layer).`
      );
    }
    const current = node.constraints || {};
    const next = {
      horizontal: (_a = horizontal != null ? horizontal : current.horizontal) != null ? _a : "MIN",
      vertical: (_b = vertical != null ? vertical : current.vertical) != null ? _b : "MIN"
    };
    node.constraints = next;
    return {
      success: true,
      id: node.id,
      name: node.name,
      type: node.type,
      constraints: node.constraints
    };
  }

  // plugin/handlers/selectionHandlers.ts
  function round32(value) {
    return Math.round(value * 1e3) / 1e3;
  }
  async function getSelection(_params) {
    const page = figma.currentPage;
    const selected = page.selection || [];
    const nodes = selected.map((node) => {
      const entry = { id: node.id, name: node.name, type: node.type };
      try {
        const bbox = node.absoluteBoundingBox;
        if (bbox && typeof bbox === "object") {
          entry.bbox = {
            x: round32(bbox.x),
            y: round32(bbox.y),
            width: round32(bbox.width),
            height: round32(bbox.height)
          };
        }
      } catch (e) {
      }
      return entry;
    });
    return {
      success: true,
      pageId: page.id,
      pageName: page.name,
      count: nodes.length,
      nodes
    };
  }

  // plugin/handlers/pageHandlers.ts
  function summarizePages(action, extra = {}) {
    return Object.assign({
      success: true,
      action,
      pageCount: figma.root.children.length,
      currentPageId: figma.currentPage.id,
      pages: figma.root.children.map((p) => ({ pageId: p.id, pageName: p.name }))
    }, extra);
  }
  async function managePage(params) {
    const { action, pageId, name, index } = params || {};
    const validActions = ["create", "rename", "delete", "move"];
    if (validActions.indexOf(action) === -1) {
      throw new Error(`Invalid action: expected one of ${validActions.join(", ")}`);
    }
    try {
      if (action === "create") {
        if (typeof name !== "string" || name.trim().length === 0) {
          throw new Error("Missing or empty page name (required for create)");
        }
        const page = figma.createPage();
        page.name = name;
        await figma.setCurrentPageAsync(page);
        return summarizePages(action, { pageId: page.id, pageName: page.name });
      }
      if (typeof pageId !== "string" || pageId.length === 0) {
        throw new Error(`Missing pageId parameter for action '${action}'`);
      }
      const target = figma.root.children.find((p) => p.id === pageId);
      if (!target) {
        throw new Error(`Page not found with ID: ${pageId}`);
      }
      if (action === "rename") {
        if (typeof name !== "string" || name.trim().length === 0) {
          throw new Error("Missing or empty page name (required for rename)");
        }
        target.name = name;
        return summarizePages(action, { pageId: target.id, pageName: target.name });
      }
      if (action === "delete") {
        if (figma.root.children.length <= 1) {
          throw new Error("Operation Denied: Cannot delete the last remaining page in the document.");
        }
        const deletedPageId = target.id;
        const deletedPageName = target.name;
        if (deletedPageId === figma.currentPage.id) {
          const idx = figma.root.children.indexOf(target);
          const fallback = figma.root.children[idx + 1] || figma.root.children[idx - 1];
          await figma.setCurrentPageAsync(fallback);
        }
        target.remove();
        return summarizePages(action, { deletedPageId, deletedPageName });
      }
      if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= figma.root.children.length) {
        throw new Error(`Invalid page index: expected an integer between 0 and ${figma.root.children.length - 1}`);
      }
      if (typeof figma.loadAllPagesAsync === "function") {
        await figma.loadAllPagesAsync();
      }
      const orderBefore = figma.root.children.map((p) => p.id).join(",");
      figma.root.insertChild(index, target);
      const actualIndex = figma.root.children.findIndex((p) => p.id === target.id);
      const orderAfter = figma.root.children.map((p) => p.id).join(",");
      if (orderAfter === orderBefore || actualIndex !== index) {
        throw new Error(`Figma did not apply the page reorder (expected index ${index}, landed at ${actualIndex}); page order was left unchanged.`);
      }
      return summarizePages(action, { pageId: target.id, pageName: target.name, pageIndex: actualIndex });
    } catch (error) {
      throw new Error(`page_manage ${action} failed: ${describeError(error)}`);
    }
  }

  // plugin/handlers/reorderHandler.ts
  async function reorderNode(params) {
    const { nodeId, position, index } = params || {};
    if (!nodeId) throw new Error("Missing nodeId parameter");
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) throw new Error(`Node not found with ID: ${nodeId}`);
    const parent = node.parent;
    if (!parent || !("children" in parent) || !("insertChild" in parent)) {
      throw new Error(`node_reorder: '${node.name}' has no parent container that supports ordering`);
    }
    const children = parent.children;
    const currentIndex = children.indexOf(node);
    if (currentIndex < 0) {
      throw new Error(`node_reorder: '${node.name}' is no longer a child of its parent`);
    }
    const lastIndex = children.length - 1;
    let targetIndex;
    if (position === "front") targetIndex = lastIndex;
    else if (position === "back") targetIndex = 0;
    else if (position === "forward") targetIndex = Math.min(lastIndex, currentIndex + 1);
    else if (position === "backward") targetIndex = Math.max(0, currentIndex - 1);
    else if (position === "index") {
      if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index > lastIndex) {
        throw new Error(`Invalid index: expected an integer between 0 and ${lastIndex}`);
      }
      targetIndex = index;
    } else {
      throw new Error(`Invalid position: expected one of front, back, forward, backward, index (got '${position}')`);
    }
    if (targetIndex === currentIndex) {
      return { success: true, id: node.id, name: node.name, type: node.type, parentId: parent.id, previousIndex: currentIndex, index: currentIndex, childCount: children.length, changed: false };
    }
    const insertIndex = targetIndex > currentIndex ? targetIndex + 1 : targetIndex;
    parent.insertChild(Math.min(insertIndex, children.length), node);
    const actualIndex = parent.children.indexOf(node);
    return {
      success: true,
      id: node.id,
      name: node.name,
      type: node.type,
      parentId: parent.id,
      previousIndex: currentIndex,
      index: actualIndex,
      childCount: parent.children.length,
      changed: actualIndex !== currentIndex
    };
  }

  // plugin/handlers/booleanHandler.ts
  async function booleanOp(params) {
    const { nodes, operation, name, parentId, index } = params || {};
    if (!Array.isArray(nodes) || nodes.length < 2) {
      throw new Error("At least 2 nodes are required for a boolean operation");
    }
    const ops = ["UNION", "SUBTRACT", "INTERSECT", "EXCLUDE"];
    const op = String(operation || "").toUpperCase();
    if (ops.indexOf(op) === -1) {
      throw new Error(`Invalid operation: expected one of ${ops.join(", ")}`);
    }
    const resolved = [];
    for (const item of nodes) {
      const id = typeof item === "string" ? item : item && item.nodeId;
      const node = await figma.getNodeByIdAsync(id);
      if (!node) throw new Error(`Node not found with ID: ${id}`);
      if (node.type === "PAGE" || node.type === "DOCUMENT") {
        throw new Error(`Cannot apply boolean operation to node type ${node.type}`);
      }
      resolved.push(node);
    }
    let parent;
    let insertIndex;
    if (parentId) {
      parent = await figma.getNodeByIdAsync(parentId);
      if (!parent) throw new Error(`Parent not found with ID: ${parentId}`);
      if (!("children" in parent) || !("insertChild" in parent)) {
        throw new Error(`Parent node cannot have children (type: ${parent.type})`);
      }
      insertIndex = typeof index === "number" ? index : parent.children.length;
    } else {
      parent = resolved[0].parent;
      if (!parent) throw new Error(`Node '${resolved[0].name}' has no parent to place the boolean result in`);
      for (const n of resolved) {
        if (n.parent !== parent) {
          throw new Error(`All nodes must share the same parent (node '${n.name}' does not); reparent them first with node_insert_child or pass parentId`);
        }
      }
      const indices = resolved.map((n) => parent.children.indexOf(n));
      insertIndex = Math.min(...indices);
    }
    let result;
    if (op === "UNION") result = figma.union(resolved, parent, insertIndex);
    else if (op === "SUBTRACT") result = figma.subtract(resolved, parent, insertIndex);
    else if (op === "INTERSECT") result = figma.intersect(resolved, parent, insertIndex);
    else result = figma.exclude(resolved, parent, insertIndex);
    if (typeof name === "string" && name.length > 0) result.name = name;
    return {
      id: result.id,
      name: result.name,
      type: result.type,
      operation: result.booleanOperation,
      parentId: result.parent ? result.parent.id : null,
      childCount: result.children.length
    };
  }

  // plugin/handlers/propertyHandlers.ts
  var BLEND_MODES = [
    "PASS_THROUGH",
    "NORMAL",
    "DARKEN",
    "MULTIPLY",
    "LINEAR_BURN",
    "COLOR_BURN",
    "LIGHTEN",
    "SCREEN",
    "LINEAR_DODGE",
    "COLOR_DODGE",
    "OVERLAY",
    "SOFT_LIGHT",
    "HARD_LIGHT",
    "DIFFERENCE",
    "EXCLUSION",
    "HUE",
    "SATURATION",
    "COLOR",
    "LUMINOSITY"
  ];
  async function setNodeProperties(params) {
    const { nodeId, opacity, blendMode, clipsContent, isMask, cornerSmoothing } = params || {};
    if (!nodeId) throw new Error("Missing nodeId parameter");
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) throw new Error(`Node with ID ${nodeId} not found`);
    const anyNode = node;
    if (opacity !== void 0) {
      if (typeof opacity !== "number" || !isFinite(opacity) || opacity < 0 || opacity > 1) {
        throw new Error("Invalid opacity: expected a number between 0 and 1");
      }
    }
    if (blendMode !== void 0 && BLEND_MODES.indexOf(blendMode) === -1) {
      throw new Error("Invalid blendMode value");
    }
    if (clipsContent !== void 0 && typeof clipsContent !== "boolean") {
      throw new Error("Invalid clipsContent: expected a boolean");
    }
    if (isMask !== void 0 && typeof isMask !== "boolean") {
      throw new Error("Invalid isMask: expected a boolean");
    }
    if (cornerSmoothing !== void 0) {
      if (typeof cornerSmoothing !== "number" || !isFinite(cornerSmoothing) || cornerSmoothing < 0 || cornerSmoothing > 1) {
        throw new Error("Invalid cornerSmoothing: expected a number between 0 and 1");
      }
    }
    if (opacity !== void 0 && !("opacity" in anyNode)) throw new Error(`Node type ${node.type} does not support 'opacity'`);
    if (blendMode !== void 0 && !("blendMode" in anyNode)) throw new Error(`Node type ${node.type} does not support 'blendMode'`);
    if (clipsContent !== void 0 && !("clipsContent" in anyNode)) throw new Error(`Node type ${node.type} does not support 'clipsContent'`);
    if (isMask !== void 0 && !("isMask" in anyNode)) throw new Error(`Node type ${node.type} does not support 'isMask'`);
    if (cornerSmoothing !== void 0 && !("cornerSmoothing" in anyNode)) throw new Error(`Node type ${node.type} does not support 'cornerSmoothing'`);
    const applied = [];
    if (opacity !== void 0) {
      anyNode.opacity = opacity;
      applied.push("opacity");
    }
    if (blendMode !== void 0) {
      anyNode.blendMode = blendMode;
      applied.push("blendMode");
    }
    if (clipsContent !== void 0) {
      anyNode.clipsContent = clipsContent;
      applied.push("clipsContent");
    }
    if (isMask !== void 0) {
      anyNode.isMask = isMask;
      applied.push("isMask");
    }
    if (cornerSmoothing !== void 0) {
      anyNode.cornerSmoothing = cornerSmoothing;
      applied.push("cornerSmoothing");
    }
    if (applied.length === 0) {
      throw new Error("Missing property: provide at least one of opacity, blendMode, clipsContent, isMask, cornerSmoothing");
    }
    const out = { success: true, id: node.id, name: node.name, type: node.type, applied };
    if (opacity !== void 0) out.opacity = anyNode.opacity;
    if (blendMode !== void 0) out.blendMode = anyNode.blendMode;
    if (clipsContent !== void 0) out.clipsContent = anyNode.clipsContent;
    if (isMask !== void 0) out.isMask = anyNode.isMask;
    if (cornerSmoothing !== void 0) out.cornerSmoothing = anyNode.cornerSmoothing;
    return out;
  }

  // plugin/handlers/fontHandlers.ts
  async function listFonts(params) {
    const { family, filter, limit } = params || {};
    const needle = String(filter || family || "").trim().toLowerCase();
    let fonts;
    try {
      fonts = await figma.listAvailableFontsAsync();
    } catch (error) {
      throw new Error(`listAvailableFontsAsync failed: ${error && error.message ? error.message : String(error)}`);
    }
    const filtered = needle.length === 0 ? fonts : fonts.filter((f) => {
      const fn = f && f.fontName ? f.fontName : {};
      return String(fn.family || "").toLowerCase().indexOf(needle) !== -1 || String(fn.style || "").toLowerCase().indexOf(needle) !== -1;
    });
    const max = typeof limit === "number" && limit > 0 ? Math.floor(limit) : 500;
    const returned = filtered.slice(0, max);
    const families = {};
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
      families
    };
  }

  // plugin/utils/scopeLink.ts
  function parseNodeIdFromUrl(url) {
    if (typeof url !== "string") return null;
    const match = url.match(/node-id=([^&#]+)/);
    if (!match) return null;
    const raw = match[1];
    let decoded = raw;
    try {
      decoded = decodeURIComponent(raw.replace(/\+/g, " "));
    } catch (e) {
      decoded = raw;
    }
    const nodeId = decoded.trim();
    if (!nodeId) return null;
    return nodeId.replace(/-/g, ":");
  }

  // plugin/src/main.ts
  var state = {
    serverPort: 3055,
    // Default port
    channel: null,
    // persisted channel code; stable across restarts
    // figma-mcp-server 定制: 多频道——clientStorage 跨窗口共享，单码会在两个 Figma 窗口撞车；
    // 改为按文档名隔离：文档名 → 频道码，窗口各拿各的码
    channelsByDoc: {},
    scopeRootId: null,
    allowEditNode: false,
    // false | "page" | "node"
    allowEditVariable: false,
    allowEditStyle: false,
    // figma-mcp-server 定制：use_figma 只读脚本执行授权（默认关，需用户在插件 UI 显式勾选）
    allowUseFigma: false
  };
  function getPluginState() {
    return state;
  }
  function formatScopeError2(errorMessage) {
    return formatScopeError(errorMessage, state.scopeRootId);
  }
  async function checkScopeAccess(nodeId) {
    if (!state.allowEditNode) return false;
    if (!state.scopeRootId) return false;
    const scopeNode = await figma.getNodeByIdAsync(state.scopeRootId);
    if (!scopeNode) {
      throw new Error(`${ERRORS.SCOPE_DELETED} (Missing Scope Node ID: ${state.scopeRootId})`);
    }
    let node = await figma.getNodeByIdAsync(nodeId);
    if (!node) return false;
    while (node) {
      if (node.id === state.scopeRootId) return true;
      node = node.parent;
    }
    return false;
  }
  function checkScopeAccessRef(node, scopeRootNode) {
    if (!state.allowEditNode) return false;
    let curr = node;
    while (curr) {
      if (curr.id === scopeRootNode.id) return true;
      curr = curr.parent;
    }
    return false;
  }
  async function verifyNodeName(nodeId, expectedName) {
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) return false;
    if (expectedName === void 0 || expectedName === null) {
      return false;
    }
    return node.name === expectedName;
  }
  function assertNotScopeRoot(nodeId) {
    if (nodeId === state.scopeRootId) {
      throw new Error(`Operation Denied: This node is the current Editable Scope root; deleting/flattening/ungrouping/converting it would invalidate the scope for the rest of the session. Re-scope to a parent first, or ask the user to select a different Editable Scope.`);
    }
  }
  async function validateSingleNodeWrite(params, options) {
    if (!state.allowEditNode) throw new Error(ERRORS.READ_ONLY_MODE);
    if (!await checkScopeAccess(params ? params.nodeId : null)) throw new Error(formatScopeError2(ERRORS.OUTSIDE_SCOPE));
    if ((params == null ? void 0 : params.strictNames) !== false && !await verifyNodeName(params ? params.nodeId : null, params ? params.nodeName : null)) throw new Error(ERRORS.NAME_MISMATCH);
    const node = await figma.getNodeByIdAsync(params == null ? void 0 : params.nodeId);
    if (node) {
      if (options.checkScopeRoot) assertNotScopeRoot(node.id);
      if (options.checkLocked) assertNotLocked(node);
      if (options.instanceCheckVerb) assertNotInstanceInterior(node, options.instanceCheckVerb);
      if (options.checkRemoteAsset && "remote" in node && node.remote === true) {
        throw new Error(`Operation Denied: '${node.name}' is a remote library asset (style/variable/component) and is read-only in this file. Edit it in its source library.`);
      }
    }
  }
  async function validateParentWrite(params, options) {
    if (!state.allowEditNode) throw new Error(ERRORS.READ_ONLY_MODE);
    if (!await checkScopeAccess(params ? params.parentId : null)) throw new Error(formatScopeError2(ERRORS.PARENT_OUTSIDE_SCOPE));
    if ((params == null ? void 0 : params.strictNames) !== false) await verifyParentNameOrThrow(params ? params.parentId : null, params ? params.parentNodeName : null);
    const parent = await figma.getNodeByIdAsync(params == null ? void 0 : params.parentId);
    if (parent) {
      if (options.checkLocked) assertNotLocked(parent);
      if (options.instanceCheckVerb) assertNotInstanceParent(parent, options.instanceCheckVerb);
    }
  }
  async function verifyParentNameOrThrow(parentId, expectedParentName) {
    if (expectedParentName == null) throw REFUSALS.PARENT_NAME_MISSING();
    const node = await figma.getNodeByIdAsync(parentId);
    if (!node || node.name !== expectedParentName) {
      throw REFUSALS.PARENT_NAME_MISMATCH(node ? node.name : "(parent not found)", expectedParentName);
    }
  }
  function assertNoDuplicateTargets(items) {
    const seen = /* @__PURE__ */ new Set();
    for (const item of items) {
      if (!item || !item.nodeId) throw new Error("Missing nodeId parameter");
      const normalizedId = String(item.nodeId).replace(/-/g, ":");
      if (seen.has(normalizedId)) {
        throw new Error(`Operation Denied: Duplicate node ID detected: ${item.nodeId}. Batches must not contain duplicate targets.`);
      }
      seen.add(normalizedId);
    }
  }
  async function validateCloneWrite(params) {
    if (!state.allowEditNode) throw new Error(ERRORS.READ_ONLY_MODE);
    if (!params || !params.nodeId) throw new Error("Missing nodeId parameter");
    const source = await figma.getNodeByIdAsync(params.nodeId);
    if (!source) {
      throw new Error(`Node not found with ID: ${params.nodeId}`);
    }
    if (!await checkScopeAccess(source.id)) {
      throw new Error(formatScopeError2(ERRORS.CLONING_SOURCE_NODE_OUTSIDE_SCOPE));
    }
    if (!await verifyNodeName(source.id, params.nodeName)) {
      throw new Error(ERRORS.NAME_MISMATCH);
    }
    assertNotLocked(source);
    const sourceInstanceAncestor = findInstanceAncestor(source);
    if (sourceInstanceAncestor) {
      throw new Error(`Operation Denied: Cannot clone '${source.name}' because it is inside a component instance.`);
    }
    const parent = source.parent;
    if (!parent) {
      throw new Error(`node_clone: '${source.name}' has no parent and cannot be cloned.`);
    }
    if (!("appendChild" in parent)) {
      throw new Error(`node_clone: parent '${parent.name}' (type ${parent.type}) cannot accept cloned children.`);
    }
    if (!await checkScopeAccess(parent.id)) {
      throw new Error(formatScopeError2(ERRORS.PARENT_OUTSIDE_SCOPE));
    }
    assertNotLocked(parent);
    assertNotInstanceParent(parent, "appended to");
  }
  var PLUGIN_VERSION = true ? "1.0.6" : "unknown";
  figma.showUI(`<!DOCTYPE html>\r\r\n<html lang="zh-CN">\r\r\n\r\r\n<head>\r\r\n  <meta charset="utf-8" />\r\r\n  <style>\r\r\n    :root {\r\r\n      --bg: #ffffff;\r\r\n      --text: #1f2328;\r\r\n      --text-2: #6b7280;\r\r\n      --text-3: #9ca3af;\r\r\n      --border: #e5e7eb;\r\r\n      --fill: #f6f7f8;\r\r\n      --fill-2: #eef1f4;\r\r\n      --primary: #18a0fb;\r\r\n      --primary-hover: #0d8ee0;\r\r\n      --primary-soft: #eaf5fe;\r\r\n      --green: #1a7f37;\r\r\n      --green-bg: #e6f6ec;\r\r\n      --red: #c0392b;\r\r\n      --radius: 8px;\r\r\n    }\r\r\n\r\r\n    * { box-sizing: border-box; }\r\r\n\r\r\n    body {\r\r\n      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC",\r\r\n        "Microsoft YaHei", Roboto, Helvetica, Arial, sans-serif;\r\r\n      margin: 0;\r\r\n      padding: 16px;\r\r\n      color: var(--text);\r\r\n      background: var(--bg);\r\r\n      font-size: 13px;\r\r\n      line-height: 1.5;\r\r\n    }\r\r\n\r\r\n    .container { position: relative; display: flex; flex-direction: column; gap: 14px; }\r\r\n\r\r\n    /* ---- \u72B6\u6001\u6A2A\u5E45 ---- */\r\r\n    .status {\r\r\n      display: flex;\r\r\n      align-items: center;\r\r\n      gap: 8px;\r\r\n      padding: 10px 12px;\r\r\n      border-radius: 10px;\r\r\n      font-size: 13px;\r\r\n      font-weight: 600;\r\r\n      margin: 0;\r\r\n    }\r\r\n    .status::before {\r\r\n      content: "";\r\r\n      width: 8px; height: 8px;\r\r\n      border-radius: 50%;\r\r\n      background: currentColor;\r\r\n      flex: none;\r\r\n    }\r\r\n    .status.connected { background: var(--green-bg); color: var(--green); }\r\r\n    .status.disconnected { background: var(--fill-2); color: var(--text-2); }\r\r\n    .status.info { background: var(--primary-soft); color: var(--primary); }\r\r\n\r\r\n    /* ---- \u9891\u9053\u5361 ---- */\r\r\n    .channel-card {\r\r\n      padding: 12px;\r\r\n      background: var(--primary-soft);\r\r\n      border: 1px solid #d6e8fa;\r\r\n      border-radius: 12px;\r\r\n    }\r\r\n    .channel-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }\r\r\n    .channel-title { font-size: 12px; color: var(--text-2); font-weight: 500; }\r\r\n    .channel-badge {\r\r\n      padding: 2px 10px; border-radius: 999px;\r\r\n      font-size: 11px; font-weight: 600;\r\r\n      background: var(--fill-2); color: var(--text-2);\r\r\n    }\r\r\n    .channel-badge.connected { background: #d7f0dd; color: var(--green); }\r\r\n    .channel-row { display: flex; align-items: stretch; gap: 8px; }\r\r\n    .channel-code {\r\r\n      flex: 1;\r\r\n      display: flex; align-items: center; justify-content: center;\r\r\n      font-family: Consolas, Menlo, monospace;\r\r\n      font-size: 20px; font-weight: 700; letter-spacing: 6px;\r\r\n      color: var(--primary); background: #ffffff;\r\r\n      border: 1px solid #d6e8fa; border-radius: var(--radius);\r\r\n      padding: 8px 10px; user-select: all; min-height: 40px;\r\r\n    }\r\r\n    .channel-code.empty { color: var(--text-3); font-size: 12px; letter-spacing: 1px; font-weight: 400; }\r\r\n    .channel-hint { font-size: 11px; color: var(--text-3); margin-top: 8px; }\r\r\n\r\r\n    /* ---- \u901A\u7528\u63A7\u4EF6 ---- */\r\r\n    .section { display: flex; flex-direction: column; gap: 6px; }\r\r\n    .section > label {\r\r\n      font-size: 12px; font-weight: 600; color: var(--text);\r\r\n      display: flex; align-items: baseline; justify-content: space-between;\r\r\n      margin: 0;\r\r\n    }\r\r\n    .label-hint { font-size: 11px; font-weight: 400; color: var(--text-3); }\r\r\n\r\r\n    .input-row { display: flex; gap: 8px; align-items: stretch; }\r\r\n    input[type="text"], input[type="number"], input:not([type]) {\r\r\n      flex: 1; min-width: 0;\r\r\n      border: 1px solid var(--border); border-radius: var(--radius);\r\r\n      padding: 8px 10px; margin: 0;\r\r\n      font-size: 13px; background: var(--fill); color: var(--text);\r\r\n      transition: border-color 0.15s, background 0.15s;\r\r\n    }\r\r\n    input:focus { outline: none; border-color: var(--primary); background: #ffffff; }\r\r\n    input:disabled { opacity: 0.6; cursor: not-allowed; }\r\r\n    input[type="checkbox"] { width: auto; cursor: pointer; accent-color: var(--primary); }\r\r\n\r\r\n    button {\r\r\n      border: none; border-radius: var(--radius);\r\r\n      padding: 8px 14px; margin: 0;\r\r\n      font-size: 13px; font-weight: 600;\r\r\n      cursor: pointer; transition: background-color 0.15s;\r\r\n      white-space: nowrap;\r\r\n    }\r\r\n    button.primary { background: var(--primary); color: #ffffff; }\r\r\n    button.primary:hover { background: var(--primary-hover); }\r\r\n    button.primary:disabled { background: #b9dff9; cursor: not-allowed; }\r\r\n    button.secondary { background: var(--fill-2); color: var(--text); }\r\r\n    button.secondary:hover { background: #e2e6ea; }\r\r\n    button:disabled { cursor: not-allowed; opacity: 0.6; }\r\r\n    button.btn-ghost {\r\r\n      background: #ffffff; border: 1px solid var(--border); color: var(--text-2);\r\r\n      padding: 8px 10px;\r\r\n    }\r\r\n    button.btn-ghost:hover:not(:disabled) { background: var(--fill); color: var(--text); }\r\r\n    button svg { pointer-events: none; display: block; }\r\r\n\r\r\n    .scope-status { font-size: 11px; display: none; }\r\r\n\r\r\n    .check-row { display: flex; flex-direction: column; gap: 6px; margin-top: 2px; }\r\r\n    .check-row label {\r\r\n      display: flex; align-items: center; gap: 8px;\r\r\n      font-size: 12px; font-weight: 400; color: var(--text-2);\r\r\n      cursor: pointer; margin: 0;\r\r\n    }\r\r\n\r\r\n    /* ---- \u8FDB\u5EA6 ---- */\r\r\n    .progress-panel {\r\r\n      padding: 10px 12px;\r\r\n      background: var(--fill); border: 1px solid var(--border); border-radius: 10px;\r\r\n      display: flex; flex-direction: column; gap: 6px;\r\r\n    }\r\r\n    .progress-panel h2 { font-size: 12px; margin: 0; color: var(--text); }\r\r\n    #progress-message { font-size: 12px; color: var(--text-2); }\r\r\n    .progress-track { width: 100%; background: var(--fill-2); border-radius: 999px; height: 6px; overflow: hidden; }\r\r\n    #progress-bar { height: 100%; background: var(--primary); border-radius: 999px; transition: width 0.3s; }\r\r\n    .progress-meta { display: flex; justify-content: space-between; font-size: 11px; color: var(--text-3); }\r\r\n\r\r\n    /* ---- \u6298\u53E0\u6761 / \u60AC\u6D6E\u94AE / \u6C14\u6CE1 ---- */\r\r\n    #collapsed-bar {\r\r\n      display: none; align-items: center; justify-content: space-between;\r\r\n      padding: 6px 10px; background: var(--fill); border-top: 1px solid var(--border);\r\r\n      user-select: none;\r\r\n    }\r\r\n    #collapsed-bar .bar-title { font-size: 11px; color: var(--text-3); }\r\r\n    #restore-btn {\r\r\n      width: 24px; height: 24px; padding: 0;\r\r\n      background: transparent; border: 1px solid var(--border); border-radius: 6px;\r\r\n      color: var(--text-3); font-size: 13px; line-height: 1; cursor: pointer;\r\r\n    }\r\r\n    #restore-btn:hover { color: var(--text); background: var(--fill-2); }\r\r\n\r\r\n    .minimize-fab {\r\r\n      position: absolute; top: -4px; right: -4px; z-index: 10;\r\r\n      width: 26px; height: 26px; padding: 0;\r\r\n      background: var(--fill); border: 1px solid var(--border); border-radius: 8px;\r\r\n      color: var(--text-3); font-size: 15px; line-height: 1; cursor: pointer;\r\r\n    }\r\r\n    .minimize-fab:hover { color: var(--text); background: var(--fill-2); }\r\r\n\r\r\n    .toast {\r\r\n      position: fixed; bottom: 16px; left: 50%;\r\r\n      transform: translateX(-50%);\r\r\n      background: #1f2328; color: #ffffff;\r\r\n      padding: 8px 16px; border-radius: 999px;\r\r\n      font-size: 12px;\r\r\n      opacity: 0; transition: opacity 0.3s;\r\r\n      pointer-events: none; z-index: 1000;\r\r\n    }\r\r\n    .toast.show { opacity: 1; }\r\r\n\r\r\n    .hidden { display: none !important; }\r\r\n    body.minimized { padding: 0; overflow: hidden; }\r\r\n    body.minimized .container { display: none; }\r\r\n    body.minimized #collapsed-bar {\r\r\n      display: flex;\r\r\n      height: 100vh;\r\r\n      align-items: center;\r\r\n      gap: 8px;\r\r\n      padding: 0 10px;\r\r\n    }\r\r\n  </style>\r\r\n</head>\r\r\n\r\r\n<body>\r\r\n  <div class="container">\r\r\n    <button id="minimize-btn" class="minimize-fab" title="\u6700\u5C0F\u5316\u7A97\u53E3">\u2013</button>\r\r\n\r\r\n    <div id="connection-status" class="status disconnected">\u672A\u8FDE\u63A5 MCP \u670D\u52A1</div>\r\r\n\r\r\n    <div class="channel-card" id="channel-card">\r\r\n      <div class="channel-head">\r\r\n        <span class="channel-title">\u9891\u9053\u7801</span>\r\r\n        <span class="channel-badge" id="channel-badge">\u672A\u8FDE\u63A5</span>\r\r\n      </div>\r\r\n      <div class="channel-row">\r\r\n        <code class="channel-code empty" id="channel-code">\u8FDE\u63A5\u540E\u663E\u793A</code>\r\r\n        <button class="btn-ghost" id="btn-copy-channel" title="\u590D\u5236\u9891\u9053\u7801" disabled>\u590D\u5236</button>\r\r\n      </div>\r\r\n      <div class="channel-hint">\u9996\u6B21\u8FDE\u63A5\u540E\u56FA\u5B9A\u4E0D\u53D8\uFF0CClaude \u7AEF\u81EA\u52A8\u52A0\u5165</div>\r\r\n    </div>\r\r\n\r\r\n    <div class="section">\r\r\n      <label for="scope-link">\u7F16\u8F91\u8303\u56F4 <span class="label-hint">\u7559\u7A7A\u4E3A\u53EA\u8BFB\u6A21\u5F0F</span></label>\r\r\n      <div class="input-row">\r\r\n        <input type="text" id="scope-link" placeholder="\u7C98\u8D34 Figma \u8282\u70B9\u6216\u753B\u677F\u94FE\u63A5" />\r\r\n        <button id="btn-copy-link" class="btn-ghost" disabled title="\u590D\u5236\u5F53\u524D\u9009\u4E2D\u9879\u94FE\u63A5">\r\r\n          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"\r\r\n            stroke-linecap="round" stroke-linejoin="round">\r\r\n            <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>\r\r\n            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>\r\r\n          </svg>\r\r\n        </button>\r\r\n      </div>\r\r\n      <div id="scope-status" class="scope-status"></div>\r\r\n      <div class="check-row">\r\r\n        <label><input type="checkbox" id="allow-edit-variable" />\u5141\u8BB8 AI \u4FEE\u6539\u53D8\u91CF</label>\r\r\n        <label><input type="checkbox" id="allow-edit-style" />\u5141\u8BB8 AI \u4FEE\u6539\u6837\u5F0F</label>\r\r\n        <label><input type="checkbox" id="allow-use-figma" />\u5141\u8BB8 AI \u6267\u884C\u811A\u672C</label>\r\r\n      </div>\r\r\n    </div>\r\r\n\r\r\n    <div class="section">\r\r\n      <label for="port">\u670D\u52A1\u7AEF\u53E3 <span class="label-hint">WebSocket</span></label>\r\r\n      <div class="input-row">\r\r\n        <input type="number" id="port" placeholder="3055" value="3055" min="1024" max="65535" />\r\r\n        <button id="btn-connect" class="primary">\u8FDE\u63A5</button>\r\r\n      </div>\r\r\n    </div>\r\r\n\r\r\n    <div id="progress-container" class="progress-panel hidden">\r\r\n      <h2>\u64CD\u4F5C\u8FDB\u5EA6</h2>\r\r\n      <div id="progress-message">\u65E0\u8FDB\u884C\u4E2D\u7684\u64CD\u4F5C</div>\r\r\n      <div class="progress-track">\r\r\n        <div id="progress-bar" style="width: 0%;"></div>\r\r\n      </div>\r\r\n      <div class="progress-meta">\r\r\n        <span id="progress-status">\u672A\u5F00\u59CB</span>\r\r\n        <span id="progress-percentage">0%</span>\r\r\n      </div>\r\r\n    </div>\r\r\n  </div>\r\r\n\r\r\n  <div id="collapsed-bar">\r\r\n    <span class="bar-title">Figma \u7F16\u8F91\u52A9\u624B</span>\r\r\n    <button id="restore-btn" title="\u8FD8\u539F\u7A97\u53E3">\u25A1</button>\r\r\n  </div>\r\r\n\r\r\n  <div id="toast" class="toast"></div>\r\r\n\r\r\n  <script>\r\r\n    // WebSocket connection state\r\r\n    const state = {\r\r\n      connected: false,\r\r\n      socket: null,\r\r\n      serverPort: 3055,\r\r\n      verifiedNodeId: null,\r\r\n      verifiedNodeType: null,\r\r\n      pendingRequests: new Map(),\r\r\n      channel: null,\r\r\n      activeRequestId: null,\r\r\n      pendingScopeRequest: null,\r\r\n      scopeReadyTimer: null,\r\r\n      pluginVersion: "unknown",\r\r\n    };\r\r\n\r\r\n    // Bound on the Q11 handshake: plugin main must echo \`scope-ready\` for the\r\r\n    // pending request within this window. Without a bound, a lost or never-sent\r\r\n    // acknowledgement leaves the UI at "\u8FDE\u63A5\u4E2D\u2026" forever with no stated\r\r\n    // recovery (Change 5, P9-F9).\r\r\n    const SCOPE_READY_TIMEOUT_MS = 5000;\r\r\n\r\r\n    function clearPendingScopeRequest() {\r\r\n      if (state.scopeReadyTimer !== null) {\r\r\n        clearTimeout(state.scopeReadyTimer);\r\r\n        state.scopeReadyTimer = null;\r\r\n      }\r\r\n      state.pendingScopeRequest = null;\r\r\n    }\r\r\n\r\r\n    // UI Elements\r\r\n    const portInput = document.getElementById("port");\r\r\n    const scopeLinkInput = document.getElementById("scope-link");\r\r\n    const connectButton = document.getElementById("btn-connect");\r\r\n    const connectionStatus = document.getElementById("connection-status");\r\r\n\r\r\n    // Local minimize / restore controls\r\r\n    document.getElementById("minimize-btn").addEventListener("click", () => {\r\r\n      document.body.classList.add("minimized");\r\r\n      parent.postMessage({ pluginMessage: { type: "__ui_minimize" } }, "*");\r\r\n    });\r\r\n    document.getElementById("restore-btn").addEventListener("click", () => {\r\r\n      document.body.classList.remove("minimized");\r\r\n      parent.postMessage({ pluginMessage: { type: "__ui_restore" } }, "*");\r\r\n    });\r\r\n\r\r\n    // Channel card: request persisted settings (port + stable channel code)\r\r\n    const channelCodeEl = document.getElementById("channel-code");\r\r\n    const channelBadgeEl = document.getElementById("channel-badge");\r\r\n    const btnCopyChannel = document.getElementById("btn-copy-channel");\r\r\n\r\r\n    function updateChannelCard(connected) {\r\r\n      if (state.channel) {\r\r\n        channelCodeEl.textContent = state.channel;\r\r\n        channelCodeEl.classList.remove("empty");\r\r\n        btnCopyChannel.disabled = false;\r\r\n      }\r\r\n      if (connected) {\r\r\n        channelBadgeEl.textContent = "\u5DF2\u8FDE\u63A5";\r\r\n        channelBadgeEl.classList.add("connected");\r\r\n      } else if (state.channel) {\r\r\n        channelBadgeEl.textContent = "\u672A\u8FDE\u63A5";\r\r\n        channelBadgeEl.classList.remove("connected");\r\r\n      }\r\r\n    }\r\r\n\r\r\n    btnCopyChannel.addEventListener("click", () => copyChannelToClipboard());\r\r\n\r\r\n    parent.postMessage({ pluginMessage: { type: "get-settings" } }, "*");\r\r\n    const toast = document.getElementById("toast");\r\r\n    const copyLinkButton = document.getElementById("btn-copy-link");\r\r\n\r\r\n    // Tabs\r\r\n    const tabs = document.querySelectorAll(".tab");\r\r\n    const tabContents = document.querySelectorAll(".tab-content");\r\r\n\r\r\n    // Add UI elements for progress tracking\r\r\n    const progressContainer = document.getElementById("progress-container");\r\r\n    const progressBar = document.getElementById("progress-bar");\r\r\n    const progressMessage = document.getElementById("progress-message");\r\r\n    const progressStatus = document.getElementById("progress-status");\r\r\n    const progressPercentage = document.getElementById("progress-percentage");\r\r\n\r\r\n    // Initialize UI\r\r\n    function updateConnectionStatus(isConnected, message) {\r\r\n      state.connected = isConnected;\r\r\n      connectionStatus.innerHTML =\r\r\n        message ||\r\r\n        (isConnected\r\r\n          ? "\u5DF2\u8FDE\u63A5 MCP \u670D\u52A1"\r\r\n          : "\u672A\u8FDE\u63A5 MCP \u670D\u52A1");\r\r\n      connectionStatus.className = \`status \${isConnected ? "connected" : "disconnected"\r\r\n        }\`;\r\r\n\r\r\n      if (isConnected) {\r\r\n        connectButton.textContent = "\u65AD\u5F00";\r\r\n        connectButton.className = "secondary";\r\r\n        connectButton.disabled = false;\r\r\n        if (!state.verifiedNodeId) {\r\r\n          scopeLinkInput.placeholder = "\u5DF2\u8FDE\u63A5\uFF08\u53EA\u8BFB\u6A21\u5F0F\uFF09";\r\r\n        }\r\r\n      } else {\r\r\n        if (message === "\u8FDE\u63A5\u4E2D\u2026" || message === "\u65AD\u5F00\u4E2D\u2026") {\r\r\n          connectButton.textContent = message;\r\r\n          connectButton.disabled = true;\r\r\n        } else {\r\r\n          connectButton.textContent = "\u8FDE\u63A5";\r\r\n          connectButton.className = "primary";\r\r\n          connectButton.disabled = false;\r\r\n          scopeLinkInput.placeholder = "\u7C98\u8D34 Figma \u94FE\u63A5\u9650\u5B9A\u7F16\u8F91\u8303\u56F4";\r\r\n        }\r\r\n      }\r\r\n      portInput.disabled = isConnected;\r\r\n      scopeLinkInput.disabled = isConnected;\r\r\n      document.getElementById("allow-edit-variable").disabled = isConnected;\r\r\n      document.getElementById("allow-edit-style").disabled = isConnected;\r\r\n      document.getElementById("allow-use-figma").disabled = isConnected;\r\r\n    }\r\r\n\r\r\n    function showToast(message = "\u5DF2\u590D\u5236\u5230\u526A\u8D34\u677F\uFF01") {\r\r\n      toast.textContent = message;\r\r\n      toast.classList.add("show");\r\r\n      setTimeout(() => {\r\r\n        toast.classList.remove("show");\r\r\n      }, 2000);\r\r\n    }\r\r\n\r\r\n    function copyTextToClipboard(text, successMessage) {\r\r\n      if (!text) return;\r\r\n      // Create a temporary textarea element to copy text\r\r\n      // This is required because navigator.clipboard may not be available in Figma iframe context\r\r\n      // or might require permissions that are tricky. The textarea method is reliable.\r\r\n      const el = document.createElement('textarea');\r\r\n      el.value = text;\r\r\n      document.body.appendChild(el);\r\r\n      el.select();\r\r\n      document.execCommand('copy');\r\r\n      document.body.removeChild(el);\r\r\n      if (successMessage) {\r\r\n        showToast(successMessage);\r\r\n      }\r\r\n    }\r\r\n\r\r\n    function copyChannelToClipboard() {\r\r\n      if (state.channel) {\r\r\n        copyTextToClipboard(state.channel, "\u9891\u9053\u7801\u5DF2\u590D\u5236\uFF1A" + state.channel);\r\r\n      }\r\r\n    }\r\r\n\r\r\n    // Connect to WebSocket server\r\r\n    async function connectToServer(port) {\r\r\n      try {\r\r\n        if (state.connected && state.socket) {\r\r\n          updateConnectionStatus(true, "\u5DF2\u8FDE\u63A5\u5230\u670D\u52A1");\r\r\n          return;\r\r\n        }\r\r\n\r\r\n        state.serverPort = port;\r\r\n        state.socket = new WebSocket(\`ws://localhost:\${port}\`);\r\r\n\r\r\n        let wasConnected = false;\r\r\n        let closeStatusMessage = null;\r\r\n        state.socket.onopen = () => {\r\r\n          wasConnected = true;\r\r\n          // Use existing channel name if available, otherwise generate + persist\r\r\n          if (!state.channel) {\r\r\n            state.channel = generateChannelName();\r\r\n            parent.postMessage(\r\r\n              {\r\r\n                pluginMessage: {\r\r\n                  type: "update-settings",\r\r\n                  serverPort: state.serverPort,\r\r\n                  channel: state.channel,\r\r\n                },\r\r\n              },\r\r\n              "*"\r\r\n            );\r\r\n          }\r\r\n          updateChannelCard(state.connected);\r\r\n          const channelName = state.channel;\r\r\n          console.log("Joining channel:", channelName);\r\r\n\r\r\n          // Join the channel using the same format as App.tsx\r\r\n          state.socket.send(\r\r\n            JSON.stringify({\r\r\n              type: "join",\r\r\n              channel: channelName.trim(),\r\r\n              clientType: "plugin",\r\r\n              pluginVersion: state.pluginVersion,\r\r\n            })\r\r\n          );\r\r\n        };\r\r\n\r\r\n        state.socket.onmessage = (event) => {\r\r\n          try {\r\r\n            const data = JSON.parse(event.data);\r\r\n            console.log("Received message:", data);\r\r\n\r\r\n            if (data.type === "system") {\r\r\n              // Successfully joined channel\r\r\n              if (data.message && data.message.result) {\r\r\n                state.connected = true;\r\r\n                updateChannelCard(true);\r\r\n\r\r\n                // \u72B6\u6001\u6761\u53EA\u4FDD\u7559\u5355\u884C\u72B6\u6001\uFF08\u9891\u9053\u7801\u5DF2\u5728\u9891\u9053\u5361\u5C55\u793A\uFF0C\u4E0D\u91CD\u590D\uFF09\r\r\n                updateConnectionStatus(\r\r\n                  true,\r\r\n                  state.verifiedNodeId ? "\u5DF2\u8FDE\u63A5" : "\u5DF2\u8FDE\u63A5\uFF08\u53EA\u8BFB\u6A21\u5F0F\uFF09"\r\r\n                );\r\r\n\r\r\n                // Notify the plugin code\r\r\n                parent.postMessage(\r\r\n                  {\r\r\n                    pluginMessage: {\r\r\n                      type: "notify",\r\r\n                      message: \`\u5DF2\u8FDE\u63A5\u5230 MCP \u670D\u52A1\uFF08\u7AEF\u53E3 \${port}\uFF09\`,\r\r\n                    },\r\r\n                  },\r\r\n                  "*"\r\r\n                );\r\r\n              }\r\r\n            } else if (data.type === "join_error") {\r\r\n              const code = typeof data.code === "string" ? \` (\${data.code})\` : "";\r\r\n              const detail = typeof data.message === "string"\r\r\n                ? data.message\r\r\n                : "\u670D\u52A1\u62D2\u7EDD\u4E86\u8FDE\u63A5\u8BF7\u6C42\u3002";\r\r\n              closeStatusMessage = \`\u52A0\u5165\u9891\u9053\u5931\u8D25\${code}\uFF1A\${detail}\`;\r\r\n              console.error(closeStatusMessage);\r\r\n              updateConnectionStatus(false, closeStatusMessage);\r\r\n              state.socket.close();\r\r\n              return;\r\r\n            } else if (data.type === "error") {\r\r\n              closeStatusMessage = \`\u9519\u8BEF\uFF1A\${data.message}\`;\r\r\n              console.error("Error:", data.message);\r\r\n              updateConnectionStatus(false, closeStatusMessage);\r\r\n              state.socket.close();\r\r\n              return;\r\r\n            }\r\r\n\r\r\n            handleSocketMessage(data);\r\r\n          } catch (error) {\r\r\n            console.error("Error parsing message:", error);\r\r\n          }\r\r\n        };\r\r\n\r\r\n        state.socket.onclose = (event) => {\r\r\n          const previouslyConnected = wasConnected;\r\r\n          state.connected = false;\r\r\n          state.socket = null;\r\r\n\r\r\n          if (closeStatusMessage) {\r\r\n            updateConnectionStatus(false, closeStatusMessage);\r\r\n          } else if (previouslyConnected) {\r\r\n            updateConnectionStatus(false, "\u5DF2\u65AD\u5F00\u8FDE\u63A5");\r\r\n          } else {\r\r\n            updateConnectionStatus(false, \`Failed to connect. Is the MCP server running on port \${port}?\`);\r\r\n          }\r\r\n          // \u975E\u624B\u52A8\u65AD\u5F00 \u2192 3 \u79D2\u540E\u81EA\u52A8\u91CD\u8FDE\uFF08\u9891\u9053\u7801\u5DF2\u6301\u4E45\u5316\uFF0C\u91CD\u8FDE\u5373\u6062\u590D\u539F\u9891\u9053\uFF09\r\r\n          scheduleAutoReconnect();\r\r\n        };\r\r\n\r\r\n        state.socket.onerror = (error) => {\r\r\n          console.error("WebSocket error:", error);\r\r\n          // onclose will handle the message if it's a failed connection\r\r\n          if (state.connected) {\r\r\n            updateConnectionStatus(false, "Connection error occurred");\r\r\n          }\r\r\n        };\r\r\n      } catch (error) {\r\r\n        console.error("Connection error:", error);\r\r\n        updateConnectionStatus(\r\r\n          false,\r\r\n          \`Connection error: \${error.message || "Unknown error"}\`\r\r\n        );\r\r\n      }\r\r\n    }\r\r\n\r\r\n    // Disconnect from websocket server\r\r\n    let manualDisconnect = false;\r\r\n    let autoReconnectTimer = null;\r\r\n\r\r\n    function scheduleAutoReconnect() {\r\r\n      if (manualDisconnect || autoReconnectTimer || state.connected) return;\r\r\n      autoReconnectTimer = setTimeout(() => {\r\r\n        autoReconnectTimer = null;\r\r\n        if (manualDisconnect || state.connected) return;\r\r\n        const port = state.serverPort || parseInt(portInput.value) || 3055;\r\r\n        updateConnectionStatus(false, "\u8FDE\u63A5\u5DF2\u65AD\u5F00\uFF0C\u81EA\u52A8\u91CD\u8FDE\u4E2D\u2026");\r\r\n        connectToServer(port);\r\r\n      }, 3000);\r\r\n    }\r\r\n\r\r\n    function disconnectFromServer() {\r\r\n      manualDisconnect = true;\r\r\n      clearPendingScopeRequest();\r\r\n      if (state.socket) {\r\r\n        state.socket.close();\r\r\n        state.socket = null;\r\r\n        state.connected = false;\r\r\n        updateConnectionStatus(false, "\u5DF2\u65AD\u5F00\u8FDE\u63A5");\r\r\n      }\r\r\n    }\r\r\n\r\r\n    // Handle messages from the WebSocket\r\r\n    async function handleSocketMessage(payload) {\r\r\n      const data = payload.message;\r\r\n      console.log("handleSocketMessage", data);\r\r\n\r\r\n      // If it's a response to a previous request\r\r\n      if (data.id && state.pendingRequests.has(data.id)) {\r\r\n        const { resolve, reject } = state.pendingRequests.get(data.id);\r\r\n        state.pendingRequests.delete(data.id);\r\r\n\r\r\n        if (data.error) {\r\r\n          reject(new Error(data.error));\r\r\n        } else {\r\r\n          resolve(data.result);\r\r\n        }\r\r\n        return;\r\r\n      }\r\r\n\r\r\n      // If it's a new command\r\r\n      if (data.command) {\r\r\n        try {\r\r\n          state.activeRequestId = data.id;\r\r\n          // Send the command to the plugin code\r\r\n          parent.postMessage(\r\r\n            {\r\r\n              pluginMessage: {\r\r\n                type: "execute-command",\r\r\n                id: data.id,\r\r\n                command: data.command,\r\r\n                params: data.params,\r\r\n              },\r\r\n            },\r\r\n            "*"\r\r\n          );\r\r\n        } catch (error) {\r\r\n          // Send error back to WebSocket\r\r\n          sendErrorResponse(\r\r\n            data.id,\r\r\n            error.message || "Error executing command"\r\r\n          );\r\r\n        }\r\r\n      }\r\r\n    }\r\r\n\r\r\n    // Send a command to the WebSocket server\r\r\n    async function sendCommand(command, params) {\r\r\n      return new Promise((resolve, reject) => {\r\r\n        if (!state.connected || !state.socket) {\r\r\n          reject(new Error("\u672A\u8FDE\u63A5\u5230\u670D\u52A1"));\r\r\n          return;\r\r\n        }\r\r\n\r\r\n        const id = generateId();\r\r\n        state.pendingRequests.set(id, { resolve, reject });\r\r\n\r\r\n        state.socket.send(\r\r\n          JSON.stringify({\r\r\n            id,\r\r\n            type: "message",\r\r\n            channel: state.channel,\r\r\n            message: {\r\r\n              id,\r\r\n              command,\r\r\n              params,\r\r\n            },\r\r\n          })\r\r\n        );\r\r\n\r\r\n        // Set timeout to reject the promise after 30 seconds\r\r\n        setTimeout(() => {\r\r\n          if (state.pendingRequests.has(id)) {\r\r\n            state.pendingRequests.delete(id);\r\r\n            reject(new Error("Request timed out"));\r\r\n          }\r\r\n        }, 30000);\r\r\n      });\r\r\n    }\r\r\n\r\r\n    // Send success response back to WebSocket\r\r\n    function sendSuccessResponse(id, result) {\r\r\n      if (!state.connected || !state.socket) {\r\r\n        console.error("Cannot send response: socket not connected");\r\r\n        return;\r\r\n      }\r\r\n\r\r\n      state.socket.send(\r\r\n        JSON.stringify({\r\r\n          id,\r\r\n          type: "message",\r\r\n          channel: state.channel,\r\r\n          message: {\r\r\n            id,\r\r\n            result,\r\r\n          },\r\r\n        })\r\r\n      );\r\r\n    }\r\r\n\r\r\n    // Send error response back to WebSocket\r\r\n    function sendErrorResponse(id, errorMessage) {\r\r\n      if (!state.connected || !state.socket) {\r\r\n        console.error("Cannot send error response: socket not connected");\r\r\n        return;\r\r\n      }\r\r\n\r\r\n      state.socket.send(\r\r\n        JSON.stringify({\r\r\n          id,\r\r\n          type: "message",\r\r\n          channel: state.channel,\r\r\n          message: {\r\r\n            id,\r\r\n            error: errorMessage,\r\r\n            result: {}\r\r\n          },\r\r\n        })\r\r\n      );\r\r\n    }\r\r\n\r\r\n    // Helper to generate unique IDs\r\r\n    function generateId() {\r\r\n      return (\r\r\n        Date.now().toString(36) + Math.random().toString(36).substr(2, 5)\r\r\n      );\r\r\n    }\r\r\n\r\r\n    // Add this function after the generateId() function\r\r\n    function generateChannelName() {\r\r\n      const characters = "abcdefghjkmnoprstuvxyz023456789";\r\r\n      let result = "";\r\r\n      for (let i = 0; i < 4; i++) {\r\r\n        result += characters.charAt(\r\r\n          Math.floor(Math.random() * characters.length)\r\r\n        );\r\r\n      }\r\r\n      return result;\r\r\n    }\r\r\n\r\r\n    // Tab switching\r\r\n    tabs.forEach((tab) => {\r\r\n      tab.addEventListener("click", () => {\r\r\n        tabs.forEach((t) => t.classList.remove("active"));\r\r\n        tabContents.forEach((c) => c.classList.remove("active"));\r\r\n\r\r\n        tab.classList.add("active");\r\r\n        const contentId = "content-" + tab.id.split("-")[1];\r\r\n        document.getElementById(contentId).classList.add("active");\r\r\n      });\r\r\n    });\r\r\n\r\r\n    // Connect to server\r\r\n    connectButton.onclick = () => {\r\r\n      manualDisconnect = false;\r\r\n      if (autoReconnectTimer) { clearTimeout(autoReconnectTimer); autoReconnectTimer = null; }\r\r\n      if (state.connected) {\r\r\n        updateConnectionStatus(false, "\u65AD\u5F00\u4E2D\u2026");\r\r\n        connectionStatus.className = "status info";\r\r\n        disconnectFromServer();\r\r\n        return;\r\r\n      }\r\r\n\r\r\n      const scopeInput = document.getElementById("scope-link");\r\r\n      const scopeStatus = document.getElementById("scope-status");\r\r\n      const link = scopeInput.value.trim();\r\r\n\r\r\n      if (link.length > 0 && !state.verifiedNodeId) {\r\r\n        // Invalid link state\r\r\n        scopeStatus.textContent = "\u8BF7\u63D0\u4F9B\u6709\u6548\u7684 Figma \u94FE\u63A5\uFF0C\u6216\u6E05\u7A7A\u8F93\u5165\u6846\u4F7F\u7528\u53EA\u8BFB\u6A21\u5F0F\u3002";\r\r\n        scopeStatus.style.color = '#c0392b';\r\r\n        scopeStatus.style.display = 'block';\r\r\n        return;\r\r\n      }\r\r\n\r\r\n      const allowEditVariable = document.getElementById("allow-edit-variable").checked;\r\r\n      const allowEditStyle = document.getElementById("allow-edit-style").checked;\r\r\n      const allowUseFigma = document.getElementById("allow-use-figma").checked;\r\r\n      const port = parseInt(portInput.value, 10);\r\r\n      const requestId = generateId();\r\r\n\r\r\n      // Do not advertise the plugin on the socket until plugin main confirms\r\r\n      // that this exact scope request has been committed.\r\r\n      clearPendingScopeRequest();\r\r\n      state.pendingScopeRequest = { requestId, port };\r\r\n      state.scopeReadyTimer = setTimeout(() => {\r\r\n        // Only abandon THIS request: a newer Connect click supersedes it, and\r\r\n        // the one-shot requestId match still makes a late reply inert.\r\r\n        if (!state.pendingScopeRequest || state.pendingScopeRequest.requestId !== requestId) return;\r\r\n        clearPendingScopeRequest();\r\r\n        updateConnectionStatus(\r\r\n          false,\r\r\n          "The plugin did not confirm the editable scope in time. No connection was opened. Click Connect to try again.",\r\r\n        );\r\r\n      }, SCOPE_READY_TIMEOUT_MS);\r\r\n      updateConnectionStatus(false, "\u8FDE\u63A5\u4E2D\u2026");\r\r\n      connectionStatus.className = "status info";\r\r\n\r\r\n      parent.postMessage({ \r\r\n        pluginMessage: { \r\r\n          type: 'set-scope', \r\r\n          requestId,\r\r\n          scopeNodeId: state.verifiedNodeId,\r\r\n          scopeNodeType: state.verifiedNodeType,\r\r\n          allowEditVariable,\r\r\n          allowEditStyle,\r\r\n          allowUseFigma\r\r\n        }\r\r\n      }, '*');\r\r\n    };\r\r\n\r\r\n    // Scope input validation listener\r\r\n    document.getElementById("scope-link").addEventListener("input", (e) => {\r\r\n      const link = e.target.value.trim();\r\r\n      const scopeStatus = document.getElementById("scope-status");\r\r\n\r\r\n      // Update copy button state\r\r\n      copyLinkButton.disabled = link.length === 0;\r\r\n\r\r\n      if (link.length === 0) {\r\r\n        state.verifiedNodeId = null;\r\r\n        state.verifiedNodeType = null;\r\r\n        scopeStatus.style.display = 'none';\r\r\n        return;\r\r\n      }\r\r\n\r\r\n      parent.postMessage({ pluginMessage: { type: 'validate-scope-link', link } }, '*');\r\r\n    });\r\r\n\r\r\n    // Copy link button click handler\r\r\n    copyLinkButton.onclick = () => {\r\r\n      copyTextToClipboard(scopeLinkInput.value, "Link copied to clipboard!");\r\r\n    };\r\r\n\r\r\n\r\r\n\r\r\n    // Function to update progress UI\r\r\n    function updateProgressUI(progressData) {\r\r\n      // Show progress container if hidden\r\r\n      progressContainer.classList.remove("hidden");\r\r\n\r\r\n      // Update progress bar\r\r\n      const progress = progressData.progress || 0;\r\r\n      progressBar.style.width = \`\${progress}%\`;\r\r\n      progressPercentage.textContent = \`\${progress}%\`;\r\r\n\r\r\n      // Update message\r\r\n      progressMessage.textContent = progressData.message || "Operation in progress";\r\r\n\r\r\n      // Update status text based on operation state\r\r\n      if (progressData.status === 'started') {\r\r\n        progressStatus.textContent = "Started";\r\r\n        progressStatus.className = "";\r\r\n      } else if (progressData.status === 'in_progress') {\r\r\n        progressStatus.textContent = "In Progress";\r\r\n        progressStatus.className = "";\r\r\n      } else if (progressData.status === 'completed') {\r\r\n        progressStatus.textContent = "Completed";\r\r\n        progressStatus.className = "operation-complete";\r\r\n\r\r\n        // Hide progress container after 5 seconds\r\r\n        setTimeout(() => {\r\r\n          progressContainer.classList.add("hidden");\r\r\n        }, 5000);\r\r\n      } else if (progressData.status === 'error') {\r\r\n        progressStatus.textContent = "Error";\r\r\n        progressStatus.className = "operation-error";\r\r\n      }\r\r\n    }\r\r\n\r\r\n    // Send operation progress update to server\r\r\n    function sendProgressUpdateToServer(progressData) {\r\r\n      if (!state.connected || !state.socket) {\r\r\n        console.error("Cannot send progress update: socket not connected");\r\r\n        return;\r\r\n      }\r\r\n\r\r\n      console.log("Sending progress update to server:", progressData);\r\r\n\r\r\n      state.socket.send(\r\r\n        JSON.stringify({\r\r\n          id: state.activeRequestId || progressData.commandId,\r\r\n          type: "progress_update",\r\r\n          channel: state.channel,\r\r\n          message: {\r\r\n            id: state.activeRequestId || progressData.commandId,\r\r\n            type: "progress_update",\r\r\n            data: progressData\r\r\n          }\r\r\n        })\r\r\n      );\r\r\n    }\r\r\n\r\r\n    // Reset progress UI\r\r\n    function resetProgressUI() {\r\r\n      progressContainer.classList.add("hidden");\r\r\n      progressBar.style.width = "0%";\r\r\n      progressMessage.textContent = "\u65E0\u8FDB\u884C\u4E2D\u7684\u64CD\u4F5C";\r\r\n      progressStatus.textContent = "\u672A\u5F00\u59CB";\r\r\n      progressStatus.className = "";\r\r\n      progressPercentage.textContent = "0%";\r\r\n    }\r\r\n\r\r\n    // Listen for messages from the plugin code\r\r\n    window.onmessage = (event) => {\r\r\n      const message = event.data.pluginMessage;\r\r\n      if (!message) return;\r\r\n\r\r\n      // figma-mcp-server \u5B9A\u5236\uFF1A\u5411\u63D2\u4EF6\u4E3B\u7EBF\u7A0B\u56DE\u5305\uFF0C\u7528\u4E8E\u4E0D\u4F9D\u8D56 setTimeout \u7684\u8BA9\u6B65\r\r\n      if (message.type === "__yield_ping") {\r\r\n        parent.postMessage({ pluginMessage: { type: "__yield_pong", seq: message.seq } }, "*");\r\r\n        return;\r\r\n      }\r\r\n\r\r\n      console.log("Received message from plugin:", message);\r\r\n\r\r\n      switch (message.type) {\r\r\n        case "init-settings":\r\r\n          if (message.settings) {\r\r\n            if (message.settings.serverPort) {\r\r\n              portInput.value = message.settings.serverPort;\r\r\n              state.serverPort = message.settings.serverPort;\r\r\n            }\r\r\n            if (message.settings.channel) {\r\r\n              state.channel = message.settings.channel;\r\r\n            }\r\r\n          }\r\r\n          updateChannelCard(false);\r\r\n          break;\r\r\n        case "plugin-version":\r\r\n          state.pluginVersion = message.version;\r\r\n          break;\r\r\n        case "scope-ready": {\r\r\n          const pending = state.pendingScopeRequest;\r\r\n          if (!pending || message.requestId !== pending.requestId) {\r\r\n            break;\r\r\n          }\r\r\n\r\r\n          // Consume the acknowledgement (and cancel its timeout) before opening\r\r\n          // the socket so a duplicate acknowledgement cannot create a second\r\r\n          // connection and the bound cannot fire against a served request.\r\r\n          clearPendingScopeRequest();\r\r\n          state.pluginVersion = message.pluginVersion;\r\r\n          connectToServer(pending.port);\r\r\n          break;\r\r\n        }\r\r\n        case "connection-status":\r\r\n          updateConnectionStatus(message.connected, message.message);\r\r\n          break;\r\r\n        case "auto-connect":\r\r\n          connectButton.click();\r\r\n          break;\r\r\n        case "auto-disconnect":\r\r\n          if (state.connected) connectButton.click();\r\r\n          break;\r\r\n        case "command-result":\r\r\n          // Forward the result from plugin code back to WebSocket\r\r\n          sendSuccessResponse(message.id, message.result);\r\r\n          state.activeRequestId = null;\r\r\n          break;\r\r\n        case "command-error":\r\r\n          // Forward the error from plugin code back to WebSocket\r\r\n          sendErrorResponse(message.id, message.error);\r\r\n          state.activeRequestId = null;\r\r\n          break;\r\r\n        case "scope-validation-result":\r\r\n          const scopeStatus = document.getElementById("scope-status");\r\r\n          if (message.valid) {\r\r\n            state.verifiedNodeId = message.nodeId;\r\r\n            state.verifiedNodeType = message.nodeType;\r\r\n            const scopeLabel = message.nodeType === 'PAGE' ? '\u9875\u9762' : '\u56FE\u5C42';\r\r\n            scopeStatus.textContent = \`\u2713 \u53EF\u7F16\u8F91\u8303\u56F4\uFF1A[\${scopeLabel}] \${message.nodeName}\`;\r\r\n            scopeStatus.style.color = '#1a7f37'; // Green\r\r\n            scopeStatus.style.display = 'block';\r\r\n          } else {\r\r\n            state.verifiedNodeId = null;\r\r\n            state.verifiedNodeType = null;\r\r\n            scopeStatus.textContent = \`\u2717 \${message.reason}\`;\r\r\n            scopeStatus.style.color = '#c0392b'; // Red\r\r\n            scopeStatus.style.display = 'block';\r\r\n          }\r\r\n          break;\r\r\n        case "command_progress":\r\r\n          // Update UI with progress information\r\r\n          updateProgressUI(message);\r\r\n          // Forward progress update to server\r\r\n          sendProgressUpdateToServer(message);\r\r\n          break;\r\r\n      }\r\r\n    };\r\r\n\r\r\n    // Ensure socket is closed when plugin window is closed\r\r\n    window.addEventListener('beforeunload', () => {\r\r\n      disconnectFromServer();\r\r\n    });\r\r\n  <\/script>\r\r\n</body>\r\r\n\r\r\n</html>\r\r\n`, { width: 350, height: 450 });
  figma.ui.postMessage({ type: "plugin-version", version: PLUGIN_VERSION });
  figma.ui.onmessage = async (msg) => {
    if (msg && msg.type === "__yield_pong") {
      resolveYieldPong(msg.seq);
      return;
    }
    switch (msg.type) {
      case "update-settings":
        updateSettings(msg);
        break;
      case "get-settings": {
        const restored = await resolveChannelForDocument();
        figma.ui.postMessage({
          type: "init-settings",
          settings: {
            serverPort: state.serverPort,
            channel: state.channel,
            restored
          }
        });
        break;
      }
      case "notify":
        notifyBestEffort(msg.message);
        break;
      case "close-plugin":
        figma.closePlugin();
        break;
      // Local UI window controls (minimize to a slim bar; connection unaffected)
      case "__ui_minimize":
        figma.ui.resize(200, 36);
        break;
      case "__ui_restore":
        figma.ui.resize(350, 450);
        break;
      case "validate-scope-link":
        const nodeId = parseNodeIdFromUrl(msg.link);
        if (!nodeId) {
          figma.ui.postMessage({ type: "scope-validation-result", valid: false, reason: "Figma \u94FE\u63A5\u65E0\u6548" });
          return;
        }
        const node = await figma.getNodeByIdAsync(nodeId);
        if (node) {
          figma.ui.postMessage({
            type: "scope-validation-result",
            valid: true,
            nodeName: node.name,
            nodeId: node.id,
            nodeType: node.type
          });
        } else {
          figma.ui.postMessage({ type: "scope-validation-result", valid: false, reason: "\u5F53\u524D\u6587\u6863\u4E2D\u627E\u4E0D\u5230\u8BE5\u8282\u70B9" });
        }
        break;
      case "set-scope":
        if (msg.scopeNodeId) {
          state.scopeRootId = msg.scopeNodeId;
          state.allowEditNode = msg.scopeNodeType === "PAGE" ? "page" : "node";
          state.allowEditVariable = !!msg.allowEditVariable;
          state.allowEditStyle = !!msg.allowEditStyle;
          state.allowUseFigma = !!msg.allowUseFigma;
          notifyBestEffort(`Scope locked to node: ${msg.scopeNodeId}`);
        } else {
          state.scopeRootId = null;
          state.allowEditNode = false;
          state.allowEditVariable = !!msg.allowEditVariable;
          state.allowEditStyle = !!msg.allowEditStyle;
          state.allowUseFigma = !!msg.allowUseFigma;
          notifyBestEffort("Connected in Read-Only Mode for nodes");
        }
        figma.ui.postMessage({
          type: "scope-ready",
          requestId: msg.requestId,
          pluginVersion: PLUGIN_VERSION
        });
        break;
      case "execute-command":
        state.commandQueue = (state.commandQueue || Promise.resolve()).then(async () => {
          var _a, _b;
          const startedAt = Date.now();
          const COMMAND_TIMEOUT_MS = 12e4;
          let commandTimeout;
          try {
            const result = await Promise.race([
              handleCommand(msg.command, msg.params),
              new Promise((_, reject) => {
                commandTimeout = setTimeout(() => reject(new Error(`Command '${msg.command}' timed out after ${COMMAND_TIMEOUT_MS / 1e3}s in plugin (Figma API \u672A\u8FD4\u56DE\uFF0C\u961F\u5217\u5DF2\u653E\u884C)`)), COMMAND_TIMEOUT_MS);
              })
            ]);
            const sanitized = sanitizeForPostMessage(result);
            if (sanitized && typeof sanitized === "object" && !Array.isArray(sanitized)) {
              sanitized.durationMs = Date.now() - startedAt;
              if (/^(create_|node_transform)/.test(msg.command)) {
                sanitized.coordinateSpace = (_b = (_a = msg.params) == null ? void 0 : _a.coordinateSpace) != null ? _b : "parent";
              }
            }
            figma.ui.postMessage({
              type: "command-result",
              id: msg.id,
              result: sanitized
            });
          } catch (error) {
            const structured = getStructuredError(error);
            if (structured && typeof structured === "object") {
              structured.durationMs = Date.now() - startedAt;
            }
            figma.ui.postMessage({
              type: "command-error",
              id: msg.id,
              error: structured
            });
          } finally {
            if (commandTimeout !== void 0) clearTimeout(commandTimeout);
          }
        });
        break;
    }
  };
  figma.on("run", ({ command }) => {
  });
  function updateSettings(settings) {
    var _a;
    if (settings.serverPort) {
      state.serverPort = settings.serverPort;
    }
    if (settings.channel && typeof settings.channel === "string") {
      const key = figma.root.name || "untitled";
      const map = (_a = state.channelsByDoc) != null ? _a : {};
      if (!Object.values(map).includes(settings.channel)) {
        map[key] = settings.channel;
        state.channelsByDoc = map;
        try {
          figma.root.setPluginData("fe-channel", settings.channel);
        } catch (e) {
        }
        void persistSettings();
      }
    }
  }
  function persistSettings() {
    var _a;
    return figma.clientStorage.setAsync("settings", {
      serverPort: state.serverPort,
      channel: state.channel,
      channels: (_a = state.channelsByDoc) != null ? _a : {}
    }).catch((e) => {
      var _a2;
      console.warn("[channel] clientStorage \u5199\u5165\u5931\u8D25\uFF08\u4E0D\u5F71\u54CD\u4F7F\u7528\uFF0C\u6743\u5A01\u6570\u636E\u5728\u6587\u6863\u5185\uFF09:", (_a2 = e == null ? void 0 : e.message) != null ? _a2 : e);
    });
  }
  function generateChannelCode() {
    const characters = "abcdefghjkmnoprstuvxyz023456789";
    let result = "";
    for (let i = 0; i < 4; i++) {
      result += characters.charAt(Math.floor(Math.random() * characters.length));
    }
    return result;
  }
  async function resolveChannelForDocument() {
    var _a, _b, _c, _d, _e, _f, _g, _h;
    const key = figma.root.name || "untitled";
    try {
      const saved = await figma.clientStorage.getAsync("settings");
      if ((saved == null ? void 0 : saved.channels) && typeof saved.channels === "object") {
        state.channelsByDoc = { ...(_a = state.channelsByDoc) != null ? _a : {}, ...saved.channels };
      } else if ((saved == null ? void 0 : saved.channel) && typeof saved.channel === "string") {
        state.channelsByDoc = (_b = state.channelsByDoc) != null ? _b : {};
      }
    } catch (e) {
    }
    let code = "";
    try {
      code = figma.root.getPluginData("fe-channel");
    } catch (e) {
    }
    if (code) {
      state.channel = code;
      const map = (_c = state.channelsByDoc) != null ? _c : {};
      map[key] = code;
      state.channelsByDoc = map;
      await persistSettings();
      return true;
    }
    code = (_e = ((_d = state.channelsByDoc) != null ? _d : {})[key]) != null ? _e : "";
    if (!code) {
      try {
        const saved = await figma.clientStorage.getAsync("settings");
        const legacy = typeof (saved == null ? void 0 : saved.channel) === "string" ? saved.channel : "";
        if (legacy && !Object.values((_f = state.channelsByDoc) != null ? _f : {}).includes(legacy)) code = legacy;
      } catch (e) {
      }
    }
    if (!code) {
      code = generateChannelCode();
      state.channel = code;
      try {
        figma.root.setPluginData("fe-channel", code);
      } catch (e) {
        console.warn("[channel] setPluginData \u5931\u8D25\uFF08\u53EA\u8BFB\u6587\u6863\uFF1F\uFF09\uFF0C\u964D\u7EA7 clientStorage-only:", (_g = e == null ? void 0 : e.message) != null ? _g : e);
      }
      const map = (_h = state.channelsByDoc) != null ? _h : {};
      map[key] = code;
      state.channelsByDoc = map;
      await persistSettings();
      return false;
    }
    state.channel = code;
    try {
      figma.root.setPluginData("fe-channel", code);
    } catch (e) {
    }
    await persistSettings();
    return true;
  }
  async function handleCommand(command, params) {
    var _a, _b;
    switch (command) {
      case "get_connect_payload":
        return await getConnectPayload();
      case "node_set_fill":
        await validateSingleNodeWrite(params, { checkLocked: true });
        return await setFillColor(params);
      case "node_set_stroke":
        await validateSingleNodeWrite(params, { checkLocked: true });
        return await setStroke(params);
      case "node_set_corner_radius":
        await validateSingleNodeWrite(params, { checkLocked: true });
        return await setCornerRadius(params);
      case "node_set_auto_layout":
        await validateSingleNodeWrite(params, { checkLocked: true });
        return await setAutoLayout(params);
      case "node_bind_variable":
        await validateSingleNodeWrite(params, { checkLocked: true });
        return await setBoundVariable(params);
      case "node_rename":
        await validateSingleNodeWrite(params, { checkLocked: true });
        return await setNodeName(params);
      case "node_group":
        if (!state.allowEditNode) throw new Error(ERRORS.READ_ONLY_MODE);
        if (!params || !params.nodes || !Array.isArray(params.nodes)) throw new Error("Missing or Invalid nodes parameter");
        if (params.nodes.length > 0) {
          const firstNode = await figma.getNodeByIdAsync(params.nodes[0].nodeId);
          if (!firstNode) throw new Error(`Node ${params.nodes[0].nodeId} not found`);
          const parentId = (_a = firstNode.parent) == null ? void 0 : _a.id;
          for (const item of params.nodes) {
            if (!await checkScopeAccess(item.nodeId)) throw new Error(formatScopeError2(`Operation denied: Node ${item.nodeId} outside editable scope`));
            if (!await verifyNodeName(item.nodeId, item.nodeName)) throw new Error(ERRORS.NAME_MISMATCH);
            const node = await figma.getNodeByIdAsync(item.nodeId);
            if (node) {
              assertNotLocked(node);
              assertNotInstanceInterior(node, "grouped");
            }
            if (((_b = node.parent) == null ? void 0 : _b.id) !== parentId) {
              throw new Error(`Invalid Grouping: All nodes must share the same parent. Node "${node.name}" is under a different parent than "${firstNode.name}". Use 'insert_child' to reparent them first.`);
            }
          }
        }
        return await groupNodes(params);
      case "node_ungroup":
        await validateSingleNodeWrite(params, { checkScopeRoot: true, checkLocked: true, instanceCheckVerb: "ungrouped" });
        return await ungroupNodes(params);
      // figma-mcp-server 定制：node_reorder 同级 z-order 调整
      case "node_reorder":
        await validateSingleNodeWrite(params, { checkLocked: true, instanceCheckVerb: "reordered" });
        return await reorderNode(params);
      // figma-mcp-server 定制：node_boolean_op 同级节点布尔运算
      case "node_boolean_op": {
        if (!state.allowEditNode) throw new Error(ERRORS.READ_ONLY_MODE);
        if (!params || !Array.isArray(params.nodes)) throw new Error("Missing or Invalid nodes parameter");
        if (!state.scopeRootId) throw new Error(formatScopeError2(ERRORS.OUTSIDE_SCOPE));
        const boolScopeRoot = await figma.getNodeByIdAsync(state.scopeRootId);
        if (!boolScopeRoot) {
          throw new Error(`${ERRORS.SCOPE_DELETED} (Missing Scope Node ID: ${state.scopeRootId})`);
        }
        const strictBool = params.strictNames !== false;
        const firstBoolNode = await figma.getNodeByIdAsync(params.nodes[0] && params.nodes[0].nodeId);
        if (!firstBoolNode) throw new Error(`Node ${params.nodes[0] && params.nodes[0].nodeId} not found`);
        for (const item of params.nodes) {
          const node = await figma.getNodeByIdAsync(item && item.nodeId);
          if (!node) throw new Error(`Node ${item && item.nodeId} not found`);
          if (!checkScopeAccessRef(node, boolScopeRoot)) throw new Error(formatScopeError2(ERRORS.OUTSIDE_SCOPE));
          if (strictBool && node.name !== item.nodeName) throw new Error(ERRORS.NAME_MISMATCH);
          assertNotLocked(node);
          assertNotInstanceInterior(node, "combined");
          if (!params.parentId && firstBoolNode && node.parent !== firstBoolNode.parent) {
            throw new Error(`All nodes must share the same parent (node '${node.name}' does not)`);
          }
        }
        if (params.parentId) {
          await validateParentWrite(params, { checkLocked: true, instanceCheckVerb: "combined into" });
        }
        return await booleanOp(params);
      }
      // figma-mcp-server 定制：node_set_properties 杂项图层属性
      case "node_set_properties":
        await validateSingleNodeWrite(params, { checkLocked: true });
        return await setNodeProperties(params);
      // figma-mcp-server 定制：list_fonts 可用字体查询（只读）
      case "list_fonts":
        return await listFonts(params);
      case "node_flatten":
        await validateSingleNodeWrite(params, { checkScopeRoot: true, checkLocked: true, instanceCheckVerb: "flattened" });
        return await flattenNode(params);
      case "node_insert_child":
        if (!state.allowEditNode) throw new Error(ERRORS.READ_ONLY_MODE);
        await validateParentWrite(params, { checkLocked: true, instanceCheckVerb: "inserted into" });
        if (!await checkScopeAccess(params ? params.childId : null)) throw new Error(formatScopeError2(ERRORS.OUTSIDE_SCOPE));
        if (!await verifyNodeName(params ? params.childId : null, params ? params.childNodeName : null)) throw new Error(ERRORS.NAME_MISMATCH);
        const childNode = await figma.getNodeByIdAsync(params == null ? void 0 : params.childId);
        if (childNode) {
          assertNotLocked(childNode);
          assertNotInstanceInterior(childNode, "reparented");
        }
        return await insertChild(params);
      case "node_transform":
        await validateSingleNodeWrite(params, { checkLocked: true });
        return await transformNode(params);
      case "node_clone":
        await validateCloneWrite(params);
        return await cloneNode(params);
      case "create_shape":
        await validateParentWrite(params, { checkLocked: true, instanceCheckVerb: "appended to" });
        return await createShape(params);
      case "create_frame":
        await validateParentWrite(params, { checkLocked: true, instanceCheckVerb: "appended to" });
        return await createFrame(params);
      // figma-mcp-server 定制：create_section 分发
      case "create_section":
        await validateParentWrite(params, { checkLocked: true, instanceCheckVerb: "appended to" });
        return await createSection(params);
      case "create_text":
        await validateParentWrite(params, { checkLocked: true, instanceCheckVerb: "appended to" });
        return await createText(params);
      case "create_instance":
        await validateParentWrite(params, { checkLocked: true, instanceCheckVerb: "appended to" });
        return await createComponentInstance(params);
      case "text_set_content":
        if (!state.allowEditNode) throw new Error(ERRORS.READ_ONLY_MODE);
        if (!params || !params.text || !Array.isArray(params.text)) throw new Error("Missing or Invalid text parameter");
        if (!state.scopeRootId) throw new Error(formatScopeError2(ERRORS.OUTSIDE_SCOPE));
        const textScopeRoot = await figma.getNodeByIdAsync(state.scopeRootId);
        if (!textScopeRoot) {
          throw new Error(`${ERRORS.SCOPE_DELETED} (Missing Scope Node ID: ${state.scopeRootId})`);
        }
        assertNoDuplicateTargets(params.text);
        for (const item of params.text) {
          const node = await figma.getNodeByIdAsync(item.nodeId);
          if (!node) {
            throw new Error(`Node ${item.nodeId} not found`);
          }
          if (!checkScopeAccessRef(node, textScopeRoot)) {
            throw new Error(formatScopeError2(ERRORS.OUTSIDE_SCOPE));
          }
          if (node.name !== item.nodeName) {
            throw new Error(ERRORS.NAME_MISMATCH);
          }
          assertNotLocked(node);
          if (node.type !== "TEXT") {
            throw new Error(`Node is not a text node: ${node.id} (type: ${node.type})`);
          }
        }
        return await setMultipleTextContents(params);
      // figma-mcp-server 定制：text_replace 全局查找替换（scope/lock 由 handler 逐节点判定并产出 skipped 行）
      case "text_replace":
        return await textReplace(Object.assign({}, params, {
          scopeRootId: state.scopeRootId || void 0,
          allowEdit: !!state.allowEditNode
        }));
      case "text_set_style":
        await validateSingleNodeWrite(params, { checkLocked: true });
        return await setTextStyle(params);
      // figma-mcp-server 定制：text_set_range_style 局部富文本样式
      case "text_set_range_style":
        await validateSingleNodeWrite(params, { checkLocked: true });
        return await setTextRangeStyle(params);
      case "annotation_set":
        if (!state.allowEditNode) throw new Error(ERRORS.READ_ONLY_MODE);
        if (!params || !params.annotations || !Array.isArray(params.annotations)) throw new Error("Missing or Invalid annotations parameter");
        if (!state.scopeRootId) throw new Error(formatScopeError2(ERRORS.OUTSIDE_SCOPE));
        const annScopeRoot = await figma.getNodeByIdAsync(state.scopeRootId);
        if (!annScopeRoot) {
          throw new Error(`${ERRORS.SCOPE_DELETED} (Missing Scope Node ID: ${state.scopeRootId})`);
        }
        for (const item of params.annotations) {
          const node = await figma.getNodeByIdAsync(item.nodeId);
          if (!node) {
            throw new Error(`Node ${item.nodeId} not found`);
          }
          if (!checkScopeAccessRef(node, annScopeRoot)) {
            throw new Error(formatScopeError2(ERRORS.OUTSIDE_SCOPE));
          }
          if (node.name !== item.nodeName) {
            throw new Error(ERRORS.NAME_MISMATCH);
          }
          assertNotLocked(node);
          if (!("annotations" in node)) {
            throw new Error(`Node type ${node.type} does not support annotations`);
          }
        }
        return await setMultipleAnnotations(params);
      case "node_delete":
        if (!state.allowEditNode) throw new Error(ERRORS.READ_ONLY_MODE);
        if (!params || !params.nodes || !Array.isArray(params.nodes)) throw new Error("Missing or Invalid nodes parameter");
        if (!state.scopeRootId) throw new Error(formatScopeError2(ERRORS.OUTSIDE_SCOPE));
        const deleteScopeRoot = await figma.getNodeByIdAsync(state.scopeRootId);
        if (!deleteScopeRoot) {
          throw new Error(`${ERRORS.SCOPE_DELETED} (Missing Scope Node ID: ${state.scopeRootId})`);
        }
        assertNoDuplicateTargets(params.nodes);
        const nodeIdsToDelete = [];
        for (const item of params.nodes) {
          const node = await figma.getNodeByIdAsync(item.nodeId);
          if (!node) {
            throw new Error(`Node ${item.nodeId} not found`);
          }
          if (!checkScopeAccessRef(node, deleteScopeRoot)) {
            throw new Error(formatScopeError2(ERRORS.OUTSIDE_SCOPE));
          }
          if (node.name !== item.nodeName) {
            throw new Error(ERRORS.NAME_MISMATCH);
          }
          assertNotScopeRoot(node.id);
          assertNotLocked(node);
          assertNotInstanceInterior(node, "deleted");
          nodeIdsToDelete.push(item.nodeId);
        }
        return await deleteMultipleNodes({ nodeIds: nodeIdsToDelete });
      case "instance_set_overrides":
        if (!state.allowEditNode) throw new Error(ERRORS.READ_ONLY_MODE);
        if (params && params.targetNodes) {
          if (!Array.isArray(params.targetNodes)) {
            throw new Error("targetNodes must be an array");
          }
          if (!state.scopeRootId) throw new Error(formatScopeError2(ERRORS.OUTSIDE_SCOPE));
          const instScopeRoot = await figma.getNodeByIdAsync(state.scopeRootId);
          if (!instScopeRoot) {
            throw new Error(`${ERRORS.SCOPE_DELETED} (Missing Scope Node ID: ${state.scopeRootId})`);
          }
          if (!params.sourceInstanceId) {
            throw new Error(ERRORS.MISSING_SOURCE_INSTANCE_ID);
          }
          const sourceNode = await figma.getNodeByIdAsync(params.sourceInstanceId);
          if (!sourceNode) {
            throw new Error(`Node ${params.sourceInstanceId} not found`);
          }
          if (sourceNode.type !== "INSTANCE") {
            throw new Error(`Source node is not an instance: ${sourceNode.id} (type: ${sourceNode.type})`);
          }
          assertNoDuplicateTargets(params.targetNodes);
          for (const item of params.targetNodes) {
            const node = await figma.getNodeByIdAsync(item.nodeId);
            if (!node) {
              throw new Error(`Node ${item.nodeId} not found`);
            }
            if (!checkScopeAccessRef(node, instScopeRoot)) {
              throw new Error(formatScopeError2(`Operation denied: Target instance ${item.nodeId} outside editable scope`));
            }
            if (node.name !== item.nodeName) {
              throw new Error(ERRORS.NAME_MISMATCH);
            }
            assertNotLocked(node);
            if (node.type !== "INSTANCE") {
              throw new Error(`Target is not an instance node: ${node.id} (type: ${node.type})`);
            }
          }
          let sourceInstanceData = await getSourceInstanceData(params.sourceInstanceId);
          if (!sourceInstanceData.success) {
            notifyBestEffort(sourceInstanceData.message || "Failed to resolve source instance");
            throw new Error(sourceInstanceData.message || "Failed to resolve source instance");
          }
          const targetNodesResult = await getValidTargetInstances(params.targetNodes, instScopeRoot);
          if (!targetNodesResult.success) {
            notifyBestEffort(targetNodesResult.message);
            throw new Error(targetNodesResult.message);
          }
          return await setInstanceOverrides(
            targetNodesResult.targetInstances,
            sourceInstanceData,
            { items: params.targetNodes, scopeRoot: instScopeRoot }
          );
        }
        throw new Error(ERRORS.MISSING_TARGET_NODE_IDS);
      case "instance_set_property":
        await validateSingleNodeWrite(params, { checkLocked: true });
        return await setComponentInstanceProperty(params);
      // figma-mcp-server 定制：instance_manage（detach/reset_overrides/remove_overrides/swap_component）
      case "instance_manage":
        await validateSingleNodeWrite(params, { checkLocked: true, checkScopeRoot: params.action === "detach" });
        return await manageInstance(params);
      // figma-mcp-server 定制：node_set_visibility 批量设置 visible/locked
      case "node_set_visibility": {
        if (!state.allowEditNode) throw new Error(ERRORS.READ_ONLY_MODE);
        if (!params || !Array.isArray(params.nodes)) throw new Error("Missing or Invalid nodes parameter");
        if (!state.scopeRootId) throw new Error(formatScopeError2(ERRORS.OUTSIDE_SCOPE));
        const visScopeRoot = await figma.getNodeByIdAsync(state.scopeRootId);
        if (!visScopeRoot) {
          throw new Error(`${ERRORS.SCOPE_DELETED} (Missing Scope Node ID: ${state.scopeRootId})`);
        }
        assertNoDuplicateTargets(params.nodes);
        const strictVis = params.strictNames !== false;
        for (const item of params.nodes) {
          const node = await figma.getNodeByIdAsync(item ? item.nodeId : null);
          if (!node) {
            throw new Error(`Node ${item && item.nodeId} not found`);
          }
          if (!checkScopeAccessRef(node, visScopeRoot)) {
            throw new Error(formatScopeError2(ERRORS.OUTSIDE_SCOPE));
          }
          if (strictVis && node.name !== item.nodeName) {
            throw new Error(ERRORS.NAME_MISMATCH);
          }
          const lockedAncestor = node.parent ? findLockedAncestor(node.parent) : null;
          if (lockedAncestor) {
            throw new Error(`Operation Denied: Node '${node.name}' (or one of its ancestors, '${lockedAncestor.name}') is locked. Unlock the layer in Figma, or ask the user to unlock it, before editing.`);
          }
          const unlockSelf = item && item.locked === false;
          const idempotentRelock = item && item.locked === true && item.visible === void 0 && node.locked === true;
          if (!unlockSelf && !idempotentRelock) {
            assertNotLocked(node);
          }
        }
        return await setNodeVisibility(params);
      }
      case "component_manage_property":
        await validateSingleNodeWrite(params, { checkLocked: true, checkRemoteAsset: true });
        return await manageComponentProperty(params);
      case "component_delete_property":
        await validateSingleNodeWrite(params, { checkLocked: true, checkRemoteAsset: true });
        return await deleteComponentProperty(params);
      case "page_info":
        return await getPagesInfo(params);
      // figma-mcp-server 定制：use_figma 只读脚本执行（最小版本）
      case "use_figma":
        return await executeFigmaScript(params);
      case "node_info":
        const effectiveNodeIds = params && params.nodeIds && Array.isArray(params.nodeIds) && params.nodeIds.length > 0 ? params.nodeIds : state.scopeRootId ? [state.scopeRootId] : [];
        if (effectiveNodeIds.length === 0 && !state.allowEditNode) {
          return { nodes: [] };
        }
        return await getNodesInfo(Object.assign({}, params, {
          nodeIds: effectiveNodeIds,
          commandId: params && params.commandId ? params.commandId : generateCommandId()
        }));
      case "style_list":
        return await getStyles();
      case "component_list":
        return await getComponents(params);
      case "node_export_visual":
        return await exportNodeAsImage(params);
      // figma-mcp-server 定制：对齐官方 Figma MCP 的三个只读工具
      case "get_variable_defs":
        return await getVariableDefs(params || {});
      case "get_screenshot":
        return await getScreenshot(params || {});
      case "get_metadata":
        return await getMetadata(params || {});
      case "find_nodes": {
        const findParams = params ? params : {};
        const hasRoot = findParams.nodeId && typeof findParams.nodeId === "string" || Array.isArray(findParams.nodeIds) && findParams.nodeIds.length > 0;
        if (!hasRoot && state.scopeRootId) {
          return await findNodes(Object.assign({}, findParams, { nodeId: state.scopeRootId }));
        }
        return await findNodes(findParams);
      }
      case "annotation_list":
        return await getAnnotations(params);
      case "instance_get_overrides":
        if (!params || !params.instanceNodeId) {
          throw new Error("Missing instanceNodeId parameter");
        }
        const instanceNode = await figma.getNodeByIdAsync(params.instanceNodeId);
        if (!instanceNode) {
          throw new Error(`Instance node not found with ID: ${params.instanceNodeId}`);
        }
        return await getInstanceOverrides(instanceNode);
      case "reaction_list":
        if (!params || !params.nodeIds || !Array.isArray(params.nodeIds)) {
          throw new Error(ERRORS.MISSING_NODE_IDS);
        }
        return await getReactions(params.nodeIds);
      case "reaction_update":
        await validateSingleNodeWrite(params, { checkLocked: true });
        return await updateReactions(params);
      case "view_navigate":
        return await viewNavigate(params);
      // figma-mcp-server 定制：视口读写
      case "viewport_get":
        return await getViewport(params);
      case "viewport_set":
        return await setViewport(params);
      case "selection_get":
        return await getSelection(params);
      // figma-mcp-server 定制：node_set_constraints 经典布局约束
      case "node_set_constraints":
        await validateSingleNodeWrite(params, { checkLocked: true });
        return await setNodeConstraints(params);
      // figma-mcp-server 定制：page_manage 页面管理（需可编辑连接；禁止删除包含当前编辑范围根节点的页面）
      case "page_manage": {
        if (!state.allowEditNode) throw new Error(ERRORS.READ_ONLY_MODE);
        if (!params || typeof params.action !== "string") throw new Error("Missing action parameter");
        if (params.action === "delete") {
          if (!params.pageId) throw new Error("Missing pageId parameter for action 'delete'");
          const scopeRoot = state.scopeRootId ? await figma.getNodeByIdAsync(state.scopeRootId) : null;
          if (scopeRoot) {
            const scopePage = scopeRoot.type === "PAGE" ? scopeRoot : getContainingPageNode(scopeRoot);
            if (scopePage && scopePage.id === params.pageId) {
              throw new Error("Operation Denied: Cannot delete the page containing the current Editable Scope root; re-scope to another page first or ask the user to select a different scope.");
            }
          }
        }
        return await managePage(params);
      }
      case "variable_list":
        return await getVariables(params);
      case "variable_manage":
        if (!state.allowEditVariable) throw new Error(ERRORS.VARIABLE_EDITS_DISABLED);
        return await handleVariableRequest(params);
      case "variable_delete":
        if (!state.allowEditVariable) throw new Error(ERRORS.VARIABLE_EDITS_DISABLED);
        return await deleteVariables(params);
      case "style_manage":
        if (!state.allowEditStyle) throw new Error(ERRORS.STYLE_EDITS_DISABLED);
        return await createStyle(params);
      case "style_delete":
        if (!state.allowEditStyle) throw new Error(ERRORS.STYLE_EDITS_DISABLED);
        return await deleteStyle(params);
      case "node_apply_style":
        await validateSingleNodeWrite(params, { checkLocked: true });
        return await applyStyle(params);
      case "create_component":
        await validateSingleNodeWrite(params, {
          checkScopeRoot: true,
          checkLocked: true,
          instanceCheckVerb: "converted to a component"
        });
        return await createComponent(params);
      case "create_component_set": {
        if (!state.allowEditNode) throw new Error(ERRORS.READ_ONLY_MODE);
        if (!state.scopeRootId) throw new Error(formatScopeError2(ERRORS.OUTSIDE_SCOPE));
        const compSetScopeRoot = await figma.getNodeByIdAsync(state.scopeRootId);
        if (!compSetScopeRoot) {
          throw new Error(`${ERRORS.SCOPE_DELETED} (Missing Scope Node ID: ${state.scopeRootId})`);
        }
        const plan = await validateCreateComponentSetPlan(params, compSetScopeRoot);
        return await createComponentSet(plan);
      }
      case "create_svg":
        await validateParentWrite(params, { checkLocked: true, instanceCheckVerb: "appended to" });
        return await createNodeFromSvg(params);
      case "node_set_effects":
        await validateSingleNodeWrite(params, { checkLocked: true });
        return await setEffects(params);
      default:
        throw new Error(`Unknown command: ${command}`);
    }
  }
})();
