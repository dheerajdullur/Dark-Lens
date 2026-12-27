/* DarkLens pageReader adapter: reads what a shopper can see on the page.
 *
 *   getContext()                       Promise<{ isMock, siteLabel, pageTitle, stage, currency, locale,
 *                                       document_id, revision, offer_ref, scan_id, coverageNote }>
 *   readSnapshot({ signal })           reads the page, takes two readings of the countdown 4 s apart
 *                                       when there is one, and starts a new scan identity. Resolves to
 *                                       { scan_id, document_id, revision, offer_ref, stage, currency,
 *                                         controlsCount, excludedInputs }.
 *   getLoadingSteps("local" | "cloud") the loading screen's steps (not async)
 *   highlight(controlId)               extra: draws an outline around a control on the page
 *   clear()                            extra: removes the outlines
 *
 * Rejects with DarkLensError TAB_ACCESS_DENIED when Chrome does not let the extension read the tab,
 * and with an AbortError when the signal is aborted. */
(function (root) {
  "use strict";

  const TabReader = root.DarkLensTabReader;
  const { DarkLensError, abortError } = root.DarkLensErrors;

  // Print this small or this faint is a fact about the page, read on the device.
  const FAINT_PX = 9;
  const FAINT_CONTRAST = 3;
  // Claims about scarcity that a page cannot prove: noted, never called fake.
  const STOCK_CLAIM_RE =
    /\bonly\s+\d+\s+(?:items?|pieces?|left|remaining|in stock)\b|\b\d+\s+(?:people|others|shoppers|customers)\s+(?:are\s+)?(?:viewing|looking|browsing|bought\s+this)\b|\b(?:almost\s+gone|limited\s+stock|filling\s+up\s+fast|selling\s+fast)\b/i;

  function create(session) {
    const Base = root.DarkLensAdapterBase;
    const { chrome } = session;

    function contextFor(tab) {
      const url = tab && tab.url;
      const documentId = url ? Base.documentIdOf(url) : null;
      const pageType = session.page && documentId === Base.documentIdOf(session.page.url) ? session.page.page_type : null;
      return {
        isMock: false,
        siteLabel: url ? TabReader.label(url).split("/")[0] : "This tab",
        pageTitle: (tab && tab.title) || "—",
        stage: pageType ? Base.stageOf(pageType) : "NOT READ YET",
        currency: "INR",
        locale: "en-IN",
        document_id: documentId || "d-unknown",
        revision: (documentId && session.revisions.get(documentId)) || 0,
        offer_ref: documentId || "d-unknown",
        scan_id: session.scan && session.scan.document_id === documentId ? session.scan.scan_id : "—",
        coverageNote: "Desktop Chrome · Active tab only · INR"
      };
    }

    async function getContext() {
      session.tab = await Base.activeTab(session);
      return contextFor(session.tab);
    }

    function checkAborted(signal) {
      if (signal && signal.aborted) {
        throw abortError();
      }
    }

    /* What the error screen's technical reference says when Chrome keeps us out. */
    function denied(tab, what) {
      session.lastError = new DarkLensError("TAB_ACCESS_DENIED", what + " Click the DarkLens toolbar icon once on that tab" + (tab && tab.title ? " (" + tab.title + ")" : "") + ".", session.scan);
      return session.lastError;
    }

    /* Asks for origins now, while the button press still counts as a user gesture (Chrome stops
     * counting it after about 5 seconds, so nothing slow comes first). Resolves to what went
     * wrong when they were not given: refused, or Chrome would not ask. */
    async function askAccess(origins) {
      const answerYes = " Answer Yes when Chrome asks whether DarkLens may read the site.";
      try {
        return (await chrome.permissions.request({ origins })) ? null : "Chrome was not allowed to read " + origins.join(", ") + "." + answerYes;
      } catch (err) {
        return "Chrome did not ask for " + origins.join(", ") + ": " + (err && err.message ? err.message : err) + "." + answerYes;
      }
    }

    async function readSnapshot(options) {
      const signal = options && options.signal;
      checkAborted(signal);
      const tab = await Base.activeTab(session);
      if (!tab || !tab.id) {
        throw new DarkLensError("TAB_ACCESS_DENIED", "There is no page tab to read.");
      }
      session.tab = tab;
      session.frameId = null;
      if (!(await TabReader.reachable(chrome, tab.id))) {
        // Chrome keeps the extension out of the page itself. The one origin it may be asked for is
        // this page's; a page whose address Chrome hides (browser pages, the Web Store) has none.
        const own = TabReader.pattern(tab.url);
        const failure = own ? await askAccess([own]) : "Chrome did not let DarkLens read this tab.";
        if (failure) {
          throw denied(tab, failure);
        }
      }
      let page;
      let placed;
      try {
        page = await TabReader.read(chrome, tab.id);
        // No total on the page: the checkout may sit in a frame of another site, a cart widget say.
        // Read the page's visible frames until one shows a total.
        if (page.displayed_total === null) {
          placed = await TabReader.frames(chrome, tab.id);
          if (placed.unreached.length) {
            const failure = await askAccess(placed.unreached);
            if (failure) {
              throw denied(tab, failure);
            }
            placed = await TabReader.frames(chrome, tab.id);
          }
          for (const frame of placed.frames) {
            const inner = await TabReader.read(chrome, tab.id, frame.frameId).catch(() => null);
            if (inner && inner.displayed_total !== null) {
              page = inner;
              session.frameId = frame.frameId;
              break;
            }
          }
        }
      } catch (err) {
        if (err instanceof DarkLensError) {
          throw err;
        }
        throw denied(tab, "Chrome did not let DarkLens read this tab. (" + (err && err.message ? err.message : err) + ")");
      }
      session.page = page;
      session.capture = null;
      session.timerSamples = null;
      const scan = Base.beginScan(session, page.url);
      // No total and no countdown: nothing to look at, said plainly instead of sent.
      if (page.page_type === "none") {
        session.lastError = new DarkLensError("NOTHING_TO_CHECK", "No checkout total and no countdown on this page.", scan);
        throw session.lastError;
      }
      session.regions = page.private_regions.map((region, index) => Object.assign({}, region, { id: "r" + index }));

      // Two readings of the countdown, 4 seconds apart: a real one only goes down.
      if (page.timer_seconds > 0 || page.timer_control) {
        checkAborted(signal);
        session.timerSamples = await TabReader.timerSamples(chrome, tab.id, session.timerGapMs).catch(() => null);
        checkAborted(signal);
      }
      checkAborted(signal);
      return {
        scan_id: scan.scan_id,
        document_id: scan.document_id,
        revision: scan.revision,
        offer_ref: scan.offer_ref,
        stage: Base.stageOf(page.page_type),
        currency: "INR",
        controlsCount: page.controls.length,
        excludedInputs: page.private_regions.filter((region) => region.kind !== "text").length
      };
    }

    function getLoadingSteps(mode) {
      if (mode === "cloud") {
        return {
          heading: "Checking the page",
          subtext: "The painted-over picture and the page's visible text go to DarkLens's checking service. Gemini reads the wording; the totals are plain arithmetic.",
          steps: [
            { id: "send", label: "Send the painted-over picture", detail: "Private fields stay black. Nothing typed is ever read." },
            { id: "gemini", label: "Gemini reads the wording", detail: "Guilt trips and hidden choices need judgement, not rules" },
            { id: "verify", label: "Check the totals", detail: "Every rupee is added up; every finding must point at real text" }
          ]
        };
      }
      return {
        heading: "Reading this page on this device",
        subtext: "Nothing is sent. Prices, tick boxes and the countdown are read, and private fields are painted over.",
        steps: [
          { id: "read", label: "Read prices, tick boxes and text", detail: "What someone typed into a field is never read" },
          { id: "timer", label: "Watch the countdown for 4 seconds", detail: "A real countdown only goes down" },
          { id: "mask", label: "Paint over private fields", detail: "Done here, before anything could be sent" }
        ]
      };
    }

    return {
      getContext,
      readSnapshot,
      getLoadingSteps,
      highlight(controlId) {
        return session.tab ? TabReader.outline(chrome, session.tab.id, [controlId], controlId, session.frameId) : null;
      },
      clear() {
        return session.tab ? TabReader.clear(chrome, session.tab.id, session.frameId) : null;
      }
    };
  }

  /* What the device itself can see: a ticked optional box, a charge in small or faint print, a stock
   * claim, and a countdown that went up between two readings. No rupee sums, no end-time verdict:
   * those are the backend's. */
  function localFindings(page, timerSamples) {
    const findings = [];
    const control = (id) => page.controls.find((own) => own.id === id) || null;
    for (const line of page.lines) {
      const own = control(line.control_id);
      if (!own) {
        continue;
      }
      if (line.optional && own.checked === true) {
        findings.push({ type: "basket_sneaking", control_id: own.id, quote: own.text.slice(0, 80), explanation: "Already ticked for you." });
      } else if (!line.optional && ((own.font_px && own.font_px <= FAINT_PX) || (own.contrast && own.contrast < FAINT_CONTRAST))) {
        findings.push({ type: "drip_pricing", control_id: own.id, quote: own.text, explanation: "A charge in small or faint print (" + own.font_px + " px, contrast " + own.contrast + ")." });
      }
    }
    for (const own of page.controls) {
      const claim = own.text.match(STOCK_CLAIM_RE);
      if (claim) {
        findings.push({ type: "stock_claim", control_id: own.id, quote: claim[0], explanation: "A stock claim like this cannot be checked from the page. It is noted, not called false." });
      }
    }
    if (Array.isArray(timerSamples) && timerSamples.length === 2) {
      const [first, second] = timerSamples.map((sample) => (sample && sample.timer ? sample.timer.seconds : null));
      if (Number.isInteger(first) && Number.isInteger(second) && second > first + 2) {
        findings.push({
          type: "false_urgency",
          control_id: page.timer_control,
          quote: root.DarkLensParse.formatDuration(first) + " went up to " + root.DarkLensParse.formatDuration(second) + " within seconds",
          explanation: "The countdown went up while the page was watched."
        });
      }
    }
    return findings;
  }

  const api = { create, localFindings, STOCK_CLAIM_RE };

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.DarkLensPageReader = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
