/* Paints over private boxes on a tab screenshot before it leaves the browser.
 * Boxes are measured in viewport CSS pixels; the picture is in device pixels, so each box is scaled
 * by the ratio between the two, whatever the zoom level or display scale. */
(/** @param {any} root */ function (root) {
  "use strict";

  const PAD = 3; // CSS pixels of margin on every side, so no edge of a field shows
  const FILL = "#111827";
  const WORDING = "#e5e7eb";

  /**
   * @typedef {{ x: number, y: number, width: number, height: number, kind?: string, toggleable?: boolean, visible?: boolean }} MaskRegion
   * @typedef {{ x: number, y: number, width: number, height: number }} Box
   * @typedef {{ width: number, height: number }} Viewport
   */

  /* A region stays hidden unless it is a text region the shopper switched back on. Inputs and frames never do. */
  /** @param {MaskRegion} region @returns {boolean} */
  function isShown(region) {
    return region.kind === "text" && region.toggleable === true && region.visible === true;
  }

  /* Regions padded and clipped to the viewport, dropping the ones entirely off screen or shown again. */
  /** @param {MaskRegion[]} regions @param {Viewport} viewport @returns {Box[]} */
  function paintable(regions, viewport) {
    /** @type {Box[]} */
    const out = [];
    for (const region of regions) {
      if (isShown(region)) {
        continue;
      }
      const box = region;
      const x = Math.max(0, Math.floor(box.x - PAD));
      const y = Math.max(0, Math.floor(box.y - PAD));
      const right = Math.min(viewport.width, Math.ceil(box.x + box.width + PAD));
      const bottom = Math.min(viewport.height, Math.ceil(box.y + box.height + PAD));
      if (right > x && bottom > y) {
        out.push({ x, y, width: right - x, height: bottom - y });
      }
    }
    return out;
  }

  /** @param {CanvasRenderingContext2D} context @param {Box[]} boxes @param {number} scaleX @param {number} scaleY */
  function paint(context, boxes, scaleX, scaleY) {
    for (const box of boxes) {
      const x = Math.floor(box.x * scaleX);
      const y = Math.floor(box.y * scaleY);
      const width = Math.ceil((box.x + box.width) * scaleX) - x;
      const height = Math.ceil((box.y + box.height) * scaleY) - y;
      context.fillStyle = FILL;
      context.fillRect(x, y, width, height);
      if (width >= 70 && height >= 20) {
        context.fillStyle = WORDING;
        context.font = Math.max(10, Math.round(11 * scaleY)) + "px system-ui, sans-serif";
        context.textBaseline = "middle";
        context.fillText("hidden", x + Math.round(7 * scaleX), y + Math.round(height / 2));
      }
    }
  }

  const MAX_WIDTH = 1440; // keeps HiDPI/4K screenshots safely below the 4 MB backend cap
  const MAX_PNG_BYTES = 2 * 1024 * 1024;

  /* dataUrl: the tab screenshot as a data URL. Resolves to a PNG (or JPEG when very large) data URL with every box painted over. */
  /** @param {string} dataUrl @param {MaskRegion[]} boxes @param {Viewport} viewport @returns {Promise<string>} */
  function mask(dataUrl, boxes, viewport) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => {
        const downscale = image.naturalWidth > MAX_WIDTH ? MAX_WIDTH / image.naturalWidth : 1;
        const outW = Math.max(1, Math.round(image.naturalWidth * downscale));
        const outH = Math.max(1, Math.round(image.naturalHeight * downscale));
        const canvas = document.createElement("canvas");
        canvas.width = outW;
        canvas.height = outH;
        const context = canvas.getContext("2d");
        if (!context) {
          reject(new Error("2D canvas context could not be created."));
          return;
        }
        context.drawImage(image, 0, 0, outW, outH);
        paint(
          context,
          paintable(boxes, viewport),
          outW / viewport.width,
          outH / viewport.height
        );
        const png = canvas.toDataURL("image/png");
        if (png.length * 0.75 > MAX_PNG_BYTES) {
          resolve(canvas.toDataURL("image/jpeg", 0.88));
        } else {
          resolve(png);
        }
      };
      image.onerror = () => reject(new Error("The tab picture could not be read."));
      image.src = dataUrl;
    });
  }

  const api = { PAD, FILL, isShown, paintable, paint, mask };

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.DarkLensMask = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
