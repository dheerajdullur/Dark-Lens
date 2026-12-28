"use strict";
/* DarkLens extension logic without a browser: node --test tests/extension.test.js */

const test = require("node:test");
const assert = require("node:assert/strict");

const parse = require("../extension/core/parse.js");
const payload = require("../extension/core/payload.js");
const mask = require("../extension/core/mask.js");
const storeModule = require("../extension/core/store.js");
const api = require("../extension/core/api.js");
require("../extension/core/tabReader.js");

const salePage = {
  page_type: "sale",
  url: "http://127.0.0.1:8080/sale-a.html",
  time_ms: Date.UTC(2026, 11, 28, 4, 0, 5),
  timer_seconds: 900,
  price: "₹499",
  controls: [{ id: "c1", text: "Sale ends in 15:00", kind: "text" }],
  lines: [],
  displayed_total: null,
  private_regions: [],
  viewport: { width: 1200, height: 800 },
  timer_control: "c1"
};

const checkoutPage = {
  page_type: "checkout",
  url: "http://127.0.0.1:8080/checkout.html#top",
  time_ms: Date.UTC(2026, 11, 28, 4, 1, 0),
  timer_seconds: 0,
  price: null,
  controls: [
    { id: "c1", text: "KoraClub Protect+ cover, ₹399 a year", kind: "checkbox", checked: true, font_px: 14, contrast: 13 },
    { id: "c2", text: "Processing fee ₹49", kind: "text", font_px: 8, contrast: 2.54 }
  ],
  lines: [
    { control_id: "c2", label: "Processing fee", amount: "₹49", period: "once", optional: false },
    { control_id: "c1", label: "KoraClub Protect+ cover", amount: "₹399", period: "yearly", optional: true }
  ],
  displayed_total: "₹1,447",
  private_regions: [{ x: 10, y: 20, width: 200, height: 30 }],
  viewport: { width: 1200, height: 800 },
  timer_control: null
};

const planAnswer = {
  findings: [{ type: "basket_sneaking", control_id: "c1", quote: "Protection plan", explanation: "Already ticked for you" }],
  timer: null,
  money: { status: "verified", today: "₹1,447", without_extras: "₹1,048", next_year: "₹1,398", next_year_without_extras: "₹999", reason: "" },
  gemini: "used"
};

test("amounts: Indian commas, Rs. and INR spellings, paise, and things that are not amounts", () => {
  assert.deepEqual(
    parse.findAmounts("Total due today ₹1,447, then Rs. 999 and INR 1,048.50").map((found) => [found.amount, found.paise]),
    [
      ["₹1,447", 144700],
      ["₹999", 99900],
      ["₹1,048.50", 104850]
    ]
  );
  assert.equal(parse.amountToPaise("₹1,00,000"), 10000000);
  assert.equal(parse.amountToPaise("₹1,447"), 144700);
  assert.equal(parse.amountToPaise("15:00"), null);
  assert.equal(parse.amountToPaise("₹TBC"), null);
  assert.equal(parse.amountToPaise("about ₹999"), null);
  assert.deepEqual(parse.findAmounts("training room"), []);
  assert.equal(parse.formatPaise(39900), "₹399");
  assert.equal(parse.formatPaise(12345600), "₹1,23,456");
  assert.equal(parse.formatPaise(104850), "₹1,048.50");
});

test("countdowns and the demo clock", () => {
  assert.equal(parse.countdownSeconds("15:00"), 900);
  assert.equal(parse.countdownSeconds(" 00:00 "), 0);
  assert.equal(parse.countdownSeconds("1:02:03"), 3723);
  assert.equal(parse.countdownSeconds("This offer has ended"), null);
  assert.equal(parse.countdownSeconds("12:75"), null);
  assert.equal(parse.formatDuration(539), "08:59");

  const now = new Date(2026, 11, 28, 9, 30, 0).getTime();
  assert.equal(parse.demoTimeMs("Demo time 10:06:05", now), new Date(2026, 11, 28, 10, 6, 5).getTime());
  assert.equal(parse.demoTimeMs("Sale ends in 15:00", now), null);
  assert.equal(parse.formatClock(new Date(2026, 11, 28, 10, 6, 5).getTime()), "10:06:05");
});

test("periods and labels", () => {
  assert.equal(parse.periodOf("Annual membership ₹999 / year"), "yearly");
  assert.equal(parse.periodOf("KoraClub Protect+ cover, ₹399 a year"), "yearly");
  assert.equal(parse.periodOf("Streaming ₹199 per month"), "monthly");
  assert.equal(parse.periodOf("Processing fee ₹49"), "once");
  const cover = "KoraClub Protect+ cover, ₹399 a year";
  assert.equal(parse.labelBefore(cover, cover.indexOf("₹")), "KoraClub Protect+ cover");
  assert.equal(parse.labelBefore("  Total due today: ₹1,447", 18), "Total due today");
});

test("sensitive text is hidden, prices and countdowns are not", () => {
  const masked = parse.maskSensitiveText(
    "ananya.rao@example.in +91 98765 43210 4532 1234 5678 9010 ananya.rao@okhdfcbank OTP 482910 pays ₹1,447 before 15:00"
  );
  assert.equal(masked, "[hidden email] [hidden phone] [hidden card] [hidden upi id] OTP [hidden code] pays ₹1,447 before 15:00");
  assert.equal(parse.containsSensitivePattern("Total ₹1,447"), false);
  assert.equal(parse.containsSensitivePattern("rohit.sharma@example.in"), true);
});

test("contrast of faint and normal text", () => {
  assert.equal(parse.contrastRatio("#9ca3af", "#ffffff"), 2.54);
  assert.equal(parse.contrastRatio("rgb(31, 41, 55)", "rgba(255, 255, 255, 1)"), 14.68);
  assert.equal(parse.contrastRatio("inherit", "#ffffff"), null);
});

test("request: sale sends the timer and price, checkout sends the lines and total, never input values", () => {
  const sale = payload.build(salePage, { previous: null, useGemini: false, screenshot: null });
  assert.deepEqual(Object.keys(sale).sort(), ["controls", "displayed_total", "lines", "page_type", "previous", "price", "screenshot", "tab_hidden", "time_ms", "timer_seconds", "use_gemini"].sort());
  assert.equal(sale.page_type, "sale");
  assert.equal(sale.timer_seconds, 900);
  assert.equal(sale.price, "₹499");
  assert.equal(sale.displayed_total, null);
  assert.equal(sale.previous, null);
  assert.equal(sale.screenshot, null);

  const checkout = payload.build(checkoutPage, { previous: { time_ms: 1, timer_seconds: 0, price: null }, useGemini: true, screenshot: "data:image/png;base64,AAAA" });
  assert.equal(checkout.timer_seconds, 0);
  assert.equal(checkout.price, null);
  assert.equal(checkout.displayed_total, "₹1,447");
  assert.equal(checkout.screenshot, "AAAA");
  assert.deepEqual(checkout.previous, { time_ms: 1, timer_seconds: 0, price: null });
  assert.deepEqual(checkout.controls[0], { id: "c1", text: "KoraClub Protect+ cover, ₹399 a year", kind: "checkbox", checked: true, font_px: 14, contrast: 13 });
  assert.equal("value" in checkout.controls[0], false);
});

test("previous scan: first scan, same run, skipped forward, and a demo reset", () => {
  const savedAt = 1000000;
  const record = payload.recordOf({ page_type: "sale", time_ms: 5000, timer_seconds: 900, price: "₹499", displayed_total: null }, {}, savedAt);
  assert.equal(payload.previousScan(null, { timeMs: 9000, realNow: 1004000 }), null);
  assert.deepEqual(payload.previousScan(record, { timeMs: 9000, realNow: 1004000 }), { time_ms: 5000, timer_seconds: 900, price: "₹499", tab_hidden: false });
  assert.deepEqual(payload.previousScan(record, { timeMs: 365000, realNow: 1004000 }), { time_ms: 5000, timer_seconds: 900, price: "₹499", tab_hidden: false }, "skip buttons move the page clock ahead");
  assert.equal(payload.previousScan(record, { timeMs: 4000, realNow: 1004000 }), null, "clock went backwards");
  assert.equal(payload.previousScan(record, { timeMs: 6000, realNow: 1090000 }), null, "page clock ran slower than the real clock: a reset");
  assert.equal(payload.pageKey("http://a/b.html#x"), "http://a/b.html");
});

test("masking: boxes are padded, clipped to the viewport and painted in device pixels", () => {
  const boxes = [
    { x: 10, y: 10, width: 100, height: 20 },
    { x: -5, y: 790, width: 40, height: 30 },
    { x: 1300, y: 10, width: 10, height: 10 }
  ];
  assert.deepEqual(mask.paintable(boxes, { width: 1200, height: 800 }), [
    { x: 7, y: 7, width: 106, height: 26 },
    { x: 0, y: 787, width: 38, height: 13 }
  ]);

  const painted = [];
  const context = { fillStyle: "", fillRect: (x, y, w, h) => painted.push([x, y, w, h]), fillText() {} };
  mask.paint(context, [{ x: 100, y: 200, width: 50, height: 20 }], 1.25, 1.25);
  assert.deepEqual(painted, [[125, 250, 63, 25]]);
  assert.equal(context.fillStyle, "#111827");
});

test("store keeps one scan per page without its fragment and prunes to the newest", async () => {
  const data = new Map();
  const storage = {
    get: async (key) => (key === null ? Object.fromEntries(data) : { [key]: data.get(key) }),
    set: async (object) => Object.entries(object).forEach(([k, v]) => data.set(k, v)),
    remove: async (keys) => [].concat(keys).forEach((k) => data.delete(k))
  };
  const store = storeModule.createStore(storage);
  await store.put("http://a/page.html#one", { saved_at: 1, request: {}, answer: {} });
  assert.deepEqual(await store.get("http://a/page.html#two"), { saved_at: 1, request: {}, answer: {} });
  assert.equal(await store.get("http://a/other.html"), null);

  // Two products of one shop are two pages; their query never lands in storage as text.
  await store.put("http://a/item?id=1&email=a@b.in", { saved_at: 2, request: {}, answer: {} });
  assert.equal(await store.get("http://a/item?id=2&email=a@b.in"), null);
  assert.ok(await store.get("http://a/item?email=a@b.in&id=1&utm_source=x"));
  assert.equal([...data.keys()].some((name) => name.includes("a@b.in")), false);

  for (let i = 0; i < 45; i++) {
    await store.put("http://a/page-" + i, { saved_at: i, request: {}, answer: {} });
  }
  assert.equal(data.size, storeModule.KEEP);
  assert.equal(await store.get("http://a/page.html"), null, "the oldest scan went first");
  assert.ok(await store.get("http://a/page-44"));
});

test("backend call: an answer, a refusal and a connection that fails", async () => {
  const request = { page_type: "sale" };
  const good = await api.analyze("http://127.0.0.1:8000/", request, { fetchImpl: async () => ({ ok: true, json: async () => ({ findings: [] }) }) });
  assert.deepEqual(good, { findings: [] });

  let seen;
  await assert.rejects(
    api.analyze("http://127.0.0.1:8000", request, {
      fetchImpl: async (url, init) => {
        seen = { url, init };
        return { ok: false, status: 422, text: async () => "bad" };
      }
    }),
    (err) => err instanceof api.RejectedError && err.status === 422
  );
  assert.equal(seen.url, "http://127.0.0.1:8000/analyze");
  assert.equal(seen.init.method, "POST");

  await assert.rejects(api.analyze("http://127.0.0.1:8000", request, { fetchImpl: async () => { throw new TypeError("Failed to fetch"); } }), api.UnreachableError);
});

test("payload.build treats product pages like checkout for controls and screenshot", () => {
  const productPage = {
    page_type: "product",
    url: "https://shop.example.in/products/headphones",
    time_ms: Date.UTC(2026, 11, 28, 5, 0, 0),
    timer_seconds: 120,
    price: "₹1,999",
    displayed_total: "₹9,999",
    controls: [{ id: "c1", text: "Add to Bag", kind: "button" }],
    lines: [{ control_id: "c1", label: "Ignored", amount: "₹1", period: "once", optional: false }]
  };
  const built = payload.build(productPage, { previous: null, useGemini: true, screenshot: "data:image/png;base64,PRODIMG" });
  assert.equal(built.page_type, "product");
  assert.equal(built.use_gemini, true);
  assert.equal(built.timer_seconds, 0);
  assert.equal(built.price, "₹1,999");
  assert.equal(built.displayed_total, null);
  assert.deepEqual(built.lines, []);
  assert.deepEqual(built.controls, productPage.controls);
  assert.equal(built.screenshot, "PRODIMG");

  const withoutPrice = payload.build({ ...productPage, price: "" }, { previous: null, useGemini: false, screenshot: null });
  assert.equal(withoutPrice.price, null);
  assert.equal(withoutPrice.use_gemini, false);
  assert.deepEqual(withoutPrice.controls, productPage.controls);
  assert.equal(withoutPrice.screenshot, null);
});

test("extract.js classifies product pages via hasPurchaseCta while keeping non-CTA pages as none", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const vm = require("node:vm");
  const code = fs.readFileSync(path.join(__dirname, "../extension/core/extract.js"), "utf8");
  const ctx = {
    DarkLensParse: parse,
    window: { innerWidth: 1200, height: 800, innerHeight: 800 },
    location: { href: "https://shop.example.in/products/item" },
    document: { body: null, title: "" },
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3, DOCUMENT_POSITION_PRECEDING: 2 },
    HTMLElement: class HTMLElement {}
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(code, ctx);
  const { hasPurchaseCta } = ctx.darklens;

  assert.equal(hasPurchaseCta([{ control: { kind: "button", text: "Add to Cart" } }]), true);
  assert.equal(hasPurchaseCta([{ control: { kind: "button", text: "Add to Bag" } }]), true);
  assert.equal(hasPurchaseCta([{ control: { kind: "link", text: "Buy it now" } }]), true);
  assert.equal(hasPurchaseCta([{ control: { kind: "button", text: "Buy Now" } }]), true);
  assert.equal(hasPurchaseCta([{ control: { kind: "link", text: "Proceed to Buy" } }]), true);
  assert.equal(hasPurchaseCta([{ control: { kind: "button", text: "Proceed to Checkout" } }]), true);

  // Backwards compatibility: text nodes, savings rows, plain clocks, and unrelated buttons never match.
  assert.equal(hasPurchaseCta([{ control: { kind: "text", text: "Lamp ₹900" } }]), false);
  assert.equal(hasPurchaseCta([{ control: { kind: "text", text: "Book ₹499 10:00" } }]), false);
  assert.equal(hasPurchaseCta([{ control: { kind: "text", text: "Add to cart" } }]), false);
  assert.equal(hasPurchaseCta([{ control: { kind: "button", text: "Learn more" } }]), false);
  assert.equal(hasPurchaseCta([]), false);

  // Full describe() check on minimal DOM for product vs onlySavings vs plain clock.
  function runDescribe(spec) {
    const mkText = (data, el) => ({ nodeType: 3, data, parentElement: el, childNodes: [] });
    const mkEl = (tag, attrs = {}, children = [], style = {}) => {
      const el = {
        nodeType: 1,
        tagName: tag.toUpperCase(),
        isConnected: true,
        childNodes: [],
        labels: [],
        value: attrs.value || "",
        getAttribute: (k) => (attrs[k] ?? null),
        closest: () => null,
        getRootNode: () => doc,
        compareDocumentPosition: () => 0,
        getBoundingClientRect: () => ({ left: 10, top: 10, right: 100, bottom: 40, width: 90, height: 30 }),
        matches: (sel) => sel.split(",").map((s) => s.trim()).some((s) => {
          if (s === "button") return el.tagName === "BUTTON";
          if (s === "a[href]") return el.tagName === "A" && Boolean(attrs.href);
          if (s === "input[type=submit]") return el.tagName === "INPUT" && attrs.type === "submit";
          if (s === "input[type=button]") return el.tagName === "INPUT" && attrs.type === "button";
          if (s === "a" || s === "button") return el.tagName === s.toUpperCase();
          return false;
        }),
        _style: Object.assign({ display: "block", visibility: "visible", opacity: "1", fontSize: "16px", color: "rgb(17, 24, 39)", backgroundColor: "rgb(255, 255, 255)", textDecorationLine: attrs.struck ? "line-through" : "none" }, style)
      };
      el.childNodes = children.map((c) => (typeof c === "string" ? mkText(c, el) : (c.parentElement = el, c)));
      return el;
    };
    const body = mkEl("body", {}, spec.nodes(mkEl));
    const allEls = [];
    const walk = (n) => {
      if (n.nodeType === 1) allEls.push(n);
      for (const c of n.childNodes) walk(c);
    };
    walk(body);
    allEls.forEach((a, i) => {
      a.compareDocumentPosition = (b) => {
        const ib = allEls.indexOf(b);
        return ib < i ? 2 : 4;
      };
    });
    const doc = { body, title: spec.title || "Shop", hidden: false };
    const env = {
      DarkLensParse: parse,
      window: { innerWidth: 1200, innerHeight: 800 },
      location: { href: "https://shop.example.in/products/lamp" },
      document: doc,
      getComputedStyle: (el) => el._style,
      Node: { ELEMENT_NODE: 1, TEXT_NODE: 3, DOCUMENT_POSITION_PRECEDING: 2 },
      HTMLElement: class HTMLElement {}
    };
    env.globalThis = env;
    vm.runInNewContext(code, env);
    return env.darklens.describe();
  }

  const productPage = runDescribe({
    nodes: (el) => [el("h1", {}, ["Lamp"]), el("p", {}, ["₹900"]), el("button", {}, ["Add to Cart"])]
  });
  assert.equal(productPage.page_type, "product");
  assert.equal(productPage.price, "₹900");

  const submitProduct = runDescribe({
    nodes: (el) => [el("h1", {}, ["Bag"]), el("p", {}, ["₹1,299"]), el("input", { type: "submit", value: "Buy it now" })]
  });
  assert.equal(submitProduct.page_type, "product");
  assert.equal(submitProduct.price, "₹1,299");

  const onlySavings = runDescribe({
    nodes: (el) => [el("p", {}, ["Lamp ₹900"]), el("p", {}, ["Total ", el("s", { struck: true }, ["₹1,000"]), el("span", {}, ["You saved ₹100"])])]
  });
  assert.equal(onlySavings.page_type, "none");

  const plainClock = runDescribe({
    nodes: (el) => [el("h1", {}, ["Book"]), el("p", {}, ["₹499"]), el("div", {}, ["10:00"])]
  });
  assert.equal(plainClock.page_type, "none");
});

test("shield.js detects warranty container extras, default subscription, scarcity/viewer claims, and payment incentives neutrally", async () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const vm = require("node:vm");
  const code = fs.readFileSync(path.join(__dirname, "../extension/shield.js"), "utf8");

  async function runShieldScan({ checkboxes = [], selectedRadios = [], unselectedRadios = [], snippets = [], dealSignals = [] }) {
    let listener = null;
    const mkNode = (text, extra = {}) => Object.assign({
      innerText: text,
      textContent: text,
      childElementCount: 0,
      parentElement: null,
      labels: [],
      isConnected: true,
      getClientRects: () => [{}],
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 20, width: 100, height: 20 }),
      getAttribute: () => null,
      closest: () => null,
      scrollIntoView: () => {}
    }, extra);
    const snippetEls = snippets.map((t) => mkNode(t));
    const doc = {
      hidden: false,
      body: mkNode(""),
      documentElement: { append: () => {} },
      createElement: () => ({
        style: {},
        dataset: {},
        className: "",
        textContent: "",
        hidden: false,
        append: () => {},
        remove: () => {},
        setAttribute: () => {},
        querySelector: () => null,
        querySelectorAll: () => [],
        getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
        attachShadow: () => ({ append: () => {}, querySelector: () => null, querySelectorAll: () => [] })
      }),
      querySelector: () => null,
      querySelectorAll: (sel) => {
        if (sel === 'input[type="checkbox"]:checked') return checkboxes;
        if (sel.includes('input[type="radio"]:checked')) return selectedRadios;
        if (sel.includes('input[type="radio"]:not(:checked)')) return unselectedRadios;
        if (sel.startsWith("p,span,label")) return snippetEls;
        return [];
      },
      addEventListener: () => {}
    };
    const sandbox = {
      location: { protocol: "https:", hostname: "shop.example.in", href: "https://shop.example.in/products/serum", pathname: "/products/serum" },
      document: doc,
      getComputedStyle: () => ({ visibility: "visible", fontSize: "14px", color: "rgb(0,0,0)", backgroundColor: "rgb(255,255,255)" }),
      MutationObserver: class { disconnect() {} observe() {} },
      setTimeout: (fn) => 1,
      clearTimeout: () => {},
      addEventListener: () => {},
      chrome: {
        storage: {
          local: { get: async () => ({}) },
          onChanged: { addListener: () => {} }
        },
        runtime: {
          sendMessage: async () => true,
          onMessage: { addListener: (fn) => { listener = fn; } }
        }
      },
      DarkLensParse: parse,
      DarkLensDeals: {
        readOffer: () => ({ claims: [], offset: null }),
        observe: async () => ({ key: "k1", sample: { end: null, claimEnd: null } }),
        save: async () => ({ signals: dealSignals, notes: [], rows: [], prices: [], dealQuality: "insufficient" })
      }
    };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(code, sandbox);
    return new Promise((resolve) => listener({ dl: "scan" }, {}, resolve));
  }

  const warrantyRow = {
    innerText: "Add 2-year Care+ warranty ₹499",
    textContent: "Add 2-year Care+ warranty ₹499",
    getClientRects: () => [{}]
  };
  const checkedWarranty = {
    id: "w1",
    labels: [],
    closest: () => null,
    parentElement: warrantyRow
  };
  const subLabel = { innerText: "Subscribe & Save (15% off)", textContent: "Subscribe & Save (15% off)", getClientRects: () => [{}] };
  const oneTimeLabel = { innerText: "One-time purchase", textContent: "One-time purchase", getClientRects: () => [{}] };
  const subRadio = { labels: [subLabel], closest: () => null, getClientRects: () => [{}], getAttribute: () => null };
  const oneTimeRadio = { labels: [oneTimeLabel], closest: () => null, getClientRects: () => [{}], getAttribute: () => null };

  const report = await runShieldScan({
    checkboxes: [checkedWarranty],
    selectedRadios: [subRadio],
    unselectedRadios: [oneTimeRadio],
    snippets: [
      "34 people are viewing this right now",
      "Only 2 left in stock",
      "Prepaid only — no COD",
      "Pay online & get extra 5% off"
    ]
  });
  assert.equal(report.signals.filter((s) => s.kind === "extra").length, 1);
  assert.equal(report.signals.filter((s) => s.kind === "subscription").length, 1);
  assert.equal(report.signals.filter((s) => s.kind === "scarcity").length, 1);
  assert.equal(report.signals.filter((s) => s.kind === "payment_incentive").length, 1);
  for (const s of report.signals) {
    assert.doesNotMatch(s.title + " " + s.reason, /\b(?:scam|fraud|fake|cheating|safe)\b/i);
  }

  // Existing `stock` signal from deals.js suppresses duplicate `scarcity` signal.
  const deduped = await runShieldScan({
    snippets: ["34 people are viewing this right now", "Only 2 left in stock"],
    dealSignals: [{ kind: "stock", title: "Repeated stock claim", reason: "Same claim of 2 left on 2 days." }]
  });
  assert.equal(deduped.signals.filter((s) => s.kind === "stock").length, 1);
  assert.equal(deduped.signals.filter((s) => s.kind === "scarcity").length, 0);
});
