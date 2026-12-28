/* Measures private regions on a page (inputs, iframes, printed PII, saved-address radio cards,
 * and multi-node address containers) so screenshots can be painted over before leaving the browser.
 * Injected into the tab's isolated world alongside parse.js, domWalk.js, highlight.js and extract.js. */
(/** @param {any} root */ function (root) {
  "use strict";

  const cjsRequire =
    typeof module === "object" && module && typeof /** @type {any} */ (module).require === "function"
      ? /** @type {any} */ (module).require.bind(module)
      : typeof root.require === "function"
        ? root.require
        : null;
  const fallbackParse = cjsRequire ? cjsRequire("./parse.js") : null;

  /** @returns {any} */
  function getParse() {
    return root.DarkLensParse || fallbackParse;
  }

  const MAX_SENSITIVE_CONTAINER_TEXT = 220;
  const TOTAL_LABEL_RE = /\b(?:grand\s+)?total\b|\bamount\s+due\b|\bamount\s+payable\b|\byou\s+pay\b|\bto\s+pay\b/i;
  const NON_TOTAL_RE = /\b(?:total\s+(?:savings?|discounts?|items?|mrp(?:\s+price)?)|you\s+save|saved?\s+in\s+total)\b/i;
  const SUBTOTAL_RE = /\b(?:sub\s*-?\s*total|items?\s+total)\b/i;
  const SENSITIVE_CONTAINER_SELECTOR = "label, [role=radio], address, p, div, li, section";
  const SEMANTIC_ADDRESS_CONTAINER_SELECTOR = "label, [role=radio], address";
  const EXPLICIT_ADDRESS_HEADING_RE = /\b(?:deliver(?:y|ing)?\s+(?:to|address)|shipping\s+address|billing\s+address)\b/i;
  const FIELD_SELECTOR = [
    "input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset])",
    "textarea",
    "select",
    "[contenteditable]:not([contenteditable=false])",
    "[role=textbox]",
    "iframe"
  ].join(",");

  /** @type {Record<string, string>} */
  const LABELS = {
    email: "Email address",
    upi: "UPI id",
    code: "One-time code",
    phone: "Phone number",
    card: "Card number",
    aadhaar: "Aadhaar number",
    gstin: "GSTIN",
    pan: "PAN number",
    address: "Address / delivery details"
  };

  /** @typedef {{ x: number, y: number, width: number, height: number, kind: "input" | "frame" | "text", label: string, toggleable: boolean, inputType?: string, pattern?: string }} PrivateRegion */
  /** @typedef {PrivateRegion & { _el?: Element }} TrackedTextRegion */

  /** @param {any} ctx @param {Element} containerEl @param {Element | null} [knownTotalEl] @returns {boolean} */
  function containsTotalRow(ctx, containerEl, knownTotalEl) {
    if (knownTotalEl && ctx.holds(containerEl, knownTotalEl)) return true;
    const P = getParse();
    let found = false;
    ctx.walk(containerEl, (/** @type {Node} */ node) => {
      if (found || node.nodeType !== Node.ELEMENT_NODE) return;
      const el = /** @type {Element} */ (node);
      if (!ctx.isVisible(el)) return;
      const text = P.cleanText(ctx.textOf(el));
      if (
        text.length <= 80 &&
        TOTAL_LABEL_RE.test(text) &&
        !SUBTOTAL_RE.test(text) &&
        !NON_TOTAL_RE.test(text) &&
        !ctx.isInLink(el) &&
        !ctx.isStruck(el) &&
        P.findAmounts(text).length > 0
      ) {
        found = true;
      }
    });
    return found;
  }

  /* Everything that may hold someone's details, in viewport pixels.
   * kind "input"/"frame": typed fields and embedded frames (never shown again).
   * kind "text": details printed on the page (shopper may choose to show again).
   * Returns { regions, containers } where containers are promoted saved-address / multi-node containers. */
  /** @param {any} ctx @param {Array<{ node: Text, el: Element }>} [precomputedTextNodes] @param {Element | null} [knownTotalEl] @returns {{ regions: PrivateRegion[], containers: Element[] }} */
  function measurePrivateRegions(ctx, precomputedTextNodes, knownTotalEl) {
    const P = getParse();
    /** @type {PrivateRegion[]} */ const fieldRegions = [];
    /** @type {Element[]} */ const fieldEls = [];

    for (const el of ctx.findAll(FIELD_SELECTOR)) {
      if (!ctx.isVisible(el)) continue;
      fieldEls.push(el);
      const rect = ctx.rectOf(el);
      if (ctx.inViewport(rect)) {
        const frame = el.tagName === "IFRAME";
        const rawLabel = frame ? "Embedded frame" : P.cleanText(ctx.textOf(ctx.labelFor(el) || el)).slice(0, 40) || "Field";
        const label = frame ? rawLabel : P.maskSensitiveText(rawLabel) || "Field";
        fieldRegions.push({
          x: rect.left, y: rect.top, width: rect.width, height: rect.height,
          kind: frame ? "frame" : "input", inputType: /** @type {HTMLInputElement} */ (el).type, label, toggleable: false
        });
      }
    }

    /** @type {Array<{ node: Text, el: Element }>} */
    const allTextNodes = precomputedTextNodes || ctx.visibleTextNodes();
    /** @type {WeakSet<Node>} */ const matchedNodes = new WeakSet();
    /** @type {TrackedTextRegion[]} */ let textRegions = [];

    for (const { node, el } of allTextNodes) {
      const pattern = P.sensitiveKind(node.data);
      if (!pattern) continue;
      matchedNodes.add(node);
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (ctx.inViewport(rect)) {
          textRegions.push({
            x: rect.left, y: rect.top, width: rect.width, height: rect.height,
            kind: "text", label: LABELS[pattern], pattern, toggleable: true, _el: el
          });
        }
      }
    }

    // Inspect compact block containers for saved-address radio cards and multi-node split addresses.
    /** @type {Element[]} */
    const candidates = ctx.findAll(SENSITIVE_CONTAINER_SELECTOR).filter(
      (/** @type {Element} */ el) => el !== document.body && ctx.isVisible(el)
    );
    /** @type {WeakMap<Element, string>} */ const candidatePattern = new WeakMap();
    /** @type {WeakSet<Element>} */ const candidateAddress = new WeakSet();
    for (const el of candidates) {
      const clean = P.cleanText(ctx.textOf(el));
      if (clean && clean.length <= MAX_SENSITIVE_CONTAINER_TEXT) {
        const pattern = P.sensitiveKind(clean);
        if (pattern) {
          candidatePattern.set(el, pattern);
          if (pattern === "address" || P.maskSensitiveText(clean).startsWith("[hidden address]")) {
            candidateAddress.add(el);
          }
        }
      }
    }

    /** @type {Element[]} */ const promotedContainers = [];
    for (const el of candidates) {
      const pattern = candidatePattern.get(el);
      if (!pattern || promotedContainers.some((covered) => ctx.holds(covered, el))) continue;
      if (fieldEls.some((field) => ctx.holds(el, field)) || containsTotalRow(ctx, el, knownTotalEl)) continue;
      const rect = ctx.rectOf(el);
      if (!ctx.inViewport(rect)) continue;
      const insideNodes = allTextNodes.filter((item) => ctx.holds(el, item.el));
      if (!insideNodes.length) continue;
      const matchedInside = insideNodes.filter((item) => matchedNodes.has(item.node));
      if (matchedInside.length === insideNodes.length) continue;

      const isSemantic = el.matches(SEMANTIC_ADDRESS_CONTAINER_SELECTOR);
      const isAddressCard = candidateAddress.has(el);
      const matchingDescendant = candidates.some((other) => other !== el && candidatePattern.has(other) && ctx.holds(el, other));

      let shouldPromote = false;
      if (isSemantic) {
        const hasNestedSemantic = candidates.some(
          (other) => other !== el && other.matches(SEMANTIC_ADDRESS_CONTAINER_SELECTOR) && candidatePattern.has(other) && ctx.holds(el, other)
        );
        shouldPromote = !hasNestedSemantic;
      } else if (!matchingDescendant) {
        // Minimal block container: split PII/address or address block with uncovered sibling inline text (e.g. name).
        shouldPromote = matchedInside.length === 0 || isAddressCard;
      } else if (isAddressCard) {
        // Multi-line address card wrapped in a div/section with an explicit "Delivering to" / "Shipping address" heading
        // (including delivery cards that also print a phone number alongside the street and PIN).
        const hasSemanticDescendant = candidates.some(
          (other) => other !== el && other.matches(SEMANTIC_ADDRESS_CONTAINER_SELECTOR) && candidatePattern.has(other) && ctx.holds(el, other)
        );
        const uncoveredHasHeading = insideNodes.some((item) => !matchedNodes.has(item.node) && EXPLICIT_ADDRESS_HEADING_RE.test(item.node.data));
        const childHasHeading = candidates.some(
          (other) => other !== el && ctx.holds(el, other) && candidateAddress.has(other) && EXPLICIT_ADDRESS_HEADING_RE.test(P.cleanText(ctx.textOf(other)))
        );
        shouldPromote = !hasSemanticDescendant && uncoveredHasHeading && !childHasHeading;
      }
      if (!shouldPromote) continue;

      const regionPattern = isAddressCard ? "address" : pattern;
      // Deduplicate any child text-node rects already inside this promoted container.
      textRegions = textRegions.filter((region) => !region._el || !ctx.holds(el, region._el));
      textRegions.push({
        x: rect.left, y: rect.top, width: rect.width, height: rect.height,
        kind: "text", label: LABELS[regionPattern], pattern: regionPattern, toggleable: true, _el: el
      });
      promotedContainers.push(el);
    }

    /** @type {PrivateRegion[]} */
    const cleanedTextRegions = textRegions.map(({ _el, ...region }) => region);
    return { regions: [...fieldRegions, ...cleanedTextRegions], containers: promotedContainers };
  }

  const api = {
    FIELD_SELECTOR, LABELS, SENSITIVE_CONTAINER_SELECTOR, SEMANTIC_ADDRESS_CONTAINER_SELECTOR,
    EXPLICIT_ADDRESS_HEADING_RE, MAX_SENSITIVE_CONTAINER_TEXT, measurePrivateRegions
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  root.DarkLensPiiRegions = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
