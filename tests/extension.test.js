"use strict";
/* DarkLens extension logic without a browser: node --test tests/extension.test.js */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const config = require("../extension/core/config.js");
const parse = require("../extension/core/parse.js");
const payload = require("../extension/core/payload.js");
const mask = require("../extension/core/mask.js");
const storeModule = require("../extension/core/store.js");
const api = require("../extension/core/api.js");
const optionsModule = require("../extension/options.js");
const tabReader = require("../extension/core/tabReader.js");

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

test("request: sale sends minimal timer payload, checkout recheck sends minimal controls, never input values", () => {
  const sale = payload.build(salePage, { previous: null, useGemini: false, screenshot: null });
  assert.deepEqual(
    Object.keys(sale).sort(),
    ["controls", "displayed_total", "has_timer", "lines", "page_type", "previous", "price", "screenshot", "tab_hidden", "time_ms", "timer_seconds", "use_gemini"].sort()
  );
  assert.equal(sale.page_type, "sale");
  assert.equal(sale.has_timer, true);
  assert.equal(sale.timer_seconds, 900);
  assert.equal(sale.price, "₹499");
  assert.equal(sale.displayed_total, null);
  assert.equal(sale.previous, null);
  assert.equal(sale.screenshot, null);
  assert.deepEqual(sale.controls, [], "sale check sends zero page controls when Gemini is not used");
  assert.deepEqual(sale.lines, [], "sale check sends zero lines when Gemini is not used");

  const deletedTimerSale = payload.build(
    Object.assign({}, salePage, { has_timer: false, timer_control: null, timer_seconds: 0 }),
    { previous: null, useGemini: false, screenshot: null }
  );
  assert.equal(deletedTimerSale.has_timer, false);
  assert.equal(deletedTimerSale.timer_seconds, null);

  const richCheckout = Object.assign({}, checkoutPage, {
    total_control: "c3",
    controls: checkoutPage.controls.concat([
      { id: "c3", text: "Total ₹1,447", kind: "text", font_px: 16, contrast: 14 },
      { id: "c99", text: "Unrelated marketing copy", kind: "text", font_px: 13, contrast: 7 }
    ])
  });
  const recheck = payload.build(richCheckout, { previous: null, useGemini: false, screenshot: null });
  assert.equal(recheck.has_timer, false);
  assert.deepEqual(recheck.controls.map((c) => c.id), ["c1", "c2", "c3"], "recheck omits unrelated controls");

  const checkout = payload.build(richCheckout, {
    previous: { time_ms: 1, timer_seconds: 0, has_timer: false, price: null },
    useGemini: true,
    screenshot: "data:image/png;base64,AAAA"
  });
  assert.equal(checkout.has_timer, false);
  assert.equal(checkout.timer_seconds, 0);
  assert.equal(checkout.price, null);
  assert.equal(checkout.displayed_total, "₹1,447");
  assert.equal(checkout.screenshot, "AAAA");
  assert.equal(checkout.controls.length, 4, "Gemini checkout check keeps all controls");
  assert.deepEqual(checkout.previous, { time_ms: 1, timer_seconds: 0, has_timer: false, price: null });
  assert.deepEqual(checkout.controls[0], { id: "c1", text: "KoraClub Protect+ cover, ₹399 a year", kind: "checkbox", checked: true, font_px: 14, contrast: 13 });
  assert.equal("value" in checkout.controls[0], false);
});

test("previous scan: first scan, same run, skipped forward, demo reset, and legacy records", () => {
  const savedAt = 1000000;
  const record = payload.recordOf({ page_type: "sale", time_ms: 5000, has_timer: true, timer_seconds: 900, price: "₹499", displayed_total: null }, {}, savedAt);
  assert.equal(payload.previousScan(null, { timeMs: 9000, realNow: 1004000 }), null);
  assert.deepEqual(payload.previousScan(record, { timeMs: 9000, realNow: 1004000 }), { time_ms: 5000, timer_seconds: 900, has_timer: true, price: "₹499", tab_hidden: false });
  assert.deepEqual(payload.previousScan(record, { timeMs: 365000, realNow: 1004000 }), { time_ms: 5000, timer_seconds: 900, has_timer: true, price: "₹499", tab_hidden: false }, "skip buttons move the page clock ahead");
  assert.equal(payload.previousScan(record, { timeMs: 4000, realNow: 1004000 }), null, "clock went backwards");
  assert.equal(payload.previousScan(record, { timeMs: 6000, realNow: 1090000 }), null, "page clock ran slower than the real clock: a reset");
  assert.equal(payload.pageKey("http://a/b.html#x"), "http://a/b.html");

  // Legacy stored record without has_timer field defaults cleanly
  const legacySale = { saved_at: savedAt, request: { page_type: "sale", time_ms: 5000, timer_seconds: 600, price: "₹499", tab_hidden: false } };
  assert.equal(payload.previousScan(legacySale, { timeMs: 9000, realNow: 1004000 }).has_timer, true);

  const noTimerSale = payload.recordOf({ page_type: "sale", time_ms: 5000, has_timer: false, timer_seconds: null, price: "₹499", displayed_total: null }, {}, savedAt);
  assert.equal(payload.previousScan(noTimerSale, { timeMs: 9000, realNow: 1004000 }).has_timer, false);
  assert.equal(payload.previousScan(noTimerSale, { timeMs: 9000, realNow: 1004000 }).timer_seconds, null);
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

  await assert.rejects(
    api.analyze("http://127.0.0.1:8000", request, { fetchImpl: async () => { throw new TypeError("Failed to fetch"); } }),
    (err) => err instanceof api.UnreachableError && !(err instanceof api.TimeoutError)
  );

  // Timeout throws TimeoutError (which is also an UnreachableError)
  await assert.rejects(
    api.analyze("http://127.0.0.1:8000", request, {
      timeoutMs: 30,
      fetchImpl: (url, init) => new Promise((resolve, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted"))))
    }),
    (err) => err instanceof api.TimeoutError && err instanceof api.UnreachableError
  );

  // Optional X-DarkLens-Token header is sent only when apiToken is non-empty
  let headersWithToken;
  await api.analyze("http://127.0.0.1:8000", request, {
    apiToken: "  secret-token-123  ",
    fetchImpl: async (url, init) => {
      headersWithToken = init.headers;
      return { ok: true, json: async () => ({ findings: [] }) };
    }
  });
  assert.equal(headersWithToken["X-DarkLens-Token"], "secret-token-123");

  let headersWithoutToken;
  await api.analyze("http://127.0.0.1:8000", request, {
    apiToken: "",
    fetchImpl: async (url, init) => {
      headersWithoutToken = init.headers;
      return { ok: true, json: async () => ({ findings: [] }) };
    }
  });
  assert.equal("X-DarkLens-Token" in headersWithoutToken, false);
});

test("Indian UPI PSP handles, Luhn & grouped cards, and order ID exclusions", () => {
  for (const handle of [
    "ananya@ptsbi",
    "rohit@ybl",
    "shop@jupiteraxis",
    "pay@waicici",
    "user@wahdfcbank",
    "name@hdfc",
    "me@slice",
    "bill@naviaxis",
    "acc@federal",
    "user@centralbank",
    "kid@fam",
    "wallet@freecharge",
    "num@jio",
    "tel@airtel",
    "id@pingpay",
    "bank@idfcbank"
  ]) {
    assert.equal(parse.sensitiveKind(handle), "upi", handle + " is detected as UPI");
    assert.equal(parse.maskSensitiveText("Pay via " + handle), "Pay via [hidden upi id]");
  }
  assert.equal(parse.sensitiveKind("support@paytm.com"), "email", "email domains stay email, not UPI");
  assert.equal(parse.maskSensitiveText("Email support@paytm.com"), "Email [hidden email]");

  // Luhn validation & card rules
  assert.equal(parse.passesLuhn("4532015112830366"), true);
  assert.equal(parse.passesLuhn("4111 1111 1111 1111"), true);
  assert.equal(parse.passesLuhn("4532 1234 5678 9010"), false);
  assert.equal(parse.passesLuhn("0000000000000000"), false);
  assert.equal(parse.passesLuhn("12345"), false);

  assert.equal(parse.maskSensitiveText("Card 4532 1234 5678 9010"), "Card [hidden card]");
  assert.equal(parse.maskSensitiveText("Card 5123-4567-8901-2345"), "Card [hidden card]");
  assert.equal(parse.maskSensitiveText("Card 4532015112830366"), "Card [hidden card]");
  assert.equal(parse.maskSensitiveText("Barcode 8901234567890123"), "Barcode 8901234567890123", "ungrouped non-Luhn IDs are not masked");
  assert.equal(parse.maskSensitiveText("Order ID: 4111111111111111"), "Order ID: 4111111111111111", "order prefixed IDs are not masked");
  assert.equal(parse.maskSensitiveText("Tracking #4532 1234 5678 9010"), "Tracking #4532 1234 5678 9010", "tracking prefixed numbers are not masked");
});

test("Indian addresses across cities/states with ₹ delivery fees stay masked while promos stay untouched", () => {
  for (const addr of [
    "42 MG Road, Kochi 682001",
    "Ananya Rao, 42 MG Road, Vizag 530001",
    "Plot 9, Indiranagar, Karnataka 560038",
    "Sector 18, Bhubaneswar, Odisha 751001",
    "123 Main St, Warangal, Telangana 506001",
    "Deliver to: Flat 12, Rose Towers",
    "Pincode: 641001"
  ]) {
    assert.equal(parse.sensitiveKind(addr), "address", addr + " is an address");
  }

  // Delivery fee in the same string must NOT disable address masking, and the fee itself stays visible.
  assert.equal(
    parse.maskSensitiveText("Deliver to: Flat 12, Rose Towers · Delivery ₹40"),
    "[hidden address] ₹40"
  );
  assert.equal(
    parse.maskSensitiveText("Ananya Rao, 42 MG Road, Vizag 530001 — Shipping ₹40"),
    "[hidden address] ₹40"
  );
  assert.equal(
    parse.maskSensitiveText("Plot 7, Sector 18, Noida 201301 (Express ₹99)"),
    "[hidden address] ₹99"
  );

  // Offers and bare form headings must NEVER be misclassified as addresses.
  for (const safe of [
    "Flat 50% off today",
    "Flat ₹200 off on 2 items",
    "House of Candles, pack of 3",
    "Shipping address",
    "Delivery to your door ₹40",
    "Total ₹1,447"
  ]) {
    assert.equal(parse.sensitiveKind(safe), null, safe + " must not be flagged as sensitive");
  }
});

test("introRateOf parses monthly introductory subscription offers cleanly", () => {
  assert.deepEqual(parse.introRateOf("₹99 for 1st month, then ₹799/month"), {
    intro_amount: "₹99",
    intro_months: 1,
    intro_is_total: true,
    regular_amount: "₹799"
  });
  assert.deepEqual(parse.introRateOf("₹99/mo for 3 months, then ₹499/mo"), {
    intro_amount: "₹99",
    intro_months: 3,
    intro_is_total: false,
    regular_amount: "₹499"
  });
  assert.deepEqual(parse.introRateOf("₹99 for 3 months, then ₹139/month"), {
    intro_amount: "₹99",
    intro_months: 3,
    intro_is_total: true,
    regular_amount: "₹139"
  });
  assert.deepEqual(parse.introRateOf("Pro Plan: Rs. 99/mo for first 6 months, renews at Rs. 599/month"), {
    intro_amount: "₹99",
    intro_months: 6,
    intro_is_total: false,
    regular_amount: "₹599"
  });

  // Non-intro strings return null
  assert.equal(parse.introRateOf("Streaming ₹199 per month"), null);
  assert.equal(parse.introRateOf("MRP ₹1,299 ₹999/month"), null);
  assert.equal(parse.introRateOf("₹99 for 12 months, then ₹799/month"), null);
  assert.equal(parse.introRateOf("₹99 for 1st year, then ₹799/year"), null);
  assert.equal(parse.introRateOf("Protect+ ₹399 (save ₹100) / month"), null);
});

test("store strips expanded e-commerce tracking parameters from page keys", async () => {
  const data = new Map();
  const storage = {
    get: async (key) => (key === null ? Object.fromEntries(data) : { [key]: data.get(key) }),
    set: async (object) => Object.entries(object).forEach(([k, v]) => data.set(k, v)),
    remove: async (keys) => [].concat(keys).forEach((k) => data.delete(k))
  };
  const store = storeModule.createStore(storage);
  await store.put("https://shop.in/p/buds?pid=123", { saved_at: 10, request: { price: "₹499" } });
  const noisy =
    "https://shop.in/p/buds?pid=123&qid=11&sr=8-1&lid=LST1&ssid=abc&srsltid=xyz&marketplace=FLIPKART&cmpid=c1&_gl=1&spm=a2g0&tag=aff-21&mc_cid=1&mc_eid=2&igshid=abc&yclid=9&pf_rd_p=111&pd_rd_r=222&utm_campaign=sale";
  assert.deepEqual(await store.get(noisy), { saved_at: 10, request: { price: "₹499" } });
  assert.equal(await store.get("https://shop.in/p/buds?pid=456&qid=11"), null);
});

test("config.load reads backendUrl from sync, enforces HTTPS for remote hosts, and migrates apiToken to local storage", async () => {
  // Legacy single-storage override still works cleanly
  const saved = { backendUrl: "https://darklens.a.run.app///", apiToken: "  tok_abc  " };
  const loaded = await config.load({ get: async () => saved });
  assert.deepEqual(loaded, { backendUrl: "https://darklens.a.run.app", apiToken: "tok_abc" });
  assert.equal(config.backendUrl, "https://darklens.a.run.app");
  assert.equal(config.apiToken, "tok_abc");

  // Two-area load: migrates legacy sync apiToken into local storage and removes it from sync
  const syncData = new Map([
    ["backendUrl", "https://migrated.a.run.app/"],
    ["apiToken", "  tok_legacy  "]
  ]);
  const localData = new Map();
  const mockSync = {
    get: async (keys) => Object.fromEntries([].concat(keys).map((k) => [k, syncData.get(k)])),
    remove: async (key) => syncData.delete(key)
  };
  const mockLocal = {
    get: async (keys) => Object.fromEntries([].concat(keys).map((k) => [k, localData.get(k)])),
    set: async (obj) => Object.entries(obj).forEach(([k, v]) => localData.set(k, v))
  };
  config.backendUrl = config.DEFAULT_BACKEND_URL;
  config.apiToken = "";
  const migrated = await config.load(mockSync, mockLocal);
  assert.deepEqual(migrated, { backendUrl: "https://migrated.a.run.app", apiToken: "tok_legacy" });
  assert.equal(localData.get("apiToken"), "tok_legacy", "apiToken migrated to device-local storage");
  assert.equal(syncData.has("apiToken"), false, "legacy apiToken removed from sync storage");

  // Device-local apiToken takes precedence over sync
  localData.set("apiToken", "tok_local_only");
  syncData.set("apiToken", "tok_stale_sync");
  const localWins = await config.load(mockSync, mockLocal);
  assert.equal(localWins.apiToken, "tok_local_only");
  assert.equal(syncData.has("apiToken"), false);

  // Rejects invalid schemes and non-localhost cleartext http:// URLs, falling back cleanly
  assert.equal(config.normalizeBackendUrl("http://remote.example:8000"), null);
  assert.equal(config.normalizeBackendUrl("http://127.0.0.1:8000/"), "http://127.0.0.1:8000");
  assert.equal(config.normalizeBackendUrl("http://localhost:8000/"), "http://localhost:8000");
  assert.equal(config.normalizeBackendUrl("http://[::1]:8000/"), "http://[::1]:8000");
  assert.equal(config.normalizeBackendUrl("https://darklens.a.run.app/"), "https://darklens.a.run.app");

  config.backendUrl = config.DEFAULT_BACKEND_URL;
  config.apiToken = "";
  const rejected = await config.load({ get: async () => ({ backendUrl: "javascript:alert(1)", apiToken: "" }) });
  assert.equal(rejected.backendUrl, "http://127.0.0.1:8000");
  const rejectedHttp = await config.load({ get: async () => ({ backendUrl: "http://evil.example", apiToken: "" }) });
  assert.equal(rejectedHttp.backendUrl, "http://127.0.0.1:8000");

  // Options helper checks localhost vs Cloud Run host permission origin
  assert.equal(optionsModule.isLocalhostUrl("http://127.0.0.1:8000"), true);
  assert.equal(optionsModule.isLocalhostUrl("http://localhost:8000"), true);
  assert.equal(optionsModule.isLocalhostUrl("https://darklens.a.run.app"), false);
  assert.equal(optionsModule.originPatternFor("https://darklens.a.run.app/api"), "https://darklens.a.run.app/*");
});

test("extract.js: NON_TOTAL_RE, multi-amount lines, intro rates, offer ended, aria-labelledby trim, and saved-address radio/multi-node masking", () => {
  function runExtract(buildDom) {
    const Node = { ELEMENT_NODE: 1, TEXT_NODE: 3, DOCUMENT_POSITION_PRECEDING: 2 };
    let seq = 0;

    class MockText {
      constructor(data) {
        this.nodeType = Node.TEXT_NODE;
        this.data = data;
        this.childNodes = [];
        this.parentNode = null;
        this.parentElement = null;
        this._rect = { left: 10, top: 10 + ++seq * 18, width: 120, height: 16, right: 130, bottom: 26 + seq * 18 };
      }
      getRootNode() {
        return doc;
      }
    }

    class MockEl {
      constructor(tag, attrs = {}, children = []) {
        this.nodeType = Node.ELEMENT_NODE;
        this.tagName = tag.toUpperCase();
        this.attrs = Object.assign({}, attrs);
        this.id = attrs.id || "";
        this.type = attrs.type || "";
        this.checked = typeof attrs.checked === "boolean" ? attrs.checked : undefined;
        this.childNodes = [];
        this.parentNode = null;
        this.parentElement = null;
        this.isConnected = true;
        this._style = Object.assign(
          { display: "block", visibility: "visible", opacity: "1", fontSize: "14px", color: "rgb(31, 41, 55)", backgroundColor: "rgb(255, 255, 255)", textDecorationLine: "none" },
          attrs._style || {}
        );
        this._before = attrs._before;
        this._rect = attrs._rect || { left: 10, top: 10 + ++seq * 20, width: 220, height: 24, right: 230, bottom: 34 + seq * 20 };
        for (const child of children) {
          this.append(child);
        }
      }
      get previousElementSibling() {
        if (!this.parentElement) return null;
        const siblings = this.parentElement.childNodes.filter((n) => n.nodeType === Node.ELEMENT_NODE);
        const idx = siblings.indexOf(this);
        return idx > 0 ? siblings[idx - 1] : null;
      }
      append(child) {
        const node = typeof child === "string" ? new MockText(child) : child;
        node.parentNode = this;
        node.parentElement = this;
        this.childNodes.push(node);
        return this;
      }
      getAttribute(name) {
        return Object.prototype.hasOwnProperty.call(this.attrs, name) ? String(this.attrs[name]) : null;
      }
      getBoundingClientRect() {
        return this._rect;
      }
      getRootNode() {
        return doc;
      }
      matches(selector) {
        return selector.split(",").map((s) => s.trim()).some((part) => {
          if (part === "a, button") return this.tagName === "A" || this.tagName === "BUTTON";
          if (part === "a[href]") return this.tagName === "A" && Boolean(this.attrs.href);
          if (part === "[role=link]") return this.attrs.role === "link";
          if (part === "[role=button]") return this.attrs.role === "button";
          if (part === "[role=checkbox]") return this.attrs.role === "checkbox";
          if (part === "[role=radio]") return this.attrs.role === "radio";
          if (part === "[role=switch]") return this.attrs.role === "switch";
          if (part === "[role=textbox]") return this.attrs.role === "textbox";
          if (part === "input[type=checkbox]") return this.tagName === "INPUT" && this.type === "checkbox";
          if (part === "input[type=radio]") return this.tagName === "INPUT" && this.type === "radio";
          if (part.startsWith("input:not(")) {
            return this.tagName === "INPUT" && !["checkbox", "radio", "hidden", "submit", "button", "reset"].includes(this.type);
          }
          if (part.startsWith("[contenteditable]")) return false;
          return this.tagName === part.toUpperCase();
        });
      }
      closest(selector) {
        for (let node = this; node; node = node.parentElement) {
          if (node.matches(selector)) return node;
        }
        return null;
      }
      compareDocumentPosition(other) {
        const order = [];
        const visit = (n) => {
          order.push(n);
          if (n.childNodes) n.childNodes.forEach(visit);
        };
        visit(doc.body);
        return order.indexOf(other) < order.indexOf(this) ? Node.DOCUMENT_POSITION_PRECEDING : 0;
      }
    }

    const doc = {
      title: "Mock Shop",
      hidden: false,
      body: new MockEl("body"),
      getElementById(id) {
        let found = null;
        const visit = (n) => {
          if (found || !n) return;
          if (n.nodeType === Node.ELEMENT_NODE && n.id === id) {
            found = n;
            return;
          }
          if (n.childNodes) n.childNodes.forEach(visit);
        };
        visit(doc.body);
        return found;
      },
      createRange() {
        let target = null;
        return {
          selectNodeContents(node) {
            target = node;
          },
          getClientRects() {
            return target ? [target._rect] : [];
          }
        };
      }
    };

    const h = (tag, attrs, children) => new MockEl(tag, attrs, children);
    buildDom(doc.body, h);

    const sandbox = {
      Node,
      URL,
      HTMLElement: MockEl,
      document: doc,
      window: { innerWidth: 1200, innerHeight: 800 },
      location: { href: "https://shop.in/checkout" },
      getComputedStyle: (el, pseudo) => (pseudo === "::before" ? { content: el._before || "none" } : el._style),
      DarkLensParse: parse
    };
    sandbox.globalThis = sandbox;
    for (const file of ["domWalk.js", "piiRegions.js", "extract.js"]) {
      const src = fs.readFileSync(path.join(__dirname, "../extension/core/", file), "utf8");
      vm.runInNewContext(src, sandbox);
    }
    return JSON.parse(JSON.stringify(sandbox.darklens.describe()));
  }

  // 1. Checkout with "Total savings", multi-amount rows, intro rate, trimmed aria-labelledby, saved-address radio card, and multi-node address card
  const checkout = runExtract((body, h) => {
    body.append(
      h("div", {}, [
        h("p", {}, ["Lamp MRP ₹1,299 ₹999"]),
        h("p", {}, ["Pro Plan ₹99 for 1st month, then ₹799/month"]),
        h("div", {}, [
          h("input", { type: "checkbox", checked: true, "aria-labelledby": "   addon-lbl   " }),
          h("span", { id: "addon-lbl" }, ["Protect+ ₹399 (save ₹100)"])
        ]),
        h("p", {}, ["Total savings ₹500"]),
        h("p", {}, ["Total due today ₹1,497"])
      ])
    );
    body.append(
      h("label", {}, [
        h("input", { type: "radio", checked: true }),
        h("strong", {}, ["Ananya Rao"]),
        h("span", {}, ["42 MG Road, Vizag 530001"])
      ])
    );
    body.append(
      h("div", {}, [
        h("div", {}, ["Deliver to:"]),
        h("div", {}, ["Vikram Mehta"]),
        h("div", {}, ["14 Park Street, Kochi 682001"])
      ])
    );
  });

  assert.equal(checkout.page_type, "checkout");
  assert.equal(checkout.displayed_total, "₹1,497", "Total savings ₹500 is never picked as displayed_total");
  const lamp = checkout.lines.find((l) => l.label.includes("Lamp"));
  assert.equal(lamp.amount, "₹999", "MRP amount ignored in favour of sale amount");
  assert.equal("intro_amount" in lamp, false, "non-intro line omits intro keys");

  const pro = checkout.lines.find((l) => l.label.includes("Pro Plan"));
  assert.equal(pro.amount, "₹799");
  assert.equal(pro.intro_amount, "₹99");
  assert.equal(pro.intro_months, 1);
  assert.equal(pro.intro_is_total, true);

  const addon = checkout.lines.find((l) => l.label.includes("Protect+"));
  assert.ok(addon, "aria-labelledby with leading whitespace resolved cleanly");
  assert.equal(addon.amount, "₹399", "save ₹100 ignored in favour of ₹399");
  assert.equal(addon.optional, true);

  const serializedControls = JSON.stringify(checkout.controls);
  assert.equal(serializedControls.includes("Ananya"), false, "saved-address radio card name masked");
  assert.equal(serializedControls.includes("Vikram"), false, "multi-node address card name masked");
  assert.equal(serializedControls.includes("530001"), false);
  assert.equal(serializedControls.includes("682001"), false);
  assert.deepEqual(
    checkout.private_regions.map((r) => r.pattern),
    ["address", "address"],
    "saved-address radio card and multi-node address card each produce one deduplicated region"
  );

  // 2. Plain product page with price and NO timer -> page_type "none", has_timer false, has_price true, price populated
  const plainProduct = runExtract((body, h) => {
    body.append(h("h1", {}, ["Aurel Buds Pro"]));
    body.append(h("p", { _style: { fontSize: "24px" } }, ["₹499"]));
  });
  assert.equal(plainProduct.page_type, "none");
  assert.equal(plainProduct.has_timer, false);
  assert.equal(plainProduct.has_price, true);
  assert.equal(plainProduct.price, "₹499");

  // 3. Expired sale showing "This offer has ended" -> page_type "sale", has_timer true
  const endedSale = runExtract((body, h) => {
    body.append(h("p", {}, ["This offer has ended"]));
    body.append(h("p", { _style: { fontSize: "24px" } }, ["₹699"]));
  });
  assert.equal(endedSale.page_type, "sale");
  assert.equal(endedSale.has_timer, true);
  assert.equal(endedSale.has_price, true);
  assert.equal(endedSale.price, "₹699");
});

test("highlight.js uses event-driven scroll/resize/ResizeObserver with single rAF coalescing and full cleanup", () => {
  const listeners = { win: [], doc: [] };
  const rafQueue = [];
  let nextRaf = 1;
  let canceledRaf = [];
  let observed = [];
  let disconnected = false;
  let hostRemoved = false;

  const makeEl = () => ({
    className: "",
    style: {},
    textContent: "",
    children: [],
    appendChild(c) { this.children.push(c); },
    attachShadow() { return makeEl(); },
    remove() { hostRemoved = true; },
    getBoundingClientRect() { return { left: 10, top: 20, width: 100, height: 30 }; },
    scrollIntoView() {}
  });

  const sandbox = {
    window: {
      addEventListener(type, fn, opts) { listeners.win.push({ type, fn, opts }); },
      removeEventListener(type, fn) { listeners.win = listeners.win.filter((l) => !(l.type === type && l.fn === fn)); }
    },
    document: {
      documentElement: { appendChild() {} },
      createElement: () => makeEl(),
      addEventListener(type, fn, opts) { listeners.doc.push({ type, fn, opts }); },
      removeEventListener(type, fn) { listeners.doc = listeners.doc.filter((l) => !(l.type === type && l.fn === fn)); }
    },
    ResizeObserver: class {
      constructor(cb) { this.cb = cb; }
      observe(el) { observed.push(el); }
      disconnect() { disconnected = true; }
    },
    requestAnimationFrame(fn) {
      const id = nextRaf++;
      rafQueue.push({ id, fn });
      return id;
    },
    cancelAnimationFrame(id) {
      canceledRaf.push(id);
    },
    setTimeout,
    clearTimeout
  };
  sandbox.globalThis = sandbox;
  const src = fs.readFileSync(path.join(__dirname, "../extension/core/highlight.js"), "utf8");
  vm.runInNewContext(src, sandbox);

  const target = makeEl();
  sandbox.DarkLensHighlight.show([{ el: target, focus: false }]);
  assert.equal(rafQueue.length, 0, "no idle infinite rAF loop started on show()");
  assert.equal(observed.length, 1, "ResizeObserver observes highlighted element");
  assert.equal(listeners.win.some((l) => l.type === "scroll" && l.opts && l.opts.passive && l.opts.capture), true);
  assert.equal(listeners.win.some((l) => l.type === "resize" && l.opts && l.opts.passive), true);

  // Multiple rapid scroll events coalesce into a single rAF callback
  const scrollFn = listeners.win.find((l) => l.type === "scroll").fn;
  scrollFn();
  scrollFn();
  scrollFn();
  assert.equal(rafQueue.length, 1, "burst scroll events schedule at most one rAF");

  sandbox.DarkLensHighlight.clear();
  assert.equal(canceledRaf.length, 1, "pending rAF canceled on clear()");
  assert.equal(listeners.win.length, 0, "window listeners removed on clear()");
  assert.equal(listeners.doc.length, 0, "document listeners removed on clear()");
  assert.equal(disconnected, true, "ResizeObserver disconnected on clear()");
  assert.equal(hostRemoved, true, "overlay host removed on clear()");
});

test("sidepanel-boot.js: boots without DarkLensHarness, loads config, wires onOpenOptions, ignores other windows and SPA hash/query updates", async () => {
  const bootSrc = fs.readFileSync(path.join(__dirname, "../extension/sidepanel-boot.js"), "utf8");
  const goToCalls = [];
  let createdAdapterOpts = null;
  let createdControllerOpts = null;
  let openOptionsCalls = 0;
  let onActivatedFn = null;
  let onUpdatedFn = null;
  let configLoaded = false;

  const sandbox = {
    URL,
    URLSearchParams,
    Promise,
    window: {
      location: { protocol: "chrome-extension:", search: "?lang=hi-IN" },
      DarkLensConfig: {
        backendUrl: "http://127.0.0.1:8000",
        apiToken: "",
        async load() {
          configLoaded = true;
          this.backendUrl = "https://darklens.a.run.app";
          this.apiToken = "tok-99";
          return { backendUrl: this.backendUrl, apiToken: this.apiToken };
        }
      },
      DarkLensAdapters: {
        create(opts) {
          createdAdapterOpts = opts;
          return { isMock: false };
        }
      },
      DarkLensApp: {
        createController(opts) {
          createdControllerOpts = opts;
          return {
            init() {},
            actions: {
              goToScreen(screen) {
                goToCalls.push(screen);
              }
            }
          };
        }
      }
    },
    document: {
      body: { classList: { add() {} } },
      getElementById() {
        return {};
      }
    },
    chrome: {
      runtime: {
        id: "ext-id",
        openOptionsPage() {
          openOptionsCalls++;
        }
      },
      windows: {
        getCurrent: async () => ({ id: 10 })
      },
      tabs: {
        query: async () => [{ id: 77, windowId: 10, url: "https://shop.in/checkout?step=1" }],
        get: async (id) => ({ id, windowId: 10, url: "https://shop.in/other" }),
        onActivated: { addListener: (fn) => { onActivatedFn = fn; } },
        onUpdated: { addListener: (fn) => { onUpdatedFn = fn; } }
      }
    }
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(bootSrc, sandbox);
  await new Promise((resolve) => setTimeout(resolve, 25));

  assert.equal(configLoaded, true, "DarkLensConfig.load() awaited before adapter creation");
  assert.deepEqual(
    { backendUrl: createdAdapterOpts.backendUrl, apiToken: createdAdapterOpts.apiToken },
    { backendUrl: "https://darklens.a.run.app", apiToken: "tok-99" }
  );
  assert.equal(createdControllerOpts.initialLocale, "hi-IN");
  assert.equal(typeof createdControllerOpts.onOpenOptions, "function");
  createdControllerOpts.onOpenOptions();
  assert.equal(openOptionsCalls, 1);

  // Other window tab activation is ignored
  onActivatedFn({ tabId: 88, windowId: 99 });
  assert.equal(goToCalls.length, 0, "tab activation in another window does not wipe panel");

  // Background tab update in same window is ignored
  onUpdatedFn(88, { status: "complete" }, { id: 88, windowId: 10, url: "https://shop.in/bg" });
  assert.equal(goToCalls.length, 0, "background tab update does not wipe panel");

  // SPA hash or query update on the active tab (same origin + pathname) is ignored
  onUpdatedFn(77, { url: "https://shop.in/checkout?step=2#payment" }, { id: 77, windowId: 10, url: "https://shop.in/checkout?step=2#payment" });
  assert.equal(goToCalls.length, 0, "SPA hash/query change on same path does not wipe Results");

  // Real SPA pathname change resets to start
  onUpdatedFn(77, { url: "https://shop.in/order-confirmed" }, { id: 77, windowId: 10, url: "https://shop.in/order-confirmed" });
  assert.equal(goToCalls.length, 1);
  assert.equal(goToCalls[0], "start");

  // Real reload (status complete) resets to start
  onUpdatedFn(77, { status: "complete" }, { id: 77, windowId: 10, url: "https://shop.in/order-confirmed" });
  assert.equal(goToCalls.length, 2);

  // Switching active tab in own window resets to start
  onActivatedFn({ tabId: 78, windowId: 10 });
  assert.equal(goToCalls.length, 3);
});

test("tabReader.PAGE_FILES injects modular extractor scripts in exact dependency order, and CommonJS fallback loads cleanly", () => {
  assert.deepEqual(tabReader.PAGE_FILES, [
    "core/parse.js",
    "core/domWalk.js",
    "core/piiRegions.js",
    "core/highlight.js",
    "core/extract.js"
  ]);

  // Verify standalone CommonJS fallback in extract.js without pre-requiring domWalk.js or piiRegions.js
  const prevDomWalk = globalThis.DarkLensDomWalk;
  const prevPiiRegions = globalThis.DarkLensPiiRegions;
  const prevDarklens = globalThis.darklens;
  const extractPath = require.resolve("../extension/core/extract.js");
  delete globalThis.DarkLensDomWalk;
  delete globalThis.DarkLensPiiRegions;
  delete globalThis.darklens;
  delete require.cache[extractPath];
  try {
    const loaded = require("../extension/core/extract.js");
    assert.equal(typeof loaded.describe, "function");
    assert.equal(typeof loaded.timer, "function");
    assert.equal(typeof loaded.regions, "function");
    assert.equal(typeof loaded.highlight, "function");
    assert.equal(typeof loaded.clearHighlight, "function");
    assert.ok(globalThis.DarkLensDomWalk && typeof globalThis.DarkLensDomWalk.createDomContext === "function");
    assert.ok(globalThis.DarkLensPiiRegions && typeof globalThis.DarkLensPiiRegions.measurePrivateRegions === "function");
  } finally {
    delete require.cache[extractPath];
    if (prevDomWalk === undefined) delete globalThis.DarkLensDomWalk;
    else globalThis.DarkLensDomWalk = prevDomWalk;
    if (prevPiiRegions === undefined) delete globalThis.DarkLensPiiRegions;
    else globalThis.DarkLensPiiRegions = prevPiiRegions;
    if (prevDarklens === undefined) delete globalThis.darklens;
    else globalThis.darklens = prevDarklens;
  }
});

test("domWalk.js + extract.js: CSS ::before currency symbols (₹, \\20b9, \\u20b9, Rs. , INR) on line items, split prices, coupons, add-ons, totals, and sale pages", () => {
  const domWalk = require("../extension/core/domWalk.js");
  assert.equal(domWalk.parsePseudoCurrency('"₹"'), "₹");
  assert.equal(domWalk.parsePseudoCurrency("'₹'"), "₹");
  assert.equal(domWalk.parsePseudoCurrency('"\\20b9"'), "₹");
  assert.equal(domWalk.parsePseudoCurrency('"\\20b9 "'), "₹");
  assert.equal(domWalk.parsePseudoCurrency('"\\u20b9"'), "₹");
  assert.equal(domWalk.parsePseudoCurrency("'Rs. '"), "Rs. ");
  assert.equal(domWalk.parsePseudoCurrency('"INR "'), "INR ");
  assert.equal(domWalk.parsePseudoCurrency("none"), "");
  assert.equal(domWalk.parsePseudoCurrency("normal"), "");
  assert.equal(domWalk.parsePseudoCurrency(""), "");
  assert.equal(domWalk.parsePseudoCurrency('"• "'), "");
  assert.equal(domWalk.parsePseudoCurrency('"$"'), "");

  function runPseudoExtract(buildDom, { throwOnBefore = false } = {}) {
    const Node = { ELEMENT_NODE: 1, TEXT_NODE: 3, DOCUMENT_POSITION_PRECEDING: 2 };
    let seq = 0;

    class MockText {
      constructor(data) {
        this.nodeType = Node.TEXT_NODE;
        this.data = data;
        this.childNodes = [];
        this.parentNode = null;
        this.parentElement = null;
        this._rect = { left: 10, top: 10 + ++seq * 18, width: 120, height: 16, right: 130, bottom: 26 + seq * 18 };
      }
      getRootNode() { return doc; }
    }

    class MockEl {
      constructor(tag, attrs = {}, children = []) {
        this.nodeType = Node.ELEMENT_NODE;
        this.tagName = tag.toUpperCase();
        this.attrs = Object.assign({}, attrs);
        this.id = attrs.id || "";
        this.type = attrs.type || "";
        this.checked = typeof attrs.checked === "boolean" ? attrs.checked : undefined;
        this.childNodes = [];
        this.parentNode = null;
        this.parentElement = null;
        this.isConnected = true;
        this._before = attrs._before;
        this._style = Object.assign(
          { display: "block", visibility: "visible", opacity: "1", fontSize: "14px", color: "rgb(31, 41, 55)", backgroundColor: "rgb(255, 255, 255)", textDecorationLine: "none" },
          attrs._style || {}
        );
        this._rect = attrs._rect || { left: 10, top: 10 + ++seq * 20, width: 220, height: 24, right: 230, bottom: 34 + seq * 20 };
        for (const child of children) this.append(child);
      }
      get previousElementSibling() {
        if (!this.parentElement) return null;
        const siblings = this.parentElement.childNodes.filter((n) => n.nodeType === Node.ELEMENT_NODE);
        const idx = siblings.indexOf(this);
        return idx > 0 ? siblings[idx - 1] : null;
      }
      append(child) {
        const node = typeof child === "string" ? new MockText(child) : child;
        node.parentNode = this;
        node.parentElement = this;
        this.childNodes.push(node);
        return this;
      }
      getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) ? String(this.attrs[name]) : null; }
      getBoundingClientRect() { return this._rect; }
      getRootNode() { return doc; }
      matches(selector) {
        return selector.split(",").map((s) => s.trim()).some((part) => {
          if (part === "a, button") return this.tagName === "A" || this.tagName === "BUTTON";
          if (part === "a[href]") return this.tagName === "A" && Boolean(this.attrs.href);
          if (part === "input[type=checkbox]") return this.tagName === "INPUT" && this.type === "checkbox";
          if (part === "input[type=radio]") return this.tagName === "INPUT" && this.type === "radio";
          if (part.startsWith("input:not(")) return this.tagName === "INPUT" && !["checkbox", "radio", "hidden", "submit", "button", "reset"].includes(this.type);
          if (part.startsWith("[")) return false;
          return this.tagName === part.toUpperCase();
        });
      }
      closest(selector) {
        for (let node = this; node; node = node.parentElement) {
          if (node.matches(selector)) return node;
        }
        return null;
      }
      compareDocumentPosition(other) {
        const order = [];
        const visit = (n) => { order.push(n); if (n.childNodes) n.childNodes.forEach(visit); };
        visit(doc.body);
        return order.indexOf(other) < order.indexOf(this) ? Node.DOCUMENT_POSITION_PRECEDING : 0;
      }
    }

    const doc = {
      title: "Pseudo Shop",
      hidden: false,
      body: new MockEl("body"),
      createRange() {
        let target = null;
        return { selectNodeContents(n) { target = n; }, getClientRects() { return target ? [target._rect] : []; } };
      }
    };
    const h = (tag, attrs, children) => new MockEl(tag, attrs, children);
    buildDom(doc.body, h);

    let beforeLookups = 0;
    const sandbox = {
      Node,
      URL,
      HTMLElement: MockEl,
      document: doc,
      window: { innerWidth: 1200, innerHeight: 800 },
      location: { href: "https://shop.in/checkout-css" },
      getComputedStyle: (el, pseudo) => {
        if (pseudo === "::before") {
          beforeLookups++;
          if (throwOnBefore) throw new Error("pseudo unsupported");
          return { content: el._before || "none" };
        }
        return el._style;
      },
      DarkLensParse: parse
    };
    sandbox.globalThis = sandbox;
    for (const file of ["domWalk.js", "piiRegions.js", "extract.js"]) {
      vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../extension/core/", file), "utf8"), sandbox);
    }
    const result = JSON.parse(JSON.stringify(sandbox.darklens.describe()));
    return { result, sandbox, beforeLookups };
  }

  // 1. Checkout with CSS ::before currencies on line items (₹, \20b9, Rs. ), split paise, coupon, checkbox add-on, and total
  const { result: checkout } = runPseudoExtract((body, h) => {
    body.append(
      h("section", {}, [
        h("div", {}, [h("span", {}, ["Desk Lamp"]), h("span", { _before: '"₹"' }, ["1,499"])]),
        h("div", {}, [h("span", {}, ["Shipping fee"]), h("span", { _before: '"\\20b9"' }, [h("b", {}, ["99"]), h("b", {}, [".50"])])]),
        h("div", {}, [h("span", {}, ["Coupon SAVE50"]), h("b", {}, ["-"]), h("span", { _before: "'Rs. '" }, ["50"])]),
        h("label", {}, [
          h("input", { type: "checkbox", checked: true }),
          "Protect+ cover ",
          h("span", { _before: '"INR "' }, ["399"])
        ]),
        h("div", {}, [h("strong", {}, ["Total due today"]), h("strong", { _before: '"\\u20b9"' }, ["1,947.50"])])
      ])
    );
  });

  assert.equal(checkout.page_type, "checkout");
  assert.equal(checkout.displayed_total, "₹1,947.50", "total row with CSS ::before \\u20b9 extracted cleanly");
  assert.deepEqual(
    checkout.lines.map((l) => [l.label, l.amount, l.optional]),
    [
      ["Desk Lamp", "₹1,499", false],
      ["Shipping fee", "₹99.50", false],
      ["Coupon SAVE50", "-₹50", false],
      ["Protect+ cover", "₹399", true]
    ]
  );

  // 2. Sale page with CSS ::before currency on main price + verify WeakMap caching in pseudoPrefixCache
  const { result: sale, sandbox: saleSandbox, beforeLookups: initialLookups } = runPseudoExtract((body, h) => {
    body.append(h("p", {}, ["Sale ends in ", h("span", {}, ["14:59"])]));
    body.append(h("span", { id: "sale-price", _before: "'Rs. '", _style: { fontSize: "28px" } }, ["799"]));
  });
  assert.equal(sale.page_type, "sale");
  assert.equal(sale.price, "₹799");
  assert.equal(sale.timer_seconds, 899);
  const domCtx = saleSandbox.DarkLensDomWalk.createDomContext();
  const priceSpan = saleSandbox.document.body.childNodes[1];
  assert.equal(domCtx.pseudoCurrencyPrefix(priceSpan), "Rs. ");
  assert.equal(domCtx.pseudoPrefixCache.get(priceSpan), "Rs. ", "cached in WeakMap pseudoPrefixCache");
  assert.equal(domCtx.textOf(priceSpan), "Rs. 799");
  assert.ok(initialLookups > 0);

  // 3. Environment where getComputedStyle(el, "::before") throws degrades safely without crashing
  const { result: safeFallback } = runPseudoExtract(
    (body, h) => {
      body.append(h("div", {}, [h("p", {}, ["Book ₹500"]), h("p", {}, ["Total ₹500"])]));
    },
    { throwOnBefore: true }
  );
  assert.equal(safeFallback.page_type, "checkout");
  assert.equal(safeFallback.displayed_total, "₹500");
});

test("sidepanel-boot.js: chrome.storage.onChanged live hot-reload reads backendUrl from sync and apiToken from local", async () => {
  const bootSrc = fs.readFileSync(path.join(__dirname, "../extension/sidepanel-boot.js"), "utf8");
  const setConfigCalls = [];
  const notices = [];
  let onStorageChanged = null;

  const mockConfig = {
    DEFAULT_BACKEND_URL: "http://127.0.0.1:8000",
    backendUrl: "http://127.0.0.1:8000",
    apiToken: "",
    normalizeBackendUrl: config.normalizeBackendUrl,
    async load() {
      return { backendUrl: this.backendUrl, apiToken: this.apiToken };
    }
  };

  const sandbox = {
    URL,
    URLSearchParams,
    Promise,
    window: {
      location: { protocol: "chrome-extension:", search: "" },
      DarkLensConfig: mockConfig,
      DarkLensAdapters: {
        create() {
          return {
            isMock: false,
            setConfig(patch) {
              setConfigCalls.push(patch);
            }
          };
        }
      },
      DarkLensApp: {
        createController() {
          return {
            init() {},
            actions: {
              goToScreen() {},
              showNotice(msg) {
                notices.push(msg);
              }
            }
          };
        }
      }
    },
    document: {
      body: { classList: { add() {} } },
      getElementById() { return {}; }
    },
    chrome: {
      runtime: { id: "ext-id" },
      windows: { getCurrent: async () => ({ id: 1 }) },
      tabs: {
        query: async () => [{ id: 11, windowId: 1, url: "https://shop.in/checkout" }],
        onActivated: { addListener() {} },
        onUpdated: { addListener() {} }
      },
      storage: {
        onChanged: {
          addListener(fn) {
            onStorageChanged = fn;
          }
        }
      }
    }
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(bootSrc, sandbox);
  await new Promise((resolve) => setTimeout(resolve, 25));

  assert.equal(typeof onStorageChanged, "function", "subscribed to chrome.storage.onChanged");

  // 1. Ignores backendUrl written to local storage and apiToken written to sync storage
  onStorageChanged({ backendUrl: { newValue: "https://ignored.run.app" } }, "local");
  onStorageChanged({ apiToken: { newValue: "tok_ignored_sync" } }, "sync");
  assert.equal(setConfigCalls.length, 0, "mismatched storage area keys never trigger adapter config update");
  assert.equal(notices.length, 0);
  assert.equal(mockConfig.backendUrl, "http://127.0.0.1:8000");
  assert.equal(mockConfig.apiToken, "");

  // 2. Ignores unrelated sync keys
  onStorageChanged({ someOtherPref: { newValue: true } }, "sync");
  assert.equal(setConfigCalls.length, 0);
  assert.equal(notices.length, 0);

  // 3. Updates backendUrl on areaName === "sync" and apiToken on areaName === "local"
  onStorageChanged(
    { backendUrl: { oldValue: "http://127.0.0.1:8000", newValue: "https://darklens-prod.a.run.app///" } },
    "sync"
  );
  onStorageChanged(
    { apiToken: { oldValue: "", newValue: "  tok_live_42  " } },
    "local"
  );
  assert.equal(mockConfig.backendUrl, "https://darklens-prod.a.run.app");
  assert.equal(mockConfig.apiToken, "tok_live_42");
  assert.deepEqual(Object.assign({}, setConfigCalls[0]), { backendUrl: "https://darklens-prod.a.run.app", apiToken: "" });
  assert.deepEqual(Object.assign({}, setConfigCalls[1]), { backendUrl: "https://darklens-prod.a.run.app", apiToken: "tok_live_42" });
  assert.deepEqual(notices, ["Backend settings updated", "Backend settings updated"]);

  // 4. Invalid or non-HTTPS remote backendUrl in sync storage falls back to DEFAULT_BACKEND_URL cleanly while keeping local apiToken
  onStorageChanged({ backendUrl: { newValue: "http://insecure.example" } }, "sync");
  assert.equal(mockConfig.backendUrl, "http://127.0.0.1:8000");
  assert.equal(mockConfig.apiToken, "tok_live_42");
  assert.deepEqual(Object.assign({}, setConfigCalls[2]), { backendUrl: "http://127.0.0.1:8000", apiToken: "tok_live_42" });
  assert.equal(notices.length, 3);

  // 5. Clearing apiToken in local storage preserves backendUrl and clears token
  onStorageChanged({ apiToken: { newValue: "" } }, "local");
  assert.equal(mockConfig.backendUrl, "http://127.0.0.1:8000");
  assert.equal(mockConfig.apiToken, "");
  assert.deepEqual(Object.assign({}, setConfigCalls[3]), { backendUrl: "http://127.0.0.1:8000", apiToken: "" });
});

test("parse.js handles multi-space and NBSP currency separators without crossing newlines", () => {
  assert.deepEqual(
    parse.findAmounts("Plan ₹  1,447 · Fee Rs.\u00a049 · Total INR   1,496").map((f) => [f.amount, f.paise]),
    [
      ["₹1,447", 144700],
      ["₹49", 4900],
      ["₹1,496", 149600]
    ]
  );
  assert.equal(parse.amountToPaise("₹\u00a01,250"), 125000);
  assert.deepEqual(parse.findAmounts("₹\n999"), [], "currency symbol must not bridge across a newline");
});

test("options.js probeBackend inspects /readyz, warns on missing auth token or Gemini key, and falls back to /healthz", async () => {
  // 1. Healthy /readyz with Gemini ready
  const ok = await optionsModule.probeBackend("https://darklens.a.run.app", "tok", async (url) => {
    assert.equal(url, "https://darklens.a.run.app/readyz");
    return {
      ok: true,
      status: 200,
      json: async () => ({ status: "ready", gemini: true, model: "gemini-helium", auth_required: true })
    };
  });
  assert.equal(ok.tone, "ok");
  assert.match(ok.message, /Healthy.*Gemini: ready.*gemini-helium/);

  // 2. Warns immediately when backend requires an API token and user left it blank
  const missingTok = await optionsModule.probeBackend("https://darklens.a.run.app", "", async () => ({
    ok: true,
    status: 200,
    json: async () => ({ status: "ready", gemini: true, model: "gemini-helium", auth_required: true })
  }));
  assert.equal(missingTok.tone, "warn");
  assert.match(missingTok.message, /requires an API token/i);

  // 3. Warns when GEMINI_API_KEY is not configured on backend
  const noGemini = await optionsModule.probeBackend("http://127.0.0.1:8000", "", async () => ({
    ok: true,
    status: 200,
    json: async () => ({ status: "ready", gemini: false, model: "gemini-helium", auth_required: false })
  }));
  assert.equal(noGemini.tone, "warn");
  assert.match(noGemini.message, /GEMINI_API_KEY/);

  // 4. Falls back cleanly to /healthz when /readyz returns 404
  const visited = [];
  const fallback = await optionsModule.probeBackend("http://127.0.0.1:8000", "", async (url) => {
    visited.push(url);
    if (url.endsWith("/readyz")) {
      return { ok: false, status: 404 };
    }
    return { ok: true, status: 200, json: async () => ({ status: "ok", gemini: true, model: "gemini-helium" }) };
  });
  assert.deepEqual(visited, ["http://127.0.0.1:8000/readyz", "http://127.0.0.1:8000/healthz"]);
  assert.equal(fallback.tone, "ok");
});

test("verify.js loads standalone via CommonJS fallback, exposes all deterministic helpers, and is wired after parse.js in HTML entrypoints", () => {
  const prevParse = globalThis.DarkLensParse;
  const prevVerify = globalThis.DarkLensVerify;
  const verifyPath = require.resolve("../extension/core/verify.js");
  delete globalThis.DarkLensParse;
  delete globalThis.DarkLensVerify;
  delete require.cache[verifyPath];
  try {
    const loaded = require("../extension/core/verify.js");
    for (const fn of [
      "parseAmountPaise",
      "formatDurationWords",
      "samePrice",
      "currencyOf",
      "checkMoneyRaw",
      "checkMoney",
      "checkTimer"
    ]) {
      assert.equal(typeof loaded[fn], "function", "verify.js exports " + fn);
    }
    assert.equal(loaded.formatDurationWords(45), "45 s");
    assert.equal(loaded.formatDurationWords(360), "6 min");
    assert.equal(loaded.formatDurationWords(365), "6 min 5 s");
    assert.equal(loaded.samePrice("₹499", "Rs. 499.00"), true);
    assert.equal(loaded.currencyOf("INR 499"), "INR");
    assert.equal(loaded.currencyOf("EUR 10"), "EUR");
    assert.equal(loaded.checkMoneyRaw({ page_type: "sale" }), null);
    assert.equal(loaded.checkMoney({ page_type: "sale" }), null);
  } finally {
    delete require.cache[verifyPath];
    if (prevParse === undefined) delete globalThis.DarkLensParse;
    else globalThis.DarkLensParse = prevParse;
    if (prevVerify === undefined) delete globalThis.DarkLensVerify;
    else globalThis.DarkLensVerify = prevVerify;
  }

  const sidepanelHtml = fs.readFileSync(path.join(__dirname, "../extension/sidepanel.html"), "utf8");
  const spParseIdx = sidepanelHtml.indexOf('./core/parse.js');
  const spVerifyIdx = sidepanelHtml.indexOf('./core/verify.js');
  const spPayloadIdx = sidepanelHtml.indexOf('./core/payload.js');
  assert.ok(spParseIdx !== -1 && spVerifyIdx > spParseIdx && spVerifyIdx < spPayloadIdx, "sidepanel.html loads verify.js right after parse.js");

  const sandboxHtml = fs.readFileSync(path.join(__dirname, "../demo-sandbox.html"), "utf8");
  const sbParseIdx = sandboxHtml.indexOf('./extension/core/parse.js');
  const sbVerifyIdx = sandboxHtml.indexOf('./extension/core/verify.js');
  const sbPayloadIdx = sandboxHtml.indexOf('./extension/core/payload.js');
  assert.ok(sbParseIdx !== -1 && sbVerifyIdx > sbParseIdx && sbVerifyIdx < sbPayloadIdx, "demo-sandbox.html loads verify.js right after parse.js");
});

test("extract.js ignores page-supplied Demo time on live shopping origins while preserving it on local/sandbox demo origins", () => {
  function runSaleAt(href) {
    const Node = { ELEMENT_NODE: 1, TEXT_NODE: 3 };
    class MockText {
      constructor(data) {
        this.nodeType = Node.TEXT_NODE;
        this.data = data;
        this.parentElement = null;
        this.childNodes = [];
        this.isConnected = true;
        this._rect = { left: 10, top: 10, right: 190, bottom: 28, width: 180, height: 18 };
      }
    }
    class MockEl {
      constructor(tag, children = []) {
        this.nodeType = Node.ELEMENT_NODE;
        this.tagName = tag.toUpperCase();
        this.children = [];
        this.childNodes = [];
        this.parentElement = null;
        this.isConnected = true;
        this._rect = { left: 10, top: 10, right: 230, bottom: 34, width: 220, height: 24 };
        this._style = {
          display: "block",
          visibility: "visible",
          opacity: "1",
          fontSize: "16px",
          color: "rgb(15, 23, 42)",
          backgroundColor: "rgb(255, 255, 255)",
          textDecorationLine: "none"
        };
        for (const c of children) {
          const child = typeof c === "string" ? new MockText(c) : c;
          child.parentElement = this;
          this.childNodes.push(child);
          if (child.nodeType === Node.ELEMENT_NODE) this.children.push(child);
        }
      }
      getRootNode() {
        return doc;
      }
      closest() {
        return null;
      }
      get textContent() {
        return this.childNodes.map((c) => (c.nodeType === Node.TEXT_NODE ? c.data : c.textContent)).join("");
      }
      get parentNode() {
        return this.parentElement;
      }
      get firstChild() {
        return this.childNodes[0] || null;
      }
      get nextSibling() {
        if (!this.parentElement) return null;
        const siblings = this.parentElement.childNodes;
        return siblings[siblings.indexOf(this) + 1] || null;
      }
      get previousElementSibling() {
        return null;
      }
      getAttribute() {
        return null;
      }
      matches() {
        return false;
      }
      contains(other) {
        let cur = other;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      }
      getBoundingClientRect() {
        return this._rect;
      }
      compareDocumentPosition() {
        return 4;
      }
      querySelectorAll() {
        return [];
      }
    }
    const body = new MockEl("body", [
      new MockEl("p", ["Demo time: 01:02:03"]),
      new MockEl("p", ["Flash sale ends in ", new MockEl("span", ["14:59"])]),
      new MockEl("p", ["₹499"])
    ]);
    const doc = {
      title: "Sale",
      hidden: false,
      body,
      documentElement: body,
      querySelectorAll: () => [],
      getElementById: () => null,
      createRange: () => {
        let target = null;
        return {
          selectNodeContents(n) {
            target = n;
          },
          getClientRects() {
            return target ? [target._rect] : [];
          }
        };
      }
    };
    const sandbox = {
      Node,
      URL,
      HTMLElement: MockEl,
      document: doc,
      window: { innerWidth: 1200, innerHeight: 800 },
      location: { href },
      getComputedStyle: (el, pseudo) => (pseudo === "::before" ? { content: "none" } : el._style),
      DarkLensParse: parse
    };
    sandbox.globalThis = sandbox;
    for (const file of ["domWalk.js", "piiRegions.js", "extract.js"]) {
      vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../extension/core/", file), "utf8"), sandbox);
    }
    return JSON.parse(JSON.stringify(sandbox.darklens.describe()));
  }

  const beforeNow = Date.now();
  const liveSite = runSaleAt("https://evil-shop.example/flash-sale");
  const afterNow = Date.now();
  assert.equal(liveSite.page_type, "sale");
  assert.equal(liveSite.demo_time, null, "live site cannot spoof Demo time");
  assert.ok(
    liveSite.time_ms >= beforeNow - 50 && liveSite.time_ms <= afterNow + 50,
    "live site time_ms comes strictly from Date.now()"
  );

  const localDemo = runSaleAt("http://127.0.0.1:8081/demo/sale-a.html");
  assert.equal(localDemo.demo_time, "01:02:03", "localhost demo retains Demo time");

  const ghPagesDemo = runSaleAt("https://dheerajdullur.github.io/Dark-Lens/demo/sale-a.html");
  assert.equal(ghPagesDemo.demo_time, "01:02:03", "GitHub Pages /demo/ retains Demo time");

  const ghPagesNonDemo = runSaleAt("https://someuser.github.io/store/checkout");
  assert.equal(ghPagesNonDemo.demo_time, null, "arbitrary github.io non-demo page cannot spoof Demo time");
});
