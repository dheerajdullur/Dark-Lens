/* Draws an outline around controls on the page. Injected into the tab's isolated world with extract.js.
 *
 * The outline lives in a closed shadow root of its own, so the page's styles cannot change it. It
 * takes no space and takes no clicks. It follows the page while it scrolls and goes away by itself. */
(/** @param {any} root */ function (root) {
  "use strict";

  const HOLD_MS = 30000;
  const CSS =
    ":host { all: initial; display: block; position: fixed; inset: 0; pointer-events: none; z-index: 2147483647; }" +
    ".outline { position: absolute; left: 0; top: 0; box-sizing: border-box; border: 3px solid #4f46e5; border-radius: 6px;" +
    " box-shadow: 0 0 0 6px rgba(79, 70, 229, 0.18); }" +
    ".outline.focus { border-color: #b45309; box-shadow: 0 0 0 6px rgba(180, 83, 9, 0.25); }";

  /** @type {HTMLElement | null} */
  let host = null;
  /** @type {Array<{ el: Element, outline: HTMLElement }>} */
  let frames = [];
  /** @type {ReturnType<typeof setTimeout> | null} */
  let expiry = null;
  /** @type {number | null} */
  let rafId = null;
  /** @type {ResizeObserver | null} */
  let resizeObserver = null;
  let listening = false;

  function schedulePosition() {
    if (!host || rafId !== null) {
      return;
    }
    rafId = requestAnimationFrame(() => {
      rafId = null;
      if (host) {
        position();
      }
    });
  }

  /* items: [{ el, focus }] */
  /** @param {Array<{ el: Element, focus?: boolean }>} items */
  function show(items) {
    clear();
    if (!items.length) {
      return;
    }
    host = document.createElement("div");
    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = CSS;
    shadow.appendChild(style);
    for (const item of items) {
      const outline = document.createElement("div");
      outline.className = item.focus ? "outline focus" : "outline";
      shadow.appendChild(outline);
      frames.push({ el: item.el, outline });
    }
    document.documentElement.appendChild(host);
    position();
    window.addEventListener("scroll", schedulePosition, { capture: true, passive: true });
    document.addEventListener("scroll", schedulePosition, { capture: true, passive: true });
    window.addEventListener("resize", schedulePosition, { passive: true });
    listening = true;
    if (typeof ResizeObserver === "function") {
      resizeObserver = new ResizeObserver(schedulePosition);
      for (const frame of frames) {
        try {
          resizeObserver.observe(frame.el);
        } catch (_) {
          // Ignore non-observable nodes
        }
      }
    }
    expiry = setTimeout(clear, HOLD_MS);
    if (items.length === 1 && items[0].focus) {
      items[0].el.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }

  function position() {
    for (const frame of frames) {
      const rect = frame.el.getBoundingClientRect();
      frame.outline.style.width = rect.width + "px";
      frame.outline.style.height = rect.height + "px";
      frame.outline.style.transform = "translate(" + rect.left + "px, " + rect.top + "px)";
    }
  }

  function clear() {
    if (expiry !== null) {
      clearTimeout(expiry);
      expiry = null;
    }
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (listening) {
      window.removeEventListener("scroll", schedulePosition, { capture: true });
      document.removeEventListener("scroll", schedulePosition, { capture: true });
      window.removeEventListener("resize", schedulePosition);
      listening = false;
    }
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    if (host) {
      host.remove();
    }
    host = null;
    frames = [];
  }

  root.DarkLensHighlight = { show, clear };
})(typeof globalThis !== "undefined" ? globalThis : this);
