/* DarkLens pure deterministic verifier: integer-paise checkout totals and countdown deadline checks.
 * Exact parity with backend/money.py and backend/timer.py; zero floats, zero DOM, zero Chrome APIs.
 * Runs in the extension side panel, the interactive sandbox, and under `node --test`. */
(/** @param {any} root */ function (root) {
  "use strict";

  const cjsRequire =
    typeof module === "object" && module && typeof /** @type {any} */ (module).require === "function"
      ? /** @type {any} */ (module).require.bind(module)
      : typeof root.require === "function"
        ? root.require
        : null;
  const P = root.DarkLensParse || (cjsRequire ? cjsRequire("./parse.js") : null);

  const CURRENCY_PREFIX_RE = /^(?:₹|rs\.?|inr)\s*/i;
  const STRICT_AMOUNT_RE = /^(\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.(\d{1,2}))?$/;
  const FEE_RE = /\b(fees?|charges?|delivery|shipping|handling|packing|packaging|convenience|tax(es)?|gst)\b/i;

  /** @type {Record<string, number>} */
  const PERIODS_PER_YEAR = { once: 0, monthly: 12, yearly: 1 };

  const TOLERANCE_SECONDS = 5;
  const EXPIRY_GRACE_SECONDS = 15;
  const FAINT_PX = 10;
  const FAINT_CONTRAST = 3;
  // Claims about scarcity that a page cannot prove: noted, never called fake.
  const STOCK_CLAIM_RE =
    /\bonly\s+\d+\s+(?:items?|pieces?|left|remaining|in stock)\b|\b\d+\s+(?:people|others|shoppers|customers)\s+(?:are\s+)?(?:viewing|looking|browsing|bought\s+this)\b|\b(?:almost\s+gone|limited\s+stock|filling\s+up\s+fast|selling\s+fast)\b/i;

  /**
   * @typedef {Object} MoneyRawResult
   * @property {"verified" | "uncertain"} status
   * @property {string | null} today
   * @property {string | null} without_extras
   * @property {string | null} next_year
   * @property {string | null} next_year_without_extras
   * @property {string | null} first_year
   * @property {string | null} first_year_without_extras
   * @property {string | null} ongoing_annual
   * @property {string | null} ongoing_annual_without_extras
   * @property {string} reason
   */

  /**
   * @typedef {Object} RenewalAmount
   * @property {number} amount_paise
   * @property {"year"} period
   */

  /**
   * @typedef {Object} MoneyPanelResult
   * @property {"verified" | "uncertain"} status
   * @property {string} [reason]
   * @property {"INR"} currency
   * @property {number | null} due_now_paise
   * @property {number | null} estimated_without_extra_paise
   * @property {number | null} estimated_reduction_paise
   * @property {number | null} observed_reduction_paise
   * @property {number | null} coupled_discount_delta_paise
   * @property {number | null} remaining_fee_paise
   * @property {RenewalAmount | null} renewal_with_extra
   * @property {RenewalAmount | null} renewal_without_extra
   * @property {RenewalAmount | null} first_year_with_extra
   * @property {RenewalAmount | null} first_year_without_extra
   */

  /**
   * @typedef {Object} TimerVerdictResult
   * @property {"not_enough_yet" | "consistent" | "suspicious" | "contradicted"} verdict
   * @property {string} reason
   */

  /* Rupee amount parser matching backend/money.py parse_amount in whole paise. */
  /** @param {any} text @returns {number | null} */
  function parseAmountPaise(text) {
    if (typeof text !== "string") {
      return null;
    }
    let value = text.trim();
    if (!value) {
      return null;
    }
    let negative = false;
    if (value.startsWith("(") && value.endsWith(")")) {
      negative = true;
      value = value.slice(1, -1).trim();
    }
    if (/^[-−–]/.test(value)) {
      negative = true;
      value = value.slice(1).trim();
    } else if (value.startsWith("+")) {
      value = value.slice(1).trim();
    }
    const stripped = value.replace(CURRENCY_PREFIX_RE, "");
    const match = stripped.match(STRICT_AMOUNT_RE);
    if (!match) {
      return null;
    }
    const rupees = Number(match[1].replace(/,/g, ""));
    const paise = rupees * 100 + Number((match[2] || "").padEnd(2, "0"));
    return negative && paise !== 0 ? -paise : paise;
  }

  /** @param {number} totalSeconds @returns {string} */
  function formatDurationWords(totalSeconds) {
    const whole = Math.max(0, Math.floor(totalSeconds));
    const minutes = Math.floor(whole / 60);
    const seconds = whole % 60;
    if (minutes === 0) {
      return seconds + " s";
    }
    if (seconds === 0) {
      return minutes + " min";
    }
    return minutes + " min " + seconds + " s";
  }

  /** @param {any} a @param {any} b @returns {boolean} */
  function samePrice(a, b) {
    if (a == null || b == null) {
      return false;
    }
    const pa = parseAmountPaise(a);
    const pb = parseAmountPaise(b);
    if (pa !== null && pb !== null) {
      return pa === pb;
    }
    return (
      String(a).replace(/\s+/g, " ").trim().toLowerCase() ===
      String(b).replace(/\s+/g, " ").trim().toLowerCase()
    );
  }

  /** @param {any} price @returns {string | null} */
  function currencyOf(price) {
    if (!price) {
      return null;
    }
    const s = String(price).trim().toUpperCase();
    if (/^(?:₹|RS\.?|INR)/.test(s)) return "INR";
    if (/^(?:USD|US\$)/.test(s)) return "USD";
    if (/^(?:AUD|A\$)/.test(s)) return "AUD";
    if (/^(?:EUR|€)/.test(s)) return "EUR";
    if (/^(?:GBP|£)/.test(s)) return "GBP";
    return s.startsWith("$") ? "$" : null;
  }

  /** @param {number} paise @returns {string} */
  function formatPaise(paise) {
    if (P && typeof P.formatPaise === "function") {
      return P.formatPaise(paise);
    }
    const rupees = Math.floor(Math.abs(paise) / 100);
    const fraction = Math.abs(paise) % 100;
    let digits = String(rupees);
    let grouped = "";
    while (digits.length > (grouped ? 2 : 3)) {
      const take = grouped ? 2 : 3;
      grouped = "," + digits.slice(digits.length - take) + grouped;
      digits = digits.slice(0, digits.length - take);
    }
    return (paise < 0 ? "-₹" : "₹") + digits + grouped + (fraction ? "." + String(fraction).padStart(2, "0") : "");
  }

  /**
   * Internal integer-paise computation shared by checkMoneyRaw() and checkMoney().
   * @param {any} page
   * @returns {{ status: "uncertain", reason: string } | { status: "verified", today: number, withoutExtras: number, hasRecurring: boolean, firstYear: number, firstYearWithoutExtras: number, ongoingAnnual: number, ongoingAnnualWithoutExtras: number, remainingFee: number | null } | null}
   */
  function computeMoney(page) {
    if (!page || (page.page_type && page.page_type !== "checkout")) {
      return null;
    }
    /** @type {Map<string, any>} */
    const byId = new Map();
    for (const control of Array.isArray(page.controls) ? page.controls : []) {
      if (control && control.id) {
        byId.set(control.id, control);
      }
    }

    /** @type {Array<{ line: any, due: number, firstYear: number, ongoingAnnual: number }>} */
    const counted = [];
    for (const line of Array.isArray(page.lines) ? page.lines : []) {
      const ctrl = line && line.control_id ? byId.get(line.control_id) : null;
      if (line.optional && ctrl && ctrl.checked === false) {
        continue;
      }
      const paise = parseAmountPaise(line.amount);
      if (paise === null) {
        return {
          status: "uncertain",
          reason: `Could not read the amount "${line.amount}" on the line "${line.label}".`
        };
      }
      // Handle introductory monthly rates without double-counting Month 1:
      // Year 1 = introTotal + regular * (12 - intro_months); ongoing annual (Year 2+) = regular * 12.
      if (line.period === "monthly" && line.intro_amount != null && line.intro_months != null) {
        const introPaise = parseAmountPaise(line.intro_amount);
        if (introPaise === null || introPaise < 0) {
          return {
            status: "uncertain",
            reason: `Could not read the intro amount "${line.intro_amount}" on the line "${line.label}".`
          };
        }
        const introMonths = Number(line.intro_months);
        if (!Number.isInteger(introMonths) || introMonths < 1 || introMonths > 11) {
          return {
            status: "uncertain",
            reason: `Could not read the intro period on the line "${line.label}".`
          };
        }
        const introTotal = line.intro_is_total ? introPaise : introPaise * introMonths;
        counted.push({
          line,
          due: introPaise,
          firstYear: introTotal + paise * (12 - introMonths),
          ongoingAnnual: paise * 12
        });
        continue;
      }
      const annual = paise * (PERIODS_PER_YEAR[line.period] || 0);
      counted.push({ line, due: paise, firstYear: annual, ongoingAnnual: annual });
    }

    if (!counted.length) {
      return { status: "uncertain", reason: "No price lines were found on the page." };
    }

    const displayed = parseAmountPaise(page.displayed_total);
    if (displayed === null || displayed < 0) {
      return { status: "uncertain", reason: "The total shown by the page could not be read." };
    }

    const today = counted.reduce((sum, item) => sum + item.due, 0);
    const extras = counted.filter((i) => i.line.optional && i.due > 0).reduce((s, i) => s + i.due, 0);
    const hasRecurring = counted.some((i) => i.line.period === "monthly" || i.line.period === "yearly");
    const firstYear = counted.reduce((sum, item) => sum + item.firstYear, 0);
    const firstYearExtras = counted
      .filter((i) => i.line.optional && i.firstYear > 0)
      .reduce((s, i) => s + i.firstYear, 0);
    const ongoingAnnual = counted.reduce((sum, item) => sum + item.ongoingAnnual, 0);
    const ongoingAnnualExtras = counted
      .filter((i) => i.line.optional && i.ongoingAnnual > 0)
      .reduce((s, i) => s + i.ongoingAnnual, 0);
    const remainingFee =
      counted
        .filter((i) => !i.line.optional && i.line.period === "once" && FEE_RE.test(i.line.label || ""))
        .reduce((s, i) => s + Math.max(i.due, 0), 0) || null;

    if (today !== displayed) {
      return {
        status: "uncertain",
        reason: `The lines add up to ${formatPaise(today)} but the page shows ${formatPaise(displayed)}.`
      };
    }

    return {
      status: "verified",
      today,
      withoutExtras: Math.max(0, today - extras),
      hasRecurring,
      firstYear,
      firstYearWithoutExtras: Math.max(0, firstYear - firstYearExtras),
      ongoingAnnual,
      ongoingAnnualWithoutExtras: Math.max(0, ongoingAnnual - ongoingAnnualExtras),
      remainingFee
    };
  }

  /* Backend-shaped MoneyResult matching backend/money.py check_money(). */
  /** @param {any} page @returns {MoneyRawResult | null} */
  function checkMoneyRaw(page) {
    const computed = computeMoney(page);
    if (!computed) {
      return null;
    }
    if (computed.status !== "verified") {
      return {
        status: "uncertain",
        today: null,
        without_extras: null,
        next_year: null,
        next_year_without_extras: null,
        first_year: null,
        first_year_without_extras: null,
        ongoing_annual: null,
        ongoing_annual_without_extras: null,
        reason: computed.reason
      };
    }
    const firstYearFmt = computed.hasRecurring ? formatPaise(computed.firstYear) : null;
    const firstYearWithoutFmt = computed.hasRecurring ? formatPaise(computed.firstYearWithoutExtras) : null;
    const ongoingFmt = computed.hasRecurring ? formatPaise(computed.ongoingAnnual) : null;
    const ongoingWithoutFmt = computed.hasRecurring ? formatPaise(computed.ongoingAnnualWithoutExtras) : null;
    return {
      status: "verified",
      today: formatPaise(computed.today),
      without_extras: formatPaise(computed.withoutExtras),
      next_year: firstYearFmt,
      next_year_without_extras: firstYearWithoutFmt,
      first_year: firstYearFmt,
      first_year_without_extras: firstYearWithoutFmt,
      ongoing_annual: ongoingFmt,
      ongoing_annual_without_extras: ongoingWithoutFmt,
      reason: ""
    };
  }

  /* Panel-shaped MoneySummary matching analyzerClient.moneyView().
   * renewal_with_extra / renewal_without_extra carry ongoing_annual (Year 2+ rate);
   * first_year_with_extra / first_year_without_extra carry first_year (Year 1 total). */
  /** @param {any} page @returns {MoneyPanelResult | null} */
  function checkMoney(page) {
    const computed = computeMoney(page);
    if (!computed) {
      return null;
    }
    if (computed.status !== "verified") {
      return {
        status: "uncertain",
        reason: computed.reason,
        currency: "INR",
        due_now_paise: null,
        estimated_without_extra_paise: null,
        estimated_reduction_paise: null,
        observed_reduction_paise: null,
        coupled_discount_delta_paise: null,
        remaining_fee_paise: null,
        renewal_with_extra: null,
        renewal_without_extra: null,
        first_year_with_extra: null,
        first_year_without_extra: null
      };
    }
    return {
      status: "verified",
      currency: "INR",
      due_now_paise: computed.today,
      estimated_without_extra_paise: computed.withoutExtras,
      estimated_reduction_paise: computed.today - computed.withoutExtras,
      observed_reduction_paise: null,
      coupled_discount_delta_paise: null,
      remaining_fee_paise: computed.remainingFee,
      renewal_with_extra: computed.hasRecurring ? { amount_paise: computed.ongoingAnnual, period: "year" } : null,
      renewal_without_extra: computed.hasRecurring
        ? { amount_paise: computed.ongoingAnnualWithoutExtras, period: "year" }
        : null,
      first_year_with_extra: computed.hasRecurring ? { amount_paise: computed.firstYear, period: "year" } : null,
      first_year_without_extra: computed.hasRecurring
        ? { amount_paise: computed.firstYearWithoutExtras, period: "year" }
        : null
    };
  }

  /* Deterministic countdown verifier matching backend/timer.py timer_verdict(). */
  /** @param {any} page @param {any} previous @returns {TimerVerdictResult} */
  function checkTimer(page, previous) {
    if (!previous || !previous.time_ms) {
      return {
        verdict: "not_enough_yet",
        reason: "First scan on this page. Scan again after a reload to check the deadline."
      };
    }
    if (previous.has_timer === false || (previous.has_timer == null && previous.timer_seconds == null)) {
      return {
        verdict: "not_enough_yet",
        reason: "No countdown timer was observed on the earlier scan, so no deadline can be verified."
      };
    }
    if (!page || page.tab_hidden || previous.tab_hidden) {
      return {
        verdict: "not_enough_yet",
        reason: "The tab was hidden during one of the scans, so the countdown could not be verified."
      };
    }
    if (typeof page.time_ms !== "number" || !Number.isFinite(page.time_ms) || page.price == null || page.price === "") {
      return {
        verdict: "not_enough_yet",
        reason: "The page time or the price could not be read, so the deadline cannot be checked."
      };
    }
    if (previous.price == null || previous.price === "") {
      return {
        verdict: "not_enough_yet",
        reason: "The price could not be read on the last scan, so the deadline cannot be checked."
      };
    }
    if (page.time_ms < previous.time_ms) {
      return {
        verdict: "not_enough_yet",
        reason: "The clock went backwards between scans, so the deadline cannot be compared."
      };
    }

    const prevCur = previous.currency || currencyOf(previous.price);
    const currCur = page.currency || currencyOf(page.price);
    if (prevCur && currCur && String(prevCur).toUpperCase() !== String(currCur).toUpperCase()) {
      return {
        verdict: "not_enough_yet",
        reason: `The currency changed from ${prevCur} to ${currCur}, so the prices cannot be compared.`
      };
    }

    const graceSeconds = page.grace_seconds == null ? EXPIRY_GRACE_SECONDS : page.grace_seconds;
    const prevEnd = previous.time_ms + Math.max(previous.timer_seconds || 0, 0) * 1000;
    const currEnd = page.time_ms + Math.max(page.timer_seconds || 0, 0) * 1000;

    /** @returns {TimerVerdictResult} */
    const postExpiryChange = () => {
      const prevP = parseAmountPaise(previous.price);
      const currP = parseAmountPaise(page.price);
      if (prevP !== null && currP !== null && currP < prevP) {
        return {
          verdict: "suspicious",
          reason: `The countdown ended and the price dropped from ${previous.price} to ${page.price} instead of going up.`
        };
      }
      return {
        verdict: "consistent",
        reason: `The countdown ended and the price changed from ${previous.price} to ${page.price}.`
      };
    };

    if (page.time_ms >= prevEnd + graceSeconds * 1000) {
      if (samePrice(page.price, previous.price)) {
        return {
          verdict: "contradicted",
          reason: `The countdown ended but the price is still ${page.price}.`
        };
      }
      return postExpiryChange();
    }

    if (page.time_ms >= prevEnd - TOLERANCE_SECONDS * 1000) {
      if (!samePrice(page.price, previous.price)) {
        return postExpiryChange();
      }
      const restarted = (page.timer_seconds || 0) > graceSeconds + TOLERANCE_SECONDS;
      if (page.time_ms >= prevEnd && !restarted) {
        return {
          verdict: "not_enough_yet",
          reason: "The countdown has only just ended. Scan again in a moment to see whether the price changes."
        };
      }
    }

    const movedMs = currEnd - prevEnd;
    if (Math.abs(movedMs) <= TOLERANCE_SECONDS * 1000) {
      return { verdict: "consistent", reason: "The end time did not move since the last scan." };
    }
    const direction = movedMs > 0 ? "later" : "earlier";
    return {
      verdict: "suspicious",
      reason: `The end of the sale moved ${formatDurationWords(Math.floor(Math.abs(movedMs) / 1000))} ${direction} since the last scan.`
    };
  }

  /* The lines the page's total is made of, by label and due-today amount so two scans line up. */
  /** @param {any} page @returns {Array<{ key: string, label: string, amount_paise: number }>} */
  function countedLines(page) {
    /** @type {Map<string, any>} */
    const byId = new Map();
    for (const control of Array.isArray(page && page.controls) ? page.controls : []) {
      if (control && control.id) {
        byId.set(control.id, control);
      }
    }
    return (Array.isArray(page && page.lines) ? page.lines : [])
      .filter((/** @type {any} */ line) => {
        if (!line.optional) {
          return true;
        }
        const ctrl = line.control_id ? byId.get(line.control_id) : null;
        return Boolean(ctrl && ctrl.checked === true);
      })
      .map((/** @type {any} */ line) => {
        const dueAmount =
          line.period === "monthly" && line.intro_amount != null && line.intro_months != null
            ? line.intro_amount
            : line.amount;
        return {
          key: `${line.label}|${dueAmount}`,
          label: line.label,
          amount_paise: parseAmountPaise(dueAmount) || 0
        };
      });
  }

  /* role "before": a line that is gone later was removed. role "after": a line that was not there before was added. */
  /** @param {string} label @param {any} page @param {any} money @param {any} other @param {"before" | "after"} role */
  function buildCompareColumn(label, page, money, other, role) {
    const mine = countedLines(page);
    const otherLines = countedLines(other);
    const theirs = new Set(otherLines.map((line) => line.key));
    /** @type {Array<{ label: string, amount_paise: number, state: string, note?: string }>} */
    const lines = mine.map((line) => ({
      label: line.label,
      amount_paise: line.amount_paise,
      state: theirs.has(line.key) ? "kept" : role === "after" ? "added" : "removed"
    }));
    for (const line of otherLines) {
      if (!mine.some((own) => own.key === line.key)) {
        lines.push({
          label: line.label,
          amount_paise: 0,
          state: "note",
          note: "Not on the bill " + label.toLowerCase()
        });
      }
    }
    return {
      label,
      total_paise: money && money.due_now_paise !== null && money.due_now_paise !== undefined ? money.due_now_paise : 0,
      lines,
      renewal_paise: money && money.renewal_with_extra ? money.renewal_with_extra.amount_paise : null,
      first_year_paise: money && money.first_year_with_extra ? money.first_year_with_extra.amount_paise : null
    };
  }

  const api = {
    parseAmountPaise,
    formatDurationWords,
    samePrice,
    currencyOf,
    checkMoneyRaw,
    checkMoney,
    checkTimer,
    countedLines,
    buildCompareColumn,
    FAINT_PX,
    FAINT_CONTRAST,
    STOCK_CLAIM_RE,
    TOLERANCE_SECONDS,
    EXPIRY_GRACE_SECONDS
  };

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.DarkLensVerify = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
