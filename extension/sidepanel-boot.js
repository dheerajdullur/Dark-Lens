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

  // A different tab, or the same tab reloaded: back to Start with the new page's context.
  if (isChromeExt) {
    const follow = () => controller.actions.goToScreen("start");
    chrome.tabs.onActivated.addListener(follow);
    chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
      if (changeInfo.status === "complete" || changeInfo.url) {
        follow();
      }
    });
  }
})();
