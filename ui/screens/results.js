/**
 * DarkLens UI Screen — 4. Results (main findings output view after processing)
 */
(function (global) {
  "use strict";

  const { el, formatINR, assessmentBadge, renderFlowBar } = global.DarkLensHelpers;
  const { getStrings } = global.DarkLensI18n;

  function hasPositiveRenewal(renewal) {
    return Boolean(renewal && Number(renewal.amount_paise) > 0);
  }

  function renderResults(state, actions) {
    const t = getStrings(state.locale);
    const res = state.results;
    if (!res) {
      return [
        el("section", { className: "dl-card" }, [
          el("p", { className: "dl-subtitle", text: "No scan results available." }),
        ]),
      ];
    }

    const money = res.money;
    const isLocalOnly = res.mode === "local-only";
    const modelSuffix = res.model_label || (state.isMock ? "sample" : "verified");

    const fairRenewalNote = money
      ? hasPositiveRenewal(money.renewal_without_extra)
        ? `Then ${formatINR(money.renewal_without_extra.amount_paise)}/yr`
        : money.estimated_without_extra_paise !== null &&
            money.estimated_without_extra_paise !== undefined
          ? "One-time purchase"
          : "Pending your choice"
      : "";

    return [
      renderFlowBar(2),
      el("section", { className: "dl-card" }, [
        el("div", { className: "dl-badge-row", style: { marginBottom: "6px" } }, [
          el("span", {
            className: isLocalOnly ? "dl-badge dl-badge-neutral" : "dl-badge dl-badge-info",
            text: isLocalOnly ? "Local rules only" : `Deep Scan · ${modelSuffix}`,
          }),
          el("span", {
            className: "dl-meta-inline",
            text: `${res.findings.length} notes`,
          }),
        ]),
        el("h1", { className: "dl-title", text: "Offer & checkout review" }),
        money
          ? el("div", { className: "dl-money-grid" }, [
              el("div", { className: "dl-money-cell" }, [
                el("div", { className: "dl-money-k", text: "Due today (observed)" }),
                el("div", { className: "dl-money-v", text: formatINR(money.due_now_paise) }),
                money.remaining_fee_paise !== null &&
                money.remaining_fee_paise !== undefined &&
                Number(money.remaining_fee_paise) > 0
                  ? el("div", {
                      className: "dl-money-note",
                      text: `Incl. ${formatINR(money.remaining_fee_paise)} fee`,
                    })
                  : null,
                hasPositiveRenewal(money.renewal_with_extra) &&
                money.due_now_paise !== money.estimated_without_extra_paise
                  ? el("div", {
                      className: "dl-money-note",
                      text: `Then ${formatINR(money.renewal_with_extra.amount_paise)}/yr with the add-on`,
                    })
                  : null,
              ]),
              el("div", { className: "dl-money-cell is-fair" }, [
                el("div", { className: "dl-money-k", text: "Fair Path (estimate)" }),
                el("div", {
                  className: "dl-money-v",
                  text: formatINR(money.estimated_without_extra_paise),
                }),
                el("div", {
                  className: "dl-money-note",
                  text: fairRenewalNote,
                }),
              ]),
            ])
          : null,
        res.mode !== "local-only" && (!res.page_facts || res.page_facts.page_type !== "sale")
          ? el("div", { className: "dl-actions-row", style: { marginTop: "10px" } }, [
              el("button", {
                type: "button",
                className: "dl-btn dl-btn-primary dl-btn-sm",
                style: { flex: "1 1 160px" },
                text: t.compareBtn,
                onclick: () => actions.openBeforeAfter("checkout", "standard"),
              }),
            ])
          : null,
      ]),

      ...res.findings.map((f) => {
        const badge = assessmentBadge(f.assessment);
        const localized =
          f.message_key && t.findingMessages && t.findingMessages[f.message_key]
            ? t.findingMessages[f.message_key]
            : null;
        const summaryText =
          state.isMock && state.locale !== "en-IN" && localized ? localized : f.summary;

        return el("article", { className: `dl-finding impact-${f.impact}` }, [
          el("div", { className: "dl-badge-row" }, [
            el("span", {
              className: `dl-badge ${badge.cls}`,
              text: `${badge.icon} ${badge.label}`,
            }),
            el("span", {
              className: "dl-meta-inline",
              text: `· ${f.verification.charAt(0) + f.verification.slice(1).toLowerCase()}`,
            }),
          ]),
          el("h2", { className: "dl-finding-title", text: f.title }),
          el("p", { className: "dl-finding-summary", text: summaryText }),
          f.action_label
            ? el("div", null, [
                el("button", {
                  type: "button",
                  className: "dl-btn dl-btn-secondary dl-btn-sm",
                  text: f.action_label === "Show Fair Path" ? t.showFairPath : f.action_label,
                  onclick: () => actions.highlightControl(f.control_id),
                }),
              ])
            : null,
          el("details", { className: "dl-details" }, [
            el("summary", { text: "▸ Why was this flagged?" }),
            el("div", { className: "dl-details-body" }, [
              f.observed_quote
                ? el("blockquote", { className: "dl-quote", text: `"${f.observed_quote}"` })
                : null,
              el("div", null, [
                el("strong", { text: "Evidence IDs: " }),
                el("span", { className: "dl-mono", text: f.evidence_ids.join(", ") }),
              ]),
              f.missing && f.missing.length
                ? el("div", null, [
                    el("strong", { text: "Missing / unknown: " }),
                    el("span", { text: f.missing.join("; ") }),
                  ])
                : null,
              el("div", null, [
                el("strong", { text: "Tag: " }),
                el("span", { className: "dl-mono", text: f.categories.join(", ") }),
              ]),
            ]),
          ]),
        ]);
      }),

      el("section", { className: "dl-card dl-card-muted" }, [
        el("p", { className: "dl-section-label", text: "Limits of this scan" }),
        el(
          "ul",
          { className: "dl-checklist" },
          res.limitations.map((lim) =>
            el("li", null, [
              el("span", { className: "dl-check-icon", text: "•" }),
              el("span", { text: lim }),
            ]),
          ),
        ),
        el(
          "div",
          {
            className: "dl-actions-row",
            style: { marginTop: "10px" },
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
        ),
        el("div", { className: "dl-actions-row", style: { marginTop: "8px" } }, [
          el("button", {
            type: "button",
            className: "dl-btn dl-btn-secondary dl-btn-sm",
            text: t.rescanBtn,
            onclick: () => actions.startLocalScan(),
          }),
          el("button", {
            type: "button",
            className: "dl-btn dl-btn-ghost",
            text: t.backToStart,
            onclick: () => actions.goToScreen("start"),
          }),
        ]),
      ]),
    ];
  }

  global.DarkLensScreenParts = global.DarkLensScreenParts || {};
  global.DarkLensScreenParts.results = renderResults;
})(typeof globalThis !== "undefined" ? globalThis : window);
