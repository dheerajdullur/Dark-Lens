/* All browser and permission calls live outside the panel renderer. */
(function (root) {
  "use strict";
  const files = ["extension/core/parse.js","extension/core/deals.js","extension/shield.js"];
  const defaults = {enabled:false, alerts:true, marks:true};
  const PREFIX = "deal:v1:";

  async function readKey(storage, key) {
    if (!storage || !key || typeof storage.get !== "function") return undefined;
    const res = await storage.get(key).catch(() => null);
    return res && Object.prototype.hasOwnProperty.call(res, key) ? res[key] : undefined;
  }

  function create(session) {
    const {chrome, storage} = session;
    let current = null;

    async function context() {
      const tab = await root.DarkLensAdapterBase.activeTab(session);
      if (!tab?.url || !/^https?:\/\//.test(tab.url)) return {};
      const url = new URL(tab.url);
      const host = url.hostname;
      const supported = url.protocol === "https:" || ["127.0.0.1","localhost"].includes(host);
      const origin = url.protocol + "//" + host;
      return {tabId:tab.id, url:tab.url, host, supported, match:origin+"/*", key:"shield:"+origin};
    }

    async function enrichReport(report, site, sharedHistory, optedIn, shouldObserve) {
      if (!report) return report;
      const deals = root.DarkLensDeals;
      const api = root.DarkLensApi;
      const urlPublic = !site?.url || !deals?.isPublicOfferUrl || deals.isPublicOfferUrl(site.url);
      const isPublic = Boolean(report.isPublic) && urlPublic;
      if (!sharedHistory || !isPublic || !report.productKey || !session.backendUrl || !api || !deals) {
        if (!report.verdict && deals?.buyOrWaitVerdict) {
          return Object.assign({}, report, { verdict: deals.buyOrWaitVerdict(report) });
        }
        return report;
      }
      const isDemo = ["127.0.0.1", "localhost"].includes(site.host);
      const sharedSummary = await api.getHistory(session.backendUrl, report.productKey, {
        demo: isDemo,
        fetchImpl: session.fetchImpl
      }).catch(() => null);

      const stored = await readKey(storage, PREFIX + report.productKey);
      const localSamples = stored && Array.isArray(stored.samples) && stored.samples.length ? stored.samples : null;

      if (shouldObserve && optedIn === true && localSamples && deals.buildObservePayload) {
        const payload = deals.buildObservePayload(report.productKey, localSamples.at(-1), report, isDemo);
        if (payload) {
          await api.observeHistory(session.backendUrl, payload, {
            fetchImpl: session.fetchImpl
          }).catch(() => null);
        }
      }

      if (!sharedSummary || !localSamples) {
        if (!report.verdict && deals.buyOrWaitVerdict) {
          return Object.assign({}, report, { verdict: deals.buyOrWaitVerdict(report) });
        }
        return report;
      }

      const enriched = deals.assessWithShared(localSamples, sharedSummary);
      const origSignals = Array.isArray(report.signals) ? report.signals : [];
      const linkedMap = new Map(origSignals.map(s => [s.kind + "|" + s.title, Boolean(s.linked)]));
      const domOnly = origSignals.filter(s => s.kind === "extra" || s.kind === "fee");
      const mergedSignals = enriched.signals.map(s =>
        Object.assign({}, s, { linked: Boolean(linkedMap.get(s.kind + "|" + s.title)) })
      ).concat(domOnly);

      const canBeClear =
        (enriched.historySource?.tier === "local" ||
          enriched.historySource?.tier === "community" ||
          enriched.historySource?.tier === "demo_seeded") &&
        (enriched.dealQuality === "below_usual" || (enriched.dealQuality === "typical" && !enriched.unverifiedReference));
      const level = mergedSignals.some(s => s.strong) ? "high" :
        mergedSignals.length ? "review" :
        canBeClear ? "clear" : "idle";

      const merged = Object.assign({}, report, enriched, {
        signals: mergedSignals,
        level,
        productKey: report.productKey,
        isPublic: true
      });
      merged.verdict = deals.buyOrWaitVerdict(merged);
      if (site?.tabId != null && chrome?.runtime?.sendMessage) {
        chrome.runtime.sendMessage({
          dl: "badge",
          tabId: site.tabId,
          level: merged.level,
          count: mergedSignals.length
        }).catch(() => false);
      }
      return merged;
    }

    async function get() {
      const site = await context();
      const darkPref = await readKey(storage, "shieldTheme");
      const optInPref = await readKey(storage, "sharedHistoryOptIn");
      const sitePrefs = site.key ? await readKey(storage, site.key) : undefined;
      const isDemo = ["127.0.0.1", "localhost"].includes(site.host);
      const optedIn = typeof optInPref === "boolean" ? optInPref : undefined;
      const sharedHistory = optedIn !== undefined ? optedIn : isDemo;
      const status = {...defaults, ...(sitePrefs || {}), ...site, dark:!!darkPref, sharedHistory};
      if (site.tabId) {
        const rawReport = await chrome.tabs.sendMessage(site.tabId,{dl:"status"}).catch(()=>null);
        status.report = await enrichReport(rawReport, site, sharedHistory, optedIn, false);
      }
      current = status;
      return status;
    }
    async function configure(field, value) {
      const site = current;
      if (field === "dark") {
        await storage.set({shieldTheme:value});
        return get();
      }
      if (field === "sharedHistory") {
        await storage.set({sharedHistoryOptIn:Boolean(value)});
        return get();
      }
      if (!site?.supported) throw Error("Open a shop and click the toolbar icon.");
      // Request the exact host synchronously inside the user's click.
      if (field === "enabled" && value && site.host !== "127.0.0.1") {
        if (!await chrome.permissions.request({origins:[site.match]})) throw Error("Permission declined. Manual checks still work.");
      }
      const active = await context();
      if (active.key !== site.key || active.tabId !== site.tabId) throw Error("The page changed. Try again.");
      const prefs = {enabled:site.enabled, alerts:site.alerts, marks:site.marks, [field]:value};
      const id = site.key;
      if (field === "enabled") {
        const registered = await chrome.scripting.getRegisteredContentScripts({ids:[id]});
        if (value && !registered.length) {
          await chrome.scripting.registerContentScripts([{id, matches:[site.match], js:files, runAt:"document_idle"}]);
        }
        if (!value && registered.length) await chrome.scripting.unregisterContentScripts({ids:[id]});
      }
      await storage.set({[site.key]:prefs});
      if (field === "enabled" && value) {
        await chrome.scripting.executeScript({target:{tabId:site.tabId}, files});
        await chrome.tabs.sendMessage(site.tabId,{dl:"enable"});
      }
      if (field === "enabled" && !value && site.host !== "127.0.0.1") {
        await chrome.permissions.remove({origins:[site.match]});
      }
      return get();
    }
    async function scan() {
      const site = await context();
      if (!site.tabId) throw Error("No tab");
      try {
        await chrome.scripting.executeScript({target:{tabId:site.tabId}, files});
      } catch (err) {
        let recovered = false;
        if (
          site.supported &&
          site.match &&
          site.host !== "127.0.0.1" &&
          chrome?.permissions &&
          typeof chrome.permissions.contains === "function" &&
          typeof chrome.permissions.request === "function"
        ) {
          const already = await chrome.permissions.contains({ origins: [site.match] }).catch(() => false);
          if (!already) {
            const granted = await chrome.permissions.request({ origins: [site.match] }).catch(() => false);
            if (granted) {
              await chrome.scripting.executeScript({target:{tabId:site.tabId}, files});
              recovered = true;
            }
          }
        }
        if (!recovered) throw err;
      }
      const rawReport = await chrome.tabs.sendMessage(site.tabId,{dl:"scan"});
      const optInPref = await readKey(storage, "sharedHistoryOptIn");
      const isDemo = ["127.0.0.1", "localhost"].includes(site.host);
      const optedIn = typeof optInPref === "boolean" ? optInPref : undefined;
      const sharedHistory = optedIn !== undefined ? optedIn : isDemo;
      return enrichReport(rawReport, site, sharedHistory, optedIn, true);
    }
    async function send(dl, index) {
      const site = await context();
      if (site.tabId) return chrome.tabs.sendMessage(site.tabId,{dl,index}).catch(()=>null);
    }
    return {get, configure, scan, send};
  }
  root.DarkLensShield = {create};
  if (typeof module === "object" && module.exports) module.exports = root.DarkLensShield;
})(globalThis);
