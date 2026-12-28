/**
 * DarkLens MV3 Service Worker
 *
 * Opens the side panel on toolbar icon click via chrome.action.onClicked so Chrome
 * grants temporary activeTab access to the current tab's main-frame origin.
 */
importScripts("badge.js");

function configureSidePanelBehavior() {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: false })
      .catch(() => {
        // Ignore on older Chrome builds without setPanelBehavior
      });
  }
}

configureSidePanelBehavior();

if (chrome.runtime && chrome.runtime.onInstalled) {
  chrome.runtime.onInstalled.addListener(() => {
    configureSidePanelBehavior();
  });
}

if (chrome.action && chrome.action.onClicked) {
  chrome.action.onClicked.addListener((tab) => {
    if (tab && tab.id && chrome.sidePanel && chrome.sidePanel.open) {
      chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
      if (chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage({ dl: "granted", tabId: tab.id }).catch(() => {});
      }
    }
  });
}
