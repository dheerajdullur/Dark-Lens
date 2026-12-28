"use strict";
/* Cross-Engine JS <-> Python Parity Suite.
 * Zero-dependency test verifying that demo-sandbox-engine.js (checkMoneyLive & checkTimerLive)
 * matches backend/money.py & backend/timer.py 100% across all eval/cases/*.json cases plus
 * deterministic edge cases (one-time orders, recurring ₹0 renewals, intro rates, grace windows). */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");
const CASES_DIR = path.join(ROOT, "eval", "cases");

function loadSandboxEngine() {
  const parse = require(path.join(ROOT, "extension", "core", "parse.js"));
  const ctx = vm.createContext({ DarkLensParse: parse, console });
  ctx.globalThis = ctx;
  ctx.window = ctx;
  for (const rel of ["services/types.js", "demo-sandbox-engine.js"]) {
    const abs = path.join(ROOT, rel);
    vm.runInContext(fs.readFileSync(abs, "utf8"), ctx, { filename: rel });
  }
  return { parse, engine: ctx.DarkLensSandboxEngine };
}

const { parse: P, engine: Engine } = loadSandboxEngine();

/* Maps demo-sandbox-engine.js checkMoneyLive() output into backend/money.py's MoneyResult shape. */
function toEvalMoney(res) {
  if (!res) return null;
  if (res.status !== "verified") {
    return {
      status: res.status,
      today: null,
      without_extras: null,
      next_year: null,
      next_year_without_extras: null,
      reason: res.reason || "",
    };
  }
  return {
    status: res.status,
    today: P.formatPaise(res.due_now_paise),
    without_extras: P.formatPaise(res.estimated_without_extra_paise),
    next_year: res.renewal_with_extra !== null ? P.formatPaise(res.renewal_with_extra.amount_paise) : null,
    next_year_without_extras:
      res.renewal_without_extra !== null ? P.formatPaise(res.renewal_without_extra.amount_paise) : null,
    reason: res.reason || "",
  };
}

test("JS sandbox engine matches Python backend expectations on ALL 60 eval/cases/*.json cases", async (t) => {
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
        const got = toEvalMoney(Engine.checkMoneyLive(req));
        assert.ok(got, `${file}: checkMoneyLive returned null`);
        for (const [field, want] of Object.entries(expected.money)) {
          assert.strictEqual(
            got[field],
            want,
            `${file}: money.${field} got ${JSON.stringify(got[field])}, expected ${JSON.stringify(want)}`,
          );
        }
        moneyChecked += 1;
      }

      if (hasTimer) {
        assert.equal(req.page_type, "sale", `${file} with expected.timer must be a sale case`);
        const got = Engine.checkTimerLive(req, req.previous || null);
        assert.ok(got, `${file}: checkTimerLive returned null`);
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

test("checkMoneyLive edge-case parity with backend/money.py (renewals, intro rates, amounts, reasons)", () => {
  // 1. One-time base + ticked optional recurring yearly add-on -> next_year_without_extras is "₹0", NOT null.
  const mixedTicked = toEvalMoney(
    Engine.checkMoneyLive({
      page_type: "checkout",
      displayed_total: "₹448",
      controls: [{ id: "c3", kind: "checkbox", text: "Cover", checked: true }],
      lines: [
        { control_id: "c2", label: "Processing fee", amount: "₹49", period: "once", optional: false },
        { control_id: "c3", label: "Protection plan", amount: "₹399", period: "yearly", optional: true },
      ],
    }),
  );
  assert.deepEqual(mixedTicked, {
    status: "verified",
    today: "₹448",
    without_extras: "₹49",
    next_year: "₹399",
    next_year_without_extras: "₹0",
    reason: "",
  });

  // 2. Unticking the optional recurring add-on makes the bill pure one-time -> null renewals.
  const mixedUnticked = toEvalMoney(
    Engine.checkMoneyLive({
      page_type: "checkout",
      displayed_total: "₹49",
      controls: [{ id: "c3", kind: "checkbox", text: "Cover", checked: false }],
      lines: [
        { control_id: "c2", label: "Processing fee", amount: "₹49", period: "once", optional: false },
        { control_id: "c3", label: "Protection plan", amount: "₹399", period: "yearly", optional: true },
      ],
    }),
  );
  assert.deepEqual(mixedUnticked, {
    status: "verified",
    today: "₹49",
    without_extras: "₹49",
    next_year: null,
    next_year_without_extras: null,
    reason: "",
  });

  // 3. Optional-only monthly line -> next_year = 12x, next_year_without_extras = "₹0".
  const monthlyOptional = toEvalMoney(
    Engine.checkMoneyLive({
      page_type: "checkout",
      displayed_total: "₹199",
      controls: [{ id: "m", kind: "checkbox", text: "Pro membership", checked: true }],
      lines: [{ control_id: "m", label: "Pro membership", amount: "₹199", period: "monthly", optional: true }],
    }),
  );
  assert.deepEqual(monthlyOptional, {
    status: "verified",
    today: "₹199",
    without_extras: "₹0",
    next_year: "₹2,388",
    next_year_without_extras: "₹0",
    reason: "",
  });

  // 4. Recurring ₹0 free monthly plan -> both renewals are "₹0", NOT null.
  const freeRecurring = toEvalMoney(
    Engine.checkMoneyLive({
      page_type: "checkout",
      displayed_total: "₹0",
      controls: [],
      lines: [{ control_id: "f", label: "Free tier", amount: "₹0", period: "monthly", optional: false }],
    }),
  );
  assert.deepEqual(freeRecurring, {
    status: "verified",
    today: "₹0",
    without_extras: "₹0",
    next_year: "₹0",
    next_year_without_extras: "₹0",
    reason: "",
  });

  // 5. Intro monthly rate (intro_is_total: false vs true) avoids 13-month double-count.
  const ottIntro = toEvalMoney(
    Engine.checkMoneyLive({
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
    }),
  );
  assert.equal(ottIntro.next_year, "₹8,888");
  assert.equal(ottIntro.next_year_without_extras, "₹8,888");

  const bundleIntro = toEvalMoney(
    Engine.checkMoneyLive({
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
    }),
  );
  assert.equal(bundleIntro.next_year, "₹1,350");

  // 6. Optional negative discount & large coupon clamping never emit negative without_extras.
  const clamped = toEvalMoney(
    Engine.checkMoneyLive({
      page_type: "checkout",
      displayed_total: "₹150",
      controls: [],
      lines: [
        { control_id: "i1", label: "Item", amount: "₹100", period: "once", optional: false },
        { control_id: "d2", label: "Promo voucher", amount: "(₹150)", period: "once", optional: false },
        { control_id: "a1", label: "Gift box", amount: "+₹200", period: "once", optional: true },
      ],
    }),
  );
  assert.deepEqual(clamped, {
    status: "verified",
    today: "₹150",
    without_extras: "₹0",
    next_year: null,
    next_year_without_extras: null,
    reason: "",
  });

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
    assert.strictEqual(Engine.parseAmountPaise(text), want, `parseAmountPaise(${JSON.stringify(text)})`);
  }

  // 8. Unreadable-line & empty-lines reason parity with backend/money.py.
  const badLine = toEvalMoney(
    Engine.checkMoneyLive({
      page_type: "checkout",
      displayed_total: "₹999",
      controls: [],
      lines: [{ control_id: "c2", label: "Handling", amount: "₹TBC", period: "once", optional: false }],
    }),
  );
  assert.equal(badLine.status, "uncertain");
  assert.equal(badLine.reason, 'Could not read the amount "₹TBC" on the line "Handling".');
});

test("checkTimerLive edge-case parity with backend/timer.py (drift, grace, restart, price formats, abstentions)", () => {
  const T0 = 1798435800000;
  const FIRST = { time_ms: T0, timer_seconds: 900, price: "₹499" };

  // Tolerance boundary (±5s)
  assert.equal(Engine.checkTimerLive({ time_ms: T0 + 360000, timer_seconds: 545, price: "₹499" }, FIRST).verdict, "consistent");
  assert.equal(Engine.checkTimerLive({ time_ms: T0 + 360000, timer_seconds: 546, price: "₹499" }, FIRST).verdict, "suspicious");

  // Post-expiry grace window (15s default, custom grace_seconds)
  assert.equal(Engine.checkTimerLive({ time_ms: T0 + 914000, timer_seconds: 0, price: "₹499" }, FIRST).verdict, "not_enough_yet");
  assert.equal(Engine.checkTimerLive({ time_ms: T0 + 915000, timer_seconds: 0, price: "₹499" }, FIRST).verdict, "contradicted");
  assert.equal(
    Engine.checkTimerLive({ time_ms: T0 + 920000, timer_seconds: 0, price: "₹499", grace_seconds: 60 }, FIRST).verdict,
    "not_enough_yet",
  );
  assert.equal(
    Engine.checkTimerLive({ time_ms: T0 + 965000, timer_seconds: 0, price: "₹499", grace_seconds: 60 }, FIRST).verdict,
    "contradicted",
  );

  // Clock restarted right around zero -> suspicious
  assert.equal(Engine.checkTimerLive({ time_ms: T0 + 903000, timer_seconds: 897, price: "₹499" }, FIRST).verdict, "suspicious");
  assert.equal(Engine.checkTimerLive({ time_ms: T0 + 897000, timer_seconds: 900, price: "₹499" }, FIRST).verdict, "suspicious");

  // Price drop inside grace window -> suspicious
  assert.equal(Engine.checkTimerLive({ time_ms: T0 + 905000, timer_seconds: 0, price: "₹399" }, FIRST).verdict, "suspicious");

  // Equivalent INR price formats after expiry -> contradicted
  for (const equivalent of ["₹499.00", "Rs. 499", "INR 499", "₹499.0"]) {
    assert.equal(
      Engine.checkTimerLive({ time_ms: T0 + 920000, timer_seconds: 0, price: equivalent }, FIRST).verdict,
      "contradicted",
      `equivalent price ${equivalent} must stay contradicted`,
    );
  }

  // Non-INR normalized string fallback
  const usdPrev = { time_ms: T0, timer_seconds: 900, price: "$10" };
  assert.equal(Engine.checkTimerLive({ time_ms: T0 + 920000, timer_seconds: 0, price: "  $10 " }, usdPrev).verdict, "contradicted");
  assert.equal(Engine.checkTimerLive({ time_ms: T0 + 920000, timer_seconds: 0, price: "$15" }, usdPrev).verdict, "consistent");

  // Abstentions: hidden tab, backwards clock, currency switch, missing timer on earlier scan
  assert.equal(
    Engine.checkTimerLive({ time_ms: T0 + 60000, timer_seconds: 840, price: "₹499", tab_hidden: true }, FIRST).verdict,
    "not_enough_yet",
  );
  assert.equal(
    Engine.checkTimerLive({ time_ms: T0 - 5000, timer_seconds: 905, price: "₹499" }, FIRST).verdict,
    "not_enough_yet",
  );
  assert.equal(
    Engine.checkTimerLive({ time_ms: T0 + 60000, timer_seconds: 840, price: "USD 499" }, FIRST).verdict,
    "not_enough_yet",
  );
  assert.equal(
    Engine.checkTimerLive(
      { time_ms: T0 + 300000, timer_seconds: null, price: "₹499" },
      { time_ms: T0, timer_seconds: null, price: "₹499" },
    ).verdict,
    "not_enough_yet",
  );
});
