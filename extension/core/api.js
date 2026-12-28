/* Sends one request to the backend. A failed connection and a refused request are different errors,
 * so the panel can say which one happened. */
(function (root) {
  "use strict";

  class RejectedError extends Error {
    constructor(status, body) {
      super("The checker refused the request (HTTP " + status + ").");
      this.status = status;
      this.body = body;
    }
  }

  class UnreachableError extends Error {
    constructor(detail) {
      super("The checker could not be reached.");
      this.detail = detail ? String(detail) : "";
    }
  }

  async function requestJson(url, init, { timeoutMs = 4000, fetchImpl = globalThis.fetch, signal } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onCancel = () => controller.abort();
    if (signal) {
      signal.addEventListener("abort", onCancel);
    }
    try {
      const response = await fetchImpl(url, Object.assign({}, init, { signal: controller.signal }));
      if (!response.ok) {
        throw new RejectedError(response.status, (await response.text()).slice(0, 200));
      }
      return await response.json();
    } catch (err) {
      if (err instanceof RejectedError) {
        throw err;
      }
      throw new UnreachableError(err && err.message);
    } finally {
      clearTimeout(timer);
      if (signal) {
        signal.removeEventListener("abort", onCancel);
      }
    }
  }

  /* backendUrl: e.g. "http://127.0.0.1:8000" (no trailing path). */
  /* signal: an AbortController from the caller, so a scan can be cancelled while it waits. */
  async function analyze(backendUrl, request, { timeoutMs = 25000, fetchImpl = globalThis.fetch, signal } = {}) {
    return requestJson(
      backendUrl.replace(/\/+$/, "") + "/analyze",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request)
      },
      { timeoutMs, fetchImpl, signal }
    );
  }

  async function getHistory(backendUrl, productKey, { demo = false, timeoutMs = 4000, fetchImpl = globalThis.fetch, signal } = {}) {
    const base = backendUrl.replace(/\/+$/, "");
    const url = base + "/history/" + encodeURIComponent(String(productKey)) + "?demo=" + (demo ? "true" : "false");
    return requestJson(url, { method: "GET" }, { timeoutMs, fetchImpl, signal });
  }

  async function observeHistory(backendUrl, payload, { timeoutMs = 4000, fetchImpl = globalThis.fetch, signal } = {}) {
    const base = backendUrl.replace(/\/+$/, "");
    return requestJson(
      base + "/history/observe",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      },
      { timeoutMs, fetchImpl, signal }
    );
  }

  async function investigate(backendUrl, payload, { timeoutMs = 12000, fetchImpl = globalThis.fetch, signal } = {}) {
    const base = backendUrl.replace(/\/+$/, "");
    return requestJson(
      base + "/investigate",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      },
      { timeoutMs, fetchImpl, signal }
    );
  }

  const api = { analyze, getHistory, observeHistory, investigate, RejectedError, UnreachableError };

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.DarkLensApi = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
