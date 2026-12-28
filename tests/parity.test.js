"use strict";
/* Cross-Engine JS <-> Python Parity Suite.
 * Zero-dependency test verifying that extension/core/verify.js (DarkLensVerify: checkMoneyRaw,
 * checkMoney, checkTimer, parseAmountPaise) — and demo-sandbox-engine.js delegating to it —
 * match backend/money.py & backend/timer.py 100% across all 60 eval/cases/*.json cases plus
 * deterministic edge cases (one-time orders, recurring ₹0 renewals, Year-1 vs ongoing annual
 * intro rates, grace windows, price formats, and abstentions). */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");
const CASES_DIR = path.join(ROOT, "eval", "cases");

const P = require(path.join(ROOT, "extension", "core", "parse.js"));
const Verify = require(path.join(ROOT, "extension", "core", "verify.js"));

function loadSandboxEngine() {
  const ctx = vm.createContext({ DarkLensParse: P, DarkLensVerify: Verify, console });
  ctx.globalThis = ctx;
  ctx.window = ctx;
  for (const rel of ["services/types.js", "demo-sandbox-engine.js"]) {
    const abs = path.join(ROOT, rel);
    vm.runInContext(fs.readFileSync(abs, "utf8"), ctx, { filename: rel });
  }
  return ctx.DarkLensSandboxEngine;
}

const Engine = loadSandboxEngine();

test("extension/core/verify.js (and sandbox delegation) match Python backend expectations on ALL 60 eval/cases/*.json cases", async (t) => {
  const files = fs
    .readdirSync(CASES_DIR)
    .filter((name) => name.endsWith(".json"))
    .sort();

  assert.ok(files.length >= 60, `expected at least 60 eval cases, found ${files.length}`);

  let moneyChecked = 0;
  let timerChecked = 0;

  for (const file of files) {
    const raw = JSON.parse(fs.readFileSync(path.join(CASES_DIR, file), "utf8"));
    const caseName = raw.name || path.basename(file, ".json");
    const req = raw.request;
    const expected = raw.expected || {};

    await t.test(caseName, () => {
      const hasMoney = Boolean(expected.money);
      const hasTimer = Object.prototype.hasOwnProperty.call(expected, "timer");
      assert.ok(hasMoney || hasTimer, `${file} must assert expected.money or expected.timer`);

      if (hasMoney) {
        assert.equal(req.page_type, "checkout", `${file} with expected.money must be a checkout case`);
        const gotRaw = Verify.checkMoneyRaw(req);
        const gotPanel = Verify.checkMoney(req);
        const gotSandbox = Engine.checkMoneyLive(req);
        assert.ok(gotRaw, `${file}: Verify.checkMoneyRaw returned null`);
        assert.deepEqual(gotSandbox, gotPanel, `${file}: demo-sandbox-engine delegates directly to DarkLensVerify.checkMoney`);
        assert.strictEqual(gotRaw.next_year, gotRaw.first_year, `${file}: next_year mirrors first_year`);
        assert.strictEqual(
          gotRaw.next_year_without_extras,
          gotRaw.first_year_without_extras,
          `${file}: next_year_without_extras mirrors first_year_without_extras`,
        );

        for (const [field, want] of Object.entries(expected.money)) {
          assert.strictEqual(
            gotRaw[field],
            want,
            `${file}: money.${field} got ${JSON.stringify(gotRaw[field])}, expected ${JSON.stringify(want)}`,
          );
        }

        // Cross-check panel-shaped Year-1 & ongoing_annual fields against checkMoneyRaw
        if (gotRaw.status === "verified") {
          assert.strictEqual(P.formatPaise(gotPanel.due_now_paise), gotRaw.today);
          assert.strictEqual(P.formatPaise(gotPanel.estimated_without_extra_paise), gotRaw.without_extras);
          assert.strictEqual(
            gotPanel.first_year_with_extra ? P.formatPaise(gotPanel.first_year_with_extra.amount_paise) : null,
            gotRaw.first_year,
          );
          assert.strictEqual(
            gotPanel.first_year_without_extra ? P.formatPaise(gotPanel.first_year_without_extra.amount_paise) : null,
            gotRaw.first_year_without_extras,
          );
          assert.strictEqual(
            gotPanel.renewal_with_extra ? P.formatPaise(gotPanel.renewal_with_extra.amount_paise) : null,
            gotRaw.ongoing_annual,
          );
          assert.strictEqual(
            gotPanel.renewal_without_extra ? P.formatPaise(gotPanel.renewal_without_extra.amount_paise) : null,
            gotRaw.ongoing_annual_without_extras,
          );
        }
        moneyChecked += 1;
      }

      if (hasTimer) {
        assert.equal(req.page_type, "sale", `${file} with expected.timer must be a sale case`);
        const got = Verify.checkTimer(req, req.previous || null);
        const gotSandbox = Engine.checkTimerLive(req, req.previous || null);
        assert.ok(got, `${file}: Verify.checkTimer returned null`);
        assert.deepEqual(gotSandbox, got, `${file}: demo-sandbox-engine delegates directly to DarkLensVerify.checkTimer`);
        assert.strictEqual(
          got.verdict,
          expected.timer,
          `${file}: timer verdict got ${JSON.stringify(got.verdict)} (${got.reason}), expected ${JSON.stringify(expected.timer)}`,
        );
        timerChecked += 1;
      }
    });
  }

  assert.equal(moneyChecked + timerChecked, files.length, "every eval case was verified");
});

test("DarkLensVerify checkMoneyRaw & checkMoney edge-case parity with backend/money.py (renewals, first_year vs ongoing_annual, intro rates, amounts, reasons)", () => {
  // 1. One-time base + ticked optional recurring yearly add-on -> without_extras annuals are "₹0", NOT null.
  const mixedTicked = Verify.checkMoneyRaw({
    page_type: "checkout",
    displayed_total: "₹448",
    controls: [{ id: "c3", kind: "checkbox", text: "Cover", checked: true }],
    lines: [
      { control_id: "c2", label: "Processing fee", amount: "₹49", period: "once", optional: false },
      { control_id: "c3", label: "Protection plan", amount: "₹399", period: "yearly", optional: true },
    ],
  });
  assert.deepEqual(mixedTicked, {
    status: "verified",
    today: "₹448",
    without_extras: "₹49",
    next_year: "₹399",
    next_year_without_extras: "₹0",
    first_year: "₹399",
    first_year_without_extras: "₹0",
    ongoing_annual: "₹399",
    ongoing_annual_without_extras: "₹0",
    reason: "",
  });

  // 2. Unticking the optional recurring add-on makes the bill pure one-time -> all annual fields null.
  const mixedUnticked = Verify.checkMoneyRaw({
    page_type: "checkout",
    displayed_total: "₹49",
    controls: [{ id: "c3", kind: "checkbox", text: "Cover", checked: false }],
    lines: [
      { control_id: "c2", label: "Processing fee", amount: "₹49", period: "once", optional: false },
      { control_id: "c3", label: "Protection plan", amount: "₹399", period: "yearly", optional: true },
    ],
  });
  assert.deepEqual(mixedUnticked, {
    status: "verified",
    today: "₹49",
    without_extras: "₹49",
    next_year: null,
    next_year_without_extras: null,
    first_year: null,
    first_year_without_extras: null,
    ongoing_annual: null,
    ongoing_annual_without_extras: null,
    reason: "",
  });

  // 3. Optional-only monthly line -> 12x with extra, "₹0" without extras.
  const monthlyOptional = Verify.checkMoneyRaw({
    page_type: "checkout",
    displayed_total: "₹199",
    controls: [{ id: "m", kind: "checkbox", text: "Pro membership", checked: true }],
    lines: [{ control_id: "m", label: "Pro membership", amount: "₹199", period: "monthly", optional: true }],
  });
  assert.deepEqual(monthlyOptional, {
    status: "verified",
    today: "₹199",
    without_extras: "₹0",
    next_year: "₹2,388",
    next_year_without_extras: "₹0",
    first_year: "₹2,388",
    first_year_without_extras: "₹0",
    ongoing_annual: "₹2,388",
    ongoing_annual_without_extras: "₹0",
    reason: "",
  });

  // 4. Recurring ₹0 free monthly plan -> all annual fields are "₹0", NOT null.
  const freeRecurring = Verify.checkMoneyRaw({
    page_type: "checkout",
    displayed_total: "₹0",
    controls: [],
    lines: [{ control_id: "f", label: "Free tier", amount: "₹0", period: "monthly", optional: false }],
  });
  assert.deepEqual(freeRecurring, {
    status: "verified",
    today: "₹0",
    without_extras: "₹0",
    next_year: "₹0",
    next_year_without_extras: "₹0",
    first_year: "₹0",
    first_year_without_extras: "₹0",
    ongoing_annual: "₹0",
    ongoing_annual_without_extras: "₹0",
    reason: "",
  });

  // 5. Intro monthly rate (intro_is_total: false vs true) separates Year-1 (first_year) from Year-2+ (ongoing_annual).
  const ottPage = {
    page_type: "checkout",
    displayed_total: "₹99",
    controls: [],
    lines: [
      {
        control_id: "s1",
        label: "OTT Pro",
        amount: "₹799",
        period: "monthly",
        optional: false,
        intro_amount: "₹99",
        intro_months: 1,
      },
    ],
  };
  const ottRaw = Verify.checkMoneyRaw(ottPage);
  const ottPanel = Verify.checkMoney(ottPage);
  assert.equal(ottRaw.first_year, "₹8,888");
  assert.equal(ottRaw.first_year_without_extras, "₹8,888");
  assert.equal(ottRaw.next_year, "₹8,888");
  assert.equal(ottRaw.ongoing_annual, "₹9,588");
  assert.equal(ottRaw.ongoing_annual_without_extras, "₹9,588");
  assert.deepEqual(ottPanel.first_year_with_extra, { amount_paise: 888800, period: "year" });
  assert.deepEqual(ottPanel.first_year_without_extra, { amount_paise: 888800, period: "year" });
  assert.deepEqual(ottPanel.renewal_with_extra, { amount_paise: 958800, period: "year" });
  assert.deepEqual(ottPanel.renewal_without_extra, { amount_paise: 958800, period: "year" });

  const bundleIntroPage = {
    page_type: "checkout",
    displayed_total: "₹99",
    controls: [],
    lines: [
      {
        control_id: "s2",
        label: "Music Plan",
        amount: "₹139",
        period: "monthly",
        optional: false,
        intro_amount: "₹99",
        intro_months: 3,
        intro_is_total: true,
      },
    ],
  };
  const bundleIntroRaw = Verify.checkMoneyRaw(bundleIntroPage);
  const bundleIntroPanel = Verify.checkMoney(bundleIntroPage);
  assert.equal(bundleIntroRaw.first_year, "₹1,350");
  assert.equal(bundleIntroRaw.next_year, "₹1,350");
  assert.equal(bundleIntroRaw.ongoing_annual, "₹1,668");
  assert.deepEqual(bundleIntroPanel.first_year_with_extra, { amount_paise: 135000, period: "year" });
  assert.deepEqual(bundleIntroPanel.renewal_with_extra, { amount_paise: 166800, period: "year" });

  // Optional intro monthly add-on: base is ₹999/yr, optional add-on is ₹99/mo for 3 months then ₹499/mo
  const optionalIntroPage = {
    page_type: "checkout",
    displayed_total: "₹1,098",
    controls: [{ id: "a1", kind: "checkbox", text: "VIP Pass", checked: true }],
    lines: [
      { control_id: "b1", label: "Annual plan", amount: "₹999", period: "yearly", optional: false },
      {
        control_id: "a1",
        label: "VIP Pass",
        amount: "₹499",
        period: "monthly",
        optional: true,
        intro_amount: "₹99",
        intro_months: 3,
        intro_is_total: false,
      },
    ],
  };
  const optIntroRaw = Verify.checkMoneyRaw(optionalIntroPage);
  assert.equal(optIntroRaw.today, "₹1,098");
  assert.equal(optIntroRaw.without_extras, "₹999");
  // Year 1: 999 + (3*99 + 9*499) = 999 + 4788 = 5787
  assert.equal(optIntroRaw.first_year, "₹5,787");
  assert.equal(optIntroRaw.first_year_without_extras, "₹999");
  // Ongoing annual: 999 + 12*499 = 999 + 5988 = 6987
  assert.equal(optIntroRaw.ongoing_annual, "₹6,987");
  assert.equal(optIntroRaw.ongoing_annual_without_extras, "₹999");

  // 6. Optional negative discount & large coupon clamping never emit negative without_extras.
  const clampedPage = {
    page_type: "checkout",
    displayed_total: "₹150",
    controls: [],
    lines: [
      { control_id: "i1", label: "Item", amount: "₹100", period: "once", optional: false },
      { control_id: "d2", label: "Promo voucher", amount: "(₹150)", period: "once", optional: false },
      { control_id: "a1", label: "Gift box", amount: "+₹200", period: "once", optional: true },
    ],
  };
  assert.deepEqual(Verify.checkMoneyRaw(clampedPage), {
    status: "verified",
    today: "₹150",
    without_extras: "₹0",
    next_year: null,
    next_year_without_extras: null,
    first_year: null,
    first_year_without_extras: null,
    ongoing_annual: null,
    ongoing_annual_without_extras: null,
    reason: "",
  });
  assert.equal(Verify.checkMoney(clampedPage).estimated_reduction_paise, 15000);

  // 7. Strict amount parsing parity with backend/money.py parse_amount.
  for (const [text, want] of [
    ["₹1,447", 144700],
    ["₹ 49", 4900],
    ["+₹399", 39900],
    ["Rs. 1,048", 104800],
    ["INR 999", 99900],
    ["₹1,25,000.50", 12500050],
    ["1447", 144700],
    ["₹0", 0],
    ["-₹49", -4900],
    ["−₹51", -5100],
    ["(₹100)", -10000],
    ["₹TBC", null],
    ["₹1,499+", null],
    ["₹999.999", null],
    ["₹1,23", null],
    ["", null],
    [null, null],
  ]) {
    assert.strictEqual(Verify.parseAmountPaise(text), want, `parseAmountPaise(${JSON.stringify(text)})`);
    assert.strictEqual(Engine.parseAmountPaise(text), want, `Engine.parseAmountPaise(${JSON.stringify(text)})`);
  }

  // 8. Unreadable-line & empty-lines reason parity with backend/money.py.
  const badLine = Verify.checkMoneyRaw({
    page_type: "checkout",
    displayed_total: "₹999",
    controls: [],
    lines: [{ control_id: "c2", label: "Handling", amount: "₹TBC", period: "once", optional: false }],
  });
  assert.equal(badLine.status, "uncertain");
  assert.equal(badLine.reason, 'Could not read the amount "₹TBC" on the line "Handling".');
});

test("DarkLensVerify checkTimer edge-case parity with backend/timer.py (drift, grace, restart, price formats, abstentions)", () => {
  const T0 = 1798435800000;
  const FIRST = { time_ms: T0, timer_seconds: 900, price: "₹499" };

  // Tolerance boundary (±5s)
  assert.equal(Verify.checkTimer({ time_ms: T0 + 360000, timer_seconds: 545, price: "₹499" }, FIRST).verdict, "consistent");
  assert.equal(Verify.checkTimer({ time_ms: T0 + 360000, timer_seconds: 546, price: "₹499" }, FIRST).verdict, "suspicious");

  // Post-expiry grace window (15s default, custom grace_seconds)
  assert.equal(Verify.checkTimer({ time_ms: T0 + 914000, timer_seconds: 0, price: "₹499" }, FIRST).verdict, "not_enough_yet");
  assert.equal(Verify.checkTimer({ time_ms: T0 + 915000, timer_seconds: 0, price: "₹499" }, FIRST).verdict, "contradicted");
  assert.equal(
    Verify.checkTimer({ time_ms: T0 + 920000, timer_seconds: 0, price: "₹499", grace_seconds: 60 }, FIRST).verdict,
    "not_enough_yet",
  );
  assert.equal(
    Verify.checkTimer({ time_ms: T0 + 965000, timer_seconds: 0, price: "₹499", grace_seconds: 60 }, FIRST).verdict,
    "contradicted",
  );

  // Clock restarted right around zero -> suspicious
  assert.equal(Verify.checkTimer({ time_ms: T0 + 903000, timer_seconds: 897, price: "₹499" }, FIRST).verdict, "suspicious");
  assert.equal(Verify.checkTimer({ time_ms: T0 + 897000, timer_seconds: 900, price: "₹499" }, FIRST).verdict, "suspicious");

  // Price drop inside grace window -> suspicious
  assert.equal(Verify.checkTimer({ time_ms: T0 + 905000, timer_seconds: 0, price: "₹399" }, FIRST).verdict, "suspicious");

  // Equivalent INR price formats after expiry -> contradicted
  for (const equivalent of ["₹499.00", "Rs. 499", "INR 499", "₹499.0"]) {
    assert.equal(
      Verify.checkTimer({ time_ms: T0 + 920000, timer_seconds: 0, price: equivalent }, FIRST).verdict,
      "contradicted",
      `equivalent price ${equivalent} must stay contradicted`,
    );
  }

  // Non-INR normalized string fallback
  const usdPrev = { time_ms: T0, timer_seconds: 900, price: "$10" };
  assert.equal(Verify.checkTimer({ time_ms: T0 + 920000, timer_seconds: 0, price: "  $10 " }, usdPrev).verdict, "contradicted");
  assert.equal(Verify.checkTimer({ time_ms: T0 + 920000, timer_seconds: 0, price: "$15" }, usdPrev).verdict, "consistent");

  // Abstentions: hidden tab, backwards clock, currency switch, missing timer on earlier scan
  assert.equal(
    Verify.checkTimer({ time_ms: T0 + 60000, timer_seconds: 840, price: "₹499", tab_hidden: true }, FIRST).verdict,
    "not_enough_yet",
  );
  assert.equal(
    Verify.checkTimer({ time_ms: T0 - 5000, timer_seconds: 905, price: "₹499" }, FIRST).verdict,
    "not_enough_yet",
  );
  assert.equal(
    Verify.checkTimer({ time_ms: T0 + 60000, timer_seconds: 840, price: "USD 499" }, FIRST).verdict,
    "not_enough_yet",
  );
  assert.equal(
    Verify.checkTimer(
      { time_ms: T0 + 300000, timer_seconds: null, price: "₹499" },
      { time_ms: T0, timer_seconds: null, price: "₹499" },
    ).verdict,
    "not_enough_yet",
  );
});
