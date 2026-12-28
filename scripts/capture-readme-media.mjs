#!/usr/bin/env node
/**
 * Captures crisp README visual showcase screenshots into `docs/media/` using
 * headless Chrome via `tests/e2e/cdp.js` and an ephemeral local HTTP server.
 *
 * Outputs:
 *   docs/media/masked-preview.png
 *   docs/media/grounded-findings.png
 *   docs/media/before-after-delta.png
 *   docs/media/sandbox-overview.png
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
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

function startStaticServer(rootDir) {
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    let pathname = decodeURIComponent(reqUrl.pathname);
    if (pathname === "/") {
      pathname = "/demo-sandbox.html";
    }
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

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${address.port}` });
    });
  });
}

async function capturePreviewScreen(browser, baseUrl, screen, outputName) {
  const tab = await browser.openTab(`${baseUrl}/preview.html?screen=${encodeURIComponent(screen)}&width=380`);
  try {
    await tab.send("Emulation.setDeviceMetricsOverride", {
      width: 900,
      height: 1600,
      deviceScaleFactor: 2,
      mobile: false,
    });
    await waitFor(
      () =>
        tab.evaluate(`(() => {
          const frame = document.getElementById("dl-preview-frame");
          const root = document.getElementById("dl-panel-root");
          if (!frame || !root || !root.innerText.trim()) return false;
          const imgs = [...frame.querySelectorAll("img")];
          if (imgs.some((img) => !img.complete || img.naturalWidth === 0)) return false;
          return frame.getBoundingClientRect().height >= 200;
        })()`),
      { timeout: 15000, what: `preview screen ${screen} to render` },
    );
    await tab.evaluate("document.fonts ? document.fonts.ready.then(() => true) : true");
    await sleep(300);

    const measureFrame = () =>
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

    let rect = await measureFrame();

    // Ensure emulated viewport is tall enough that sticky headers stay anchored cleanly,
    // then re-measure in case scrollbar removal shifted the centered frame horizontally.
    const requiredHeight = Math.max(1600, Math.ceil(rect.y + rect.height + 40));
    if (requiredHeight > 1600) {
      await tab.send("Emulation.setDeviceMetricsOverride", {
        width: 900,
        height: requiredHeight,
        deviceScaleFactor: 2,
        mobile: false,
      });
      await sleep(150);
      rect = await measureFrame();
    }

    const { data } = await tab.send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: true,
      clip: {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        scale: 1,
      },
    });
    const outPath = path.join(OUT_DIR, outputName);
    fs.writeFileSync(outPath, Buffer.from(data, "base64"));
    console.log(`Saved docs/media/${outputName} (${rect.width}x${rect.height} CSS px @2x)`);
  } finally {
    await browser.closeTab(tab.targetId);
  }
}

async function captureSandboxOverview(browser, baseUrl, outputName) {
  const tab = await browser.openTab(`${baseUrl}/demo-sandbox.html`);
  try {
    await tab.send("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 800,
      deviceScaleFactor: 2,
      mobile: false,
    });
    await waitFor(
      () =>
        tab.evaluate(`(() => {
          const panel = document.getElementById("dl-panel-root");
          const iframe = document.getElementById("dl-demo-frame");
          if (!panel || !panel.querySelector("button")) return false;
          if (!iframe || !iframe.contentDocument || iframe.contentDocument.readyState !== "complete") return false;
          return (iframe.contentDocument.body && iframe.contentDocument.body.innerText || "").includes("KoraClub");
        })()`),
      { timeout: 15000, what: "demo-sandbox.html with KoraClub checkout iframe to render" },
    );
    await tab.evaluate("document.fonts ? document.fonts.ready.then(() => true) : true");
    await sleep(350);

    const { data } = await tab.send("Page.captureScreenshot", {
      format: "png",
      clip: {
        x: 0,
        y: 0,
        width: 1280,
        height: 800,
        scale: 1,
      },
    });
    const outPath = path.join(OUT_DIR, outputName);
    fs.writeFileSync(outPath, Buffer.from(data, "base64"));
    console.log(`Saved docs/media/${outputName} (1280x800 CSS px @2x)`);
  } finally {
    await browser.closeTab(tab.targetId);
  }
}

async function main() {
  const chromePath = findChrome();
  if (!chromePath) {
    console.error(
      "Chrome for Testing not found. Install it or set DARKLENS_CHROME:\n" +
        "  npx --yes @puppeteer/browsers install chrome@stable",
    );
    process.exit(1);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const { server, baseUrl } = await startStaticServer(ROOT);
  const browser = await Browser.launch({
    chromePath,
    width: 1280,
    height: 900,
    headless: true,
  });

  try {
    await capturePreviewScreen(browser, baseUrl, "masked-preview", "masked-preview.png");
    await capturePreviewScreen(browser, baseUrl, "results", "grounded-findings.png");
    await capturePreviewScreen(browser, baseUrl, "before-after", "before-after-delta.png");
    await captureSandboxOverview(browser, baseUrl, "sandbox-overview.png");
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
