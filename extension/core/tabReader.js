/* Reads and outlines a page in a tab through chrome.scripting.
 * Shared by the engine (the beta panel) and the adapters. No markup, no styling. */
(function (root) {
  "use strict";

  // Injected into the tab's isolated world on first use, in this order. The folder is this file's
  // own folder inside the extension ("core/" here, "extension/core/" in the side panel build), read
  // from the script's URL; under node --test there is no page and the name is only a label.
  const HERE = typeof document !== "undefined" && document.currentScript
    ? document.currentScript.src.replace(/^[\w-]+:\/\/[^/]+\//, "").replace(/[^/]*$/, "")
    : "core/";
  const PAGE_FILES = ["parse.js", "highlight.js", "extract.js"].map((name) => HERE + name);
  // Pages no extension may read.
  const RESTRICTED = /^(?:chrome|chrome-extension|devtools|edge|about|view-source|moz-extension):|^https:\/\/chromewebstore\.google\.com\//;

  /* Reads the page now, without waiting for it to finish loading: a shop page with a connection
   * that never closes would otherwise keep the caller waiting for good.
   * Rejects when the extension may not read the tab. */
  async function read(chrome, tabId) {
    const target = { tabId };
    const probe = await chrome.scripting.executeScript({ target, injectImmediately: true, func: () => Boolean(globalThis.darklens) });
    if (!probe[0].result) {
      await chrome.scripting.executeScript({ target, injectImmediately: true, files: PAGE_FILES });
    }
    const [{ result }] = await chrome.scripting.executeScript({ target, injectImmediately: true, func: () => globalThis.darklens.describe() });
    return result;
  }

  /* The private regions as the page lies right now, to be measured just before a capture. */
  async function measureRegions(chrome, tabId) {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId },
      injectImmediately: true,
      func: () => globalThis.darklens.regions()
    });
    return result;
  }

  /* Two readings of the page's countdown, gapMs apart, for a check made on the device. */
  async function timerSamples(chrome, tabId, gapMs) {
    const target = { tabId };
    const sample = () =>
      chrome.scripting
        .executeScript({ target, injectImmediately: true, func: () => ({ at: Date.now(), timer: globalThis.darklens.timer() }) })
        .then(([injected]) => injected.result);
    const first = await sample();
    await new Promise((resolve) => setTimeout(resolve, gapMs === undefined ? 4000 : gapMs));
    return [first, await sample()];
  }

  /* Draws an outline around each control id; focusId, if given, is scrolled to and marked. */
  async function outline(chrome, tabId, ids, focusId) {
    if (!ids.length) {
      return;
    }
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        injectImmediately: true,
        func: (ids, focusId) => globalThis.darklens.highlight(ids, focusId),
        args: [ids, focusId || null]
      });
    } catch (_) {
      // The page went away or is not readable: there is nothing to outline.
    }
  }

  async function clear(chrome, tabId) {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, injectImmediately: true, func: () => globalThis.darklens.clearHighlight() });
    } catch (_) {
      // Nothing was outlined, or the page is gone.
    }
  }

  /* "host/path" for a page's URL, the way the panel names a page. */
  function label(url) {
    try {
      const parsed = new URL(url);
      return parsed.host + parsed.pathname;
    } catch (_) {
      return url;
    }
  }

  const api = { PAGE_FILES, RESTRICTED, read, timerSamples, measureRegions, outline, clear, label };

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.DarkLensTabReader = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
