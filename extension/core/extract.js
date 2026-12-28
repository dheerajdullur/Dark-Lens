/* Reads a page for DarkLens. The engine injects this file into the tab's isolated world.
 *
 * It reads only what a shopper can already see: text, tick boxes, prices and countdowns. It never
 * reads what someone typed into a field. The elements behind each control id stay here, in the
 * page, so a control can be outlined later without sending anything more.
 *
 * Output of describe():
 *   page_type      "checkout" | "product" | "sale" | "none"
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
  const TOTAL_LABEL_RE = /\b(?:grand\s+|order\s+|estimated\s+)?total\b|\bamount\s+due\b|\b(?:net\s+)?payable(?:\s+amount)?\b|\bamount\s+payable\b|\byou\s+pay\b|\bto\s+pay\b/i;
  const SUBTOTAL_RE = /\bsub\s*-?\s*total\b/i;
  // A saving printed beside the total ("You saved ₹497!") is not the total.
  const SAVING_RE = /\b(?:sav(?:e|es|ed|ing|ings?)|discount|cashback|coupon)\b/i;
  const TIMER_CONTEXT_RE = /\b(?:ends?|left|remaining|hurry|closing|only|until|expire[sd]?)\b/i;
  const DEMO_TIME_RE = /demo\s*time/i;
  const PURCHASE_CTA_RE = /\b(?:add\s+to\s+(?:cart|bag)|buy\s+(?:it\s+)?now|proceed\s+to\s+(?:buy|checkout))\b/i;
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

  // Only the explicit one-month introductory pattern is supported.
  function introductory(text, amounts) {
    if (amounts.length !== 2 || amounts.some(a => a.paise < 0)) return {};
    const [first, next] = amounts;
    const between = text.slice(first.index + first.raw.length, next.index);
    const suffix = text.slice(next.index + next.raw.length);
    if (!/^\s*(?:for\s+)?(?:the\s+)?(?:first month|month (?:one|1))[., ]+(?:then|renews? at)\s*$/i.test(between) ||
        !/^\s*(?:\/\s*month|monthly|(?:each|per|a) month)\b/i.test(suffix)) return {};
    return {intro_amount:first.amount, intro_months:1};
  }

  function describe() {
    elements = new Map();
    carried = new WeakSet();
    const now = Date.now();
    const base = {
      url: location.href,
      title: document.title,
      time_ms: now,
      demo_time: null,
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
        lines.push({
          entry,
          label: P.maskSensitiveText(P.labelBefore(text, first.index) || P.cleanText(text.slice(last.index + last.raw.length))),
          amount: members[members.length - 1].amount,
          intro: members.length === 2 ? introductory(text, rowAmounts) : {},
          period: P.periodOf(text),
          optional: false
        });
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
      lines.push({
        entry: tickable.entry,
        label: P.maskSensitiveText(P.labelBefore(text, shown[0].index) || text),
        amount: shown[shown.length - 1].amount,
        intro: amounts.length === 2 ? introductory(text, shown) : {},
        period: P.periodOf(text),
        optional: true
      });
    }

    // 4. The countdown, and the box that gives it its words.
    const timer = findTimer(textNodes);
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
        const text = full || accessibleName(el) || (el.matches("input[type=submit], input[type=button]") ? P.maskSensitiveText(P.cleanText(el.value || "")) : "");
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
    return Object.assign(base, {
      page_type: total ? "checkout" : timer && occurrences.length ? "sale" : hasPurchaseCta(entries) && occurrences.length ? "product" : "none",
      time_ms: demoTime === null ? now : demoTime,
      demo_time: demoTime === null ? null : P.formatClock(demoTime),
      timer_seconds: timer ? timer.seconds : 0,
      timer_control: timerControl ? timerControl.control.id : null,
      price: total ? null : pickPrice(occurrences),
      displayed_total: total ? total.amount : null,
      total_control: totalEntry ? totalEntry.control.id : null,
      controls: entries.map((entry) => publicControl(entry.control)),
      lines: lines.map((line) => ({
        control_id: line.entry.control.id,
        label: line.label,
        amount: line.amount,
        period: line.period,
        optional: line.optional,
        ...line.intro
      })),
      private_regions: publicRegions(privateRegions())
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
    if (!el || !el.isConnected || el.closest("script, style, noscript, template, head")) {
      return false;
    }
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse" || Number(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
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
    let text = "";
    if (/^(?:SCRIPT|STYLE|TEMPLATE|NOSCRIPT)$/.test(el.tagName)) {
      return text;
    }
    const slotted = el.tagName === "SLOT" ? el.assignedNodes() : [];
    for (const child of slotted.length ? slotted : (shadowOf(el) || el).childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        text += child.data;
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        text += child.tagName === "BR" ? " " : textOf(child);
      }
    }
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

  function hasPurchaseCta(entries) {
    return entries.some(
      (entry) =>
        entry &&
        entry.control &&
        (entry.control.kind === "button" || entry.control.kind === "link") &&
        PURCHASE_CTA_RE.test(entry.control.text || "")
    );
  }

  function controlKind(el) {
    if (el.matches("a[href], [role=link]")) {
      return "link";
    }
    return el.matches("button, [role=button], summary, input[type=submit], input[type=button]") ? "button" : null;
  }

  function generic(el, kind, text) {
    const style = getComputedStyle(el);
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
      const colour = P.parseColour(getComputedStyle(node).backgroundColor);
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
      const style = getComputedStyle(holder);
      parts.push({ font: parseFloat(style.fontSize), contrast: P.contrastRatio(style.color, effectiveBackground(holder)) });
    }
    return parts;
  }

  function isStruck(el) {
    for (let node = el; node && node !== document.body; node = parentOf(node)) {
      if (getComputedStyle(node).textDecorationLine.indexOf("line-through") !== -1) {
        return true;
      }
    }
    return false;
  }

  /* The row that shows one total, preferring the one sitting among the other price rows.
   * The total is the first amount after the label that is neither struck through (an old price)
   * nor inside a saving ("You saved ₹497!"). A row whose only amounts are those shows no total. */
  function findTotalRow(elements, occurrences) {
    let best = null;
    for (const el of elements) {
      const text = P.cleanText(textOf(el));
      if (text.length > 80 || !TOTAL_LABEL_RE.test(text) || SUBTOTAL_RE.test(text) || isInLink(el) || isStruck(el)) {
        continue;
      }
      const own = occurrences.filter((occ) => holds(el, occ.el) && !occ.struck && !isInsideSaving(occ.el, el));
      if (!own.length) {
        continue;
      }
      const others = occurrences.filter((occ) => holds(parentOf(el), occ.el) && !holds(el, occ.el)).length;
      if (!best || others > best.others) {
        best = { el, amount: own[0].amount, others };
      }
    }
    return best;
  }

  /* Whether an amount sits in a box under `stop` whose own words call it a saving. A box that
   * holds other amounts as well ("₹675 ₹178 You saved ₹497!") says nothing about this one. */
  function isInsideSaving(node, stop) {
    for (; node && node !== stop; node = parentOf(node)) {
      if (node.nodeType !== Node.ELEMENT_NODE) {
        continue;
      }
      const text = P.cleanText(textOf(node));
      if (P.findAmounts(text).length > 1) {
        return false;
      }
      if (SAVING_RE.test(text)) {
        return true;
      }
    }
    return false;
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
      return el.getRootNode().getElementById(labelledBy.split(" ")[0]);
    }
    let node = parentOf(el);
    while (node && node !== document.body && P.cleanText(textOf(node)).length > MAX_TEXT) {
      node = parentOf(node);
    }
    return node && node !== document.body ? node : null;
  }

  /* Parses real-world countdown strings like "02h : 14m : 35s", "1d 4h 20m", or "45 mins left". */
  function extractTimerSeconds(text) {
    const colon = P.countdownSeconds(text);
    if (colon !== null) {
      return colon;
    }
    const s = String(text || "");
    const dhm = s.match(/\b(\d{1,2})\s*(?:d|days?)\s*[:\-]?\s*(\d{1,2})\s*(?:h|hrs?|hours?)(?:\s*[:\-]?\s*(\d{1,2})\s*(?:m|mins?|minutes?))?(?:\s*[:\-]?\s*(\d{1,2})\s*(?:s|secs?|seconds?))?\b/i);
    if (dhm) {
      const secs = Number(dhm[1]) * 86400 + Number(dhm[2]) * 3600 + Number(dhm[3] || 0) * 60 + Number(dhm[4] || 0);
      return secs > 0 && secs <= 30 * 86400 ? secs : null;
    }
    const hms = s.match(/\b(\d{1,3})\s*(?:h|hrs?|hours?)\s*[:\-]?\s*(\d{1,2})\s*(?:m|mins?|minutes?)(?:\s*[:\-]?\s*(\d{1,2})\s*(?:s|secs?|seconds?))?\b/i);
    if (hms) {
      const secs = Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3] || 0);
      return secs > 0 && secs <= 30 * 86400 ? secs : null;
    }
    return null;
  }

  /* The countdown: a bare m:ss or h:mm:ss text, or Xh Ym / Xd Xh Xm with countdown words. */
  function findTimer(textNodes) {
    const candidates = [];
    for (const { node, el } of textNodes) {
      const boxEl = rowOf(el, document.body);
      const context = P.cleanText(textOf(boxEl));
      if (DEMO_TIME_RE.test(context)) {
        continue;
      }
      const withWords = TIMER_CONTEXT_RE.test(context);
      let seconds = P.countdownSeconds(node.data);
      if (seconds === null && withWords) {
        seconds = extractTimerSeconds(node.data);
      }
      if (seconds === null) {
        continue;
      }
      candidates.push({ seconds, boxEl, withWords });
    }
    if (!candidates.length) {
      return null;
    }
    const chosen = candidates.find((candidate) => candidate.withWords);
    if (!chosen) return null;
    return { seconds: chosen.seconds, boxEl: chosen.boxEl };
  }

  function pickPrice(occurrences) {
    let best = null;
    for (const occ of occurrences) {
      if (occ.struck || occ.paise < 0) {
        continue;
      }
      const font = parseFloat(getComputedStyle(occ.textEl).fontSize);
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

  /* Everything that may hold someone's details, in viewport pixels.
   * kind "input": a field someone types or picks in, or another document in a frame. Never shown again.
   * kind "text": details printed on the page. The shopper may choose to show a text region again.
   * A label names the region (its field label, or the kind of detail) and never holds the detail itself. */
  function privateRegions() {
    const regions = [];
    for (const el of findAll(FIELD_SELECTOR)) {
      if (!isVisible(el)) {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (inViewport(rect)) {
        const frame = el.tagName === "IFRAME";
        const rawLabel = frame ? "Embedded frame" : P.cleanText(textOf(labelFor(el) || el)).slice(0, 40) || "Field";
        const label = frame ? rawLabel : P.maskSensitiveText(rawLabel) || "Field";
        regions.push({ el, x: rect.left, y: rect.top, width: rect.width, height: rect.height, kind: frame ? "frame" : "input", inputType: el.type, label, toggleable: false });
      }
    }
    for (const { node } of visibleTextNodes()) {
      const pattern = P.sensitiveKind(node.data);
      if (!pattern) {
        continue;
      }
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (inViewport(rect)) {
          regions.push({ x: rect.left, y: rect.top, width: rect.width, height: rect.height, kind: "text", label: LABELS[pattern], pattern, toggleable: true });
        }
      }
    }
    return regions;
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
    const found = findTimer(visibleTextNodes());
    return found ? { seconds: found.seconds, text: P.cleanText(textOf(found.boxEl)) } : null;
  }

  /* The element behind a region stays in the page, like the element behind a control id. */
  function publicRegions(regions) {
    return regions.map((region) => {
      const out = Object.assign({}, region);
      delete out.el;
      return out;
    });
  }

  /* Just the private regions and the viewport they were measured in: { regions, skipped, viewport }.
   * skipped: the regions of the elements in skip, left out of regions: a frame read and painted
   * by itself, whose own region is kept apart until its place in the page is known. */
  function regions(skip) {
    const leftOut = skip || [];
    const all = privateRegions();
    const mine = (region) => leftOut.some((el) => el === region.el);
    return {
      regions: publicRegions(all.filter((region) => !mine(region))),
      skipped: publicRegions(all.filter(mine)),
      viewport: { width: window.innerWidth, height: window.innerHeight }
    };
  }

  root.darklens = {
    describe,
    timer,
    regions,
    hasPurchaseCta,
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
