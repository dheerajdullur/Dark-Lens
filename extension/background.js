/**
 * DarkLens MV3 Service Worker (Entry Point Stub)
 *
 * Keeps side-panel opening wired to the toolbar icon click so Chrome grants
 * temporary activeTab access to the current tab's main-frame origin.
 *
 * Note: Content-script reading, DPR-scaled redaction, and backend calls are
 * intentionally excluded here while the backend is being rewritten separately.
 */
chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: true })
      .catch(() => {
        // Ignore on older Chrome builds without setPanelBehavior
      });
  }
});
