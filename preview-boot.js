/**
 * DarkLens Standalone Browser Tab Preview — Boot Script
 *
 * Mounts the exact same Side Panel UI inside a centered phone-width frame
 * (320 / 360 / 380 / 420px) with the 7-screen dev state switcher and zero
 * backend dependency.
 */
(function () {
  "use strict";

  const params = window.DarkLensHarness.parseParams();
  const harnessRoot = document.getElementById("dl-harness-root");
  const frameEl = document.getElementById("dl-preview-frame");
  const panelRoot = document.getElementById("dl-panel-root");
  const adapters = window.DarkLensMockAdapters.createMockAdapters();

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

  harness = window.DarkLensHarness.mountHarness({
    container: harnessRoot,
    frameEl,
    controller,
    initialWidth: params.width,
  });

  controller.init();
})();
