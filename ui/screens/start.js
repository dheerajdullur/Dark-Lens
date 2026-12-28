/**
 * DarkLens UI Screen — 1. Start (initial / idle state ready for user action)
 */
(function (global) {
  "use strict";

  const { el } = global.DarkLensHelpers;
  const { getStrings } = global.DarkLensI18n;

  function renderStart(state, actions) {
    const t = getStrings(state.locale);
    const ctx = state.context;

    return [
      el("section", { className: "dl-card" }, [
        el("div", { className: "dl-badge-row", style: { marginBottom: "8px" } }, [
          el("span", { className: "dl-badge dl-badge-ok", text: "✓ Local-First" }),
          el("span", { className: "dl-badge dl-badge-neutral", text: ctx.stage }),
        ]),
        el("h1", { className: "dl-title", text: t.startTitle }),
        el("p", { className: "dl-subtitle", text: t.startBody }),
        el("div", { className: "dl-context-box", style: { marginTop: "12px" } }, [
          el("span", {
            className: "dl-section-label",
            text: state.isMock ? "Active tab (sample)" : "Active tab",
          }),
          el("span", { className: "dl-context-host", text: ctx.siteLabel }),
          el("span", { className: "dl-subtitle", text: ctx.pageTitle }),
        ]),
      ]),

      el("section", { className: "dl-card" }, [
        el("p", { className: "dl-section-label", text: "What this check covers" }),
        el(
          "ul",
          { className: "dl-checklist" },
          t.startChecks.map((line) =>
            el("li", null, [
              el("span", {
                className: "dl-check-icon",
                style: { color: "var(--dl-ok)" },
                text: "✓",
              }),
              el("span", { text: line }),
            ]),
          ),
        ),
        el("p", {
          className: "dl-subtitle",
          style: { marginTop: "10px", fontSize: "12px" },
          text: t.startLimits,
        }),
      ]),

      el("div", { className: "dl-actions" }, [
        el("button", {
          type: "button",
          className: "dl-btn dl-btn-primary",
          text: t.reviewBtn,
          onclick: () => actions.startLocalScan(),
        }),
        typeof actions.startLocalOnlyScan === "function"
          ? el("button", {
              type: "button",
              className: "dl-btn dl-btn-secondary",
              text: t.verifyLocallyBtn || "Verify locally (offline)",
              onclick: () => actions.startLocalOnlyScan(),
            })
          : null,
        state.isMock
          ? el("button", {
              type: "button",
              className: "dl-btn dl-btn-secondary",
              text: t.viewSampleEmpty,
              onclick: () => actions.openEmptySample(),
            })
          : null,
        el("p", {
          className: "dl-subtitle",
          style: { textAlign: "center", fontSize: "11px" },
          text: t.privacyNote,
        }),
      ]),
    ];
  }

  global.DarkLensScreenParts = global.DarkLensScreenParts || {};
  global.DarkLensScreenParts.start = renderStart;
})(typeof globalThis !== "undefined" ? globalThis : window);
