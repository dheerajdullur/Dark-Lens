"use strict";
/* End to end for a checkout inside a frame of another site, the way Shopflo carts are: a page on
 * 127.0.0.1 embeds the cart from localhost. The real side panel reads the cart through the frame,
 * paints its private boxes where the frame lies, paints the other frame over whole, ignores a hidden
 * frame, outlines and rechecks in the frame, and sends the right total. A picture of page and panel
 * is saved for every step to tests/e2e/shots/.
 *
 *   node --test tests/e2e/frame.test.js
 *
 * Chrome for Testing is found with DARKLENS_CHROME or in ./chrome. DARKLENS_SKIP_E2E=1 skips.
 * Neither the toolbar click nor the permission question can be made by automation: the test copy
 * of the manifest is given every site as a host permission, standing in for both. */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const { Browser, findChrome, waitFor, sleep } = require("./cdp.js");
const { startStub } = require("./stub.js");

const ROOT = path.resolve(__dirname, "..", "..");
const SHOTS = path.join(__dirname, "shots");
const CHROME = findChrome();
const MASK_RGB = [17, 24, 39]; // #111827
const FRAME_BG = [232, 245, 233]; // the cart's own background

// What the pages have typed into their fields. None of it may leave the browser.
const TYPED = ["Ananya Rao", "ananya.rao@example.in", "ad-frame-secret", "hidden-secret"];

const START = "Check before you buy";
const PREVIEW = "Preview what leaves your browser";
const RESULTS = "Offer & checkout review";
const CLEAN = "Nothing flagged on this page";

/* The cart page does what the test asks of it through messages from the top page: "rects" answers
 * where its parts lie, "scroll" scrolls it, "wrap" and "unwrap" tick and untick an optional add-on. */
function cartPage(body) {
  return `<!doctype html><html><head><meta charset="utf-8"><script>
    const setTotal = (paise) => { document.getElementById("total").textContent = "₹" + paise / 100; };
    addEventListener("message", (event) => {
      if (event.data === "scroll") { window.scrollTo(0, 30); }
      if (event.data === "wrap" && !document.getElementById("wrap")) {
        const row = document.createElement("p");
        row.style.margin = "4px 0";
        row.innerHTML = '<label><input type="checkbox" id="wrap" checked> Gift wrapping ₹50</label>';
        document.getElementById("totalrow").before(row);
        setTotal(22800);
      }
      if (event.data === "unwrap") { document.getElementById("wrap").checked = false; setTotal(17800); }
      if (event.data !== "rects") { return; }
      const box = (id) => { const r = document.getElementById(id).getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; };
      parent.postMessage({ email: box("email"), phone: box("phone"), swatch: box("swatch"), scrollY, innerWidth, innerHeight, outlines: [...document.documentElement.children].filter((el) => el.tagName === "DIV").length }, "*");
    });
  </script></head><body style="margin:0;font:14px sans-serif;background:#e8f5e9">
    <div style="padding:12px 16px">
      <h2 id="heading" style="margin:0 0 8px;font-size:18px">Your cart</h2>
      <div id="items">
        <p style="margin:4px 0">Biscoff • 18g Protein • Sugar Free Dark Chocolate • 100g <b>₹89</b></p>
        <p style="margin:4px 0">Dutch Truffle • 25g Protein • Sugar Free Dark Chocolate • 10 <b>₹89</b></p>
        <p style="margin:4px 0">Free gift: Biscoff • 18g Protein • Sugar Free Dark Chocolate • 100g <s style="font-size:12px">₹225</s> <b>Free</b></p>
      </div>
      <p id="totalrow" style="margin:12px 0 4px;font-size:15px"><span>Estimated total</span> <span><s style="font-size:12px">₹675</s> <b id="total" style="font-size:18px">₹178</b></span> <span style="font-size:12px">You saved ₹497!</span></p>
      <label>Email <input id="email" value="ananya.rao@example.in" style="display:block;width:240px;height:28px;margin:8px 0"></label>
      <p style="margin:8px 0"><span id="swatch" style="display:inline-block;width:24px;height:24px;background:#e8f5e9;border:1px solid #2e7d32"></span> Nothing private here</p>
      <p style="margin:8px 0">Ship updates to <span id="phone">98765 43210</span></p>
      <button id="checkout" style="height:32px;padding:0 16px">Checkout</button>
      <div style="height:500px"></div>
    </div>${body || ""}</body></html>`;
}

const PAGES = {
  "/cart.html": cartPage(),
  "/ad.html": `<!doctype html><html><body style="margin:0;font:14px sans-serif;background:#fff3e0"><p>Ad: Save more with coupon <b>SAVE10</b></p><input value="ad-frame-secret" style="width:160px;height:24px"><p>Total ₹777</p></body></html>`,
  "/hidden.html": cartPage(`<p>Hidden frame HIDDENFRAME</p>`),
  "/tiny.html": cartPage(`<p>Tiny frame TINYFRAME</p>`)
};

function startServers() {
  let cartPort = 0;
  const frame = http.createServer((req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.setHeader("cache-control", "no-store");
    res.end(PAGES[req.url.split("?")[0]] || "");
  });
  const top = http.createServer((req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.setHeader("cache-control", "no-store");
    res.end(`<!doctype html><html><head><meta charset="utf-8"><script>
      window.addEventListener("message", (event) => { if (event.data && event.data.email) { window.__rects = event.data; } });
    </script></head><body style="margin:0;font:16px sans-serif;background:#fff">
      <div style="padding:16px 0 0 24px">
        <h1 style="margin:0;font-size:22px">Ditch the guilt · your cart</h1>
        <p>Free shipping over ₹499. Write to <span id="mail">care@example.in</span></p>
        <input id="search" value="Ananya Rao" style="display:block;width:220px;height:28px;margin:8px 0" placeholder="Search">
      </div>
      <div style="height:40px"></div>
      <div style="display:flex;align-items:flex-start;gap:28px;margin-left:60px">
        <iframe id="cart" src="http://localhost:${cartPort}/cart.html" style="display:block;width:520px;height:440px;border:6px solid #333"></iframe>
        <iframe id="ad" src="http://localhost:${cartPort}/ad.html" style="display:block;width:300px;height:220px;border:0"></iframe>
      </div>
      <iframe id="hidden" src="http://localhost:${cartPort}/hidden.html" style="display:none"></iframe>
      <iframe id="tiny" src="http://localhost:${cartPort}/tiny.html" style="width:20px;height:20px;border:0"></iframe>
      <div style="height:400px"></div>
    </body></html>`);
  });
  return new Promise((resolve) => {
    frame.listen(0, "127.0.0.1", () => {
      cartPort = frame.address().port;
      top.listen(0, "127.0.0.1", () => resolve({ frame, top, cartPort, url: "http://127.0.0.1:" + top.address().port }));
    });
  });
}

/* A copy of the extension in a temporary folder, its backend the stub. Every site is a host
 * permission here: it stands in for the toolbar click (which lets the panel read the page and take
 * its picture) and for the Yes the shopper gives the permission question about the cart's site. */
function prepareExtension(stubUrl) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "darklens-e2e-ext-"));
  for (const name of ["manifest.json", "preview.html", "preview-boot.js", "ui", "services", "extension"]) {
    fs.cpSync(path.join(ROOT, name), path.join(dir, name), { recursive: true });
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  manifest.host_permissions = ["<all_urls>"];
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
  fs.writeFileSync(path.join(dir, "extension", "core", "config.js"), "globalThis.DarkLensConfig = { backendUrl: " + JSON.stringify(stubUrl) + " };\n");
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

test("A checkout in a frame of another site: read through the frame, masked in place, the right total", { skip: skip(), timeout: 180000 }, async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const stub = await startStub();
  const servers = await startServers();
  const { dir: extensionDir, name: extensionName } = prepareExtension(stub.url);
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
  const waitPanel = (text) => waitFor(async () => (await panelText()).includes(text), { what: "the panel showing " + JSON.stringify(text), timeout: 20000 });
  const requests = () => fetch(stub.url + "/_stub/requests").then((r) => r.json());
  const tell = (message) => page.evaluate("document.getElementById('cart').contentWindow.postMessage(" + JSON.stringify(message) + ", '*')");

  /* Where everything lies now, in the top page's CSS pixels: the top page's own field, the cart
   * iframe's content box, the ad iframe, and inside the cart (asked through the top page): its
   * email field, its printed phone number, an empty patch of its background, how far it is scrolled. */
  async function layout() {
    await page.evaluate("window.__rects = null; document.getElementById('cart').contentWindow.postMessage('rects', '*')");
    const inner = await waitFor(() => page.evaluate("window.__rects"), { what: "the cart to answer where its fields lie" });
    const outer = await page.evaluate(`(() => {
      const box = (id) => { const el = document.getElementById(id); const r = el.getBoundingClientRect(); return { x: r.left + el.clientLeft, y: r.top + el.clientTop, width: el.clientWidth, height: el.clientHeight }; };
      return { search: box("search"), cart: box("cart"), ad: box("ad"), innerWidth, innerHeight, dpr: devicePixelRatio };
    })()`);
    return Object.assign(outer, { inner });
  }

  /* The colour of the painted-over picture at points given in the top page's CSS pixels. */
  async function sampled(points) {
    const probe = await layout();
    const colors = await panel.evaluate(`(async (probe) => {
      const image = document.querySelector("img.dl-crop-image");
      if (!image) { return { missing: true }; }
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0);
      const sx = image.naturalWidth / probe.innerWidth;
      const sy = image.naturalHeight / probe.innerHeight;
      return { missing: false, size: [image.naturalWidth, image.naturalHeight], samples: ${JSON.stringify(points)}.map(([x, y]) => Array.from(ctx.getImageData(Math.round(x * sx), Math.round(y * sy), 1, 1).data)) };
    })(${JSON.stringify(probe)})`);
    return Object.assign({ probe }, colors);
  }

  const inside = (box, fx, fy) => [box.x + box.width * fx, box.y + box.height * fy];

  /* The cart's email field and printed phone number are painted over; the cart itself is shown
   * (a patch of its background is its own colour); the page's own field is still painted over. */
  async function assertCartMasked(label) {
    const first = await layout();
    const cart = first.cart;
    const toTop = (box, fx, fy) => [cart.x + box.x + box.width * fx, cart.y + box.y + box.height * fy];
    const points = [
      toTop(first.inner.email, 0.5, 0.5),
      toTop(first.inner.phone, 0.6, 0.5),
      toTop(first.inner.swatch, 0.5, 0.5),
      inside(first.search, 0.5, 0.5),
      [8, 8] // the page's margin, left of its heading
    ];
    const { probe, missing, size, samples } = await sampled(points);
    assert.equal(missing, false, label + ": the preview shows the painted-over picture");
    assert.deepEqual(samples[0].slice(0, 3), MASK_RGB, label + ": the cart's email field is painted over at " + points[0].map(Math.round));
    assert.deepEqual(samples[1].slice(0, 3), MASK_RGB, label + ": the phone number printed in the cart is painted over");
    assert.deepEqual(samples[2].slice(0, 3), FRAME_BG, label + ": the cart itself is shown, not painted over, at " + points[2].map(Math.round));
    assert.deepEqual(samples[3].slice(0, 3), MASK_RGB, label + ": the page's own field is still painted over");
    assert.notDeepEqual(samples[4].slice(0, 3), MASK_RGB, label + ": the page outside the frames is shown");
    return { probe, size };
  }

  /* Every point of a grid across the ad iframe is the mask colour: painted over whole. */
  async function assertAdPainted(label) {
    const first = await layout();
    const grid = [];
    for (let i = 1; i < 6; i++) {
      for (let j = 1; j < 5; j++) {
        grid.push(inside(first.ad, i / 6, j / 5));
      }
    }
    const { missing, samples } = await sampled(grid);
    assert.equal(missing, false, label + ": the preview shows the painted-over picture");
    samples.forEach((rgb, i) => assert.deepEqual(rgb.slice(0, 3), MASK_RGB, label + ": the ad frame is painted over at " + grid[i].map(Math.round)));
  }

  /* Page on the left at 1000 px wide, panel on the right; the painted-over picture beside them. */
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
    const masked = await panel.evaluate("(() => { const image = document.querySelector('img.dl-crop-image'); return image ? image.src : null; })()");
    if (masked) {
      fs.writeFileSync(path.join(SHOTS, name + "-masked.png"), Buffer.from(masked.split(",")[1], "base64"));
    }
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

  try {
    const extensionId = await browser.extensionId(extensionName);
    const panelUrl = "chrome-extension://" + extensionId + "/extension/sidepanel.html";
    page = await browser.openTab(servers.url + "/cart");
    const opener = await browser.openTab("chrome-extension://" + extensionId + "/preview.html");
    await opener.evaluate("(async () => chrome.sidePanel.open({ windowId: (await chrome.windows.getCurrent()).id }))()", { userGesture: true });
    const panelTarget = await waitFor(() => browser.findTarget((t) => t.url === panelUrl), { what: "the side panel to open" });
    panel = await browser.attach(panelTarget.targetId, "page");
    await browser.closeTab(opener.targetId);
    await waitPanel(START);
    await sleep(1200);

    // ---- Review: the cart in the frame is read and masked in its place ----
    await scan();
    await waitPanel(PREVIEW);
    assert.equal((await requests()).length, 0, "nothing is sent before Send");
    await sleep(300);
    const flat = await assertCartMasked("cart, 100%");
    assert.deepEqual(flat.size, [Math.round(flat.probe.innerWidth * flat.probe.dpr), Math.round(flat.probe.innerHeight * flat.probe.dpr)], "at 100% zoom the picture is the viewport at the display scale");
    await assertAdPainted("ad frame, 100%");
    await shot("frame-01-preview");

    // ---- 125% zoom, the page and the cart both scrolled ----
    await panel.evaluate(`(async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      await chrome.tabs.setZoom(tab.id, 1.25);
    })()`);
    await page.evaluate("window.scrollTo(0, 60)");
    await tell("scroll");
    await sleep(800);
    await backToStart();
    await scan();
    await waitPanel(PREVIEW);
    await sleep(300);
    const zoomed = await assertCartMasked("cart, 125% zoom, scrolled");
    assert.ok(zoomed.size[0] > zoomed.probe.innerWidth, "at 125% zoom the picture has more pixels than the viewport has CSS pixels");
    assert.ok(zoomed.probe.inner.scrollY > 0, "the cart was scrolled inside its frame");
    await assertAdPainted("ad frame, 125% zoom, scrolled");
    await shot("frame-02-preview-zoom125-scrolled");

    // ---- Back to 100%, send it: the right total, the two items, nothing typed, nothing hidden ----
    await panel.evaluate(`(async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      await chrome.tabs.setZoom(tab.id, 1);
    })()`);
    await page.evaluate("window.scrollTo(0, 0)");
    await sleep(600);
    await backToStart();
    await scan();
    await waitPanel(PREVIEW);
    await clickPanel("Send redacted check");
    await waitPanel(CLEAN);
    let log = await requests();
    assert.equal(log.length, 1);
    const body = log[0].body;
    assert.equal(body.page_type, "checkout");
    assert.equal(body.displayed_total, "₹178", "the total, not the saving (₹497) or the struck price (₹675)");
    assert.deepEqual(body.lines.map((l) => [l.label, l.amount, l.optional]), [
      ["Biscoff • 18g Protein • Sugar Free Dark Chocolate • 100g", "₹89", false],
      ["Dutch Truffle • 25g Protein • Sugar Free Dark Chocolate • 10", "₹89", false]
    ]);
    assert.match(body.screenshot, /^iVBORw0KGgo/, "the picture is a PNG");
    const sent = allStrings(body).join("\n");
    for (const secret of TYPED) {
      assert.ok(!sent.includes(secret), "'" + secret + "' left the browser in a request");
    }
    for (const elsewhere of ["HIDDENFRAME", "TINYFRAME", "₹999", "SAVE10", "₹777", "Free shipping over ₹499"]) {
      assert.ok(!sent.includes(elsewhere), "'" + elsewhere + "' from a frame that was not the cart, or from the page around it, left the browser");
    }
    let shown = await panelText();
    assert.ok(shown.includes("₹178"), "the panel shows the total");
    assert.equal(await findingsCount(), 0, "no finding was invented");
    for (const secret of TYPED) {
      assert.ok(!shown.includes(secret), "'" + secret + "' shown in the panel");
    }
    await shot("frame-03-result");

    // ---- An add-on ticked inside the frame: a card, its outline drawn in the frame, and a recheck
    // of the frame after the shopper unticks it ----
    await tell("wrap");
    await sleep(300);
    await backToStart();
    await scan();
    await waitPanel(PREVIEW);
    await clickPanel("Send redacted check");
    await waitPanel(RESULTS);
    log = await requests();
    assert.equal(log.at(-1).body.displayed_total, "₹228", "the frame's new total");
    assert.ok(log.at(-1).body.lines.some((line) => line.label === "Gift wrapping" && line.amount === "₹50" && line.optional), "the add-on is a line of its own");
    assert.equal(await findingsCount(), 1, "one card, for the ticked add-on");
    await panel.evaluate("document.querySelector('#dl-panel-root article.dl-finding button').click()");
    await sleep(700);
    assert.equal((await layout()).inner.outlines, 1, "one outline layer inside the frame");
    assert.equal(await page.evaluate(`[...document.documentElement.children].filter((el) => el.tagName === "DIV").length`), 0, "and none on the page around it");
    await tell("unwrap");
    await sleep(300);
    await clickPanel("Compare Before & After");
    await waitPanel("Checkout total");
    shown = await panelText();
    assert.ok(shown.includes("₹228") && shown.includes("₹178") && shown.includes("₹50"), "the comparison shows the cart's total before and after the change");
    assert.equal((await requests()).length, 3, "the comparison sends the frame's new lines once");
    await shot("frame-04-after-change");
  } catch (err) {
    if (page && panel) {
      console.error("panel text:", (await panelText().catch(() => "?")).slice(0, 1500));
      console.error("technical:", await panel.evaluate("document.querySelector('.dl-details-body') ? document.querySelector('.dl-details-body').textContent : '(none)'").catch(() => "?"));
      await shot("frame-failure").catch(() => {});
    }
    throw err;
  } finally {
    await browser.close();
    stub.server.close();
    servers.frame.close();
    servers.top.close();
    fs.rmSync(extensionDir, { recursive: true, force: true });
  }
});

function skip() {
  if (process.env.DARKLENS_SKIP_E2E === "1") {
    return "DARKLENS_SKIP_E2E is set";
  }
  return CHROME ? false : "Chrome for Testing not found (set DARKLENS_CHROME)";
}
