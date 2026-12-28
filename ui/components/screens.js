/**
 * DarkLens UI — Thin Screen Registry Assembler
 *
 * Wires the modular screen renderers from ui/screens/* onto global.DarkLensScreens
 * and re-exports renderFlowBar so ui/app.js and tests keep a stable contract.
 */
(function (global) {
  "use strict";

  const parts = global.DarkLensScreenParts || {};
  const { renderFlowBar } = global.DarkLensHelpers;

  const REQUIRED_SCREENS = [
    "start",
    "loading",
    "masked-preview",
    "results",
    "before-after",
    "nothing-found",
    "errors",
  ];

  for (const key of REQUIRED_SCREENS) {
    if (typeof parts[key] !== "function") {
      throw new TypeError(`DarkLens screen renderer "${key}" was not loaded.`);
    }
  }

  global.DarkLensScreens = Object.freeze({
    start: parts.start,
    loading: parts.loading,
    "masked-preview": parts["masked-preview"],
    results: parts.results,
    "before-after": parts["before-after"],
    "nothing-found": parts["nothing-found"],
    errors: parts.errors,
    renderFlowBar,
  });
})(typeof globalThis !== "undefined" ? globalThis : window);
