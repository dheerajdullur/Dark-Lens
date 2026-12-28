/**
 * DarkLens Interactive Sandbox — Masked Schematic, Grounding & Comparison Engine
 *
 * Delegates deterministic integer-paise money verification and countdown deadline
 * verification directly to shared `extension/core/verify.js` (DarkLensVerify).
 * Provides live masked schematic canvas rendering (zero input .value reads),
 * grounded finding construction, and Before/After comparison column diffing.
 */
(function (global) {
  "use strict";

  const P = global.DarkLensParse;
  const { ASSESSMENT, VERIFICATION } = global.DarkLensTypes;
  const verifyFallback = typeof require === "function" ? require("./extension/core/verify.js") : null;

  function getVerify() {
    const mod = global.DarkLensVerify || verifyFallback;
    if (!mod) {
      throw new Error("DarkLensVerify (extension/core/verify.js) must be loaded before demo-sandbox-engine.js");
    }
    return mod;
  }

  const STOCK_CLAIM_RE =
    /\bonly\s+\d+\s+(?:items?|pieces?|left|remaining|in stock)\b|\b\d+\s+(?:people|others|shoppers|customers)\s+(?:are\s+)?(?:viewing|looking|browsing|bought\s+this)\b|\b(?:almost\s+gone|limited\s+stock|filling\s+up\s+fast|selling\s+fast)\b/i;
  const SHAMING_RE =
    /\b(?:rather\s+pay\s+full\s+price|accept\s+risk|i\s+don'?t\s+want\s+to\s+save|hate\s+saving|stay\s+unprotected|pay\s+more\s+later)\b/i;

  const FAINT_PX = 9;
  const FAINT_CONTRAST = 3;
  const MASK_FILL = "#111827";

  function parseAmountPaise(text) {
    return getVerify().parseAmountPaise(text);
  }

  function checkMoneyLive(page) {
    return getVerify().checkMoney(page);
  }

  function checkTimerLive(page, previous) {
    return getVerify().checkTimer(page, previous);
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
            verification_basis: verified
              ? "Linked to a counted bill line whose rupee sum matched the displayed total."
              : "Linked to a bill line, but the page total could not be reconciled.",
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
            verification_basis: verified
              ? "Linked to a counted fee line whose rupee sum matched the displayed total."
              : "Fee or low-visibility styling observed, but not linked to a reconciled bill total.",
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
              verification_basis: "Assessed from page wording only; never marked arithmetically verified.",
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
          verification_basis: "Live warehouse stock cannot be verified from a browser tab.",
          impact: "info",
          missing: ["live stock, which a browser cannot see"],
          action_label: null,
          message_key: "unknown_stock",
        });
      }
    }

    if (timer && (timer.verdict === "suspicious" || timer.verdict === "contradicted")) {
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
        verification_basis:
          timer.verdict === "contradicted"
            ? "Verified across two scans: countdown expired while the price stayed unchanged."
            : "Verified across two scans: countdown deadline shifted between scans.",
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
      .map((line) => {
        const dueAmount =
          line.period === "monthly" && line.intro_amount != null && line.intro_months != null
            ? line.intro_amount
            : line.amount;
        return {
          key: `${line.label}|${dueAmount}`,
          label: line.label,
          amount_paise: parseAmountPaise(dueAmount) || 0,
        };
      });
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
      renewal_paise: money && money.renewal_with_extra ? money.renewal_with_extra.amount_paise : null,
      first_year_paise: money && money.first_year_with_extra ? money.first_year_with_extra.amount_paise : null,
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
