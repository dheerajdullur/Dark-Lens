/* All browser and permission calls live outside the panel renderer. */
(function (root) {
  "use strict";
  const files = ["extension/core/parse.js","extension/core/deals.js","extension/shield.js"];
  const defaults = {enabled:false, alerts:true, marks:true};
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
      return {tabId:tab.id, host, supported, match:origin+"/*", key:"shield:"+origin};
    }
    async function get() {
      const site = await context();
      const prefs = await storage.get(["shieldTheme",site.key || "shield:"]);
      const status = {...defaults,...prefs[site.key],...site, dark:!!prefs.shieldTheme};
      if (site.tabId) status.report = await chrome.tabs.sendMessage(site.tabId,{dl:"status"}).catch(()=>null);
      current = status;
      return status;
    }
    async function configure(field, value) {
      const site = current;
      if (field === "dark") {
        await storage.set({shieldTheme:value});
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
      await chrome.scripting.executeScript({target:{tabId:site.tabId}, files});
      return chrome.tabs.sendMessage(site.tabId,{dl:"scan"});
    }
    async function send(dl, index) {
      const site = await context();
      if (site.tabId) return chrome.tabs.sendMessage(site.tabId,{dl,index}).catch(()=>null);
    }
    return {get, configure, scan, send};
  }
  root.DarkLensShield = {create};
})(globalThis);
