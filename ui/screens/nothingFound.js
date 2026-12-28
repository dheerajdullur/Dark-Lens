/**
 * DarkLens UI Screen — 6. Nothing Found (clean / empty state with helpful next action)
 */
(function (global) {
  "use strict";

  const { el, formatINR } = global.DarkLensHelpers;
  const { getStrings } = global.DarkLensI18n;

  function renderNothingFound(state, actions) {
    const t = getStrings(state.locale);
    const empty = state.emptyResult;
    const geminiFailed = Boolean(empty && empty.gemini === "failed");
    const money = empty && empty.money && empty.money.status === "verified" ? empty.money : null;
    const title = geminiFailed ? "Couldn't check the wording on this page" : t.nothingTitle;
    const limitations = (empty && empty.limitations) || [];
    const body = geminiFailed
      ? limitations[0] || t.nothingBody
      : limitations[limitations.length - 1] || t.nothingBody;
    const totals =
      money &&
      money.due_now_paise !== null &&
      money.estimated_without_extra_paise !== null
        ? `Totals checked: ${formatINR(money.due_now_paise)} today, ${formatINR(money.estimated_without_extra_paise)} without the extras.`
        : null;

    return [
      el("section", { className: geminiFailed ? "dl-card" : "dl-card dl-card-positive" }, [
        el("div", { className: "dl-state-hero" }, [
          el("span", {
            className: geminiFailed ? "dl-state-icon is-warn" : "dl-state-icon is-ok",
            "aria-hidden": "true",
            text: geminiFailed ? "!" : "✓",
          }),
          el("div", { style: { minWidth: 0 } }, [
            el("h1", { className: "dl-title", text: title }),
            el("p", { className: "dl-subtitle", text: body }),
            totals
              ? el("p", {
                  className: "dl-subtitle",
                  style: { fontWeight: "600", color: "var(--dl-text)" },
                  text: totals,
                })
              : null,
          ]),
        ]),
        empty
          ? el(
              "div",
              {
                className: "dl-context-box",
                style: { marginTop: "10px", background: "var(--dl-surface)" },
              },
              [
                el("span", { className: "dl-context-host", text: empty.siteLabel }),
                el("span", { className: "dl-subtitle", text: empty.pageTitle }),
              ],
            )
          : null,
      ]),

      empty
        ? el("section", { className: "dl-card" }, [
            el("p", { className: "dl-section-label", text: "What we checked" }),
            el(
              "ul",
              { className: "dl-checklist" },
              empty.checkedItems.map((item) =>
                el("li", null, [
                  el("span", {
                    className: "dl-check-icon",
                    style: { color: "var(--dl-action)" },
                    text: "✓",
                  }),
                  el("span", { text: item }),
                ]),
              ),
            ),
          ])
        : null,

      empty
        ? el("section", { className: "dl-card dl-card-muted" }, [
            el("p", { className: "dl-section-label", text: "Not covered by this check" }),
            el(
              "ul",
              { className: "dl-checklist" },
              empty.notCovered.map((item) =>
                el("li", null, [
                  el("span", { className: "dl-check-icon", text: "•" }),
                  el("span", { text: item }),
                ]),
              ),
            ),
          ])
        : null,

      el("div", { className: "dl-actions" }, [
        empty && empty.scan_id && empty.scan_id !== "—"
          ? el(
              "div",
              {
                className: "dl-actions-row",
                role: "group",
                "aria-label": "Export evidence",
              },
              [
                el("button", {
                  type: "button",
                  className: "dl-btn dl-btn-secondary dl-btn-sm",
                  text: "Export JSON",
                  onclick: () => actions.exportEvidence(),
                }),
                el("button", {
                  type: "button",
                  className: "dl-btn dl-btn-secondary dl-btn-sm",
                  text: "Printable HTML",
                  onclick: () => actions.exportEvidenceHtml(),
                }),
              ],
            )
          : null,
        el("button", {
          type: "button",
          className: "dl-btn dl-btn-primary",
          text: t.rescanBtn,
          onclick: () => actions.startLocalScan(),
        }),
        el("button", {
          type: "button",
          className: "dl-btn dl-btn-secondary",
          text: t.backToStart,
          onclick: () => actions.goToScreen("start"),
        }),
      ]),
    ];
  }

  global.DarkLensScreenParts = global.DarkLensScreenParts || {};
  global.DarkLensScreenParts["nothing-found"] = renderNothingFound;
})(typeof globalThis !== "undefined" ? globalThis : window);
