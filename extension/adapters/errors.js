/* The one error type the adapters throw, plus the one they reject with on cancel.
 * code is one of the panel's error codes; kind is which of its error screens fits; scan_id and
 * revision identify the scan it happened in, for the panel's technical reference. */
(function (/** @type {any} */ root) {
  "use strict";

  const KINDS = {
    TAB_ACCESS_DENIED: "permission",
    BACKEND_TIMEOUT_8S: "network",
    BACKEND_UNREACHABLE: "network",
    BACKEND_RATE_LIMITED: "network",
    BACKEND_UNAUTHORIZED: "permission",
    STALE_OR_INVALID_RESPONSE: "unexpected",
    NOTHING_TO_CHECK: "unexpected"
  };

  class DarkLensError extends Error {
    constructor(code, detail, scan) {
      super(code + (detail ? ": " + detail : ""));
      this.name = "DarkLensError";
      this.code = code;
      this.detail = detail || "";
      this.kind = KINDS[code] || "unexpected";
      this.scan_id = scan ? scan.scan_id : null;
      this.revision = scan ? scan.revision : null;
    }
  }

  /* What a cancelled call rejects with. The panel checks for name === "AbortError". */
  function abortError() {
    return Object.assign(new Error("Cancelled"), { name: "AbortError" });
  }

  const api = { DarkLensError, abortError, KINDS };

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.DarkLensErrors = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
