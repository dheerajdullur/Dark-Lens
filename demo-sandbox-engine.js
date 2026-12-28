/**
 * DarkLens Interactive Sandbox — Pure Verification & Masked Schematic Engine
 *
 * Deterministic integer-paise money verifier (matching backend/money.py),
 * countdown deadline verifier (matching backend/timer.py), live masked schematic
 * canvas renderer (zero input .value reads), grounded finding builder, and
 * Before/After comparison column builder.
 */
(function (global) {
  "use strict";

  const P = global.DarkLensParse;
  const { ASSESSMENT, VERIFICATION } = global.DarkLensTypes;

  const FEE_RE = /\b(fees?|charges?|delivery|shipping|handling|packing|packaging|convenience|tax(es)?|gst)\b/i;
  const STOCK_CLAIM_RE =
    /\bonly\s+\d+\s+(?:items?|pieces?|left|remaining|in stock)\b|\b\d+\s+(?:people|others|shoppers|customers)\s+(?:are\s+)?(?:viewing|looking|browsing|bought\s+this)\b|\b(?:almost\s+gone|limited\s+stock|filling\s+up\s+fast|selling\s+fast)\b/i;
  const SHAMING_RE =
    /\b(?:rather\s+pay\s+full\s+price|accept\s+risk|i\s+don'?t\s+want\s+to\s+save|hate\s+saving|stay\s+unprotected|pay\s+more\s+later)\b/i;

  const CURRENCY_PREFIX_RE = /^(?:₹|rs\.?|inr)\s*/i;
  const STRICT_AMOUNT_RE = /^(\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.(\d{1,2}))?$/;

  const FAINT_PX = 9;
  const FAINT_CONTRAST = 3;
  const TOLERANCE_SECONDS = 5;
  const EXPIRY_GRACE_SECONDS = 15;
  const MASK_FILL = "#111827";

  /* Rupee amount parser matching backend/money.py parse_amount in whole paise. */
  function parseAmountPaise(text) {
    if (typeof text !== "string") return null;
    let value = text.trim();
    if (!value) return null;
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
    if (!match) return null;
    const rupees = Number(match[1].replace(/,/g, ""));
    const paise = rupees * 100 + Number((match[2] || "").padEnd(2, "0"));
    return negative && paise !== 0 ? -paise : paise;
  }

  function formatDurationWords(totalSeconds) {
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    if (minutes === 0) return `${seconds} s`;
    if (seconds === 0) return `${minutes} min`;
    return `${minutes} min ${seconds} s`;
  }

  function samePrice(a, b) {
    if (a == null || b == null) return false;
    const pa = parseAmountPaise(a);
    const pb = parseAmountPaise(b);
    if (pa !== null && pb !== null) return pa === pb;
    return String(a).replace(/\s+/g, " ").trim().toLowerCase() === String(b).replace(/\s+/g, " ").trim().toLowerCase();
  }

  function currencyOf(price) {
    if (!price) return null;
    const s = String(price).trim().toUpperCase();
    if (/^(?:₹|RS\.?|INR)/.test(s)) return "INR";
    if (/^(?:USD|US\$)/.test(s)) return "USD";
    if (/^(?:AUD|A\$)/.test(s)) return "AUD";
    if (/^(?:EUR|€)/.test(s)) return "EUR";
    if (/^(?:GBP|£)/.test(s)) return "GBP";
    return s.startsWith("$") ? "$" : null;
  }

  function uncertainMoney(reason) {
    return {
      status: "uncertain",
      reason,
      currency: "INR",
      due_now_paise: null,
      estimated_without_extra_paise: null,
      estimated_reduction_paise: null,
      observed_reduction_paise: null,
      coupled_discount_delta_paise: null,
      remaining_fee_paise: null,
      renewal_with_extra: null,
      renewal_without_extra: null,
    };
  }

  /* Deterministic integer-paise verifier matching backend/money.py */
  function checkMoneyLive(page) {
    if (!page || page.page_type !== "checkout") return null;
    const byId = new Map((page.controls || []).map((c) => [c.id, c]));
    const periodsPerYear = { once: 0, monthly: 12, yearly: 1 };
    const counted = [];

    for (const line of page.lines || []) {
      const ctrl = line.control_id ? byId.get(line.control_id) : null;
      if (line.optional && ctrl && ctrl.checked === false) continue;

      const paise = parseAmountPaise(line.amount);
      if (paise === null) {
        return uncertainMoney(`Could not read the amount "${line.amount}" on the line "${line.label}".`);
      }
      if (line.period === "monthly" && line.intro_amount != null && line.intro_months != null) {
        const introPaise = parseAmountPaise(line.intro_amount);
        if (introPaise === null || introPaise < 0) {
          return uncertainMoney(`Could not read the intro amount "${line.intro_amount}" on the line "${line.label}".`);
        }
        const introTotal = line.intro_is_total ? introPaise : introPaise * line.intro_months;
        counted.push({ line, due: introPaise, yearly: introTotal + paise * (12 - line.intro_months) });
        continue;
      }
      counted.push({ line, due: paise, yearly: paise * (periodsPerYear[line.period] || 0) });
    }

    if (!counted.length) return uncertainMoney("No price lines were found on the page.");

    const displayed = parseAmountPaise(page.displayed_total);
    if (displayed === null || displayed < 0) {
      return uncertainMoney("The total shown by the page could not be read.");
    }

    const today = counted.reduce((sum, item) => sum + item.due, 0);
    const extras = counted.filter((i) => i.line.optional && i.due > 0).reduce((s, i) => s + i.due, 0);
    const hasRecurring = counted.some((i) => i.line.period === "monthly" || i.line.period === "yearly");
    const nextYear = counted.reduce((sum, item) => sum + item.yearly, 0);
    const nextYearExtras = counted
      .filter((i) => i.line.optional && i.yearly > 0)
      .reduce((sum, i) => sum + i.yearly, 0);
    const feePaise =
      counted
        .filter((i) => !i.line.optional && i.line.period === "once" && FEE_RE.test(i.line.label))
        .reduce((sum, i) => sum + Math.max(i.due, 0), 0) || null;

    if (today !== displayed) {
      return uncertainMoney(
        `The lines add up to ${P.formatPaise(today)} but the page shows ${P.formatPaise(displayed)}.`,
      );
    }

    const withoutExtras = Math.max(0, today - extras);
    const renewalWithout = Math.max(0, nextYear - nextYearExtras);
    return {
      status: "verified",
      currency: "INR",
      due_now_paise: today,
      estimated_without_extra_paise: withoutExtras,
      estimated_reduction_paise: extras,
      observed_reduction_paise: null,
      coupled_discount_delta_paise: null,
      remaining_fee_paise: feePaise,
      renewal_with_extra: hasRecurring ? { amount_paise: nextYear, period: "year" } : null,
      renewal_without_extra: hasRecurring ? { amount_paise: renewalWithout, period: "year" } : null,
    };
  }

  /* Deterministic countdown verifier matching backend/timer.py */
  function checkTimerLive(page, previous) {
    if (!previous || !previous.time_ms) {
      return {
        verdict: "not_enough_yet",
        reason: "First scan on this page. Click Skip 6 minutes and Reload shop, then scan again to check the deadline.",
      };
    }
    if (previous.has_timer === false || (previous.has_timer == null && previous.timer_seconds == null)) {
      return {
        verdict: "not_enough_yet",
        reason: "No countdown timer was observed on the earlier scan, so no deadline can be verified.",
      };
    }
    if (page.tab_hidden || previous.tab_hidden) {
      return {
        verdict: "not_enough_yet",
        reason: "The tab was hidden during one of the scans, so the countdown could not be verified.",
      };
    }
    if (typeof page.time_ms !== "number" || !Number.isFinite(page.time_ms) || page.price == null || page.price === "") {
      return {
        verdict: "not_enough_yet",
        reason: "The page time or the price could not be read, so the deadline cannot be checked.",
      };
    }
    if (previous.price == null || previous.price === "") {
      return {
        verdict: "not_enough_yet",
        reason: "The price could not be read on the last scan, so the deadline cannot be checked.",
      };
    }
    if (page.time_ms < previous.time_ms) {
      return {
        verdict: "not_enough_yet",
        reason: "The clock went backwards between scans, so the deadline cannot be compared.",
      };
    }

    const prevCur = previous.currency || currencyOf(previous.price);
    const currCur = page.currency || currencyOf(page.price);
    if (prevCur && currCur && prevCur.toUpperCase() !== currCur.toUpperCase()) {
      return {
        verdict: "not_enough_yet",
        reason: `The currency changed from ${prevCur} to ${currCur}, so the prices cannot be compared.`,
      };
    }

    const graceSeconds = page.grace_seconds == null ? EXPIRY_GRACE_SECONDS : page.grace_seconds;
    const prevEnd = previous.time_ms + Math.max(previous.timer_seconds || 0, 0) * 1000;
    const currEnd = page.time_ms + Math.max(page.timer_seconds || 0, 0) * 1000;

    const postExpiryChange = () => {
      const prevP = parseAmountPaise(previous.price);
      const currP = parseAmountPaise(page.price);
      if (prevP !== null && currP !== null && currP < prevP) {
        return {
          verdict: "suspicious",
          reason: `The countdown ended and the price dropped from ${previous.price} to ${page.price} instead of going up.`,
        };
      }
      return {
        verdict: "consistent",
        reason: `The countdown ended and the price changed from ${previous.price} to ${page.price}.`,
      };
    };

    if (page.time_ms >= prevEnd + graceSeconds * 1000) {
      if (samePrice(page.price, previous.price)) {
        return {
          verdict: "contradicted",
          reason: `The countdown ended but the price is still ${page.price}.`,
        };
      }
      return postExpiryChange();
    }

    if (page.time_ms >= prevEnd - TOLERANCE_SECONDS * 1000) {
      if (!samePrice(page.price, previous.price)) return postExpiryChange();
      const restarted = (page.timer_seconds || 0) > graceSeconds + TOLERANCE_SECONDS;
      if (page.time_ms >= prevEnd && !restarted) {
        return {
          verdict: "not_enough_yet",
          reason: "The countdown has only just ended. Scan again in a moment to see whether the price changes.",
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
      reason: `The end of the sale moved ${formatDurationWords(Math.floor(Math.abs(movedMs) / 1000))} ${direction} since the last scan.`,
    };
  }

  /* Live masked schematic PNG painted directly from iframe geometry (ZERO input .value reads!) */
  function renderMaskedCanvas(iframe, page, regions) {
    const doc = iframe.contentDocument;
    const vw = Math.max(page.viewport.width || 800, 320);
    const vh = Math.max(page.viewport.height || 600, 320);
    const scale = Math.min(1, 760 / vw);
    const cw = Math.round(vw * scale);
    const ch = Math.round(vh * scale);

    const canvas = document.createElement("canvas");
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(0, 0, cw, ch);

    const drawRect = (rect, fill, stroke) => {
      const x = rect.left * scale;
      const y = rect.top * scale;
      const w = rect.width * scale;
      const h = rect.height * scale;
      if (w <= 0 || h <= 0) return;
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fillRect(x, y, w, h);
      }
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1));
      }
    };

    const header = doc.querySelector("header");
    if (header) drawRect(header.getBoundingClientRect(), "#0f172a", null);
    doc.querySelectorAll(".card").forEach((card) => drawRect(card.getBoundingClientRect(), "#ffffff", "#cbd5e1"));

    ctx.textBaseline = "middle";
    doc.querySelectorAll("h1, h2, h3, .row, button, a.decline, label").forEach((node) => {
      if (node.hidden) return;
      const style = iframe.contentWindow.getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden") return;
      const r = node.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0 || r.bottom <= 0 || r.top >= vh) return;

      if (node.tagName === "BUTTON") drawRect(r, "#1d4ed8", null);
      const safeText = P.maskSensitiveText(P.cleanText(node.textContent || "")).slice(0, 56);
      if (!safeText) return;
      const fontSize = Math.max(9, Math.min(14, Math.round(parseFloat(style.fontSize || "13") * scale)));
      const weight = node.tagName === "H1" || node.tagName === "H2" || node.classList.contains("total") ? "700" : "500";
      ctx.font = `${weight} ${fontSize}px system-ui, sans-serif`;
      ctx.fillStyle = node.tagName === "BUTTON" ? "#ffffff" : node.classList.contains("fine") ? "#94a3b8" : "#1e293b";
      ctx.fillText(safeText, r.left * scale + 6, (r.top + Math.min(r.height / 2, 16)) * scale, Math.max(20, r.width * scale - 12));
    });

    for (const region of regions) {
      const x = region.x * scale;
      const y = region.y * scale;
      const w = region.width * scale;
      const h = region.height * scale;
      if (w <= 0 || h <= 0) continue;
      if (region.visible && region.kind === "text") {
        ctx.fillStyle = "rgba(185, 28, 28, 0.14)";
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = "#b91c1c";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1));
      } else {
        ctx.fillStyle = MASK_FILL;
        ctx.fillRect(x, y, w, h);
        if (w >= 64 && h >= 14) {
          ctx.fillStyle = "#e2e8f0";
          ctx.font = "700 9.5px ui-monospace, monospace";
          ctx.fillText(region.kind === "text" ? "[REDACTED]" : "[MASKED INPUT]", x + 6, y + h / 2, Math.max(10, w - 10));
        }
      }
    }

    return canvas.toDataURL("image/png");
  }

  function buildGroundedFindings(page, money, timer, mode) {
    const findings = [];
    const byId = new Map((page.controls || []).map((c) => [c.id, c]));
    const verified = Boolean(money && money.status === "verified");
    const isLocalOnly = mode === "local-only";

    if (page.page_type === "checkout") {
      for (const line of page.lines || []) {
        const ctrl = byId.get(line.control_id);
        if (!ctrl) continue;
        if (line.optional && ctrl.checked === true) {
          const periodLabel = line.period === "yearly" ? "/yr" : line.period === "monthly" ? "/mo" : "";
          const estNote =
            verified && money.estimated_without_extra_paise !== null
              ? ` Unticking it lowers the estimated total from ${P.formatPaise(money.due_now_paise)} to ${P.formatPaise(money.estimated_without_extra_paise)} today.`
              : "";
          findings.push({
            id: `f${findings.length + 1}`,
            type: "basket_sneaking",
            economic_event_key: `line:${ctrl.id}`,
            title: "An optional add-on is ticked for you",
            summary: `Optional ${line.label} (${line.amount}${periodLabel}) is preselected.${estNote}`,
            categories: ["selected_recurring_extra", "basket_sneaking_ref"],
            control_id: ctrl.id,
            evidence_ids: [ctrl.id, page.total_control].filter(Boolean),
            counterevidence_ids: [],
            observed_quote: (ctrl.text || "").slice(0, 100),
            assessment: ASSESSMENT.OBSERVED,
            verification: verified ? VERIFICATION.VERIFIED : VERIFICATION.UNCERTAIN,
            impact: "high",
            missing: ["whether you chose it before this scan"],
            action_label: "Show Fair Path",
            message_key: "optional_annual_extra_selected",
          });
        } else if (
          !line.optional &&
          ((ctrl.font_px && ctrl.font_px <= FAINT_PX) || (ctrl.contrast && ctrl.contrast < FAINT_CONTRAST))
        ) {
          findings.push({
            id: `f${findings.length + 1}`,
            type: "drip_pricing",
            economic_event_key: `line:${ctrl.id}`,
            title: "A fee in small or faint print",
            summary: `${line.label} (${line.amount}) appears at ${ctrl.font_px} px with ${ctrl.contrast}:1 contrast and stays on your bill even if extras are removed.`,
            categories: ["late_or_faint_fee", "drip_pricing_ref"],
            control_id: ctrl.id,
            evidence_ids: [ctrl.id, page.total_control].filter(Boolean),
            counterevidence_ids: [],
            observed_quote: ctrl.text || "",
            assessment: ASSESSMENT.OBSERVED,
            verification: verified ? VERIFICATION.VERIFIED : VERIFICATION.UNCERTAIN,
            impact: "moderate",
            missing: ["whether the fee was shown on an earlier page"],
            action_label: "Highlight control",
            message_key: null,
          });
        }
      }

      if (!isLocalOnly) {
        for (const ctrl of page.controls || []) {
          if ((ctrl.kind === "link" || ctrl.kind === "button") && SHAMING_RE.test(ctrl.text || "")) {
            findings.push({
              id: `f${findings.length + 1}`,
              type: "confirm_shaming",
              economic_event_key: `ctrl:${ctrl.id}`,
              title: "The no option is worded to make you feel bad",
              summary: `Recorded Gemini replay: decline option ("${ctrl.text}") uses guilt/self-blaming wording at lower visual prominence than the upgrade CTA.`,
              categories: ["confirm_shaming", "confirm_shaming_ref"],
              control_id: ctrl.id,
              evidence_ids: [ctrl.id],
              counterevidence_ids: [],
              observed_quote: ctrl.text,
              assessment: ASSESSMENT.SUSPECTED,
              verification: VERIFICATION.SUSPECTED,
              impact: "moderate",
              missing: ["what declining actually changes (in this demo, it simply closes the upsell)"],
              action_label: "Highlight control",
              message_key: null,
            });
          }
        }
      }
    }

    for (const ctrl of page.controls || []) {
      const match = ctrl.text && ctrl.text.match(STOCK_CLAIM_RE);
      if (match) {
        findings.push({
          id: `f${findings.length + 1}`,
          type: "stock_claim",
          economic_event_key: `ctrl:${ctrl.id}`,
          title: "A stock claim cannot be checked",
          summary: `Page shows "${match[0]}". A browser cannot inspect warehouse stock.`,
          categories: ["unverified_scarcity", "stock_claim_ref"],
          control_id: ctrl.id,
          evidence_ids: [ctrl.id],
          counterevidence_ids: [],
          observed_quote: match[0],
          assessment: ASSESSMENT.INSUFFICIENT,
          verification: VERIFICATION.UNCERTAIN,
          impact: "info",
          missing: ["live stock, which a browser cannot see"],
          action_label: null,
          message_key: "unknown_stock",
        });
      }
    }

    if (!isLocalOnly && timer && (timer.verdict === "suspicious" || timer.verdict === "contradicted")) {
      findings.push({
        id: `f${findings.length + 1}`,
        type: "false_urgency",
        economic_event_key: `ctrl:${page.timer_control || "timer"}`,
        title: "The countdown does not behave like a real one",
        summary: timer.reason,
        categories: ["deadline_shift", "false_urgency_ref"],
        control_id: page.timer_control || null,
        evidence_ids: page.timer_control ? [page.timer_control] : ["timer"],
        counterevidence_ids: [],
        observed_quote:
          (page.timer_control && byId.get(page.timer_control) && byId.get(page.timer_control).text) ||
          `Countdown ${P.formatDuration(page.timer_seconds || 0)}`,
        assessment: timer.verdict === "contradicted" ? ASSESSMENT.CONTRADICTED : ASSESSMENT.SUSPECTED,
        verification: VERIFICATION.VERIFIED,
        impact: "high",
        missing: ["when the sale really ends"],
        action_label: page.timer_control ? "Highlight control" : null,
        message_key: "timer_shifted_reload",
      });
    }

    const rank = { high: 0, moderate: 1, info: 2 };
    return findings.sort((a, b) => (rank[a.impact] ?? 1) - (rank[b.impact] ?? 1));
  }

  function countedLines(page) {
    const byId = new Map((page.controls || []).map((c) => [c.id, c]));
    return (page.lines || [])
      .filter((line) => !line.optional || (byId.get(line.control_id) && byId.get(line.control_id).checked === true))
      .map((line) => ({
        key: `${line.label}|${line.amount}`,
        label: line.label,
        amount_paise: parseAmountPaise(line.amount) || 0,
      }));
  }

  function buildCompareColumn(label, page, money, other, role) {
    const mine = countedLines(page);
    const theirs = new Set(countedLines(other).map((l) => l.key));
    const lines = mine.map((line) =>
      Object.assign({}, line, { state: theirs.has(line.key) ? "kept" : role === "after" ? "added" : "removed" }),
    );
    for (const line of countedLines(other)) {
      if (!mine.some((own) => own.key === line.key)) {
        lines.push({ label: line.label, amount_paise: 0, state: "note", note: `Not on the bill ${label.toLowerCase()}` });
      }
    }
    return {
      label,
      total_paise: money && money.due_now_paise !== null ? money.due_now_paise : 0,
      lines,
      renewal_paise: money && money.renewal_with_extra ? money.renewal_with_extra.amount_paise : 0,
    };
  }

  function keptVisible(page) {
    const ids = new Set((page.lines || []).map((l) => l.control_id));
    return (page.controls || [])
      .filter((c) => ids.has(c.id) || c.id === page.total_control || c.id === page.timer_control)
      .map((c) => c.text)
      .filter(Boolean)
      .slice(0, 8);
  }

  function fieldOf(region, viewport) {
    const isText = region.kind === "text";
    const shown = Boolean(region.visible && isText);
    return {
      id: region.id,
      label: region.label,
      category: isText ? "Personal" : "Form input",
      rawSample: isText ? "(on the page)" : "not read",
      maskedToken: isText ? `[REDACTED_${String(region.pattern || "TEXT").toUpperCase()}]` : "[EXCLUDED_INPUT]",
      optional: isText,
      enabled: !shown,
      boxPercent: {
        x: (region.x / Math.max(viewport.width, 1)) * 100,
        y: (region.y / Math.max(viewport.height, 1)) * 100,
        w: (region.width / Math.max(viewport.width, 1)) * 100,
        h: (region.height / Math.max(viewport.height, 1)) * 100,
      },
    };
  }

  const api = Object.freeze({
    parseAmountPaise,
    checkMoneyLive,
    checkTimerLive,
    renderMaskedCanvas,
    buildGroundedFindings,
    buildCompareColumn,
    countedLines,
    keptVisible,
    fieldOf,
  });
  if (typeof module === "object" && module.exports) module.exports = api;
  global.DarkLensSandboxEngine = api;
})(typeof globalThis !== "undefined" ? globalThis : window);
