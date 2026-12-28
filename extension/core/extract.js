/* Reads a page for DarkLens. The engine injects this file into the tab's isolated world.
 *
 * It reads only what a shopper can already see: text, tick boxes, prices and countdowns. It never
 * reads what someone typed into a field. The elements behind each control id stay here, in the
 * page, so a control can be outlined later without sending anything more.
 *
 * Output of describe():
 *   page_type      "checkout" | "sale" | "none"
 *   time_ms        the page's visible Demo time, else the real clock
 *   timer_seconds  whole seconds on the countdown, 0 when a sale shows none
 *   price          the most prominent amount on a sale page, else null
 *   displayed_total, lines, controls   the checkout in the backend's contract shape
 *   private_regions  boxes (viewport CSS pixels) to paint over in a screenshot, each with a kind
 *   viewport       innerWidth and innerHeight when the regions were measured
 */
(function (root) {
  "use strict";

  const P = root.DarkLensParse;

  const MAX_CONTROLS = 300;
  const MAX_TEXT = 200;
  const MAX_ROW_TEXT = 160;
  const MAX_SENSITIVE_CONTAINER_TEXT = 220;
  const TOTAL_LABEL_RE = /\b(?:grand\s+)?total\b|\bamount\s+due\b|\bamount\s+payable\b|\byou\s+pay\b/i;
  const NON_TOTAL_RE = /\b(?:total\s+(?:savings?|discounts?|items?|mrp(?:\s+price)?)|you\s+save|saved?\s+in\s+total)\b/i;
  const SUBTOTAL_RE = /\bsub\s*-?\s*total\b/i;
  const TIMER_CONTEXT_RE = /\b(?:ends?|left|remaining|hurry|closing|only|until|expire[sd]?)\b/i;
  const OFFER_ENDED_RE = /\b(?:offer|sale|deal)\s+(?:has\s+)?ended\b/i;
  const DEMO_TIME_RE = /demo\s*time/i;
  const IGNORED_AMOUNT_PREFIX_RE = /\b(?:save|saving|saved|off|mrp|was)\s*:?\s*$/i;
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

  // Filled by describe(): the element behind each control id, and the elements whose text a control already carries.
  let elements = new Map();
  let carried = new WeakSet();

  // Per-call caches so large DOM trees avoid repeated layout/style/text recomputation.
  let styleCache = new WeakMap();
  let rectCache = new WeakMap();
  let visibleCache = new WeakMap();
  let textCache = new WeakMap();

  function resetCaches() {
    styleCache = new WeakMap();
    rectCache = new WeakMap();
    visibleCache = new WeakMap();
    textCache = new WeakMap();
  }

  function computedStyle(el) {
    let style = styleCache.get(el);
    if (!style) {
      style = getComputedStyle(el);
      styleCache.set(el, style);
    }
    return style;
  }

  function rectOf(el) {
    let rect = rectCache.get(el);
    if (!rect) {
      rect = el.getBoundingClientRect();
      rectCache.set(el, rect);
    }
    return rect;
  }

  function describe() {
    resetCaches();
    elements = new Map();
    carried = new WeakSet();
    const now = Date.now();
    const base = {
      url: location.href,
      title: document.title,
      time_ms: now,
      demo_time: null,
      has_timer: false,
      has_price: false,
      timer_seconds: 0,
      timer_control: null,
      price: null,
      displayed_total: null,
      total_control: null,
      controls: [],
      lines: [],
      private_regions: [],
      tab_hidden: Boolean(document.hidden),
      viewport: { width: window.innerWidth, height: window.innerHeight }
    };
    if (!document.body) {
      return Object.assign(base, { page_type: "none" });
    }

    const elementsInOrder = visibleElements();
    const textNodes = visibleTextNodes();
    const occurrences = amountOccurrences(textNodes);
    const total = findTotalRow(elementsInOrder, occurrences);
    const tickables = collectTickables();

    const entries = [];
    const lines = [];

    function addEntry(el, control) {
      const entry = { el, control };
      entries.push(entry);
      carried.add(el);
      return entry;
    }

    function pushLine(entry, label, text, members, optional) {
      const period = P.periodOf(text);
      const intro = period === "monthly" ? P.introRateOf(text) : null;
      const line = {
        entry,
        label,
        amount: intro ? intro.regular_amount : pickLineAmount(text, members),
        period,
        optional
      };
      if (intro) {
        line.intro_amount = intro.intro_amount;
        line.intro_months = intro.intro_months;
        line.intro_is_total = intro.intro_is_total;
      }
      lines.push(line);
    }

    // 1. Tick boxes carry their label's text and their ticked state.
    for (const tickable of tickables) {
      const entry = addEntry(tickable.labelEl || tickable.el, {
        text: tickable.text,
        kind: tickable.kind,
        checked: tickable.checked,
        font_px: round(tickable.font),
        contrast: tickable.contrast
      });
      tickable.entry = entry;
    }

    // 2. Price rows: every amount before the total, inside the box that holds the total.
    // Walk up up to 3 ancestors if the total sits inside a wrapper div/tfoot with no sibling prices.
    let summaryRoot = total ? parentOf(total.el) : null;
    if (total && summaryRoot) {
      for (let depth = 0; depth < 3 && summaryRoot && summaryRoot !== document.body; depth++) {
        const hasSiblingPrice = occurrences.some(
          (occ) => !occ.struck && !isAfter(occ.el, total.el) && holds(summaryRoot, occ.el) && !holds(total.el, occ.el)
        );
        if (hasSiblingPrice) {
          break;
        }
        summaryRoot = parentOf(summaryRoot);
      }
    }
    let totalEntry = null;
    if (total) {
      const totalStyle = mainStyle(total.el, Math.max);
      totalEntry = addEntry(total.el, {
        text: cut(P.maskSensitiveText(P.cleanText(textOf(total.el)))),
        kind: "text",
        font_px: totalStyle.font,
        contrast: totalStyle.contrast
      });
      const rows = new Map();
      for (const occ of occurrences) {
        if (occ.struck || isAfter(occ.el, total.el) || holds(total.el, occ.el) || !holds(summaryRoot, occ.el) || occ.el === summaryRoot) {
          continue;
        }
        if (isInLink(occ.el) || isInsideAny(occ.el, tickables.map((t) => t.labelEl || t.el))) {
          continue;
        }
        const row = rowOf(occ.el, summaryRoot);
        if (!rows.has(row)) {
          rows.set(row, []);
        }
        rows.get(row).push(occ);
      }
      for (const [rowEl, members] of rows) {
        const text = P.cleanText(textOf(rowEl));
        const rowAmounts = P.findAmounts(text);
        const first = rowAmounts[0];
        if (!first) {
          continue;
        }
        const last = rowAmounts[rowAmounts.length - 1];
        const style = mainStyle(rowEl, Math.min);
        const entry = addEntry(rowEl, {
          text: cut(P.maskSensitiveText(text)),
          kind: "text",
          font_px: style.font,
          contrast: style.contrast
        });
        pushLine(
          entry,
          P.maskSensitiveText(P.labelBefore(text, first.index) || P.cleanText(text.slice(last.index + last.raw.length))),
          text,
          members,
          false
        );
      }
    }

    // 3. An optional line is a tick box whose own label shows a price.
    for (const tickable of tickables) {
      const labelEl = tickable.labelEl || tickable.el;
      const text = P.cleanText(textOf(labelEl));
      const amounts = occurrences.filter((occ) => !occ.struck && holds(labelEl, occ.el));
      const shown = P.findAmounts(text);
      if (!amounts.length || !shown.length || !total || isAfter(labelEl, total.el) || !holds(summaryRoot, labelEl)) {
        continue;
      }
      pushLine(
        tickable.entry,
        P.maskSensitiveText(P.labelBefore(text, shown[0].index) || text),
        text,
        amounts,
        true
      );
    }

    // 4. The countdown, and the box that gives it its words.
    const timer = findTimer(textNodes);
    const offerEnded = hasOfferEnded(textNodes, elementsInOrder);
    let timerControl = null;
    if (timer) {
      const style = mainStyle(timer.boxEl, Math.max);
      timerControl = addEntry(timer.boxEl, {
        text: cut(P.maskSensitiveText(P.cleanText(textOf(timer.boxEl)))),
        kind: "text",
        font_px: style.font,
        contrast: style.contrast
      });
    }

    // 4b. Mask compact multi-node sensitive containers (e.g. saved address blocks split across child divs)
    // as one carried control so sibling recipient names cannot leak in step 5.
    const privateResult = measurePrivateRegions(textNodes, total ? total.el : null);
    for (const containerEl of privateResult.containers) {
      if (entries.length >= MAX_CONTROLS || isCarried(containerEl)) {
        continue;
      }
      const clean = P.cleanText(textOf(containerEl));
      if (!clean) {
        continue;
      }
      addEntry(containerEl, generic(containerEl, controlKind(containerEl), cut(P.maskSensitiveText(clean))));
    }

    // 5. Everything else a shopper can read, each piece of text exactly once.
    for (const el of elementsInOrder) {
      if (entries.length >= MAX_CONTROLS || isCarried(el)) {
        continue;
      }
      const kind = controlKind(el);
      const own = ownText(el);
      if (!kind && !own) {
        continue;
      }
      const full = P.maskSensitiveText(P.cleanText(textOf(el)));
      if (full.length <= MAX_TEXT) {
        const text = full || accessibleName(el);
        if (text) {
          addEntry(el, generic(el, kind, text));
        }
      } else if (own) {
        // Too long to be one control: take its own words and let the children speak for themselves.
        addEntry(el, generic(el, kind, cut(P.maskSensitiveText(own))));
        carried.delete(el);
      }
    }

    entries.sort(inDocumentOrder);
    entries.forEach((entry, i) => {
      entry.control.id = "c" + (i + 1);
      elements.set(entry.control.id, entry.el);
    });

    const demoTime = findDemoTime(textNodes, now);
    const hasTimer = Boolean(timer || offerEnded);
    const hasPrice = occurrences.length > 0;
    return Object.assign(base, {
      page_type: total ? "checkout" : hasTimer && hasPrice ? "sale" : "none",
      time_ms: demoTime === null ? now : demoTime,
      demo_time: demoTime === null ? null : P.formatClock(demoTime),
      has_timer: hasTimer,
      has_price: hasPrice,
      timer_seconds: timer ? timer.seconds : 0,
      timer_control: timerControl ? timerControl.control.id : null,
      price: total ? null : pickPrice(occurrences),
      displayed_total: total ? total.amount : null,
      total_control: totalEntry ? totalEntry.control.id : null,
      controls: entries.map((entry) => publicControl(entry.control)),
      lines: lines.map((line) => {
        const out = {
          control_id: line.entry.control.id,
          label: line.label,
          amount: line.amount,
          period: line.period,
          optional: line.optional
        };
        if (line.intro_amount !== undefined) {
          out.intro_amount = line.intro_amount;
          out.intro_months = line.intro_months;
          out.intro_is_total = line.intro_is_total;
        }
        return out;
      }),
      private_regions: privateResult.regions
    });
  }

  /* The element id stays in the page; the panel gets plain data it can send on. */
  function publicControl(control) {
    const out = { id: control.id, text: control.text, kind: control.kind };
    if (typeof control.checked === "boolean") {
      out.checked = control.checked;
    }
    if (Number.isFinite(control.font_px)) {
      out.font_px = control.font_px;
    }
    if (Number.isFinite(control.contrast)) {
      out.contrast = control.contrast;
    }
    return out;
  }

  function cut(text) {
    return text.slice(0, MAX_TEXT);
  }

  function round(n) {
    return Math.round(n);
  }

  function isVisible(el) {
    if (!el) {
      return false;
    }
    if (visibleCache.has(el)) {
      return visibleCache.get(el);
    }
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

  /* Web components: the panel's isolated world may open closed shadow roots too. */
  function shadowOf(el) {
    const dom = root.chrome && root.chrome.dom;
    return dom && dom.openOrClosedShadowRoot && el instanceof HTMLElement ? dom.openOrClosedShadowRoot(el) : el.shadowRoot || null;
  }

  /* The parent on screen: out of a shadow root it is the component that holds it. */
  function parentOf(node) {
    return node.parentElement || (node.parentNode && node.parentNode.host) || null;
  }

  function holds(container, node) {
    for (let probe = node; probe; probe = parentOf(probe)) {
      if (probe === container) {
        return true;
      }
    }
    return false;
  }

  function isInLink(el) {
    for (let node = el; node; node = parentOf(node)) {
      if (node.matches("a, button")) {
        return true;
      }
    }
    return false;
  }

  /* Calls visit(node) for every element and text node below start, shadow roots included. */
  function walk(start, visit) {
    const shadow = start.nodeType === Node.ELEMENT_NODE ? shadowOf(start) : null;
    for (const parent of shadow ? [shadow, start] : [start]) {
      for (const child of parent.childNodes) {
        if (child.nodeType === Node.ELEMENT_NODE || child.nodeType === Node.TEXT_NODE) {
          visit(child);
          walk(child, visit);
        }
      }
    }
  }

  function visibleElements() {
    const out = [];
    walk(document.body, (node) => {
      if (node.nodeType === Node.ELEMENT_NODE && isVisible(node)) {
        out.push(node);
      }
    });
    return out;
  }

  function visibleTextNodes(start) {
    const out = [];
    walk(start || document.body, (node) => {
      if (node.nodeType === Node.TEXT_NODE && /\S/.test(node.data)) {
        const el = parentOf(node);
        if (isVisible(el)) {
          out.push({ node, el });
        }
      }
    });
    return out;
  }

  function findAll(selector) {
    const out = [];
    walk(document.body, (node) => {
      if (node.nodeType === Node.ELEMENT_NODE && node.matches(selector)) {
        out.push(node);
      }
    });
    return out;
  }

  /* Whether a comes after b. Nodes in different shadow roots are compared where their components meet. */
  function isAfter(a, b) {
    const up = (node) => {
      const path = [node];
      while (node.getRootNode().host) {
        node = node.getRootNode().host;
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

  function inDocumentOrder(a, b) {
    return a.el === b.el ? 0 : isAfter(a.el, b.el) ? 1 : -1;
  }

  function isInsideAny(el, containers) {
    return containers.some((container) => container && holds(container, el));
  }

  function isCarried(el) {
    for (let node = el; node && node !== document.body; node = parentOf(node)) {
      if (carried.has(node)) {
        return true;
      }
    }
    return false;
  }

  /* The element's text as a reader sees it: a line break counts as a space, a component shows its shadow root. */
  function textOf(el) {
    if (!el) {
      return "";
    }
    if (textCache.has(el)) {
      return textCache.get(el);
    }
    let text = "";
    if (!/^(?:SCRIPT|STYLE|TEMPLATE|NOSCRIPT)$/.test(el.tagName)) {
      const slotted = el.tagName === "SLOT" ? el.assignedNodes() : [];
      for (const child of slotted.length ? slotted : (shadowOf(el) || el).childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
          text += child.data;
        } else if (child.nodeType === Node.ELEMENT_NODE) {
          text += child.tagName === "BR" ? " " : textOf(child);
        }
      }
    }
    textCache.set(el, text);
    return text;
  }

  function ownText(el) {
    let text = "";
    for (const child of el.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        text += child.data + " ";
      }
    }
    return P.cleanText(text);
  }

  function accessibleName(el) {
    return P.maskSensitiveText(el.getAttribute("aria-label") || el.getAttribute("title") || "");
  }

  function controlKind(el) {
    if (el.matches("a[href], [role=link]")) {
      return "link";
    }
    return el.matches("button, [role=button], summary") ? "button" : null;
  }

  function generic(el, kind, text) {
    const style = computedStyle(el);
    return {
      text,
      kind: kind || "text",
      font_px: round(parseFloat(style.fontSize)),
      contrast: P.contrastRatio(style.color, effectiveBackground(el))
    };
  }

  /* Walks up to the first opaque background; partly transparent layers are blended into it. */
  function effectiveBackground(el) {
    const layers = [];
    for (let node = el; node; node = parentOf(node)) {
      const colour = P.parseColour(computedStyle(node).backgroundColor);
      if (colour && colour.a > 0) {
        layers.push(colour);
        if (colour.a === 1) {
          break;
        }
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

  /* Font size and contrast of the text inside an element, judged by its largest or smallest text. */
  function mainStyle(el, choose) {
    const parts = textParts(el);
    let font = null;
    let contrast = null;
    for (const part of parts) {
      if (font === null || choose(part.font, font) === part.font) {
        font = part.font;
        contrast = part.contrast;
      }
    }
    return { font: font === null ? NaN : round(font), contrast };
  }

  function textParts(el) {
    const parts = [];
    for (const { el: holder } of visibleTextNodes(el)) {
      const style = computedStyle(holder);
      parts.push({ font: parseFloat(style.fontSize), contrast: P.contrastRatio(style.color, effectiveBackground(holder)) });
    }
    return parts;
  }

  function isStruck(el) {
    for (let node = el; node && node !== document.body; node = parentOf(node)) {
      if (computedStyle(node).textDecorationLine.indexOf("line-through") !== -1) {
        return true;
      }
    }
    return false;
  }

  /* Picks a row's actual charge when multiple non-struck amounts appear (e.g. "Protect+ ₹399 (save ₹100)"
   * or "MRP ₹1,299 ₹999"), ignoring amounts preceded by save/saving/saved/off/mrp/was. */
  function pickLineAmount(text, members) {
    if (!members.length) {
      const found = P.findAmounts(text);
      return found.length ? found[found.length - 1].amount : "";
    }
    if (members.length === 1) {
      return members[0].amount;
    }
    const rowAmounts = P.findAmounts(text);
    const kept = [];
    let cursor = 0;
    for (const member of members) {
      let matched = null;
      for (let i = cursor; i < rowAmounts.length; i++) {
        if (rowAmounts[i].amount === member.amount || rowAmounts[i].raw === member.raw) {
          matched = rowAmounts[i];
          cursor = i + 1;
          break;
        }
      }
      if (!matched || !IGNORED_AMOUNT_PREFIX_RE.test(text.slice(0, matched.index))) {
        kept.push(member);
      }
    }
    return kept.length ? kept[kept.length - 1].amount : members[members.length - 1].amount;
  }

  /* The row that shows one total, preferring the one sitting among the other price rows. */
  function findTotalRow(elements, occurrences) {
    let best = null;
    for (const el of elements) {
      const text = P.cleanText(textOf(el));
      if (
        text.length > 80 ||
        !TOTAL_LABEL_RE.test(text) ||
        SUBTOTAL_RE.test(text) ||
        NON_TOTAL_RE.test(text) ||
        isInLink(el) ||
        isStruck(el)
      ) {
        continue;
      }
      const amounts = P.findAmounts(text);
      if (!amounts.length) {
        continue;
      }
      const others = occurrences.filter((occ) => holds(parentOf(el), occ.el) && !holds(el, occ.el)).length;
      if (!best || others > best.others) {
        best = { el, amount: amounts[amounts.length - 1].amount, others };
      }
    }
    return best;
  }

  const ENDS_IN_CURRENCY_RE = /(?:₹|\b(?:rs\.?|inr))\s*$/i;
  const BARE_NUMBER_RE = /^\s*[\d,]+(?:\.\d{1,2})?\s*$/;
  const BARE_PAISE_RE = /^\s*\.\d{1,2}\s*$/;

  // "Coupon <b>−</b><b>₹51</b>": a minus sign that ends the text right before an amount. "Plan - ₹999" is a dash.
  const TRAILING_MINUS_RE = /(?:^|\s)[-−–]$/;

  /* Every amount on the page. Shops cut one price into pieces (₹ | 1,447 | .50): those are joined, and
   * the amount then belongs to the smallest element that holds all of them. */
  function amountOccurrences(textNodes) {
    const out = [];
    const near = (a, b) => a && b && [a.el, parentOf(a.el)].some((el) => el && holds(el, b.el) && (el === b.el || el === parentOf(b.el)));
    const around = (el, other) => {
      while (!holds(el, other)) {
        el = parentOf(el);
      }
      return el;
    };
    for (let i = 0; i < textNodes.length; i++) {
      const before = textNodes[i - 1];
      let { node, el } = textNodes[i];
      const textEl = el;
      let text = node.data;
      if (ENDS_IN_CURRENCY_RE.test(text) && near(textNodes[i], textNodes[i + 1]) && BARE_NUMBER_RE.test(textNodes[i + 1].node.data)) {
        i++;
        text = text.trimEnd() + textNodes[i].node.data.trim();
        el = around(el, textNodes[i].el);
      }
      if (/\d\s*$/.test(text) && !/\.\d{1,2}\s*$/.test(text) && P.findAmounts(text).length && near(textNodes[i], textNodes[i + 1]) && BARE_PAISE_RE.test(textNodes[i + 1].node.data)) {
        i++;
        text = text.trimEnd() + textNodes[i].node.data.trim();
        el = around(el, textNodes[i].el);
      }
      P.findAmounts(text).forEach((found, k) => {
        const cut = k === 0 && found.paise > 0 && !text.slice(0, found.index).trim() && near(before, { el: textEl }) && TRAILING_MINUS_RE.test(before.node.data);
        out.push({ el, textEl, raw: found.raw, amount: (cut ? "-" : "") + found.amount, paise: cut ? -found.paise : found.paise, index: found.index, struck: isStruck(textEl) });
      });
    }
    return out;
  }

  /* The biggest box around an amount that is still one row of the summary. */
  function rowOf(el, summaryRoot) {
    let row = el;
    for (let node = parentOf(el); node && node !== summaryRoot && holds(summaryRoot, node); node = parentOf(node)) {
      if (P.cleanText(textOf(node)).length > MAX_ROW_TEXT) {
        break;
      }
      row = node;
    }
    return row;
  }

  function collectTickables() {
    const out = [];
    const nodes = findAll('input[type=checkbox], input[type=radio], [role=checkbox], [role=radio], [role=switch]');
    for (const el of nodes) {
      const labelEl = labelFor(el);
      if (!isVisible(el) && !(labelEl && isVisible(labelEl))) {
        continue;
      }
      const role = el.getAttribute("role") || el.type;
      const text = P.maskSensitiveText(P.cleanText(textOf(labelEl || el))) || accessibleName(el);
      if (!text) {
        continue;
      }
      const style = mainStyle(labelEl || el, Math.max);
      out.push({
        el,
        labelEl,
        kind: role === "radio" ? "radio" : "checkbox",
        checked: typeof el.checked === "boolean" ? el.checked : el.getAttribute("aria-checked") === "true",
        text: cut(text),
        font: style.font,
        contrast: style.contrast
      });
    }
    return out;
  }

  function labelFor(el) {
    if (el.labels && el.labels.length) {
      return el.labels[0];
    }
    const ancestor = el.closest("label");
    if (ancestor) {
      return ancestor;
    }
    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
      const firstId = labelledBy.trim().split(/\s+/)[0];
      if (firstId) {
        const rootNode = el.getRootNode();
        const target = rootNode && typeof rootNode.getElementById === "function" ? rootNode.getElementById(firstId) : null;
        if (target) {
          return target;
        }
      }
    }
    let node = parentOf(el);
    while (node && node !== document.body && P.cleanText(textOf(node)).length > MAX_TEXT) {
      node = parentOf(node);
    }
    return node && node !== document.body ? node : null;
  }

  function hasOfferEnded(textNodes, elementsInOrder) {
    for (const { node } of textNodes) {
      if (OFFER_ENDED_RE.test(node.data)) {
        return true;
      }
    }
    for (const el of elementsInOrder) {
      const clean = P.cleanText(textOf(el));
      if (clean.length <= 80 && OFFER_ENDED_RE.test(clean)) {
        return true;
      }
    }
    return false;
  }

  /* The countdown: a bare m:ss or h:mm:ss text, preferring one with words like "ends" or "left". */
  function findTimer(textNodes) {
    const candidates = [];
    for (const { node, el } of textNodes) {
      const seconds = P.countdownSeconds(node.data);
      if (seconds === null) {
        continue;
      }
      const boxEl = rowOf(el, document.body);
      const context = P.cleanText(textOf(boxEl));
      if (DEMO_TIME_RE.test(context)) {
        continue;
      }
      candidates.push({ seconds, boxEl, withWords: TIMER_CONTEXT_RE.test(context) });
    }
    if (!candidates.length) {
      return null;
    }
    const chosen = candidates.find((candidate) => candidate.withWords) || candidates[0];
    return { seconds: chosen.seconds, boxEl: chosen.boxEl };
  }

  function pickPrice(occurrences) {
    let best = null;
    for (const occ of occurrences) {
      if (occ.struck || occ.paise < 0) {
        continue;
      }
      const font = parseFloat(computedStyle(occ.textEl).fontSize);
      if (!best || font > best.font) {
        best = { amount: occ.amount, font };
      }
    }
    return best ? best.amount : null;
  }

  function findDemoTime(textNodes, now) {
    for (const { node, el } of textNodes) {
      if (!DEMO_TIME_RE.test(node.data)) {
        continue;
      }
      for (let probe = el, level = 0; probe && level < 3; probe = parentOf(probe), level++) {
        const ms = P.demoTimeMs(textOf(probe), now);
        if (ms !== null) {
          return ms;
        }
      }
    }
    return null;
  }

  function inViewport(rect) {
    return rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.bottom > 0 && rect.left < window.innerWidth && rect.top < window.innerHeight;
  }

  function containsTotalRow(containerEl, knownTotalEl) {
    if (knownTotalEl && holds(containerEl, knownTotalEl)) {
      return true;
    }
    let found = false;
    walk(containerEl, (node) => {
      if (found || node.nodeType !== Node.ELEMENT_NODE || !isVisible(node)) {
        return;
      }
      const text = P.cleanText(textOf(node));
      if (
        text.length <= 80 &&
        TOTAL_LABEL_RE.test(text) &&
        !SUBTOTAL_RE.test(text) &&
        !NON_TOTAL_RE.test(text) &&
        !isInLink(node) &&
        !isStruck(node) &&
        P.findAmounts(text).length > 0
      ) {
        found = true;
      }
    });
    return found;
  }

  /* Everything that may hold someone's details, in viewport pixels.
   * kind "input": a field someone types or picks in, or another document in a frame. Never shown again.
   * kind "text": details printed on the page. The shopper may choose to show a text region again.
   * A label names the region (its field label, or the kind of detail) and never holds the detail itself.
   * Returns { regions, containers } where containers are promoted multi-node/saved-address containers. */
  function measurePrivateRegions(precomputedTextNodes, knownTotalEl) {
    const fieldRegions = [];
    const fieldEls = [];
    for (const el of findAll(FIELD_SELECTOR)) {
      if (!isVisible(el)) {
        continue;
      }
      fieldEls.push(el);
      const rect = rectOf(el);
      if (inViewport(rect)) {
        const frame = el.tagName === "IFRAME";
        const rawLabel = frame ? "Embedded frame" : P.cleanText(textOf(labelFor(el) || el)).slice(0, 40) || "Field";
        const label = frame ? rawLabel : P.maskSensitiveText(rawLabel) || "Field";
        fieldRegions.push({ x: rect.left, y: rect.top, width: rect.width, height: rect.height, kind: frame ? "frame" : "input", inputType: el.type, label, toggleable: false });
      }
    }

    const allTextNodes = precomputedTextNodes || visibleTextNodes();
    const matchedNodes = new WeakSet();
    let textRegions = [];
    for (const { node, el } of allTextNodes) {
      const pattern = P.sensitiveKind(node.data);
      if (!pattern) {
        continue;
      }
      matchedNodes.add(node);
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (inViewport(rect)) {
          textRegions.push({
            x: rect.left,
            y: rect.top,
            width: rect.width,
            height: rect.height,
            kind: "text",
            label: LABELS[pattern],
            pattern,
            toggleable: true,
            _el: el
          });
        }
      }
    }

    // Inspect compact block containers for saved-address radio cards and multi-node split addresses.
    const candidates = findAll(SENSITIVE_CONTAINER_SELECTOR).filter((el) => el !== document.body && isVisible(el));
    const candidatePattern = new WeakMap();
    for (const el of candidates) {
      const clean = P.cleanText(textOf(el));
      if (clean && clean.length <= MAX_SENSITIVE_CONTAINER_TEXT) {
        const pattern = P.sensitiveKind(clean);
        if (pattern) {
          candidatePattern.set(el, pattern);
        }
      }
    }

    const promotedContainers = [];
    for (const el of candidates) {
      const pattern = candidatePattern.get(el);
      if (!pattern) {
        continue;
      }
      if (promotedContainers.some((covered) => holds(covered, el))) {
        continue;
      }
      if (fieldEls.some((field) => holds(el, field)) || containsTotalRow(el, knownTotalEl)) {
        continue;
      }
      const rect = rectOf(el);
      if (!inViewport(rect)) {
        continue;
      }
      const insideNodes = allTextNodes.filter((item) => holds(el, item.el));
      if (!insideNodes.length) {
        continue;
      }
      const matchedInside = insideNodes.filter((item) => matchedNodes.has(item.node));
      // If every visible text node inside this container already matched individually, do not duplicate.
      if (matchedInside.length === insideNodes.length) {
        continue;
      }

      const isSemantic = el.matches(SEMANTIC_ADDRESS_CONTAINER_SELECTOR);
      const matchingDescendant = candidates.some(
        (other) => other !== el && candidatePattern.has(other) && holds(el, other)
      );

      let shouldPromote = false;
      if (isSemantic) {
        const hasNestedSemantic = candidates.some(
          (other) => other !== el && other.matches(SEMANTIC_ADDRESS_CONTAINER_SELECTOR) && candidatePattern.has(other) && holds(el, other)
        );
        shouldPromote = !hasNestedSemantic;
      } else if (!matchingDescendant) {
        // Minimal block container: either no single child text node matched (split PII/address),
        // or an address block with uncovered sibling inline text (e.g. recipient name).
        shouldPromote = matchedInside.length === 0 || pattern === "address";
      } else if (pattern === "address") {
        // Multi-line address card wrapped in a div with an explicit "Deliver to:" / "Shipping address" heading
        // and sibling recipient name + street/PIN child divs.
        const uncoveredHasHeading = insideNodes.some(
          (item) => !matchedNodes.has(item.node) && EXPLICIT_ADDRESS_HEADING_RE.test(item.node.data)
        );
        const childHasHeading = candidates.some(
          (other) => other !== el && holds(el, other) && candidatePattern.get(other) === "address" && EXPLICIT_ADDRESS_HEADING_RE.test(P.cleanText(textOf(other)))
        );
        shouldPromote = uncoveredHasHeading && !childHasHeading;
      }

      if (!shouldPromote) {
        continue;
      }

      // Deduplicate any child text-node rects already inside this promoted container.
      textRegions = textRegions.filter((region) => !region._el || !holds(el, region._el));
      textRegions.push({
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
        kind: "text",
        label: LABELS[pattern],
        pattern,
        toggleable: true,
        _el: el
      });
      promotedContainers.push(el);
    }

    const cleanedTextRegions = textRegions.map(({ _el, ...region }) => region);
    return { regions: fieldRegions.concat(cleanedTextRegions), containers: promotedContainers };
  }

  function privateRegions() {
    return measurePrivateRegions().regions;
  }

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

  /* Just the countdown: { seconds, text } or null. Light enough to call twice, seconds apart. */
  function timer() {
    resetCaches();
    const found = findTimer(visibleTextNodes());
    return found ? { seconds: found.seconds, text: P.cleanText(textOf(found.boxEl)) } : null;
  }

  /* Just the private regions and the viewport they were measured in: { regions, viewport }. */
  function regions() {
    resetCaches();
    return { regions: privateRegions(), viewport: { width: window.innerWidth, height: window.innerHeight } };
  }

  root.darklens = {
    describe,
    timer,
    regions,
    highlight(ids, focusId) {
      const items = [];
      for (const id of ids) {
        if (elements.has(id)) {
          items.push({ el: elements.get(id), focus: id === focusId });
        }
      }
      root.DarkLensHighlight.show(items);
    },
    clearHighlight() {
      root.DarkLensHighlight.clear();
    }
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
