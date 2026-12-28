/**
 * DarkLens Side Panel — Shared Contract Types & Constants (v1.0)
 *
 * Strictly pure definitions with zero DOM, Chrome API, or network calls.
 * Mirrors the frozen POST /analyze v1.0 contract so backend and content-script
 * adapters can be swapped in without modifying ui/ components.
 */
(function (/** @type {any} */ global) {
  "use strict";

  const SCREENS = Object.freeze({
    START: "start",
    LOADING: "loading",
    MASKED_PREVIEW: "masked-preview",
    RESULTS: "results",
    BEFORE_AFTER: "before-after",
    NOTHING_FOUND: "nothing-found",
    ERRORS: "errors",
  });

  const SCREEN_ORDER = Object.freeze([
    SCREENS.START,
    SCREENS.LOADING,
    SCREENS.MASKED_PREVIEW,
    SCREENS.RESULTS,
    SCREENS.BEFORE_AFTER,
    SCREENS.NOTHING_FOUND,
    SCREENS.ERRORS,
  ]);

  const ERROR_KINDS = Object.freeze({
    PERMISSION: "permission",
    NETWORK: "network",
    UNEXPECTED: "unexpected",
  });

  const ASSESSMENT = Object.freeze({
    OBSERVED: "OBSERVED",
    CONSISTENT: "CONSISTENT",
    SUSPECTED: "SUSPECTED",
    CONTRADICTED: "CONTRADICTED",
    INSUFFICIENT: "INSUFFICIENT",
  });

  const VERIFICATION = Object.freeze({
    VERIFIED: "VERIFIED",
    SUSPECTED: "SUSPECTED",
    UNCERTAIN: "UNCERTAIN",
    CONFLICTING: "CONFLICTING",
  });

  const LOCALES = Object.freeze(["en-IN", "hi-IN", "te-IN"]);

  const SCHEMA_VERSION = "1.0";

  /**
   * @typedef {Object} RenewalAmount
   * @property {number} amount_paise
   * @property {string} period
   */

  /**
   * @typedef {Object} MoneySummary
   * @property {string=} status
   * @property {"INR"} currency
   * @property {number|null} due_now_paise
   * @property {number|null} estimated_without_extra_paise
   * @property {number|null} estimated_reduction_paise
   * @property {number|null} observed_reduction_paise
   * @property {number|null} coupled_discount_delta_paise
   * @property {RenewalAmount|null} renewal_without_extra Steady-state Year 2+ ongoing annual renewal without optional extras
   * @property {RenewalAmount|null} renewal_with_extra Steady-state Year 2+ ongoing annual renewal with selected extras
   * @property {RenewalAmount|null=} first_year_without_extra Year 1 total incl. intro period without optional extras
   * @property {RenewalAmount|null=} first_year_with_extra Year 1 total incl. intro period with selected extras
   * @property {number|null} remaining_fee_paise
   */

  /**
   * @typedef {Object} MaskedField
   * @property {string} id
   * @property {string} label
   * @property {string} category
   * @property {string} rawSample
   * @property {string} maskedToken
   * @property {boolean} optional
   * @property {boolean} enabled
   * @property {{x:number, y:number, w:number, h:number}} boxPercent
   */

  /**
   * @typedef {Object} FindingItem
   * @property {string} id
   * @property {string=} type
   * @property {string} economic_event_key
   * @property {string} title
   * @property {string} summary
   * @property {string[]} categories
   * @property {string|null} control_id
   * @property {string[]} evidence_ids
   * @property {string[]} counterevidence_ids
   * @property {string} observed_quote
   * @property {string} assessment
   * @property {string} verification
   * @property {string=} verification_basis
   * @property {"high"|"moderate"|"info"} impact
   * @property {string[]} missing
   * @property {string|null} action_label
   * @property {string|null} message_key
   */

  /**
   * @typedef {Object} AnalysisResponse
   * @property {string} schema_version
   * @property {string} scan_id
   * @property {string} document_id
   * @property {number} revision
   * @property {string} offer_ref
   * @property {"local-only"|"cloud-deep-scan"} mode
   * @property {string[]} coverage
   * @property {string[]} limitations
   * @property {FindingItem[]} findings
   * @property {MoneySummary|null} money
   * @property {string} deadline_assessment
   */

  /**
   * @typedef {Object} DarkLensAdapters
   * @property {boolean} isMock
   * @property {string} adapterLabel
   * @property {Object} pageReader
   * @property {Object} privacyMasker
   * @property {Object} analyzerClient
   * @property {Object} comparisonProvider
   */

  global.DarkLensTypes = Object.freeze({
    SCREENS,
    SCREEN_ORDER,
    ERROR_KINDS,
    ASSESSMENT,
    VERIFICATION,
    LOCALES,
    SCHEMA_VERSION,
  });
})(typeof globalThis !== "undefined" ? globalThis : window);
