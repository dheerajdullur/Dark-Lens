/* Sends one request to the backend. A failed connection and a refused request are different errors,
 * so the panel can say which one happened. */
(/** @param {any} root */ function (root) {
  "use strict";

  class RejectedError extends Error {
    /** @param {number} status @param {string} body */
    constructor(status, body) {
      super("The checker refused the request (HTTP " + status + ").");
      this.status = status;
      this.body = body;
    }
  }

  class UnreachableError extends Error {
    /** @param {any} [detail] */
    constructor(detail) {
      super("The checker could not be reached.");
      this.detail = detail ? String(detail) : "";
    }
  }

  class TimeoutError extends UnreachableError {
    /** @param {number} timeoutMs */
    constructor(timeoutMs) {
      super("Timed out after " + timeoutMs + " ms.");
      this.name = "TimeoutError";
      this.timeoutMs = timeoutMs;
    }
  }

  /* backendUrl: e.g. "http://127.0.0.1:8000" (no trailing path). */
  /* signal: an AbortController from the caller, so a scan can be cancelled while it waits. */
  /**
   * @param {string} backendUrl
   * @param {any} request
   * @param {{ timeoutMs?: number, apiToken?: string, fetchImpl?: typeof fetch, signal?: AbortSignal }} [options]
   * @returns {Promise<any>}
   */
  async function analyze(backendUrl, request, { timeoutMs = 25000, apiToken = "", fetchImpl = globalThis.fetch, signal } = {}) {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onCancel = () => controller.abort();
    if (signal) {
      if (signal.aborted) {
        controller.abort();
      } else {
        signal.addEventListener("abort", onCancel);
      }
    }
    /** @type {Record<string, string>} */
    const headers = { "Content-Type": "application/json" };
    if (typeof apiToken === "string" && apiToken.trim()) {
      headers["X-DarkLens-Token"] = apiToken.trim();
    }
    try {
      const response = await fetchImpl(backendUrl.replace(/\/+$/, "") + "/analyze", {
        method: "POST",
        headers,
        body: JSON.stringify(request),
        signal: controller.signal
      });
      if (!response.ok) {
        throw new RejectedError(response.status, (await response.text()).slice(0, 200));
      }
      return await response.json();
    } catch (err) {
      if (err instanceof RejectedError) {
        throw err;
      }
      if (timedOut) {
        throw new TimeoutError(timeoutMs);
      }
      throw new UnreachableError(err && /** @type {any} */ (err).message);
    } finally {
      clearTimeout(timer);
      if (signal) {
        signal.removeEventListener("abort", onCancel);
      }
    }
  }

  const api = { analyze, RejectedError, UnreachableError, TimeoutError };

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.DarkLensApi = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
