/**
 * DarkLens UI Screen — 3. Masked Preview (review detected/masked private info before sending)
 */
(function (global) {
  "use strict";

  const { el, renderFlowBar } = global.DarkLensHelpers;
  const { getStrings } = global.DarkLensI18n;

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
    const picture = preview.summary.imageDataUrl;
    const isSale = preview.summary.pageType === "sale";

    if (isSale) {
      return [
        renderFlowBar(1),
        el("section", { className: "dl-card" }, [
          el("div", { className: "dl-badge-row", style: { marginBottom: "8px" } }, [
            el("span", {
              className: "dl-badge dl-badge-ok",
              text: "✓ No screenshot · No page text",
            }),
            el("span", { className: "dl-meta-inline", text: "Choose offline or backend" }),
          ]),
          el("h1", { className: "dl-title", text: "Review before checking countdown" }),
          el("p", {
            className: "dl-subtitle",
            text: "Countdown verification runs 100% locally on this device. Nothing is sent unless you choose the backend check.",
          }),
          el("div", {
            className: "dl-subtitle",
            style: { marginTop: "8px", fontSize: "11px" },
            text: preview.summary.cropMeta,
          }),
        ]),

        el("section", { className: "dl-card dl-card-muted" }, [
          el("p", { className: "dl-section-label", text: "Included allowlisted facts" }),
          el(
            "div",
            { className: "dl-chip-list" },
            (preview.summary.keptVisible || []).map((item) =>
              el("span", { className: "dl-chip", text: item }),
            ),
          ),
          el("p", {
            className: "dl-subtitle",
            style: { marginTop: "8px", fontSize: "11px" },
            text: preview.summary.apiDisclosure,
          }),
        ]),

        el("div", { className: "dl-actions" }, [
          el("button", {
            type: "button",
            className: "dl-btn dl-btn-primary",
            text: t.verifyLocallyBtn || "Verify locally (offline)",
            onclick: () => actions.runLocalOnly(),
          }),
          el("div", { className: "dl-actions-row" }, [
            el("button", {
              type: "button",
              className: "dl-btn dl-btn-secondary",
              text: t.sendCountdownBtn || "Send countdown check",
              onclick: () => actions.approveDeepScan(),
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

        el("div", { style: { marginTop: "10px" } }, [
          el(
            "div",
            {
              className: `dl-crop-frame${picture ? " has-image" : ""}`,
              role: "img",
              "aria-label": picture
                ? `The page with ${maskedCount} private regions painted over`
                : `Simulated redacted checkout crop with ${maskedCount} private regions covered`,
            },
            [
              picture
                ? el("img", { className: "dl-crop-image", src: picture, alt: "" })
                : el("div", { className: "dl-crop-bg" }, [
                    el("div", { className: "dl-crop-header-bar" }, [
                      el("span", { text: "demo-checkout.local" }),
                      el("span", { text: "Due: ₹1,447" }),
                    ]),
                    el("div", {
                      className: "dl-crop-line",
                      text: "Plan ₹999 · Fee ₹49 · Protection ₹399/yr",
                    }),
                    el("div", {
                      className: "dl-crop-line",
                      text: "Contact & shipping area (redacted)",
                    }),
                    el("div", {
                      className: "dl-crop-line",
                      text: "Payment / UPI input area (excluded)",
                    }),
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
                  text: picture ? "" : field.enabled ? field.maskedToken : field.label,
                }),
              ),
            ],
          ),
          el("div", {
            className: "dl-subtitle",
            style: { marginTop: "6px", fontSize: "11px" },
            text: preview.summary.cropMeta,
          }),
        ]),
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
        el("p", { className: "dl-section-label", text: "Included allowlisted facts" }),
        el(
          "div",
          { className: "dl-chip-list" },
          preview.summary.keptVisible.map((item) => el("span", { className: "dl-chip", text: item })),
        ),
        el("p", {
          className: "dl-subtitle",
          style: { marginTop: "8px", fontSize: "11px" },
          text: preview.summary.apiDisclosure,
        }),
      ]),

      el("div", { className: "dl-actions" }, [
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

  global.DarkLensScreenParts = global.DarkLensScreenParts || {};
  global.DarkLensScreenParts["masked-preview"] = renderMaskedPreview;
})(typeof globalThis !== "undefined" ? globalThis : window);
