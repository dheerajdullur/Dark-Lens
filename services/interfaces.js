/**
 * DarkLens Side Panel — Replaceable Service Adapter Interfaces
 *
 * UI code depends ONLY on the method signatures validated here.
 * To connect the real extension content script, redactor, and FastAPI
 * Cloud Run backend (POST /analyze v1.0), create a new adapter bundle
 * matching these methods and pass it into DarkLensApp.init(adapters).
 */
(function (/** @type {any} */ global) {
  "use strict";

  const REQUIRED_METHODS = Object.freeze({
    pageReader: ["getContext", "readSnapshot", "getLoadingSteps"],
    privacyMasker: ["buildMaskedPreview", "applyOptionalMasks"],
    analyzerClient: ["analyze", "getEmptyResult", "getErrorSample"],
    comparisonProvider: ["getCheckoutRecheck", "getRedactionDiff"],
  });

  /**
   * Verifies that an adapter bundle implements the minimum contract required
   * by the UI layer. Throws a descriptive error early during wiring.
   *
   * @template {Record<string, any>} T
   * @param {T} adapters
   * @returns {T}
   */
  function assertAdapterContract(adapters) {
    if (!adapters || typeof adapters !== "object") {
      throw new TypeError("DarkLens adapters object is required.");
    }

    for (const [namespace, methods] of Object.entries(REQUIRED_METHODS)) {
      const target = adapters[namespace];
      if (!target || typeof target !== "object") {
        throw new TypeError(`Missing adapter namespace: "${namespace}"`);
      }
      for (const method of methods) {
        if (typeof target[method] !== "function") {
          throw new TypeError(
            `Adapter "${namespace}" must implement function "${method}()"`,
          );
        }
      }
    }

    return adapters;
  }

  /**
   * Factory producing a strict "not implemented" stub bundle. Useful as a
   * starting template when replacing mock adapters with real implementations.
   *
   * @param {Record<string, any>} [overrides]
   * @returns {Record<string, any>}
   */
  function createStubAdapters(overrides) {
    /** @param {string} name */
    const fail = (name) => () =>
      Promise.reject(
        Object.assign(new Error(`${name} is not wired yet.`), {
          code: "ADAPTER_NOT_IMPLEMENTED",
        }),
      );

    const base = {
      isMock: false,
      adapterLabel: "Unwired stub",
      pageReader: {
        getContext: fail("pageReader.getContext"),
        readSnapshot: fail("pageReader.readSnapshot"),
        getLoadingSteps: () => [],
      },
      privacyMasker: {
        buildMaskedPreview: fail("privacyMasker.buildMaskedPreview"),
        applyOptionalMasks: fail("privacyMasker.applyOptionalMasks"),
      },
      analyzerClient: {
        analyze: fail("analyzerClient.analyze"),
        getEmptyResult: fail("analyzerClient.getEmptyResult"),
        getErrorSample: fail("analyzerClient.getErrorSample"),
      },
      comparisonProvider: {
        getCheckoutRecheck: fail("comparisonProvider.getCheckoutRecheck"),
        getRedactionDiff: fail("comparisonProvider.getRedactionDiff"),
      },
    };

    return Object.assign({}, base, overrides || {});
  }

  global.DarkLensInterfaces = Object.freeze({
    REQUIRED_METHODS,
    assertAdapterContract,
    createStubAdapters,
  });
})(typeof globalThis !== "undefined" ? globalThis : window);
