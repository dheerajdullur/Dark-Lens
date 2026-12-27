/**
 * DarkLens MV3 Service Worker
 *
 * Opens the side panel on toolbar icon click so Chrome grants temporary
 * activeTab access to the current tab's main-frame origin.
 */
importScripts("badge.js");
chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: true })
      .catch(() => {
        // Ignore on older Chrome builds without setPanelBehavior
      });
  }
});
