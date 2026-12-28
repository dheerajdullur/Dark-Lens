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
  const { assertAdapterContract } = global.DarkLensInterfaces;
  const { renderHeader, renderMockStrip, renderFooter } = global.DarkLensChrome;
  const screens = global.DarkLensScreens;
  const { el } = global.DarkLensHelpers;

  function createController(options) {
    const mountEl = options.mountEl;
    const adapters = assertAdapterContract(options.adapters);
    const onStateChange =
      typeof options.onStateChange === "function" ? options.onStateChange : () => {};

    let dealRevision = 0;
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
      investigation: null,
      investigating: false,
      investigationError: null,
    };

    function clearTimers() {
      if (stepTimer) {
        clearInterval(stepTimer);
        stepTimer = null;
      }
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
      const renderer = screens[state.screen] || screens[SCREENS.START];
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

      if (!state.isMock) document.documentElement.dataset.theme = state.site?.dark ? "dark" : "light";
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

      dealTab(tab) {
        state.dealTab = tab;
        render();
      },

      settings() {
        actions.dealTab("Overview");
        const opt = mountEl.querySelector(".ds-options");
        if (opt) { opt.open = true; opt.scrollIntoView({block:"start", behavior:"smooth"}); }
      },

      async configure(field,value) {
        if (state.configuring) return;
        state.configuring = true;
        try {
          const setting = adapters.shield.configure(field,value);
          render();
          const next = await setting;
          state.site = next;
          if (field === "enabled") state.deal = value ? next.report : null;
        } catch (err) {
          showNotice(err.message || "Could not change this site’s settings.");
        } finally {
          state.configuring = false;
          render();
        }
      },

      focusDeal(index) {
        adapters.shield.send("focus",index);
      },

      async refreshGrant(tabId) {
        if (state.screen !== SCREENS.START || state.dealBusy) return;
        const freshContext = await adapters.pageReader.getContext().catch(() => null);
        if (state.screen !== SCREENS.START || state.dealBusy) return;
        if (freshContext) state.context = freshContext;
        if (adapters.shield) await actions.refreshShield(tabId);
        render();
      },

      async refreshShield(tabId,evidence=false) {
        if (!adapters.shield || state.screen !== SCREENS.START || state.dealBusy || state.configuring) return;
        const revision = dealRevision;
        const next = await adapters.shield.get();
        if (revision !== dealRevision || state.screen !== SCREENS.START || (tabId && tabId !== next.tabId)) return;
        state.site = next;
        state.deal = next.report;
        if (evidence || next.report?.openEvidence) state.dealTab = "Evidence";
        render();
      },

      async checkDeal(clear = false) {
        if (state.dealBusy) return;
        const revision = ++dealRevision;
        state.dealBusy = true;
        render();
        try {
          const result = clear
            ? await adapters.deals.clear().then(() => ({heading:"History cleared",notes:[],rows:[]}))
            : await adapters.shield.scan();
          if (clear) await adapters.shield.send("clear");
          if (!result) throw Error("Could not scan");
          if (!clear) {
            const freshContext = await adapters.pageReader.getContext().catch(() => null);
            if (freshContext && revision === dealRevision) state.context = freshContext;
            if (adapters.shield) {
              const freshSite = await adapters.shield.get().catch(() => null);
              if (freshSite && revision === dealRevision) {
                state.site = Object.assign({}, freshSite, { report: result });
              }
            }
          }
          state.dealTab = "Overview";
          if (revision === dealRevision) state.deal = result;
        } catch (_) {
          if (revision === dealRevision) showNotice(clear ? "Could not clear history" : "Open a product and click the extension icon again");
        } finally {
          if (revision === dealRevision) {
            state.dealBusy = false;
            render();
          }
        }
      },

      async investigateStore() {
        if (state.investigating || state.dealBusy) return;
        if (!adapters.shield || typeof adapters.shield.investigate !== "function") {
          return actions.checkDeal(false);
        }
        const revision = ++dealRevision;
        state.investigating = true;
        state.dealBusy = true;
        state.investigationError = null;
        render();
        try {
          const res = await adapters.shield.investigate();
          if (revision === dealRevision) {
            state.dealTab = "Overview";
            if (res?.report) state.deal = res.report;
            state.investigation = res?.investigation || null;
            state.investigationError = res?.investigationError || null;
            state.context = await adapters.pageReader.getContext();
            const freshSite = await adapters.shield.get().catch(() => null);
            if (freshSite && revision === dealRevision) {
              state.site = Object.assign({}, freshSite, { report: state.deal });
            }
          }
        } catch (_) {
          if (revision === dealRevision) {
            showNotice("Click the DarkLens toolbar icon once on this tab, then try again.");
          }
        } finally {
          if (revision === dealRevision) {
            state.investigating = false;
            state.dealBusy = false;
            render();
          }
        }
      },

      async goToScreen(screenId, opts) {
        clearTimers();
        const o = opts || {};
        if (o.errorKind) state.errorKind = o.errorKind;
        if (o.loadingMode) state.loadingMode = o.loadingMode;
        state.screen = screens[screenId] ? screenId : SCREENS.START;

        if (state.screen === SCREENS.START) {
          dealRevision++;
          state.dealTab = "Overview";
          state.site = null;
          state.deal = null;
          state.dealBusy = false;
          state.investigation = null;
          state.investigating = false;
          state.investigationError = null;
          // A fresh look at the active tab: new context, and nothing left over from the last page.
          state.context = await adapters.pageReader.getContext();
          if (adapters.shield) {
            await adapters.shield.send("resume");
            await actions.refreshShield();
          }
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
      },

      cancelActiveTask() {
        clearTimers();
        state.screen = SCREENS.START;
        adapters.shield?.send("resume");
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
          if (adapters.shield) await adapters.shield.send("pause");
          await adapters.pageReader.readSnapshot({ signal: ctrl.signal });
          state.preview = await adapters.privacyMasker.buildMaskedPreview({ signal: ctrl.signal });
          clearTimers();
          // A sale page has no picture to approve: its countdown check goes out at once.
          if (state.preview.summary.pageType === "sale") {
            await this.approveDeepScan();
            return;
          }
          state.screen = SCREENS.MASKED_PREVIEW;
          render();
        } catch (err) {
          if (err && err.name === "AbortError") return;
          clearTimers();
          state.errorKind = (err && err.kind) || ERROR_KINDS.PERMISSION;
          state.error = await adapters.analyzerClient.getErrorSample(state.errorKind);
          if (!(err && err.kind) && err && err.message) {
            state.error = Object.assign({}, state.error, { meta: Object.assign({}, state.error.meta, { detail: String(err.message) }) });
          }
          state.screen = SCREENS.ERRORS;
          render();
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
          showNotice(`Sample action: would highlight control "${controlId}" on the page (no auto-click).`);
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
          if (err && err.name === "AbortError") return;
          clearTimers();
          state.errorKind = (err && err.kind) || ERROR_KINDS.NETWORK;
          state.error = await adapters.analyzerClient.getErrorSample(state.errorKind);
          state.screen = SCREENS.ERRORS;
          render();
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
          state.results = await adapters.analyzerClient.analyze({ mode: "local-only", signal: ctrl.signal });
          clearTimers();
          if (!state.results.findings.length) {
            state.emptyResult = state.results;
            state.screen = SCREENS.NOTHING_FOUND;
          } else {
            state.screen = SCREENS.RESULTS;
          }
          render();
        } catch (err) {
          if (err && err.name === "AbortError") return;
          clearTimers();
          state.errorKind = (err && err.kind) || ERROR_KINDS.UNEXPECTED;
          state.error = await adapters.analyzerClient.getErrorSample(state.errorKind);
          state.screen = SCREENS.ERRORS;
          render();
        }
      },

      async openBeforeAfter(mode, variant) {
        clearTimers();
        state.compareMode = mode || "checkout";
        state.compareVariant = variant || state.compareVariant || "standard";
        try {
          state.comparison = await adapters.comparisonProvider.getCheckoutRecheck(state.compareVariant);
        } catch (_) {
          showNotice("Couldn’t verify the same checkout. Review the page again.");
          return;
        }
        state.redactionDiff = await adapters.comparisonProvider.getRedactionDiff();
        state.screen = SCREENS.BEFORE_AFTER;
        render();
      },

      setCompareState(patch) {
        Object.assign(state, patch);
        render();
      },

      async openEmptySample() {
        clearTimers();
        state.emptyResult = await adapters.analyzerClient.getEmptyResult();
        state.screen = SCREENS.NOTHING_FOUND;
        render();
      },

      async openError(kind) {
        clearTimers();
        state.errorKind = kind;
        state.error = await adapters.analyzerClient.getErrorSample(kind);
        state.screen = SCREENS.ERRORS;
        render();
      },
    };

    async function init() {
      state.context = await adapters.pageReader.getContext();
      const startScreen = options.initialScreen || SCREENS.START;
      if (options.initialErrorKind) state.errorKind = options.initialErrorKind;
      if (options.initialCompareVariant) state.compareVariant = options.initialCompareVariant;
      state.screen = screens[startScreen] ? startScreen : SCREENS.START;
      await ensureDataForScreen(state.screen);
      if (adapters.shield) await actions.refreshShield();
      render();
      return { actions, getPublicState };
    }

    return { init, actions, getPublicState };
  }

  global.DarkLensApp = Object.freeze({
    createController,
  });
})(window);
