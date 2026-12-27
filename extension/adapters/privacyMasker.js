/* DarkLens privacyMasker adapter: takes the tab's picture and paints over every private region
 * before anything leaves the browser.
 *
 *   buildMaskedPreview({ signal })   Promise<{ summary, fields }>
 *       summary: { scan_id, document_id, revision, offer_ref, imageDataUrl, cropMeta,
 *                  allowlistedControls, excludedInputs, apiDisclosure, keptVisible }
 *                 imageDataUrl is the real painted-over picture for the panel to draw.
 *       fields:  [{ id, label, category, rawSample, maskedToken, optional, enabled, boxPercent }]
 *                 rawSample never holds what anyone typed: inputs say "not read", text says
 *                 "(on the page)". optional is true only for text regions.
 *   applyOptionalMasks(fields, fieldId, enabled)   the panel's switch, remembered here because the
 *                 panel never passes the switches to analyze(). Input fields are never switched.
 *
 * The raw picture stays in the adapter. Rejects with TAB_ACCESS_DENIED when Chrome does not allow
 * the capture, and with an AbortError when the signal is aborted. */
(function (root) {
  "use strict";

  const TabReader = root.DarkLensTabReader;
  const Mask = root.DarkLensMask;
  const { DarkLensError, abortError } = root.DarkLensErrors;

  const CATEGORY = {
    email: "Contact",
    upi: "Payment",
    code: "Payment",
    phone: "Contact",
    card: "Payment",
    aadhaar: "Identity",
    pan: "Identity",
    gstin: "Identity",
    address: "Location"
  };
  const INPUT_CATEGORY = { email: "Contact", tel: "Contact", password: "Payment", number: "Payment", text: "Form input" };
  const DISCLOSURE =
    "Sent only when you press Send: this painted-over picture and visible page text. Typed fields and frames stay black; plain-text names or street addresses on a page may remain visible. Stay local to send nothing.";

  function create(session) {
    const { chrome } = session;

    function checkAborted(signal) {
      if (signal && signal.aborted) {
        throw abortError();
      }
    }

    /* Regions as the page lies now, measured just before the picture is taken so the two agree. */
    async function capture(signal) {
      const tab = session.tab;
      if (!tab || !session.page) {
        throw new DarkLensError("TAB_ACCESS_DENIED", "There is no page to picture. Read the page first.");
      }
      const measured = await TabReader.measureRegions(chrome, tab.id, session.frameId);
      session.regions = measured.regions.map((region, index) =>
        Object.assign({}, region, { id: "r" + index, visible: region.kind === "text" && session.switches.get("r" + index) === true })
      );
      session.viewport = measured.viewport;
      checkAborted(signal);
      // Chrome now and then refuses a picture of a window it is still painting ("cannot be captured"
      // while the window changes); a second ask a moment later succeeds. A real refusal repeats.
      let lastFailure = null;
      for (let attempt = 0; attempt < 10; attempt++) {
        checkAborted(signal);
        try {
          session.capture = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
          return session.capture;
        } catch (err) {
          lastFailure = err;
          await new Promise((resolve) => setTimeout(resolve, 500)); // Chrome allows two pictures a second
        }
      }
      session.lastError = new DarkLensError("TAB_ACCESS_DENIED", "Chrome did not let DarkLens take the tab's picture. Click the DarkLens toolbar icon once to allow it." + (lastFailure && lastFailure.message ? " (" + lastFailure.message + ")" : ""));
      throw session.lastError;
    }

    async function maskedImage(signal) {
      if (!session.capture) {
        await capture(signal);
      }
      return session.maskImpl(session.capture, session.regions, session.viewport);
    }

    function fieldOf(region, viewport) {
      const text = region.kind === "text";
      const shown = Mask.isShown(region);
      const inputType = region.inputType || "text";
      return {
        id: region.id,
        label: region.label,
        category: text ? CATEGORY[region.pattern] || "Personal" : INPUT_CATEGORY[inputType] || "Form input",
        rawSample: text ? "(on the page)" : "not read",
        maskedToken: text ? "[REDACTED_" + String(region.pattern || "text").toUpperCase() + "]" : "[EXCLUDED_INPUT]",
        optional: text,
        enabled: !shown,
        boxPercent: {
          x: (region.x / viewport.width) * 100,
          y: (region.y / viewport.height) * 100,
          w: (region.width / viewport.width) * 100,
          h: (region.height / viewport.height) * 100
        }
      };
    }


    async function buildMaskedPreview(options) {
      const signal = options && options.signal;
      checkAborted(signal);
      const page = session.page;
      // A sale page sends no picture, so none is taken.
      // A sale page sends no picture, so none is taken and nothing is measured.
      const sale = Boolean(page && page.page_type === "sale");
      const image = sale ? null : await maskedImage(signal);
      const viewport = session.viewport || { width: 0, height: 0 };
      const width = viewport.width;
      const height = viewport.height;
      return {
        summary: Object.assign({}, session.scan || {}, {
          imageDataUrl: image,
          pageType: page ? page.page_type : null,
          cropMeta: "The visible page · " + width + " × " + height + " · painted over on this device",
          allowlistedControls: page.controls.length,
          excludedInputs: session.regions.filter((region) => region.kind !== "text").length,
          apiDisclosure: DISCLOSURE,
          keptVisible: keptVisible(page)
        }),
        fields: sale ? [] : session.regions.map((region) => fieldOf(region, viewport))
      };
    }

    function applyOptionalMasks(fields, fieldId, enabled) {
      const field = (fields || []).find((own) => own.id === fieldId);
      if (field && field.optional) {
        session.switches.set(fieldId, !enabled);
        session.regions = session.regions.map((region) => (region.id === fieldId ? Object.assign({}, region, { visible: !enabled }) : region));
      }
      return (fields || []).map((own) => (own.id === fieldId && own.optional ? Object.assign({}, own, { enabled: Boolean(enabled) }) : own));
    }

    return { buildMaskedPreview, applyOptionalMasks };
  }

  /* The prices and labels that go with the picture: what the page says about money, and the countdown. */
  function keptVisible(page) {
    const ids = new Set(page.lines.map((line) => line.control_id));
    const kept = page.controls.filter((own) => ids.has(own.id) || own.id === page.total_control || own.id === page.timer_control);
    return kept.map((own) => own.text).filter(Boolean).slice(0, 8);
  }

  const api = { create, keptVisible };

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.DarkLensPrivacyMasker = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
