/* Builds the request the backend expects and keeps what a later scan needs to compare.
 * Pure: no DOM, no Chrome APIs. */
(function (root) {
  "use strict";

  /* One page is one URL without its #fragment. */
  function pageKey(url) {
    return String(url).split("#")[0];
  }

  function hasTimerOf(request) {
    if (!request) {
      return false;
    }
    if (request.has_timer !== undefined) {
      return Boolean(request.has_timer);
    }
    return Boolean(request.page_type === "sale" && typeof request.timer_seconds === "number");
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
    return {
      time_ms: request.time_ms,
      timer_seconds: request.timer_seconds,
      has_timer: hasTimerOf(request),
      price: request.price,
      tab_hidden: Boolean(request.tab_hidden)
    };
  }

  function minimalCheckoutControls(page) {
    const lines = Array.isArray(page.lines) ? page.lines : [];
    const controls = Array.isArray(page.controls) ? page.controls : [];
    const needed = new Set(lines.map((line) => line.control_id).filter(Boolean));
    if (page.total_control) {
      needed.add(page.total_control);
    }
    return controls.filter((control) => needed.has(control.id));
  }

  function build(page, { previous, useGemini, screenshot }) {
    const sale = page.page_type === "sale";
    const gemini = Boolean(useGemini);
    const hasTimer =
      page.has_timer !== undefined
        ? Boolean(page.has_timer)
        : Boolean(page.timer_control || (page.timer_seconds || 0) > 0);
    let controls;
    let lines;
    if (sale && !gemini) {
      controls = [];
      lines = [];
    } else if (!sale && !gemini) {
      controls = minimalCheckoutControls(page);
      lines = page.lines;
    } else {
      controls = page.controls;
      lines = page.lines;
    }
    return {
      page_type: page.page_type,
      use_gemini: gemini,
      time_ms: page.time_ms,
      tab_hidden: Boolean(page.tab_hidden),
      previous: previous || null,
      has_timer: sale ? hasTimer : false,
      timer_seconds: sale ? (hasTimer ? page.timer_seconds : null) : 0,
      price: sale ? page.price : null,
      controls,
      lines,
      displayed_total: page.displayed_total,
      screenshot: screenshot ? String(screenshot).split(",")[1] : null
    };
  }

  /* What is kept about a scan: the numbers of the page at that moment and the answer. No controls, no picture. */
  function recordOf(request, answer, savedAt) {
    return {
      saved_at: savedAt,
      request: {
        page_type: request.page_type,
        time_ms: request.time_ms,
        tab_hidden: Boolean(request.tab_hidden),
        has_timer: hasTimerOf(request),
        timer_seconds: request.timer_seconds,
        price: request.price,
        displayed_total: request.displayed_total
      },
      answer
    };
  }

  const api = { pageKey, previousScan, build, recordOf };

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.DarkLensPayload = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
