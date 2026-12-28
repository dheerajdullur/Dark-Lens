/* Keeps the last scan of each page in chrome.storage.local.
 * storage: chrome.storage.local, or anything with the same get(key), get(null), set(object) and remove(keys). */
(/** @param {any} root */ function (root) {
  "use strict";

  const PREFIX = "scan:";
  const KEEP = 40;

  const TRACKING_PARAM_RE =
    /^(?:utm_\w+|gclid|fbclid|ref|qid|sr|lid|ssid|srsltid|marketplace|cmpid|_gl|spm|tag|mc_cid|mc_eid|igshid|yclid|pf_rd_\w+|pd_rd_\w+)$/i;

  /* The query tells products apart (?id=1 and ?id=2), but it can hold personal details, so only a
   * short hash of it is kept. Advertising tags do not make another page. */
  /** @param {URLSearchParams} params @returns {string} */
  function queryMark(params) {
    const kept = [...params].filter(([name]) => !TRACKING_PARAM_RE.test(name)).sort();
    let hash = 5381;
    for (const char of JSON.stringify(kept)) {
      hash = ((hash * 33) ^ (char.codePointAt(0) || 0)) >>> 0;
    }
    return kept.length ? "?" + hash.toString(36) : "";
  }

  /** @param {string} url @returns {string} */
  function key(url) {
    try {
      const parsed = new URL(String(url));
      return PREFIX + parsed.origin + parsed.pathname + queryMark(parsed.searchParams);
    } catch (_) {
      return PREFIX + String(url).split(/[?#]/)[0];
    }
  }

  /** @param {any} storage */
  function createStore(storage) {
    /** @param {string} url @returns {Promise<any>} */
    async function get(url) {
      const stored = await storage.get(key(url));
      return stored[key(url)] || null;
    }

    async function prune() {
      const all = await storage.get(null);
      const keys = Object.keys(all).filter((name) => name.startsWith(PREFIX));
      if (keys.length <= KEEP) {
        return;
      }
      keys.sort((a, b) => all[a].saved_at - all[b].saved_at);
      await storage.remove(keys.slice(0, keys.length - KEEP));
    }

    /** @param {string} url @param {any} record @returns {Promise<void>} */
    async function put(url, record) {
      await storage.set({ [key(url)]: record });
      await prune();
    }

    return { get, put };
  }

  const api = { createStore, PREFIX, KEEP };

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.DarkLensStore = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
