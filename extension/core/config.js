/* Where the backend listens. The laptop backend and the Cloud Run service answer the same two routes.
 * Tests may overwrite globalThis.DarkLensConfig = { backendUrl: "..." } directly; callers check
 * typeof DarkLensConfig.load === "function" before loading persisted user settings. */
(/** @param {any} root */ function (root) {
  "use strict";

  const DEFAULT_BACKEND_URL = "http://127.0.0.1:8000";

  /** @param {any} raw @returns {string | null} */
  function normalizeBackendUrl(raw) {
    if (typeof raw !== "string") {
      return null;
    }
    const trimmed = raw.trim();
    if (!trimmed) {
      return null;
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return null;
      }
      const path = parsed.pathname.replace(/\/+$/, "");
      return parsed.origin + path;
    } catch (_) {
      return null;
    }
  }

  const config = {
    backendUrl: DEFAULT_BACKEND_URL,
    apiToken: "",
    DEFAULT_BACKEND_URL,
    normalizeBackendUrl,
    /** @param {any} [storageOverride] @returns {Promise<{ backendUrl: string, apiToken: string }>} */
    async load(storageOverride) {
      const storage =
        storageOverride ||
        (root.chrome && root.chrome.storage && root.chrome.storage.sync) ||
        null;
      let backendUrl = normalizeBackendUrl(config.backendUrl) || DEFAULT_BACKEND_URL;
      let apiToken = typeof config.apiToken === "string" ? config.apiToken.trim() : "";

      if (storage && typeof storage.get === "function") {
        try {
          const stored = await storage.get(["backendUrl", "apiToken"]);
          if (stored && typeof stored === "object") {
            const normalized = normalizeBackendUrl(stored.backendUrl);
            if (normalized) {
              backendUrl = normalized;
            }
            if (typeof stored.apiToken === "string") {
              apiToken = stored.apiToken.trim();
            }
          }
        } catch (_) {
          // Keep current/default configuration when sync storage is unavailable.
        }
      }

      config.backendUrl = backendUrl;
      config.apiToken = apiToken;
      return { backendUrl, apiToken };
    }
  };

  if (typeof module === "object" && module.exports) {
    module.exports = config;
  }
  root.DarkLensConfig = config;
})(typeof globalThis !== "undefined" ? globalThis : this);
