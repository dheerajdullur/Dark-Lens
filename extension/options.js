/* DarkLens Extension Options Page logic. Zero inline scripts (strict MV3 CSP). */
(function (root) {
  "use strict";

  const Config = root.DarkLensConfig;
  const DEFAULT_URL = (Config && Config.DEFAULT_BACKEND_URL) || "http://127.0.0.1:8000";
  const TEST_TIMEOUT_MS = 8000;

  function isLocalhostUrl(normalizedUrl) {
    if (Config && typeof Config.isLocalhostUrl === "function") {
      return Config.isLocalhostUrl(normalizedUrl);
    }
    try {
      const parsed = new URL(normalizedUrl);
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

  function originPatternFor(normalizedUrl) {
    const parsed = new URL(normalizedUrl);
    return parsed.origin + "/*";
  }

  /* Requests optional host permission for any origin beyond the manifest's default host permission. */
  async function ensureHostPermission(normalizedUrl) {
    try {
      if (new URL(normalizedUrl).origin === new URL(DEFAULT_URL).origin) {
        return { granted: true, prompted: false };
      }
    } catch (_) {
      return { granted: false, prompted: false, error: "Invalid URL." };
    }
    const permissions = root.chrome && root.chrome.permissions;
    if (!permissions || typeof permissions.request !== "function") {
      return { granted: true, prompted: false };
    }
    const originPattern = originPatternFor(normalizedUrl);
    try {
      const granted = await permissions.request({ origins: [originPattern] });
      return { granted: Boolean(granted), prompted: true, originPattern };
    } catch (err) {
      return {
        granted: false,
        prompted: true,
        originPattern,
        error: err && err.message ? String(err.message) : "Host permission could not be requested."
      };
    }
  }

  async function probeBackend(normalizedUrl, token, fetchImpl, signal) {
    const fn = fetchImpl || root.fetch;
    const headers = {};
    if (token) {
      headers["X-DarkLens-Token"] = token;
    }
    let endpoint = normalizedUrl + "/readyz";
    let response = await fn(endpoint, { method: "GET", headers, signal });
    if (response.status === 404 || response.status === 405) {
      endpoint = normalizedUrl + "/healthz";
      response = await fn(endpoint, { method: "GET", headers, signal });
    }
    if (!response.ok) {
      if (response.status === 401) {
        return { tone: "danger", message: "Connected, but the server returned HTTP 401 Unauthorized. Check your API token." };
      }
      return { tone: "danger", message: "Server responded with HTTP " + response.status + "." };
    }
    let data = null;
    try {
      data = await response.json();
    } catch (_) {
      data = null;
    }
    if (data && data.auth_required === true && !token) {
      return {
        tone: "warn",
        message: "Reachable, but this backend requires an API token (auth_required: true). Enter your API token above before scanning."
      };
    }
    const parts = [];
    if (data && data.status) parts.push("status: " + data.status);
    if (data && typeof data.gemini === "boolean") parts.push("Gemini: " + (data.gemini ? "ready" : "not configured"));
    if (data && data.model) parts.push("model: " + data.model);
    if (data && typeof data.auth_required === "boolean") parts.push("auth: " + (data.auth_required ? "token required" : "open"));
    if (data && data.gemini === false) {
      return {
        tone: "warn",
        message: "Reachable (" + (parts.length ? parts.join(" · ") : "deterministic checks only") + "). Set GEMINI_API_KEY on the server for wording checks."
      };
    }
    return {
      tone: "ok",
      message: parts.length ? "Healthy (" + parts.join(" · ") + ")." : "Connected to " + endpoint + "."
    };
  }

  async function saveToStorage(backendUrl, apiToken) {
    const syncStorage = root.chrome && root.chrome.storage && root.chrome.storage.sync;
    const localStorage = root.chrome && root.chrome.storage && root.chrome.storage.local;
    if (syncStorage && typeof syncStorage.set === "function") {
      await syncStorage.set({ backendUrl });
      if (typeof syncStorage.remove === "function") {
        await syncStorage.remove("apiToken");
      }
    }
    if (localStorage && typeof localStorage.set === "function") {
      await localStorage.set({ apiToken });
    }
    if (Config) {
      Config.backendUrl = backendUrl;
      Config.apiToken = apiToken;
    }
  }

  function init() {
    if (typeof document === "undefined") {
      return;
    }
    const form = document.getElementById("options-form");
    const urlInput = document.getElementById("backend-url");
    const tokenInput = document.getElementById("api-token");
    const toggleTokenBtn = document.getElementById("toggle-token");
    const presetLocalBtn = document.getElementById("preset-local");
    const presetCloudBtn = document.getElementById("preset-cloud");
    const saveBtn = document.getElementById("save-btn");
    const testBtn = document.getElementById("test-btn");
    const resetBtn = document.getElementById("reset-btn");
    const statusBox = document.getElementById("status-box");

    if (!form || !urlInput || !tokenInput || !statusBox) {
      return;
    }

    function setStatus(tone, message) {
      statusBox.dataset.visible = "true";
      statusBox.dataset.tone = tone || "info";
      statusBox.textContent = message;
    }

    function syncPresetButtons(currentUrl) {
      const normalized = Config.normalizeBackendUrl(currentUrl);
      const isDefault = normalized === DEFAULT_URL;
      presetLocalBtn.setAttribute("aria-pressed", isDefault ? "true" : "false");
      presetCloudBtn.setAttribute("aria-pressed", !isDefault ? "true" : "false");
    }

    function readValidatedUrl() {
      const raw = urlInput.value.trim();
      const normalized = Config.normalizeBackendUrl(raw);
      if (!normalized) {
        if (/^http:\/\//i.test(raw) && !isLocalhostUrl(raw)) {
          setStatus(
            "danger",
            "Remote backend URLs must use https:// (http:// is allowed only for localhost / 127.0.0.1)."
          );
        } else {
          setStatus(
            "danger",
            "Enter a valid https:// backend URL (or http://127.0.0.1 / http://localhost for local dev)."
          );
        }
        urlInput.focus();
        return null;
      }
      return normalized;
    }

    presetLocalBtn.addEventListener("click", () => {
      urlInput.value = DEFAULT_URL;
      syncPresetButtons(DEFAULT_URL);
      setStatus("info", "Localhost preset selected. Press Save settings to persist.");
    });

    presetCloudBtn.addEventListener("click", () => {
      if (Config.normalizeBackendUrl(urlInput.value) === DEFAULT_URL) {
        urlInput.value = "https://";
      }
      syncPresetButtons(urlInput.value);
      urlInput.focus();
      urlInput.setSelectionRange(urlInput.value.length, urlInput.value.length);
      setStatus("info", "Enter your Cloud Run HTTPS service URL, then test or save.");
    });

    urlInput.addEventListener("input", () => {
      syncPresetButtons(urlInput.value);
    });

    toggleTokenBtn.addEventListener("click", () => {
      const showing = tokenInput.type === "text";
      tokenInput.type = showing ? "password" : "text";
      toggleTokenBtn.textContent = showing ? "Show" : "Hide";
      toggleTokenBtn.setAttribute("aria-pressed", showing ? "false" : "true");
    });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const normalized = readValidatedUrl();
      if (!normalized) {
        return;
      }
      const token = tokenInput.value.trim();
      saveBtn.disabled = true;
      try {
        const perm = await ensureHostPermission(normalized);
        if (!perm.granted) {
          setStatus(
            "warn",
            "Host permission for " +
              (perm.originPattern || normalized) +
              " was not granted" +
              (perm.error ? " (" + perm.error + ")" : "") +
              ". DarkLens needs permission for that origin to contact the backend."
          );
          return;
        }
        await saveToStorage(normalized, token);
        urlInput.value = normalized;
        tokenInput.value = token;
        syncPresetButtons(normalized);
        setStatus("ok", "Saved settings for " + normalized + ".");
      } catch (err) {
        setStatus("danger", "Could not save settings: " + ((err && err.message) || "unknown error"));
      } finally {
        saveBtn.disabled = false;
      }
    });

    testBtn.addEventListener("click", async () => {
      const normalized = readValidatedUrl();
      if (!normalized) {
        return;
      }
      const token = tokenInput.value.trim();
      testBtn.disabled = true;
      setStatus("info", "Testing connection to " + normalized + "/readyz...");
      try {
        const perm = await ensureHostPermission(normalized);
        if (!perm.granted) {
          setStatus(
            "warn",
            "Permission denied for " +
              (perm.originPattern || normalized) +
              ". Grant host access to test this endpoint."
          );
          return;
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TEST_TIMEOUT_MS);
        try {
          const result = await probeBackend(normalized, token, root.fetch, controller.signal);
          setStatus(result.tone, result.message);
        } finally {
          clearTimeout(timer);
        }
      } catch (err) {
        const detail = err && err.name === "AbortError" ? "Timed out after 8 seconds." : (err && err.message) || "Network error.";
        setStatus("danger", "Could not reach " + normalized + "/readyz — " + detail);
      } finally {
        testBtn.disabled = false;
      }
    });

    resetBtn.addEventListener("click", async () => {
      resetBtn.disabled = true;
      try {
        await saveToStorage(DEFAULT_URL, "");
        urlInput.value = DEFAULT_URL;
        tokenInput.value = "";
        syncPresetButtons(DEFAULT_URL);
        setStatus("ok", "Reset to defaults (" + DEFAULT_URL + ", no API token).");
      } catch (err) {
        setStatus("danger", "Could not reset settings: " + ((err && err.message) || "unknown error"));
      } finally {
        resetBtn.disabled = false;
      }
    });

    (async () => {
      const loaded = typeof Config.load === "function" ? await Config.load() : { backendUrl: DEFAULT_URL, apiToken: "" };
      urlInput.value = loaded.backendUrl || DEFAULT_URL;
      tokenInput.value = loaded.apiToken || "";
      syncPresetButtons(urlInput.value);
    })();
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", init);
    } else {
      init();
    }
  }

  const api = { isLocalhostUrl, originPatternFor, ensureHostPermission, probeBackend };
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.DarkLensOptions = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
