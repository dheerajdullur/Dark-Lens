/* DarkLens adapters for the side panel: one bundle with the four services the panel's controller
 * calls. Thin wrappers over extension/core; all state between calls lives in one session object.
 *
 *   DarkLensAdapters.create({ chrome, backendUrl, storage?, fetchImpl?, now? })
 *     -> { isMock: false, adapterLabel, pageReader, privacyMasker, analyzerClient, comparisonProvider }
 *   passes DarkLensInterfaces.assertAdapterContract when that file is loaded first.
 *
 * Classic namespaced scripts, no ES modules, no build step. Load core/parse.js, core/payload.js,
 * core/store.js, core/api.js, core/mask.js, core/tabReader.js, then adapters/errors.js, the four
 * adapters and this file. Nothing here imports mock-data: no sample value can reach a real scan. */
(function (/** @type {any} */ root) {
  "use strict";

  function normalizeBackendUrl(raw) {
    if (root.DarkLensConfig && typeof root.DarkLensConfig.normalizeBackendUrl === "function") {
      return root.DarkLensConfig.normalizeBackendUrl(raw);
    }
    if (typeof raw !== "string") {
      return null;
    }
    const trimmed = raw.trim();
    if (!trimmed) {
      return null;
    }
    try {
      const parsed = new URL(trimmed);
      const isLocal =
        parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "localhost" ||
        parsed.hostname === "[::1]" ||
        parsed.hostname === "::1";
      if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLocal)) {
        return null;
      }
      return parsed.origin + parsed.pathname.replace(/\/+$/, "");
    } catch (_) {
      return null;
    }
  }

  function create(options) {
    const o = options || {};
    const session = {
      chrome: o.chrome || root.chrome,
      backendUrl: o.backendUrl,
      apiToken: o.apiToken || "",
      storage: o.storage || (root.chrome && root.chrome.storage && root.chrome.storage.local),
      fetchImpl: o.fetchImpl || root.fetch,
      maskImpl: o.maskImpl || root.DarkLensMask.mask,
      now: o.now || Date.now,
      timerGapMs: o.timerGapMs === undefined ? 4000 : o.timerGapMs,
      timeoutMs: o.timeoutMs || root.DarkLensAnalyzerClient.TIMEOUT_MS,
      tab: null, // { id, windowId, url, title }: the page the panel is looking at
      page: null, // the last readSnapshot
      regions: [],
      viewport: null,
      capture: null, // the raw tab picture; never leaves the browser
      maskedCache: null,
      maskedDataUrl: null,
      timerSamples: null,
      switches: new Map(), // field id -> shown again (text regions only)
      scan: null, // { scan_id, document_id, revision, offer_ref } of the scan in progress
      revisions: new Map(), // document_id -> latest revision
      lastResult: null, // the last analyze result for this page
      lastScan: null, // { page, request, result } of the last check that came from the backend
      lastError: null
    };

    const bundle = {
      isMock: false,
      adapterLabel: "DarkLens live adapters",
      pageReader: root.DarkLensPageReader.create(session),
      privacyMasker: root.DarkLensPrivacyMasker.create(session),
      analyzerClient: root.DarkLensAnalyzerClient.create(session),
      comparisonProvider: root.DarkLensComparisonProvider.create(session),
      setConfig(patch) {
        if (!patch || typeof patch !== "object") {
          return { backendUrl: session.backendUrl, apiToken: session.apiToken };
        }
        if (typeof patch.backendUrl === "string") {
          const normalized = normalizeBackendUrl(patch.backendUrl);
          if (normalized) {
            session.backendUrl = normalized;
          }
        }
        if (typeof patch.apiToken === "string") {
          session.apiToken = patch.apiToken.trim();
        }
        return { backendUrl: session.backendUrl, apiToken: session.apiToken };
      }
    };
    return root.DarkLensInterfaces ? root.DarkLensInterfaces.assertAdapterContract(bundle) : bundle;
  }

  /* The page the panel is looking at: the active tab. When the panel itself is open in a tab, the
   * most recently used other tab of that window. */
  async function activeTab(session) {
    const chrome = session.chrome;
    const own = "chrome-extension://" + chrome.runtime.id + "/";
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && !(tab.url || "").startsWith(own)) {
      return tab;
    }
    const others = (await chrome.tabs.query({ currentWindow: true }))
      .filter((other) => !(other.url || "").startsWith(own))
      .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
    return others[0] || tab || null;
  }

  function documentIdOf(url) {
    let h = 5381;
    for (const ch of String(url).split("#")[0]) {
      h = ((h << 5) + h + ch.codePointAt(0)) >>> 0;
    }
    return "d-" + h.toString(36);
  }

  /* A new scan identity for a page. The revision counts scans of this page; an answer for an older
   * revision is stale and gets dropped. */
  function beginScan(session, url) {
    const documentId = documentIdOf(url);
    const revision = (session.revisions.get(documentId) || 0) + 1;
    session.revisions.set(documentId, revision);
    const scan = {
      schema_version: root.DarkLensTypes ? root.DarkLensTypes.SCHEMA_VERSION : "1.0",
      scan_id: "s-" + Math.random().toString(36).slice(2, 10) + session.now().toString(36),
      document_id: documentId,
      revision,
      offer_ref: documentId
    };
    session.scan = scan;
    return scan;
  }

  function isLatest(session, scan) {
    return session.revisions.get(scan.document_id) === scan.revision;
  }

  function stageOf(pageType) {
    return pageType === "checkout" ? "CHECKOUT" : pageType === "sale" ? "SALE" : "NOT READ YET";
  }

  const api = { create };
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.DarkLensAdapterBase = { activeTab, documentIdOf, beginScan, isLatest, stageOf };
  root.DarkLensAdapters = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
