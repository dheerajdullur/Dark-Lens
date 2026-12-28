/* DOM traversal, Shadow DOM helpers, layout/style/text caches, and CSS ::before currency reading.
 * Injected into the tab's isolated world alongside parse.js, piiRegions.js, highlight.js and extract.js. */
(/** @param {any} root */ function (root) {
  "use strict";

  const cjsRequire =
    typeof module === "object" && module && typeof /** @type {any} */ (module).require === "function"
      ? /** @type {any} */ (module).require.bind(module)
      : typeof root.require === "function"
        ? root.require
        : null;
  const fallbackParse = cjsRequire ? cjsRequire("./parse.js") : null;
  const MAX_LABEL_TEXT = 200;
  const PSEUDO_CURRENCY_RE = /^(?:₹|Rs\.?|INR)\s*$/i;
  const LEADING_CURRENCY_RE = /^(?:₹|Rs\.?|INR)/i;
  const SKIP_TEXT_TAG_RE = /^(?:SCRIPT|STYLE|TEMPLATE|NOSCRIPT)$/;

  /** @returns {any} */
  function getParse() {
    return root.DarkLensParse || fallbackParse;
  }

  /** Decodes a CSS ::before `content` string into a currency prefix (₹, Rs., INR) or "".
   * @param {string} raw @returns {string} */
  function parsePseudoCurrency(raw) {
    if (typeof raw !== "string") return "";
    const trimmed = raw.trim();
    if (!trimmed || trimmed === "none" || trimmed === "normal") return "";
    let unquoted = trimmed;
    if (
      unquoted.length >= 2 &&
      ((unquoted[0] === '"' && unquoted[unquoted.length - 1] === '"') ||
        (unquoted[0] === "'" && unquoted[unquoted.length - 1] === "'"))
    ) {
      unquoted = unquoted.slice(1, -1);
    }
    const decoded = unquoted
      .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
      .replace(/\\([0-9a-fA-F]{1,6})[ \t\r\n\f]?/g, (_, hex) => {
        const code = parseInt(hex, 16);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
      });
    return PSEUDO_CURRENCY_RE.test(decoded) ? decoded : "";
  }

  /* Web components: the panel's isolated world may open closed shadow roots too. */
  /** @param {Element} el @returns {ShadowRoot | null} */
  function shadowOf(el) {
    const dom = root.chrome && root.chrome.dom;
    return dom && dom.openOrClosedShadowRoot && el instanceof HTMLElement
      ? dom.openOrClosedShadowRoot(el)
      : el.shadowRoot || null;
  }

  /* The parent on screen: out of a shadow root it is the component that holds it. */
  /** @param {Node | null} node @returns {Element | null} */
  function parentOf(node) {
    if (!node) return null;
    return node.parentElement || (node.parentNode && /** @type {any} */ (node.parentNode).host) || null;
  }

  /** @param {Node | null} container @param {Node | null} node @returns {boolean} */
  function holds(container, node) {
    for (let probe = node; probe; probe = parentOf(probe)) {
      if (probe === container) return true;
    }
    return false;
  }

  /** @param {Element | null} el @returns {boolean} */
  function isInLink(el) {
    for (let node = el; node; node = parentOf(node)) {
      if (node.matches("a, button")) return true;
    }
    return false;
  }

  /* Calls visit(node) for every element and text node below start, shadow roots included. */
  /** @param {Node} start @param {(node: Node) => void} visit */
  function walk(start, visit) {
    const shadow = start.nodeType === Node.ELEMENT_NODE ? shadowOf(/** @type {Element} */ (start)) : null;
    for (const parent of shadow ? [shadow, start] : [start]) {
      for (const child of parent.childNodes) {
        if (child.nodeType === Node.ELEMENT_NODE || child.nodeType === Node.TEXT_NODE) {
          visit(child);
          walk(child, visit);
        }
      }
    }
  }

  /** @param {string} selector @returns {Element[]} */
  function findAll(selector) {
    /** @type {Element[]} */
    const out = [];
    if (!document.body) return out;
    walk(document.body, (node) => {
      if (node.nodeType === Node.ELEMENT_NODE && /** @type {Element} */ (node).matches(selector)) {
        out.push(/** @type {Element} */ (node));
      }
    });
    return out;
  }

  /* Whether a comes after b. Nodes in different shadow roots are compared where their components meet. */
  /** @param {Node} a @param {Node} b @returns {boolean} */
  function isAfter(a, b) {
    /** @param {Node} node @returns {Node[]} */
    const up = (node) => {
      const path = [node];
      while (/** @type {any} */ (node.getRootNode()).host) {
        node = /** @type {any} */ (node.getRootNode()).host;
        path.push(node);
      }
      return path;
    };
    const others = up(b);
    for (const own of up(a)) {
      const other = others.find((node) => node.getRootNode() === own.getRootNode());
      if (other) {
        return own === other ? own !== a : Boolean(own.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_PRECEDING);
      }
    }
    return false;
  }

  /** @param {{ el: Element }} a @param {{ el: Element }} b @returns {number} */
  function inDocumentOrder(a, b) {
    return a.el === b.el ? 0 : isAfter(a.el, b.el) ? 1 : -1;
  }

  /** @param {Element} el @param {Array<Element | null>} containers @returns {boolean} */
  function isInsideAny(el, containers) {
    return containers.some((container) => Boolean(container) && holds(container, el));
  }

  /** @param {Element} el @returns {string} */
  function ownText(el) {
    let text = "";
    for (const child of el.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) text += /** @type {Text} */ (child).data + " ";
    }
    return getParse().cleanText(text);
  }

  /** @param {Element} el @returns {string} */
  function accessibleName(el) {
    return getParse().maskSensitiveText(el.getAttribute("aria-label") || el.getAttribute("title") || "");
  }

  /** @param {DOMRect | { left: number, top: number, right: number, bottom: number, width: number, height: number }} rect @returns {boolean} */
  function inViewport(rect) {
    return rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.bottom > 0 && rect.left < window.innerWidth && rect.top < window.innerHeight;
  }

  const sharedHelpers = {
    shadowOf, parentOf, holds, isInLink, walk, findAll,
    isAfter, inDocumentOrder, isInsideAny, ownText, accessibleName, inViewport
  };

  /* Per-call WeakMap caches so large DOM trees avoid repeated layout/style/text/::before recomputation. */
  function createDomContext() {
    /** @type {WeakMap<Element, CSSStyleDeclaration>} */ const styleCache = new WeakMap();
    /** @type {WeakMap<Element, DOMRect>} */ const rectCache = new WeakMap();
    /** @type {WeakMap<Element, boolean>} */ const visibleCache = new WeakMap();
    /** @type {WeakMap<Element, string>} */ const textCache = new WeakMap();
    /** @type {WeakMap<Element, string>} */ const pseudoPrefixCache = new WeakMap();

    /** @param {Element} el @returns {CSSStyleDeclaration} */
    function computedStyle(el) {
      let style = styleCache.get(el);
      if (!style) {
        style = getComputedStyle(el);
        styleCache.set(el, style);
      }
      return style;
    }

    /** @param {Element} el @returns {DOMRect} */
    function rectOf(el) {
      let rect = rectCache.get(el);
      if (!rect) {
        rect = el.getBoundingClientRect();
        rectCache.set(el, rect);
      }
      return rect;
    }

    /** @param {Element | null} el @returns {string} */
    function pseudoCurrencyPrefix(el) {
      if (!el || el.nodeType !== Node.ELEMENT_NODE) return "";
      if (pseudoPrefixCache.has(el)) return /** @type {string} */ (pseudoPrefixCache.get(el));
      let prefix = "";
      try {
        const pseudo = typeof getComputedStyle === "function" ? getComputedStyle(el, "::before") : null;
        if (pseudo && typeof pseudo.content === "string") prefix = parsePseudoCurrency(pseudo.content);
      } catch (_) {
        prefix = "";
      }
      pseudoPrefixCache.set(el, prefix);
      return prefix;
    }

    /** @param {Element | null} el @returns {boolean} */
    function isVisible(el) {
      if (!el) return false;
      if (visibleCache.has(el)) return /** @type {boolean} */ (visibleCache.get(el));
      let visible = false;
      if (el.isConnected && !el.closest("script, style, noscript, template, head")) {
        const style = computedStyle(el);
        if (style.display !== "none" && style.visibility !== "hidden" && style.visibility !== "collapse" && Number(style.opacity) !== 0) {
          const rect = rectOf(el);
          visible = rect.width > 0 && rect.height > 0;
        }
      }
      visibleCache.set(el, visible);
      return visible;
    }

    /** @returns {Element[]} */
    function visibleElements() {
      /** @type {Element[]} */ const out = [];
      if (!document.body) return out;
      walk(document.body, (node) => {
        if (node.nodeType === Node.ELEMENT_NODE && isVisible(/** @type {Element} */ (node))) {
          out.push(/** @type {Element} */ (node));
        }
      });
      return out;
    }

    /** @param {Node} [start] @returns {Array<{ node: Text, el: Element }>} */
    function visibleTextNodes(start) {
      /** @type {Array<{ node: Text, el: Element }>} */ const out = [];
      const rootNode = start || document.body;
      if (!rootNode) return out;
      walk(rootNode, (node) => {
        if (node.nodeType === Node.TEXT_NODE && /\S/.test(/** @type {Text} */ (node).data)) {
          const el = parentOf(node);
          if (el && isVisible(el)) out.push({ node: /** @type {Text} */ (node), el });
        }
      });
      return out;
    }

    /* The element's text as a reader sees it: line breaks become spaces, shadow roots are included,
     * and CSS ::before currency symbols (₹ / Rs. / INR) are prepended so totals and line labels see them. */
    /** @param {Element | null} el @returns {string} */
    function textOf(el) {
      if (!el) return "";
      if (textCache.has(el)) return /** @type {string} */ (textCache.get(el));
      let text = "";
      if (!SKIP_TEXT_TAG_RE.test(el.tagName)) {
        const slotted = el.tagName === "SLOT" ? /** @type {HTMLSlotElement} */ (el).assignedNodes() : [];
        for (const child of slotted.length ? slotted : (shadowOf(el) || el).childNodes) {
          if (child.nodeType === Node.TEXT_NODE) {
            text += /** @type {Text} */ (child).data;
          } else if (child.nodeType === Node.ELEMENT_NODE) {
            const childEl = /** @type {Element} */ (child);
            if (childEl.tagName === "BR") {
              text += " ";
            } else {
              const part = textOf(childEl);
              text += part && text && /[A-Za-z0-9]$/.test(text) && /^[A-Za-z]/.test(part) && pseudoCurrencyPrefix(childEl) ? " " + part : part;
            }
          }
        }
        const prefix = pseudoCurrencyPrefix(el);
        if (prefix && !LEADING_CURRENCY_RE.test(text.trimStart())) {
          const normPrefix = prefix.replace(/\s+$/, (ws) => (ws ? " " : ""));
          text = (/^\s/.test(text) ? " " : "") + normPrefix + text.trimStart();
        }
      }
      textCache.set(el, text);
      return text;
    }

    /* Walks up to the first opaque background; partly transparent layers are blended into it. */
    /** @param {Element} el @returns {{ r: number, g: number, b: number }} */
    function effectiveBackground(el) {
      const P = getParse();
      /** @type {Array<{ r: number, g: number, b: number, a: number }>} */ const layers = [];
      for (let node = /** @type {Element | null} */ (el); node; node = parentOf(node)) {
        const colour = P.parseColour(computedStyle(node).backgroundColor);
        if (colour && colour.a > 0) {
          layers.push(colour);
          if (colour.a === 1) break;
        }
      }
      let base = { r: 255, g: 255, b: 255 };
      for (const layer of layers.reverse()) {
        base = {
          r: layer.r * layer.a + base.r * (1 - layer.a),
          g: layer.g * layer.a + base.g * (1 - layer.a),
          b: layer.b * layer.a + base.b * (1 - layer.a)
        };
      }
      return base;
    }

    /** @param {Element} el @returns {Array<{ font: number, contrast: number | null }>} */
    function textParts(el) {
      const P = getParse();
      /** @type {Array<{ font: number, contrast: number | null }>} */ const parts = [];
      for (const { el: holder } of visibleTextNodes(el)) {
        const style = computedStyle(holder);
        parts.push({ font: parseFloat(style.fontSize), contrast: P.contrastRatio(style.color, effectiveBackground(holder)) });
      }
      return parts;
    }

    /* Font size and contrast of the text inside an element, judged by its largest or smallest text. */
    /** @param {Element} el @param {(a: number, b: number) => number} choose @returns {{ font: number, contrast: number | null }} */
    function mainStyle(el, choose) {
      /** @type {number | null} */ let font = null;
      /** @type {number | null} */ let contrast = null;
      for (const part of textParts(el)) {
        if (font === null || choose(part.font, font) === part.font) {
          font = part.font;
          contrast = part.contrast;
        }
      }
      return { font: font === null ? NaN : Math.round(font), contrast };
    }

    /** @param {Element} el @returns {boolean} */
    function isStruck(el) {
      for (let node = /** @type {Element | null} */ (el); node && node !== document.body; node = parentOf(node)) {
        if (computedStyle(node).textDecorationLine.indexOf("line-through") !== -1) return true;
      }
      return false;
    }

    /** @param {Element} el @returns {Element | null} */
    function labelFor(el) {
      const P = getParse();
      const inputEl = /** @type {HTMLInputElement} */ (el);
      if (inputEl.labels && inputEl.labels.length) return inputEl.labels[0];
      const ancestor = el.closest("label");
      if (ancestor) return ancestor;
      const labelledBy = el.getAttribute("aria-labelledby");
      if (labelledBy) {
        const firstId = labelledBy.trim().split(/\s+/)[0];
        if (firstId) {
          const rootNode = /** @type {any} */ (el.getRootNode());
          const target = rootNode && typeof rootNode.getElementById === "function" ? rootNode.getElementById(firstId) : null;
          if (target) return target;
        }
      }
      let node = parentOf(el);
      while (node && node !== document.body && P.cleanText(textOf(node)).length > MAX_LABEL_TEXT) {
        node = parentOf(node);
      }
      return node && node !== document.body ? node : null;
    }

    return Object.assign(
      {
        styleCache, rectCache, visibleCache, textCache, pseudoPrefixCache,
        computedStyle, rectOf, pseudoCurrencyPrefix, isVisible, visibleElements,
        visibleTextNodes, textOf, effectiveBackground, textParts, mainStyle, isStruck, labelFor
      },
      sharedHelpers
    );
  }

  const api = Object.assign({ createDomContext, parsePseudoCurrency, PSEUDO_CURRENCY_RE }, sharedHelpers);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.DarkLensDomWalk = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
