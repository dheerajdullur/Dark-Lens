/**
 * DarkLens UI Screen — 5. Before & After (toggleable & side-by-side comparison)
 */
(function (/** @type {any} */ global) {
  "use strict";

  const { el, formatINR, renderFlowBar } = global.DarkLensHelpers;
  const { getStrings } = global.DarkLensI18n;

  function renderColumn(col, isAfter) {
    const hasRenewal = Number(col.renewal_paise) > 0;
    const hasIntroFirstYear =
      Number(col.first_year_paise) > 0 &&
      Number(col.first_year_paise) !== Number(col.renewal_paise);
    const hasTotal = Number(col.total_paise) > 0;
    const renewalText = hasRenewal
      ? hasIntroFirstYear
        ? `Year 1: ${formatINR(col.first_year_paise)} · then ${formatINR(col.renewal_paise)}/yr`
        : `Renewal: ${formatINR(col.renewal_paise)}/yr`
      : hasTotal
        ? "One-time purchase"
        : null;

    return el("div", { className: `dl-compare-col${isAfter ? " is-after" : ""}` }, [
      el("div", { className: "dl-compare-col-head", text: col.label }),
      el("div", { className: "dl-compare-total", text: formatINR(col.total_paise) }),
      el(
        "ul",
        { className: "dl-line-list" },
        col.lines.map((line) =>
          el("li", { className: `dl-line-item is-${line.state}` }, [
            el("span", { className: "dl-line-name", text: line.label }),
            el("span", {
              className: "dl-line-amt",
              text: line.note ? line.note : formatINR(line.amount_paise),
            }),
          ]),
        ),
      ),
      renewalText
        ? el("div", {
            className: "dl-subtitle",
            style: { marginTop: "6px", fontSize: "11px" },
            text: renewalText,
          })
        : null,
    ]);
  }

  function renderBeforeAfter(state, actions) {
    const t = getStrings(state.locale);
    const mode = state.compareMode || "checkout";
    const layout = state.compareLayout || "split";
    const side = state.compareSide || "after";
    const variant = state.compareVariant || "standard";

    const controlsCard = el("section", { className: "dl-card" }, [
      el("h1", { className: "dl-title", text: "Before & After" }),
      el("p", {
        className: "dl-subtitle",
        text:
          mode === "checkout"
            ? "Compare checkout totals after your own selection. DarkLens never clicks for you."
            : state.isMock
              ? "Compare raw sample page text against the sanitized payload sent to POST /analyze."
              : "Review private fields hidden on this device before anything is sent.",
      }),

      el(
        "div",
        {
          className: "dl-segmented",
          style: { marginTop: "10px" },
          role: "group",
          "aria-label": "Comparison type",
        },
        [
          el("button", {
            type: "button",
            className: "dl-seg-btn",
            "aria-pressed": mode === "checkout" ? "true" : "false",
            text: "Checkout total",
            onclick: () => actions.setCompareState({ compareMode: "checkout" }),
          }),
          el("button", {
            type: "button",
            className: "dl-seg-btn",
            "aria-pressed": mode === "redaction" ? "true" : "false",
            text: "PII redaction",
            onclick: () => actions.setCompareState({ compareMode: "redaction" }),
          }),
        ],
      ),

      el(
        "div",
        {
          className: "dl-segmented",
          style: { marginTop: "8px" },
          role: "group",
          "aria-label": "Comparison layout",
        },
        [
          el("button", {
            type: "button",
            className: "dl-seg-btn",
            "aria-pressed": layout === "split" ? "true" : "false",
            text: "Side by side",
            onclick: () => actions.setCompareState({ compareLayout: "split" }),
          }),
          el("button", {
            type: "button",
            className: "dl-seg-btn",
            "aria-pressed": layout === "toggle" ? "true" : "false",
            text: "Toggle Before / After",
            onclick: () => actions.setCompareState({ compareLayout: "toggle" }),
          }),
        ],
      ),
    ]);

    if (mode === "redaction") {
      const diff = state.redactionDiff || {
        beforeLabel: "On the page",
        afterLabel: "Before sending",
        rows: [],
      };
      const bodyCard =
        layout === "toggle"
          ? el("section", { className: "dl-card" }, [
              el("div", { className: "dl-segmented", style: { marginBottom: "8px" } }, [
                el("button", {
                  type: "button",
                  className: "dl-seg-btn",
                  "aria-pressed": side === "before" ? "true" : "false",
                  text: "Before (raw)",
                  onclick: () => actions.setCompareState({ compareSide: "before" }),
                }),
                el("button", {
                  type: "button",
                  className: "dl-seg-btn",
                  "aria-pressed": side === "after" ? "true" : "false",
                  text: "After (masked)",
                  onclick: () => actions.setCompareState({ compareSide: "after" }),
                }),
              ]),
              ...diff.rows.map((r) =>
                el("div", { className: "dl-diff-card" }, [
                  el("div", { className: "dl-mask-label", text: r.field }),
                  el("div", {
                    className:
                      side === "before"
                        ? r.changed
                          ? "dl-diff-before"
                          : "dl-diff-same"
                        : r.changed
                          ? "dl-diff-after"
                          : "dl-diff-same",
                    text: side === "before" ? r.before : r.after,
                  }),
                ]),
              ),
            ])
          : el("section", { className: "dl-card", style: { padding: "6px 10px" } }, [
              el("div", { className: "dl-diff-card" }, [
                el("div", {
                  className: "dl-section-label",
                  style: { margin: 0 },
                  text: `${diff.beforeLabel} → ${diff.afterLabel}`,
                }),
              ]),
              ...diff.rows.map((r) =>
                el("div", { className: "dl-diff-card" }, [
                  el("div", { className: "dl-mask-label", text: r.field }),
                  r.changed
                    ? el("div", null, [
                        el("div", { className: "dl-diff-before", text: r.before }),
                        el("div", { className: "dl-diff-after", text: `→ ${r.after}` }),
                      ])
                    : el("div", { className: "dl-diff-same", text: `${r.after} (kept)` }),
                ]),
              ),
            ]);

      return [
        renderFlowBar(3),
        controlsCard,
        bodyCard,
        el("div", { className: "dl-actions-row", role: "group", "aria-label": "Export evidence" }, [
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
        ]),
        el("div", { className: "dl-actions-row" }, [
          el("button", {
            type: "button",
            className: "dl-btn dl-btn-secondary dl-btn-sm",
            text: "Back to Masked Preview",
            onclick: () => actions.goToScreen("masked-preview"),
          }),
          el("button", {
            type: "button",
            className: "dl-btn dl-btn-ghost",
            text: t.backToStart,
            onclick: () => actions.goToScreen("start"),
          }),
        ]),
      ];
    }

    const cmp = state.comparison;
    if (!cmp) {
      return [
        renderFlowBar(3),
        controlsCard,
        el("section", { className: "dl-card" }, [
          el("p", { className: "dl-subtitle", text: "No comparison data available." }),
        ]),
      ];
    }

    const isIncrease = cmp.observed_reduction_paise < 0;
    const isZeroOrEmpty = cmp.badge === "NO CHANGE" || cmp.badge === "NO BEFORE SCAN";
    const cardClass = isIncrease
      ? "dl-card dl-card-danger"
      : isZeroOrEmpty
        ? "dl-card dl-card-muted"
        : "dl-card dl-card-positive";
    const badgeClass = isIncrease
      ? "dl-badge dl-badge-danger"
      : isZeroOrEmpty
        ? "dl-badge dl-badge-neutral"
        : "dl-badge dl-badge-ok";
    const badgeText = isIncrease
      ? `▲ ${cmp.badge}`
      : isZeroOrEmpty
        ? cmp.badge
        : `✓ ${cmp.badge}`;
    const headlineText = isZeroOrEmpty
      ? cmp.badge
      : isIncrease
        ? `+${formatINR(Math.abs(cmp.observed_reduction_paise))} today`
        : `−${formatINR(cmp.observed_reduction_paise)} today`;

    const outcomeCard = el("section", { className: cardClass }, [
      el("div", { className: "dl-badge-row", style: { marginBottom: "6px" } }, [
        el("span", { className: badgeClass, text: badgeText }),
      ]),
      el("div", {
        className: "dl-money-v",
        text: headlineText,
      }),
      el("p", {
        className: "dl-subtitle",
        style: { marginTop: "4px", color: "var(--dl-ink)" },
        text: cmp.userAction,
      }),
      !isZeroOrEmpty && !isIncrease && cmp.coupled_discount_delta_paise
        ? el("p", {
            className: "dl-subtitle",
            style: { marginTop: "4px", fontWeight: "600", color: "var(--dl-warn-text)" },
            text:
              cmp.coupled_discount_delta_paise < 0
                ? `Predicted ${formatINR(cmp.predicted_reduction_paise)} → Observed ${formatINR(cmp.observed_reduction_paise)} (${formatINR(cmp.coupled_discount_delta_paise)} discount dropped).`
                : `Predicted ${formatINR(cmp.predicted_reduction_paise)} → Observed ${formatINR(cmp.observed_reduction_paise)} (+${formatINR(cmp.coupled_discount_delta_paise)} extra saving).`,
          })
        : null,
      el("p", {
        className: "dl-subtitle",
        style: { marginTop: "6px", fontSize: "12px" },
        text: cmp.three_year_note,
      }),
    ]);

    const variantToggle = state.isMock
      ? el("div", { className: "dl-segmented", role: "group", "aria-label": "Sample scenario" }, [
          el("button", {
            type: "button",
            className: "dl-seg-btn",
            "aria-pressed": variant === "standard" ? "true" : "false",
            text: "Standard M1 (−₹399)",
            onclick: () => actions.openBeforeAfter("checkout", "standard"),
          }),
          el("button", {
            type: "button",
            className: "dl-seg-btn",
            "aria-pressed": variant === "coupled" ? "true" : "false",
            text: "Lost ₹51 disc. (−₹348)",
            onclick: () => actions.openBeforeAfter("checkout", "coupled"),
          }),
        ])
      : null;

    const diffBody =
      layout === "toggle"
        ? el("section", { className: "dl-card" }, [
            el("div", { className: "dl-segmented", style: { marginBottom: "8px" } }, [
              el("button", {
                type: "button",
                className: "dl-seg-btn",
                "aria-pressed": side === "before" ? "true" : "false",
                text: `Before (${formatINR(cmp.before.total_paise)})`,
                onclick: () => actions.setCompareState({ compareSide: "before" }),
              }),
              el("button", {
                type: "button",
                className: "dl-seg-btn",
                "aria-pressed": side === "after" ? "true" : "false",
                text: `After (${formatINR(cmp.after.total_paise)})`,
                onclick: () => actions.setCompareState({ compareSide: "after" }),
              }),
            ]),
            side === "before" ? renderColumn(cmp.before, false) : renderColumn(cmp.after, true),
          ])
        : el("div", { className: "dl-compare-split" }, [
            renderColumn(cmp.before, false),
            renderColumn(cmp.after, true),
          ]);

    return [
      renderFlowBar(3),
      controlsCard,
      state.isMock ? variantToggle : null,
      outcomeCard,
      diffBody,
      el("p", {
        className: "dl-subtitle",
        style: { fontSize: "11px", textAlign: "center" },
        text: cmp.caveat,
      }),
      el("div", { className: "dl-actions-row", role: "group", "aria-label": "Export evidence" }, [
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
      ]),
      el("div", { className: "dl-actions-row" }, [
        el("button", {
          type: "button",
          className: "dl-btn dl-btn-secondary dl-btn-sm",
          text: "Back to Results",
          onclick: () => actions.goToScreen("results"),
        }),
        el("button", {
          type: "button",
          className: "dl-btn dl-btn-ghost",
          text: t.rescanBtn,
          onclick: () => actions.startLocalScan(),
        }),
      ]),
    ];
  }

  global.DarkLensScreenParts = global.DarkLensScreenParts || {};
  global.DarkLensScreenParts["before-after"] = renderBeforeAfter;
})(typeof globalThis !== "undefined" ? globalThis : window);
