/**
 * DarkLens UI — Header, Sample-Data Strip & Footer
 */
(function (global) {
  "use strict";

  const { el, createBrandIcon, createSettingsIcon } = global.DarkLensHelpers;
  const { getStrings } = global.DarkLensI18n;

  const LOCALE_LABELS = Object.freeze([
    { code: "en-IN", short: "EN", aria: "Switch language to English" },
    { code: "hi-IN", short: "हिं", aria: "भाषा हिन्दी में बदलें" },
    { code: "te-IN", short: "తె", aria: "భాషను తెలుగులోకి మార్చండి" },
  ]);

  function renderHeader(state, actions) {
    const t = getStrings(state.locale);
    const showSettings = !state.isMock && typeof actions.openOptions === "function";

    return el("header", { className: "dl-header" }, [
      el("div", { className: "dl-brand" }, [
        el("div", { className: "dl-brand-mark" }, [createBrandIcon()]),
        el("div", { className: "dl-brand-text" }, [
          el("div", { className: "dl-brand-name", text: "DarkLens" }),
          el("div", { className: "dl-brand-sub", text: t.appSub }),
        ]),
      ]),
      state.isMock
        ? el(
            "div",
            {
              className: "dl-lang-switch",
              role: "group",
              "aria-label": "Display language",
            },
            LOCALE_LABELS.map((loc) =>
              el("button", {
                type: "button",
                className: "dl-lang-btn",
                "aria-pressed": state.locale === loc.code ? "true" : "false",
                "aria-label": loc.aria,
                text: loc.short,
                onclick: () => actions.setLocale(loc.code),
              }),
            ),
          )
        : showSettings
          ? el(
              "button",
              {
                type: "button",
                className: "dl-icon-btn",
                "aria-label": "Backend settings",
                title: "Backend settings",
                onclick: () => actions.openOptions(),
              },
              [createSettingsIcon()],
            )
          : null,
    ]);
  }

  function renderMockStrip(state) {
    if (!state.isMock) return null;
    const t = getStrings(state.locale);
    return el("div", { className: "dl-mock-strip", role: "note" }, [
      el("span", { className: "dl-mock-dot", text: t.mockBanner }),
      el("span", { className: "dl-mono", text: `rev ${state.context.revision}` }),
    ]);
  }

  function renderFooter(state) {
    const t = getStrings(state.locale);
    const modeText =
      state.screen === "results" && state.results && state.results.mode === "cloud-deep-scan"
        ? t.footerCloud
        : t.footerLocal;

    return el("footer", { className: "dl-footer" }, [
      el("span", { text: modeText }),
      el("span", {
        className: "dl-mono",
        text: state.isMock ? t.footerMock : "Adapter: live",
      }),
    ]);
  }

  global.DarkLensChrome = Object.freeze({
    renderHeader,
    renderMockStrip,
    renderFooter,
  });
})(typeof globalThis !== "undefined" ? globalThis : window);
