/**
 * DarkLens Interactive Split-Pane Demo Sandbox — Boot & Live Client-Side Adapter
 *
 * Zero backend required. Runs the REAL production DarkLensParse + DarkLensExtract
 * + DarkLensHighlight scripts directly inside the same-origin demo shop iframe,
 * performs deterministic integer-paise and countdown verification in JS, renders
 * a live masked PNG preview of detected private regions, and replays recorded
 * Gemini wording findings grounded dynamically against live extracted control_ids.
 */
(function (global) {
  "use strict";

  const P = global.DarkLensParse;
  const Payload = global.DarkLensPayload;
  const { ASSESSMENT, VERIFICATION, ERROR_KINDS, SCHEMA_VERSION } = global.DarkLensTypes;
  const { assertAdapterContract } = global.DarkLensInterfaces;
  const { el } = global.DarkLensHelpers;

  const SHOPS = Object.freeze([
    {
      id: "checkout",
      label: "KoraClub Checkout",
      path: "./demo/checkout.html",
      displayUrl: "demo/checkout.html",
      hint: "Scan, inspect masked inputs, then untick Protect+ and click Compare Before & After.",
    },
    {
      id: "checkout-bundle",
      label: "KoraClub Bundle (−₹51)",
      path: "./demo/checkout-bundle.html",
      displayUrl: "demo/checkout-bundle.html",
      hint: "Unticking Protect+ drops a ₹51 bundle discount (₹1,447 → ₹1,099, net −₹348).",
    },
    {
      id: "checkout-honest",
      label: "Tarang Books (Clean)",
      path: "./demo/checkout-honest.html",
      displayUrl: "demo/checkout-honest.html",
      hint: "One-time purchase control page with unticked gift wrap and no dark patterns.",
    },
    {
      id: "sale-a",
      label: "Sale A (Honest Timer)",
      path: "./demo/sale-a.html",
      displayUrl: "demo/sale-a.html",
      hint: "Scan once, click Skip 6 minutes + Reload shop, then scan again — end time holds.",
    },
    {
      id: "sale-b",
      label: "Sale B (Resetting Timer)",
      path: "./demo/sale-b.html",
      displayUrl: "demo/sale-b.html",
      hint: "Scan once, click Skip 6 minutes + Reload shop, then scan again — deadline shifts +6 min.",
    },
  ]);

  const WIDTH_PRESETS = Object.freeze([320, 360, 380, 420]);
  const FEE_RE = /\b(fees?|charges?|delivery|shipping|handling|packing|packaging|convenience|tax(es)?|gst)\b/i;
  const STOCK_CLAIM_RE =
    /\bonly\s+\d+\s+(?:items?|pieces?|left|remaining|in stock)\b|\b\d+\s+(?:people|others|shoppers|customers)\s+(?:are\s+)?(?:viewing|looking|browsing|bought\s+this)\b|\b(?:almost\s+gone|limited\s+stock|filling\s+up\s+fast|selling\s+fast)\b/i;
  const SHAMING_RE =
    /\b(?:rather\s+pay\s+full\s+price|accept\s+risk|i\s+don'?t\s+want\s+to\s+save|hate\s+saving|stay\s+unprotected|pay\s+more\s+later)\b/i;

  const FAINT_PX = 9;
  const FAINT_CONTRAST = 3;
  const TOLERANCE_SECONDS = 5;
  const EXPIRY_GRACE_SECONDS = 15;
  const MASK_FILL = "#111827";

  const CORE_SCRIPT_URLS = [
    new URL("./extension/core/parse.js", window.location.href).href,
    new URL("./extension/core/highlight.js", window.location.href).href,
    new URL("./extension/core/extract.js", window.location.href).href,
  ];

  function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal && signal.aborted) {
        reject(Object.assign(new Error("Cancelled"), { name: "AbortError" }));
        return;
      }
      const timer = setTimeout(resolve, ms);
      if (signal) {
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(Object.assign(new Error("Cancelled"), { name: "AbortError" }));
          },
          { once: true },
        );
      }
    });
  }

  function formatDurationWords(totalSeconds) {
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    if (minutes === 0) return `${seconds} s`;
    if (seconds === 0) return `${minutes} min`;
    return `${minutes} min ${seconds} s`;
  }

  function samePrice(a, b) {
    if (!a || !b) return false;
    const pa = P.amountToPaise(a);
    const pb = P.amountToPaise(b);
    if (pa !== null && pb !== null) return pa === pb;
    return a.replace(/\s+/g, " ").trim().toLowerCase() === b.replace(/\s+/g, " ").trim().toLowerCase();
  }

  /* Deterministic integer-paise verifier matching backend/money.py */
  function checkMoneyLive(page) {
    if (!page || page.page_type !== "checkout") return null;
    const byId = new Map((page.controls || []).map((c) => [c.id, c]));
    const periodsPerYear = { once: 0, monthly: 12, yearly: 1 };
    const counted = [];

    for (const line of page.lines || []) {
      const ctrl = line.control_id ? byId.get(line.control_id) : null;
      if (line.optional && ctrl && ctrl.checked === false) {
        continue;
      }
      const paise = P.amountToPaise(line.amount);
      if (paise === null) {
        return {
          status: "uncertain",
          reason: `Could not read the amount "${line.amount}" on "${line.label}".`,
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
      if (line.period === "monthly" && line.intro_amount != null && line.intro_months != null) {
        const introPaise = P.amountToPaise(line.intro_amount);
        if (introPaise !== null && introPaise >= 0) {
          const introTotal = line.intro_is_total ? introPaise : introPaise * line.intro_months;
          counted.push({ line, due: introPaise, yearly: introTotal + paise * (12 - line.intro_months) });
          continue;
        }
      }
      const mult = periodsPerYear[line.period] || 0;
      counted.push({ line, due: paise, yearly: paise * mult });
    }

    if (!counted.length) {
      return {
        status: "uncertain",
        reason: "No price lines were found on the page.",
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

    const displayed = P.amountToPaise(page.displayed_total);
    if (displayed === null || displayed < 0) {
      return {
        status: "uncertain",
        reason: "The total shown by the page could not be read.",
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

    const today = counted.reduce((sum, item) => sum + item.due, 0);
    const extras = counted.filter((item) => item.line.optional).reduce((sum, item) => sum + item.due, 0);
    const nextYear = counted.reduce((sum, item) => sum + item.yearly, 0);
    const nextYearExtras = counted
      .filter((item) => item.line.optional)
      .reduce((sum, item) => sum + item.yearly, 0);
    const feePaise =
      counted
        .filter((item) => !item.line.optional && item.line.period === "once" && FEE_RE.test(item.line.label))
        .reduce((sum, item) => sum + Math.max(item.due, 0), 0) || null;

    if (today !== displayed) {
      return {
        status: "uncertain",
        reason: `The lines add up to ${P.formatPaise(today)} but the page shows ${P.formatPaise(displayed)}.`,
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

    const withoutExtras = today - extras;
    const renewalWithout = nextYear - nextYearExtras;
    return {
      status: "verified",
      currency: "INR",
      due_now_paise: today,
      estimated_without_extra_paise: withoutExtras,
      estimated_reduction_paise: extras,
      observed_reduction_paise: null,
      coupled_discount_delta_paise: null,
      remaining_fee_paise: feePaise,
      renewal_with_extra: nextYear > 0 ? { amount_paise: nextYear, period: "year" } : null,
      renewal_without_extra: renewalWithout > 0 ? { amount_paise: renewalWithout, period: "year" } : null,
    };
  }

  /* Deterministic countdown verifier matching backend/timer.py */
  function checkTimerLive(page, previous) {
    if (!previous || !previous.time_ms) {
      return {
        verdict: "not_enough_yet",
        reason:
          "First scan on this page. Click Skip 6 minutes and Reload shop, then scan again to check the deadline.",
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
    if (typeof page.time_ms !== "number" || !page.price || !previous.price) {
      return {
        verdict: "not_enough_yet",
        reason: "The page time or price could not be read, so the deadline cannot be checked.",
      };
    }
    if (page.time_ms < previous.time_ms) {
      return {
        verdict: "not_enough_yet",
        reason: "The clock went backwards between scans, so the deadline cannot be compared.",
      };
    }

    const prevEnd = previous.time_ms + Math.max(previous.timer_seconds || 0, 0) * 1000;
    const currEnd = page.time_ms + Math.max(page.timer_seconds || 0, 0) * 1000;

    const postExpiryChange = () => {
      const prevP = P.amountToPaise(previous.price);
      const currP = P.amountToPaise(page.price);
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

    if (page.time_ms >= prevEnd + EXPIRY_GRACE_SECONDS * 1000) {
      if (samePrice(page.price, previous.price)) {
        return {
          verdict: "contradicted",
          reason: `The countdown ended but the price is still ${page.price}.`,
        };
      }
      return postExpiryChange();
    }

    if (page.time_ms >= prevEnd - TOLERANCE_SECONDS * 1000) {
      if (!samePrice(page.price, previous.price)) {
        return postExpiryChange();
      }
      const restarted = (page.timer_seconds || 0) > EXPIRY_GRACE_SECONDS + TOLERANCE_SECONDS;
      if (page.time_ms >= prevEnd && !restarted) {
        return {
          verdict: "not_enough_yet",
          reason: "The countdown has only just ended. Scan again in a moment to see whether the price changes.",
        };
      }
    }

    const movedMs = currEnd - prevEnd;
    if (Math.abs(movedMs) <= TOLERANCE_SECONDS * 1000) {
      return {
        verdict: "consistent",
        reason: "The end time did not move since the last scan.",
      };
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
    if (header) {
      drawRect(header.getBoundingClientRect(), "#0f172a", null);
    }

    doc.querySelectorAll(".card").forEach((card) => {
      drawRect(card.getBoundingClientRect(), "#ffffff", "#cbd5e1");
    });

    // Paint non-PII labels and price rows (never reading input values!)
    ctx.textBaseline = "middle";
    const textEls = doc.querySelectorAll("h1, h2, h3, .row, button, a.decline, label");
    textEls.forEach((node) => {
      if (node.hidden) return;
      const style = iframe.contentWindow.getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden") return;
      const r = node.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0 || r.bottom <= 0 || r.top >= vh) return;

      if (node.tagName === "BUTTON") {
        drawRect(r, "#1d4ed8", null);
      }
      const rawText = P.cleanText(node.textContent || "");
      const safeText = P.maskSensitiveText(rawText).slice(0, 56);
      if (!safeText) return;
      const fontSize = Math.max(9, Math.min(14, Math.round(parseFloat(style.fontSize || "13") * scale)));
      ctx.font = `${node.tagName === "H1" || node.tagName === "H2" || node.classList.contains("total") ? "700" : "500"} ${fontSize}px system-ui, sans-serif`;
      ctx.fillStyle = node.tagName === "BUTTON" ? "#ffffff" : node.classList.contains("fine") ? "#94a3b8" : "#1e293b";
      ctx.fillText(safeText, r.left * scale + 6, (r.top + Math.min(r.height / 2, 16)) * scale, Math.max(20, r.width * scale - 12));
    });

    // Paint opaque #111827 privacy masks over every detected private region (inputs always locked)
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
          ctx.fillText(
            region.kind === "text" ? "[REDACTED]" : "[MASKED INPUT]",
            x + 6,
            y + h / 2,
            Math.max(10, w - 10),
          );
        }
      }
    }

    return canvas.toDataURL("image/png");
  }

  function injectScript(doc, src) {
    return new Promise((resolve, reject) => {
      const script = doc.createElement("script");
      script.src = src;
      script.async = false;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error(`Failed to load ${src}`));
      (doc.head || doc.documentElement).appendChild(script);
    });
  }

  function createSandboxAdapters(iframe, onOriginBlocked) {
    const session = {
      page: null,
      regions: [],
      viewport: { width: 800, height: 600 },
      switches: new Map(),
      scanCounter: 0,
      revisions: new Map(),
      scan: null,
      lastResult: null,
      lastScan: null,
      lastError: null,
      injectPromise: null,
    };

    function storageKey(url) {
      return "darklens:sandbox:prev:" + Payload.pageKey(url);
    }

    function loadPrevious(url, page) {
      try {
        const raw = sessionStorage.getItem(storageKey(url));
        if (!raw) return null;
        return Payload.previousScan(JSON.parse(raw), {
          timeMs: page.time_ms,
          realNow: Date.now(),
        });
      } catch (_) {
        return null;
      }
    }

    function savePrevious(url, page, scanId) {
      try {
        const request = Payload.build(page, { previous: null, useGemini: false, screenshot: null });
        sessionStorage.setItem(
          storageKey(url),
          JSON.stringify({
            saved_at: Date.now(),
            request: Payload.recordOf(request, null, 0).request,
            scan_id: scanId,
          }),
        );
      } catch (_) {
        // Ignore storage quota / sandbox restrictions
      }
    }

    async function ensureEngine() {
      let win;
      let doc;
      try {
        win = iframe.contentWindow;
        doc = iframe.contentDocument;
        if (!win || !doc || !doc.body) {
          throw new Error("Demo store frame is still loading.");
        }
        // Touch href to surface file:// SecurityError cleanly
        void win.location.href;
      } catch (err) {
        onOriginBlocked();
        const blocked = Object.assign(
          new Error(
            "Browser blocked cross-origin iframe access. Serve the repository over HTTP (e.g. python -m http.server 8080) and open http://localhost:8080/demo-sandbox.html.",
          ),
          { kind: ERROR_KINDS.PERMISSION, code: "TAB_ACCESS_DENIED" },
        );
        session.lastError = blocked;
        throw blocked;
      }

      if (win.darklens && typeof win.darklens.describe === "function") {
        return win.darklens;
      }
      if (!session.injectPromise) {
        session.injectPromise = (async () => {
          for (const url of CORE_SCRIPT_URLS) {
            await injectScript(doc, url);
          }
          return win.darklens;
        })().finally(() => {
          session.injectPromise = null;
        });
      }
      return session.injectPromise;
    }

    function currentShopMeta() {
      const src = iframe.getAttribute("src") || "";
      return SHOPS.find((s) => s.path === src) || SHOPS[0];
    }

    function makeScanMeta(url) {
      const key = Payload.pageKey(url);
      const rev = (session.revisions.get(key) || 0) + 1;
      session.revisions.set(key, rev);
      session.scanCounter += 1;
      const docId = "sb_" + currentShopMeta().id;
      return {
        schema_version: SCHEMA_VERSION,
        scan_id: `sb_scan_${session.scanCounter}`,
        document_id: docId,
        revision: rev,
        offer_ref: docId,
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
        maskedToken: isText
          ? `[REDACTED_${String(region.pattern || "TEXT").toUpperCase()}]`
          : "[EXCLUDED_INPUT]",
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

    function buildGroundedFindings(page, money, timer, mode) {
      const findings = [];
      const byId = new Map((page.controls || []).map((c) => [c.id, c]));
      const verified = Boolean(money && money.status === "verified");
      const isLocalOnly = mode === "local-only";

      if (page.page_type === "checkout") {
        // 1. Live DOM check: preselected optional add-ons
        for (const line of page.lines || []) {
          const ctrl = byId.get(line.control_id);
          if (!ctrl) continue;
          if (line.optional && ctrl.checked === true) {
            const periodLabel =
              line.period === "yearly" ? "/yr" : line.period === "monthly" ? "/mo" : "";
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
              observed_quote: ctrl.text.slice(0, 100),
              assessment: ASSESSMENT.OBSERVED,
              verification: verified ? VERIFICATION.VERIFIED : VERIFICATION.UNCERTAIN,
              impact: "high",
              missing: ["whether you chose it before this scan"],
              action_label: "Show Fair Path",
              message_key: "optional_annual_extra_selected",
            });
          } else if (
            !line.optional &&
            ((ctrl.font_px && ctrl.font_px <= FAINT_PX) ||
              (ctrl.contrast && ctrl.contrast < FAINT_CONTRAST))
          ) {
            // 2. Live DOM check: small/low-contrast drip fee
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
              observed_quote: ctrl.text,
              assessment: ASSESSMENT.OBSERVED,
              verification: verified ? VERIFICATION.VERIFIED : VERIFICATION.UNCERTAIN,
              impact: "moderate",
              missing: ["whether the fee was shown on an earlier page"],
              action_label: "Highlight control",
              message_key: null,
            });
          }
        }

        // 3. Recorded Gemini replay (cloud mode only): confirm-shaming grounded to live visible link/button
        if (!isLocalOnly) {
          for (const ctrl of page.controls || []) {
            if ((ctrl.kind === "link" || ctrl.kind === "button") && SHAMING_RE.test(ctrl.text)) {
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

      // 4. Live stock claim check (neutral / unverified)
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

      // 5. Live deterministic countdown verdict (sale pages)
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
          assessment:
            timer.verdict === "contradicted" ? ASSESSMENT.CONTRADICTED : ASSESSMENT.SUSPECTED,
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
          amount_paise: P.amountToPaise(line.amount) || 0,
        }));
    }

    function buildCompareColumn(label, page, money, other, role) {
      const mine = countedLines(page);
      const theirs = new Set(countedLines(other).map((l) => l.key));
      const lines = mine.map((line) =>
        Object.assign({}, line, {
          state: theirs.has(line.key) ? "kept" : role === "after" ? "added" : "removed",
        }),
      );
      for (const line of countedLines(other)) {
        if (!mine.some((own) => own.key === line.key)) {
          lines.push({
            label: line.label,
            amount_paise: 0,
            state: "note",
            note: `Not on the bill ${label.toLowerCase()}`,
          });
        }
      }
      return {
        label,
        total_paise: money && money.due_now_paise !== null ? money.due_now_paise : 0,
        lines,
        renewal_paise:
          money && money.renewal_with_extra ? money.renewal_with_extra.amount_paise : 0,
      };
    }

    const bundle = {
      isMock: false,
      adapterLabel: "Live Client-Side Sandbox",

      pageReader: {
        async getContext() {
          const shop = currentShopMeta();
          let title = shop.label;
          let stage = "READY TO SCAN";
          try {
            const doc = iframe.contentDocument;
            if (doc && doc.title) title = doc.title;
            if (session.page && session.page.url && session.page.url.includes(shop.displayUrl)) {
              stage = session.page.page_type.toUpperCase();
            }
          } catch (_) {
            // Iframe not accessible yet
          }
          return {
            isMock: false,
            siteLabel: shop.displayUrl,
            pageTitle: title,
            stage,
            currency: "INR",
            locale: "en-IN",
            document_id: `sb_${shop.id}`,
            revision: session.scan ? session.scan.revision : 0,
            offer_ref: `sb_${shop.id}`,
            scan_id: session.scan ? session.scan.scan_id : "—",
            coverageNote: "Live iframe DOM · Zero backend · INR",
          };
        },

        async readSnapshot(options) {
          const signal = options && options.signal;
          const engine = await ensureEngine();
          await sleep(240, signal);
          const page = engine.describe();
          if (page.page_type === "none") {
            const err = Object.assign(
              new Error("No checkout total and no countdown on this page."),
              { kind: ERROR_KINDS.UNEXPECTED, code: "NOTHING_TO_CHECK" },
            );
            session.lastError = err;
            throw err;
          }
          session.page = page;
          session.viewport = page.viewport;
          session.switches = new Map();
          session.regions = page.private_regions.map((r, i) =>
            Object.assign({}, r, { id: `r${i}`, visible: false }),
          );
          session.scan = makeScanMeta(page.url);
          return {
            scan_id: session.scan.scan_id,
            document_id: session.scan.document_id,
            revision: session.scan.revision,
            offer_ref: session.scan.offer_ref,
            stage: page.page_type.toUpperCase(),
            currency: "INR",
            controlsCount: page.controls.length,
            excludedInputs: page.private_regions.filter((r) => r.kind !== "text").length,
          };
        },

        getLoadingSteps(mode) {
          if (mode === "cloud") {
            return {
              heading: "Running sandbox check",
              subtext:
                "Deterministic paise & timer checks run live in your browser; Gemini wording findings are grounded replay.",
              steps: [
                { id: "paise", label: "Verify totals in integer paise", detail: "Live client-side arithmetic" },
                { id: "replay", label: "Ground recorded Gemini findings", detail: "Matched against live control IDs" },
                { id: "verify", label: "Check epistemic badges", detail: "Only observed/verified claims shown" },
              ],
            };
          }
          return {
            heading: "Extracting live shop DOM",
            subtext: "Running DarkLensParse + DarkLensExtract directly against the left shop iframe.",
            steps: [
              { id: "read", label: "Read visible prices, checkboxes & contrast", detail: "Form input values are never read" },
              { id: "mask", label: "Measure & paint over private fields", detail: "Live viewport rectangles masked locally" },
            ],
          };
        },

        highlight(controlId) {
          try {
            if (iframe.contentWindow && iframe.contentWindow.darklens) {
              iframe.contentWindow.darklens.highlight([controlId], controlId);
            }
          } catch (_) {
            // Ignore highlight failure if iframe reloaded
          }
        },
      },

      privacyMasker: {
        async buildMaskedPreview(options) {
          const signal = options && options.signal;
          if (!options || !options.skipDelay) {
            await sleep(160, signal);
          }
          const page = session.page;
          if (!page) {
            throw Object.assign(new Error("Read the page first."), {
              kind: ERROR_KINDS.PERMISSION,
            });
          }
          const sale = page.page_type === "sale";
          const image = sale ? null : renderMaskedCanvas(iframe, page, session.regions);
          return {
            summary: Object.assign({}, session.scan || {}, {
              imageDataUrl: image,
              pageType: page.page_type,
              cropMeta: `Live masked preview · ${page.viewport.width} × ${page.viewport.height} · painted over locally`,
              allowlistedControls: page.controls.length,
              excludedInputs: session.regions.filter((r) => r.kind !== "text").length,
              apiDisclosure:
                "Sandbox mode: nothing leaves your browser. Deterministic paise & timer checks run live here alongside recorded Gemini wording replay.",
              keptVisible: keptVisible(page),
            }),
            fields: sale ? [] : session.regions.map((r) => fieldOf(r, page.viewport)),
          };
        },

        applyOptionalMasks(fields, fieldId, enabled) {
          const target = (fields || []).find((f) => f.id === fieldId);
          if (target && target.optional) {
            session.switches.set(fieldId, !enabled);
            session.regions = session.regions.map((r) =>
              r.id === fieldId ? Object.assign({}, r, { visible: !enabled }) : r,
            );
          }
          return (fields || []).map((f) =>
            f.id === fieldId && f.optional ? Object.assign({}, f, { enabled: Boolean(enabled) }) : f,
          );
        },
      },

      analyzerClient: {
        async analyze(options) {
          const opts = options || {};
          const mode = opts.mode === "local-only" ? "local-only" : "cloud-deep-scan";
          if (!opts.skipDelay) {
            await sleep(220, opts.signal);
          }
          if (!session.page) {
            await bundle.pageReader.readSnapshot({ signal: opts.signal });
          }
          const page = session.page;
          const shop = currentShopMeta();
          const sale = page.page_type === "sale";
          const money = mode === "local-only" || sale ? null : checkMoneyLive(page);
          const previous = sale ? loadPrevious(page.url, page) : null;
          const timer = sale && mode !== "local-only" ? checkTimerLive(page, previous) : null;
          const findings = buildGroundedFindings(page, money, timer, mode);

          const deadlineMap = {
            not_enough_yet: ASSESSMENT.INSUFFICIENT,
            consistent: ASSESSMENT.CONSISTENT,
            suspicious: ASSESSMENT.SUSPECTED,
            contradicted: ASSESSMENT.CONTRADICTED,
          };

          const coverage = ["visible_dom_live"];
          const limitations = [];
          if (mode === "local-only") {
            limitations.push("Totals and recorded Gemini wording replay skipped (Local-Only Mode).");
          } else if (sale) {
            coverage.push("live_countdown_math");
            if (timer && timer.verdict === "not_enough_yet") {
              limitations.push(timer.reason);
            }
          } else {
            coverage.push("totals_in_paise_live", "recorded_gemini_replay");
            limitations.push(
              "Sandbox mode uses live client-side DOM & paise checks plus recorded Gemini wording replay (zero network upload).",
            );
            if (money && money.status !== "verified") {
              limitations.push(money.reason);
            }
          }

          const checkedItems = [];
          if (money && money.status === "verified") {
            checkedItems.push("Live page lines add up to the displayed total in integer paise");
          }
          if (timer && timer.verdict === "consistent") {
            checkedItems.push(timer.reason);
          }
          const optionalCount = (page.lines || []).filter((l) => l.optional).length;
          checkedItems.push(
            optionalCount
              ? `${optionalCount} optional add-on${optionalCount === 1 ? "" : "s"} inspected`
              : "No optional add-ons on the bill",
          );
          if (sale) {
            checkedItems.push("Countdown deadline checked deterministically in JS");
          }

          const notCovered = [
            "Live Cloud Run / Gemini network API (sandbox stays 100% in browser)",
            "Cross-origin payment gateway iframes and warehouse inventory",
          ];

          const result = Object.assign({}, session.scan, {
            mode,
            gemini: mode === "local-only" || sale ? "not_asked" : "used",
            model_label:
              mode === "local-only"
                ? "Local rules only (sandbox)"
                : sale
                  ? "Live deterministic timer check"
                  : "Recorded Gemini replay + live JS checks",
            siteLabel: shop.displayUrl,
            pageTitle: page.title || shop.label,
            coverage,
            limitations,
            findings,
            money,
            deadline_assessment: timer
              ? deadlineMap[timer.verdict] || ASSESSMENT.INSUFFICIENT
              : ASSESSMENT.INSUFFICIENT,
            page_facts: { page_type: page.page_type },
            checkedItems,
            notCovered,
          });

          session.lastResult = result;
          if (!sale && mode !== "local-only") {
            session.lastScan = { page, result };
          }
          if (sale && mode !== "local-only") {
            savePrevious(page.url, page, result.scan_id);
          }
          return result;
        },

        async getEmptyResult() {
          if (session.lastResult && session.lastResult.findings.length === 0) {
            return session.lastResult;
          }
          const ctx = await bundle.pageReader.getContext();
          return {
            schema_version: SCHEMA_VERSION,
            scan_id: "—",
            document_id: ctx.document_id,
            revision: ctx.revision,
            offer_ref: ctx.offer_ref,
            mode: "local-only",
            siteLabel: ctx.siteLabel,
            pageTitle: ctx.pageTitle,
            checkedItems: ["No scan run yet in this sandbox."],
            notCovered: ["Press Review this offer to inspect the active demo store."],
            money: null,
            findings: [],
            deadline_assessment: ASSESSMENT.INSUFFICIENT,
            limitations: ["No scan yet."],
          };
        },

        async getErrorSample(kind) {
          const err = session.lastError;
          return {
            kind: (err && err.kind) || kind || ERROR_KINDS.UNEXPECTED,
            code: (err && err.code) || "SANDBOX_ERROR",
            title:
              kind === ERROR_KINDS.PERMISSION
                ? "Cannot inspect demo store iframe"
                : "Something unexpected happened",
            message:
              (err && err.message) ||
              "Serve this repository over HTTP (python -m http.server 8080) and reload the page.",
            privacyNote: "Sandbox runs locally in your browser; nothing was uploaded.",
            primaryLabel: "Try again",
            secondaryLabel: "Back to Start",
            canUseLocalFallback: false,
            meta: {
              scan_id: session.scan ? session.scan.scan_id : "—",
              revision: session.scan ? session.scan.revision : 0,
              detail: (err && err.message) || "Sandbox adapter error",
            },
          };
        },
      },

      comparisonProvider: {
        async getCheckoutRecheck(_variant, options) {
          const signal = options && options.signal;
          const before = session.lastScan;
          if (!before || !before.result.money || before.result.money.due_now_paise === null) {
            const emptyPage = session.page || { controls: [], lines: [] };
            return {
              id: "none",
              label: "No scan to compare yet",
              badge: "NO BEFORE SCAN",
              userAction: "Scan this checkout first, change a tick box on the left, then compare again.",
              before: buildCompareColumn("Before", emptyPage, null, emptyPage, "before"),
              after: buildCompareColumn("After", emptyPage, null, emptyPage, "after"),
              predicted_reduction_paise: 0,
              observed_reduction_paise: 0,
              coupled_discount_delta_paise: 0,
              three_year_note: "Nothing to compare yet in this session.",
              caveat: "Read live on the demo checkout page before payment.",
            };
          }

          const engine = await ensureEngine();
          await sleep(160, signal);
          const fresh = engine.describe();
          const afterMoney = checkMoneyLive(fresh);
          if (!afterMoney || afterMoney.status !== "verified") {
            const err = Object.assign(
              new Error("The updated checkout total could not be verified."),
              { kind: ERROR_KINDS.UNEXPECTED, code: "STALE_OR_INVALID_RESPONSE" },
            );
            session.lastError = err;
            throw err;
          }

          const was = before.result.money;
          const predicted = was.estimated_reduction_paise || 0;
          const observed = was.due_now_paise - afterMoney.due_now_paise;
          const delta = observed - predicted;
          session.page = fresh;

          return {
            id: "recheck",
            label: "Checkout total recheck",
            badge: observed > 0 ? "VERIFIED CHANGE" : observed < 0 ? "YOU PAY MORE" : "NO CHANGE",
            userAction:
              observed > 0
                ? `The live checkout total dropped by ${P.formatPaise(observed)} after your change.`
                : observed < 0
                  ? `The live checkout total went up by ${P.formatPaise(-observed)} after your change.`
                  : `Total is still ${P.formatPaise(afterMoney.due_now_paise)}. Untick Protect+ in the left shop pane, then compare again.`,
            before: buildCompareColumn("Before", before.page, was, fresh, "before"),
            after: buildCompareColumn("After", fresh, afterMoney, before.page, "after"),
            predicted_reduction_paise: predicted,
            observed_reduction_paise: observed,
            coupled_discount_delta_paise: delta,
            three_year_note:
              delta < 0
                ? `Predicted ${P.formatPaise(predicted)} reduction became ${P.formatPaise(observed)} net: the shop added ${P.formatPaise(-delta)} back when the extra was removed.`
                : observed > 0
                  ? "The observed live saving matches the integer-paise Fair Path estimate."
                  : "Change any checkbox in the demo store on the left to observe the live delta.",
            caveat: "Observed live on the interactive demo checkout before payment. Not a receipt.",
          };
        },

        async getRedactionDiff() {
          const page = session.page;
          if (!page) {
            return {
              beforeLabel: "On the demo page",
              afterLabel: "Masked locally",
              rows: [{ field: "Nothing read yet", before: "—", after: "—", changed: false }],
            };
          }
          const rows = session.regions.map((region) => {
            const shown = Boolean(region.visible && region.kind === "text");
            const isText = region.kind === "text";
            return {
              field: region.label,
              before: isText ? "(printed on the page)" : "(typed into input — never read)",
              after: shown
                ? "Visible (switched back on)"
                : isText
                  ? `[REDACTED_${String(region.pattern || "TEXT").toUpperCase()}]`
                  : "[EXCLUDED_INPUT]",
              changed: !shown,
            };
          });
          for (const text of keptVisible(page)) {
            rows.push({ field: "Kept visible", before: text, after: text, changed: false });
          }
          return {
            beforeLabel: "In demo iframe (stays on device)",
            afterLabel: "Redacted representation",
            rows,
          };
        },
      },

      resetForNavigation() {
        session.page = null;
        session.regions = [];
        session.lastScan = null;
        session.lastResult = null;
        session.lastError = null;
      },
    };

    return assertAdapterContract(bundle);
  }

  /* ---- Boot the split-pane sandbox ---- */
  const iframe = document.getElementById("dl-demo-frame");
  const shopsRoot = document.getElementById("dl-sandbox-shops");
  const widthsRoot = document.getElementById("dl-sandbox-widths");
  const frameEl = document.getElementById("dl-sandbox-frame");
  const panelRoot = document.getElementById("dl-panel-root");
  const urlEl = document.getElementById("dl-sandbox-url");
  const hintEl = document.getElementById("dl-sandbox-hint");
  const reloadBtn = document.getElementById("dl-sandbox-reload");
  const alertEl = document.getElementById("dl-sandbox-alert");

  let activeShop = SHOPS[0];
  let activeWidth = 380;

  function showOriginWarning() {
    alertEl.textContent =
      "Live iframe extraction requires same-origin HTTP. Run `python -m http.server 8080` in the repo root and open http://localhost:8080/demo-sandbox.html.";
    alertEl.classList.add("is-visible");
  }

  const adapters = createSandboxAdapters(iframe, showOriginWarning);

  const controller = global.DarkLensApp.createController({
    mountEl: panelRoot,
    adapters,
  });

  function renderShopTabs() {
    shopsRoot.replaceChildren(
      ...SHOPS.map((shop) =>
        el("button", {
          type: "button",
          className: "sb-btn",
          "aria-pressed": activeShop.id === shop.id ? "true" : "false",
          text: shop.label,
          onclick: () => selectShop(shop),
        }),
      ),
    );
  }

  function renderWidthButtons() {
    widthsRoot.replaceChildren(
      el("span", { className: "sb-label", text: "Panel width:" }),
      ...WIDTH_PRESETS.map((w) =>
        el("button", {
          type: "button",
          className: "sb-btn",
          "aria-pressed": activeWidth === w ? "true" : "false",
          text: `${w}px`,
          onclick: () => {
            activeWidth = w;
            frameEl.style.width = `${w}px`;
            renderWidthButtons();
          },
        }),
      ),
    );
  }

  function selectShop(shop) {
    activeShop = shop;
    urlEl.textContent = shop.displayUrl;
    hintEl.textContent = shop.hint;
    adapters.resetForNavigation();
    iframe.setAttribute("src", shop.path);
    renderShopTabs();
  }

  reloadBtn.addEventListener("click", () => {
    try {
      iframe.contentWindow.location.reload();
    } catch (_) {
      iframe.setAttribute("src", activeShop.path);
    }
  });

  iframe.addEventListener("load", () => {
    adapters.resetForNavigation();
    controller.actions.goToScreen("start");
  });

  // Allow deep-linking via ?shop=sale-b&width=360
  const params = new URLSearchParams(window.location.search);
  const requestedShop = SHOPS.find((s) => s.id === params.get("shop"));
  const requestedWidth = Number(params.get("width"));
  if (WIDTH_PRESETS.includes(requestedWidth)) {
    activeWidth = requestedWidth;
    frameEl.style.width = `${activeWidth}px`;
  }
  if (requestedShop && requestedShop.id !== activeShop.id) {
    activeShop = requestedShop;
    iframe.setAttribute("src", activeShop.path);
  }

  urlEl.textContent = activeShop.displayUrl;
  hintEl.textContent = activeShop.hint;
  renderShopTabs();
  renderWidthButtons();
  controller.init();
})(typeof globalThis !== "undefined" ? globalThis : window);
