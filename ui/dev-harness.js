/**
 * DarkLens Dev Harness — Quick State Switcher for Normal Browser Tab Preview
 *
 * Strictly dev/preview scaffolding. Automatically hidden when running inside
 * Chrome's native extension Side Panel unless ?dev=1 is passed.
 */
(function (/** @type {any} */ global) {
  "use strict";

  const { el } = global.DarkLensHelpers;
  const { SCREENS } = global.DarkLensTypes;

  const SCREEN_BUTTONS = Object.freeze([
    { id: SCREENS.START, label: "1. Start" },
    { id: SCREENS.LOADING, label: "2. Loading" },
    { id: SCREENS.MASKED_PREVIEW, label: "3. Masked Preview" },
    { id: SCREENS.RESULTS, label: "4. Results" },
    { id: SCREENS.BEFORE_AFTER, label: "5. Before & After" },
    { id: SCREENS.NOTHING_FOUND, label: "6. Nothing Found" },
    { id: SCREENS.ERRORS, label: "7. Errors" },
  ]);

  const WIDTH_PRESETS = Object.freeze([320, 360, 380, 420]);

  function parseParams() {
    const params = new URLSearchParams(window.location.search);
    const widthNum = Number(params.get("width"));
    return {
      screen: params.get("screen") || SCREENS.START,
      error: params.get("error") || "network",
      lang: params.get("lang") || "en-IN",
      width: WIDTH_PRESETS.includes(widthNum) ? widthNum : 380,
      forceDev: params.get("dev") === "1",
    };
  }

  function updateUrl(state, width) {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("screen", state.screen);
      if (state.screen === SCREENS.ERRORS) {
        url.searchParams.set("error", state.errorKind);
      } else {
        url.searchParams.delete("error");
      }
      if (state.locale && state.locale !== "en-IN") {
        url.searchParams.set("lang", state.locale);
      } else {
        url.searchParams.delete("lang");
      }
      if (width && width !== 380) {
        url.searchParams.set("width", String(width));
      } else {
        url.searchParams.delete("width");
      }
      window.history.replaceState(null, "", url.toString());
    } catch (_) {
      // Ignore history restrictions on unusual origins
    }
  }

  function mountHarness(options) {
    const container = options.container;
    const frameEl = options.frameEl || null;
    const controller = options.controller;
    let currentWidth = options.initialWidth || 380;

    function applyWidth(w) {
      currentWidth = w;
      if (frameEl) {
        frameEl.style.width = `${w}px`;
      }
      renderBar(controller.getPublicState());
      updateUrl(controller.getPublicState(), currentWidth);
    }

    function renderBar(pubState) {
      const topRow = el("div", { className: "dl-harness-top" }, [
        el("div", { className: "dl-harness-title" }, [
          el("span", { text: "⚙ Beta UI Preview" }),
          el("span", { style: { color: "#9cb7b2", fontWeight: "500" }, text: "· no backend" }),
        ]),
        frameEl
          ? el("div", { className: "dl-harness-widths", role: "group", "aria-label": "Panel width" }, [
              el("span", { className: "dl-harness-label", text: "Width:" }),
              ...WIDTH_PRESETS.map((w) =>
                el("button", {
                  type: "button",
                  className: "dl-h-btn",
                  "aria-pressed": currentWidth === w ? "true" : "false",
                  text: `${w}px`,
                  onclick: () => applyWidth(w),
                }),
              ),
            ])
          : null,
      ]);

      const pillRow = el(
        "div",
        { className: "dl-harness-pills", role: "navigation", "aria-label": "Jump to screen" },
        SCREEN_BUTTONS.map((btn) =>
          el("button", {
            type: "button",
            className: "dl-h-btn",
            "aria-pressed": pubState.screen === btn.id ? "true" : "false",
            text: btn.label,
            onclick: () => controller.actions.goToScreen(btn.id),
          }),
        ),
      );

      container.replaceChildren(el("div", { className: "dl-harness" }, [topRow, pillRow]));
    }

    if (frameEl) {
      frameEl.style.width = `${currentWidth}px`;
    }

    renderBar(controller.getPublicState());

    return {
      sync(pubState) {
        renderBar(pubState);
        updateUrl(pubState, currentWidth);
      },
    };
  }

  global.DarkLensHarness = Object.freeze({
    parseParams,
    mountHarness,
  });
})(typeof globalThis !== "undefined" ? globalThis : window);
