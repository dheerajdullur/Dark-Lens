/**
 * DarkLens Chrome Side Panel — Boot Script
 *
 * As an extension, the panel runs on the live adapters (extension/adapters): they read the
 * active tab, mask its picture, call the backend and compare scans. Opened in a plain browser
 * tab without extension APIs (preview.html), it falls back to the mock adapters.
 */
(function () {
  "use strict";

  const params = window.DarkLensHarness.parseParams();
  const isChromeExt =
    typeof chrome !== "undefined" &&
    Boolean(chrome.runtime && chrome.runtime.id) &&
    window.location.protocol === "chrome-extension:";
  const showHarness = !isChromeExt || params.forceDev;

  const harnessRoot = document.getElementById("dl-harness-root");
  const panelRoot = document.getElementById("dl-panel-root");
  const adapters = isChromeExt && window.DarkLensAdapters
    ? window.DarkLensAdapters.create({ backendUrl: window.DarkLensConfig.backendUrl })
    : window.DarkLensMockAdapters.createMockAdapters();

  let harness = null;

  const controller = window.DarkLensApp.createController({
    mountEl: panelRoot,
    adapters,
    initialScreen: params.screen,
    initialErrorKind: params.error,
    initialLocale: params.lang,
    onStateChange: (pubState) => {
      if (harness) harness.sync(pubState);
    },
  });

  if (showHarness) {
    document.body.classList.add("dl-inline-harness");
    harness = window.DarkLensHarness.mountHarness({
      container: harnessRoot,
      frameEl: null,
      controller,
      initialWidth: params.width,
    });
  } else {
    document.body.classList.add("dl-in-sidepanel");
  }

  controller.init();

  // A different active tab, or the active tab reloaded: back to Start with the new page's context.
  // Background tab updates are ignored so they never wipe an active review or demo.
  if (isChromeExt) {
    chrome.runtime.onMessage.addListener((message,sender)=>{
      if (message && message.dl === "granted") {
        controller.actions.refreshGrant(message.tabId);
        return;
      }
      if (sender.tab && ["updated","evidence"].includes(message.dl)) {
        controller.actions.refreshShield(sender.tab.id,message.dl==="evidence");
      }
    });
    let activeTabId = null;
    const syncActiveTab = () => {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        activeTabId = tabs && tabs[0] ? tabs[0].id : null;
      });
    };
    syncActiveTab();
    chrome.tabs.onActivated.addListener((info) => {
      activeTabId = info && typeof info.tabId === "number" ? info.tabId : null;
      controller.actions.goToScreen("start");
    });
    chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
      if (activeTabId !== null && tabId !== activeTabId) {
        return;
      }
      if (changeInfo.status === "complete" || changeInfo.url) {
        controller.actions.goToScreen("start");
      }
    });
  }
})();
