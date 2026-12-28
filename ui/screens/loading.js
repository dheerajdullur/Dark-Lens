/**
 * DarkLens UI Screen — 2. Loading (in-progress reading / processing / masking)
 */
(function (global) {
  "use strict";

  const { el } = global.DarkLensHelpers;
  const { getStrings } = global.DarkLensI18n;

  function renderLoading(state, actions) {
    const t = getStrings(state.locale);
    const meta = state.loadingMeta || {
      heading: "Scanning this page locally",
      subtext: "Nothing is uploaded until you approve the preview.",
      steps: [],
    };
    const activeIdx = state.loadingStepIndex || 0;
    const totalSteps = Math.max(meta.steps.length, 1);
    const pct = Math.min(100, Math.round(((activeIdx + 0.55) / totalSteps) * 100));

    return [
      el("section", { className: "dl-card", role: "status", "aria-live": "polite" }, [
        el("div", { className: "dl-badge-row", style: { marginBottom: "8px" } }, [
          el("span", {
            className: "dl-badge dl-badge-neutral",
            text:
              state.loadingMode !== "cloud"
                ? "⟳ Local Scan"
                : state.isMock
                  ? "⟳ Deep Scan (mock)"
                  : "⟳ Deep Scan",
          }),
          el("span", { className: "dl-badge dl-badge-ok", text: "0 raw inputs read" }),
        ]),
        el("h1", { className: "dl-title", text: meta.heading }),
        el("p", { className: "dl-subtitle", text: meta.subtext }),
        el("div", { style: { marginTop: "12px" } }, [
          el(
            "div",
            {
              className: "dl-progress-track",
              role: "progressbar",
              "aria-label": "Scan progress",
              "aria-valuemin": "0",
              "aria-valuemax": "100",
              "aria-valuenow": String(pct),
            },
            [el("div", { className: "dl-progress-fill", style: { width: `${pct}%` } })],
          ),
        ]),
      ]),

      el("section", { className: "dl-card" }, [
        el("p", { className: "dl-section-label", text: "Progress" }),
        el(
          "div",
          null,
          meta.steps.map((step, idx) => {
            const isDone = idx < activeIdx;
            const isActive = idx === activeIdx;
            const cls = `dl-step-item${isDone ? " is-done" : isActive ? " is-active" : ""}`;
            return el("div", { className: cls }, [
              el("span", {
                className: "dl-step-dot",
                "aria-hidden": "true",
                text: isDone ? "✓" : String(idx + 1),
              }),
              el("div", { style: { minWidth: 0 } }, [
                el("div", { className: "dl-step-title", text: step.label }),
                el("div", { className: "dl-step-detail", text: step.detail }),
              ]),
            ]);
          }),
        ),
      ]),

      el("div", { className: "dl-actions" }, [
        el("button", {
          type: "button",
          className: "dl-btn dl-btn-secondary",
          text: t.cancelBtn,
          onclick: () => actions.cancelActiveTask(),
        }),
      ]),
    ];
  }

  global.DarkLensScreenParts = global.DarkLensScreenParts || {};
  global.DarkLensScreenParts.loading = renderLoading;
})(typeof globalThis !== "undefined" ? globalThis : window);
