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
test("a frame's fields are painted where the frame lies in the page, unless the frame is scaled or zoomed", () => {
  const fields = [
    { x: 10, y: 20, width: 200, height: 30, kind: "input" },
    { x: -40, y: 380, width: 90, height: 14, kind: "text" }
  ];
  const box = { x: 240.5, y: 119, width: 500, height: 400, outerWidth: 500, outerHeight: 400, offsetWidth: 500, offsetHeight: 400 };
  assert.deepEqual(mask.intoFrame(fields, box, { width: 500, height: 400 }), [
    { x: 250.5, y: 139, width: 200, height: 30, kind: "input" },
    { x: 200.5, y: 499, width: 90, height: 14, kind: "text" }
  ]);
  assert.deepEqual(fields[0], { x: 10, y: 20, width: 200, height: 30, kind: "input" }, "the frame's own measurements are left as they were");
  // A CSS transform on the iframe: the box on screen is not the box the frame measures in.
  assert.equal(mask.intoFrame(fields, Object.assign({}, box, { outerWidth: 400, outerHeight: 320 }), { width: 500, height: 400 }), null);
  // A zoom on the iframe: the frame's pixels are not the page's.
  assert.equal(mask.intoFrame(fields, box, { width: 625, height: 500 }), null);
  assert.equal(mask.intoFrame(fields, null, { width: 500, height: 400 }), null);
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
