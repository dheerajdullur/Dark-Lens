/**
 * DarkLens Side Panel — Thin UI Controller
 *
 * Manages view state transitions and coordinates calls to the injected
 * adapter bundle (DarkLensInterfaces). Knows nothing about Chrome APIs,
 * backend URLs, or PII regexes.
 */
(function (global) {
  "use strict";

  const { SCREENS, ERROR_KINDS } = global.DarkLensTypes;
  const VALID_SCREENS = new Set(Object.values(SCREENS));
  const { assertAdapterContract } = global.DarkLensInterfaces;
  const { renderHeader, renderMockStrip, renderFooter } = global.DarkLensChrome;
  const screens = global.DarkLensScreens;
  const { el } = global.DarkLensHelpers;

  function createController(options) {
    const mountEl = options.mountEl;
    const adapters = assertAdapterContract(options.adapters);
    const onStateChange =
      typeof options.onStateChange === "function" ? options.onStateChange : () => {};
    const onOpenOptions =
      typeof options.onOpenOptions === "function" ? options.onOpenOptions : null;

    let activeAbort = null;
    let stepTimer = null;
    let toastTimer = null;

    const state = {
      screen: SCREENS.START,
      locale: options.initialLocale || "en-IN",
      isMock: Boolean(adapters.isMock),
      context: {
        siteLabel: "loading…",
        pageTitle: "—",
        stage: "CHECKOUT",
        revision: 0,
      },
      loadingMode: "local",
      loadingMeta: null,
      loadingStepIndex: 0,
      preview: null,
      results: null,
      comparison: null,
      redactionDiff: null,
      compareMode: "checkout",
      compareLayout: "split",
      compareSide: "after",
      compareVariant: "standard",
      emptyResult: null,
      errorKind: ERROR_KINDS.NETWORK,
      error: null,
      toast: null,
    };

    function clearTimers() {
      if (stepTimer) {
        clearInterval(stepTimer);
        stepTimer = null;
      }
      if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
      state.toast = null;
      if (activeAbort) {
        activeAbort.abort();
        activeAbort = null;
      }
    }

    function showNotice(message) {
      state.toast = message;
      render();
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        state.toast = null;
        render();
      }, 2800);
    }

    function render() {
      const renderer =
        (VALID_SCREENS.has(state.screen) && screens[state.screen]) || screens[SCREENS.START];
      const bodyNodes = renderer(state, actions);
      const children = Array.isArray(bodyNodes) ? bodyNodes : [bodyNodes];
      if (state.toast) {
        children.unshift(el("div", { className: "dl-toast", role: "status", text: state.toast }));
      }

      const panel = el("div", { className: "dl-panel" }, [
        renderHeader(state, actions),
        renderMockStrip(state),
        el("main", { className: "dl-main" }, children),
        renderFooter(state),
      ]);

      mountEl.replaceChildren(panel);
      onStateChange(getPublicState());
    }

    function getPublicState() {
      return {
        screen: state.screen,
        locale: state.locale,
        errorKind: state.errorKind,
        loadingMode: state.loadingMode,
        compareMode: state.compareMode,
        compareVariant: state.compareVariant,
      };
    }

    async function transitionToError(err, fallbackKind) {
      if (err && err.name === "AbortError") return;
      clearTimers();
      state.errorKind = (err && err.kind) || fallbackKind || ERROR_KINDS.UNEXPECTED;
      try {
        state.error = await adapters.analyzerClient.getErrorSample(state.errorKind);
      } catch (_) {
        state.error = {
          kind: state.errorKind,
          code: "STALE_OR_INVALID_RESPONSE",
          title: "Something unexpected happened",
          message: (err && err.message) || "DarkLens hit an unexpected error while checking the page.",
          privacyNote: "No unverified totals or highlights were drawn on the page.",
          primaryLabel: "Rescan page",
          secondaryLabel: "Back to Start",
          canUseLocalFallback: false,
          meta: {
            scan_id: (state.context && state.context.scan_id) || "—",
            revision: (state.context && state.context.revision) || 0,
            detail: String((err && err.message) || err || "Unknown error"),
          },
        };
      }
      if (!(err && err.kind) && err && err.message && state.error && state.error.meta) {
        state.error = Object.assign({}, state.error, {
          meta: Object.assign({}, state.error.meta, { detail: String(err.message) }),
        });
      }
      state.screen = SCREENS.ERRORS;
      render();
    }

    async function ensureDataForScreen(screenId) {
      if (screenId === SCREENS.MASKED_PREVIEW && !state.preview) {
        state.preview = await adapters.privacyMasker.buildMaskedPreview({ skipDelay: true });
      }
      if (screenId === SCREENS.RESULTS && !state.results) {
        state.results = await adapters.analyzerClient.analyze({
          mode: "cloud-deep-scan",
          skipDelay: true,
        });
      }
      if (screenId === SCREENS.BEFORE_AFTER) {
        if (!state.comparison) {
          state.comparison = await adapters.comparisonProvider.getCheckoutRecheck(
            state.compareVariant,
          );
        }
        if (!state.redactionDiff) {
          state.redactionDiff = await adapters.comparisonProvider.getRedactionDiff();
        }
      }
      if (screenId === SCREENS.NOTHING_FOUND && !state.emptyResult) {
        state.emptyResult = await adapters.analyzerClient.getEmptyResult();
      }
      if (screenId === SCREENS.ERRORS && !state.error) {
        state.error = await adapters.analyzerClient.getErrorSample(state.errorKind);
      }
      if (screenId === SCREENS.LOADING && !state.loadingMeta) {
        state.loadingMeta = adapters.pageReader.getLoadingSteps(state.loadingMode);
        state.loadingStepIndex = 1;
      }
    }

    function beginStepTicker(mode, durationMs) {
      state.loadingMode = mode;
      state.loadingMeta = adapters.pageReader.getLoadingSteps(mode);
      state.loadingStepIndex = 0;
      const count = Math.max(state.loadingMeta.steps.length, 1);
      const interval = Math.max(250, Math.floor(durationMs / count));
      stepTimer = setInterval(() => {
        if (state.loadingStepIndex < count - 1) {
          state.loadingStepIndex += 1;
          render();
        }
      }, interval);
    }

    const actions = {
      setLocale(locale) {
        state.locale = locale;
        render();
      },

      showNotice,

      async copyText(text) {
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
            showNotice(`Copied ${text}`);
            return;
          }
        } catch (_) {
          // Fall through to gentle toast in restricted file:// contexts
        }
        showNotice(`Ref: ${text}`);
      },

      exportEvidence() {
        if (!global.DarkLensExport || typeof global.DarkLensExport.downloadJson !== "function") {
          showNotice("Export unavailable");
          return;
        }
        try {
          global.DarkLensExport.downloadJson(state);
          showNotice("Saved redacted JSON evidence report");
        } catch (_) {
          showNotice("Could not save evidence report");
        }
      },

      exportEvidenceHtml() {
        if (!global.DarkLensExport || typeof global.DarkLensExport.downloadHtml !== "function") {
          showNotice("Export unavailable");
          return;
        }
        try {
          global.DarkLensExport.downloadHtml(state);
          showNotice("Saved printable HTML evidence report");
        } catch (_) {
          showNotice("Could not save evidence report");
        }
      },

      async goToScreen(screenId, opts) {
        clearTimers();
        const o = opts || {};
        if (o.errorKind) state.errorKind = o.errorKind;
        if (o.loadingMode) state.loadingMode = o.loadingMode;
        const targetScreen = VALID_SCREENS.has(screenId) ? screenId : SCREENS.START;
        state.screen = targetScreen;

        try {
          if (state.screen === SCREENS.START) {
            if (adapters.pageReader && typeof adapters.pageReader.clear === "function") {
              Promise.resolve(adapters.pageReader.clear()).catch(() => {});
            }
            // A fresh look at the active tab: new context, and nothing left over from the last page.
            state.context = await adapters.pageReader.getContext();
            state.preview = null;
            state.results = null;
            state.comparison = null;
            state.redactionDiff = null;
            state.emptyResult = null;
            state.error = null;
          }
          if (state.screen === SCREENS.LOADING) {
            state.loadingMeta = adapters.pageReader.getLoadingSteps(state.loadingMode);
            state.loadingStepIndex = 1;
          }
          if (state.screen === SCREENS.ERRORS) {
            state.error = await adapters.analyzerClient.getErrorSample(state.errorKind);
          }

          await ensureDataForScreen(state.screen);
          render();
        } catch (err) {
          await transitionToError(err, ERROR_KINDS.UNEXPECTED);
        }
      },

      cancelActiveTask() {
        clearTimers();
        state.screen = SCREENS.START;
        showNotice("Scan cancelled");
      },

      async startLocalScan() {
        clearTimers();
        const ctrl = new AbortController();
        activeAbort = ctrl;
        state.screen = SCREENS.LOADING;
        beginStepTicker("local", 1200);
        render();

        try {
          await adapters.pageReader.readSnapshot({ signal: ctrl.signal });
          state.preview = await adapters.privacyMasker.buildMaskedPreview({ signal: ctrl.signal });
          clearTimers();
          // Never send automatically to the backend (including on sale pages): let the shopper
          // choose offline local verification or backend verification explicitly.
          state.screen = SCREENS.MASKED_PREVIEW;
          render();
        } catch (err) {
          await transitionToError(err, ERROR_KINDS.PERMISSION);
        }
      },

      async startLocalOnlyScan() {
        clearTimers();
        const ctrl = new AbortController();
        activeAbort = ctrl;
        state.screen = SCREENS.LOADING;
        beginStepTicker("local", 900);
        render();

        try {
          await adapters.pageReader.readSnapshot({ signal: ctrl.signal });
          state.results = await adapters.analyzerClient.analyze({
            mode: "local-only",
            signal: ctrl.signal,
          });
          clearTimers();
          if (!state.results.findings.length) {
            state.emptyResult = state.results;
            state.screen = SCREENS.NOTHING_FOUND;
          } else {
            state.screen = SCREENS.RESULTS;
          }
          render();
        } catch (err) {
          await transitionToError(err, ERROR_KINDS.PERMISSION);
        }
      },

      async toggleOptionalMask(fieldId, enabled) {
        if (!state.preview) return;
        state.preview.fields = adapters.privacyMasker.applyOptionalMasks(
          state.preview.fields,
          fieldId,
          enabled,
        );
        render();
        // The live masker repaints the picture with the switch applied.
        if (!state.isMock && state.preview.summary.imageDataUrl) {
          try {
            state.preview = await adapters.privacyMasker.buildMaskedPreview({ skipDelay: true });
            render();
          } catch (_) {
            // The switch is kept; the picture stays as it was.
          }
        }
      },

      highlightControl(controlId) {
        if (!controlId) return;
        if (adapters.pageReader && typeof adapters.pageReader.highlight === "function") {
          adapters.pageReader.highlight(controlId);
          showNotice("Outlined on the page. DarkLens never clicks anything for you.");
        } else {
          showNotice(
            `Sample action: would highlight control "${controlId}" on the page (no auto-click).`,
          );
        }
      },

      async approveDeepScan() {
        clearTimers();
        const ctrl = new AbortController();
        activeAbort = ctrl;
        state.screen = SCREENS.LOADING;
        beginStepTicker("cloud", 1100);
        render();

        try {
          state.results = await adapters.analyzerClient.analyze({
            mode: "cloud-deep-scan",
            signal: ctrl.signal,
          });
          clearTimers();
          if (!state.results.findings.length) {
            state.emptyResult = state.results;
            state.screen = SCREENS.NOTHING_FOUND;
          } else {
            state.screen = SCREENS.RESULTS;
          }
          render();
        } catch (err) {
          await transitionToError(err, ERROR_KINDS.NETWORK);
        }
      },

      async runLocalOnly() {
        clearTimers();
        const ctrl = new AbortController();
        activeAbort = ctrl;
        state.screen = SCREENS.LOADING;
        beginStepTicker("local", 500);
        render();

        try {
          state.results = await adapters.analyzerClient.analyze({
            mode: "local-only",
            signal: ctrl.signal,
          });
          clearTimers();
          if (!state.results.findings.length) {
            state.emptyResult = state.results;
            state.screen = SCREENS.NOTHING_FOUND;
          } else {
            state.screen = SCREENS.RESULTS;
          }
          render();
        } catch (err) {
          await transitionToError(err, ERROR_KINDS.UNEXPECTED);
        }
      },

      async openBeforeAfter(mode, variant) {
        clearTimers();
        state.compareMode = mode || "checkout";
        state.compareVariant = variant || state.compareVariant || "standard";
        const ctrl = new AbortController();
        activeAbort = ctrl;
        state.screen = SCREENS.LOADING;
        beginStepTicker("local", 900);
        render();

        try {
          const comparison = await adapters.comparisonProvider.getCheckoutRecheck(
            state.compareVariant,
            { signal: ctrl.signal },
          );
          if (ctrl.signal.aborted) return;
          const redactionDiff = await adapters.comparisonProvider.getRedactionDiff({
            signal: ctrl.signal,
          });
          if (ctrl.signal.aborted) return;
          clearTimers();
          state.comparison = comparison;
          state.redactionDiff = redactionDiff;
          state.screen = SCREENS.BEFORE_AFTER;
          render();
        } catch (err) {
          await transitionToError(err, ERROR_KINDS.NETWORK);
        }
      },

      setCompareState(patch) {
        Object.assign(state, patch);
        render();
      },

      async openEmptySample() {
        clearTimers();
        try {
          state.emptyResult = await adapters.analyzerClient.getEmptyResult();
          state.screen = SCREENS.NOTHING_FOUND;
          render();
        } catch (err) {
          await transitionToError(err, ERROR_KINDS.UNEXPECTED);
        }
      },

      async openError(kind) {
        clearTimers();
        state.errorKind = kind;
        try {
          state.error = await adapters.analyzerClient.getErrorSample(kind);
          state.screen = SCREENS.ERRORS;
          render();
        } catch (err) {
          await transitionToError(err, ERROR_KINDS.UNEXPECTED);
        }
      },
    };

    if (onOpenOptions) {
      actions.openOptions = () => onOpenOptions();
    }

    async function init() {
      try {
        state.context = await adapters.pageReader.getContext();
        const startScreen = options.initialScreen || SCREENS.START;
        if (options.initialErrorKind) state.errorKind = options.initialErrorKind;
        if (options.initialCompareVariant) state.compareVariant = options.initialCompareVariant;
        state.screen = VALID_SCREENS.has(startScreen) ? startScreen : SCREENS.START;
        await ensureDataForScreen(state.screen);
        render();
      } catch (err) {
        await transitionToError(err, ERROR_KINDS.UNEXPECTED);
      }
      return { actions, getPublicState };
    }

    return { init, actions, getPublicState };
  }

  global.DarkLensApp = Object.freeze({
    createController,
  });
})(typeof globalThis !== "undefined" ? globalThis : window);
