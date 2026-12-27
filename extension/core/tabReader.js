/* Reads and outlines a page in a tab through chrome.scripting.
 * Shared by the engine (the beta panel) and the adapters. No markup, no styling.
 *
 * A checkout may sit in a frame of another site (Shopflo carts do). Such a frame is read through
 * its frameId, found with frames(): the top page posts a numbered message to each of its visible
 * iframes, and the frame that echoes its number back, read by frame id, is that iframe's. Chrome
 * tells an extension nothing else about where a frame sits in a page. */
(function (root) {
  "use strict";

  // Injected into the tab's isolated world on first use, in this order. The folder is this file's
  // own folder inside the extension ("core/" here, "extension/core/" in the side panel build), read
  // from the script's URL; under node --test there is no page and the name is only a label.
  const HERE = typeof document !== "undefined" && document.currentScript
    ? document.currentScript.src.replace(/^[\w-]+:\/\/[^/]+\//, "").replace(/[^/]*$/, "")
    : "core/";
  const PAGE_FILES = ["parse.js", "highlight.js", "extract.js"].map((name) => HERE + name);
  // Pages no extension may read.
  const RESTRICTED = /^(?:chrome|chrome-extension|devtools|edge|about|view-source|moz-extension):|^https:\/\/chromewebstore\.google\.com\//;
  // A frame a shopper could read a checkout in is at least this big, in CSS pixels. An empty iframe
  // is 300 by 150.
  const MIN_FRAME = { width: 250, height: 200 };

  /* The scripting target of a tab's top frame, or of one frame of it. */
  function targetOf(tabId, frameId) {
    return frameId === undefined || frameId === null ? { tabId } : { tabId, frameIds: [frameId] };
  }

  async function inject(chrome, options) {
    return chrome.scripting.executeScript(Object.assign({ injectImmediately: true }, options));
  }

  /* Reads the page now, without waiting for it to finish loading: a shop page with a connection
   * that never closes would otherwise keep the caller waiting for good.
   * Rejects when the extension may not read the tab. */
  async function read(chrome, tabId, frameId) {
    const target = targetOf(tabId, frameId);
    const probe = await inject(chrome, { target, func: () => Boolean(globalThis.darklens) });
    if (!probe[0].result) {
      await inject(chrome, { target, files: PAGE_FILES });
    }
    const [{ result }] = await inject(chrome, { target, func: () => globalThis.darklens.describe() });
    return result;
  }

  /* Whether Chrome lets the extension script this frame. */
  async function reachable(chrome, tabId, frameId) {
    try {
      await inject(chrome, { target: targetOf(tabId, frameId), func: () => true });
      return true;
    } catch (_) {
      return false;
    }
  }

  /* The host permission to ask for to read a page: its origin. Null for a page Chrome may not be
   * asked about (browser pages, the Web Store, files). */
  function pattern(url) {
    if (!url || RESTRICTED.test(url)) {
      return null;
    }
    try {
      const parsed = new URL(url);
      return /^https?:$/.test(parsed.protocol) ? parsed.origin + "/*" : null;
    } catch (_) {
      return null;
    }
  }

  /* The origin of a frame's src, when it is a site of its own. */
  function originOf(src) {
    try {
      const parsed = new URL(src);
      return /^https?:$/.test(parsed.protocol) ? parsed.origin : null;
    } catch (_) {
      return null;
    }
  }

  /* The private regions as the page lies right now, to be measured just before a capture.
   * frameId: the frame the checkout was read in. Its regions are placed where the frame lies in the
   * top page, unless that is not known for certain: then the frame is painted over whole. */
  async function measureRegions(chrome, tabId, frameId) {
    if (frameId === undefined || frameId === null) {
      const [{ result }] = await inject(chrome, { target: { tabId }, func: () => globalThis.darklens.regions() });
      return result;
    }
    const nonce = Math.random();
    const place = await placeFrame(chrome, tabId, frameId, nonce);
    const [top, inner] = await Promise.all([
      inject(chrome, { target: { tabId }, func: framePlace, args: [place ? place.index : -1] }).then(([injected]) => injected.result),
      inject(chrome, { target: targetOf(tabId, frameId), func: () => globalThis.darklens.regions() }).then(([injected]) => injected.result)
    ]);
    const mapped = top.frame ? root.DarkLensMask.intoFrame(inner.regions, top.box, inner.viewport) : null;
    return {
      regions: top.regions.concat(mapped || (top.frame ? [top.frame] : [])),
      viewport: top.viewport
    };
  }

  /* Two readings of the page's countdown, gapMs apart, for a check made on the device. */
  async function timerSamples(chrome, tabId, gapMs, frameId) {
    const target = targetOf(tabId, frameId);
    const sample = () =>
      chrome.scripting
        .executeScript({ target, injectImmediately: true, func: () => ({ at: Date.now(), timer: globalThis.darklens.timer() }) })
        .then(([injected]) => injected.result);
    const first = await sample();
    await new Promise((resolve) => setTimeout(resolve, gapMs === undefined ? 4000 : gapMs));
    return [first, await sample()];
  }

  /* Draws an outline around each control id; focusId, if given, is scrolled to and marked. */
  async function outline(chrome, tabId, ids, focusId, frameId) {
    if (!ids.length) {
      return;
    }
    try {
      await inject(chrome, {
        target: targetOf(tabId, frameId),
        func: (ids, focusId) => globalThis.darklens.highlight(ids, focusId),
        args: [ids, focusId || null]
      });
    } catch (_) {
      // The page went away or is not readable: there is nothing to outline.
    }
  }

  async function clear(chrome, tabId, frameId) {
    try {
      await inject(chrome, { target: targetOf(tabId, frameId), func: () => globalThis.darklens.clearHighlight() });
    } catch (_) {
      // Nothing was outlined, or the page is gone.
    }
  }

  // ---- Frames. Every function below is injected into a page's isolated world and must stand
  // alone: nothing else from this file is there with it. ----

  /* In every frame: listens for the top page's message telling this frame which iframe it sits in. */
  function listenForPing() {
    if (globalThis.__darklensPing) {
      return;
    }
    globalThis.__darklensPing = { nonce: null, index: null };
    addEventListener("message", (event) => {
      const data = event.data;
      if (data && typeof data === "object" && typeof data.__darklens_frame__ === "number" && typeof data.n === "number") {
        globalThis.__darklensPing = { nonce: data.n, index: data.__darklens_frame__ };
      }
    });
  }

  /* In the top page: numbers every iframe a shopper could read a checkout in, keeps them, and
   * tells each its number. Answers where each lies: the box its content takes in the page, inside
   * its border, with the sizes that show whether anything scales it. */
  function pingFrames(min, nonce) {
    const box = (el) => {
      const rect = el.getBoundingClientRect();
      return {
        x: rect.left + el.clientLeft,
        y: rect.top + el.clientTop,
        width: el.clientWidth,
        height: el.clientHeight,
        outerWidth: rect.width,
        outerHeight: rect.height,
        offsetWidth: el.offsetWidth,
        offsetHeight: el.offsetHeight,
        src: el.src
      };
    };
    const shown = (el) => {
      const rect = el.getBoundingClientRect();
      if (rect.width < min.width || rect.height < min.height) {
        return false;
      }
      for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse" || Number(style.opacity) === 0) {
          return false;
        }
      }
      return true;
    };
    const frames = Array.from(document.querySelectorAll("iframe")).filter(shown);
    globalThis.__darklensFrames = frames;
    frames.forEach((el, index) => el.contentWindow.postMessage({ __darklens_frame__: index, n: nonce }, "*"));
    return frames.map(box);
  }

  /* In a frame: the number the top page gave it for this ping, or null when none came. */
  function awaitPing(nonce) {
    return new Promise((resolve) => {
      const started = Date.now();
      const check = () => {
        const ping = globalThis.__darklensPing;
        if (ping && ping.nonce === nonce) {
          resolve({ index: ping.index, origin: location.origin });
        } else if (Date.now() - started > 600) {
          resolve(null);
        } else {
          setTimeout(check, 20);
        }
      };
      check();
    });
  }

  /* In the top page: the private regions without frame number index's own, that one apart, with
   * its place and the viewport of the whole tab. index -1: every region, as usual. Measured in
   * one go, so the place is the one the regions were measured in. */
  function framePlace(index) {
    const box = (el) => {
      const rect = el.getBoundingClientRect();
      return {
        x: rect.left + el.clientLeft,
        y: rect.top + el.clientTop,
        width: el.clientWidth,
        height: el.clientHeight,
        outerWidth: rect.width,
        outerHeight: rect.height,
        offsetWidth: el.offsetWidth,
        offsetHeight: el.offsetHeight,
        src: el.src
      };
    };
    const el = index >= 0 && globalThis.__darklensFrames ? globalThis.__darklensFrames[index] : null;
    const shown = Boolean(el && el.isConnected);
    const measured = globalThis.darklens.regions(shown ? [el] : []);
    return { regions: measured.regions, frame: shown ? measured.skipped[0] : null, box: shown ? box(el) : null, viewport: measured.viewport };
  }

  /* One ping to every visible frame; which element frameId sits in: { index, box }, or null when
   * the frame did not answer or its answer does not agree with the element's src. */
  async function placeFrame(chrome, tabId, frameId, nonce) {
    const [{ result: boxes }] = await inject(chrome, { target: { tabId }, func: pingFrames, args: [MIN_FRAME, nonce] });
    const answer = await inject(chrome, { target: targetOf(tabId, frameId), func: awaitPing, args: [nonce] }).then(([injected]) => injected.result, () => null);
    const box = answer ? boxes[answer.index] : null;
    return box && originOf(box.src) === answer.origin ? { index: answer.index, box } : null;
  }

  /* The frames a shopper could read a checkout in: the top page's visible, large iframes that
   * Chrome lets the extension script, in page order, each with its frame id and its place.
   *   { frames: [{ frameId, index, origin, box }], unreached: [origins of such frames Chrome kept us out of] }
   * Rejects when the top page itself cannot be scripted. */
  async function frames(chrome, tabId) {
    const nonce = Math.random();
    const listeners = await inject(chrome, { target: { tabId, allFrames: true }, func: listenForPing }).catch(() => []);
    const [{ result: boxes }] = await inject(chrome, { target: { tabId }, func: pingFrames, args: [MIN_FRAME, nonce] });
    const answers = await Promise.all(
      listeners
        .filter((injected) => injected.frameId !== 0)
        .map(({ frameId }) =>
          inject(chrome, { target: targetOf(tabId, frameId), func: awaitPing, args: [nonce] })
            .then(([injected]) => ({ frameId, answer: injected.result }), () => ({ frameId, answer: null }))
        )
    );
    const reached = new Set();
    const out = [];
    for (const { frameId, answer } of answers) {
      const box = answer ? boxes[answer.index] : null;
      if (box && originOf(box.src) === answer.origin) {
        reached.add(answer.index);
        out.push({ frameId, index: answer.index, origin: answer.origin, box });
      }
    }
    out.sort((a, b) => a.index - b.index);
    return {
      frames: out,
      unreached: Array.from(new Set(boxes.filter((box, index) => !reached.has(index)).map((box) => pattern(box.src)).filter(Boolean)))
    };
  }

  /* "host/path" for a page's URL, the way the panel names a page. */
  function label(url) {
    try {
      const parsed = new URL(url);
      return parsed.host + parsed.pathname;
    } catch (_) {
      return url;
    }
  }

  const api = { PAGE_FILES, RESTRICTED, MIN_FRAME, read, reachable, pattern, frames, measureRegions, timerSamples, outline, clear, label };

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.DarkLensTabReader = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
