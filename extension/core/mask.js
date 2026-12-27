/* Paints over private boxes on a tab screenshot before it leaves the browser.
 * Boxes are measured in viewport CSS pixels; the picture is in device pixels, so each box is scaled
 * by the ratio between the two, whatever the zoom level or display scale. */
(function (root) {
  "use strict";

  const PAD = 3; // CSS pixels of margin on every side, so no edge of a field shows
  const FILL = "#111827";
  const WORDING = "#e5e7eb";

  /* A region stays hidden unless it is a text region the shopper switched back on. Inputs and frames never do. */
  function isShown(region) {
    return region.kind === "text" && region.toggleable === true && region.visible === true;
  }

  /* Regions padded and clipped to the viewport, dropping the ones entirely off screen or shown again. */
  function paintable(regions, viewport) {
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

  /* A frame's regions, measured in the frame's own CSS pixels, as boxes in the top page's CSS pixels.
   * box: the frame's content box in the top page, with its untransformed and transformed sizes.
   * frameViewport: the width and height the frame shows, in its own pixels. They match the box
   * exactly unless the frame is scaled, zoomed by the page or transformed: then nothing is known
   * about where its fields lie, and the answer is null, so the frame is painted over whole. */
  function intoFrame(regions, box, frameViewport) {
    if (!box || !frameViewport) {
      return null;
    }
    const same = (a, b) => Math.abs(a - b) <= 1;
    if (!same(box.width, frameViewport.width) || !same(box.height, frameViewport.height) || !same(box.outerWidth, box.offsetWidth) || !same(box.outerHeight, box.offsetHeight)) {
      return null;
    }
    return regions.map((region) => Object.assign({}, region, { x: region.x + box.x, y: region.y + box.y }));
  }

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

  const api = { PAD, FILL, isShown, paintable, paint, intoFrame, mask };

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.DarkLensMask = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
