/**
 * DarkLens UI Screen — 7. Errors (permission, network/backend unreachable, unexpected failure)
 */
(function (global) {
  "use strict";

  const { el } = global.DarkLensHelpers;
  const { ERROR_KINDS } = global.DarkLensTypes;

  function renderErrors(state, actions) {
    const err = state.error;
    const activeKind = state.errorKind || ERROR_KINDS.NETWORK;
    const isWarn = activeKind === ERROR_KINDS.NETWORK;

    return [
      state.isMock
        ? el("div", { className: "dl-segmented", role: "group", "aria-label": "Error scenario" }, [
            el("button", {
              type: "button",
              className: "dl-seg-btn",
              "aria-pressed": activeKind === ERROR_KINDS.PERMISSION ? "true" : "false",
              text: "Permission",
              onclick: () => actions.openError(ERROR_KINDS.PERMISSION),
            }),
            el("button", {
              type: "button",
              className: "dl-seg-btn",
              "aria-pressed": activeKind === ERROR_KINDS.NETWORK ? "true" : "false",
              text: "Network",
              onclick: () => actions.openError(ERROR_KINDS.NETWORK),
            }),
            el("button", {
              type: "button",
              className: "dl-seg-btn",
              "aria-pressed": activeKind === ERROR_KINDS.UNEXPECTED ? "true" : "false",
              text: "Unexpected",
              onclick: () => actions.openError(ERROR_KINDS.UNEXPECTED),
            }),
          ])
        : null,

      err
        ? el(
            "section",
            {
              className: `dl-card ${isWarn ? "dl-card-warn" : "dl-card-danger"}`,
              role: "alert",
            },
            [
              el("div", { className: "dl-state-hero" }, [
                el("span", {
                  className: `dl-state-icon ${isWarn ? "is-warn" : "is-error"}`,
                  "aria-hidden": "true",
                  text: isWarn ? "!" : "✕",
                }),
                el("div", { style: { minWidth: 0 } }, [
                  el("div", { className: "dl-badge-row", style: { marginBottom: "5px" } }, [
                    el("span", {
                      className: `dl-badge ${isWarn ? "dl-badge-warn" : "dl-badge-danger"}`,
                      text: err.code,
                    }),
                  ]),
                  el("h1", { className: "dl-title", text: err.title }),
                  el("p", {
                    className: "dl-subtitle",
                    style: { color: "var(--dl-text)" },
                    text: err.message,
                  }),
                ]),
              ]),
            ],
          )
        : null,

      err
        ? el("section", { className: "dl-card" }, [
            el("p", { className: "dl-section-label", text: "Privacy status" }),
            el("p", { className: "dl-subtitle", text: `✓ ${err.privacyNote}` }),
            el("details", { className: "dl-details", style: { marginTop: "8px" } }, [
              el("summary", { text: "▸ Technical details (no page text)" }),
              el("div", { className: "dl-details-body" }, [
                el("div", { className: "dl-mono", text: `code: ${err.code}` }),
                el("div", { className: "dl-mono", text: `scan_id: ${err.meta.scan_id}` }),
                el("div", { className: "dl-mono", text: `revision: ${err.meta.revision}` }),
                el("div", {
                  className: "dl-subtitle",
                  style: { fontSize: "11px" },
                  text: err.meta.detail,
                }),
              ]),
            ]),
          ])
        : null,

      err
        ? el("div", { className: "dl-actions" }, [
            el("button", {
              type: "button",
              className: "dl-btn dl-btn-primary",
              text: err.primaryLabel,
              onclick: () => {
                if (err.canUseLocalFallback) {
                  actions.runLocalOnly();
                } else {
                  actions.startLocalScan();
                }
              },
            }),
            el("div", { className: "dl-actions-row" }, [
              el("button", {
                type: "button",
                className: "dl-btn dl-btn-secondary",
                text: err.secondaryLabel,
                onclick: () => {
                  if (err.canUseLocalFallback) {
                    actions.approveDeepScan();
                  } else {
                    actions.goToScreen("start");
                  }
                },
              }),
              typeof actions.openOptions === "function" &&
              (err.code === "BACKEND_UNAUTHORIZED" ||
                err.code === "BACKEND_UNREACHABLE" ||
                err.code === "BACKEND_TIMEOUT_8S" ||
                err.code === "BACKEND_RATE_LIMITED")
                ? el("button", {
                    type: "button",
                    className: "dl-btn dl-btn-secondary",
                    text: "Open settings",
                    onclick: () => actions.openOptions(),
                  })
                : null,
              el("button", {
                type: "button",
                className: "dl-btn dl-btn-ghost",
                text: "Copy error ID",
                onclick: () =>
                  actions.copyText(`${err.code}:${err.meta.scan_id}:r${err.meta.revision}`),
              }),
            ]),
          ])
        : null,
    ];
  }

  global.DarkLensScreenParts = global.DarkLensScreenParts || {};
  global.DarkLensScreenParts.errors = renderErrors;
})(typeof globalThis !== "undefined" ? globalThis : window);
