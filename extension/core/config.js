/* Where the backend listens. The laptop backend and the Cloud Run service answer the same two routes.
 * Remote backends must use https://; http:// is permitted only for localhost / 127.0.0.1 / [::1].
 * backendUrl is kept in chrome.storage.sync; apiToken is kept device-local in chrome.storage.local
 * (with automatic one-way migration if an older install stored apiToken in sync storage).
 * Tests may overwrite globalThis.DarkLensConfig = { backendUrl: "..." } directly; callers check
 * typeof DarkLensConfig.load === "function" before loading persisted user settings. */
(/** @param {any} root */ function (root) {
  "use strict";

  const DEFAULT_BACKEND_URL = "http://127.0.0.1:8000";

  /** @param {any} raw @returns {boolean} */
  function isLocalhostUrl(raw) {
    try {
      const parsed = raw instanceof URL ? raw : new URL(String(raw || "").trim());
      return (
        parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "localhost" ||
        parsed.hostname === "[::1]" ||
        parsed.hostname === "::1"
      );
    } catch (_) {
      return false;
    }
  }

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
      if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLocalhostUrl(parsed))) {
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
    isLocalhostUrl,
    normalizeBackendUrl,
    /**
     * Load backendUrl from sync storage and apiToken from device-local storage (migrating any
     * legacy sync apiToken into local storage and clearing it from sync).
     * @param {any} [storageOverride]
     * @param {any} [localStorageOverride]
     * @returns {Promise<{ backendUrl: string, apiToken: string }>}
     */
    async load(storageOverride, localStorageOverride) {
      const syncStorage =
        storageOverride ||
        (root.chrome && root.chrome.storage && root.chrome.storage.sync) ||
        null;
      const localStorage =
        localStorageOverride ||
        (storageOverride
          ? null
          : (root.chrome && root.chrome.storage && root.chrome.storage.local) || null);

      let backendUrl = normalizeBackendUrl(config.backendUrl) || DEFAULT_BACKEND_URL;
      let apiToken = typeof config.apiToken === "string" ? config.apiToken.trim() : "";
      let legacySyncToken = "";
      let sawLocalToken = false;

      if (localStorage && typeof localStorage.get === "function") {
        try {
          const localStored = await localStorage.get(["apiToken"]);
          if (localStored && typeof localStored === "object" && typeof localStored.apiToken === "string") {
            apiToken = localStored.apiToken.trim();
            sawLocalToken = true;
          }
        } catch (_) {
          // Keep current/default token when local storage is unavailable.
        }
      }

      if (syncStorage && typeof syncStorage.get === "function") {
        try {
          const stored = await syncStorage.get(["backendUrl", "apiToken"]);
          if (stored && typeof stored === "object") {
            const normalized = normalizeBackendUrl(stored.backendUrl);
            if (normalized) {
              backendUrl = normalized;
            }
            if (typeof stored.apiToken === "string" && stored.apiToken.trim()) {
              legacySyncToken = stored.apiToken.trim();
            }
          }
        } catch (_) {
          // Keep current/default configuration when sync storage is unavailable.
        }
      }

      if (!sawLocalToken && legacySyncToken) {
        apiToken = legacySyncToken;
        if (localStorage && typeof localStorage.set === "function") {
          try {
            await localStorage.set({ apiToken });
            if (syncStorage && typeof syncStorage.remove === "function") {
              await syncStorage.remove("apiToken");
            }
          } catch (_) {
            // Best-effort migration; token is still loaded in memory.
          }
        }
      } else if (sawLocalToken && legacySyncToken && syncStorage && typeof syncStorage.remove === "function") {
        try {
          await syncStorage.remove("apiToken");
        } catch (_) {
          // Best-effort cleanup of legacy synced token.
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
