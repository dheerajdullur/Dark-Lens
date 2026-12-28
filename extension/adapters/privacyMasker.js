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
(function (/** @type {any} */ root) {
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

  const PERMANENT_CAPTURE_ERR_RE = /cannot access|permission|activeTab|not allowed|must be requested/i;
  const MAX_CAPTURE_ATTEMPTS = 6;
  const DRIFT_TOLERANCE_PX = 2;
  const SALE_DISCLOSURE =
    "Countdown checks can run 100% locally on this device. If you choose to send to the backend, only the price, countdown seconds, and timestamp are sent — never a screenshot or page text.";

  function decorateRegions(regions, switches) {
    return (regions || []).map((region, index) =>
      Object.assign({}, region, {
        id: "r" + index,
        visible: region.kind === "text" && switches.get("r" + index) === true
      })
    );
  }

  function sameViewport(a, b) {
    return Boolean(a && b && a.width === b.width && a.height === b.height);
  }

  function regionsMatch(before, after) {
    if (!before || !after || !sameViewport(before.viewport, after.viewport)) {
      return false;
    }
    const a = before.regions || [];
    const b = after.regions || [];
    if (a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i++) {
      if (
        a[i].kind !== b[i].kind ||
        Math.abs(a[i].x - b[i].x) > DRIFT_TOLERANCE_PX ||
        Math.abs(a[i].y - b[i].y) > DRIFT_TOLERANCE_PX ||
        Math.abs(a[i].width - b[i].width) > DRIFT_TOLERANCE_PX ||
        Math.abs(a[i].height - b[i].height) > DRIFT_TOLERANCE_PX
      ) {
        return false;
      }
    }
    return true;
  }

  /* If layout still jittered slightly on the final retry within the same viewport, cover the
   * conservative union of pre- and post-capture PII rectangles (forcing shifted regions masked)
   * so neither position can leak pixels. */
  function mergeConservativeRegions(beforeRegions, afterRegions, switches) {
    const before = beforeRegions || [];
    const after = afterRegions || [];
    if (before.length === after.length) {
      return after.map((region, index) => {
        const prev = before[index];
        const drifted =
          prev.kind !== region.kind ||
          Math.abs(prev.x - region.x) > DRIFT_TOLERANCE_PX ||
          Math.abs(prev.y - region.y) > DRIFT_TOLERANCE_PX ||
          Math.abs(prev.width - region.width) > DRIFT_TOLERANCE_PX ||
          Math.abs(prev.height - region.height) > DRIFT_TOLERANCE_PX;
        const left = Math.min(prev.x, region.x);
        const top = Math.min(prev.y, region.y);
        const right = Math.max(prev.x + prev.width, region.x + region.width);
        const bottom = Math.max(prev.y + prev.height, region.y + region.height);
        return Object.assign({}, region, {
          id: "r" + index,
          x: left,
          y: top,
          width: Math.max(0, right - left),
          height: Math.max(0, bottom - top),
          visible: !drifted && region.kind === "text" && switches.get("r" + index) === true
        });
      });
    }
    // Region count changed on the final attempt: mask every pre- and post-capture region safely.
    const combined = before.concat(after);
    return combined.map((region, index) =>
      Object.assign({}, region, { id: "r" + index, visible: false })
    );
  }

  function create(session) {
    const { chrome } = session;

    function checkAborted(signal) {
      if (signal && signal.aborted) {
        throw abortError();
      }
    }

    /* Regions are measured immediately before AND revalidated immediately after each captureVisibleTab
     * attempt so layout shifts, scrolling, or retry delays never paint masks at stale coordinates. */
    async function capture(signal) {
      const tab = session.tab;
      if (!tab || !session.page) {
        throw new DarkLensError("TAB_ACCESS_DENIED", "There is no page to picture. Read the page first.");
      }
      const currentScanId = session.scan ? session.scan.scan_id : null;
      if (session.switchesScanId !== currentScanId) {
        session.switches.clear();
        session.switchesScanId = currentScanId;
      }
      session.maskedDataUrl = null;
      session.maskedCache = null;
      checkAborted(signal);
      // Chrome now and then refuses a picture of a window it is still painting ("cannot be captured"
      // while the window changes); a second ask a moment later succeeds. Permanent permission refusals
      // fail fast immediately without waiting through retries.
      let lastFailure = null;
      let lastDrift = false;
      for (let attempt = 0; attempt < MAX_CAPTURE_ATTEMPTS; attempt++) {
        checkAborted(signal);
        const before = await TabReader.measureRegions(chrome, tab.id);
        checkAborted(signal);
        let shot;
        try {
          shot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
        } catch (err) {
          lastFailure = err;
          const message = err && err.message ? String(err.message) : "";
          if (PERMANENT_CAPTURE_ERR_RE.test(message)) {
            break;
          }
          if (attempt + 1 < MAX_CAPTURE_ATTEMPTS) {
            await new Promise((resolve) => setTimeout(resolve, 500)); // Chrome allows two pictures a second
          }
          continue;
        }
        checkAborted(signal);
        const after = await TabReader.measureRegions(chrome, tab.id);
        checkAborted(signal);
        if (regionsMatch(before, after)) {
          session.regions = decorateRegions(after.regions, session.switches);
          session.viewport = after.viewport;
          session.capture = shot;
          session.maskedDataUrl = null;
          session.maskedCache = null;
          return session.capture;
        }
        lastDrift = true;
        if (attempt + 1 < MAX_CAPTURE_ATTEMPTS) {
          await new Promise((resolve) => setTimeout(resolve, 150));
          continue;
        }
        if (!sameViewport(before.viewport, after.viewport)) {
          session.capture = null;
          session.maskedDataUrl = null;
          session.maskedCache = null;
          session.lastError = new DarkLensError(
            "STALE_OR_INVALID_RESPONSE",
            "The page viewport changed while taking the screenshot; refusing to send a misaligned mask.",
            session.scan
          );
          throw session.lastError;
        }
        session.regions = mergeConservativeRegions(before.regions, after.regions, session.switches);
        session.viewport = after.viewport;
        session.capture = shot;
        session.maskedDataUrl = null;
        session.maskedCache = null;
        return session.capture;
      }
      if (lastDrift) {
        session.lastError = new DarkLensError(
          "STALE_OR_INVALID_RESPONSE",
          "The page layout kept moving while taking the screenshot; refusing to send a misaligned mask.",
          session.scan
        );
        throw session.lastError;
      }
      session.lastError = new DarkLensError("TAB_ACCESS_DENIED", "Chrome did not let DarkLens take the tab's picture. Click the DarkLens toolbar icon once to allow it." + (lastFailure && lastFailure.message ? " (" + lastFailure.message + ")" : ""));
      throw session.lastError;
    }

    async function maskedImage(signal) {
      if (!session.capture) {
        await capture(signal);
      }
      if (session.maskedDataUrl) {
        return session.maskedDataUrl;
      }
      const masked = await session.maskImpl(session.capture, session.regions, session.viewport);
      session.maskedDataUrl = masked;
      session.maskedCache = masked;
      return masked;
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
          x: (region.x / Math.max(viewport.width || 0, 1)) * 100,
          y: (region.y / Math.max(viewport.height || 0, 1)) * 100,
          w: (region.width / Math.max(viewport.width || 0, 1)) * 100,
          h: (region.height / Math.max(viewport.height || 0, 1)) * 100
        }
      };
    }


    async function buildMaskedPreview(options) {
      const signal = options && options.signal;
      checkAborted(signal);
      const page = session.page;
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
          cropMeta: sale
            ? "No screenshot captured on countdown pages · price, timer, and timestamp only"
            : "The visible page · " + width + " × " + height + " · painted over on this device",
          allowlistedControls: sale ? 0 : page.controls.length,
          excludedInputs: sale ? 0 : session.regions.filter((region) => region.kind !== "text").length,
          apiDisclosure: sale ? SALE_DISCLOSURE : DISCLOSURE,
          keptVisible: sale ? saleFacts(page) : keptVisible(page)
        }),
        fields: sale ? [] : session.regions.map((region) => fieldOf(region, viewport))
      };
    }

    function applyOptionalMasks(fields, fieldId, enabled) {
      session.switchesScanId = session.scan ? session.scan.scan_id : null;
      const field = (fields || []).find((own) => own.id === fieldId);
      if (field && field.optional) {
        const nextVisible = !enabled;
        const prevVisible = session.switches.get(fieldId) === true;
        session.switches.set(fieldId, nextVisible);
        session.regions = session.regions.map((region) => (region.id === fieldId ? Object.assign({}, region, { visible: nextVisible }) : region));
        if (prevVisible !== nextVisible) {
          session.maskedDataUrl = null;
          session.maskedCache = null;
        }
      }
      return (fields || []).map((own) => (own.id === fieldId && own.optional ? Object.assign({}, own, { enabled: Boolean(enabled) }) : own));
    }

    return { buildMaskedPreview, applyOptionalMasks };
  }

  /* Minimal facts on a sale page (never page text or screenshot). */
  function saleFacts(page) {
    const facts = [];
    if (page && page.price) {
      facts.push("Price: " + page.price);
    }
    if (page && typeof page.timer_seconds === "number" && page.timer_seconds > 0) {
      const P = root.DarkLensParse;
      facts.push("Countdown: " + (P && typeof P.formatDuration === "function" ? P.formatDuration(page.timer_seconds) : page.timer_seconds + " s"));
    } else if (page && page.has_timer) {
      facts.push("Countdown: 00:00 (ended)");
    }
    facts.push("No screenshot or page text");
    return facts;
  }

  /* The prices and labels that go with the picture: what the page says about money, and the countdown. */
  function keptVisible(page) {
    const ids = new Set(page.lines.map((line) => line.control_id));
    const kept = page.controls.filter((own) => ids.has(own.id) || own.id === page.total_control || own.id === page.timer_control);
    return kept.map((own) => own.text).filter(Boolean).slice(0, 8);
  }

  const api = { create, keptVisible, saleFacts, regionsMatch, mergeConservativeRegions };

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.DarkLensPrivacyMasker = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
