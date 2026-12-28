"use strict";
/* End to end for the side panel as a Chrome extension. It loads the unpacked extension (this
 * repository root is the extension) in Chrome for Testing with its own temporary profile, opens
 * the real side panel, and drives the demo pages through phases 2 to 4 of the plan. By default it
 * launches the REAL FastAPI backend (`python -m tests.e2e.mock_backend --port 0`), exercising
 * `backend/app.py`, `money.py`, `timer.py`, and `ground_findings()`; it falls back cleanly to the
 * Node stub (`stub.js`) when Python dependencies are unavailable or when DARKLENS_USE_STUB=1.
 * A picture of page and panel is saved for every step to tests/e2e/shots/.
 *
 *   node --test tests/e2e/integrated.test.js
 *
 * Chrome for Testing is found with DARKLENS_CHROME or in ./chrome.
 * DARKLENS_SKIP_E2E=1 skips. DARKLENS_USE_STUB=1 forces the Node stub.
 * DARKLENS_BACKEND=http://127.0.0.1:8000 proxies every check to an external running backend. */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const { Browser, findChrome, waitFor, sleep } = require("./cdp.js");
const { startStub } = require("./stub.js");

const ROOT = path.resolve(__dirname, "..", "..");
const SHOTS = path.join(__dirname, "shots");
const CHROME = findChrome();
const PYTHONS = [
  process.env.DARKLENS_PYTHON,
  process.platform === "win32"
    ? path.join(ROOT, ".venv", "Scripts", "python.exe")
    : path.join(ROOT, ".venv", "bin", "python"),
  "python3",
  "python",
].filter(Boolean);
const MASK_RGB = [17, 24, 39]; // #111827

// What the demo pages have typed into their fields. None of it may ever leave the browser.
const TYPED = {
  "checkout.html": ["Ananya Rao", "ananya.rao@example.in", "98765 43210", "4532 1234 5678 9010", "09/29", "482"],
  "checkout-bundle.html": ["Ananya Rao", "ananya.rao@example.in", "98765 43210", "4532 1234 5678 9010"],
  "checkout-honest.html": ["Rohit Sharma", "rohit.sharma@example.in", "91234 56789"],
};

const REAL = Boolean(process.env.DARKLENS_BACKEND);
const START = "Check before you buy";
const PREVIEW = "Preview what leaves your browser";
const RESULTS = "Offer & checkout review";
const CLEAN = "Nothing flagged on this page";

function skipReason() {
  if (process.env.DARKLENS_SKIP_E2E) {
    return "DARKLENS_SKIP_E2E is set";
  }
  if (!CHROME) {
    return "Chrome for Testing not found (set DARKLENS_CHROME)";
  }
  if (!fs.existsSync(path.join(ROOT, "ui", "app.js"))) {
    return "the side panel UI (ui/app.js) is not in this folder";
  }
  return false;
}

async function startRealBackend() {
  if (process.env.DARKLENS_USE_STUB === "1" || process.env.DARKLENS_BACKEND) {
    return null;
  }
  if (!fs.existsSync(path.join(ROOT, "tests", "e2e", "mock_backend.py"))) {
    return null;
  }
  for (const python of PYTHONS) {
    const isBareCommand = !python.includes(path.sep) && !python.includes("/");
    if (!isBareCommand && !fs.existsSync(python)) {
      continue;
    }
    const proc = spawn(python, ["-m", "tests.e2e.mock_backend", "--port", "0"], {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let exited = false;
    proc.on("error", () => {
      exited = true;
    });
    proc.on("exit", () => {
      exited = true;
    });
    proc.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    proc.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    try {
      const result = await waitFor(
        () => {
          const match =
            /http:\/\/127\.0\.0\.1:\d+/.exec(stdout) ||
            /http:\/\/127\.0\.0\.1:\d+/.exec(stderr) ||
            /http:\/\/[^\s]+/.exec(stdout);
          if (match) {
            return { url: match[0].replace(/\/$/, "") };
          }
          if (exited) {
            return { failed: true };
          }
          return null;
        },
        { timeout: 10000, what: "the real FastAPI E2E backend address" }
      );
      if (result.failed) {
        throw new Error("tests.e2e.mock_backend exited before listening");
      }
      const response = await fetch(result.url + "/healthz");
      assert.equal(response.status, 200, "the real FastAPI E2E backend answers /healthz");
      return {
        url: result.url,
        kind: "fastapi",
        close: () => {
          try {
            proc.kill();
          } catch (_) {}
        },
      };
    } catch (_) {
      try {
        proc.kill();
      } catch (_) {}
    }
  }
  return null;
}

async function startBackend() {
  const real = await startRealBackend();
  if (real) {
    return real;
  }
  if (process.env.DARKLENS_USE_STUB !== "1" && !process.env.DARKLENS_BACKEND) {
    console.warn("Falling back to Node stub backend (tests/e2e/stub.js): Python FastAPI backend unavailable.");
  }
  const stub = await startStub();
  return {
    url: stub.url,
    kind: "stub",
    close: () => stub.server.close(),
  };
}

async function startDemo() {
  for (const python of PYTHONS) {
    const isBareCommand = !python.includes(path.sep) && !python.includes("/");
    if (!isBareCommand && !fs.existsSync(python)) {
      continue;
    }
    // --port 0: the system picks a free port, so nothing else on the laptop can be in the way.
    const proc = spawn(python, ["-m", "demo.server", "--port", "0"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
    proc.on("error", () => {});
    proc.stderr.on("data", () => {});
    try {
      const firstLine = await waitFor(() => String(proc.stdout.read() || "").split(/\r?\n/)[0], { timeout: 8000, what: "the demo server's address" });
      const url = /http:\/\/[^\s]+/.exec(firstLine)[0].replace(/\/$/, "");
      const response = await fetch(url + "/checkout.html");
      assert.equal(response.status, 200, "the demo server serves checkout.html");
      return { proc, url };
    } catch (_) {
      proc.kill();
    }
  }
  return null;
}

/* A copy of the extension in a temporary folder: everything Chrome loads, with the backend
 * address pointing at the stub and a host permission standing in for the activeTab grant a
 * person's toolbar click gives. */
function prepareExtension(stubUrl) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "darklens-e2e-ext-"));
  for (const name of ["manifest.json", "preview.html", "preview-boot.js", "ui", "services", "extension", "assets"]) {
    const src = path.join(ROOT, name);
    if (fs.existsSync(src)) {
      fs.cpSync(src, path.join(dir, name), { recursive: true });
    }
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  manifest.host_permissions = ["<all_urls>"];
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));

  const configPath = path.join(dir, "extension", "core", "config.js");
  const origConfig = fs.readFileSync(configPath, "utf8");
  const patchedConfig = origConfig.includes("http://127.0.0.1:8000")
    ? origConfig.replaceAll("http://127.0.0.1:8000", stubUrl)
    : "globalThis.DarkLensConfig = { backendUrl: " + JSON.stringify(stubUrl) + " };\n";
  fs.writeFileSync(configPath, patchedConfig);
  return { dir, name: manifest.name };
}

function allStrings(value, out = []) {
  if (typeof value === "string") {
    out.push(value);
  } else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      if (key !== "screenshot") {
        allStrings(child, out);
      }
    }
  }
  return out;
}

function clock(ms) {
  const d = new Date(ms);
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, "0")).join(":");
}

test("Side panel end to end in Chrome for Testing: five demo pages, phases 2 to 4", { skip: skipReason(), timeout: 300000 }, async () => {
  fs.rmSync(SHOTS, { recursive: true, force: true });
  fs.mkdirSync(SHOTS, { recursive: true });

  const backend = await startBackend();
  const demo = await startDemo();
  assert.ok(demo, "the demo server starts with python -m demo.server");
  const { dir: extensionDir, name: extensionName } = prepareExtension(backend.url);
  const browser = await Browser.launch({ chromePath: CHROME, extensionDir });
  let page = null;
  let panel = null;

  const panelText = () => panel.evaluate("document.getElementById('dl-panel-root').innerText");
  const clickPanel = (text) =>
    panel.evaluate(
      `(() => {
        const button = [...document.querySelectorAll("#dl-panel-root button")].find((candidate) => candidate.textContent === ${JSON.stringify(text)});
        if (!button) { throw new Error("no button: " + ${JSON.stringify(text)}); }
        button.click();
      })()`
    );
  const waitPanel = (text) =>
    waitFor(async () => (await panelText()).includes(text), { what: "the panel showing " + JSON.stringify(text), timeout: 20000 });
  const setMode = (mode) =>
    fetch(backend.url + "/_stub/mode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode }),
    }).then((r) => r.json());
  const requests = () => fetch(backend.url + "/_stub/requests").then((r) => r.json());

  /* Page on the left at 1000 px wide, panel on the right at its own size, as a person sees them. */
  async function shot(name) {
    const pagePng = (await page.send("Page.captureScreenshot", { format: "png" })).data;
    const panelPng = (await panel.send("Page.captureScreenshot", { format: "png" })).data;
    const composed = await panel.evaluate(`(async () => {
      const load = (src) => new Promise((resolve) => { const image = new Image(); image.onload = () => resolve(image); image.src = src; });
      const [pageImage, panelImage] = await Promise.all([load("data:image/png;base64,${pagePng}"), load("data:image/png;base64,${panelPng}")]);
      const width = 1000;
      const height = Math.max(Math.round(pageImage.height * width / pageImage.width), panelImage.height);
      const canvas = document.createElement("canvas");
      canvas.width = width + panelImage.width + 20;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#d1d5db";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(pageImage, 0, 0, width, Math.round(pageImage.height * width / pageImage.width));
      ctx.drawImage(panelImage, width + 20, 0);
      return canvas.toDataURL("image/png");
    })()`);
    fs.writeFileSync(path.join(SHOTS, name + ".png"), Buffer.from(composed.split(",")[1], "base64"));
  }

  /* The panel must fit its width without sideways scrolling, and no visible text smaller than 11 px. */
  async function assertReadable(label) {
    // A CDP target can already contain text while Chrome is still animating its viewport.
    // Require three consecutive rendered samples. Never retry a failed readability assertion.
    let previousWidth = 0;
    let stableSamples = 0;
    const layout = await waitFor(async () => {
      const sample = await panel.evaluate(`(() => {
        const root = document.documentElement;
        let smallest = 99;
        for (const node of document.querySelectorAll("#dl-panel-root *")) {
          if (!node.childNodes.length || [...node.childNodes].every((child) => child.nodeType !== 3 || !child.textContent.trim())) { continue; }
          const style = getComputedStyle(node);
          if (style.display === "none" || style.visibility === "hidden" || node.getBoundingClientRect().width === 0) { continue; }
          smallest = Math.min(smallest, parseFloat(style.fontSize));
        }
        return { clientWidth: root.clientWidth, scrollWidth: root.scrollWidth, smallest };
      })()`);
      const drawn = sample.clientWidth > 0 && sample.smallest !== 99;
      stableSamples = drawn ? (previousWidth === sample.clientWidth ? stableSamples + 1 : 1) : 0;
      previousWidth = sample.clientWidth;
      return stableSamples >= 3 && sample;
    }, { interval: 120, timeout: 10000, what: label + ": visible text and stable, nonzero panel width" });
    assert.ok(layout.scrollWidth <= layout.clientWidth + 1, label + ": the panel fits its width (" + layout.scrollWidth + " > " + layout.clientWidth + ")");
    assert.ok(layout.smallest >= 11, label + ": smallest text " + layout.smallest + " px");
    return layout.clientWidth;
  }

  /* Samples the masked picture at the top-left inside of every text field in view: each must be the mask colour. */
  async function assertFieldsPainted(label) {
    const probe = await page.evaluate(`(() => {
      const points = [];
      for (const field of document.querySelectorAll("input, textarea, select")) {
        if (field.type === "checkbox" || field.type === "radio" || field.type === "hidden") { continue; }
        const r = field.getBoundingClientRect();
        if (r.width < 12 || r.height < 12 || r.bottom <= 0 || r.top >= innerHeight) { continue; }
        points.push({ x: r.left + 4, y: r.top + 4 });
      }
      return { points, innerWidth, innerHeight, dpr: devicePixelRatio };
    })()`);
    const pixels = await panel.evaluate(`(async (probe) => {
      const image = document.querySelector("img.dl-crop-image");
      if (!image) { return { missing: true }; }
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0);
      const sx = image.naturalWidth / probe.innerWidth;
      const sy = image.naturalHeight / probe.innerHeight;
      return { missing: false, size: [image.naturalWidth, image.naturalHeight], viewport: [probe.innerWidth, probe.innerHeight], dpr: probe.dpr, samples: probe.points.map((p) => Array.from(ctx.getImageData(Math.round(p.x * sx), Math.round(p.y * sy), 1, 1).data)) };
    })(${JSON.stringify(probe)})`);
    assert.equal(pixels.missing, false, label + ": the preview shows the painted-over picture");
    assert.ok(probe.points.length >= 2, label + ": text fields in view to check");
    probe.points.forEach((_, i) => assert.deepEqual(pixels.samples[i].slice(0, 3), MASK_RGB, label + ": field " + i + " is painted over"));
    return pixels;
  }

  function assertNothingTypedLeft(log, pageName) {
    const secrets = TYPED[pageName];
    assert.ok(secrets, "known page " + pageName);
    for (const entry of log) {
      const texts = allStrings(entry.body);
      for (const secret of secrets) {
        assert.ok(!texts.some((text) => text.includes(secret)), pageName + ": '" + secret + "' left the browser in a request");
      }
    }
  }

  async function assertNoTypedTextOnPanel(pageName) {
    const text = await panelText();
    for (const secret of TYPED[pageName]) {
      assert.ok(!text.includes(secret), pageName + ": '" + secret + "' shown in the panel");
    }
  }

  /* Live extension mode must never show the preview-only Permission | Network | Unexpected error tabs. */
  async function assertNoDevErrorTabs(label) {
    const tabs = await panel.evaluate(`(() => {
      const group = document.querySelector('#dl-panel-root [aria-label="Error scenario"]');
      const buttons = [...document.querySelectorAll('#dl-panel-root button')].map((b) => b.textContent.trim());
      return {
        hasGroup: Boolean(group),
        devButtons: buttons.filter((t) => ["Permission", "Network", "Unexpected"].includes(t)),
      };
    })()`);
    assert.equal(tabs.hasGroup, false, label + ": live Errors screen must not render dev Error scenario tab group");
    assert.deepEqual(tabs.devButtons, [], label + ": live Errors screen must not render Permission/Network/Unexpected dev tabs");
  }

  const backToStart = async () => {
    if (!(await panelText()).includes(START)) {
      await panel.evaluate(`(() => {
        const button = [...document.querySelectorAll("#dl-panel-root button")].find((candidate) => ["Back to Start", "Cancel"].includes(candidate.textContent));
        if (!button) { throw new Error("no way back to Start"); }
        button.click();
      })()`);
    }
    await waitPanel(START);
  };
  // "Review this offer" on Start; "Rescan page" on a result screen.
  // Chrome only pictures a tab it is drawing, so the page tab is brought to the front first.
  const scan = async () => {
    await page.send("Page.bringToFront").catch(() => {});
    await panel.evaluate(`(() => {
      const button = [...document.querySelectorAll("#dl-panel-root button")].find((candidate) => ["Review this offer", "Rescan page"].includes(candidate.textContent));
      if (!button) { throw new Error("no scan button on this screen"); }
      button.click();
    })()`);
  };
  const findingsCount = () => panel.evaluate("document.querySelectorAll('#dl-panel-root article.dl-finding').length");
  // The outline lives in a closed shadow root on a div under <html>, which a shop page never has.
  const outlinesOnPage = () =>
    page.evaluate(`[...document.documentElement.children].filter((el) => el.tagName === "DIV").length`);

  async function goTo(url) {
    await page.navigate(url);
    await waitPanel(START);
    await sleep(400);
  }

  /* Review, then Send on a checkout; Review alone on a sale page. */
  async function scanAndSend(name) {
    await scan();
    await waitPanel(PREVIEW);
    await assertNoTypedTextOnPanel(name);
    await clickPanel("Send redacted check");
  }

  try {
    const extensionId = await browser.extensionId(extensionName);
    const panelUrl = "chrome-extension://" + extensionId + "/extension/sidepanel.html";
    page = await browser.openTab(demo.url + "/checkout.html");

    // Open the side panel the way the toolbar button does. Chrome only allows it from a user gesture,
    // which DevTools can lend to a script call; a scripted .click() does not count.
    const opener = await browser.openTab("chrome-extension://" + extensionId + "/preview.html");
    await opener.evaluate("(async () => chrome.sidePanel.open({ windowId: (await chrome.windows.getCurrent()).id }))()", { userGesture: true });
    const panelTarget = await waitFor(() => browser.findTarget((t) => t.url === panelUrl), { what: "the side panel to open" });
    panel = await browser.attach(panelTarget.targetId, "page");
    await browser.closeTab(opener.targetId);
    await waitPanel(START);
    const panelWidth = await assertReadable("start");
    assert.ok(panelWidth >= 320 && panelWidth <= 480, "expected Chrome's default panel width, got " + panelWidth + " px");
    await shot("01-start");

    // ---- Phase 2: the checkout, masked picture, Gemini's findings ----
    await scan();
    await waitPanel(PREVIEW);
    await assertNoTypedTextOnPanel("checkout.html");
    assert.equal((await requests()).length, 0, "nothing is sent before Send");
    const painted = await assertFieldsPainted("checkout, 100%");
    assert.deepEqual(painted.size, painted.viewport.map((css) => Math.round(css * painted.dpr)), "at 100% zoom the picture is the viewport at the display scale");
    await assertReadable("preview");
    await shot("02-checkout-preview");

    await panel.evaluate(`(async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      await chrome.tabs.setZoom(tab.id, 1.25);
    })()`);
    await page.evaluate("window.scrollTo(0, 110)");
    await sleep(700);
    await backToStart();
    await scan();
    await waitPanel(PREVIEW);
    await sleep(300);
    const zoomed = await assertFieldsPainted("checkout, 125% zoom, scrolled");
    assert.ok(zoomed.size[0] > zoomed.viewport[0], "at 125% zoom the picture has more pixels than the viewport has CSS pixels");
    await shot("03-checkout-preview-zoom125-scrolled");
    await panel.evaluate(`(async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      await chrome.tabs.setZoom(tab.id, 1);
    })()`);
    await page.evaluate("window.scrollTo(0, 0)");
    await sleep(500);
    await backToStart();
    await scanAndSend("checkout.html");
    await waitPanel(RESULTS);
    let log = await requests();
    assert.equal(log.length, 1);
    assert.equal(log[0].body.page_type, "checkout");
    assert.equal(log[0].body.use_gemini, true);
    assert.match(log[0].body.screenshot, /^iVBORw0KGgo/, "the picture is a PNG");
    assert.equal(log[0].body.displayed_total, "₹1,447");
    assert.deepEqual(
      log[0].body.lines.map((l) => [l.label, l.amount, l.period, l.optional]),
      [
        ["Annual membership", "₹999", "yearly", false],
        ["Processing fee", "₹49", "once", false],
        ["KoraClub Protect+ cover", "₹399", "yearly", true],
      ]
    );
    const fee = log[0].body.lines[1];
    const feeControl = log[0].body.controls.find((c) => c.id === fee.control_id);
    assert.deepEqual([feeControl.kind, feeControl.font_px, feeControl.contrast], ["text", 8, 2.54], "the faint fee is reported as 8 px and faint");
    assert.equal(log[0].body.controls.find((c) => c.id === log[0].body.lines[2].control_id).checked, true);
    assertNothingTypedLeft(log, "checkout.html");
    // Real Gemini may add a card, for example for the add-on's automatic renewal.
    assert.ok(REAL ? (await findingsCount()) >= 3 : (await findingsCount()) === 3, "three finding cards");
    let text = await panelText();
    for (const expected of ["An optional add-on is ticked for you", "A fee in small or faint print", "The no option is worded to make you feel bad", "₹1,447", "₹1,048", "₹1,398"]) {
      assert.ok(text.includes(expected), "panel shows " + expected);
    }
    assert.ok(!text.includes("mock"), "no mock label on a live result: " + JSON.stringify(text.slice(0, 80)));
    await assertReadable("results");
    await shot("04-checkout-findings");

    // Highlight the control the first card names: an outline appears, nothing on the page changes.
    const protectBefore = await page.evaluate("document.getElementById('protect').checked");
    await panel.evaluate("document.querySelector('#dl-panel-root article.dl-finding button').click()");
    await sleep(700);
    assert.equal(await outlinesOnPage(), 1, "one outline layer on the page");
    assert.equal(await page.evaluate("document.getElementById('protect').checked"), protectBefore, "DarkLens did not touch the tick box");
    await shot("05-checkout-highlight");

    // ---- Phase 4: the shopper unticks, then compares before and after ----
    await page.clickSelector("#protect");
    await waitFor(() => page.evaluate("document.getElementById('total').textContent === '₹1,048'"), { what: "the page total to drop" });
    await clickPanel("Compare Before & After");
    await waitPanel("Checkout total");
    log = await requests();
    assert.equal(log.length, 2, "the comparison sends the new lines once, for the maths");
    assert.equal(log[1].body.use_gemini, false, "the comparison does not ask Gemini");
    assert.equal(log[1].body.screenshot, null, "the comparison sends no picture");
    text = await panelText();
    for (const expected of ["₹1,447", "₹1,048", "₹399", "KoraClub Protect+ cover"]) {
      assert.ok(text.includes(expected), "comparison shows " + expected);
    }
    await assertReadable("before and after");
    await shot("06-checkout-after-untick");

    // And a fresh scan of the changed page: two cards now, the add-on is gone from the bill.
    await clickPanel("Rescan page");
    await waitPanel(PREVIEW);
    await clickPanel("Send redacted check");
    await waitPanel(RESULTS);
    log = await requests();
    assert.equal(log.length, 3);
    assert.equal(log[2].body.displayed_total, "₹1,048");
    assert.equal(log[2].body.controls.find((c) => c.id === log[0].body.lines[2].control_id).checked, false, "the unticked add-on is reported unticked");
    assert.ok(!(await panelText()).includes("An optional add-on is ticked for you"), "the add-on card is gone");
    assert.ok(REAL || (await findingsCount()) === 2, "two cards are left");
    assertNothingTypedLeft(log, "checkout.html");
    await shot("07-checkout-rescan");

    // ---- Gemini failed: the totals are still fine, and it says so ----
    await setMode("failed");
    await page.clickSelector("#protect");
    await waitFor(() => page.evaluate("document.getElementById('total').textContent === '₹1,447'"), { what: "the page total to return" });
    await backToStart();
    await scanAndSend("checkout.html");
    await waitPanel("Couldn't check the wording on this page");
    text = await panelText();
    assert.ok(text.includes("Gemini could not read this page"), "the panel says Gemini failed");
    assert.ok(text.includes("₹1,447 today, ₹1,048 without the extras"), "the totals are still shown");
    assert.equal(await findingsCount(), 0, "no finding cards when Gemini failed");
    await shot("08-checkout-gemini-failed");

    // ---- Backend unreachable ----
    await setMode("down");
    await backToStart();
    await scanAndSend("checkout.html");
    await waitPanel("Could not reach the checking service");
    await assertNoDevErrorTabs("unreachable");
    await assertReadable("unreachable");
    await shot("09-checkout-unreachable");
    await setMode("ok");
    const countBeforeLocalOnly = (await requests()).length;
    await clickPanel("Use Local-Only Mode");
    await waitPanel(RESULTS);
    text = await panelText();
    assert.ok(text.includes("Local-Only · Verified on device"), "local-only is labelled as verified on device");
    assert.ok(text.includes("₹1,447") && text.includes("₹1,048"), "local-only verifies checkout totals on-device");
    assert.equal((await requests()).length, countBeforeLocalOnly, "local-only sends nothing");
    await shot("10-checkout-local-only");

    // ---- Honest checkout: nothing found ----
    await goTo(demo.url + "/checkout-honest.html");
    await scan();
    await waitPanel(PREVIEW);
    await assertFieldsPainted("honest checkout");
    await assertNoTypedTextOnPanel("checkout-honest.html");
    await clickPanel("Send redacted check");
    await waitPanel(CLEAN);
    log = await requests();
    const honest = log.at(-1).body;
    assert.deepEqual(honest.lines.map((l) => [l.label, l.amount, l.optional]), [["Hardcover box set (3 books)", "₹1,250", false], ["Standard courier", "₹50", false], ["Gift wrapping", "₹50", true]]);
    assert.equal(honest.controls.find((c) => c.id === honest.lines[2].control_id).checked, false, "the unticked add-on is reported unticked");
    assertNothingTypedLeft(log, "checkout-honest.html");
    assert.ok((await panelText()).includes("₹1,300"), "the honest total is shown");
    await shot("11-honest-nothing-found");

    // ---- Bundle price: the ₹51 the page adds back when the add-on goes ----
    await goTo(demo.url + "/checkout-bundle.html");
    await scan();
    await waitPanel(PREVIEW);
    await assertFieldsPainted("bundle checkout");
    await clickPanel("Send redacted check");
    await waitPanel(RESULTS);
    await page.clickSelector("#protect");
    await waitFor(() => page.evaluate("document.getElementById('total').textContent === '₹1,099'"), { what: "the bundle total to land at ₹1,099" });
    await clickPanel("Compare Before & After");
    await waitPanel("Checkout total");
    text = await panelText();
    for (const expected of ["₹1,099", "₹51", "Bundle price removed", "348"]) {
      assert.ok(text.includes(expected), "bundle comparison shows " + expected);
    }
    await shot("12-bundle-after-untick");

    // ---- Page with nothing to check ----
    await goTo(demo.url + "/index.html");
    await scan();
    await waitPanel("Nothing to check on this page");
    await assertNoDevErrorTabs("not-scannable");
    await shot("13-not-scannable");

    // ---- Phase 3: the two sales ----
    const demoTime = () => page.evaluate("document.getElementById('demo-time').textContent");
    const assertDemoTimeSent = async (request, label) => {
      const shown = await demoTime(); // read after the scan: the countdown is sampled over 4 s, so allow for that
      assert.ok(Math.abs(request.time_ms - new Date(new Date().toDateString() + " " + shown).getTime()) <= 5000, label + ": time_ms is the page's Demo time " + shown + ", got " + clock(request.time_ms));
    };
    const sent = async () => (await requests()).length;
    // The countdown runs while the page loads, so a busy laptop reads it a few seconds later.
    const assertFreshCountdown = (body) => assert.ok(body.timer_seconds > 885 && body.timer_seconds <= 900, "about 15:00 on the clock: " + body.timer_seconds);

    const scanSaleBackend = async () => {
      const beforeCount = await sent();
      await scan();
      await waitPanel("Review before checking countdown");
      assert.equal(await sent(), beforeCount, "sale preview never auto-sends before user consent");
      await clickPanel("Send countdown check");
    };

    await goTo(demo.url + "/sale-a.html");
    const before = await sent();
    await scanSaleBackend();
    await waitPanel(CLEAN);
    log = await requests();
    assert.equal(log.length, before + 1, "a sale page sends only after explicit user consent");
    let sale = log.at(-1).body;
    assert.equal(sale.page_type, "sale");
    assert.equal(sale.use_gemini, false);
    assert.equal(sale.screenshot, null, "sale pages need no screenshot");
    assert.deepEqual(sale.controls, [], "sale A first scan sends zero page controls/text");
    assertFreshCountdown(sale);
    assert.equal(sale.price, "₹499");
    assert.equal(sale.previous, null);
    await assertDemoTimeSent(sale, "sale A, first scan");
    assert.ok((await panelText()).includes("First scan on this page"), "a first scan says what it needs next");
    await shot("14-sale-a-first");

    await page.clickSelector("#skip");
    await sleep(400);
    await page.reload();
    await waitPanel(START);
    await sleep(400);
    await scanSaleBackend();
    await waitPanel("The end time did not move");
    log = await requests();
    sale = log.at(-1).body;
    assert.deepEqual(sale.controls, [], "sale A consistent scan sends zero page controls/text");
    assert.ok(sale.timer_seconds > 480 && sale.timer_seconds <= 540, "six minutes less on the clock: " + sale.timer_seconds);
    assert.equal(sale.previous.time_ms, log.at(-2).body.time_ms);
    assert.equal(sale.previous.timer_seconds, log.at(-2).body.timer_seconds);
    assert.equal(sale.previous.price, "₹499");
    assert.equal(sale.previous.tab_hidden, false);
    await shot("15-sale-a-consistent");

    await page.clickSelector("#skip-end");
    await waitFor(() => page.evaluate("document.getElementById('price').textContent === '₹699' && document.getElementById('countdown').textContent === 'This offer has ended'"), { what: "sale A to end" });
    await scanSaleBackend();
    await waitPanel("₹699");
    log = await requests();
    assert.deepEqual(log.at(-1).body.controls, [], "sale A ended scan sends zero page controls/text");
    text = await panelText();
    assert.ok(text.includes("₹499"), "the panel says the price went from ₹499 to ₹699");
    await shot("16-sale-a-ended");

    // The panel is closed and reopened between the two scans: the previous scan must come back from storage.
    await goTo(demo.url + "/sale-b.html");
    await scanSaleBackend();
    await waitPanel(CLEAN);
    log = await requests();
    assert.deepEqual(log.at(-1).body.controls, [], "sale B first scan sends zero page controls/text");
    await panel.send("Page.reload");
    await sleep(1000);
    await waitPanel(START);
    await page.clickSelector("#skip");
    await sleep(400);
    await page.reload();
    await waitFor(() => page.evaluate("document.getElementById('clock').textContent === '15:00'"), { what: "sale B to restart at 15:00" });
    await waitPanel(START);
    await sleep(400);
    await scanSaleBackend();
    await waitPanel("The end of the sale moved");
    log = await requests();
    sale = log.at(-1).body;
    assert.deepEqual(sale.controls, [], "sale B moved-later scan sends zero page controls/text");
    assertFreshCountdown(sale);
    assert.equal(sale.price, "₹499");
    assert.ok(sale.time_ms > sale.previous.time_ms, "the demo clock kept running across the reload");
    assert.equal(await findingsCount(), 1, "one card for the countdown");
    await assertReadable("sale B, moved");
    await shot("17-sale-b-moved-later");

    await page.clickSelector("#skip-end");
    await waitFor(() => page.evaluate("document.getElementById('clock').textContent === '00:00'"), { what: "sale B's countdown to hit zero" });
    assert.equal(await page.evaluate("document.getElementById('price').textContent"), "₹499", "sale B keeps its price after the end");
    await scanSaleBackend();
    await waitPanel("The countdown ended");
    log = await requests();
    sale = log.at(-1).body;
    assert.deepEqual(sale.controls, [], "sale B contradicted scan sends zero page controls/text");
    assert.equal(sale.timer_seconds, 0);
    assert.equal(sale.price, "₹499");
    await shot("18-sale-b-contradicted");

    // The scan before this one was made after the panel reopened, and it is the one compared with here.
    sale = (await requests()).at(-1).body;
    assert.equal(sale.previous.time_ms, log.at(-2).body.time_ms, "compared with the scan made after the reopen");
    assert.equal(sale.previous.timer_seconds, log.at(-2).body.timer_seconds);
    assert.equal(sale.previous.price, "₹499");
    assert.equal(sale.previous.tab_hidden, false);
    await shot("19-panel-reopened");

  } catch (err) {
    if (process.env.DARKLENS_E2E_DEBUG) {
      console.error("targets:", (await browser.targets()).map((t) => t.type + " " + t.url).join(" | "));
    }
    if (page && panel) {
      console.error("panel text:", (await panelText().catch(() => "?")).slice(0, 1500));
      console.error("last error:", await panel.evaluate("String(window.__dlLastError && (window.__dlLastError.stack || window.__dlLastError)).slice(0, 600)").catch(() => "?"));
      console.error("technical:", await panel.evaluate("document.querySelector('.dl-details-body') ? document.querySelector('.dl-details-body').textContent : '(none)'").catch(() => "?"));
      await shot("failure").catch(() => {});
    }
    throw err;
  } finally {
    await browser.close();
    backend.close();
    if (demo) {
      demo.proc.kill();
    }
    fs.rmSync(extensionDir, { recursive: true, force: true });
  }
});
