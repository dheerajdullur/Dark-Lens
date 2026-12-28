#!/usr/bin/env node
/**
 * Captures DarkLens's genuine visual showcase into `docs/media/` using headless
 * Chrome via `tests/e2e/cdp.js`, a same-origin local HTTP server, and the real
 * FastAPI backend (`backend/app.py`) for the Options `/readyz` probe.
 *
 * Outputs (14 high-DPI @2x PNG screenshots + 1 looping GIF89a + 1 HD WebM video):
 *   docs/media/01-sandbox-checkout-start.png
 *   docs/media/02-masked-preview-live.png
 *   docs/media/03-checkout-findings-highlight.png
 *   docs/media/04-before-after-standard.png
 *   docs/media/05-before-after-bundle-delta.png
 *   docs/media/06-pii-redaction-diff.png
 *   docs/media/07-honest-checkout-clean.png
 *   docs/media/08-sale-a-honest-timer.png
 *   docs/media/09-sale-b-fake-timer-suspicious.png
 *   docs/media/10-sale-b-fake-timer-contradicted.png
 *   docs/media/11-options-readyz-check.png
 *   docs/media/12-evidence-report-html.png
 *   docs/media/13-error-resilience-fallback.png
 *   docs/media/14-narrow-320px-responsive.png
 *   docs/media/darklens-demo.gif
 *   docs/media/darklens-walkthrough.webm
 *
 * Zero external npm dependencies (uses built-in Node + Chrome CDP + pure-JS GIF89a
 * + native Chromium HTMLCanvasElement.captureStream(30) & MediaRecorder for WebM).
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { Browser, findChrome, waitFor, sleep } = require("../tests/e2e/cdp.js");

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT, "docs", "media");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function findPython() {
  const candidates = [
    process.env.DARKLENS_PYTHON,
    process.platform === "win32"
      ? path.join(ROOT, ".venv", "Scripts", "python.exe")
      : path.join(ROOT, ".venv", "bin", "python"),
    "python3",
    "python",
  ].filter(Boolean);

  for (const candidate of candidates) {
    const isBare = !candidate.includes(path.sep) && !candidate.includes("/");
    if (!isBare && !fs.existsSync(candidate)) continue;
    const probe = spawnSync(candidate, ["-c", "import fastapi, uvicorn"], { stdio: "ignore" });
    if (probe.status === 0) return candidate;
  }
  return null;
}

async function startRealFastApi() {
  const python = findPython();
  if (!python) {
    console.warn("Note: FastAPI/uvicorn not found; 11-options-readyz-check.png will show offline state.");
    return null;
  }
  const script = [
    "import socket, uvicorn",
    "from backend.app import create_app",
    "s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()",
    "print(f'FASTAPI_READY http://127.0.0.1:{port}', flush=True)",
    "uvicorn.run(create_app(), host='127.0.0.1', port=port, log_level='warning')",
  ].join("; ");

  const proc = spawn(python, ["-c", script], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  proc.stdout.on("data", (chunk) => {
    out += String(chunk);
  });
  proc.stderr.on("data", () => {});

  try {
    const url = await waitFor(
      () => {
        const m = /FASTAPI_READY (http:\/\/127\.0\.0\.1:\d+)/.exec(out);
        return m ? m[1] : null;
      },
      { timeout: 15000, what: "ephemeral FastAPI backend" },
    );
    await waitFor(
      async () => {
        const res = await fetch(`${url}/readyz`);
        return res.ok ? true : null;
      },
      { timeout: 10000, what: "FastAPI /readyz" },
    );
    return {
      url,
      close() {
        if (process.platform === "win32" && proc.pid) {
          spawnSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
        } else {
          try {
            proc.kill("SIGTERM");
          } catch (_) {}
        }
      },
    };
  } catch (err) {
    try {
      proc.kill();
    } catch (_) {}
    console.warn("Could not start ephemeral FastAPI backend:", err.message);
    return null;
  }
}

function startStaticServer(rootDir, apiUpstreamUrl) {
  const dynamicPages = new Map();

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    let pathname = decodeURIComponent(reqUrl.pathname);

    if (dynamicPages.has(pathname)) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(dynamicPages.get(pathname));
      return;
    }

    if (apiUpstreamUrl && (pathname === "/readyz" || pathname === "/healthz")) {
      try {
        const upstream = await fetch(`${apiUpstreamUrl}${pathname}`);
        const body = await upstream.text();
        res.writeHead(upstream.status, {
          "Content-Type": upstream.headers.get("content-type") || "application/json",
          "Cache-Control": "no-store",
        });
        res.end(body);
        return;
      } catch (err) {
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ detail: String(err.message || err) }));
        return;
      }
    }

    if (pathname === "/") pathname = "/demo-sandbox.html";
    const target = path.resolve(rootDir, "." + pathname);
    if (!target.startsWith(rootDir + path.sep) && target !== rootDir) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }
    if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const ext = path.extname(target).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    fs.createReadStream(target).pipe(res);
  });

  function listenOn(port) {
    return new Promise((resolve, reject) => {
      const onError = (err) => {
        server.removeListener("listening", onListen);
        reject(err);
      };
      const onListen = () => {
        server.removeListener("error", onError);
        const addr = server.address();
        resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}`, dynamicPages });
      };
      server.once("error", onError);
      server.once("listening", onListen);
      server.listen(port, "127.0.0.1");
    });
  }

  return listenOn(8000).catch(() => listenOn(0));
}

async function setViewport(tab, width, height, scale = 2) {
  await tab.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: scale,
    mobile: false,
  });
}

async function saveShot(tab, outputName, clip) {
  await tab.evaluate("document.fonts ? document.fonts.ready.then(() => true) : true");
  await sleep(220);
  const params = { format: "png", captureBeyondViewport: true };
  if (clip) params.clip = Object.assign({ scale: 1 }, clip);
  const { data } = await tab.send("Page.captureScreenshot", params);
  const buf = Buffer.from(data, "base64");
  fs.writeFileSync(path.join(OUT_DIR, outputName), buf);
  const dims = clip ? `${clip.width}x${clip.height}` : "full";
  console.log(`Saved docs/media/${outputName} (${dims} CSS px @2x, ${(buf.length / 1024).toFixed(1)} KB)`);
  return `data:image/png;base64,${data}`;
}

async function waitPanelText(tab, needle, timeout = 15000) {
  await waitFor(
    () =>
      tab.evaluate(
        `(() => {
          const el = document.getElementById("dl-panel-root");
          return Boolean(el && el.innerText && el.innerText.includes(${JSON.stringify(needle)}));
        })()`,
      ),
    { timeout, what: `panel text "${needle}"` },
  );
}

async function waitIframeText(tab, needle, timeout = 15000) {
  await waitFor(
    () =>
      tab.evaluate(
        `(() => {
          const f = document.getElementById("dl-demo-frame");
          return Boolean(
            f && f.contentDocument && f.contentDocument.readyState === "complete" &&
            f.contentDocument.body && f.contentDocument.body.innerText.includes(${JSON.stringify(needle)})
          );
        })()`,
      ),
    { timeout, what: `iframe text "${needle}"` },
  );
}

async function clickPanelButton(tab, label) {
  await tab.evaluate(`(() => {
    const btn = [...document.querySelectorAll("#dl-panel-root button")].find(
      (b) => b.textContent.trim() === ${JSON.stringify(label)}
    );
    if (!btn) throw new Error("Panel button not found: " + ${JSON.stringify(label)});
    btn.click();
  })()`);
}

async function clickShopTab(tab, label) {
  await tab.evaluate(`(() => {
    const btn = [...document.querySelectorAll("#dl-sandbox-shops button")].find(
      (b) => b.textContent.trim() === ${JSON.stringify(label)}
    );
    if (!btn) throw new Error("Shop tab not found: " + ${JSON.stringify(label)});
    btn.click();
  })()`);
}

async function clickInIframe(tab, selector) {
  await tab.evaluate(`(() => {
    const doc = document.getElementById("dl-demo-frame").contentDocument;
    const el = doc.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error("Iframe selector not found: " + ${JSON.stringify(selector)});
    el.click();
  })()`);
}

async function capturePanelOnly(tab, outputName) {
  const measure = () =>
    tab.evaluate(`(() => {
      window.scrollTo(0, 0);
      const r = document.getElementById("dl-sandbox-frame").getBoundingClientRect();
      return {
        x: Math.max(0, Math.floor(r.left + window.scrollX)),
        y: Math.max(0, Math.floor(r.top + window.scrollY)),
        width: Math.ceil(r.width),
        height: Math.ceil(r.height),
      };
    })()`);
  let rect = await measure();
  const reqH = Math.max(920, rect.y + rect.height + 40);
  await setViewport(tab, 1280, reqH, 2);
  await sleep(150);
  rect = await measure();
  await saveShot(tab, outputName, rect);
}

async function capturePreviewScreen(browser, baseUrl, query, outputName) {
  const tab = await browser.openTab(`${baseUrl}/preview.html?${query}`);
  try {
    await setViewport(tab, 900, 1600, 2);
    await waitFor(
      () =>
        tab.evaluate(`(() => {
          const frame = document.getElementById("dl-preview-frame");
          const root = document.getElementById("dl-panel-root");
          return Boolean(frame && root && root.innerText.trim() && frame.getBoundingClientRect().height >= 200);
        })()`),
      { timeout: 15000, what: `preview.html?${query}` },
    );
    const measure = () =>
      tab.evaluate(`(() => {
        window.scrollTo(0, 0);
        const r = document.getElementById("dl-preview-frame").getBoundingClientRect();
        return {
          x: Math.max(0, Math.floor(r.left + window.scrollX)),
          y: Math.max(0, Math.floor(r.top + window.scrollY)),
          width: Math.ceil(r.width),
          height: Math.ceil(r.height),
        };
      })()`);
    let rect = await measure();
    const reqH = Math.max(1600, rect.y + rect.height + 40);
    if (reqH > 1600) {
      await setViewport(tab, 900, reqH, 2);
      await sleep(150);
      rect = await measure();
    }
    await saveShot(tab, outputName, rect);
  } finally {
    await browser.closeTab(tab.targetId);
  }
}

/* --------------------------------------------------------------------------
 * Zero-dependency GIF89a encoder (LZW + 256-color UI-tuned global palette)
 * ------------------------------------------------------------------------ */
function buildUiPalette() {
  // 216 uniform 6x6x6 RGB cube + 24 exact grays + 16 exact DarkLens brand/status colors = 256 colors
  const palette = [];
  const levels = [0, 51, 102, 153, 204, 255];
  for (const r of levels) {
    for (const g of levels) {
      for (const b of levels) {
        palette.push([r, g, b]);
      }
    }
  }
  const grays = [
    10, 15, 23, 30, 41, 51, 64, 71, 85, 100, 116, 130, 148, 163, 178, 192, 203, 214, 226, 235, 241, 246, 248, 252,
  ];
  for (const g of grays) palette.push([g, g, g]);
  const accents = [
    [11, 17, 32],   // #0b1120 sandbox bg
    [2, 6, 23],     // #020617 topbar
    [15, 23, 42],   // #0f172a ink
    [17, 24, 39],   // #111827 mask fill
    [30, 41, 59],   // #1e293b ink-soft
    [29, 78, 216],  // #1d4ed8 primary cobalt
    [30, 64, 175],  // #1e40af cobalt hover
    [239, 246, 255],// #eff6ff action soft
    [4, 120, 87],   // #047857 ok emerald
    [6, 95, 70],    // #065f46 ok text
    [236, 253, 245],// #ecfdf5 ok soft
    [180, 83, 9],   // #b45309 warn amber
    [255, 251, 235],// #fffbeb warn soft
    [185, 28, 28],  // #b91c1c danger red
    [254, 242, 242],// #fef2f2 danger soft
    [13, 148, 136], // #0d9488 demo pay teal
  ];
  for (const rgb of accents) palette.push(rgb);
  return palette; // length === 256
}

function lzwEncode(indices, minCodeSize = 8) {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;
  let table = new Map();

  const outBytes = [];
  let bitBuf = 0;
  let bitCount = 0;

  function emit(code) {
    bitBuf |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) {
      outBytes.push(bitBuf & 0xff);
      bitBuf >>>= 8;
      bitCount -= 8;
    }
  }

  function resetTable() {
    table = new Map();
    codeSize = minCodeSize + 1;
    nextCode = eoiCode + 1;
  }

  emit(clearCode);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    const hit = table.get(key);
    if (hit !== undefined) {
      prefix = hit;
    } else {
      emit(prefix);
      if (nextCode < 4096) {
        table.set(key, nextCode++);
        if (nextCode > 1 << codeSize && codeSize < 12) {
          codeSize++;
        }
      } else {
        emit(clearCode);
        resetTable();
      }
      prefix = k;
    }
  }
  emit(prefix);
  emit(eoiCode);
  if (bitCount > 0) outBytes.push(bitBuf & 0xff);

  // Split into GIF sub-blocks (max 255 bytes each) + block terminator 0x00
  const blocks = [Buffer.from([minCodeSize])];
  for (let off = 0; off < outBytes.length; off += 255) {
    const slice = outBytes.slice(off, off + 255);
    blocks.push(Buffer.from([slice.length]), Buffer.from(slice));
  }
  blocks.push(Buffer.from([0x00]));
  return Buffer.concat(blocks);
}

function encodeGif89a(width, height, palette, frames) {
  const parts = [];
  // Header + Logical Screen Descriptor (global color table: 256 colors -> 0xF7)
  const header = Buffer.alloc(13);
  header.write("GIF89a", 0, "ascii");
  header.writeUInt16LE(width, 6);
  header.writeUInt16LE(height, 8);
  header[10] = 0xf7;
  header[11] = 0;
  header[12] = 0;
  parts.push(header);

  const gct = Buffer.alloc(256 * 3);
  for (let i = 0; i < 256; i++) {
    gct[i * 3] = palette[i][0];
    gct[i * 3 + 1] = palette[i][1];
    gct[i * 3 + 2] = palette[i][2];
  }
  parts.push(gct);

  // Netscape 2.0 looping extension (infinite loop)
  parts.push(
    Buffer.from([
      0x21, 0xff, 0x0b,
      0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30,
      0x03, 0x01, 0x00, 0x00, 0x00,
    ]),
  );

  for (const frame of frames) {
    // Graphic Control Extension (delay in 1/100s)
    const gce = Buffer.alloc(8);
    gce[0] = 0x21;
    gce[1] = 0xf9;
    gce[2] = 0x04;
    gce[3] = 0x00;
    gce.writeUInt16LE(frame.delayCs, 4);
    gce[6] = 0x00;
    gce[7] = 0x00;
    parts.push(gce);

    // Image Descriptor
    const desc = Buffer.alloc(10);
    desc[0] = 0x2c;
    desc.writeUInt16LE(0, 1);
    desc.writeUInt16LE(0, 3);
    desc.writeUInt16LE(width, 5);
    desc.writeUInt16LE(height, 7);
    desc[9] = 0x00;
    parts.push(desc);

    parts.push(lzwEncode(frame.indices, 8));
  }

  parts.push(Buffer.from([0x3b])); // GIF trailer
  return Buffer.concat(parts);
}

async function quantizeFrameInBrowser(tab, pngDataUrl, width, height, palette) {
  const b64 = await tab.evaluate(`(async () => {
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = ${JSON.stringify(pngDataUrl)};
    });
    const canvas = document.createElement("canvas");
    canvas.width = ${width};
    canvas.height = ${height};
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#0b1120";
    ctx.fillRect(0, 0, ${width}, ${height});
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    const scale = Math.min(${width} / img.naturalWidth, ${height} / img.naturalHeight);
    const dw = Math.round(img.naturalWidth * scale);
    const dh = Math.round(img.naturalHeight * scale);
    const dx = Math.floor((${width} - dw) / 2);
    const dy = Math.floor((${height} - dh) / 2);
    ctx.drawImage(img, dx, dy, dw, dh);
    const rgba = ctx.getImageData(0, 0, ${width}, ${height}).data;
    const pal = ${JSON.stringify(palette)};
    const out = new Uint8Array(${width * height});
    const cache = new Map();
    for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      const key = (r << 16) | (g << 8) | b;
      let idx = cache.get(key);
      if (idx === undefined) {
        let best = 0;
        let bestD = 1e9;
        for (let j = 0; j < 256; j++) {
          const dr = r - pal[j][0];
          const dg = g - pal[j][1];
          const db = b - pal[j][2];
          const d = dr * dr * 2 + dg * dg * 4 + db * db;
          if (d < bestD) {
            bestD = d;
            best = j;
            if (d === 0) break;
          }
        }
        cache.set(key, best);
        idx = best;
      }
      out[p] = idx;
    }
    let bin = "";
    const chunk = 0x8000;
    for (let i = 0; i < out.length; i += chunk) {
      bin += String.fromCharCode.apply(null, out.subarray(i, i + chunk));
    }
    return btoa(bin);
  })()`);
  return Buffer.from(b64, "base64");
}

/* --------------------------------------------------------------------------
 * Zero-dependency HD WebM video recorder (Chromium captureStream + MediaRecorder)
 * ------------------------------------------------------------------------ */
async function recordWalkthroughVideo(tab, frames, outPath) {
  if (!Array.isArray(frames) || frames.length === 0) {
    throw new Error("recordWalkthroughVideo requires at least one frame");
  }

  const width = 1280;
  const height = 880;
  const fps = 30;
  const transitionMs = 400;
  const defaultHoldMs = 2700;
  const normalized = frames.map((item) => ({
    src: item.src || item.png,
    caption: String(item.caption || ""),
    holdMs: Number.isFinite(item.holdMs) ? item.holdMs : defaultHoldMs,
  }));

  await setViewport(tab, width, height, 1);

  const recorded = await tab.evaluate(`(async () => {
    const frames = ${JSON.stringify(normalized)};
    const W = ${width};
    const H = ${height};
    const FPS = ${fps};
    const TRANSITION_MS = ${transitionMs};
    const RIBBON_H = 64;
    const STAGE_H = H - RIBBON_H;
    const BG = "#0b1120";
    const RIBBON_BG = "#020617";

    function loadImage(src) {
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = async () => {
          try {
            if (typeof img.decode === "function") await img.decode();
          } catch (_) {}
          resolve(img);
        };
        img.onerror = () => reject(new Error("Failed to load walkthrough frame: " + src.slice(0, 96)));
        img.src = src;
      });
    }

    function fillRoundedRect(ctx, x, y, w, h, r) {
      const radius = Math.min(r, w / 2, h / 2);
      ctx.beginPath();
      if (typeof ctx.roundRect === "function") {
        ctx.roundRect(x, y, w, h, radius);
      } else {
        ctx.moveTo(x + radius, y);
        ctx.lineTo(x + w - radius, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
        ctx.lineTo(x + w, y + h - radius);
        ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
        ctx.lineTo(x + radius, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
        ctx.lineTo(x, y + radius);
        ctx.quadraticCurveTo(x, y, x + radius, y);
        ctx.closePath();
      }
      ctx.fill();
    }

    function formatClock(ms) {
      const totalSec = Math.max(0, Math.floor(ms / 1000));
      const mins = Math.floor(totalSec / 60);
      const secs = totalSec % 60;
      return mins + ":" + String(secs).padStart(2, "0");
    }

    if (document.fonts && document.fonts.ready) {
      try {
        await document.fonts.ready;
      } catch (_) {}
    }

    // Pre-render each @2x source screenshot onto an exact 1280x816 offscreen canvas
    // once up front so 30fps software recording stays crisp and jitter-free.
    const stages = [];
    for (const f of frames) {
      const img = await loadImage(f.src);
      const off = document.createElement("canvas");
      off.width = W;
      off.height = STAGE_H;
      const octx = off.getContext("2d");
      octx.fillStyle = BG;
      octx.fillRect(0, 0, W, STAGE_H);
      octx.imageSmoothingEnabled = true;
      octx.imageSmoothingQuality = "high";
      const scale = Math.min(W / img.naturalWidth, STAGE_H / img.naturalHeight);
      const dw = Math.round(img.naturalWidth * scale);
      const dh = Math.round(img.naturalHeight * scale);
      const dx = Math.floor((W - dw) / 2);
      const dy = Math.floor((STAGE_H - dh) / 2);
      octx.drawImage(img, dx, dy, dw, dh);
      stages.push({ canvas: off, caption: f.caption, holdMs: f.holdMs });
    }

    // Build timeline segments: hold -> 400ms alpha crossfade -> next hold
    const timeline = [];
    let cursor = 0;
    for (let i = 0; i < stages.length; i++) {
      const holdEnd = cursor + stages[i].holdMs;
      timeline.push({ kind: "hold", start: cursor, end: holdEnd, from: i, to: i });
      cursor = holdEnd;
      if (i < stages.length - 1) {
        const xfadeEnd = cursor + TRANSITION_MS;
        timeline.push({ kind: "xfade", start: cursor, end: xfadeEnd, from: i, to: i + 1 });
        cursor = xfadeEnd;
      }
    }
    const totalDurationMs = cursor;

    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    canvas.style.cssText = "position:fixed;left:0;top:0;width:" + W + "px;height:" + H + "px;z-index:2147483647;pointer-events:none;";
    document.body.appendChild(canvas);

    const ctx = canvas.getContext("2d", { alpha: false });
    const progressGrad = ctx.createLinearGradient(0, STAGE_H, W, STAGE_H);
    progressGrad.addColorStop(0, "#2563eb");
    progressGrad.addColorStop(0.65, "#3b82f6");
    progressGrad.addColorStop(1, "#38bdf8");

    function drawCaptionText(text, x, y, alpha) {
      if (alpha <= 0.005) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      const sep = " · ";
      const idx = text.indexOf(sep);
      if (idx > 0) {
        const stepPart = text.slice(0, idx);
        const titlePart = text.slice(idx + sep.length);
        ctx.font = '700 16px "Segoe UI", "Inter", system-ui, -apple-system, sans-serif';
        ctx.fillStyle = "#60a5fa";
        ctx.fillText(stepPart, x, y);
        const stepW = ctx.measureText(stepPart).width;
        ctx.font = '600 16px "Segoe UI", "Inter", system-ui, -apple-system, sans-serif';
        ctx.fillStyle = "#475569";
        ctx.fillText(sep, x + stepW, y);
        const sepW = ctx.measureText(sep).width;
        ctx.fillStyle = "#f8fafc";
        ctx.fillText(titlePart, x + stepW + sepW, y);
      } else {
        ctx.font = '600 16px "Segoe UI", "Inter", system-ui, -apple-system, sans-serif';
        ctx.fillStyle = "#f8fafc";
        ctx.fillText(text, x, y);
      }
      ctx.restore();
    }

    function drawAt(elapsedMs) {
      const t = Math.max(0, Math.min(totalDurationMs, elapsedMs));
      let seg = timeline[timeline.length - 1];
      for (let i = 0; i < timeline.length; i++) {
        if (t < timeline[i].end) {
          seg = timeline[i];
          break;
        }
      }

      // 1. Stage area (1280x816) with dip-free smoothstep alpha crossfade
      ctx.globalAlpha = 1;
      let ease = 0;
      if (seg.kind === "hold") {
        ctx.drawImage(stages[seg.from].canvas, 0, 0);
      } else {
        const raw = Math.max(0, Math.min(1, (t - seg.start) / Math.max(1, seg.end - seg.start)));
        ease = raw * raw * (3 - 2 * raw);
        ctx.drawImage(stages[seg.from].canvas, 0, 0);
        ctx.save();
        ctx.globalAlpha = ease;
        ctx.drawImage(stages[seg.to].canvas, 0, 0);
        ctx.restore();
      }

      // 2. Bottom caption ribbon (#020617 slate bar)
      ctx.fillStyle = RIBBON_BG;
      ctx.fillRect(0, STAGE_H, W, RIBBON_H);

      // Continuous progress bar along top edge of ribbon (also guarantees every 30fps tick mutates pixels)
      const progress = totalDurationMs > 0 ? t / totalDurationMs : 1;
      ctx.fillStyle = "rgba(30, 41, 59, 0.95)";
      ctx.fillRect(0, STAGE_H, W, 3);
      const barW = Math.max(2, Math.round(W * progress));
      ctx.fillStyle = progressGrad;
      ctx.fillRect(0, STAGE_H, barW, 3);
      if (progress > 0.005 && progress < 0.999) {
        ctx.fillStyle = "#bae6fd";
        ctx.fillRect(Math.max(0, barW - 2), STAGE_H, 2, 3);
      }

      const midY = STAGE_H + 3 + (RIBBON_H - 3) / 2;

      // Brand pill on left
      ctx.fillStyle = "#1d4ed8";
      fillRoundedRect(ctx, 24, midY - 13, 88, 26, 13);
      ctx.fillStyle = "#eff6ff";
      ctx.font = '700 11px "Segoe UI", "Inter", system-ui, -apple-system, sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("DARKLENS", 68, midY + 0.5);

      // Step title (smooth fade-out -> fade-in across crossfade so text never ghosts)
      const textX = 128;
      if (seg.kind === "hold") {
        drawCaptionText(stages[seg.from].caption, textX, midY + 0.5, 1);
      } else if (ease < 0.5) {
        drawCaptionText(stages[seg.from].caption, textX, midY + 0.5, 1 - ease * 2);
      } else {
        drawCaptionText(stages[seg.to].caption, textX, midY + 0.5, (ease - 0.5) * 2);
      }

      // Elapsed / total timestamp on far right
      const clockText = formatClock(t) + " / " + formatClock(totalDurationMs);
      ctx.font = '500 13px "Cascadia Mono", "Consolas", ui-monospace, monospace';
      ctx.fillStyle = "#94a3b8";
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      const clockW = Math.ceil(ctx.measureText(clockText).width);
      ctx.fillText(clockText, W - 24, midY + 0.5);

      // 6 smooth step indicator pills to the left of timestamp
      const pillGap = 6;
      const pillH = 7;
      const pillWidths = [];
      for (let i = 0; i < stages.length; i++) {
        let w = 8;
        if (seg.kind === "hold") {
          w = i === seg.from ? 22 : 8;
        } else if (i === seg.from) {
          w = 22 - 14 * ease;
        } else if (i === seg.to) {
          w = 8 + 14 * ease;
        }
        pillWidths.push(w);
      }
      const totalPillsW = pillWidths.reduce((a, b) => a + b, 0) + pillGap * (stages.length - 1);
      let px = W - 24 - clockW - 18 - totalPillsW;
      const activeIdx = seg.kind === "hold" ? seg.from : (ease >= 0.5 ? seg.to : seg.from);
      for (let i = 0; i < stages.length; i++) {
        if (i === activeIdx) {
          ctx.fillStyle = "#60a5fa";
        } else if (i < activeIdx) {
          ctx.fillStyle = "#2563eb";
        } else {
          ctx.fillStyle = "#334155";
        }
        fillRoundedRect(ctx, px, midY - pillH / 2, pillWidths[i], pillH, pillH / 2);
        px += pillWidths[i] + pillGap;
      }
    }

    let stream = null;
    try {
      const preferredMimes = [
        "video/webm;codecs=vp9",
        "video/webm;codecs=vp8",
        "video/webm",
      ];
      const mimeType =
        preferredMimes.find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) || "";

      // Paint stage 0 before starting captureStream / MediaRecorder so frame 0 is never blank
      drawAt(0);

      stream = canvas.captureStream(FPS);
      const [videoTrack] = stream.getVideoTracks();
      const recorderOptions = { videoBitsPerSecond: 1_200_000 };
      if (mimeType) recorderOptions.mimeType = mimeType;
      const recorder = new MediaRecorder(stream, recorderOptions);

      const chunks = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      const stopped = new Promise((resolve, reject) => {
        recorder.onstop = () => resolve();
        recorder.onerror = (ev) => reject(ev.error || new Error("MediaRecorder error"));
      });

      const nudgeTrack = () => {
        try {
          if (videoTrack && typeof videoTrack.requestFrame === "function") {
            videoTrack.requestFrame();
          }
        } catch (_) {}
      };

      recorder.start(250);
      nudgeTrack();

      const frameInterval = 1000 / FPS;
      const startTime = performance.now();
      let renderedFrames = 1;

      await new Promise((resolve) => {
        function tick() {
          const elapsed = performance.now() - startTime;
          if (elapsed >= totalDurationMs) {
            drawAt(totalDurationMs);
            nudgeTrack();
            renderedFrames += 1;
            resolve();
            return;
          }
          drawAt(elapsed);
          nudgeTrack();
          renderedFrames += 1;
          const nowElapsed = performance.now() - startTime;
          const nextSlot = Math.floor(nowElapsed / frameInterval) + 1;
          const delay = Math.max(4, Math.round(nextSlot * frameInterval - nowElapsed));
          setTimeout(tick, delay);
        }
        setTimeout(tick, Math.round(frameInterval));
      });

      // Brief tail hold so MediaRecorder flushes the final keyframe/frame cleanly
      await new Promise((r) => setTimeout(r, 180));
      recorder.stop();
      await stopped;

      const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || "video/webm" });
      if (blob.size === 0) {
        throw new Error("MediaRecorder produced an empty WebM blob");
      }
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = "";
      const chunkSize = 0x8000;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
      }

      return {
        base64: btoa(bin),
        mimeType: recorder.mimeType || mimeType || "video/webm",
        durationMs: totalDurationMs,
        frameCount: renderedFrames,
        width: W,
        height: H,
      };
    } finally {
      if (stream) {
        for (const tr of stream.getTracks()) {
          try {
            tr.stop();
          } catch (_) {}
        }
      }
      canvas.remove();
    }
  })()`);

  const buf = Buffer.from(recorded.base64, "base64");
  const hasEbmlHeader =
    buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
  if (!hasEbmlHeader) {
    throw new Error(
      `Recorded WebM failed EBML header check (got ${buf.subarray(0, 4).toString("hex")}, ${buf.length} bytes)`,
    );
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, buf);
  const relPath = path.relative(ROOT, outPath).replace(/\\/g, "/");
  console.log(
    `Saved ${relPath} (${recorded.width}x${recorded.height} @${fps}fps, ${(recorded.durationMs / 1000).toFixed(1)}s, ${recorded.frameCount} draws, ${recorded.mimeType}, ${(buf.length / 1024).toFixed(1)} KB)`,
  );
  return {
    outPath,
    bytes: buf.length,
    mimeType: recorded.mimeType,
    durationMs: recorded.durationMs,
    frameCount: recorded.frameCount,
  };
}

async function main() {
  const chromePath = findChrome();
  if (!chromePath) {
    console.error(
      "Chrome not found. Install Chrome or set DARKLENS_CHROME:\n" +
        "  npx --yes @puppeteer/browsers install chrome@stable",
    );
    process.exit(1);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const fastApi = await startRealFastApi();
  const { server, baseUrl, dynamicPages } = await startStaticServer(ROOT, fastApi ? fastApi.url : null);
  const browser = await Browser.launch({
    chromePath,
    width: 1280,
    height: 900,
    headless: true,
  });

  const gifFrames = [];
  const palette = buildUiPalette();

  try {
    // =========================================================================
    // A. Live Split-Pane Sandbox Flows (10 genuine shots + animated GIF frames)
    // =========================================================================
    const tab = await browser.openTab(`${baseUrl}/demo-sandbox.html`);
    try {
      await setViewport(tab, 1280, 820, 2);
      await waitIframeText(tab, "KoraClub Protect+");
      await waitPanelText(tab, "Check before you buy");

      // 01. Split-pane Checkout Start
      const f1 = await saveShot(tab, "01-sandbox-checkout-start.png", { x: 0, y: 0, width: 1280, height: 820 });
      gifFrames.push({ png: f1, delayCs: 180 });

      // 02. Live Masked Preview (opaque #111827 bars over real checkout fields)
      await setViewport(tab, 1280, 880, 2);
      await clickPanelButton(tab, "Review this offer");
      await waitPanelText(tab, "Preview what leaves your browser");
      await sleep(250);
      const f2 = await saveShot(tab, "02-masked-preview-live.png", { x: 0, y: 0, width: 1280, height: 880 });
      gifFrames.push({ png: f2, delayCs: 220 });

      // 03. Grounded Findings + Expanded "Why was this flagged?" + Live On-Page Highlight
      await setViewport(tab, 1280, 920, 2);
      await clickPanelButton(tab, "Send redacted check");
      await waitPanelText(tab, "Offer & checkout review");
      await clickPanelButton(tab, "Show Fair Path");
      await tab.evaluate(`(() => {
        const firstDetails = document.querySelector("#dl-panel-root article.dl-finding details");
        if (firstDetails) firstDetails.open = true;
      })()`);
      await sleep(300);
      const f3 = await saveShot(tab, "03-checkout-findings-highlight.png", { x: 0, y: 0, width: 1280, height: 920 });
      gifFrames.push({ png: f3, delayCs: 260 });

      // 04. Live Before & After Standard Recheck (shopper unticks Protect+ -> -₹399 verified)
      await setViewport(tab, 1280, 920, 2);
      await tab.evaluate(`(() => {
        const w = document.getElementById("dl-demo-frame").contentWindow;
        if (w && w.darklens) w.darklens.clearHighlight();
      })()`);
      await clickInIframe(tab, "#protect");
      await waitIframeText(tab, "Pay ₹1,048");
      await clickPanelButton(tab, "Compare Before & After");
      await waitPanelText(tab, "−₹399 today");
      await sleep(250);
      const f4 = await saveShot(tab, "04-before-after-standard.png", { x: 0, y: 0, width: 1280, height: 920 });
      gifFrames.push({ png: f4, delayCs: 240 });

      // Capture genuine printable HTML evidence report directly from the completed checkout + recheck state
      const reportHtml = await tab.evaluate(`(() => {
        const panelText = document.getElementById("dl-panel-root").innerText;
        if (!window.DarkLensExport) throw new Error("DarkLensExport missing");
        const iframe = document.getElementById("dl-demo-frame");
        const page = iframe.contentWindow.darklens.describe();
        // Rebuild the exact redacted checkout report from the live state (before/after + findings + masked shot)
        const protectCtrl = page.controls.find((c) => c.kind === "checkbox");
        const beforePage = JSON.parse(JSON.stringify(page));
        beforePage.displayed_total = "₹1,447";
        if (protectCtrl) {
          beforePage.controls = beforePage.controls.map((c) =>
            c.id === protectCtrl.id ? Object.assign({}, c, { checked: true }) : c
          );
        }
        const beforeMoney = window.DarkLensSandboxEngine.checkMoneyLive(beforePage);
        const afterMoney = window.DarkLensSandboxEngine.checkMoneyLive(page);
        const findings = window.DarkLensSandboxEngine.buildGroundedFindings(beforePage, beforeMoney, null, "cloud-deep-scan");
        const regions = beforePage.private_regions.map((r, i) => Object.assign({}, r, { id: "r" + i, visible: false }));
        const maskedPng = window.DarkLensSandboxEngine.renderMaskedCanvas(iframe, beforePage, regions);
        const state = {
          context: { siteLabel: "demo/checkout.html", pageTitle: beforePage.title, scan_id: "sb_scan_1" },
          preview: { summary: { imageDataUrl: maskedPng } },
          results: {
            schema_version: "1.0",
            scan_id: "sb_scan_1",
            mode: "cloud-deep-scan",
            model_label: "Recorded Gemini replay + live JS checks",
            siteLabel: "demo/checkout.html",
            pageTitle: beforePage.title,
            coverage: ["visible_dom_live", "totals_in_paise_live", "recorded_gemini_replay"],
            limitations: ["Sandbox mode: deterministic paise & DOM checks run live in browser alongside recorded Gemini replay."],
            deadline_assessment: "INSUFFICIENT",
            money: beforeMoney,
            findings,
          },
          comparison: {
            badge: "VERIFIED CHANGE",
            userAction: "The live checkout total dropped by ₹399 after your change.",
            before: window.DarkLensSandboxEngine.buildCompareColumn("Before", beforePage, beforeMoney, page, "before"),
            after: window.DarkLensSandboxEngine.buildCompareColumn("After", page, afterMoney, beforePage, "after"),
            predicted_reduction_paise: 39900,
            observed_reduction_paise: 39900,
            coupled_discount_delta_paise: 0,
            caveat: "Observed live on the interactive demo checkout before payment. Not a receipt.",
          },
        };
        return window.DarkLensExport.toPrintableHtml(window.DarkLensExport.buildReport(state));
      })()`);
      dynamicPages.set("/_evidence-report.html", reportHtml);

      // 06. PII Redaction Diff view (panel-focused @2x)
      await clickPanelButton(tab, "PII redaction");
      await waitPanelText(tab, "[EXCLUDED_INPUT]");
      await capturePanelOnly(tab, "06-pii-redaction-diff.png");

      // 05. Coupled Bundle Discount Loss (checkout-bundle.html: ₹1,447 -> ₹1,099, net -₹348, lost ₹51)
      await setViewport(tab, 1280, 920, 2);
      await clickShopTab(tab, "KoraClub Bundle (−₹51)");
      await waitIframeText(tab, "Bundle prices apply");
      await waitPanelText(tab, "Check before you buy");
      await clickPanelButton(tab, "Review this offer");
      await waitPanelText(tab, "Preview what leaves your browser");
      await clickPanelButton(tab, "Send redacted check");
      await waitPanelText(tab, "Offer & checkout review");
      await clickInIframe(tab, "#protect");
      await waitIframeText(tab, "Pay ₹1,099");
      await clickPanelButton(tab, "Compare Before & After");
      await waitPanelText(tab, "−₹348 today");
      await sleep(250);
      const f5 = await saveShot(tab, "05-before-after-bundle-delta.png", { x: 0, y: 0, width: 1280, height: 920 });
      gifFrames.push({ png: f5, delayCs: 260 });

      // 07. Honest Clean Control Store (checkout-honest.html: ₹1,300, zero false alarms)
      await setViewport(tab, 1280, 840, 2);
      await clickShopTab(tab, "Tarang Books (Clean)");
      await waitIframeText(tab, "Hardcover box set");
      await waitPanelText(tab, "Check before you buy");
      await clickPanelButton(tab, "Review this offer");
      await waitPanelText(tab, "Preview what leaves your browser");
      await clickPanelButton(tab, "Send redacted check");
      await waitPanelText(tab, "Nothing flagged on this page");
      await sleep(250);
      await saveShot(tab, "07-honest-checkout-clean.png", { x: 0, y: 0, width: 1280, height: 840 });

      // 08. Sale A — Honest Countdown Timer (ends cleanly, price rises ₹499 -> ₹699)
      await setViewport(tab, 1280, 840, 2);
      await clickShopTab(tab, "Sale A (Honest Timer)");
      await waitIframeText(tab, "Aurel Buds Pro");
      await waitPanelText(tab, "Check before you buy");
      await clickPanelButton(tab, "Verify locally (offline)");
      await waitPanelText(tab, "First scan on this page");
      await clickInIframe(tab, "#skip-end");
      await waitIframeText(tab, "This offer has ended");
      await clickPanelButton(tab, "Rescan page");
      await waitPanelText(tab, "Review before checking countdown");
      await clickPanelButton(tab, "Verify locally (offline)");
      await waitPanelText(tab, "₹699");
      await sleep(250);
      await saveShot(tab, "08-sale-a-honest-timer.png", { x: 0, y: 0, width: 1280, height: 840 });

      // 09. Sale B — Resetting Fake Timer (Skip +6 min -> Reload -> Suspicious)
      await setViewport(tab, 1280, 840, 2);
      await clickShopTab(tab, "Sale B (Resetting Timer)");
      await waitIframeText(tab, "Aurel Buds Air");
      await waitPanelText(tab, "Check before you buy");
      await clickPanelButton(tab, "Verify locally (offline)");
      await waitPanelText(tab, "First scan on this page");
      await clickInIframe(tab, "#skip");
      await sleep(250);
      await tab.evaluate("document.getElementById('dl-sandbox-reload').click()");
      await waitIframeText(tab, "15:00");
      await waitPanelText(tab, "Check before you buy");
      await clickPanelButton(tab, "Verify locally (offline)");
      await waitPanelText(tab, "The end of the sale moved");
      await tab.evaluate(`(() => {
        const d = document.querySelector("#dl-panel-root article.dl-finding details");
        if (d) d.open = true;
      })()`);
      await sleep(250);
      await saveShot(tab, "09-sale-b-fake-timer-suspicious.png", { x: 0, y: 0, width: 1280, height: 840 });

      // 10. Sale B — Past Expiry Contradicted (00:00 yet still ₹499)
      await clickInIframe(tab, "#skip-end");
      await waitIframeText(tab, "00:00");
      await clickPanelButton(tab, "Rescan page");
      await waitPanelText(tab, "Review before checking countdown");
      await clickPanelButton(tab, "Verify locally (offline)");
      await waitPanelText(tab, "The countdown ended but the price is still");
      await tab.evaluate(`(() => {
        const d = document.querySelector("#dl-panel-root article.dl-finding details");
        if (d) d.open = true;
      })()`);
      await sleep(250);
      await saveShot(tab, "10-sale-b-fake-timer-contradicted.png", { x: 0, y: 0, width: 1280, height: 840 });

      // Build looping animated GIF89a walkthrough from real captured frames
      const gifW = 960;
      const gifH = 660;
      const quantized = [];
      for (const item of gifFrames) {
        const indices = await quantizeFrameInBrowser(tab, item.png, gifW, gifH, palette);
        quantized.push({ indices, delayCs: item.delayCs });
      }
      const gifBuf = encodeGif89a(gifW, gifH, palette, quantized);
      fs.writeFileSync(path.join(OUT_DIR, "darklens-demo.gif"), gifBuf);
      console.log(
        `Saved docs/media/darklens-demo.gif (${gifW}x${gifH}, ${quantized.length} frames, ${(gifBuf.length / 1024).toFixed(1)} KB)`,
      );

      // Record HD 1280x880 @ 30fps WebM video walkthrough from the 6 key @2x screenshots
      const walkthroughFrames = [
        {
          src: `${baseUrl}/docs/media/01-sandbox-checkout-start.png`,
          caption: "Step 1/6 · Local-First Side Panel Start (Zero Auto-Clicks)",
          holdMs: 2600,
        },
        {
          src: `${baseUrl}/docs/media/02-masked-preview-live.png`,
          caption: "Step 2/6 · Local #111827 PII Masking Before Any Upload",
          holdMs: 2600,
        },
        {
          src: `${baseUrl}/docs/media/03-checkout-findings-highlight.png`,
          caption: "Step 3/6 · Grounded Findings, Exact Quotes & On-Page Highlight",
          holdMs: 2800,
        },
        {
          src: `${baseUrl}/docs/media/04-before-after-standard.png`,
          caption: "Step 4/6 · Verified −₹399 Opt-Out Delta After Shopper Unticks",
          holdMs: 2700,
        },
        {
          src: `${baseUrl}/docs/media/05-before-after-bundle-delta.png`,
          caption: "Step 5/6 · Coupled −₹51 Bundle Discount Clawback Caught",
          holdMs: 2800,
        },
        {
          src: `${baseUrl}/docs/media/09-sale-b-fake-timer-suspicious.png`,
          caption: "Step 6/6 · Resetting Flash-Sale Countdown Caught Deterministically",
          holdMs: 2900,
        },
      ];
      await recordWalkthroughVideo(tab, walkthroughFrames, path.join(OUT_DIR, "darklens-walkthrough.webm"));
    } finally {
      await browser.closeTab(tab.targetId);
    }

    // =========================================================================
    // B. Real Chrome Extension Options Page probing live FastAPI /readyz
    // =========================================================================
    const optTab = await browser.openTab(`${baseUrl}/extension/options.html`);
    try {
      await setViewport(optTab, 860, 740, 2);
      await waitFor(
        () => optTab.evaluate(`Boolean(document.getElementById("backend-url") && document.getElementById("test-btn"))`),
        { timeout: 10000, what: "options.html form" },
      );
      await optTab.evaluate(`(() => {
        const input = document.getElementById("backend-url");
        input.value = ${JSON.stringify(baseUrl)};
        input.dispatchEvent(new Event("input", { bubbles: true }));
        document.getElementById("test-btn").click();
      })()`);
      await waitFor(
        () =>
          optTab.evaluate(`(() => {
            const box = document.getElementById("status-box");
            return Boolean(box && box.dataset.visible === "true" && !box.textContent.startsWith("Testing"));
          })()`),
        { timeout: 10000, what: "options.html /readyz status" },
      );
      await saveShot(optTab, "11-options-readyz-check.png", { x: 0, y: 0, width: 860, height: 740 });
    } finally {
      await browser.closeTab(optTab.targetId);
    }

    // =========================================================================
    // C. Genuine Printable HTML Evidence Report generated by exportReport.js
    // =========================================================================
    const repTab = await browser.openTab(`${baseUrl}/_evidence-report.html`);
    try {
      await setViewport(repTab, 920, 1200, 2);
      await waitFor(
        () => repTab.evaluate(`Boolean(document.body && document.body.innerText.includes("DarkLens Redacted Evidence Report"))`),
        { timeout: 10000, what: "printable evidence report" },
      );
      const repHeight = await repTab.evaluate("Math.ceil(document.documentElement.scrollHeight)");
      await setViewport(repTab, 920, repHeight, 2);
      await saveShot(repTab, "12-evidence-report-html.png", { x: 0, y: 0, width: 920, height: repHeight });
    } finally {
      await browser.closeTab(repTab.targetId);
    }

    // =========================================================================
    // D. Error Resilience & Ultra-Narrow 320px Responsive Reference States
    // =========================================================================
    await capturePreviewScreen(
      browser,
      baseUrl,
      "screen=errors&error=network&width=380",
      "13-error-resilience-fallback.png",
    );
    await capturePreviewScreen(
      browser,
      baseUrl,
      "screen=before-after&width=320",
      "14-narrow-320px-responsive.png",
    );
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
    if (fastApi) fastApi.close();
  }
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
