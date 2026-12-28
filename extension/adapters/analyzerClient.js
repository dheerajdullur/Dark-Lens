/* DarkLens analyzerClient adapter: checks the page and converts the answer to the panel's result.
 *
 *   analyze({ mode, signal })        mode "cloud-deep-scan": the page goes to the backend, with the
 *                                    painted-over picture on a checkout. mode "local-only": nothing is
 *                                    sent; totals and countdown deadlines are verified on-device via
 *                                    DarkLensVerify while Gemini wording/picture checks are skipped.
 *                                    Promise<AnalysisResponse> (services/types.js).
 *   getEmptyResult()                 the last clean result of this page, or an empty state that says
 *                                    no scan happened. Never sample numbers.
 *   getErrorSample(kind)             the error that really happened, whatever kind the panel asks
 *                                    for; or a plain "this has not happened" object.
 *
 *   Rejections: an AbortError on cancel; DarkLensError TAB_ACCESS_DENIED (kind "permission"),
 *   BACKEND_TIMEOUT_8S (kind "network"), STALE_OR_INVALID_RESPONSE (kind "unexpected").
 *
 * THE MAPPING from POST /analyze to the panel's fields is toResult() and the tables above it.
 * Classic namespaced script: sets globalThis.DarkLensAnalyzerClient. Also loads under node --test. */
(function (/** @type {any} */ root) {
  "use strict";

  const P = root.DarkLensParse;
  const cjsRequire =
    typeof module === "object" && module && typeof /** @type {any} */ (module).require === "function"
      ? /** @type {any} */ (module).require.bind(module)
      : null;
  const Verify = root.DarkLensVerify || (cjsRequire ? cjsRequire("../core/verify.js") : null);
  const Payload = root.DarkLensPayload;
  const Api = root.DarkLensApi;
  const TabReader = root.DarkLensTabReader;
  const { DarkLensError, abortError } = root.DarkLensErrors;

  const TIMEOUT_MS = 8000; // the panel's error is named for it

  // ---- Name tables ----
  const ASSESSMENT = { OBSERVED: "OBSERVED", CONSISTENT: "CONSISTENT", SUSPECTED: "SUSPECTED", CONTRADICTED: "CONTRADICTED", INSUFFICIENT: "INSUFFICIENT" };
  const VERIFICATION = { VERIFIED: "VERIFIED", SUSPECTED: "SUSPECTED", UNCERTAIN: "UNCERTAIN" };
  // timer.verdict -> deadline_assessment
  const DEADLINE = { not_enough_yet: ASSESSMENT.INSUFFICIENT, consistent: ASSESSMENT.CONSISTENT, suspicious: ASSESSMENT.SUSPECTED, contradicted: ASSESSMENT.CONTRADICTED };
  // finding type -> { category (the panel's name), title, impact, message_key }
  const TYPES = {
    basket_sneaking: { category: "selected_recurring_extra", title: "An optional add-on is ticked for you", impact: "high", message_key: "optional_annual_extra_selected", missing: ["whether you chose it before this scan"] },
    drip_pricing: { category: "late_or_faint_fee", title: "A fee in small or faint print", impact: "moderate", message_key: null, missing: ["whether the fee was shown on an earlier page"] },
    confirm_shaming: { category: "confirm_shaming", title: "The no option is worded to make you feel bad", impact: "moderate", message_key: null, missing: ["what declining actually changes"] },
    false_urgency: { category: "deadline_shift", title: "The countdown does not behave like a real one", impact: "moderate", message_key: "timer_shifted_reload", missing: ["when the sale really ends"] },
    interface_interference: { category: "visual_asymmetry", title: "Made hard to see", impact: "moderate", message_key: null, missing: [] },
    subscription_trap: { category: "hard_to_cancel", title: "Hard to cancel", impact: "high", message_key: null, missing: ["the cancellation process"] },
    stock_claim: { category: "unverified_scarcity", title: "A stock claim cannot be checked", impact: "info", message_key: "unknown_stock", missing: ["live stock, which a browser cannot see"] }
  };
  function modelLabelFor(answer) {
    if (answer && answer.gemini === "used") {
      return "Gemini (" + (answer.model || "configured model") + ")";
    }
    if (answer && answer.gemini === "failed") {
      return "Deterministic checks only (Gemini unavailable)";
    }
    return "Deterministic checks, Gemini not asked";
  }

  /* Badges, by the rule that only says what we can stand behind:
   * - VERIFIED requires an arithmetically reconciled bill line or a two-scan deadline comparison.
   * - OBSERVED requires a linked bill line, ticked control, or low-visibility control on the page.
   * - Wording judged without a linked line/control is SUSPECTED and never VERIFIED. */
  function badgesFor(type, opts) {
    const { verified, counted, checkedTickable, faintControl, timerVerdict } = opts || {};
    switch (type) {
      case "basket_sneaking":
        if (verified && counted) {
          return {
            assessment: ASSESSMENT.OBSERVED,
            verification: VERIFICATION.VERIFIED,
            basis: "Linked to a counted bill line whose rupee sum matched the displayed total."
          };
        }
        if (counted || checkedTickable) {
          return {
            assessment: ASSESSMENT.OBSERVED,
            verification: VERIFICATION.UNCERTAIN,
            basis: counted
              ? "Linked to a bill line, but the page total could not be reconciled."
              : "Ticked control observed on the page, but not linked to a reconciled bill line."
          };
        }
        return {
          assessment: ASSESSMENT.SUSPECTED,
          verification: VERIFICATION.UNCERTAIN,
          basis: "Flagged from page wording only; not linked to a ticked control or counted charge line."
        };
      case "drip_pricing":
        if (verified && counted) {
          return {
            assessment: ASSESSMENT.OBSERVED,
            verification: VERIFICATION.VERIFIED,
            basis: "Linked to a counted fee line whose rupee sum matched the displayed total."
          };
        }
        if (counted || faintControl) {
          return {
            assessment: ASSESSMENT.OBSERVED,
            verification: VERIFICATION.UNCERTAIN,
            basis: "Fee or low-visibility styling observed, but not linked to a reconciled bill total."
          };
        }
        return {
          assessment: ASSESSMENT.SUSPECTED,
          verification: VERIFICATION.UNCERTAIN,
          basis: "Flagged from page wording only; not linked to a counted fee line or low-visibility control."
        };
      case "false_urgency":
        if (timerVerdict === "contradicted") {
          return {
            assessment: ASSESSMENT.CONTRADICTED,
            verification: VERIFICATION.VERIFIED,
            basis: "Verified across two scans: countdown expired while the price stayed unchanged."
          };
        }
        if (timerVerdict === "suspicious") {
          return {
            assessment: ASSESSMENT.SUSPECTED,
            verification: VERIFICATION.VERIFIED,
            basis: "Verified across two scans: countdown deadline shifted between scans."
          };
        }
        return {
          assessment: ASSESSMENT.SUSPECTED,
          verification: VERIFICATION.SUSPECTED,
          basis: "Flagged from urgency wording; deadline was not contradicted across two scans."
        };
      case "interface_interference":
        return {
          assessment: ASSESSMENT.OBSERVED,
          verification: VERIFICATION.SUSPECTED,
          basis: "Control visibility or layout observed; manipulative intent is assessed, not arithmetically verified."
        };
      case "stock_claim":
        return {
          assessment: ASSESSMENT.INSUFFICIENT,
          verification: VERIFICATION.UNCERTAIN,
          basis: "Live warehouse stock cannot be verified from a browser tab."
        };
      default:
        return {
          assessment: ASSESSMENT.SUSPECTED,
          verification: VERIFICATION.SUSPECTED,
          basis: "Assessed from page wording only; never marked arithmetically verified."
        };
    }
  }

  const paise = (text) => (text ? (Verify ? Verify.parseAmountPaise(text) : P.amountToPaise(text)) : null);

  const FEE = /\b(fees?|charges?|delivery|shipping|handling|packing|packaging|convenience|tax(es)?|gst)\b/i;

  /* One-time lines that call themselves a fee. Null without one, so a book is never shown as a fee. */
  function feeOf(request) {
    const counted = (id) => {
      const control = request.controls.find((own) => own.id === id);
      return Boolean(control) && control.checked !== false;
    };
    return request.lines
      .filter((line) => !line.optional && line.period === "once" && FEE.test(line.label) && counted(line.control_id))
      .reduce((sum, line) => sum + Math.max(paise(line.amount) || 0, 0), 0) || null;
  }

  /* MoneySummary. When the total could not be verified, every amount stays null and the reason
   * becomes a limitation. renewal_* carries ongoing annual (Year 2+), first_year_* carries Year 1. */
  function moneyView(money, request) {
    if (!money) {
      return null;
    }
    const out = {
      status: money.status || "uncertain",
      currency: "INR",
      due_now_paise: null,
      estimated_without_extra_paise: null,
      estimated_reduction_paise: null,
      observed_reduction_paise: null,
      coupled_discount_delta_paise: null,
      renewal_without_extra: null,
      renewal_with_extra: null,
      first_year_without_extra: null,
      first_year_with_extra: null,
      remaining_fee_paise: null
    };
    if (money.status !== "verified") {
      return out;
    }
    const due = paise(money.today);
    const without = paise(money.without_extras);
    const rawOngoingWith = money.ongoing_annual ?? money.next_year;
    const rawOngoingWithout = money.ongoing_annual_without_extras ?? money.next_year_without_extras;
    const rawFirstYearWith = money.first_year ?? money.next_year;
    const rawFirstYearWithout = money.first_year_without_extras ?? money.next_year_without_extras;

    const renewalWith = rawOngoingWith != null ? paise(rawOngoingWith) : null;
    const renewalWithout = rawOngoingWith != null && rawOngoingWithout != null ? paise(rawOngoingWithout) : null;
    const firstYearWith = rawFirstYearWith != null ? paise(rawFirstYearWith) : null;
    const firstYearWithout = rawFirstYearWith != null && rawFirstYearWithout != null ? paise(rawFirstYearWithout) : null;
    return Object.assign(out, {
      remaining_fee_paise: feeOf(request),
      due_now_paise: due,
      estimated_without_extra_paise: without,
      estimated_reduction_paise: due !== null && without !== null ? due - without : null,
      renewal_with_extra: renewalWith === null ? null : { amount_paise: renewalWith, period: "year" },
      renewal_without_extra: renewalWithout === null ? null : { amount_paise: renewalWithout, period: "year" },
      first_year_with_extra: firstYearWith === null ? null : { amount_paise: firstYearWith, period: "year" },
      first_year_without_extra: firstYearWithout === null ? null : { amount_paise: firstYearWithout, period: "year" }
    });
  }

  function toFinding(finding, index, { request, page, verified, timerVerdict }) {
    const known = TYPES[finding.type] || { category: finding.type, title: finding.type, impact: "moderate", message_key: null, missing: [] };
    const hasControlId = Boolean(finding.control_id);
    const matchingLine = hasControlId
      ? (request.lines || []).find((line) => line.control_id === finding.control_id) || null
      : null;
    const ctrl = hasControlId
      ? (request.controls || []).find((c) => c.id === finding.control_id) ||
        (page && Array.isArray(page.controls) ? page.controls.find((c) => c.id === finding.control_id) : null) ||
        null
      : null;
    const counted = Boolean(matchingLine && !(matchingLine.optional && ctrl && ctrl.checked === false));
    const checkedTickable = Boolean(
      ctrl && ["checkbox", "radio", "switch"].includes(String(ctrl.kind || "").toLowerCase()) && ctrl.checked === true
    );
    const faintControl = Boolean(
      ctrl && ((ctrl.font_px != null && ctrl.font_px <= 10) || (ctrl.contrast != null && ctrl.contrast < 3))
    );
    const badges = badgesFor(finding.type, { verified, counted, checkedTickable, faintControl, timerVerdict });
    const evidence = [finding.control_id];
    if (finding.type === "basket_sneaking" && page && page.total_control) {
      evidence.push(page.total_control); // the total the add-on sits in
    }
    return {
      id: "f" + (index + 1),
      type: finding.type,
      economic_event_key: (counted ? "line:" : "ctrl:") + finding.control_id,
      title: known.title,
      summary: finding.explanation || "",
      categories: [known.category, finding.type + "_ref"],
      control_id: finding.control_id || null,
      evidence_ids: evidence.filter(Boolean),
      counterevidence_ids: [],
      observed_quote: finding.quote || "",
      assessment: badges.assessment,
      verification: badges.verification,
      verification_basis: badges.basis,
      impact: known.impact,
      missing: known.missing.slice(),
      action_label: finding.control_id ? "Highlight control" : null,
      message_key: known.message_key
    };
  }

  /* What the scan covered and what it left out, from what was sent and what answered. */
  function coverageAndLimitations({ request, money, timer, gemini, usedScreenshot }) {
    const coverage = ["visible_dom"];
    const limitations = [];
    if (gemini === "failed") {
      limitations.push("Gemini could not read this page, so the wording was not checked.");
    } else if (gemini === "used") {
      if (usedScreenshot === false) {
        coverage.push("wording_only");
        limitations.push("The screenshot check timed out; Gemini read the visible page text only.");
      } else {
        coverage.push("wording_and_picture");
      }
    } else {
      limitations.push("No picture was sent, so the wording was not checked.");
    }
    if (money && money.status === "verified") {
      coverage.push("totals_in_paise");
    } else if (money) {
      limitations.push(money.reason || "The total could not be checked.");
    }
    if (timer) {
      if (timer.verdict === "not_enough_yet") {
        limitations.push(timer.reason || "Only one scan so far.");
      } else {
        coverage.push("countdown_compared");
      }
    }
    return { coverage, limitations };
  }

  function checkedItems(page, money, timer) {
    const items = [];
    if (money && money.status === "verified") {
      items.push("The page's lines add up to the total shown");
    }
    if (timer && timer.verdict === "consistent") {
      items.push(timer.reason || "The end time did not move since the last scan");
    }
    const ticked = page.lines.filter((line) => line.optional).length;
    items.push(ticked ? ticked + " optional add-on" + (ticked === 1 ? "" : "s") + " looked at" : "No optional add-ons on the bill");
    if (timer && timer.verdict !== "not_enough_yet") {
      items.push("The countdown compared with the last scan");
    } else if (page.timer_control) {
      items.push("A countdown was read once");
    }
    return items;
  }

  /* The AnalysisResponse. answer: POST /analyze's answer. request: what was sent. page: the snapshot. */
  function toResult(answer, { request, page, scan, mode, tab }) {
    const money = answer.money || null;
    const verified = Boolean(money && money.status === "verified");
    const timer = request.page_type === "sale" ? answer.timer || null : null;
    const { coverage, limitations } = coverageAndLimitations({
      request,
      money,
      timer,
      gemini: answer.gemini,
      usedScreenshot: answer.used_screenshot
    });
    return Object.assign({}, scan, {
      mode,
      gemini: answer.gemini || "not_asked",
      model_label: modelLabelFor(answer),
      siteLabel: tab ? TabReader.label(tab.url).split("/")[0] : "",
      pageTitle: (tab && tab.title) || (page && page.title) || "",
      coverage,
      limitations,
      findings: timerCard(answer, { request, page, timer, verified }),
      money: request.page_type === "sale" ? null : moneyView(money, request),
      deadline_assessment: timer ? DEADLINE[timer.verdict] || ASSESSMENT.INSUFFICIENT : ASSESSMENT.INSUFFICIENT,
      deadline_reason: timer ? timer.reason || "" : "No countdown was compared on this page.",
      page_facts: Payload.recordOf(request, null, 0).request,
      checkedItems: checkedItems(page, money, timer),
      notCovered: notCoveredOf({ timer, gemini: answer.gemini })
    });
  }

  function notCoveredOf({ timer, gemini }) {
    const out = ["Embedded frames and other pages of the shop"];
    if (gemini !== "used") {
      out.push("Wording and pictures");
    }
    if (!timer || timer.verdict === "not_enough_yet") {
      out.push(timer && timer.reason ? timer.reason : "The countdown's end time");
    }
    return out;
  }

  /* A countdown that moved, or ended without a price change, is the first card; Gemini is not asked
   * for it, the maths alone found it. When the end held, the sentence goes under "What we checked". */
  function timerCard(answer, { request, page, timer, verified }) {
    const fromGemini = Array.isArray(answer.findings) ? answer.findings : [];
    const findings = fromGemini.map((finding, index) => toFinding(finding, index, { request, page, verified, timerVerdict: null }));
    if (timer && (timer.verdict === "suspicious" || timer.verdict === "contradicted")) {
      const timerCtrl =
        page && page.timer_control && Array.isArray(page.controls)
          ? page.controls.find((own) => own.id === page.timer_control)
          : null;
      const timerQuote =
        (timerCtrl && timerCtrl.text) ||
        (page && typeof page.timer_seconds === "number" && page.timer_seconds > 0
          ? "Countdown " + P.formatDuration(page.timer_seconds)
          : "");
      findings.push(
        toFinding(
          { type: "false_urgency", control_id: page.timer_control || null, quote: timerQuote, explanation: timer.reason },
          fromGemini.length,
          { request, page, verified, timerVerdict: timer.verdict }
        )
      );
    }
    // The costliest cards first; the order within a rank is the backend's.
    const rank = { high: 0, moderate: 1, info: 2 };
    return findings.sort((a, b) => (rank[a.impact] ?? 1) - (rank[b.impact] ?? 1));
  }

  /* Stay local only: nothing leaves the browser. Totals and countdown deadlines are verified
   * deterministically on-device via DarkLensVerify; only Gemini wording/visual judgement is skipped. */
  function toLocalResult(findings, { page, scan, tab, timerSamples, previous }) {
    const request = Payload.build(page, { previous: previous || null, useGemini: false, screenshot: null });
    const sale = page.page_type === "sale";
    const money = !sale && Verify ? Verify.checkMoneyRaw(page) : null;
    const timer = sale && Verify ? Verify.checkTimer(page, previous || null) : null;
    const verified = Boolean(money && money.status === "verified");
    const hasCrossReloadTimerCard = Boolean(timer && (timer.verdict === "suspicious" || timer.verdict === "contradicted"));
    const baseFindings = hasCrossReloadTimerCard
      ? (findings || []).filter((f) => !(f.type === "false_urgency" && f.control_id === page.timer_control))
      : findings || [];
    const items = timerCard({ findings: baseFindings }, { request, page, timer, verified });

    const coverage = ["visible_dom"];
    if (verified) {
      coverage.push("totals_in_paise");
    }
    if (timer && timer.verdict !== "not_enough_yet") {
      coverage.push("countdown_compared");
    } else if (timerSamples) {
      coverage.push("short_timer_sample");
    }

    const limitations = [];
    if (money && money.status !== "verified") {
      limitations.push(money.reason || "The total could not be checked.");
    }
    if (timer && timer.verdict === "not_enough_yet") {
      limitations.push(timer.reason || "Only one scan so far.");
    }
    limitations.push("Wording and visual layout were not read by Gemini (Local-Only Mode — nothing was sent).");
    limitations.push("Embedded frames and other pages of the shop were not looked at.");

    const checked = checkedItems(page, money, timer);
    checked.push("Tick boxes and print size checked on this device");
    if (timerSamples) {
      checked.push("Countdown watched for 4 seconds on this device");
    }

    const notCovered = [
      "Wording and visual layout (Gemini skipped in Local-Only Mode)",
      "Embedded frames and other pages of the shop"
    ];
    if (sale && (!timer || timer.verdict === "not_enough_yet")) {
      notCovered.push(timer && timer.reason ? timer.reason : "The countdown's end time");
    }

    return Object.assign({}, scan, {
      mode: "local-only",
      gemini: "not_asked",
      model_label: "On-device deterministic checks (nothing sent)",
      siteLabel: tab ? TabReader.label(tab.url).split("/")[0] : "",
      pageTitle: (tab && tab.title) || page.title || "",
      coverage,
      limitations,
      findings: items,
      money: sale ? null : moneyView(money, request),
      deadline_assessment: timer ? DEADLINE[timer.verdict] || ASSESSMENT.INSUFFICIENT : ASSESSMENT.INSUFFICIENT,
      deadline_reason: timer ? timer.reason || "" : "No countdown was compared on this page.",
      page_facts: Payload.recordOf(request, null, 0).request,
      checkedItems: checked,
      notCovered
    });
  }

  function errorView(err, scan) {
    const views = {
      NOTHING_TO_CHECK: {
        title: "Nothing to check on this page",
        message: "This page has no checkout total and no countdown, so there is nothing for DarkLens to look at.",
        privacyNote: "No page content was read or uploaded.",
        primaryLabel: "Scan again",
        secondaryLabel: "Back to Start",
        canUseLocalFallback: false
      },
      TAB_ACCESS_DENIED: {
        title: "Cannot read this page",
        message: "Chrome did not let DarkLens read this tab. This happens on browser pages, the Web Store, or until you click the DarkLens toolbar icon once.",
        privacyNote: "No page content was read or uploaded.",
        primaryLabel: "Try again",
        secondaryLabel: "Back to Start",
        canUseLocalFallback: false
      },
      BACKEND_TIMEOUT_8S: {
        title: "Could not reach the checking service",
        message: "The backend did not answer within 8 seconds. It may not be running, or the connection is down.",
        privacyNote: "The painted-over picture was not kept. You can continue with checks made on this device.",
        primaryLabel: "Use Local-Only Mode",
        secondaryLabel: "Retry Deep Scan",
        canUseLocalFallback: true
      },
      BACKEND_UNREACHABLE: {
        title: "Could not reach the checking service",
        message: "Could not connect to the checking service. Check that the backend is running and reachable.",
        privacyNote: "The painted-over picture was not kept. You can continue with checks made on this device.",
        primaryLabel: "Use Local-Only Mode",
        secondaryLabel: "Retry Deep Scan",
        canUseLocalFallback: true
      },
      BACKEND_UNAUTHORIZED: {
        title: "Backend API token required",
        message: "The checking service rejected this request (HTTP 401). Configure your API token in Extension Options.",
        privacyNote: "The painted-over picture was not kept. You can continue with checks made on this device.",
        primaryLabel: "Use Local-Only Mode",
        secondaryLabel: "Retry Deep Scan",
        canUseLocalFallback: true
      },
      BACKEND_RATE_LIMITED: {
        title: "Too many checks right now",
        message: "The checking service rate-limited this request (HTTP 429). Wait a moment and retry, or continue with Local-Only Mode.",
        privacyNote: "The painted-over picture was not kept. You can continue with checks made on this device.",
        primaryLabel: "Use Local-Only Mode",
        secondaryLabel: "Retry Deep Scan",
        canUseLocalFallback: true
      },
      STALE_OR_INVALID_RESPONSE: {
        title: "Something unexpected happened",
        message: "The page changed during the check, or the answer failed validation, so DarkLens dropped it instead of showing stale numbers.",
        privacyNote: "No unverified totals or highlights were drawn on the page.",
        primaryLabel: "Rescan page",
        secondaryLabel: "Reset panel",
        canUseLocalFallback: false
      }
    };
    return Object.assign({ kind: err.kind, code: err.code, meta: { scan_id: err.scan_id, revision: err.revision, detail: err.detail } }, views[err.code] || views.STALE_OR_INVALID_RESPONSE);
  }

  function noErrorView(kind, scan) {
    const codes = { permission: "TAB_ACCESS_DENIED", network: "BACKEND_TIMEOUT_8S", unexpected: "STALE_OR_INVALID_RESPONSE" };
    return {
      kind,
      code: codes[kind] || codes.unexpected,
      title: "This error has not happened",
      message: "Nothing went wrong in this session, so there is nothing to show for this kind of error.",
      privacyNote: "Nothing was sent.",
      primaryLabel: "Back to Start",
      secondaryLabel: "Rescan page",
      canUseLocalFallback: false,
      meta: { scan_id: scan ? scan.scan_id : "—", revision: scan ? scan.revision : 0, detail: "No occurrence in this session" }
    };
  }

  function create(session) {
    const Base = root.DarkLensAdapterBase;
    const PageReader = root.DarkLensPageReader;
    const Comparison = root.DarkLensComparisonProvider;
    const chrome = session.chrome;
    let controller = null;
    let cancelCurrent = null;

    function checkAborted(signal) {
      if (signal && signal.aborted) {
        throw abortError();
      }
    }

    /* The panel calls analyze without the page; the snapshot from readSnapshot is used. Without one, the page is read now. */
    async function ensureScan(signal) {
      checkAborted(signal);
      if (!session.page || !session.scan) {
        await PageReader.create(session).readSnapshot({ signal });
      }
      return session.scan;
    }

    /* The backend call, raced against cancel: the panel gets its AbortError at once, whatever the
     * connection does. A DarkLensError is thrown for the other failures and kept as the last error. */
    async function fetchAnswer(request, signal, scan) {
      controller = new AbortController();
      let rejectAbort;
      const aborted = new Promise((resolve, reject) => {
        rejectAbort = () => reject(abortError());
      });
      const onCancel = () => {
        controller.abort();
        rejectAbort();
      };
      if (signal) {
        signal.addEventListener("abort", onCancel);
      }
      cancelCurrent = onCancel;
      let answer;
      try {
        answer = await Promise.race([
          Api.analyze(session.backendUrl, request, {
            timeoutMs: session.timeoutMs,
            apiToken: session.apiToken,
            fetchImpl: session.fetchImpl,
            signal: controller.signal
          }),
          aborted
        ]);
      } catch (err) {
        if (err && err.name === "AbortError") {
          throw err;
        }
        let error;
        if (err && err.status === 401) {
          error = new DarkLensError("BACKEND_UNAUTHORIZED", "the backend rejected the API token (HTTP 401)", scan);
        } else if (err && err.status === 429) {
          error = new DarkLensError("BACKEND_RATE_LIMITED", "the backend rate-limited this request (HTTP 429)", scan);
        } else if (err && err.status) {
          error = new DarkLensError("STALE_OR_INVALID_RESPONSE", "the backend answered HTTP " + err.status, scan);
        } else if (err instanceof Api.TimeoutError) {
          error = new DarkLensError("BACKEND_TIMEOUT_8S", "no answer within 8 s", scan);
        } else {
          error = new DarkLensError("BACKEND_UNREACHABLE", (err && err.detail) || "could not connect to the backend", scan);
        }
        session.lastError = error;
        throw error;
      } finally {
        if (signal) {
          signal.removeEventListener("abort", onCancel);
        }
        controller = null;
        cancelCurrent = null;
      }
      if (!answer || typeof answer !== "object" || !Array.isArray(answer.findings)) {
        const error = new DarkLensError("STALE_OR_INVALID_RESPONSE", "not an /analyze answer", scan);
        session.lastError = error;
        throw error;
      }
      if (!Base.isLatest(session, scan)) {
        const error = new DarkLensError("STALE_OR_INVALID_RESPONSE", "revision " + scan.revision + " dropped: the page is at revision " + session.revisions.get(scan.document_id), scan);
        session.lastError = error;
        throw error;
      }
      return answer;
    }

    async function analyze(options) {
      const signal = options && options.signal;
      const scan = await ensureScan(signal);
      const page = session.page;
      if (options && options.mode === "local-only") {
        const previous = page.page_type === "sale" ? await Comparison.previousScanOf(session, page) : null;
        const request = Object.assign(Payload.build(page, { previous, useGemini: false, screenshot: null }), scan);
        const result = toLocalResult(PageReader.localFindings(page, session.timerSamples), {
          page,
          scan,
          tab: session.tab,
          timerSamples: session.timerSamples,
          previous
        });
        session.lastResult = result;
        session.lastScan = { page, request, result };
        await Comparison.rememberScan(session, page, request, result);
        return result;
      }
      const sale = page.page_type === "sale";
      let screenshot = null;
      if (!sale) {
        // One call builds/reuses the masked capture; no redundant double-build.
        screenshot = await root.DarkLensPrivacyMasker.create(session).buildMaskedPreview({ signal }).then((preview) => preview.summary.imageDataUrl);
      }
      const previous = await Comparison.previousScanOf(session, page);
      const request = Object.assign(Payload.build(page, { previous, useGemini: !sale, screenshot }), scan);
      const answer = await fetchAnswer(request, signal, scan);
      const result = toResult(answer, { request, page, scan, mode: "cloud-deep-scan", tab: session.tab });
      session.lastResult = result;
      session.lastScan = { page, request, result };
      await Comparison.rememberScan(session, page, request, result);
      return result;
    }

    async function getEmptyResult() {
      const last = session.lastResult;
      if (last && last.findings.length === 0) {
        return last;
      }
      const context = await PageReader.create(session).getContext();
      return {
        schema_version: "1.0",
        scan_id: "—",
        document_id: context.document_id,
        revision: context.revision,
        offer_ref: context.offer_ref,
        mode: "local-only",
        siteLabel: context.siteLabel,
        pageTitle: context.pageTitle,
        checkedItems: ["Nothing yet: this page has not been checked in this session."],
        notCovered: ["Everything, until you press Review this offer."],
        money: null,
        findings: [],
        deadline_assessment: ASSESSMENT.INSUFFICIENT,
        limitations: ["No scan yet."]
      };
    }

    async function getErrorSample(kind) {
      const scan = session.scan;
      return session.lastError ? errorView(session.lastError, scan) : noErrorView(kind, scan);
    }

    return {
      analyze,
      getEmptyResult,
      getErrorSample,
      cancel() {
        if (cancelCurrent) {
          cancelCurrent();
        }
      }
    };
  }

  const api = { create, toResult, toLocalResult, badgesFor, moneyView, TIMEOUT_MS };

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.DarkLensAnalyzerClient = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
