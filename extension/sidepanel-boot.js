/**
 * DarkLens Chrome Side Panel — Boot Script
 *
 * As an extension, the panel runs on the live adapters (extension/adapters): they read the
 * active tab, mask its picture, call the backend and compare scans. Opened in a plain browser
 * tab without extension APIs (preview.html), it falls back to the mock adapters when loaded.
 */
(async function () {
  "use strict";

  function fallbackParseParams() {
    const search = new URLSearchParams(window.location.search);
    const widthNum = Number(search.get("width"));
    return {
      screen: search.get("screen") || "start",
      error: search.get("error") || "network",
      lang: search.get("lang") || "en-IN",
      width: [320, 360, 380, 420].includes(widthNum) ? widthNum : 380,
      forceDev: search.get("dev") === "1"
    };
  }

  function pageBaseOf(url) {
    if (!url) {
      return null;
    }
    try {
      const parsed = new URL(url);
      return parsed.origin + parsed.pathname;
    } catch (_) {
      return String(url).split(/[?#]/)[0];
    }
  }

  const params =
    window.DarkLensHarness && typeof window.DarkLensHarness.parseParams === "function"
      ? window.DarkLensHarness.parseParams()
      : fallbackParseParams();

  const isChromeExt =
    typeof chrome !== "undefined" &&
    Boolean(chrome.runtime && chrome.runtime.id) &&
    window.location.protocol === "chrome-extension:";
  const hasHarness = Boolean(
    window.DarkLensHarness && typeof window.DarkLensHarness.mountHarness === "function"
  );
  const showHarness = hasHarness && (!isChromeExt || params.forceDev);

  const config = window.DarkLensConfig || { backendUrl: "http://127.0.0.1:8000", apiToken: "" };
  if (typeof config.load === "function") {
    await config.load();
  }

  const harnessRoot = document.getElementById("dl-harness-root");
  const panelRoot = document.getElementById("dl-panel-root");
  const adapters =
    isChromeExt && window.DarkLensAdapters
      ? window.DarkLensAdapters.create({
          backendUrl: config.backendUrl,
          apiToken: config.apiToken || ""
        })
      : window.DarkLensMockAdapters && window.DarkLensMockAdapters.createMockAdapters();

  let harness = null;

  const controller = window.DarkLensApp.createController({
    mountEl: panelRoot,
    adapters,
    initialScreen: params.screen,
    initialErrorKind: params.error,
    initialLocale: params.lang,
    onOpenOptions: () => {
      if (typeof chrome !== "undefined" && chrome.runtime && typeof chrome.runtime.openOptionsPage === "function") {
        chrome.runtime.openOptionsPage();
      }
    },
    onStateChange: (pubState) => {
      if (harness) harness.sync(pubState);
    }
  });

  if (showHarness) {
    document.body.classList.add("dl-inline-harness");
    harness = window.DarkLensHarness.mountHarness({
      container: harnessRoot,
      frameEl: null,
      controller,
      initialWidth: params.width
    });
  } else {
    document.body.classList.add("dl-in-sidepanel");
  }

  controller.init();

  // A different active tab in this window, or a real navigation/reload of the active tab:
  // back to Start with the new page's context. Other windows, background tabs, and SPA
  // hash/query updates on the same origin + pathname never wipe an active review.
  if (isChromeExt) {
    let ownWindowId = null;
    let activeTabId = null;
    let activePageBase = null;

    const syncActiveTab = async () => {
      try {
        if (chrome.windows && typeof chrome.windows.getCurrent === "function") {
          const win = await chrome.windows.getCurrent();
          if (win && typeof win.id === "number") {
            ownWindowId = win.id;
          }
        }
      } catch (_) {
        // Ignore if windows API is unavailable.
      }
      try {
        const query =
          ownWindowId !== null
            ? { active: true, windowId: ownWindowId }
            : { active: true, currentWindow: true };
        const tabs = await chrome.tabs.query(query);
        const tab = tabs && tabs[0];
        if (tab) {
          if (ownWindowId === null && typeof tab.windowId === "number") {
            ownWindowId = tab.windowId;
          }
          if (activeTabId === null && typeof tab.id === "number") {
            activeTabId = tab.id;
            activePageBase = pageBaseOf(tab.url);
          }
        }
      } catch (_) {
        // Ignore transient tab query errors.
      }
    };

    chrome.tabs.onActivated.addListener((info) => {
      if (!info) {
        return;
      }
      if (ownWindowId !== null && typeof info.windowId === "number" && info.windowId !== ownWindowId) {
        return;
      }
      activeTabId = typeof info.tabId === "number" ? info.tabId : null;
      activePageBase = null;
      if (activeTabId !== null && typeof chrome.tabs.get === "function") {
        Promise.resolve(chrome.tabs.get(activeTabId)).then(
          (tab) => {
            if (tab && tab.id === activeTabId) {
              activePageBase = pageBaseOf(tab.url);
            }
          },
          () => {}
        );
      }
      controller.actions.goToScreen("start");
    });

    chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
      if (activeTabId === null || tabId !== activeTabId) {
        return;
      }
      if (ownWindowId !== null && tab && typeof tab.windowId === "number" && tab.windowId !== ownWindowId) {
        return;
      }
      if (!changeInfo) {
        return;
      }
      if (changeInfo.url) {
        const nextBase = pageBaseOf(changeInfo.url);
        if (nextBase && activePageBase && nextBase === activePageBase) {
          return;
        }
        activePageBase = nextBase;
        controller.actions.goToScreen("start");
        return;
      }
      if (changeInfo.status === "complete") {
        if (tab && tab.url) {
          activePageBase = pageBaseOf(tab.url);
        }
        controller.actions.goToScreen("start");
      }
    });

    syncActiveTab();

    // Hot-reload backendUrl (from chrome.storage.sync) and apiToken (from device-local chrome.storage.local).
    if (chrome.storage && chrome.storage.onChanged && typeof chrome.storage.onChanged.addListener === "function") {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (!changes) {
          return;
        }
        const urlChanged = areaName === "sync" && Boolean(changes.backendUrl);
        const tokenChanged = areaName === "local" && Boolean(changes.apiToken);
        if (!urlChanged && !tokenChanged) {
          return;
        }
        const defaultUrl = config.DEFAULT_BACKEND_URL || "http://127.0.0.1:8000";
        let backendUrl = config.backendUrl || defaultUrl;
        if (urlChanged) {
          const rawUrl = changes.backendUrl.newValue;
          const normalized =
            typeof config.normalizeBackendUrl === "function"
              ? config.normalizeBackendUrl(rawUrl)
              : typeof rawUrl === "string" && /^https:\/\//i.test(rawUrl.trim())
                ? rawUrl.trim().replace(/\/+$/, "")
                : null;
          backendUrl = normalized || defaultUrl;
        }
        let apiToken = typeof config.apiToken === "string" ? config.apiToken : "";
        if (tokenChanged) {
          apiToken = typeof changes.apiToken.newValue === "string" ? changes.apiToken.newValue.trim() : "";
        }
        config.backendUrl = backendUrl;
        config.apiToken = apiToken;
        if (adapters && typeof adapters.setConfig === "function") {
          adapters.setConfig({ backendUrl, apiToken });
        }
        if (controller && controller.actions && typeof controller.actions.showNotice === "function") {
          controller.actions.showNotice("Backend settings updated");
        }
      });
    }
  }
})();
