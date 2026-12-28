/* DarkLens analyzerClient adapter: checks the page and converts the answer to the panel's result.
 *
 *   analyze({ mode, signal })        mode "cloud-deep-scan": the page goes to the backend, with the
 *                                    painted-over picture on a checkout. mode "local-only": nothing is
 *                                    sent; only what the device can see is reported, and the result
 *                                    says that totals, the deadline and the wording were not checked.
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
(function (root) {
  "use strict";

  const P = root.DarkLensParse;
  const Payload = root.DarkLensPayload;
  const Api = root.DarkLensApi;
  const TabReader = root.DarkLensTabReader;
  const Mask = root.DarkLensMask;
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
    false_urgency: { category: "deadline_shift", title: "Countdown deadline changed or held past expiry", impact: "moderate", message_key: "timer_shifted_reload", missing: ["when the sale really ends"] },
    interface_interference: { category: "visual_asymmetry", title: "Decline option is small or low-contrast", impact: "moderate", message_key: null, missing: [] },
    subscription_trap: { category: "hard_to_cancel", title: "Recurring or cancellation terms to review", impact: "high", message_key: null, missing: ["the cancellation process"] },
    stock_claim: { category: "unverified_scarcity", title: "A stock claim cannot be checked", impact: "info", message_key: "unknown_stock", missing: ["live stock, which a browser cannot see"] }
  };
  const MODE_LABEL = { used: "Gemini", not_asked: "Rules and arithmetic, Gemini not asked", failed: "Rules and arithmetic (Gemini failed)" };
  const PRODUCT_LIMITATION = "Product page check — checkout totals and shipping fees are checked on the checkout page.";

  /* Badges, by the rule that only says what we can stand behind: a ticked box or a print size read
   * from the page is OBSERVED; an add-on whose rupees add up in the backend's sum is VERIFIED;
   * wording judged by Gemini is SUSPECTED and never VERIFIED. */
  function badgesFor(type, { verified, counted, timerVerdict } = {}) {
    switch (type) {
      case "basket_sneaking":
        return { assessment: ASSESSMENT.OBSERVED, verification: verified && counted ? VERIFICATION.VERIFIED : VERIFICATION.UNCERTAIN };
      case "drip_pricing":
        return { assessment: ASSESSMENT.OBSERVED, verification: verified && counted ? VERIFICATION.VERIFIED : VERIFICATION.UNCERTAIN };
      case "interface_interference":
        return { assessment: ASSESSMENT.OBSERVED, verification: VERIFICATION.SUSPECTED };
      case "stock_claim":
        return { assessment: ASSESSMENT.INSUFFICIENT, verification: VERIFICATION.UNCERTAIN };
      case "false_urgency":
        if (timerVerdict === "contradicted") {
          return { assessment: ASSESSMENT.CONTRADICTED, verification: VERIFICATION.SUSPECTED };
        }
        return { assessment: ASSESSMENT.SUSPECTED, verification: VERIFICATION.SUSPECTED };
      default:
        return { assessment: ASSESSMENT.SUSPECTED, verification: VERIFICATION.SUSPECTED };
    }
  }

  const paise = (text) => (text ? P.amountToPaise(text) : null);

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

  /* MoneySummary. When the backend could not check the total, every amount stays null and the reason
   * becomes a limitation. renewal_with_extra is next_year; the observed reduction and the coupled
   * discount delta stay null until a recheck fills them. */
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
      remaining_fee_paise: null
    };
    if (money.status !== "verified") {
      return out;
    }
    const due = paise(money.today);
    const without = paise(money.without_extras);
    // For introductory plans the API's next_year contains the first twelve months.
    // Do not present it as a recurring renewal quote.
    const hasIntro = request.lines.some(line => line.intro_months);
    const renewalWith = !hasIntro && money.next_year ? paise(money.next_year) : null;
    const renewalWithout = !hasIntro && money.next_year_without_extras ? paise(money.next_year_without_extras) : null;
    return Object.assign(out, {
      remaining_fee_paise: feeOf(request),
      due_now_paise: due,
      estimated_without_extra_paise: without,
      estimated_reduction_paise: due !== null && without !== null ? due - without : null,
      renewal_with_extra: renewalWith === null ? null : { amount_paise: renewalWith, period: "year" },
      renewal_without_extra: renewalWithout === null ? null : { amount_paise: renewalWithout, period: "year" }
    });
  }

  function toFinding(finding, index, { request, page, verified, timerVerdict }) {
    const known = TYPES[finding.type] || { category: finding.type, title: finding.type, impact: "moderate", message_key: null, missing: [] };
    const counted = request.lines.some((line) => line.control_id === finding.control_id &&
      (finding.type !== "basket_sneaking" || (line.optional &&
        request.controls.some(c => c.id === line.control_id && c.checked === true))));
    const badges = badgesFor(finding.type, { verified, counted, timerVerdict });
    const evidence = [finding.control_id];
    if (finding.type === "basket_sneaking" && page.total_control) {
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
    if (request && request.page_type === "product") {
      limitations.push(PRODUCT_LIMITATION);
    }
    if (gemini === "failed") {
      limitations.push("Gemini could not read this page, so the wording was not checked.");
    } else if (gemini === "used") {
      if (usedScreenshot === false) {
        coverage.push("wording_only");
        if (request && request.screenshot) {
          limitations.push("The screenshot check timed out; Gemini read the visible page text only.");
        }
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

  function checkedItems(page, money, timer, claims) {
    const items = [];
    if (money && money.status === "verified") {
      items.push("The page's lines add up to the total shown");
    }
    if (timer && timer.verdict === "consistent") {
      items.push(timer.reason || "The end time did not move since the last scan");
    }
    const claimList = Array.isArray(claims) ? claims : [];
    const seenClaimTypes = new Set();
    for (const claim of claimList) {
      if (claim && claim.claim_type && !seenClaimTypes.has(claim.claim_type)) {
        seenClaimTypes.add(claim.claim_type);
        items.push("Gemini identified countdown claim: " + claim.claim_type);
      }
    }
    const ticked = page.lines.filter((line) => line.optional).length;
    if (page.page_type === "product" && !ticked) {
      items.push("Product page wording and controls read");
    } else {
      items.push(ticked ? ticked + " optional add-on" + (ticked === 1 ? "" : "s") + " looked at" : "No optional add-ons on the bill");
    }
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
    const claims = Array.isArray(answer.claims) ? answer.claims : [];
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
      model_label: MODE_LABEL[answer.gemini] || MODE_LABEL.not_asked,
      siteLabel: tab ? TabReader.label(tab.url).split("/")[0] : "",
      pageTitle: (tab && tab.title) || (page && page.title) || "",
      coverage,
      limitations,
      findings: timerCard(answer, { request, page, timer, verified }),
      claims,
      money: request.page_type === "sale" || request.page_type === "product" ? null : moneyView(money, request),
      deadline_assessment: timer ? DEADLINE[timer.verdict] || ASSESSMENT.INSUFFICIENT : ASSESSMENT.INSUFFICIENT,
      deadline_reason: timer ? timer.reason || "" : "No countdown was compared on this page.",
      page_facts: Payload.recordOf(request, null, 0).request,
      checkedItems: checkedItems(page, money, timer, claims),
      notCovered: notCoveredOf({ timer, gemini: answer.gemini })
    });
  }

  function notCoveredOf({ timer, gemini }) {
    const out = [
      "Embedded frames and other pages of the shop",
      "Seller trustworthiness, live stock, and order fulfilment"
    ];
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
    const findings = fromGemini.map((finding, index) => toFinding(finding, index, { request, page, verified }));
    if (timer && (timer.verdict === "suspicious" || timer.verdict === "contradicted")) {
      findings.push(
        toFinding(
          { type: "false_urgency", control_id: page.timer_control || null, explanation: timer.reason },
          fromGemini.length,
          { request, page, verified, timerVerdict: timer.verdict }
        )
      );
    }
    // The costliest cards first; the order within a rank is the backend's.
    const rank = { high: 0, moderate: 1, info: 2 };
    return findings.sort((a, b) => (rank[a.impact] ?? 1) - (rank[b.impact] ?? 1));
  }

  /* Stay local only: nothing leaves the browser, and the result says what was not checked. */
  function toLocalResult(findings, { page, scan, tab, timerSamples }) {
    const request = Payload.build(page, { previous: null, useGemini: false, screenshot: null });
    const items = findings.map((finding, index) => toFinding(finding, index, { request, page, verified: false }));
    return Object.assign({}, scan, {
      mode: "local-only",
      gemini: "not_asked",
      model_label: "Checked on this device, nothing sent",
      siteLabel: tab ? TabReader.label(tab.url).split("/")[0] : "",
      pageTitle: (tab && tab.title) || page.title || "",
      coverage: ["visible_dom", timerSamples ? "short_timer_sample" : "no_countdown"],
      limitations: [
        ...(page.page_type === "product" ? [PRODUCT_LIMITATION] : []),
        "Totals were not added up: that is done by the checking service, which was not contacted.",
        "The countdown's end time was not compared with an earlier scan.",
        "Wording was not read by Gemini.",
        "Embedded frames and other pages of the shop were not looked at."
      ],
      findings: items,
      money: null,
      deadline_assessment: ASSESSMENT.INSUFFICIENT,
      deadline_reason: "Not checked: this scan stayed on the device.",
      page_facts: Payload.recordOf(request, null, 0).request,
      checkedItems: ["Tick boxes read on this device", "Print size read on this device", "Stock claims noted, never judged", timerSamples ? "Countdown watched for 4 seconds" : "No countdown on this page"],
      notCovered: ["Totals in rupees", "The countdown's end time", "Wording and pictures", "Embedded frames", "Seller trustworthiness, live stock, and order fulfilment"]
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
          Api.analyze(session.backendUrl, request, { timeoutMs: session.timeoutMs, fetchImpl: session.fetchImpl, signal: controller.signal }),
          aborted
        ]);
      } catch (err) {
        if (err && err.name === "AbortError") {
          throw err;
        }
        const error = err.status
          ? new DarkLensError("STALE_OR_INVALID_RESPONSE", "the backend answered HTTP " + err.status, scan)
          : new DarkLensError("BACKEND_TIMEOUT_8S", "no answer within 8 s, or no connection", scan);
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

    async function revalidateBeforeSend(scan, page, sale) {
      if (!scan || !session.scan || session.scan.scan_id !== scan.scan_id || !Base.isLatest(session, scan)) {
        const error = new DarkLensError("STALE_OR_INVALID_RESPONSE", "The scan is no longer current before sending.", scan);
        session.lastError = error;
        throw error;
      }
      if (!session.tab || !page || Base.documentIdOf(page.url) !== scan.document_id) {
        const error = new DarkLensError("STALE_OR_INVALID_RESPONSE", "The active page changed before sending.", scan);
        session.lastError = error;
        throw error;
      }
      if (chrome && chrome.tabs && typeof chrome.tabs.query === "function") {
        const currentTab = await Base.activeTab(session);
        const expectedTabDoc = session.frameId != null && session.tabDocumentId ? session.tabDocumentId : scan.document_id;
        if (!currentTab || currentTab.id !== session.tab.id || !currentTab.url || Base.documentIdOf(currentTab.url) !== expectedTabDoc) {
          const error = new DarkLensError("STALE_OR_INVALID_RESPONSE", "The active tab or page changed before sending.", scan);
          session.lastError = error;
          throw error;
        }
      }
      if (!sale) {
        if (!Array.isArray(session.regions) || session.regionsScanId !== scan.scan_id) {
          const error = new DarkLensError("STALE_OR_INVALID_RESPONSE", "Privacy mask regions do not match the current scan.", scan);
          session.lastError = error;
          throw error;
        }
        if (session.switches && session.switches.size > 0 && session.switchesScanId !== scan.scan_id) {
          session.switches.clear();
          const error = new DarkLensError("STALE_OR_INVALID_RESPONSE", "Privacy mask state did not match the current scan.", scan);
          session.lastError = error;
          throw error;
        }
        for (const region of session.regions) {
          if (region.kind !== "text" && (region.visible === true || (Mask && Mask.isShown(region)))) {
            const error = new DarkLensError("STALE_OR_INVALID_RESPONSE", "Non-text private region was marked visible.", scan);
            session.lastError = error;
            throw error;
          }
        }
      }
    }

    async function analyze(options) {
      const signal = options && options.signal;
      const scan = await ensureScan(signal);
      const page = session.page;
      if (options && options.mode === "local-only") {
        const result = toLocalResult(PageReader.localFindings(page, session.timerSamples), { page, scan, tab: session.tab, timerSamples: session.timerSamples });
        session.lastResult = result;
        return result;
      }
      const sale = page.page_type === "sale";
      await revalidateBeforeSend(scan, page, sale);
      let screenshot = null;
      if (!sale) {
        // Re-confirm masked screenshot against current session.regions and session.scan (covers retries too).
        const preview = await root.DarkLensPrivacyMasker.create(session).buildMaskedPreview({ signal });
        if (!preview || !preview.summary || preview.summary.scan_id !== scan.scan_id || !preview.summary.imageDataUrl) {
          const error = new DarkLensError("STALE_OR_INVALID_RESPONSE", "Masked screenshot does not match the current scan.", scan);
          session.lastError = error;
          throw error;
        }
        screenshot = preview.summary.imageDataUrl;
      }
      const previous = await Comparison.previousScanOf(session, page);
      const useGemini = !sale || (Array.isArray(page.controls) && page.controls.length > 0);
      const request = Object.assign(Payload.build(page, { previous, useGemini, screenshot }), scan);
      await revalidateBeforeSend(scan, page, sale);
      const answer = await fetchAnswer(request, signal, scan);
      const result = toResult(answer, { request, page, scan, mode: "cloud-deep-scan", tab: session.tab });
      session.lastResult = result;
      session.lastScan = { page, request, result };
      const claimTypes = [...new Set(result.claims.map((c) => c && c.claim_type).filter(Boolean))];
      const requestToRemember = !request.claim_type && claimTypes.length === 1
        ? Object.assign({}, request, { claim_type: claimTypes[0] })
        : request;
      await Comparison.rememberScan(session, page, requestToRemember, result);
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
