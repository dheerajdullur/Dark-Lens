/* DarkLens comparisonProvider adapter: compares two checks of the same page and shows what was
 * hidden before anything was sent.
 *
 *   getCheckoutRecheck("standard" | "coupled")
 *       Needs a before scan (the last check of this page in this session) and takes a fresh after
 *       scan of the page now. The real saving is before minus after: ₹348 when an unticked add-on
 *       also drops a ₹51 discount (₹1,447 -> ₹1,099), not the ₹399 estimate. One economic event,
 *       counted once. Without a before scan, or without a change, it says so. Never sample numbers.
 *       Shape: { id, label, badge, userAction, before, after, predicted_reduction_paise,
 *                observed_reduction_paise, coupled_discount_delta_paise, three_year_note, caveat }
 *       with before/after: { label, total_paise, lines: [{ label, amount_paise, state, note? }], renewal_paise }
 *   getRedactionDiff()
 *       { beforeLabel, afterLabel, rows: [{ field, before, after, changed }] }.
 *       "before" never holds what anyone typed: placeholders only.
 *
 *   previousScanOf(session, page) / rememberScan(session, page, request, result)
 *       Used by the analyzer: the last scan of this page from chrome.storage.local, so a countdown
 *       can be compared across reloads, and the rule that a page whose clock went backwards is a new run.
 *
 * Classic namespaced script: sets globalThis.DarkLensComparisonProvider. Also loads under node --test. */
(function (root) {
  "use strict";

  const P = root.DarkLensParse;
  const Payload = root.DarkLensPayload;
  const Store = root.DarkLensStore;
  const Api = root.DarkLensApi;
  const TabReader = root.DarkLensTabReader;
  const Mask = root.DarkLensMask;
  const { DarkLensError, abortError } = root.DarkLensErrors;

  const TIMEOUT_MS = 8000;

  function rupee(paise) {
    return P.formatPaise(paise);
  }

  /* The lines the page's total is made of, by label and amount so two scans of the same page line up. */
  function countedLines(page) {
    const control = (id) => page.controls.find((own) => own.id === id) || null;
    const seen = new Map();
    return page.lines
      .filter((line) => !line.optional || (control(line.control_id) && control(line.control_id).checked === true))
      .map(line => {
        const value = P.amountToPaise(line.intro_amount || line.amount);
        const key = JSON.stringify([line.label, value, line.period]);
        seen.set(key, (seen.get(key) || 0) + 1);
        return {key: key + seen.get(key), label: line.label, amount_paise: value};
      });
  }

  /* role "before": a line that is gone later was removed. role "after": a line that was not there before was added. */
  function column(label, page, money, other, role) {
    const mine = countedLines(page);
    const theirs = new Set(countedLines(other).map((line) => line.key));
    const lines = mine.map((line) => Object.assign({}, line, { state: theirs.has(line.key) ? "kept" : role === "after" ? "added" : "removed" }));
    for (const line of countedLines(other)) {
      if (!mine.some((own) => own.key === line.key)) {
        lines.push({ key: line.key, label: line.label, amount_paise: 0, state: "note", note: "Not on the bill " + label.toLowerCase() });
      }
    }
    return {
      label,
      total_paise: money && money.due_now_paise !== null ? money.due_now_paise : 0,
      lines: lines.map((line) => Object.assign({ label: line.label, amount_paise: line.amount_paise, state: line.state }, line.note ? { note: line.note } : {})),
      renewal_paise: money && money.renewal_with_extra ? money.renewal_with_extra.amount_paise : null
    };
  }

  /* The comparison of two verified totals. */
  function recheckOf(before, after) {
    const was = before.result.money;
    const is = after.result.money;
    const predicted = was.estimated_reduction_paise || 0;
    const observed = was.due_now_paise - is.due_now_paise;
    const left = countedLines(before.page);
    const right = countedLines(after.page);
    const removed = left.filter(row => !right.some(other => row.key === other.key));
    const added = right.filter(row => !left.some(other => row.key === other.key));
    const changes = [...removed.map(row => ({label:row.label, delta:-row.amount_paise})),
                     ...added.map(row => ({label:row.label, delta:row.amount_paise}))];
    const reconciled = changes.every(row => Number.isSafeInteger(row.delta)) &&
      changes.reduce((sum,row) => sum + row.delta, 0) === -observed;
    const adjustment = reconciled && changes.filter(row => /\b(bundle|discount|coupon)\b/i.test(row.label))
      .reduce((sum,row) => sum - row.delta, 0);
    const explanation = changes.map(row => (row.label || "Unlabelled row") +
      (row.delta < 0 ? " removed " : " added ") + rupee(Math.abs(row.delta))).join(" · ");
    return {
      id: "recheck",
      label: "Checkout total recheck",
      badge: observed > 0 ? "VERIFIED CHANGE" : observed < 0 ? "TOTAL INCREASED" : "NO CHANGE",
      userAction:
        observed > 0
          ? "The total on the page went down by " + rupee(observed) + " since the last check."
          : observed < 0
            ? "The total on the page went up by " + rupee(-observed) + " since the last check."
            : "The total is still " + rupee(is.due_now_paise) + ". Change a tick box on the page, then compare again.",
      before: column("Before", before.page, was, after.page, "before"),
      after: column("After", after.page, is, before.page, "after"),
      predicted_reduction_paise: predicted,
      observed_reduction_paise: observed,
      coupled_discount_delta_paise: adjustment || 0,
      three_year_note: !reconciled ? "The cause of the change is unclear." : explanation || "No bill rows changed.",
      caveat: "Read on the checkout page before payment. Not a purchase receipt."
    };
  }

  function noBeforeScan(page) {
    return {
      id: "none",
      label: "No scan to compare yet",
      badge: "NO BEFORE SCAN",
      userAction: "Check this page first. Then change a tick box on it and compare again.",
      before: column("Before", page, null, page, "before"),
      after: column("After", page, null, page, "after"),
      predicted_reduction_paise: 0,
      observed_reduction_paise: 0,
      coupled_discount_delta_paise: 0,
      three_year_note: "Nothing to compare: this page has not been checked in this session.",
      caveat: "Read on the checkout page before payment. Not a purchase receipt."
    };
  }

  function create(session) {
    const { chrome } = session;
    const Analyzer = root.DarkLensAnalyzerClient;

    async function getCheckoutRecheck() {
      const before = session.lastScan;
      const page = session.page || (before && before.page);
      if (!before || !before.result.money || before.result.money.due_now_paise === null || !session.tab) {
        return noBeforeScan(page || { controls: [], lines: [] });
      }
      let fresh;
      try {
        fresh = await TabReader.read(chrome, session.tab.id, session.frameId);
      } catch (_) {
        const error = new DarkLensError("TAB_ACCESS_DENIED", "Chrome did not let DarkLens read the tab again.", session.scan);
        session.lastError = error;
        throw error;
      }
      if (fresh.page_type !== "checkout" || fresh.url !== before.page.url) {
        throw new DarkLensError("STALE_OR_INVALID_RESPONSE", "Review this checkout again", session.scan);
      }
      const request = Payload.build(fresh, { previous: null, useGemini: false, screenshot: null });
      const ids = new Set(request.lines.map(line => line.control_id));
      request.controls = request.controls.filter(c => ids.has(c.id)).map(c => ({id:c.id, checked:c.checked, text:"Line"}));
      request.lines = request.lines.map(line => ({...line,label:""}));
      let answer;
      try {
        answer = await Api.analyze(session.backendUrl, request, { timeoutMs: session.timeoutMs, fetchImpl: session.fetchImpl });
      } catch (err) {
        const error = err.status
          ? new DarkLensError("STALE_OR_INVALID_RESPONSE", "the backend answered HTTP " + err.status, session.scan)
          : new DarkLensError("BACKEND_TIMEOUT_8S", "no answer within 8 s, or no connection", session.scan);
        session.lastError = error;
        throw error;
      }
      const after = { page: fresh, result: Analyzer.toResult(answer, { request, page: fresh, scan: session.scan, mode: "cloud-deep-scan", tab: session.tab }) };
      if (!after.result.money || after.result.money.due_now_paise === null) {
        const error = new DarkLensError("STALE_OR_INVALID_RESPONSE", "the total of the page now could not be checked", session.scan);
        session.lastError = error;
        throw error;
      }
      session.page = fresh;
      return recheckOf(before, after);
    }

    async function getRedactionDiff() {
      const page = session.page;
      if (!page) {
        return { beforeLabel: "On the page", afterLabel: "Before anything is sent", rows: [{ field: "Nothing read yet", before: "—", after: "—", changed: false }] };
      }
      const rows = session.regions.map((region) => {
        const shown = Mask.isShown(region);
        const text = region.kind === "text";
        return {
          field: region.label,
          before: text ? "(printed on the page)" : "(typed into a field)",
          after: shown ? "Visible: you switched it back on" : text ? "[REDACTED_" + String(region.pattern || "text").toUpperCase() + "]" : "[EXCLUDED_INPUT]",
          changed: !shown
        };
      });
      for (const text of root.DarkLensPrivacyMasker.keptVisible(page)) {
        rows.push({ field: "Kept visible", before: text, after: text, changed: false });
      }
      return { beforeLabel: "On the page (kept on this device)", afterLabel: "Painted over or left out before sending", rows };
    }

    return { getCheckoutRecheck, getRedactionDiff };
  }

  /* The last scan of this page from storage, when a new scan can be compared with it. */
  async function previousScanOf(session, page) {
    const record = await Store.createStore(session.storage).get(page.url);
    return Payload.previousScan(record, { timeMs: page.time_ms, realNow: session.now() });
  }

  async function rememberScan(session, page, request, result) {
    if (request.page_type !== "sale" || !request.timer_seconds) return;
    const store = Store.createStore(session.storage);
    await store.put(page.url, { saved_at: session.now(), request: Payload.recordOf(request, null, 0).request, scan_id: result.scan_id });
  }

  const api = { create, recheckOf, countedLines, previousScanOf, rememberScan };

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.DarkLensComparisonProvider = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
