/**
 * DarkLens UI — Pure Renderers for All 7 Side Panel Screens
 *
 * ZERO chrome.* calls, ZERO fetch() calls, ZERO host-page scraping or PII
 * regex logic lives in this file. Every renderer takes (state, actions) and
 * returns DOM nodes.
 */
(function (global) {
  "use strict";

  const { el, formatINR, assessmentBadge } = global.DarkLensHelpers;
  const { getStrings } = global.DarkLensI18n;
  const { ERROR_KINDS } = global.DarkLensTypes;

  /* Compact step bar so viewers instantly understand where they are */
  function renderFlowBar(activeIndex) {
    const labels = ["Scan", "Mask", "Findings", "Recheck"];
    const nodes = [];
    labels.forEach((label, idx) => {
      if (idx > 0) nodes.push(el("span", { className: "dl-flow-sep", "aria-hidden": "true" }));
      const isDone = idx < activeIndex;
      const isActive = idx === activeIndex;
      nodes.push(
        el("span", {
          className: `dl-flow-step${isDone ? " is-done" : isActive ? " is-active" : ""}`,
          text: isDone ? `✓ ${label}` : `${idx + 1}. ${label}`,
        }),
      );
    });
    return el("nav", { className: "dl-flow-steps", "aria-label": "Review progress" }, nodes);
  }

  /* --------------------------------------------------------------------------
   * 1. START (initial / idle state ready for user action)
   * ------------------------------------------------------------------------ */
  function renderStart(state, actions) {
    if (!state.isMock) return global.DarkLensDashboard(state,actions);
    const t = getStrings(state.locale);
    const ctx = state.context;

    return [
      el("section", { className: "dl-card" }, [
        el("div", { className: "dl-badge-row", style: { marginBottom: "8px" } }, [
          el("span", { className: "dl-badge dl-badge-ok", text: "✓ Local-First" }),
          el("span", { className: "dl-badge dl-badge-neutral", text: state.deal ? "LOCAL CHECK" : ctx.stage }),
        ]),
        el("h1", { className: "dl-title", text: t.startTitle }),
        el("p", { className: "dl-subtitle", text: t.startBody }),
        el("div", { className: "dl-context-box", style: { marginTop: "12px" } }, [
          el("span", { className: "dl-section-label", text: state.isMock ? "Active tab (sample)" : "Active tab" }),
          el("span", { className: "dl-context-host", text: ctx.siteLabel }),
          el("span", { className: "dl-subtitle", text: ctx.pageTitle }),
        ]),
      ]),

      el("div", { className: "dl-actions" }, [
        el("button", {
          type: "button",
          className: "dl-btn dl-btn-primary",
          text: t.reviewBtn,
          onclick: () => actions.startLocalScan(),
        }),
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
        el(
          "p",
          {
            className: "dl-subtitle",
            style: { marginTop: "10px", fontSize: "12px" },
            text: t.startLimits,
          },
        ),
      ]),

      el("div", { className: "dl-actions" }, [
        el("button", {
          type: "button",
          className: "dl-btn dl-btn-secondary",
          text: state.isMock ? t.viewSampleEmpty : "View last clean page",
          onclick: () => actions.openEmptySample(),
        }),
        el("p", {
          className: "dl-subtitle",
          style: { textAlign: "center", fontSize: "11.5px" },
          text: t.privacyNote,
        }),
      ]),
    ];
  }

  /* --------------------------------------------------------------------------
   * 2. LOADING (in-progress reading / processing / masking)
   * ------------------------------------------------------------------------ */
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
            text: state.loadingMode !== "cloud" ? "⟳ Local Scan" : state.isMock ? "⟳ Deep Scan (mock)" : "⟳ Deep Scan",
          }),
          el("span", { className: "dl-badge dl-badge-ok", text: "0 raw inputs read" }),
        ]),
        el("h1", { className: "dl-title", text: meta.heading }),
        el("p", { className: "dl-subtitle", text: meta.subtext }),
        el("div", { style: { marginTop: "12px" } }, [
          el("div", {
            className: "dl-progress-track",
            role: "progressbar",
            "aria-valuemin": "0",
            "aria-valuemax": "100",
            "aria-valuenow": String(pct),
          }, [el("div", { className: "dl-progress-fill", style: { width: `${pct}%` } })]),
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

  /* --------------------------------------------------------------------------
   * 3. MASKED PREVIEW (review detected/masked private info before sending)
   * ------------------------------------------------------------------------ */
  function renderMaskedPreview(state, actions) {
    const t = getStrings(state.locale);
    const preview = state.preview;
    if (!preview) {
      return [
        el("section", { className: "dl-card" }, [
          el("p", { className: "dl-subtitle", text: "No preview data loaded." }),
        ]),
      ];
    }

    const maskedCount = preview.fields.filter((f) => f.enabled).length;
    const totalCount = preview.fields.length;

    return [
      renderFlowBar(1),
      el("section", { className: "dl-card" }, [
        el("div", { className: "dl-badge-row", style: { marginBottom: "8px" } }, [
          el("span", {
            className: "dl-badge dl-badge-ok",
            text: `✓ ${maskedCount}/${totalCount} masked`,
          }),
          el("span", { className: "dl-meta-inline", text: "Review before sending" }),
        ]),
        el("h1", { className: "dl-title", text: "Preview what leaves your browser" }),
        el("p", {
          className: "dl-subtitle",
          text: "Sensitive values stay masked locally. Check the crop below before approving Deep Scan.",
        }),

        // The real painted-over picture when the adapter gives one; the drawn sample otherwise
        ((picture) =>
          el("div", { style: { marginTop: "10px" } }, [
          el("div", {
            className: `dl-crop-frame${picture ? " has-image" : ""}`,
            role: "img",
            "aria-label": picture
              ? `The page with ${maskedCount} private regions painted over`
              : `Simulated redacted checkout crop with ${maskedCount} private regions covered`,
          }, [
            picture ? el("img", { className: "dl-crop-image", src: picture, alt: "" }) : el("div", { className: "dl-crop-bg" }, [
              el("div", { className: "dl-crop-header-bar" }, [
                el("span", { text: "demo-checkout.local" }),
                el("span", { text: "Due: ₹1,447" }),
              ]),
              el("div", { className: "dl-crop-line", text: "Plan ₹999 · Fee ₹49 · Protection ₹399/yr" }),
              el("div", { className: "dl-crop-line", text: "Contact & shipping area (redacted)" }),
              el("div", { className: "dl-crop-line", text: "Payment / UPI input area (excluded)" }),
              el("div", { className: "dl-crop-line", text: "Optional note / Member ID" }),
            ]),
            ...preview.fields.map((field) =>
              el("div", {
                className: `dl-crop-mask-box${field.enabled ? "" : " is-unmasked"}`,
                title: field.enabled
                  ? `${field.label} masked as ${field.maskedToken}`
                  : `${field.label} currently visible (not masked)`,
                style: {
                  left: `${field.boxPercent.x}%`,
                  top: `${field.boxPercent.y}%`,
                  width: `${field.boxPercent.w}%`,
                  height: `${field.boxPercent.h}%`,
                },
                // On the real picture the boxes are field-sized: the token would overflow, so it is a tooltip.
                text: picture ? "" : field.enabled ? field.maskedToken : field.label,
              }),
            ),
          ]),
          el("div", {
            className: "dl-subtitle",
            style: { marginTop: "6px", fontSize: "11.5px" },
            text: preview.summary.cropMeta,
          }),
        ]))(preview.summary.imageDataUrl),
      ]),

      el("section", { className: "dl-card" }, [
        el("p", { className: "dl-section-label", text: "Detected private fields" }),
        el(
          "div",
          null,
          preview.fields.map((field) =>
            el("div", { className: "dl-mask-row" }, [
              el("div", { style: { minWidth: 0 } }, [
                el("div", { className: "dl-mask-label", text: field.label }),
                el("div", {
                  className: field.enabled ? "dl-mask-token" : "dl-subtitle",
                  text: field.enabled ? field.maskedToken : `Visible: ${field.rawSample}`,
                }),
              ]),
              field.optional
                ? el("label", { className: "dl-toggle-label" }, [
                    el("input", {
                      type: "checkbox",
                      checked: field.enabled,
                      "aria-label": `Mask ${field.label}`,
                      onchange: (e) => actions.toggleOptionalMask(field.id, e.target.checked),
                    }),
                    el("span", { text: "Mask" }),
                  ])
                : el("span", { className: "dl-badge dl-badge-neutral", text: "Locked" }),
            ]),
          ),
        ),
      ]),

      el("section", { className: "dl-card dl-card-muted" }, [
        el("details", { className: "dl-details dl-facts-details", open: preview.summary.keptVisible.length <= 3 }, [
          el("summary", { className: "dl-facts-summary" }, [
            el("span", {
              className: "dl-section-label",
              style: { margin: "0" },
              text: `Included allowlisted facts (${preview.summary.keptVisible.length})`,
            }),
            el("span", { className: "dl-facts-chevron", "aria-hidden": "true", text: "▸" }),
          ]),
          el("div", { className: "dl-details-body" }, [
            el(
              "div",
              { className: "dl-chip-list" },
              preview.summary.keptVisible.map((item) =>
                el("span", { className: "dl-chip", text: item }),
              ),
            ),
            el("p", {
              className: "dl-subtitle",
              style: { marginTop: "6px", fontSize: "11.5px" },
              text: preview.summary.apiDisclosure,
            }),
          ]),
        ]),
      ]),

      el("div", { className: "dl-actions dl-actions-sticky" }, [
        el("button", {
          type: "button",
          className: "dl-btn dl-btn-primary",
          text: t.sendRedactedBtn,
          onclick: () => actions.approveDeepScan(),
        }),
        el("div", { className: "dl-actions-row" }, [
          el("button", {
            type: "button",
            className: "dl-btn dl-btn-secondary",
            text: t.stayLocalBtn,
            onclick: () => actions.runLocalOnly(),
          }),
          el("button", {
            type: "button",
            className: "dl-btn dl-btn-ghost",
            text: t.cancelBtn,
            onclick: () => actions.goToScreen("start"),
          }),
        ]),
      ]),
    ];
  }

  /* --------------------------------------------------------------------------
   * 4. RESULTS (main findings output view after processing)
   * ------------------------------------------------------------------------ */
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

    return [
      renderFlowBar(2),
      // Summary money card
      el("section", { className: "dl-card" }, [
        el("div", { className: "dl-badge-row", style: { marginBottom: "6px" } }, [
          el("span", {
            className: isLocalOnly ? "dl-badge dl-badge-neutral" : "dl-badge dl-badge-info",
            text: isLocalOnly ? "Local rules only" : `Deep Scan · ${res.model_label || "mock"}`,
          }),
          el("span", {
            className: "dl-meta-inline",
            text: `${res.findings.length} ${res.findings.length === 1 ? "note" : "notes"}`,
          }),
        ]),
        el("h1", { className: "dl-title", text: "Offer & checkout review" }),
        money
          ? el("div", { className: "dl-money-grid" }, [
              el("div", { className: "dl-money-cell" }, [
                el("div", { className: "dl-money-k", text: "Due today (observed)" }),
                el("div", { className: "dl-money-v", text: formatINR(money.due_now_paise) }),
                money.remaining_fee_paise !== null && money.remaining_fee_paise !== undefined
                  ? el("div", { className: "dl-money-note", text: `Incl. ${formatINR(money.remaining_fee_paise)} fee` })
                  : null,
                // What the same basket costs next year with the add-on still on it.
                money.renewal_with_extra && money.due_now_paise !== money.estimated_without_extra_paise
                  ? el("div", { className: "dl-money-note", text: `Then ${formatINR(money.renewal_with_extra.amount_paise)}/yr with the add-on` })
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
                  text: money.renewal_without_extra
                    ? `Then ${formatINR(money.renewal_without_extra.amount_paise)}/yr`
                    : "Pending your choice",
                }),
              ]),
            ])
          : null,
        // Comparing totals is for a checkout that went through the checking service: a sale page has
        // no bill, and local-only promised to send nothing.
        res.mode !== "local-only" && (state.isMock || money?.status === "verified") && (!res.page_facts || res.page_facts.page_type !== "sale")
          ? el("div", { style: { marginTop: "10px" } }, [
              el("p", {
                className: "dl-subtitle",
                style: { marginBottom: "6px", fontSize: "12px" },
                text: "Changed an option on the page? Tap below to check the real new total.",
              }),
              el("div", { className: "dl-actions-row" }, [
                el("button", {
                  type: "button",
                  className: "dl-btn dl-btn-primary dl-btn-sm",
                  style: { flex: "1 1 160px" },
                  text: t.compareBtn,
                  onclick: () => actions.openBeforeAfter("checkout", "standard"),
                }),
              ]),
            ])
          : null,
      ]),

      // Compact expandable finding cards (one per economic event)
      ...res.findings.map((f) => {
        const badge = assessmentBadge(f.assessment);
        const localized =
          f.message_key && t.findingMessages && t.findingMessages[f.message_key]
            ? t.findingMessages[f.message_key]
            : null;
        // Live adapters write real amounts into each sentence; the draft translations hold sample rupees.
        const summaryText = state.isMock && state.locale !== "en-IN" && localized ? localized : f.summary;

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
              el("blockquote", { className: "dl-quote", text: `"${f.observed_quote}"` }),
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

      // Limitations card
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
        el("div", { className: "dl-actions-row", style: { marginTop: "10px" } }, [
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

  /* --------------------------------------------------------------------------
   * 5. BEFORE AND AFTER (toggleable & side-by-side comparison)
   * ------------------------------------------------------------------------ */
  function renderBeforeAfter(state, actions) {
    const t = getStrings(state.locale);
    const mode = state.compareMode || "checkout"; // "checkout" | "redaction"
    const layout = state.compareLayout || "split"; // "split" | "toggle"
    const side = state.compareSide || "after"; // "before" | "after"
    const variant = state.compareVariant || "standard"; // "standard" | "coupled"

    const controlsCard = el("section", { className: "dl-card" }, [
      el("h1", { className: "dl-title", text: "Before & After" }),
      el("p", {
        className: "dl-subtitle",
        text:
          mode === "checkout"
            ? "Compare checkout totals after your own selection. DarkLens never clicks for you."
            : "Compare raw sample page text against the sanitized payload sent to POST /analyze.",
      }),

      // Mode switch: Checkout vs Redaction
      el("div", { className: "dl-segmented", style: { marginTop: "10px" }, role: "group", "aria-label": "Comparison type" }, [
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
      ]),

      // Layout switch: Side-by-side vs Toggle
      el("div", { className: "dl-segmented", style: { marginTop: "8px" }, role: "group", "aria-label": "Comparison layout" }, [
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
      ]),
    ]);

    if (mode === "redaction") {
      const diff = state.redactionDiff;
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
        controlsCard,
        bodyCard,
        el("div", { className: "dl-actions-row" }, [
          el("button", {
            type: "button",
            className: "dl-btn dl-btn-secondary",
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

    // Checkout recheck comparison mode
    const cmp = state.comparison;
    const renderColumn = (col, isAfter) =>
      el("div", { className: `dl-compare-col${isAfter ? " is-after" : ""}` }, [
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
        el("div", {
          className: "dl-subtitle",
          style: { marginTop: "6px", fontSize: "11.5px" },
          text: col.renewal_paise == null ? "Renewal unverified" : `Renewal: ${formatINR(col.renewal_paise)}/yr`,
        }),
      ]);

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
      cmp.observed_reduction_paise && cmp.predicted_reduction_paise > 0
        ? el("p", {
            className: "dl-subtitle",
            style: { marginTop: "4px", fontWeight: "600", color: "var(--dl-warn-text)" },
            text: `Predicted ${formatINR(cmp.predicted_reduction_paise)} → Observed ${formatINR(cmp.observed_reduction_paise)}.`,
          })
        : null,
      el("p", {
        className: "dl-subtitle",
        style: { marginTop: "6px", fontSize: "12px" },
        text: cmp.three_year_note,
      }),
    ]);

    // Sample scenario toggles belong strictly to mock/preview mode, never live checkouts.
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
            side === "before"
              ? renderColumn(cmp.before, false)
              : renderColumn(cmp.after, true),
          ])
        : el("div", { className: "dl-compare-split" }, [
            renderColumn(cmp.before, false),
            renderColumn(cmp.after, true),
          ]);

    return [
      renderFlowBar(3),
      controlsCard,
      // The two sample scenarios only exist for the mock adapters.
      state.isMock ? variantToggle : null,
      outcomeCard,
      diffBody,
      el("p", {
        className: "dl-subtitle",
        style: { fontSize: "11.5px", textAlign: "center" },
        text: cmp.caveat,
      }),
      el("div", { className: "dl-actions-row" }, [
        el("button", {
          type: "button",
          className: "dl-btn dl-btn-secondary",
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

  /* --------------------------------------------------------------------------
   * 6. NOTHING FOUND (clean / empty state with helpful next action)
   * ------------------------------------------------------------------------ */
  function renderNothingFound(state, actions) {
    const t = getStrings(state.locale);
    const empty = state.emptyResult;
    // With the live adapters the empty result says what happened: a Gemini that could not read the
    // page is not a clean bill of health, and incomplete/local/unscanned states never look "clear".
    const geminiFailed = Boolean(empty && empty.gemini === "failed");
    const money = empty && empty.money && empty.money.status === "verified" ? empty.money : null;
    const uncertain = Boolean(empty && empty.money && empty.money.status === "uncertain");
    const warning = uncertain || geminiFailed;
    const isLocalOnly = Boolean(empty && empty.mode === "local-only");
    const isUnscanned = Boolean(!empty || !empty.scan_id || empty.scan_id === "—");
    const isIncompleteSale = Boolean(
      empty &&
      empty.deadline_assessment === "INSUFFICIENT" &&
      (!empty.page_facts || empty.page_facts.page_type === "sale")
    );
    const incomplete = warning || isLocalOnly || isUnscanned || isIncompleteSale;
    const title = uncertain ? "Couldn’t verify the total" : geminiFailed ? "Couldn't check the wording on this page" : t.nothingTitle;
    // The sentence about the countdown says more on a sale page than the one about the picture.
    const limitations = ((empty && empty.limitations) || []).filter(
      (line) => typeof line === "string" && !/^[a-z0-9_]+$/.test(line.trim())
    );
    const detailNote = geminiFailed ? limitations[0] || null : limitations[limitations.length - 1] || null;
    const scopeNote =
      t.nothingBody ||
      "No flags were found in the visible page items checked. This cannot verify merchant trustworthiness, stock, or order fulfilment.";
    const totals = money && money.due_now_paise !== null && money.estimated_without_extra_paise !== null
      ? `Totals checked: ${formatINR(money.due_now_paise)} today, ${formatINR(money.estimated_without_extra_paise)} without the extras.`
      : null;

    const statusBadge = !incomplete
      ? { cls: "dl-badge dl-badge-ok", text: "✓ Checked · No flags found" }
      : warning
        ? { cls: "dl-badge dl-badge-warn", text: geminiFailed ? "! Wording check unavailable" : "! Total unverified" }
        : { cls: "dl-badge dl-badge-neutral", text: "i Partial / first check" };

    return [
      el("section", { className: incomplete ? "dl-card" : "dl-card dl-card-positive" }, [
        el("div", { className: "dl-state-hero" }, [
          el("span", {
            className: warning ? "dl-state-icon is-warn" : incomplete ? "dl-state-icon" : "dl-state-icon is-ok",
            "aria-hidden": "true",
            text: warning ? "!" : incomplete ? "i" : "✓",
          }),
          el("div", { style: { minWidth: 0 } }, [
            el("div", { className: "dl-badge-row", style: { marginBottom: "6px" } }, [
              el("span", { className: statusBadge.cls, text: statusBadge.text }),
            ]),
            el("h1", { className: "dl-title", text: title }),
            detailNote ? el("p", { className: "dl-subtitle", text: detailNote }) : null,
            detailNote !== scopeNote
              ? el("p", {
                  className: "dl-subtitle",
                  style: detailNote ? { marginTop: "4px", fontSize: "12px" } : null,
                  text: scopeNote,
                })
              : null,
            money && !state.isMock ? el("button", {
              type:"button", className:"dl-btn dl-btn-primary", style:{ marginTop: "10px" }, text:"Compare Before & After",
              onclick:()=>actions.openBeforeAfter("checkout","standard")
            }) : null,
            totals ? el("p", { className: "dl-subtitle", style: { marginTop: "8px", fontWeight: "600", color: "var(--dl-text)" }, text: totals }) : null,
          ]),
        ]),
        empty
          ? el("div", { className: "dl-context-box", style: { marginTop: "10px", background: "var(--dl-surface)" } }, [
              el("span", { className: "dl-context-host", text: empty.siteLabel }),
              el("span", { className: "dl-subtitle", text: empty.pageTitle }),
            ])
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

  /* --------------------------------------------------------------------------
   * 7. ERRORS (permission, network/backend unreachable, unexpected failure)
   * ------------------------------------------------------------------------ */
  function renderErrors(state, actions) {
    const err = state.error;
    const activeKind = state.errorKind || ERROR_KINDS.NETWORK;
    const isWarn = activeKind === ERROR_KINDS.NETWORK;
    const nextStepTip =
      err && err.code === "TAB_ACCESS_DENIED"
        ? "Click the DarkLens icon in Chrome's toolbar once on this tab, then tap Try again."
        : err && err.code === "NOTHING_TO_CHECK"
          ? "Open a product page or checkout screen, or go Back to Start and tap Check deal locally."
          : null;

    return [
      // Quick selector for previewing all 3 required error variants inline (mock/preview mode only)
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
        ? el("section", { className: `dl-card ${isWarn ? "dl-card-warn" : "dl-card-danger"}`, role: "alert" }, [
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
                el("p", { className: "dl-subtitle", style: { color: "var(--dl-text)" }, text: err.message }),
              ]),
            ]),
          ])
        : null,

      nextStepTip
        ? el("section", { className: "dl-card dl-card-muted dl-tip-card" }, [
            el("p", { className: "dl-section-label", text: "Next step" }),
            el("p", {
              className: "dl-subtitle",
              style: { color: "var(--dl-ink)", fontWeight: "500" },
              text: nextStepTip,
            }),
          ])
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
                el("div", { className: "dl-subtitle", style: { fontSize: "11.5px" }, text: err.meta.detail }),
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
              el("button", {
                type: "button",
                className: "dl-btn dl-btn-ghost",
                text: "Copy error ID",
                onclick: () => actions.copyText(`${err.code}:${err.meta.scan_id}:r${err.meta.revision}`),
              }),
            ]),
          ])
        : null,
    ];
  }

  global.DarkLensScreens = Object.freeze({
    start: renderStart,
    loading: renderLoading,
    "masked-preview": renderMaskedPreview,
    results: renderResults,
    "before-after": renderBeforeAfter,
    "nothing-found": renderNothingFound,
    errors: renderErrors,
  });
})(window);
