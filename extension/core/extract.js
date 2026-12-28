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
(/** @param {any} root */ function (root) {
  "use strict";

  const cjsRequire =
    typeof module === "object" && module && typeof /** @type {any} */ (module).require === "function"
      ? /** @type {any} */ (module).require.bind(module)
      : typeof root.require === "function"
        ? root.require
        : null;
  const P = root.DarkLensParse || (cjsRequire ? cjsRequire("./parse.js") : null);
  const DomWalk = root.DarkLensDomWalk || (cjsRequire ? cjsRequire("./domWalk.js") : null);
  const PiiRegions = root.DarkLensPiiRegions || (cjsRequire ? cjsRequire("./piiRegions.js") : null);

  const MAX_CONTROLS = 300;
  const MAX_TEXT = 200;
  const MAX_ROW_TEXT = 160;
  const TOTAL_LABEL_RE = /\b(?:grand\s+)?total\b|\bamount\s+due\b|\bamount\s+payable\b|\byou\s+pay\b|\bto\s+pay\b/i;
  const NON_TOTAL_RE = /\b(?:total\s+(?:savings?|discounts?|items?|mrp(?:\s+price)?)|you\s+save|saved?\s+in\s+total)\b/i;
  const SUBTOTAL_RE = /\b(?:sub\s*-?\s*total|items?\s+total)\b/i;
  const TIMER_CONTEXT_RE = /\b(?:ends?|left|remaining|hurry|closing|only|until|expire[sd]?)\b/i;
  const OFFER_ENDED_RE = /\b(?:offer|sale|deal)\s+(?:has\s+)?ended\b/i;
  const DEMO_TIME_RE = /demo\s*time/i;
  const IGNORED_AMOUNT_PREFIX_RE = /\b(?:save|saving|saved|off|mrp|was)\s*:?\s*$/i;
  const ENDS_IN_CURRENCY_RE = /(?:₹|\b(?:rs\.?|inr))\s*$/i;
  const BARE_NUMBER_RE = /^\s*[\d,]+(?:\.\d{1,2})?\s*$/;
  const BARE_PAISE_RE = /^\s*\.\d{1,2}\s*$/;
  // "Coupon <b>−</b><b>₹51</b>": a minus sign that ends the text right before an amount. "Plan - ₹999" is a dash.
  const TRAILING_MINUS_RE = /(?:^|\s)[-−–]$/;

  /** @typedef {{ id?: string, text: string, kind: string, checked?: boolean, font_px?: number, contrast?: number | null }} ControlData */
  /** @typedef {{ el: Element, control: ControlData }} ControlEntry */
  /** @typedef {{ el: Element, textEl: Element, raw: string, amount: string, paise: number, index: number, struck: boolean }} AmountOccurrence */
  /** @typedef {{ el: Element, labelEl: Element | null, kind: string, checked: boolean, text: string, font: number, contrast: number | null, entry?: ControlEntry }} Tickable */
  /** @typedef {{ entry: ControlEntry, label: string, amount: string, period: string, optional: boolean, intro_amount?: string, intro_months?: number, intro_is_total?: boolean }} CheckoutLine */

  // Filled by describe(): the element behind each control id, and the elements whose text a control already carries.
  /** @type {Map<string, Element>} */ let elements = new Map();
  /** @type {WeakSet<Element>} */ let carried = new WeakSet();

  /** @param {string} text @returns {string} */
  const cut = (text) => text.slice(0, MAX_TEXT);
  /** @param {number} n @returns {number} */
  const round = (n) => Math.round(n);

  /* The element id stays in the page; the panel gets plain data it can send on. */
  /** @param {ControlData} control @returns {ControlData} */
  function publicControl(control) {
    /** @type {ControlData} */ const out = { id: control.id, text: control.text, kind: control.kind };
    if (typeof control.checked === "boolean") out.checked = control.checked;
    if (typeof control.font_px === "number" && Number.isFinite(control.font_px)) out.font_px = control.font_px;
    if (typeof control.contrast === "number" && Number.isFinite(control.contrast)) out.contrast = control.contrast;
    return out;
  }

  /** @param {any} ctx @param {Element | null} el @returns {boolean} */
  function isCarried(ctx, el) {
    for (let node = el; node && node !== document.body; node = ctx.parentOf(node)) {
      if (carried.has(node)) return true;
    }
    return false;
  }

  /** @param {Element} el @returns {string | null} */
  function controlKind(el) {
    if (el.matches("a[href], [role=link]")) return "link";
    return el.matches("button, [role=button], summary") ? "button" : null;
  }

  /** @param {any} ctx @param {Element} el @param {string | null} kind @param {string} text @returns {ControlData} */
  function generic(ctx, el, kind, text) {
    const style = ctx.computedStyle(el);
    return { text, kind: kind || "text", font_px: round(parseFloat(style.fontSize)), contrast: P.contrastRatio(style.color, ctx.effectiveBackground(el)) };
  }

  /* Picks a row's actual charge when multiple non-struck amounts appear (e.g. "Protect+ ₹399 (save ₹100)"
   * or "MRP ₹1,299 ₹999"), ignoring amounts preceded by save/saving/saved/off/mrp/was. */
  /** @param {string} text @param {AmountOccurrence[]} members @returns {string} */
  function pickLineAmount(text, members) {
    if (!members.length) {
      const found = P.findAmounts(text);
      return found.length ? found[found.length - 1].amount : "";
    }
    if (members.length === 1) return members[0].amount;
    const rowAmounts = P.findAmounts(text);
    /** @type {AmountOccurrence[]} */ const kept = [];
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
      if (!matched || !IGNORED_AMOUNT_PREFIX_RE.test(text.slice(0, matched.index))) kept.push(member);
    }
    return kept.length ? kept[kept.length - 1].amount : members[members.length - 1].amount;
  }

  /* The row that shows one total, preferring the one sitting among the other price rows. */
  /** @param {any} ctx @param {Element[]} elementsInOrder @param {AmountOccurrence[]} occurrences @returns {{ el: Element, amount: string, others: number } | null} */
  function findTotalRow(ctx, elementsInOrder, occurrences) {
    /** @type {{ el: Element, amount: string, others: number } | null} */ let best = null;
    for (const el of elementsInOrder) {
      const text = P.cleanText(ctx.textOf(el));
      if (text.length > 80 || !TOTAL_LABEL_RE.test(text) || SUBTOTAL_RE.test(text) || NON_TOTAL_RE.test(text) || ctx.isInLink(el) || ctx.isStruck(el)) {
        continue;
      }
      const amounts = P.findAmounts(text);
      if (!amounts.length) continue;
      const others = occurrences.filter((occ) => ctx.holds(ctx.parentOf(el), occ.el) && !ctx.holds(el, occ.el)).length;
      if (!best || others > best.others || (others === best.others && others > 0 && !ctx.holds(best.el, el))) {
        best = { el, amount: amounts[amounts.length - 1].amount, others };
      }
    }
    return best;
  }

  /* Resolves a CSS ::before currency prefix on textNodes[index]'s element, immediate wrapper, or preceding empty icon. */
  /** @param {any} ctx @param {Array<{ node: Text, el: Element }>} textNodes @param {number} index @returns {{ prefix: string, holder: Element | null }} */
  function pseudoPrefixFor(ctx, textNodes, index) {
    const before = textNodes[index - 1];
    const textEl = textNodes[index].el;
    const direct = ctx.pseudoCurrencyPrefix(textEl);
    if (direct && (!before || !ctx.holds(textEl, before.el))) return { prefix: direct, holder: textEl };
    const parent = ctx.parentOf(textEl);
    if (parent && parent !== document.body) {
      const inherited = ctx.pseudoCurrencyPrefix(parent);
      if (inherited && (!before || !ctx.holds(parent, before.el))) return { prefix: inherited, holder: parent };
    }
    const prevEl = textEl.previousElementSibling;
    if (prevEl && (!before || !ctx.holds(prevEl, before.el)) && ctx.isVisible(prevEl)) {
      const prevPrefix = ctx.pseudoCurrencyPrefix(prevEl);
      if (prevPrefix && ctx.textOf(prevEl).trim() === prevPrefix.trim()) return { prefix: prevPrefix, holder: prevEl };
    }
    return { prefix: "", holder: null };
  }

  /* Every amount on the page. Shops cut one price into pieces (₹ | 1,447 | .50) or render the
   * currency symbol via CSS ::before: pieces are joined and belong to the smallest holding element. */
  /** @param {any} ctx @param {Array<{ node: Text, el: Element }>} textNodes @returns {AmountOccurrence[]} */
  function amountOccurrences(ctx, textNodes) {
    /** @type {AmountOccurrence[]} */ const out = [];
    /** @param {{ el: Element } | undefined} a @param {{ el: Element } | undefined} b @returns {boolean} */
    const near = (a, b) =>
      Boolean(a && b) &&
      [/** @type {{ el: Element }} */ (a).el, ctx.parentOf(/** @type {{ el: Element }} */ (a).el)].some(
        (el) => Boolean(el) && ctx.holds(el, /** @type {{ el: Element }} */ (b).el) && (el === /** @type {{ el: Element }} */ (b).el || el === ctx.parentOf(/** @type {{ el: Element }} */ (b).el))
      );
    /** @param {Element} el @param {Element} other @returns {Element} */
    const around = (el, other) => {
      let probe = el;
      while (probe && !ctx.holds(probe, other)) {
        const up = ctx.parentOf(probe);
        if (!up) break;
        probe = up;
      }
      return probe;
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
      } else if (BARE_NUMBER_RE.test(text)) {
        const { prefix, holder } = pseudoPrefixFor(ctx, textNodes, i);
        if (prefix) {
          text = prefix.replace(/\s+$/, (ws) => (ws ? " " : "")) + text.trimStart();
          if (holder && holder !== el) el = around(el, holder);
        }
      }
      if (/\d\s*$/.test(text) && !/\.\d{1,2}\s*$/.test(text) && P.findAmounts(text).length && near(textNodes[i], textNodes[i + 1]) && BARE_PAISE_RE.test(textNodes[i + 1].node.data)) {
        i++;
        text = text.trimEnd() + textNodes[i].node.data.trim();
        el = around(el, textNodes[i].el);
      }
      P.findAmounts(text).forEach((/** @type {any} */ found, /** @type {number} */ k) => {
        const cutMinus = k === 0 && found.paise > 0 && !text.slice(0, found.index).trim() && near(before, { el: textEl }) && TRAILING_MINUS_RE.test(before.node.data);
        out.push({ el, textEl, raw: found.raw, amount: (cutMinus ? "-" : "") + found.amount, paise: cutMinus ? -found.paise : found.paise, index: found.index, struck: ctx.isStruck(textEl) });
      });
    }
    return out;
  }

  /* The biggest box around an amount that is still one row of the summary. */
  /** @param {any} ctx @param {Element} el @param {Element | null} summaryRoot @returns {Element} */
  function rowOf(ctx, el, summaryRoot) {
    let row = el;
    for (let node = ctx.parentOf(el); node && node !== summaryRoot && ctx.holds(summaryRoot, node); node = ctx.parentOf(node)) {
      if (P.cleanText(ctx.textOf(node)).length > MAX_ROW_TEXT) break;
      row = node;
    }
    return row;
  }

  /** @param {any} ctx @returns {Tickable[]} */
  function collectTickables(ctx) {
    /** @type {Tickable[]} */ const out = [];
    for (const el of ctx.findAll("input[type=checkbox], input[type=radio], [role=checkbox], [role=radio], [role=switch]")) {
      const labelEl = ctx.labelFor(el);
      if (!ctx.isVisible(el) && !(labelEl && ctx.isVisible(labelEl))) continue;
      const inputEl = /** @type {HTMLInputElement} */ (el);
      const role = el.getAttribute("role") || inputEl.type;
      const text = P.maskSensitiveText(P.cleanText(ctx.textOf(labelEl || el))) || ctx.accessibleName(el);
      if (!text) continue;
      const style = ctx.mainStyle(labelEl || el, Math.max);
      out.push({
        el, labelEl, kind: role === "radio" ? "radio" : "checkbox",
        checked: typeof inputEl.checked === "boolean" ? inputEl.checked : el.getAttribute("aria-checked") === "true",
        text: cut(text), font: style.font, contrast: style.contrast
      });
    }
    return out;
  }

  /** @param {any} ctx @param {Array<{ node: Text, el: Element }>} textNodes @param {Element[]} elementsInOrder @returns {boolean} */
  function hasOfferEnded(ctx, textNodes, elementsInOrder) {
    for (const { node } of textNodes) {
      if (OFFER_ENDED_RE.test(node.data)) return true;
    }
    for (const el of elementsInOrder) {
      const clean = P.cleanText(ctx.textOf(el));
      if (clean.length <= 80 && OFFER_ENDED_RE.test(clean)) return true;
    }
    return false;
  }

  /* The countdown: a bare m:ss or h:mm:ss text, preferring one with words like "ends" or "left". */
  /** @param {any} ctx @param {Array<{ node: Text, el: Element }>} textNodes @returns {{ seconds: number, boxEl: Element } | null} */
  function findTimer(ctx, textNodes) {
    /** @type {Array<{ seconds: number, boxEl: Element, withWords: boolean }>} */ const candidates = [];
    for (const { node, el } of textNodes) {
      const seconds = P.countdownSeconds(node.data);
      if (seconds === null) continue;
      const boxEl = rowOf(ctx, el, document.body);
      const context = P.cleanText(ctx.textOf(boxEl));
      if (DEMO_TIME_RE.test(context)) continue;
      candidates.push({ seconds, boxEl, withWords: TIMER_CONTEXT_RE.test(context) });
    }
    if (!candidates.length) return null;
    const chosen = candidates.find((candidate) => candidate.withWords) || candidates[0];
    return { seconds: chosen.seconds, boxEl: chosen.boxEl };
  }

  /** @param {any} ctx @param {AmountOccurrence[]} occurrences @returns {string | null} */
  function pickPrice(ctx, occurrences) {
    /** @type {{ amount: string, font: number } | null} */ let best = null;
    for (const occ of occurrences) {
      if (occ.struck || occ.paise < 0) continue;
      const font = parseFloat(ctx.computedStyle(occ.textEl).fontSize);
      if (!best || font > best.font) best = { amount: occ.amount, font };
    }
    return best ? best.amount : null;
  }

  /**
   * Only allow page-supplied demo clock text to override `Date.now()` on explicit local demo
   * or GitHub Pages demo origins so live stores can never spoof countdown timestamps.
   * @returns {boolean}
   */
  function isDemoClockAllowed() {
    try {
      const parsed = new URL(String((location && location.href) || ""));
      const protocol = parsed.protocol.toLowerCase();
      const host = parsed.hostname.toLowerCase();
      const pathname = parsed.pathname.toLowerCase();
      if (protocol === "file:") return true;
      if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]") return true;
      if (host.endsWith(".github.io") && pathname.includes("/demo/")) return true;
      return false;
    } catch (_) {
      return false;
    }
  }

  /** @param {any} ctx @param {Array<{ node: Text, el: Element }>} textNodes @param {number} now @returns {number | null} */
  function findDemoTime(ctx, textNodes, now) {
    for (const { node, el } of textNodes) {
      if (!DEMO_TIME_RE.test(node.data)) continue;
      for (let probe = /** @type {Element | null} */ (el), level = 0; probe && level < 3; probe = ctx.parentOf(probe), level++) {
        const ms = P.demoTimeMs(ctx.textOf(probe), now);
        if (ms !== null) return ms;
      }
    }
    return null;
  }

  function describe() {
    const ctx = DomWalk.createDomContext();
    elements = new Map();
    carried = new WeakSet();
    const now = Date.now();
    const base = {
      url: location.href, title: document.title, time_ms: now,
      demo_time: /** @type {string | null} */ (null), has_timer: false, has_price: false,
      timer_seconds: 0, timer_control: /** @type {string | null} */ (null),
      price: /** @type {string | null} */ (null), displayed_total: /** @type {string | null} */ (null),
      total_control: /** @type {string | null} */ (null),
      controls: /** @type {ControlData[]} */ ([]), lines: /** @type {any[]} */ ([]), private_regions: /** @type {any[]} */ ([]),
      tab_hidden: Boolean(document.hidden), viewport: { width: window.innerWidth, height: window.innerHeight }
    };
    if (!document.body) return Object.assign(base, { page_type: "none" });

    const elementsInOrder = ctx.visibleElements();
    const textNodes = ctx.visibleTextNodes();
    const occurrences = amountOccurrences(ctx, textNodes);
    const total = findTotalRow(ctx, elementsInOrder, occurrences);
    const tickables = collectTickables(ctx);
    /** @type {ControlEntry[]} */ const entries = [];
    /** @type {CheckoutLine[]} */ const lines = [];

    /** @param {Element} el @param {ControlData} control @returns {ControlEntry} */
    function addEntry(el, control) {
      const entry = { el, control };
      entries.push(entry);
      carried.add(el);
      return entry;
    }

    /** @param {ControlEntry} entry @param {string} label @param {string} text @param {AmountOccurrence[]} members @param {boolean} optional */
    function pushLine(entry, label, text, members, optional) {
      const period = P.periodOf(text);
      const intro = period === "monthly" ? P.introRateOf(text) : null;
      /** @type {CheckoutLine} */
      const line = { entry, label, amount: intro ? intro.regular_amount : pickLineAmount(text, members), period, optional };
      if (intro) {
        line.intro_amount = intro.intro_amount;
        line.intro_months = intro.intro_months;
        line.intro_is_total = intro.intro_is_total;
      }
      lines.push(line);
    }

    // 1. Tick boxes carry their label's text and their ticked state.
    for (const tickable of tickables) {
      tickable.entry = addEntry(tickable.labelEl || tickable.el, {
        text: tickable.text, kind: tickable.kind, checked: tickable.checked,
        font_px: round(tickable.font), contrast: tickable.contrast
      });
    }

    // 2. Price rows: every amount before the total, inside the box that holds the total.
    let summaryRoot = total ? ctx.parentOf(total.el) : null;
    if (total && summaryRoot) {
      for (let depth = 0; depth < 3 && summaryRoot && summaryRoot !== document.body; depth++) {
        const hasSiblingPrice = occurrences.some(
          (occ) => !occ.struck && !ctx.isAfter(occ.el, total.el) && ctx.holds(summaryRoot, occ.el) && !ctx.holds(total.el, occ.el)
        );
        if (hasSiblingPrice) break;
        summaryRoot = ctx.parentOf(summaryRoot);
      }
    }
    /** @type {ControlEntry | null} */ let totalEntry = null;
    if (total) {
      const totalStyle = ctx.mainStyle(total.el, Math.max);
      totalEntry = addEntry(total.el, {
        text: cut(P.maskSensitiveText(P.cleanText(ctx.textOf(total.el)))),
        kind: "text", font_px: totalStyle.font, contrast: totalStyle.contrast
      });
      /** @type {Map<Element, AmountOccurrence[]>} */ const rows = new Map();
      const tickableRoots = tickables.map((t) => t.labelEl || t.el);
      for (const occ of occurrences) {
        if (occ.struck || ctx.isAfter(occ.el, total.el) || ctx.holds(total.el, occ.el) || !ctx.holds(summaryRoot, occ.el) || occ.el === summaryRoot) continue;
        if (ctx.isInLink(occ.el) || ctx.isInsideAny(occ.el, tickableRoots)) continue;
        const row = rowOf(ctx, occ.el, summaryRoot);
        let group = rows.get(row);
        if (!group) { group = []; rows.set(row, group); }
        group.push(occ);
      }
      for (const [rowEl, members] of rows) {
        const text = P.cleanText(ctx.textOf(rowEl));
        const rowAmounts = P.findAmounts(text);
        const first = rowAmounts[0];
        if (!first) continue;
        const last = rowAmounts[rowAmounts.length - 1];
        const style = ctx.mainStyle(rowEl, Math.min);
        const entry = addEntry(rowEl, { text: cut(P.maskSensitiveText(text)), kind: "text", font_px: style.font, contrast: style.contrast });
        pushLine(entry, P.maskSensitiveText(P.labelBefore(text, first.index) || P.cleanText(text.slice(last.index + last.raw.length))), text, members, false);
      }
    }

    // 3. An optional line is a tick box whose own label shows a price.
    for (const tickable of tickables) {
      const labelEl = tickable.labelEl || tickable.el;
      const text = P.cleanText(ctx.textOf(labelEl));
      const amounts = occurrences.filter((occ) => !occ.struck && ctx.holds(labelEl, occ.el));
      const shown = P.findAmounts(text);
      if (!amounts.length || !shown.length || !total || !tickable.entry || ctx.isAfter(labelEl, total.el) || !ctx.holds(summaryRoot, labelEl)) continue;
      pushLine(tickable.entry, P.maskSensitiveText(P.labelBefore(text, shown[0].index) || text), text, amounts, true);
    }

    // 4. The countdown, and the box that gives it its words.
    const foundTimer = findTimer(ctx, textNodes);
    const offerEnded = hasOfferEnded(ctx, textNodes, elementsInOrder);
    /** @type {ControlEntry | null} */ let timerControl = null;
    if (foundTimer) {
      const style = ctx.mainStyle(foundTimer.boxEl, Math.max);
      timerControl = addEntry(foundTimer.boxEl, {
        text: cut(P.maskSensitiveText(P.cleanText(ctx.textOf(foundTimer.boxEl)))),
        kind: "text", font_px: style.font, contrast: style.contrast
      });
    }

    // 4b. Mask compact multi-node sensitive containers as one carried control so sibling names cannot leak.
    const privateResult = PiiRegions.measurePrivateRegions(ctx, textNodes, total ? total.el : null);
    for (const containerEl of privateResult.containers) {
      if (entries.length >= MAX_CONTROLS || isCarried(ctx, containerEl)) continue;
      const clean = P.cleanText(ctx.textOf(containerEl));
      if (clean) addEntry(containerEl, generic(ctx, containerEl, controlKind(containerEl), cut(P.maskSensitiveText(clean))));
    }

    // 5. Everything else a shopper can read, each piece of text exactly once.
    for (const el of elementsInOrder) {
      if (entries.length >= MAX_CONTROLS || isCarried(ctx, el)) continue;
      const kind = controlKind(el);
      const own = ctx.ownText(el);
      if (!kind && !own) continue;
      const full = P.maskSensitiveText(P.cleanText(ctx.textOf(el)));
      if (full.length <= MAX_TEXT) {
        const text = full || ctx.accessibleName(el);
        if (text) addEntry(el, generic(ctx, el, kind, text));
      } else if (own) {
        addEntry(el, generic(ctx, el, kind, cut(P.maskSensitiveText(own))));
        carried.delete(el);
      }
    }

    entries.sort(ctx.inDocumentOrder);
    entries.forEach((entry, i) => {
      entry.control.id = "c" + (i + 1);
      elements.set(entry.control.id, entry.el);
    });

    const demoTime = isDemoClockAllowed() ? findDemoTime(ctx, textNodes, now) : null;
    const hasTimer = Boolean(foundTimer || offerEnded);
    const hasPrice = occurrences.length > 0;
    return Object.assign(base, {
      page_type: total ? "checkout" : hasTimer && hasPrice ? "sale" : "none",
      time_ms: demoTime === null ? now : demoTime,
      demo_time: demoTime === null ? null : P.formatClock(demoTime),
      has_timer: hasTimer,
      has_price: hasPrice,
      timer_seconds: foundTimer ? foundTimer.seconds : 0,
      timer_control: timerControl ? timerControl.control.id || null : null,
      price: total ? null : pickPrice(ctx, occurrences),
      displayed_total: total ? total.amount : null,
      total_control: totalEntry ? totalEntry.control.id || null : null,
      controls: entries.map((entry) => publicControl(entry.control)),
      lines: lines.map((line) => {
        /** @type {Record<string, any>} */
        const out = { control_id: line.entry.control.id, label: line.label, amount: line.amount, period: line.period, optional: line.optional };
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

  /* Just the countdown: { seconds, text } or null. Light enough to call twice, seconds apart. */
  function timer() {
    const ctx = DomWalk.createDomContext();
    const found = findTimer(ctx, ctx.visibleTextNodes());
    return found ? { seconds: found.seconds, text: P.cleanText(ctx.textOf(found.boxEl)) } : null;
  }

  /* Just the private regions and the viewport they were measured in: { regions, viewport }. */
  function regions() {
    const ctx = DomWalk.createDomContext();
    return { regions: PiiRegions.measurePrivateRegions(ctx).regions, viewport: { width: window.innerWidth, height: window.innerHeight } };
  }

  const api = {
    describe,
    timer,
    regions,
    /** @param {string[]} ids @param {string | null} [focusId] */
    highlight(ids, focusId) {
      /** @type {Array<{ el: Element, focus: boolean }>} */ const items = [];
      for (const id of ids) {
        const el = elements.get(id);
        if (el) items.push({ el, focus: id === focusId });
      }
      root.DarkLensHighlight.show(items);
    },
    clearHighlight() {
      root.DarkLensHighlight.clear();
    }
  };

  if (typeof module === "object" && module.exports) module.exports = api;
  root.darklens = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
