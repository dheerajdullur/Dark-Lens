/**
 * DarkLens Interactive Split-Pane Demo Sandbox — Chrome, Iframe Wiring & Adapter Boot
 *
 * Manages sandbox shop switching, responsive width controls, same-origin iframe
 * script injection, file:// guard banner, and DarkLensInterfaces adapter wiring.
 * Pure verification math and masked schematic rendering live in demo-sandbox-engine.js.
 */
(function (global) {
  "use strict";

  const P = global.DarkLensParse;
  const Payload = global.DarkLensPayload;
  const Engine = global.DarkLensSandboxEngine;
  const { ASSESSMENT, ERROR_KINDS, SCHEMA_VERSION } = global.DarkLensTypes;
  const { assertAdapterContract } = global.DarkLensInterfaces;
  const { el } = global.DarkLensHelpers;

  const SHOPS = Object.freeze([
    {
      id: "checkout",
      label: "KoraClub Checkout",
      path: "./demo/checkout.html",
      displayUrl: "demo/checkout.html",
      hint: "Scan, inspect masked inputs, then untick Protect+ and click Compare Before & After.",
    },
    {
      id: "checkout-bundle",
      label: "KoraClub Bundle (−₹51)",
      path: "./demo/checkout-bundle.html",
      displayUrl: "demo/checkout-bundle.html",
      hint: "Unticking Protect+ drops a ₹51 bundle discount (₹1,447 → ₹1,099, net −₹348).",
    },
    {
      id: "checkout-honest",
      label: "Tarang Books (Clean)",
      path: "./demo/checkout-honest.html",
      displayUrl: "demo/checkout-honest.html",
      hint: "One-time purchase control page with unticked gift wrap and no dark patterns.",
    },
    {
      id: "sale-a",
      label: "Sale A (Honest Timer)",
      path: "./demo/sale-a.html",
      displayUrl: "demo/sale-a.html",
      hint: "Scan once, click Skip 6 minutes + Reload shop, then scan again — end time holds.",
    },
    {
      id: "sale-b",
      label: "Sale B (Resetting Timer)",
      path: "./demo/sale-b.html",
      displayUrl: "demo/sale-b.html",
      hint: "Scan once, click Skip 6 minutes + Reload shop, then scan again — deadline shifts +6 min.",
    },
  ]);

  const WIDTH_PRESETS = Object.freeze([320, 360, 380, 420]);
  const FILE_PROTOCOL_WARNING =
    "Run npm run preview (or python -m http.server 8081) and open http://localhost:8081/demo-sandbox.html — browsers block file:// iframe inspection.";

  const CORE_SCRIPT_URLS = [
    new URL("./extension/core/parse.js", window.location.href).href,
    new URL("./extension/core/domWalk.js", window.location.href).href,
    new URL("./extension/core/piiRegions.js", window.location.href).href,
    new URL("./extension/core/highlight.js", window.location.href).href,
    new URL("./extension/core/extract.js", window.location.href).href,
  ];

  function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal && signal.aborted) {
        reject(Object.assign(new Error("Cancelled"), { name: "AbortError" }));
        return;
      }
      const timer = setTimeout(resolve, ms);
      if (signal) {
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(Object.assign(new Error("Cancelled"), { name: "AbortError" }));
          },
          { once: true },
        );
      }
    });
  }

  function injectScript(doc, src) {
    return new Promise((resolve, reject) => {
      const script = doc.createElement("script");
      script.src = src;
      script.async = false;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error(`Failed to load ${src}`));
      (doc.head || doc.documentElement).appendChild(script);
    });
  }

  function createSandboxAdapters(iframe, onOriginBlocked) {
    const session = {
      page: null,
      regions: [],
      viewport: { width: 800, height: 600 },
      switches: new Map(),
      scanCounter: 0,
      revisions: new Map(),
      scan: null,
      lastResult: null,
      lastScan: null,
      lastError: null,
      injectPromise: null,
    };

    const storageKey = (url) => "darklens:sandbox:prev:" + Payload.pageKey(url);

    function loadPrevious(url, page) {
      try {
        const raw = sessionStorage.getItem(storageKey(url));
        if (!raw) return null;
        return Payload.previousScan(JSON.parse(raw), { timeMs: page.time_ms, realNow: Date.now() });
      } catch (_) {
        return null;
      }
    }

    function savePrevious(url, page, scanId) {
      try {
        const request = Payload.build(page, { previous: null, useGemini: false, screenshot: null });
        sessionStorage.setItem(
          storageKey(url),
          JSON.stringify({ saved_at: Date.now(), request: Payload.recordOf(request, null, 0).request, scan_id: scanId }),
        );
      } catch (_) {
        // Ignore storage quota / sandbox restrictions
      }
    }

    async function ensureEngine() {
      let win;
      let doc;
      try {
        win = iframe.contentWindow;
        doc = iframe.contentDocument;
        if (!win || !doc || !doc.body) throw new Error("Demo store frame is still loading.");
        void win.location.href; // Touch href to surface file:// SecurityError cleanly
      } catch (_) {
        onOriginBlocked();
        const blocked = Object.assign(new Error(FILE_PROTOCOL_WARNING), {
          kind: ERROR_KINDS.PERMISSION,
          code: "TAB_ACCESS_DENIED",
        });
        session.lastError = blocked;
        throw blocked;
      }

      if (win.darklens && typeof win.darklens.describe === "function") return win.darklens;
      if (!session.injectPromise) {
        session.injectPromise = (async () => {
          for (const url of CORE_SCRIPT_URLS) await injectScript(doc, url);
          return win.darklens;
        })().finally(() => {
          session.injectPromise = null;
        });
      }
      return session.injectPromise;
    }

    function currentShopMeta() {
      const src = iframe.getAttribute("src") || "";
      return SHOPS.find((s) => s.path === src) || SHOPS[0];
    }

    function makeScanMeta(url) {
      const key = Payload.pageKey(url);
      const rev = (session.revisions.get(key) || 0) + 1;
      session.revisions.set(key, rev);
      session.scanCounter += 1;
      const docId = "sb_" + currentShopMeta().id;
      return {
        schema_version: SCHEMA_VERSION,
        scan_id: `sb_scan_${session.scanCounter}`,
        document_id: docId,
        revision: rev,
        offer_ref: docId,
      };
    }

    const bundle = {
      isMock: false,
      adapterLabel: "Live Client-Side Sandbox",

      pageReader: {
        async getContext() {
          const shop = currentShopMeta();
          let title = shop.label;
          let stage = "READY TO SCAN";
          try {
            const doc = iframe.contentDocument;
            if (doc && doc.title) title = doc.title;
            if (session.page && session.page.url && session.page.url.includes(shop.displayUrl)) {
              stage = session.page.page_type.toUpperCase();
            }
          } catch (_) {
            // Iframe not accessible yet
          }
          return {
            isMock: false,
            siteLabel: shop.displayUrl,
            pageTitle: title,
            stage,
            currency: "INR",
            locale: "en-IN",
            document_id: `sb_${shop.id}`,
            revision: session.scan ? session.scan.revision : 0,
            offer_ref: `sb_${shop.id}`,
            scan_id: session.scan ? session.scan.scan_id : "—",
            coverageNote: "Live iframe DOM · Zero backend · INR",
          };
        },

        async readSnapshot(options) {
          const engine = await ensureEngine();
          await sleep(240, options && options.signal);
          const page = engine.describe();
          if (page.page_type === "none") {
            const err = Object.assign(new Error("No checkout total and no countdown on this page."), {
              kind: ERROR_KINDS.UNEXPECTED,
              code: "NOTHING_TO_CHECK",
            });
            session.lastError = err;
            throw err;
          }
          session.page = page;
          session.viewport = page.viewport;
          session.switches = new Map();
          session.regions = page.private_regions.map((r, i) => Object.assign({}, r, { id: `r${i}`, visible: false }));
          session.scan = makeScanMeta(page.url);
          return {
            scan_id: session.scan.scan_id,
            document_id: session.scan.document_id,
            revision: session.scan.revision,
            offer_ref: session.scan.offer_ref,
            stage: page.page_type.toUpperCase(),
            currency: "INR",
            controlsCount: page.controls.length,
            excludedInputs: page.private_regions.filter((r) => r.kind !== "text").length,
          };
        },

        getLoadingSteps(mode) {
          if (mode === "cloud") {
            return {
              heading: "Running sandbox check",
              subtext: "Deterministic paise & timer checks run live in your browser; Gemini wording findings are grounded replay.",
              steps: [
                { id: "paise", label: "Verify totals in integer paise", detail: "Live client-side arithmetic" },
                { id: "replay", label: "Ground recorded Gemini findings", detail: "Matched against live control IDs" },
                { id: "verify", label: "Check epistemic badges", detail: "Only observed/verified claims shown" },
              ],
            };
          }
          return {
            heading: "Extracting live shop DOM",
            subtext: "Running DarkLensParse + DarkLensExtract directly against the left shop iframe.",
            steps: [
              { id: "read", label: "Read visible prices, checkboxes & contrast", detail: "Form input values are never read" },
              { id: "mask", label: "Measure & paint over private fields", detail: "Live viewport rectangles masked locally" },
            ],
          };
        },

        highlight(controlId) {
          try {
            if (iframe.contentWindow && iframe.contentWindow.darklens) {
              iframe.contentWindow.darklens.highlight([controlId], controlId);
            }
          } catch (_) {
            // Ignore highlight failure if iframe reloaded
          }
        },

        clear() {
          try {
            if (iframe.contentWindow && iframe.contentWindow.darklens) {
              iframe.contentWindow.darklens.clearHighlight();
            }
          } catch (_) {
            // Ignore clear failure if iframe reloaded
          }
        },
      },

      privacyMasker: {
        async buildMaskedPreview(options) {
          if (!options || !options.skipDelay) await sleep(160, options && options.signal);
          const page = session.page;
          if (!page) throw Object.assign(new Error("Read the page first."), { kind: ERROR_KINDS.PERMISSION });
          const sale = page.page_type === "sale";
          const saleFacts = sale
            ? [
                page.price ? `Price: ${page.price}` : null,
                page.timer_seconds > 0
                  ? `Countdown: ${P.formatDuration(page.timer_seconds)}`
                  : page.has_timer
                    ? "Countdown: 00:00 (ended)"
                    : null,
                "No screenshot or page text",
              ].filter(Boolean)
            : Engine.keptVisible(page);
          return {
            summary: Object.assign({}, session.scan || {}, {
              imageDataUrl: sale ? null : Engine.renderMaskedCanvas(iframe, page, session.regions),
              pageType: page.page_type,
              cropMeta: sale
                ? "No screenshot captured on countdown pages · price, timer, and timestamp only"
                : `Live masked preview · ${page.viewport.width} × ${page.viewport.height} · painted over locally`,
              allowlistedControls: sale ? 0 : page.controls.length,
              excludedInputs: sale ? 0 : session.regions.filter((r) => r.kind !== "text").length,
              apiDisclosure:
                "Sandbox mode: nothing leaves your browser. Deterministic paise & timer checks run live here alongside recorded Gemini wording replay.",
              keptVisible: saleFacts,
            }),
            fields: sale ? [] : session.regions.map((r) => Engine.fieldOf(r, page.viewport)),
          };
        },

        applyOptionalMasks(fields, fieldId, enabled) {
          const target = (fields || []).find((f) => f.id === fieldId);
          if (target && target.optional) {
            session.switches.set(fieldId, !enabled);
            session.regions = session.regions.map((r) =>
              r.id === fieldId ? Object.assign({}, r, { visible: !enabled }) : r,
            );
          }
          return (fields || []).map((f) =>
            f.id === fieldId && f.optional ? Object.assign({}, f, { enabled: Boolean(enabled) }) : f,
          );
        },
      },

      analyzerClient: {
        async analyze(options) {
          const opts = options || {};
          const mode = opts.mode === "local-only" ? "local-only" : "cloud-deep-scan";
          if (!opts.skipDelay) await sleep(220, opts.signal);
          if (!session.page) await bundle.pageReader.readSnapshot({ signal: opts.signal });

          const page = session.page;
          const shop = currentShopMeta();
          const sale = page.page_type === "sale";
          const money = sale ? null : Engine.checkMoneyLive(page);
          const previous = sale ? loadPrevious(page.url, page) : null;
          const timer = sale ? Engine.checkTimerLive(page, previous) : null;
          const findings = Engine.buildGroundedFindings(page, money, timer, mode);

          const deadlineMap = {
            not_enough_yet: ASSESSMENT.INSUFFICIENT,
            consistent: ASSESSMENT.CONSISTENT,
            suspicious: ASSESSMENT.SUSPECTED,
            contradicted: ASSESSMENT.CONTRADICTED,
          };

          const coverage = ["visible_dom_live"];
          const limitations = [];
          if (sale) {
            if (timer && timer.verdict !== "not_enough_yet") {
              coverage.push("live_countdown_math");
            } else if (timer) {
              limitations.push(timer.reason);
            }
          } else if (money && money.status === "verified") {
            coverage.push("totals_in_paise_live");
          } else if (money) {
            limitations.push(money.reason);
          }

          if (mode === "local-only") {
            limitations.push(
              "Recorded Gemini wording replay skipped (Local-Only Mode); totals and countdown deadlines are still verified deterministically in your browser.",
            );
          } else if (!sale) {
            coverage.push("recorded_gemini_replay");
            limitations.push(
              "Sandbox mode uses live client-side DOM & paise checks plus recorded Gemini wording replay (zero network upload).",
            );
          }

          const checkedItems = [];
          if (money && money.status === "verified") {
            checkedItems.push("Live page lines add up to the displayed total in integer paise");
          }
          if (timer && timer.verdict === "consistent") checkedItems.push(timer.reason);
          const optionalCount = (page.lines || []).filter((l) => l.optional).length;
          checkedItems.push(
            optionalCount
              ? `${optionalCount} optional add-on${optionalCount === 1 ? "" : "s"} inspected`
              : "No optional add-ons on the bill",
          );
          if (sale) checkedItems.push("Countdown deadline checked deterministically in JS");

          const result = Object.assign({}, session.scan, {
            mode,
            gemini: mode === "local-only" || sale ? "not_asked" : "used",
            model_label:
              mode === "local-only"
                ? "On-device deterministic checks (nothing sent)"
                : sale
                  ? "Live deterministic timer check"
                  : "Recorded Gemini replay + live JS checks",
            siteLabel: shop.displayUrl,
            pageTitle: page.title || shop.label,
            coverage,
            limitations,
            findings,
            money,
            deadline_assessment: timer ? deadlineMap[timer.verdict] || ASSESSMENT.INSUFFICIENT : ASSESSMENT.INSUFFICIENT,
            deadline_reason: timer ? timer.reason || "" : "No countdown was compared on this page.",
            page_facts: { page_type: page.page_type },
            checkedItems,
            notCovered: [
              mode === "local-only"
                ? "Wording and visual judgement (skipped in Local-Only Mode)"
                : "Live Cloud Run / Gemini network API (sandbox stays 100% in browser)",
              "Cross-origin payment gateway iframes and warehouse inventory",
            ],
          });

          session.lastResult = result;
          if (!sale) session.lastScan = { page, result };
          if (sale) savePrevious(page.url, page, result.scan_id);
          return result;
        },

        async getEmptyResult() {
          if (session.lastResult && session.lastResult.findings.length === 0) return session.lastResult;
          const ctx = await bundle.pageReader.getContext();
          return {
            schema_version: SCHEMA_VERSION,
            scan_id: "—",
            document_id: ctx.document_id,
            revision: ctx.revision,
            offer_ref: ctx.offer_ref,
            mode: "local-only",
            siteLabel: ctx.siteLabel,
            pageTitle: ctx.pageTitle,
            checkedItems: ["No scan run yet in this sandbox."],
            notCovered: ["Press Review this offer to inspect the active demo store."],
            money: null,
            findings: [],
            deadline_assessment: ASSESSMENT.INSUFFICIENT,
            limitations: ["No scan yet."],
          };
        },

        async getErrorSample(kind) {
          const err = session.lastError;
          return {
            kind: (err && err.kind) || kind || ERROR_KINDS.UNEXPECTED,
            code: (err && err.code) || "SANDBOX_ERROR",
            title: kind === ERROR_KINDS.PERMISSION ? "Cannot inspect demo store iframe" : "Something unexpected happened",
            message: (err && err.message) || FILE_PROTOCOL_WARNING,
            privacyNote: "Sandbox runs locally in your browser; nothing was uploaded.",
            primaryLabel: "Try again",
            secondaryLabel: "Back to Start",
            canUseLocalFallback: false,
            meta: {
              scan_id: session.scan ? session.scan.scan_id : "—",
              revision: session.scan ? session.scan.revision : 0,
              detail: (err && err.message) || "Sandbox adapter error",
            },
          };
        },
      },

      comparisonProvider: {
        async getCheckoutRecheck(_variant, options) {
          const before = session.lastScan;
          if (!before || !before.result.money || before.result.money.due_now_paise === null) {
            const emptyPage = session.page || { controls: [], lines: [] };
            return {
              id: "none",
              label: "No scan to compare yet",
              badge: "NO BEFORE SCAN",
              userAction: "Scan this checkout first, change a tick box on the left, then compare again.",
              before: Engine.buildCompareColumn("Before", emptyPage, null, emptyPage, "before"),
              after: Engine.buildCompareColumn("After", emptyPage, null, emptyPage, "after"),
              predicted_reduction_paise: 0,
              observed_reduction_paise: 0,
              coupled_discount_delta_paise: 0,
              three_year_note: "Nothing to compare yet in this session.",
              caveat: "Read live on the demo checkout page before payment.",
            };
          }

          const engine = await ensureEngine();
          await sleep(160, options && options.signal);
          const fresh = engine.describe();
          const afterMoney = Engine.checkMoneyLive(fresh);
          if (!afterMoney || afterMoney.status !== "verified") {
            const err = Object.assign(new Error("The updated checkout total could not be verified."), {
              kind: ERROR_KINDS.UNEXPECTED,
              code: "STALE_OR_INVALID_RESPONSE",
            });
            session.lastError = err;
            throw err;
          }

          const was = before.result.money;
          const predicted = was.estimated_reduction_paise || 0;
          const observed = was.due_now_paise - afterMoney.due_now_paise;
          const delta = observed > 0 && predicted > 0 ? observed - predicted : 0;
          session.page = fresh;

          return {
            id: "recheck",
            label: "Checkout total recheck",
            badge: observed > 0 ? "VERIFIED CHANGE" : observed < 0 ? "YOU PAY MORE" : "NO CHANGE",
            userAction:
              observed > 0
                ? `The live checkout total dropped by ${P.formatPaise(observed)} after your change.`
                : observed < 0
                  ? `The live checkout total went up by ${P.formatPaise(-observed)} after your change.`
                  : `Total is still ${P.formatPaise(afterMoney.due_now_paise)}. Untick Protect+ in the left shop pane, then compare again.`,
            before: Engine.buildCompareColumn("Before", before.page, was, fresh, "before"),
            after: Engine.buildCompareColumn("After", fresh, afterMoney, before.page, "after"),
            predicted_reduction_paise: predicted,
            observed_reduction_paise: observed,
            coupled_discount_delta_paise: delta,
            three_year_note:
              observed === 0
                ? "Change any checkbox in the demo store on the left to observe the live delta."
                : observed < 0
                  ? `The live checkout total increased by ${P.formatPaise(-observed)} after your change.`
                  : delta < 0
                    ? `Predicted ${P.formatPaise(predicted)} reduction became ${P.formatPaise(observed)} net: the shop added ${P.formatPaise(-delta)} back when the extra was removed.`
                    : delta > 0
                      ? `Predicted ${P.formatPaise(predicted)} reduction became ${P.formatPaise(observed)} net (+${P.formatPaise(delta)} extra saving).`
                      : "The observed live saving matches the integer-paise Fair Path estimate.",
            caveat: "Observed live on the interactive demo checkout before payment. Not a receipt.",
          };
        },

        async getRedactionDiff() {
          const page = session.page;
          if (!page) {
            return {
              beforeLabel: "On the demo page",
              afterLabel: "Masked locally",
              rows: [{ field: "Nothing read yet", before: "—", after: "—", changed: false }],
            };
          }
          const rows = session.regions.map((region) => {
            const isText = region.kind === "text";
            const shown = Boolean(region.visible && isText);
            return {
              field: region.label,
              before: isText ? "(printed on the page)" : "(typed into input — never read)",
              after: shown
                ? "Visible (switched back on)"
                : isText
                  ? `[REDACTED_${String(region.pattern || "TEXT").toUpperCase()}]`
                  : "[EXCLUDED_INPUT]",
              changed: !shown,
            };
          });
          for (const text of Engine.keptVisible(page)) {
            rows.push({ field: "Kept visible", before: text, after: text, changed: false });
          }
          return { beforeLabel: "In demo iframe (stays on device)", afterLabel: "Redacted representation", rows };
        },
      },

      resetForNavigation() {
        session.page = null;
        session.regions = [];
        session.lastScan = null;
        session.lastResult = null;
        session.lastError = null;
      },
    };

    return assertAdapterContract(bundle);
  }

  /* ---- Boot the split-pane sandbox ---- */
  const iframe = document.getElementById("dl-demo-frame");
  const shopsRoot = document.getElementById("dl-sandbox-shops");
  const widthsRoot = document.getElementById("dl-sandbox-widths");
  const frameEl = document.getElementById("dl-sandbox-frame");
  const panelRoot = document.getElementById("dl-panel-root");
  const urlEl = document.getElementById("dl-sandbox-url");
  const hintEl = document.getElementById("dl-sandbox-hint");
  const reloadBtn = document.getElementById("dl-sandbox-reload");
  const alertEl = document.getElementById("dl-sandbox-alert");

  let activeShop = SHOPS[0];
  let activeWidth = 380;

  function showOriginWarning() {
    if (!alertEl) return;
    alertEl.textContent = FILE_PROTOCOL_WARNING;
    alertEl.classList.add("is-visible");
  }

  if (window.location && window.location.protocol === "file:") {
    showOriginWarning();
  }

  const adapters = createSandboxAdapters(iframe, showOriginWarning);
  const controller = global.DarkLensApp.createController({ mountEl: panelRoot, adapters });

  function renderShopTabs() {
    shopsRoot.replaceChildren(
      ...SHOPS.map((shop) =>
        el("button", {
          type: "button",
          className: "sb-btn",
          "aria-pressed": activeShop.id === shop.id ? "true" : "false",
          text: shop.label,
          onclick: () => selectShop(shop),
        }),
      ),
    );
  }

  function renderWidthButtons() {
    widthsRoot.replaceChildren(
      el("span", { className: "sb-label", text: "Panel width:" }),
      ...WIDTH_PRESETS.map((w) =>
        el("button", {
          type: "button",
          className: "sb-btn",
          "aria-pressed": activeWidth === w ? "true" : "false",
          text: `${w}px`,
          onclick: () => {
            activeWidth = w;
            frameEl.style.width = `${w}px`;
            renderWidthButtons();
          },
        }),
      ),
    );
  }

  function selectShop(shop) {
    activeShop = shop;
    urlEl.textContent = shop.displayUrl;
    hintEl.textContent = shop.hint;
    adapters.resetForNavigation();
    iframe.setAttribute("src", shop.path);
    renderShopTabs();
  }

  reloadBtn.addEventListener("click", () => {
    try {
      iframe.contentWindow.location.reload();
    } catch (_) {
      iframe.setAttribute("src", activeShop.path);
    }
  });

  iframe.addEventListener("load", () => {
    adapters.resetForNavigation();
    controller.actions.goToScreen("start");
  });

  const params = new URLSearchParams(window.location.search);
  const requestedShop = SHOPS.find((s) => s.id === params.get("shop"));
  const requestedWidth = Number(params.get("width"));
  if (WIDTH_PRESETS.includes(requestedWidth)) {
    activeWidth = requestedWidth;
    frameEl.style.width = `${activeWidth}px`;
  }
  if (requestedShop && requestedShop.id !== activeShop.id) {
    activeShop = requestedShop;
    iframe.setAttribute("src", activeShop.path);
  }

  urlEl.textContent = activeShop.displayUrl;
  hintEl.textContent = activeShop.hint;
  renderShopTabs();
  renderWidthButtons();
  controller.init();
})(typeof globalThis !== "undefined" ? globalThis : window);
