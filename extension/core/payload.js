/* Builds the request the backend expects and keeps what a later scan needs to compare.
 * Pure: no DOM, no Chrome APIs. */
(function (root) {
  "use strict";

  /* One page is one URL without its #fragment. */
  function pageKey(url) {
    return String(url).split("#")[0];
  }

  function assignClaimFields(target, source) {
    if (!source) return target;
    if (source.claim_type) target.claim_type = source.claim_type;
    if (source.delivery_eta_days != null) target.delivery_eta_days = source.delivery_eta_days;
    if (source.shipping_fee) target.shipping_fee = source.shipping_fee;
    if (source.currency) target.currency = source.currency;
    return target;
  }

  /* The last scan of this page when a new scan can be compared with it, else null.
   * Null on a first scan, and when the page's clock went backwards or ran slower than the real
   * clock, which is what a demo reset does. */
  function previousScan(record, { timeMs, realNow }) {
    const request = record && record.request;
    if (!request || typeof request.time_ms !== "number") {
      return null;
    }
    const pageStep = timeMs - request.time_ms;
    const realStep = realNow - record.saved_at;
    if (pageStep <= 0 || pageStep + 3000 < realStep) {
      return null;
    }
    return assignClaimFields(
      { time_ms: request.time_ms, timer_seconds: request.timer_seconds, price: request.price, tab_hidden: Boolean(request.tab_hidden) },
      request
    );
  }

  function build(page, { previous, useGemini, screenshot }) {
    const sale = page.page_type === "sale";
    const product = page.page_type === "product";
    const wantGemini = Boolean(useGemini);
    return assignClaimFields(
      {
        page_type: page.page_type,
        use_gemini: wantGemini,
        time_ms: page.time_ms,
        tab_hidden: Boolean(page.tab_hidden),
        previous: previous || null,
        timer_seconds: sale ? page.timer_seconds : 0,
        price: sale ? page.price : (product ? (page.price || null) : null),
        controls: sale && !wantGemini ? [] : (Array.isArray(page.controls) ? page.controls : []),
        lines: sale || product ? [] : page.lines,
        displayed_total: product ? null : page.displayed_total,
        screenshot: screenshot ? String(screenshot).split(",")[1] : null
      },
      page
    );
  }

  /* What is kept about a scan: the numbers of the page at that moment and the answer. No controls, no picture. */
  function recordOf(request, answer, savedAt) {
    return {
      saved_at: savedAt,
      request: assignClaimFields(
        {
          page_type: request.page_type,
          time_ms: request.time_ms,
          tab_hidden: Boolean(request.tab_hidden),
          timer_seconds: request.timer_seconds,
          price: request.price,
          displayed_total: request.displayed_total
        },
        request
      ),
      answer
    };
  }

  const api = { pageKey, previousScan, build, recordOf };

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.DarkLensPayload = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
