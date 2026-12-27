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
  const TOTAL_LABEL_RE = /\b(?:grand\s+)?total\b|\bamount\s+due\b|\bamount\s+payable\b|\byou\s+pay\b/i;
  const SUBTOTAL_RE = /\bsub\s*-?\s*total\b/i;
  const TIMER_CONTEXT_RE = /\b(?:ends?|left|remaining|hurry|closing|only|until|expire[sd]?)\b/i;
  const DEMO_TIME_RE = /demo\s*time/i;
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
    let summaryRoot = total ? total.el.parentElement : null;
    if (total && summaryRoot) {
      for (let depth = 0; depth < 3 && summaryRoot && summaryRoot !== document.body; depth++) {
        const hasSiblingPrice = occurrences.some(
          (occ) => !occ.struck && !isAfter(occ.el, total.el) && summaryRoot.contains(occ.el) && !total.el.contains(occ.el)
        );
        if (hasSiblingPrice) {
          break;
        }
        summaryRoot = summaryRoot.parentElement;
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
        if (occ.struck || isAfter(occ.el, total.el) || !summaryRoot.contains(occ.el) || occ.el === summaryRoot) {
          continue;
        }
        if (occ.el.closest("a, button") || isInsideAny(occ.el, tickables.map((t) => t.labelEl || t.el))) {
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
          label: P.labelBefore(text, first.index) || P.cleanText(text.slice(last.index + last.raw.length)),
          amount: members[members.length - 1].amount,
          period: P.periodOf(text),
          optional: false
        });
      }
    }

    // 3. An optional line is a tick box whose own label shows a price.
    for (const tickable of tickables) {
      const labelEl = tickable.labelEl || tickable.el;
      const text = P.cleanText(textOf(labelEl));
      const amounts = occurrences.filter((occ) => !occ.struck && labelEl.contains(occ.el));
      if (!amounts.length || !total || isAfter(labelEl, total.el) || !summaryRoot.contains(labelEl)) {
        continue;
      }
      const shown = P.findAmounts(text);
      lines.push({
        entry: tickable.entry,
        label: P.labelBefore(text, shown[0].index) || text,
        amount: shown[shown.length - 1].amount,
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
    return Object.assign(base, {
      page_type: total ? "checkout" : occurrences.length ? "sale" : "none",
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
        optional: line.optional
      })),
      private_regions: privateRegions()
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

  /* Walks document.body and any open Shadow DOM roots (closed roots are skipped safely). */
  function collectElements(rootNode, out) {
    const walker = document.createTreeWalker(rootNode, NodeFilter.SHOW_ELEMENT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (isVisible(node)) {
        out.push(node);
        if (node.shadowRoot && node.shadowRoot.mode === "open") {
          collectElements(node.shadowRoot, out);
        }
      }
    }
  }

  function visibleElements() {
    const out = [];
    collectElements(document.body, out);
    return out;
  }

  function collectTextNodes(rootNode, out) {
    const walker = document.createTreeWalker(rootNode, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.nodeType === Node.TEXT_NODE) {
        const el = node.parentElement;
        if (/\S/.test(node.data) && isVisible(el)) {
          out.push({ node, el });
        }
      } else if (node.shadowRoot && node.shadowRoot.mode === "open" && isVisible(node)) {
        collectTextNodes(node.shadowRoot, out);
      }
    }
  }

  function visibleTextNodes() {
    const out = [];
    collectTextNodes(document.body, out);
    return out;
  }

  function isAfter(a, b) {
    return Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_PRECEDING);
  }

  function inDocumentOrder(a, b) {
    return a.el === b.el ? 0 : isAfter(a.el, b.el) ? 1 : -1;
  }

  function isInsideAny(el, containers) {
    return containers.some((container) => container && container.contains(el));
  }

  function isCarried(el) {
    for (let node = el; node && node !== document.body; node = node.parentElement) {
      if (carried.has(node)) {
        return true;
      }
    }
    return false;
  }

  /* The element's text as a reader sees it: a line break counts as a space. */
  function textOf(el) {
    let text = "";
    for (const child of el.childNodes) {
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

  function controlKind(el) {
    if (el.matches("a[href], [role=link]")) {
      return "link";
    }
    return el.matches("button, [role=button], summary") ? "button" : null;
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
    for (let node = el; node; node = node.parentElement) {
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
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!/\S/.test(node.data) || !isVisible(node.parentElement)) {
        continue;
      }
      const style = getComputedStyle(node.parentElement);
      parts.push({
        font: parseFloat(style.fontSize),
        contrast: P.contrastRatio(style.color, effectiveBackground(node.parentElement))
      });
    }
    return parts;
  }

  function isStruck(el) {
    for (let node = el; node && node !== document.body; node = node.parentElement) {
      if (getComputedStyle(node).textDecorationLine.indexOf("line-through") !== -1) {
        return true;
      }
    }
    return false;
  }

  /* The row that shows one total, preferring the one sitting among the other price rows. */
  function findTotalRow(elements, occurrences) {
    let best = null;
    for (const el of elements) {
      const text = P.cleanText(textOf(el));
      if (text.length > 80 || !TOTAL_LABEL_RE.test(text) || SUBTOTAL_RE.test(text) || el.closest("a, button") || isStruck(el)) {
        continue;
      }
      const amounts = P.findAmounts(text);
      if (!amounts.length) {
        continue;
      }
      const others = occurrences.filter((occ) => el.parentElement.contains(occ.el) && !el.contains(occ.el)).length;
      if (!best || others > best.others) {
        best = { el, amount: amounts[amounts.length - 1].amount, others };
      }
    }
    return best;
  }

  const BARE_CURRENCY_RE = /^\s*(?:₹|rs\.?|inr)\s*$/i;
  const BARE_NUMBER_RE = /^\s*[\d,]+(?:\.\d{1,2})?\s*$/;
  const BARE_PAISE_RE = /^\s*\.\d{1,2}\s*$/;

  function amountOccurrences(textNodes) {
    const out = [];
    for (let i = 0; i < textNodes.length; i++) {
      const { node, el } = textNodes[i];
      const matches = P.findAmounts(node.data);
      if (matches.length) {
        for (const found of matches) {
          let amount = found.amount;
          let raw = found.raw;
          let paise = found.paise;
          // Merge split fractional span: <span>₹1,447</span><span>.50</span>
          if (!raw.includes(".") && i + 1 < textNodes.length && BARE_PAISE_RE.test(textNodes[i + 1].node.data)) {
            const nextParent = textNodes[i + 1].el;
            if (el.parentElement === nextParent.parentElement) {
              const frac = textNodes[i + 1].node.data.trim();
              raw = raw + frac;
              amount = P.normaliseAmount(raw.replace(/^(?:₹|rs\.?|inr)\s*/i, ""));
              paise = P.amountToPaise(amount) ?? paise;
            }
          }
          out.push({ el, raw, amount, paise, index: found.index, struck: isStruck(el) });
        }
      } else if (BARE_CURRENCY_RE.test(node.data) && i + 1 < textNodes.length && BARE_NUMBER_RE.test(textNodes[i + 1].node.data)) {
        // Merge split symbol + digits: <span>₹</span><span>1,447</span>
        const next = textNodes[i + 1];
        if (el.parentElement === next.el.parentElement) {
          const combined = node.data.trim() + next.node.data.trim();
          const joined = P.findAmounts(combined);
          if (joined.length) {
            out.push({ el: next.el, raw: combined, amount: joined[0].amount, paise: joined[0].paise, index: 0, struck: isStruck(next.el) });
          }
        }
      }
    }
    return out;
  }

  /* The biggest box around an amount that is still one row of the summary. */
  function rowOf(el, summaryRoot) {
    let row = el;
    for (let node = el.parentElement; node && node !== summaryRoot && summaryRoot.contains(node); node = node.parentElement) {
      if (P.cleanText(node.textContent).length > MAX_ROW_TEXT) {
        break;
      }
      row = node;
    }
    return row;
  }

  function collectTickables() {
    const out = [];
    const nodes = document.body.querySelectorAll('input[type=checkbox], input[type=radio], [role=checkbox], [role=radio], [role=switch]');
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
      return document.getElementById(labelledBy.split(" ")[0]);
    }
    let node = el.parentElement;
    while (node && node !== document.body && P.cleanText(node.textContent).length > MAX_TEXT) {
      node = node.parentElement;
    }
    return node && node !== document.body ? node : null;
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
      if (occ.struck) {
        continue;
      }
      const font = parseFloat(getComputedStyle(occ.el).fontSize);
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
      for (let probe = el, level = 0; probe && level < 3; probe = probe.parentElement, level++) {
        const ms = P.demoTimeMs(probe.textContent, now);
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
    for (const el of document.body.querySelectorAll(FIELD_SELECTOR)) {
      if (!isVisible(el)) {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (inViewport(rect)) {
        const frame = el.tagName === "IFRAME";
        const rawLabel = frame ? "Embedded frame" : P.cleanText(textOf(labelFor(el) || el)).slice(0, 40) || "Field";
        const label = frame ? rawLabel : P.maskSensitiveText(rawLabel) || "Field";
        regions.push({ x: rect.left, y: rect.top, width: rect.width, height: rect.height, kind: frame ? "frame" : "input", inputType: el.type, label, toggleable: false });
      }
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const el = node.parentElement;
      const pattern = P.sensitiveKind(node.data);
      if (!pattern || !isVisible(el)) {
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

  /* Just the private regions and the viewport they were measured in: { regions, viewport }. */
  function regions() {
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
