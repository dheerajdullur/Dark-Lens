/**
 * DarkLens Side Panel — Mock Adapter Bundle
 *
 * Drop-in standalone implementation of DarkLensInterfaces using mock-data.js.
 * Zero chrome.* calls, zero network calls, zero host-page DOM scraping.
 */
(function (/** @type {any} */ global) {
  "use strict";

  const data = global.DarkLensMockData;
  const { ERROR_KINDS } = global.DarkLensTypes;
  const { assertAdapterContract } = global.DarkLensInterfaces;

  /**
   * @param {number} ms
   * @param {AbortSignal} [signal]
   * @returns {Promise<void>}
   */
  function delay(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal && signal.aborted) {
        reject(Object.assign(new Error("Cancelled"), { name: "AbortError" }));
        return;
      }
      const timer = setTimeout(() => resolve(), ms);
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

  /**
   * @param {Array<Record<string, any>>} fields
   * @returns {Array<Record<string, any>>}
   */
  function cloneFields(fields) {
    return fields.map((f) => Object.assign({}, f, { boxPercent: Object.assign({}, f.boxPercent) }));
  }

  function createMockAdapters() {
    const bundle = {
      isMock: true,
      adapterLabel: "Mock Sample Data (no backend)",

      pageReader: {
        async getContext() {
          return Object.assign({}, data.PAGE_CONTEXT);
        },

        /** @param {{ skipDelay?: boolean, signal?: AbortSignal }} [options] */
        async readSnapshot(options) {
          const opts = options || {};
          await delay(opts.skipDelay ? 0 : 1200, opts.signal);
          return {
            scan_id: data.PAGE_CONTEXT.scan_id,
            document_id: data.PAGE_CONTEXT.document_id,
            revision: data.PAGE_CONTEXT.revision,
            offer_ref: data.PAGE_CONTEXT.offer_ref,
            stage: data.PAGE_CONTEXT.stage,
            currency: data.PAGE_CONTEXT.currency,
            controlsCount: data.MASKED_PREVIEW_SUMMARY.allowlistedControls,
            excludedInputs: data.MASKED_PREVIEW_SUMMARY.excludedInputs,
          };
        },

        /** @param {string} [mode] */
        getLoadingSteps(mode) {
          return data.LOADING_MODES[mode === "cloud" ? "cloud" : "local"];
        },
      },

      privacyMasker: {
        /** @param {{ skipDelay?: boolean, signal?: AbortSignal }} [options] */
        async buildMaskedPreview(options) {
          const opts = options || {};
          await delay(opts.skipDelay ? 0 : 400, opts.signal);
          return {
            summary: Object.assign({}, data.MASKED_PREVIEW_SUMMARY, {
              keptVisible: data.MASKED_PREVIEW_SUMMARY.keptVisible.slice(),
            }),
            fields: cloneFields(data.MASKED_FIELDS),
          };
        },

        /**
         * @param {Array<Record<string, any>>} fields
         * @param {string} fieldId
         * @param {boolean} enabled
         */
        applyOptionalMasks(fields, fieldId, enabled) {
          return fields.map((f) => {
            if (f.id === fieldId && f.optional) {
              return Object.assign({}, f, { enabled: Boolean(enabled) });
            }
            return f;
          });
        },
      },

      analyzerClient: {
        /** @param {{ mode?: string, skipDelay?: boolean, signal?: AbortSignal }} [request] */
        async analyze(request) {
          const req = request || {};
          const mode = req.mode === "local-only" ? "local-only" : "cloud-deep-scan";
          await delay(req.skipDelay ? 0 : mode === "local-only" ? 500 : 1100, req.signal);

          if (mode === "local-only") {
            return Object.assign({}, data.RESULTS_SAMPLE, {
              mode: "local-only",
              model_label: "Local rules only (no upload)",
              coverage: ["visible_dom", "short_timer_sample"],
              limitations: [
                "Cloud wording/visual review skipped (Local-Only Mode)",
                "Cross-origin payment iframe skipped",
                "Expiry time not yet observed",
              ],
              findings: data.RESULTS_SAMPLE.findings.filter(
                (/** @type {Record<string, any>} */ f) =>
                  f.id === "f1" || f.id === "f2" || f.id === "f4" || f.id === "f5",
              ),
            });
          }

          return Object.assign({}, data.RESULTS_SAMPLE);
        },

        async getEmptyResult() {
          return Object.assign({}, data.NOTHING_FOUND_SAMPLE);
        },

        /** @param {string} [kind] */
        async getErrorSample(kind) {
          const key = kind && data.ERROR_SAMPLES[kind] ? kind : ERROR_KINDS.NETWORK;
          return Object.assign({}, data.ERROR_SAMPLES[key], {
            meta: Object.assign({}, data.ERROR_SAMPLES[key].meta),
          });
        },
      },

      comparisonProvider: {
        /** @param {string} [variant] */
        async getCheckoutRecheck(variant) {
          const key = variant === "coupled" ? "coupled" : "standard";
          return data.CHECKOUT_COMPARISONS[key];
        },

        async getRedactionDiff() {
          return data.REDACTION_DIFF_SAMPLE;
        },
      },
    };

    return assertAdapterContract(bundle);
  }

  global.DarkLensMockAdapters = Object.freeze({
    createMockAdapters,
  });
})(typeof globalThis !== "undefined" ? globalThis : window);
