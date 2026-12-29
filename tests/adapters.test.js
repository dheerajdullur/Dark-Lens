"use strict";
/* DarkLens adapters against the panel's contract: node --test tests/adapters.test.js */

const test = require("node:test");
const assert = require("node:assert/strict");

require("../extension/core/parse.js");
require("../extension/core/verify.js");
require("../extension/core/payload.js");
require("../extension/core/store.js");
require("../extension/core/api.js");
require("../extension/core/mask.js");
require("../extension/core/tabReader.js");
require("../extension/adapters/errors.js");
require("../extension/adapters/pageReader.js");
require("../extension/adapters/privacyMasker.js");
require("../extension/adapters/analyzerClient.js");
require("../extension/adapters/comparisonProvider.js");
const { create } = require("../extension/adapters/index.js");
const P = globalThis.DarkLensParse;

const REQUIRED = {
  pageReader: ["getContext", "readSnapshot", "getLoadingSteps"],
  privacyMasker: ["buildMaskedPreview", "applyOptionalMasks"],
  analyzerClient: ["analyze", "getEmptyResult", "getErrorSample"],
  comparisonProvider: ["getCheckoutRecheck", "getRedactionDiff"]
};

function checkoutPage() {
  return {
    page_type: "checkout",
    url: "http://127.0.0.1:8080/checkout.html",
    title: "KoraClub · Checkout",
    time_ms: 1798436400000,
    timer_seconds: 0,
    timer_control: null,
    price: null,
    displayed_total: "₹1,447",
    total_control: "c15",
    controls: [
      { id: "c13", text: "Processing fee ₹49", kind: "text", font_px: 8, contrast: 2.54 },
      { id: "c14", text: "KoraClub Protect+ cover, ₹399 a year", kind: "checkbox", checked: true, font_px: 14, contrast: 14.68 },
      { id: "c15", text: "Total due today ₹1,447", kind: "text", font_px: 16, contrast: 14.68 },
      { id: "c21", text: "No thanks, I'd rather pay full price", kind: "link", font_px: 13, contrast: 4.51 },
      { id: "c22", text: "Only 2 left in stock", kind: "text", font_px: 13, contrast: 4.83 }
    ],
    lines: [
      { control_id: "c13", label: "Processing fee", amount: "₹49", period: "once", optional: false },
      { control_id: "c14", label: "KoraClub Protect+ cover", amount: "₹399", period: "yearly", optional: true }
    ],
    private_regions: [
      { x: 10, y: 20, width: 200, height: 30, kind: "input", inputType: "text", label: "Full name", toggleable: false },
      { x: 10, y: 80, width: 200, height: 30, kind: "input", inputType: "email", label: "Email", toggleable: false },
      { x: 10, y: 140, width: 90, height: 14, kind: "text", label: "Email address", pattern: "email", toggleable: true }
    ],
    viewport: { width: 1000, height: 700 }
  };
}

const planAnswer = (useGemini) => ({
  findings: useGemini
    ? [
        { type: "basket_sneaking", control_id: "c14", quote: "KoraClub Protect+ cover", explanation: "Already ticked for you" },
        { type: "drip_pricing", control_id: "c13", quote: "Processing fee", explanation: "A fee in 8 px faint text" },
        { type: "confirm_shaming", control_id: "c21", quote: "No thanks, I'd rather pay full price", explanation: "Guilt-trip wording" }
      ]
    : [],
  timer: null,
  money: { status: "verified", today: "₹1,447", without_extras: "₹1,048", next_year: "₹1,398", next_year_without_extras: "₹999", reason: "" },
  gemini: useGemini ? "used" : "not_asked"
});

function memoryStorage() {
  const data = new Map();
  return {
    get: async (key) => (key === null ? Object.fromEntries(data) : { [key]: data.get(key) }),
    set: async (object) => Object.entries(object).forEach(([k, v]) => data.set(k, v)),
    remove: async (keys) => [].concat(keys).forEach((k) => data.delete(k))
  };
}

function fakeChrome(page) {
  const calls = [];
  return {
    calls,
    runtime: { id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
    tabs: {
      query: async () => [{ id: 7, windowId: 3, url: page.url, title: page.title }],
      captureVisibleTab: async () => {
        calls.push("capture");
        return "data:image/png;base64,RAW";
      }
    },
    scripting: {
      async executeScript(options) {
        calls.push(options);
        const source = options.func.toString();
        if (options.files) {
          return [{}];
        }
        if (source.includes("Boolean(globalThis.darklens)")) {
          return [{ result: true }];
        }
        if (source.includes("describe()")) {
          return [{ result: JSON.parse(JSON.stringify(page)) }]; // a copy, as a real read gives a fresh snapshot
        }
        if (source.includes("regions()")) {
          return [{ result: { regions: page.private_regions, viewport: page.viewport } }];
        }
        if (source.includes("timer()")) {
          return [{ result: { at: Date.now(), timer: { seconds: page.timer_seconds, text: "x" } } }];
        }
        return [{}];
      }
    },
    storage: memoryStorage()
  };
}

const maskImpl = async (dataUrl, regions, viewport) => "data:image/png;base64,MASKED" + regions.filter((r) => !globalThis.DarkLensMask.isShown(r)).length + "x" + viewport.width;

function bundleFor(page, fetchImpl, extra) {
  const chrome = fakeChrome(page);
  const bundle = create(Object.assign({ chrome, backendUrl: "http://127.0.0.1:8000", storage: chrome.storage, fetchImpl, maskImpl, timerGapMs: 0, timeoutMs: 200 }, extra));
  return { bundle, chrome };
}

const jsonFetch = (answer) => async () => ({ ok: true, json: async () => answer });

test("a page with no total and no countdown is not sent anywhere: NOTHING_TO_CHECK", async () => {
  const page = Object.assign(checkoutPage(), { page_type: "none", displayed_total: null, total_control: null, lines: [], controls: [] });
  let sent = 0;
  const { bundle } = bundleFor(page, async () => { sent++; return { ok: true, json: async () => ({}) }; });
  await assert.rejects(bundle.pageReader.readSnapshot({}), (err) => err.code === "NOTHING_TO_CHECK" && err.kind === "unexpected");
  const view = await bundle.analyzerClient.getErrorSample("unexpected");
  assert.equal(view.title, "Nothing to check on this page");
  assert.equal(sent, 0);
});

test("the bundle implements the panel's contract with isMock false", () => {
  const { bundle } = bundleFor(checkoutPage(), jsonFetch(planAnswer(true)));
  assert.equal(bundle.isMock, false);
  for (const [name, methods] of Object.entries(REQUIRED)) {
    for (const method of methods) {
      assert.equal(typeof bundle[name][method], "function", name + "." + method);
    }
  }
  const steps = bundle.pageReader.getLoadingSteps("local");
  assert.ok(Array.isArray(steps.steps) && steps.steps.length === 3);
  assert.ok(!JSON.stringify(steps).includes("store=False"));
});

test("context, snapshot and masked preview describe the real page", async () => {
  const page = checkoutPage();
  const { bundle } = bundleFor(page, jsonFetch(planAnswer(true)));
  const context = await bundle.pageReader.getContext();
  assert.equal(context.siteLabel, "127.0.0.1:8080");
  assert.equal(context.pageTitle, "KoraClub · Checkout");
  assert.equal(context.stage, "NOT READ YET");
  assert.equal(context.isMock, false);

  const snapshot = await bundle.pageReader.readSnapshot({});
  assert.equal(snapshot.stage, "CHECKOUT");
  assert.equal(snapshot.controlsCount, 5);
  assert.equal(snapshot.excludedInputs, 2);
  assert.match(snapshot.scan_id, /^s-/);
  assert.equal(snapshot.revision, 1);
  assert.equal((await bundle.pageReader.getContext()).stage, "CHECKOUT");

  const preview = await bundle.privacyMasker.buildMaskedPreview({});
  assert.equal(preview.summary.imageDataUrl, "data:image/png;base64,MASKED3x1000");
  assert.equal(preview.summary.scan_id, snapshot.scan_id);
  assert.deepEqual(preview.summary.keptVisible, ["Processing fee ₹49", "KoraClub Protect+ cover, ₹399 a year", "Total due today ₹1,447"]);
  assert.equal(preview.fields.length, 3);
  const input = preview.fields[0];
  assert.equal(input.optional, false);
  assert.equal(input.rawSample, "not read");
  assert.equal(input.maskedToken, "[EXCLUDED_INPUT]");
  const printed = preview.fields[2];
  assert.equal(printed.optional, true);
  assert.equal(printed.rawSample, "(on the page)", "a text region never shows its value");
  assert.equal(printed.maskedToken, "[REDACTED_EMAIL]");
  assert.ok(printed.boxPercent.w > 0 && printed.boxPercent.w < 100);
  assert.ok(!JSON.stringify(preview).includes("ananya"));
});

test("mask switches are remembered, and only text regions can be switched", async () => {
  const page = checkoutPage();
  const { bundle } = bundleFor(page, jsonFetch(planAnswer(true)));
  await bundle.pageReader.readSnapshot({});
  const preview = await bundle.privacyMasker.buildMaskedPreview({});
  const switched = bundle.privacyMasker.applyOptionalMasks(preview.fields, "r2", false);
  assert.equal(switched[2].enabled, false);
  const locked = bundle.privacyMasker.applyOptionalMasks(switched, "r0", false);
  assert.equal(locked[0].enabled, true, "an input stays masked");
  const again = await bundle.privacyMasker.buildMaskedPreview({});
  assert.equal(again.summary.imageDataUrl, "data:image/png;base64,MASKED2x1000", "the picture sent follows the switch");
  assert.equal(again.fields[2].enabled, false);
});

test("cloud scan: the answer is converted to the panel's fields, with honest badges", async () => {
  const page = checkoutPage();
  const sent = [];
  const { bundle } = bundleFor(page, async (url, init) => {
    sent.push(JSON.parse(init.body));
    return { ok: true, json: async () => planAnswer(true) };
  });
  await bundle.pageReader.readSnapshot({});
  await bundle.privacyMasker.buildMaskedPreview({});
  const result = await bundle.analyzerClient.analyze({ mode: "cloud-deep-scan" });

  assert.equal(sent.length, 1);
  assert.equal(sent[0].use_gemini, true);
  assert.match(sent[0].screenshot, /^MASKED/);
  assert.equal(sent[0].scan_id, result.scan_id);
  assert.equal(result.schema_version, "1.0");
  assert.equal(result.mode, "cloud-deep-scan");
  assert.equal(result.deadline_assessment, "INSUFFICIENT");
  assert.deepEqual(result.money, {
    status: "verified",
    currency: "INR",
    due_now_paise: 144700,
    estimated_without_extra_paise: 104800,
    estimated_reduction_paise: 39900,
    observed_reduction_paise: null,
    coupled_discount_delta_paise: null,
    renewal_without_extra: { amount_paise: 99900, period: "year" },
    renewal_with_extra: { amount_paise: 139800, period: "year" },
    first_year_without_extra: { amount_paise: 99900, period: "year" },
    first_year_with_extra: { amount_paise: 139800, period: "year" },
    remaining_fee_paise: 4900
  });
  // The costliest card first, then in the backend's order.
  assert.deepEqual(result.findings.map((f) => f.type), ["basket_sneaking", "drip_pricing", "confirm_shaming"]);
  const [ticked, fee, guilt] = result.findings;
  assert.equal(ticked.categories[0], "selected_recurring_extra");
  assert.deepEqual(ticked.categories, ["selected_recurring_extra", "basket_sneaking_ref"]);
  assert.deepEqual(ticked.evidence_ids, ["c14", "c15"], "the add-on and the total it sits in");
  assert.equal(ticked.economic_event_key, "line:c14");
  assert.equal(ticked.economic_event_key, fee.economic_event_key.replace("c13", "c14"), "one key per charge");
  assert.equal(ticked.assessment, "OBSERVED");
  assert.equal(ticked.verification, "VERIFIED", "the add-on's rupees add up");
  assert.match(ticked.verification_basis, /counted bill line/i);
  assert.equal(ticked.message_key, "optional_annual_extra_selected");
  assert.equal(fee.assessment, "OBSERVED");
  assert.equal(fee.verification, "VERIFIED", "the fee is a counted line in a verified total");
  assert.match(fee.verification_basis, /counted fee line/i);
  assert.equal(guilt.assessment, "SUSPECTED");
  assert.equal(guilt.verification, "SUSPECTED", "Gemini's judgement is never verified");
  assert.match(guilt.verification_basis, /wording only/i);
  assert.equal(guilt.observed_quote, "No thanks, I'd rather pay full price");
  assert.ok(result.coverage.includes("wording_and_picture"));
  assert.deepEqual(result.limitations, []);
});

test("only a line that calls itself a fee counts as one, never the item being bought", async () => {
  const feeWith = async (label) => {
    const page = checkoutPage();
    page.lines.find((line) => line.period === "once").label = label;
    const { bundle } = bundleFor(page, jsonFetch(planAnswer(true)));
    await bundle.pageReader.readSnapshot({});
    await bundle.privacyMasker.buildMaskedPreview({});
    return (await bundle.analyzerClient.analyze({ mode: "cloud-deep-scan" })).money.remaining_fee_paise;
  };
  assert.equal(await feeWith("Delivery"), 4900);
  assert.equal(await feeWith("Paperback novel"), null);
});

test("uncertain money and a failed Gemini become nulls and limitations", async () => {
  const page = checkoutPage();
  const answer = { ...planAnswer(true), findings: [], gemini: "failed", money: { status: "uncertain", today: null, without_extras: null, next_year: null, next_year_without_extras: null, reason: "Lines add up to ₹1,447, page shows ₹1,500" } };
  const { bundle } = bundleFor(page, jsonFetch(answer));
  await bundle.pageReader.readSnapshot({});
  const result = await bundle.analyzerClient.analyze({ mode: "cloud-deep-scan" });
  assert.equal(result.money.due_now_paise, null);
  assert.equal(result.money.renewal_without_extra, null);
  assert.ok(result.limitations.includes("Lines add up to ₹1,447, page shows ₹1,500"));
  assert.ok(result.limitations.includes("Gemini could not read this page, so the wording was not checked."));
  assert.deepEqual(result.findings, []);
});

test("stay local only sends nothing, verifies totals offline, and reports uncertain mismatches honestly", async () => {
  // Incomplete lines (₹49 + ₹399 != ₹1,447) -> honest uncertain money locally, zero network calls
  const mismatchPage = checkoutPage();
  let fetches = 0;
  const { bundle, chrome } = bundleFor(mismatchPage, async () => {
    fetches++;
    return { ok: true, json: async () => ({}) };
  });
  await bundle.pageReader.readSnapshot({});
  const result = await bundle.analyzerClient.analyze({ mode: "local-only" });
  assert.equal(fetches, 0);
  assert.equal(chrome.calls.includes("capture"), false, "no picture is taken for a local-only scan");
  assert.equal(result.mode, "local-only");
  assert.equal(result.money.status, "uncertain");
  assert.equal(result.money.due_now_paise, null);
  assert.equal(result.deadline_assessment, "INSUFFICIENT");
  assert.ok(result.limitations.some((line) => /add up to ₹448.*₹1,447/.test(line)));
  assert.ok(result.limitations.some((line) => /Gemini/i.test(line)));
  assert.deepEqual(
    result.findings.map((f) => [f.type, f.assessment, f.verification]),
    [
      ["basket_sneaking", "OBSERVED", "UNCERTAIN"],
      ["drip_pricing", "OBSERVED", "UNCERTAIN"],
      ["stock_claim", "INSUFFICIENT", "UNCERTAIN"]
    ],
    "costliest card first; mismatched bill stays UNCERTAIN; stock claim is noted, never called fake"
  );
  assert.match(result.findings[2].observed_quote, /Only 2 left/);
});

test("cancel rejects with AbortError; a stale revision is dropped; unreachable backend is BACKEND_UNREACHABLE", async () => {
  const page = checkoutPage();
  let release;
  const hanging = (url, init) =>
    new Promise((resolve, reject) => {
      release = () => resolve({ ok: true, json: async () => planAnswer(true) });
      init.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
    });
  const { bundle } = bundleFor(page, hanging);
  await bundle.pageReader.readSnapshot({});
  const controller = new AbortController();
  const pending = bundle.analyzerClient.analyze({ mode: "cloud-deep-scan", signal: controller.signal });
  await new Promise((resolve) => setTimeout(resolve, 20));
  controller.abort();
  await assert.rejects(pending, (err) => err.name === "AbortError");

  const stale = bundle.analyzerClient.analyze({ mode: "cloud-deep-scan" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  await bundle.pageReader.readSnapshot({});
  release();
  await assert.rejects(stale, (err) => err.code === "STALE_OR_INVALID_RESPONSE" && err.kind === "unexpected" && /revision 1 dropped: the page is at revision 2/.test(err.message));

  const cancelled = bundle.analyzerClient.analyze({ mode: "cloud-deep-scan" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  bundle.analyzerClient.cancel();
  await assert.rejects(cancelled, (err) => err.name === "AbortError");

  const { bundle: offline } = bundleFor(page, async () => {
    throw new TypeError("Failed to fetch");
  });
  await offline.pageReader.readSnapshot({});
  await assert.rejects(offline.analyzerClient.analyze({ mode: "cloud-deep-scan" }), (err) => err.code === "BACKEND_UNREACHABLE" && err.kind === "network");
});

test("a backend that does not answer in time is BACKEND_TIMEOUT_8S; HTTP 401 is BACKEND_UNAUTHORIZED", async () => {
  const page = checkoutPage();
  const { bundle } = bundleFor(page, (url, init) => new Promise((resolve, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted")))), { timeoutMs: 60 });
  await bundle.pageReader.readSnapshot({});
  const started = Date.now();
  await assert.rejects(bundle.analyzerClient.analyze({ mode: "cloud-deep-scan" }), (err) => err.code === "BACKEND_TIMEOUT_8S" && err.kind === "network");
  assert.ok(Date.now() - started < 2000);

  const { bundle: unauth } = bundleFor(page, async () => ({ ok: false, status: 401, text: async () => "Unauthorized" }));
  await unauth.pageReader.readSnapshot({});
  await assert.rejects(unauth.analyzerClient.analyze({ mode: "cloud-deep-scan" }), (err) => err.code === "BACKEND_UNAUTHORIZED" && err.kind === "permission");
  const unauthView = await unauth.analyzerClient.getErrorSample("permission");
  assert.equal(unauthView.code, "BACKEND_UNAUTHORIZED");
  assert.equal(unauthView.canUseLocalFallback, true);
  assert.match(unauthView.message, /Extension Options/i);
});

test("errors and the empty state describe what really happened, never samples", async () => {
  const page = checkoutPage();
  const { bundle } = bundleFor(page, async () => {
    throw new TypeError("Failed to fetch");
  });
  const none = await bundle.analyzerClient.getErrorSample("network");
  assert.equal(none.title, "This error has not happened");
  assert.equal(none.code, "BACKEND_TIMEOUT_8S");

  const empty = await bundle.analyzerClient.getEmptyResult();
  assert.equal(empty.findings.length, 0);
  assert.equal(empty.money, null);
  assert.ok(empty.checkedItems[0].startsWith("Nothing yet"));

  await bundle.pageReader.readSnapshot({});
  await assert.rejects(bundle.analyzerClient.analyze({ mode: "cloud-deep-scan" }));
  const asked = await bundle.analyzerClient.getErrorSample("permission");
  assert.equal(asked.kind, "network", "the error that really happened, even when the panel asks for another kind");
  assert.equal(asked.code, "BACKEND_UNREACHABLE");
  assert.equal(asked.title, "Could not reach the checking service");
  assert.match(asked.message, /Could not connect to the checking service/);
  assert.equal(asked.meta.scan_id.length > 2, true);
  assert.equal(asked.canUseLocalFallback, true);
});

test("a page Chrome will not let us read is TAB_ACCESS_DENIED", async () => {
  const page = checkoutPage();
  const chrome = fakeChrome(page);
  chrome.scripting.executeScript = async () => {
    throw new Error("Cannot access contents of the page");
  };
  const bundle = create({ chrome, storage: chrome.storage, backendUrl: "http://x", fetchImpl: jsonFetch({}), maskImpl, timerGapMs: 0 });
  await assert.rejects(bundle.pageReader.readSnapshot({}), (err) => err.code === "TAB_ACCESS_DENIED" && err.kind === "permission");
  assert.equal((await bundle.analyzerClient.getErrorSample("unexpected")).code, "TAB_ACCESS_DENIED");
});

test("recheck: standard, the coupled ₹51 case, no change, and no before scan", async () => {
  const page = checkoutPage();
  const sent = [];
  const { bundle } = bundleFor(page, async (url, init) => {
    const request = JSON.parse(init.body);
    sent.push(request);
    const today = request.displayed_total;
    const protect = request.controls.find((c) => c.id === "c14").checked;
    const answer = planAnswer(false);
    answer.money = { status: "verified", today, without_extras: "₹1,048", next_year: protect ? "₹1,398" : "₹999", next_year_without_extras: "₹999", reason: "" };
    return { ok: true, json: async () => answer };
  });
  const none = await bundle.comparisonProvider.getCheckoutRecheck("standard");
  assert.equal(none.badge, "NO BEFORE SCAN");
  assert.equal(none.observed_reduction_paise, 0);
  assert.equal(none.before.total_paise, 0, "never the sample numbers");

  await bundle.pageReader.readSnapshot({});
  await bundle.analyzerClient.analyze({ mode: "cloud-deep-scan" });
  const same = await bundle.comparisonProvider.getCheckoutRecheck("standard");
  assert.equal(same.badge, "NO CHANGE");
  assert.equal(same.observed_reduction_paise, 0);
  assert.equal(same.before.total_paise, 144700);
  assert.deepEqual(same.after.lines.map((l) => [l.label, l.state]), [["Processing fee", "kept"], ["KoraClub Protect+ cover", "kept"]]);

  page.controls[1].checked = false;
  page.displayed_total = "₹1,048";
  const standard = await bundle.comparisonProvider.getCheckoutRecheck("standard");
  assert.equal(standard.badge, "VERIFIED CHANGE");
  assert.equal(standard.observed_reduction_paise, 39900);
  assert.equal(standard.predicted_reduction_paise, 39900);
  assert.equal(standard.coupled_discount_delta_paise, 0);
  assert.deepEqual(standard.before.lines.map((l) => [l.label, l.state]), [["Processing fee", "kept"], ["KoraClub Protect+ cover", "removed"]]);
  assert.deepEqual(standard.after.lines.map((l) => [l.label, l.amount_paise, l.state]), [["Processing fee", 4900, "kept"], ["KoraClub Protect+ cover", 0, "note"]]);
  assert.equal(standard.before.renewal_paise, 139800);
  assert.equal(standard.after.renewal_paise, 99900);
  assert.equal(sent.at(-1).use_gemini, false, "the after scan is a totals check");

  page.controls[1].checked = true;
  page.displayed_total = "₹1,447";
  await bundle.pageReader.readSnapshot({});
  await bundle.analyzerClient.analyze({ mode: "cloud-deep-scan" });
  page.controls[1].checked = false;
  page.displayed_total = "₹1,099";
  page.lines.push({ control_id: "c16", label: "Bundle discount dropped", amount: "₹51", period: "once", optional: false });
  const coupled = await bundle.comparisonProvider.getCheckoutRecheck("coupled");
  assert.equal(coupled.observed_reduction_paise, 34800, "the real saving is before minus after: ₹348");
  assert.equal(coupled.predicted_reduction_paise, 39900);
  assert.equal(coupled.coupled_discount_delta_paise, -5100);
  assert.equal(coupled.after.total_paise, 109900);
  assert.deepEqual(coupled.after.lines.find((line) => line.label === "Bundle discount dropped"), { label: "Bundle discount dropped", amount_paise: 5100, state: "added" });
  assert.match(coupled.three_year_note, /added ₹51/);
});

test("redaction diff holds placeholders only, and the sale deadline table is applied", async () => {
  const page = checkoutPage();
  const { bundle } = bundleFor(page, jsonFetch(planAnswer(true)));
  await bundle.pageReader.readSnapshot({});
  const diff = await bundle.comparisonProvider.getRedactionDiff();
  assert.deepEqual(
    diff.rows.map((r) => r.after),
    ["[EXCLUDED_INPUT]", "[EXCLUDED_INPUT]", "[REDACTED_EMAIL]", "Processing fee ₹49", "KoraClub Protect+ cover, ₹399 a year", "Total due today ₹1,447"]
  );
  assert.ok(diff.rows.every((r) => !/ananya|98765|4532/.test(r.before)));

  const sale = { page_type: "sale", url: "http://127.0.0.1:8080/sale-b.html", title: "Sale B", time_ms: 1798436400000, timer_seconds: 900, timer_control: "c1", price: "₹499", displayed_total: null, total_control: null, controls: [], lines: [], private_regions: [], viewport: { width: 1, height: 1 } };
  const verdicts = ["consistent", "suspicious", "contradicted", "not_enough_yet"];
  let i = 0;
  const { bundle: saleBundle } = bundleFor(sale, async () => ({ ok: true, json: async () => ({ findings: [], timer: { verdict: verdicts[i++ % 4], reason: "r" }, money: null, gemini: "not_asked" }) }));
  const expected = ["CONSISTENT", "SUSPECTED", "CONTRADICTED", "INSUFFICIENT"];
  for (let n = 0; n < 4; n++) {
    await saleBundle.pageReader.readSnapshot({});
    const result = await saleBundle.analyzerClient.analyze({ mode: "cloud-deep-scan" });
    assert.equal(result.deadline_assessment, expected[n]);
    assert.equal(result.money, null);
    assert.equal(result.page_facts.timer_seconds, 900);
    assert.ok(result.coverage.includes("countdown_compared") || result.deadline_assessment === "INSUFFICIENT");
    // A countdown that moved, or ended with the price still there, is a card; a held end time is a tick.
    assert.equal(result.findings.length, n === 1 || n === 2 ? 1 : 0, verdicts[n] + " gives a card only when the countdown misbehaves");
    if (n === 1 || n === 2) {
      assert.deepEqual([result.findings[0].type, result.findings[0].summary, result.findings[0].control_id], ["false_urgency", "r", "c1"]);
      assert.equal(result.findings[0].assessment, n === 2 ? "CONTRADICTED" : "SUSPECTED");
      assert.equal(result.findings[0].verification, "VERIFIED");
      assert.match(result.findings[0].verification_basis, /Verified across two scans/i);
    }
    if (n === 0) {
      assert.ok(result.checkedItems.includes("r"), "a consistent end time is listed under what was checked");
    }
    if (n === 3) {
      assert.ok(result.notCovered.includes("r"), "a first scan says why the end time is not covered");
    }
  }
  assert.equal(P.formatPaise(34800), "₹348");
});

test("dynamic model_label uses answer.model, apiToken is forwarded, and one-time purchases keep null renewals", async () => {
  const page = checkoutPage();
  const seenHeaders = [];
  const seenBodies = [];
  const oneTimeAnswer = {
    findings: [],
    timer: null,
    money: { status: "verified", today: "₹1,447", without_extras: "₹1,048", next_year: null, next_year_without_extras: null, reason: "" },
    gemini: "used",
    model: "gemini-2.5-flash"
  };
  const { bundle } = bundleFor(
    page,
    async (url, init) => {
      seenHeaders.push(init.headers);
      seenBodies.push(JSON.parse(init.body));
      return { ok: true, json: async () => oneTimeAnswer };
    },
    { apiToken: "dl-secret-token" }
  );
  await bundle.pageReader.readSnapshot({});
  const result = await bundle.analyzerClient.analyze({ mode: "cloud-deep-scan" });
  assert.equal(result.model_label, "Gemini (gemini-2.5-flash)");
  assert.equal(seenHeaders[0]["X-DarkLens-Token"], "dl-secret-token");
  assert.equal(result.money.renewal_with_extra, null);
  assert.equal(result.money.renewal_without_extra, null);

  // Recheck also forwards apiToken, sends minimal controls, and preserves null renewal_paise
  const recheck = await bundle.comparisonProvider.getCheckoutRecheck("standard");
  assert.equal(seenHeaders[1]["X-DarkLens-Token"], "dl-secret-token");
  assert.deepEqual(seenBodies[1].controls.map((c) => c.id), ["c13", "c14", "c15"], "recheck drops unrelated controls c21/c22");
  assert.equal(recheck.before.renewal_paise, null);
  assert.equal(recheck.after.renewal_paise, null);

  // Fallback when backend omits answer.model
  const { bundle: fallbackBundle } = bundleFor(page, jsonFetch(planAnswer(true)));
  await fallbackBundle.pageReader.readSnapshot({});
  const fallbackResult = await fallbackBundle.analyzerClient.analyze({ mode: "cloud-deep-scan" });
  assert.equal(fallbackResult.model_label, "Gemini (configured model)");
});

test("privacyMasker caches masked screenshot between preview and analyze, invalidates on toggle, and fails fast on permission error", async () => {
  const page = checkoutPage();
  let encodeCount = 0;
  const countingMask = async (dataUrl, regions, viewport) => {
    encodeCount++;
    return maskImpl(dataUrl, regions, viewport);
  };
  const { bundle } = bundleFor(page, jsonFetch(planAnswer(true)), { maskImpl: countingMask });
  await bundle.pageReader.readSnapshot({});
  const preview = await bundle.privacyMasker.buildMaskedPreview({});
  assert.equal(encodeCount, 1, "first preview encodes once");

  // analyze() calls buildMaskedPreview() internally and reuses cached maskedDataUrl
  await bundle.analyzerClient.analyze({ mode: "cloud-deep-scan" });
  assert.equal(encodeCount, 1, "analyze does not re-encode cached masked screenshot");

  // Attempting to toggle a non-optional input field does not invalidate cache
  bundle.privacyMasker.applyOptionalMasks(preview.fields, "r0", false);
  await bundle.privacyMasker.buildMaskedPreview({});
  assert.equal(encodeCount, 1, "non-optional input toggle keeps cache");

  // Toggling an optional text region invalidates cache and re-encodes once
  bundle.privacyMasker.applyOptionalMasks(preview.fields, "r2", false);
  const updated = await bundle.privacyMasker.buildMaskedPreview({});
  assert.equal(encodeCount, 2, "optional mask toggle invalidates cache and re-encodes once");
  assert.equal(updated.summary.imageDataUrl, "data:image/png;base64,MASKED2x1000");

  // Permanent permission error from captureVisibleTab fails fast immediately (1 attempt, no 5s retry loop)
  const deniedChrome = fakeChrome(page);
  let captureAttempts = 0;
  deniedChrome.tabs.captureVisibleTab = async () => {
    captureAttempts++;
    throw new Error("Either the '<all_urls>' or 'activeTab' permission is required.");
  };
  const deniedBundle = create({
    chrome: deniedChrome,
    backendUrl: "http://127.0.0.1:8000",
    storage: deniedChrome.storage,
    fetchImpl: jsonFetch({}),
    maskImpl: countingMask,
    timerGapMs: 0
  });
  await deniedBundle.pageReader.readSnapshot({});
  const started = Date.now();
  await assert.rejects(
    deniedBundle.privacyMasker.buildMaskedPreview({}),
    (err) => err.code === "TAB_ACCESS_DENIED" && err.kind === "permission"
  );
  assert.equal(captureAttempts, 1, "permanent permission refusal stops after 1 attempt");
  assert.ok(Date.now() - started < 300, "permanent permission refusal fails fast without 5s sleep");
});

test("pageReader promotes post-expiry sale page when timer element was deleted if a prior timer scan exists", async () => {
  let clock = 1798436400000;
  const page = {
    page_type: "sale",
    url: "http://127.0.0.1:8080/flash-deal.html",
    title: "Flash Deal",
    time_ms: clock,
    has_timer: true,
    has_price: true,
    timer_seconds: 900,
    timer_control: "c1",
    price: "₹499",
    displayed_total: null,
    total_control: null,
    controls: [{ id: "c1", text: "Ends in 15:00", kind: "text" }],
    lines: [],
    private_regions: [],
    viewport: { width: 1000, height: 700 }
  };
  const sent = [];
  const { bundle } = bundleFor(
    page,
    async (url, init) => {
      const req = JSON.parse(init.body);
      sent.push(req);
      return {
        ok: true,
        json: async () => ({
          findings: [],
          timer: { verdict: req.previous ? "contradicted" : "not_enough_yet", reason: "r" },
          money: null,
          gemini: "not_asked"
        })
      };
    },
    { now: () => clock }
  );

  // First scan with timer visible -> remembers prior sale timer scan and sends zero controls
  await bundle.pageReader.readSnapshot({});
  await bundle.analyzerClient.analyze({ mode: "cloud-deep-scan" });
  assert.equal(sent[0].has_timer, true);
  assert.deepEqual(sent[0].controls, []);
  assert.deepEqual(sent[0].lines, []);

  // 20 minutes later: shop deletes the countdown DOM element completely -> extract returns page_type "none", has_price true
  clock += 20 * 60 * 1000;
  page.time_ms = clock;
  page.page_type = "none";
  page.has_timer = false;
  page.timer_seconds = 0;
  page.timer_control = null;

  const snap = await bundle.pageReader.readSnapshot({});
  assert.equal(snap.stage, "SALE", "promoted to sale because a valid prior timer scan exists");
  const followUp = await bundle.analyzerClient.analyze({ mode: "cloud-deep-scan" });
  assert.equal(followUp.deadline_assessment, "CONTRADICTED");
  assert.equal(sent[1].has_timer, false);
  assert.equal(sent[1].timer_seconds, null);
  assert.equal(sent[1].previous.has_timer, true);
  assert.equal(sent[1].previous.timer_seconds, 900);

  // Without a prior sale timer scan, a price-only page with page_type "none" still throws NOTHING_TO_CHECK
  const freshNoTimer = Object.assign({}, page, { url: "http://127.0.0.1:8080/plain-product.html" });
  const { bundle: freshBundle } = bundleFor(freshNoTimer, jsonFetch({}), { now: () => clock });
  await assert.rejects(
    freshBundle.pageReader.readSnapshot({}),
    (err) => err.code === "NOTHING_TO_CHECK"
  );
});

test("adapters.setConfig live-updates backendUrl and apiToken while satisfying DarkLensInterfaces.assertAdapterContract", async () => {
  require("../services/interfaces.js");
  const page = checkoutPage();
  const seen = [];
  const { bundle } = bundleFor(page, async (url, init) => {
    seen.push({ url, headers: init.headers });
    return { ok: true, json: async () => planAnswer(true) };
  });

  // Contract check passes with setConfig exposed on the adapter bundle
  assert.equal(typeof bundle.setConfig, "function");
  assert.equal(globalThis.DarkLensInterfaces.assertAdapterContract(bundle), bundle);

  // Initial analyze hits original backendUrl without token
  await bundle.pageReader.readSnapshot({});
  await bundle.analyzerClient.analyze({ mode: "cloud-deep-scan" });
  assert.equal(seen[0].url, "http://127.0.0.1:8000/analyze");
  assert.equal("X-DarkLens-Token" in seen[0].headers, false);

  // Live update switches both backendUrl (trailing slash normalized) and apiToken (trimmed)
  const updated = bundle.setConfig({ backendUrl: "https://darklens-live.a.run.app///", apiToken: "  secret-tok-7  " });
  assert.deepEqual(updated, { backendUrl: "https://darklens-live.a.run.app", apiToken: "secret-tok-7" });

  await bundle.comparisonProvider.getCheckoutRecheck("standard");
  assert.equal(seen[1].url, "https://darklens-live.a.run.app/analyze");
  assert.equal(seen[1].headers["X-DarkLens-Token"], "secret-tok-7");

  // Invalid backendUrl is rejected (keeps previous valid URL); empty apiToken clears header
  const afterBad = bundle.setConfig({ backendUrl: "javascript:alert(1)", apiToken: "" });
  assert.deepEqual(afterBad, { backendUrl: "https://darklens-live.a.run.app", apiToken: "" });

  await bundle.pageReader.readSnapshot({});
  await bundle.analyzerClient.analyze({ mode: "cloud-deep-scan" });
  assert.equal(seen[2].url, "https://darklens-live.a.run.app/analyze");
  assert.equal("X-DarkLens-Token" in seen[2].headers, false);
});

test("recheck NO CHANGE keeps coupled_discount_delta_paise=0, HTTP 429 maps to BACKEND_RATE_LIMITED, and timer cards quote real text", async () => {
  // 1. NO CHANGE must not report a false coupled discount delta
  const page = checkoutPage();
  const { bundle } = bundleFor(page, jsonFetch(planAnswer(true)));
  await bundle.pageReader.readSnapshot({});
  await bundle.analyzerClient.analyze({ mode: "cloud-deep-scan" });
  const same = await bundle.comparisonProvider.getCheckoutRecheck("standard");
  assert.equal(same.badge, "NO CHANGE");
  assert.equal(same.coupled_discount_delta_paise, 0);
  assert.ok(!/added ₹399/i.test(same.three_year_note), "NO CHANGE must never claim the page added ₹399");

  // 2. HTTP 429 maps cleanly to BACKEND_RATE_LIMITED with local fallback enabled
  const { bundle: limited } = bundleFor(page, async () => ({ ok: false, status: 429, text: async () => "Rate limit exceeded." }));
  await limited.pageReader.readSnapshot({});
  await assert.rejects(
    limited.analyzerClient.analyze({ mode: "cloud-deep-scan" }),
    (err) => err.code === "BACKEND_RATE_LIMITED" && err.kind === "network"
  );
  const limitedView = await limited.analyzerClient.getErrorSample("network");
  assert.equal(limitedView.code, "BACKEND_RATE_LIMITED");
  assert.equal(limitedView.canUseLocalFallback, true);
  assert.match(limitedView.message, /HTTP 429/);

  // 3. Honest model_label when Gemini fails (no misleading "Rules" claim)
  const { bundle: failedGemini } = bundleFor(page, jsonFetch({ ...planAnswer(true), findings: [], gemini: "failed" }));
  await failedGemini.pageReader.readSnapshot({});
  const failedRes = await failedGemini.analyzerClient.analyze({ mode: "cloud-deep-scan" });
  assert.equal(failedRes.model_label, "Deterministic checks only (Gemini unavailable)");

  // 4. Timer finding card populates observed_quote from the real timer control text
  const sale = {
    page_type: "sale",
    url: "http://127.0.0.1:8080/sale-b.html",
    title: "Sale B",
    time_ms: 1798436400000,
    timer_seconds: 900,
    timer_control: "c1",
    price: "₹499",
    displayed_total: null,
    total_control: null,
    controls: [{ id: "c1", text: "Offer ends in 15:00", kind: "text" }],
    lines: [],
    private_regions: [],
    viewport: { width: 1000, height: 700 }
  };
  const { bundle: saleBundle } = bundleFor(sale, jsonFetch({
    findings: [],
    timer: { verdict: "suspicious", reason: "The end of the sale moved 6 min later." },
    money: null,
    gemini: "not_asked"
  }));
  await saleBundle.pageReader.readSnapshot({});
  const saleRes = await saleBundle.analyzerClient.analyze({ mode: "cloud-deep-scan" });
  assert.equal(saleRes.findings.length, 1);
  assert.equal(saleRes.findings[0].observed_quote, "Offer ends in 15:00");
  assert.equal(saleRes.findings[0].assessment, "SUSPECTED");
  assert.equal(saleRes.findings[0].verification, "VERIFIED");
});

test("privacy masking carry-over regression: unmasking r0 on Page A never unmasks r0 on Page B or a rescan", async () => {
  const pageA = Object.assign(checkoutPage(), {
    url: "https://shop-a.example/checkout",
    title: "Shop A · Checkout",
    private_regions: [
      { x: 10, y: 20, width: 140, height: 18, kind: "text", label: "Printed email", pattern: "email", toggleable: true },
      { x: 10, y: 60, width: 200, height: 30, kind: "input", inputType: "text", label: "Full name", toggleable: false }
    ]
  });
  const pageB = Object.assign(checkoutPage(), {
    url: "https://shop-b.example/checkout",
    title: "Shop B · Checkout",
    private_regions: [
      { x: 12, y: 24, width: 150, height: 18, kind: "text", label: "Printed phone", pattern: "phone", toggleable: true },
      { x: 12, y: 64, width: 200, height: 30, kind: "input", inputType: "email", label: "Email", toggleable: false }
    ]
  });

  let currentPage = pageA;
  const capturedRegions = [];
  const chrome = {
    runtime: { id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
    tabs: {
      query: async () => [{ id: 7, windowId: 3, url: currentPage.url, title: currentPage.title }],
      captureVisibleTab: async () => "data:image/png;base64,RAW"
    },
    scripting: {
      async executeScript(options) {
        if (options.files) return [{}];
        const src = options.func.toString();
        if (src.includes("Boolean(globalThis.darklens)")) return [{ result: true }];
        if (src.includes("describe()")) return [{ result: JSON.parse(JSON.stringify(currentPage)) }];
        if (src.includes("regions()")) return [{ result: { regions: currentPage.private_regions, viewport: currentPage.viewport } }];
        return [{}];
      }
    },
    storage: memoryStorage()
  };

  const recordingMask = async (dataUrl, regions, viewport) => {
    capturedRegions.push(regions.map((r) => ({ id: r.id, visible: Boolean(r.visible), pattern: r.pattern })));
    return maskImpl(dataUrl, regions, viewport);
  };

  const bundle = create({
    chrome,
    backendUrl: "http://127.0.0.1:8000",
    storage: chrome.storage,
    fetchImpl: jsonFetch(planAnswer(true)),
    maskImpl: recordingMask,
    timerGapMs: 0,
    timeoutMs: 200
  });

  // Page A: unmask r0
  await bundle.pageReader.readSnapshot({});
  const previewA = await bundle.privacyMasker.buildMaskedPreview({});
  assert.equal(previewA.fields[0].id, "r0");
  assert.equal(previewA.fields[0].enabled, true);
  assert.equal(capturedRegions.at(-1)[0].visible, false);

  const switchedA = bundle.privacyMasker.applyOptionalMasks(previewA.fields, "r0", false);
  assert.equal(switchedA[0].enabled, false);
  const previewA2 = await bundle.privacyMasker.buildMaskedPreview({});
  assert.equal(previewA2.fields[0].enabled, false);
  assert.equal(capturedRegions.at(-1)[0].visible, true);
  assert.equal(previewA2.summary.imageDataUrl, "data:image/png;base64,MASKED1x1000");

  // Navigate to Page B: r0 MUST be masked again (enabled === true, visible === false)
  currentPage = pageB;
  await bundle.pageReader.readSnapshot({});
  const previewB = await bundle.privacyMasker.buildMaskedPreview({});
  assert.equal(previewB.fields[0].id, "r0");
  assert.equal(previewB.fields[0].label, "Printed phone");
  assert.equal(previewB.fields[0].enabled, true, "Page B r0 must stay masked");
  assert.equal(capturedRegions.at(-1)[0].visible, false, "Page B r0 must have visible === false in maskImpl");
  assert.equal(previewB.summary.imageDataUrl, "data:image/png;base64,MASKED2x1000");

  // Unmask r0 on Page B, then rescan Page B -> r0 resets to masked on every readSnapshot
  bundle.privacyMasker.applyOptionalMasks(previewB.fields, "r0", false);
  await bundle.pageReader.readSnapshot({});
  const rescanB = await bundle.privacyMasker.buildMaskedPreview({});
  assert.equal(rescanB.fields[0].enabled, true, "rescan resets optional mask switches");
  assert.equal(capturedRegions.at(-1)[0].visible, false);
});

test("honest verification badges: non-line basket_sneaking never gets VERIFIED or OBSERVED, and verification_basis is populated", async () => {
  const page = checkoutPage();
  page.controls.push(
    { id: "c30", text: "Optional newsletter checkbox", kind: "checkbox", checked: true, font_px: 14, contrast: 12 },
    { id: "c31", text: "Unticked gift wrap ₹50", kind: "checkbox", checked: false, font_px: 14, contrast: 12 },
    { id: "c32", text: "Fine print surcharge notice", kind: "text", font_px: 9, contrast: 2.4 }
  );
  page.lines.push({ control_id: "c31", label: "Gift wrap", amount: "₹50", period: "once", optional: true });

  const answer = {
    findings: [
      { type: "basket_sneaking", control_id: "c22", quote: "Only 2 left in stock", explanation: "Spurious wording match" },
      { type: "basket_sneaking", control_id: "c14", quote: "KoraClub Protect+ cover", explanation: "Already ticked for you" },
      { type: "basket_sneaking", control_id: "c31", quote: "Unticked gift wrap ₹50", explanation: "Unticked line" },
      { type: "basket_sneaking", control_id: "c30", quote: "Optional newsletter checkbox", explanation: "Ticked non-bill box" },
      { type: "drip_pricing", control_id: "c22", quote: "Only 2 left in stock", explanation: "Not a fee or faint control" },
      { type: "drip_pricing", control_id: "c32", quote: "Fine print surcharge notice", explanation: "Faint non-line text" },
      { type: "false_urgency", control_id: "c22", quote: "Only 2 left in stock", explanation: "Urgency wording only" },
      { type: "interface_interference", control_id: "c21", quote: "No thanks", explanation: "Low-prominence decline" }
    ],
    timer: null,
    money: {
      status: "verified",
      today: "₹1,447",
      without_extras: "₹1,048",
      next_year: "₹8,888",
      next_year_without_extras: "₹8,489",
      first_year: "₹8,888",
      first_year_without_extras: "₹8,489",
      ongoing_annual: "₹9,588",
      ongoing_annual_without_extras: "₹9,189",
      reason: ""
    },
    gemini: "used"
  };

  const { bundle } = bundleFor(page, jsonFetch(answer));
  await bundle.pageReader.readSnapshot({});
  const result = await bundle.analyzerClient.analyze({ mode: "cloud-deep-scan" });

  // Year-1 vs ongoing annual properly separated in moneyView
  assert.deepEqual(result.money.first_year_with_extra, { amount_paise: 888800, period: "year" });
  assert.deepEqual(result.money.first_year_without_extra, { amount_paise: 848900, period: "year" });
  assert.deepEqual(result.money.renewal_with_extra, { amount_paise: 958800, period: "year" });
  assert.deepEqual(result.money.renewal_without_extra, { amount_paise: 918900, period: "year" });

  const byKey = (type, controlId) => result.findings.find((f) => f.type === type && f.control_id === controlId);

  // Non-line stock text flagged as basket_sneaking -> SUSPECTED + UNCERTAIN (NEVER VERIFIED or OBSERVED!)
  const fakeBasket = byKey("basket_sneaking", "c22");
  assert.equal(fakeBasket.assessment, "SUSPECTED");
  assert.equal(fakeBasket.verification, "UNCERTAIN");
  assert.match(fakeBasket.verification_basis, /wording only/i);

  // Real pre-ticked optional add-on in lines -> OBSERVED + VERIFIED
  const realBasket = byKey("basket_sneaking", "c14");
  assert.equal(realBasket.assessment, "OBSERVED");
  assert.equal(realBasket.verification, "VERIFIED");
  assert.match(realBasket.verification_basis, /counted bill line/i);

  // Unticked optional line -> not counted and not checkedTickable -> SUSPECTED + UNCERTAIN
  const untickedBasket = byKey("basket_sneaking", "c31");
  assert.equal(untickedBasket.assessment, "SUSPECTED");
  assert.equal(untickedBasket.verification, "UNCERTAIN");

  // Ticked checkbox not in lines -> OBSERVED + UNCERTAIN
  const nonBillCheckbox = byKey("basket_sneaking", "c30");
  assert.equal(nonBillCheckbox.assessment, "OBSERVED");
  assert.equal(nonBillCheckbox.verification, "UNCERTAIN");
  assert.match(nonBillCheckbox.verification_basis, /Ticked control observed/i);

  // Non-line, non-faint drip_pricing -> SUSPECTED + UNCERTAIN
  const wordingDrip = byKey("drip_pricing", "c22");
  assert.equal(wordingDrip.assessment, "SUSPECTED");
  assert.equal(wordingDrip.verification, "UNCERTAIN");

  // Non-line faint control drip_pricing -> OBSERVED + UNCERTAIN
  const faintDrip = byKey("drip_pricing", "c32");
  assert.equal(faintDrip.assessment, "OBSERVED");
  assert.equal(faintDrip.verification, "UNCERTAIN");

  // Wording-only false_urgency -> SUSPECTED + SUSPECTED
  const wordingUrgency = byKey("false_urgency", "c22");
  assert.equal(wordingUrgency.assessment, "SUSPECTED");
  assert.equal(wordingUrgency.verification, "SUSPECTED");

  // interface_interference -> OBSERVED + SUSPECTED
  const interference = byKey("interface_interference", "c21");
  assert.equal(interference.assessment, "OBSERVED");
  assert.equal(interference.verification, "SUSPECTED");
  assert.ok(result.findings.every((f) => typeof f.verification_basis === "string" && f.verification_basis.length > 0));
});

test("Local-Only mode verifies checkout totals, Year-1 vs ongoing annual renewals, Before/After rechecks, and cross-reload countdowns with ZERO network calls", async () => {
  // 1. Standard checkout + offline Before/After recheck (standard & coupled discount)
  const fullCheckout = {
    page_type: "checkout",
    url: "https://shop.example/checkout",
    title: "KoraClub · Checkout",
    time_ms: 1798436400000,
    timer_seconds: 0,
    timer_control: null,
    price: null,
    displayed_total: "₹1,447",
    total_control: "c15",
    controls: [
      { id: "c12", text: "KoraClub annual membership ₹999 / year", kind: "text", font_px: 14, contrast: 14.68 },
      { id: "c13", text: "Processing fee ₹49", kind: "text", font_px: 8, contrast: 2.54 },
      { id: "c14", text: "KoraClub Protect+ cover, ₹399 a year", kind: "checkbox", checked: true, font_px: 14, contrast: 14.68 },
      { id: "c15", text: "Total due today ₹1,447", kind: "text", font_px: 16, contrast: 14.68 },
      { id: "c22", text: "Only 2 left in stock", kind: "text", font_px: 13, contrast: 4.83 }
    ],
    lines: [
      { control_id: "c12", label: "KoraClub annual membership", amount: "₹999", period: "yearly", optional: false },
      { control_id: "c13", label: "Processing fee", amount: "₹49", period: "once", optional: false },
      { control_id: "c14", label: "KoraClub Protect+ cover", amount: "₹399", period: "yearly", optional: true }
    ],
    private_regions: [],
    viewport: { width: 1000, height: 700 }
  };

  let fetches = 0;
  const { bundle, chrome } = bundleFor(fullCheckout, async () => {
    fetches++;
    throw new Error("Local-Only mode must never call fetch");
  });

  await bundle.pageReader.readSnapshot({});
  const localRes = await bundle.analyzerClient.analyze({ mode: "local-only" });
  assert.equal(fetches, 0);
  assert.equal(chrome.calls.includes("capture"), false);
  assert.equal(localRes.mode, "local-only");
  assert.ok(localRes.coverage.includes("totals_in_paise"));
  assert.equal(localRes.money.status, "verified");
  assert.equal(localRes.money.due_now_paise, 144700);
  assert.equal(localRes.money.estimated_without_extra_paise, 104800);
  assert.equal(localRes.money.estimated_reduction_paise, 39900);
  assert.equal(localRes.money.remaining_fee_paise, 4900);
  assert.deepEqual(localRes.money.renewal_with_extra, { amount_paise: 139800, period: "year" });
  assert.deepEqual(localRes.money.first_year_with_extra, { amount_paise: 139800, period: "year" });
  assert.deepEqual(
    localRes.findings.map((f) => [f.type, f.assessment, f.verification]),
    [
      ["basket_sneaking", "OBSERVED", "VERIFIED"],
      ["drip_pricing", "OBSERVED", "VERIFIED"],
      ["stock_claim", "INSUFFICIENT", "UNCERTAIN"]
    ]
  );

  // Offline Before/After recheck (coupled ₹51 discount drop: ₹1,447 -> ₹1,099)
  fullCheckout.controls[2].checked = false;
  fullCheckout.displayed_total = "₹1,099";
  fullCheckout.lines.push({ control_id: "c16", label: "Bundle discount dropped", amount: "₹51", period: "once", optional: false });
  fullCheckout.controls.push({ id: "c16", text: "Bundle discount dropped ₹51", kind: "text", font_px: 13, contrast: 12 });
  const offlineRecheck = await bundle.comparisonProvider.getCheckoutRecheck("coupled");
  assert.equal(fetches, 0, "Local-Only recheck makes zero network calls");
  assert.equal(offlineRecheck.badge, "VERIFIED CHANGE");
  assert.equal(offlineRecheck.observed_reduction_paise, 34800);
  assert.equal(offlineRecheck.coupled_discount_delta_paise, -5100);
  assert.equal(offlineRecheck.before.renewal_paise, 139800);
  assert.equal(offlineRecheck.before.first_year_paise, 139800);
  assert.equal(offlineRecheck.after.renewal_paise, 99900);
  assert.equal(offlineRecheck.after.first_year_paise, 99900);

  // 2. Intro monthly subscription in Local-Only mode: Year-1 vs ongoing annual
  const introCheckout = {
    page_type: "checkout",
    url: "https://ott.example/checkout",
    title: "OTT Pro · Checkout",
    time_ms: 1798436400000,
    timer_seconds: 0,
    timer_control: null,
    price: null,
    displayed_total: "₹99",
    total_control: "c2",
    controls: [
      { id: "c1", text: "OTT Pro ₹99 for 1st month, then ₹799/month", kind: "text", font_px: 14, contrast: 12 },
      { id: "c2", text: "Total due today ₹99", kind: "text", font_px: 16, contrast: 14 }
    ],
    lines: [
      {
        control_id: "c1",
        label: "OTT Pro",
        amount: "₹799",
        period: "monthly",
        optional: false,
        intro_amount: "₹99",
        intro_months: 1,
        intro_is_total: true
      }
    ],
    private_regions: [],
    viewport: { width: 1000, height: 700 }
  };
  const { bundle: introBundle } = bundleFor(introCheckout, async () => {
    fetches++;
    throw new Error("Local-Only intro check must never call fetch");
  });
  await introBundle.pageReader.readSnapshot({});
  const introRes = await introBundle.analyzerClient.analyze({ mode: "local-only" });
  assert.equal(fetches, 0);
  assert.equal(introRes.money.status, "verified");
  assert.equal(introRes.money.due_now_paise, 9900);
  assert.deepEqual(introRes.money.first_year_with_extra, { amount_paise: 888800, period: "year" });
  assert.deepEqual(introRes.money.renewal_with_extra, { amount_paise: 958800, period: "year" });

  // 3. Cross-reload sale countdown verification in Local-Only mode (first scan -> shifted -> contradicted)
  let clock = 1798436400000;
  const sale = {
    page_type: "sale",
    url: "https://deals.example/flash",
    title: "Flash Sale",
    time_ms: clock,
    has_timer: true,
    timer_seconds: 900,
    timer_control: "t1",
    price: "₹499",
    displayed_total: null,
    total_control: null,
    controls: [{ id: "t1", text: "Sale ends in 15:00", kind: "text", font_px: 14, contrast: 12 }],
    lines: [],
    private_regions: [],
    viewport: { width: 1000, height: 700 }
  };
  const { bundle: saleBundle } = bundleFor(
    sale,
    async () => {
      fetches++;
      throw new Error("Local-Only sale check must never call fetch");
    },
    { now: () => clock }
  );

  // First scan -> INSUFFICIENT, saved in local storage
  await saleBundle.pageReader.readSnapshot({});
  const scan1 = await saleBundle.analyzerClient.analyze({ mode: "local-only" });
  assert.equal(fetches, 0);
  assert.equal(scan1.deadline_assessment, "INSUFFICIENT");
  assert.equal(scan1.money, null);
  assert.equal(scan1.findings.length, 0);

  // Reload 6 minutes later, timer reset to 15:00 -> SUSPECTED + VERIFIED false_urgency card
  clock += 360 * 1000;
  sale.time_ms = clock;
  sale.timer_seconds = 900;
  await saleBundle.pageReader.readSnapshot({});
  const scan2 = await saleBundle.analyzerClient.analyze({ mode: "local-only" });
  assert.equal(fetches, 0);
  assert.equal(scan2.deadline_assessment, "SUSPECTED");
  assert.ok(scan2.coverage.includes("countdown_compared"));
  assert.equal(scan2.findings.length, 1);
  assert.equal(scan2.findings[0].type, "false_urgency");
  assert.equal(scan2.findings[0].assessment, "SUSPECTED");
  assert.equal(scan2.findings[0].verification, "VERIFIED");
  assert.match(scan2.findings[0].verification_basis, /deadline shifted/i);

  // 20 minutes later (past expiry + grace), price unchanged at ₹499 -> CONTRADICTED + VERIFIED card
  clock += 20 * 60 * 1000;
  sale.time_ms = clock;
  sale.timer_seconds = 0;
  sale.controls[0].text = "00:00";
  await saleBundle.pageReader.readSnapshot({});
  const scan3 = await saleBundle.analyzerClient.analyze({ mode: "local-only" });
  assert.equal(fetches, 0);
  assert.equal(scan3.deadline_assessment, "CONTRADICTED");
  assert.equal(scan3.findings.length, 1);
  assert.equal(scan3.findings[0].type, "false_urgency");
  assert.equal(scan3.findings[0].assessment, "CONTRADICTED");
  assert.equal(scan3.findings[0].verification, "VERIFIED");
  assert.match(scan3.findings[0].verification_basis, /expired while the price stayed unchanged/i);
});

test("privacyMasker re-measures on capture retry, revalidates post-capture drift, unions persistent jitter, and fails closed on viewport resize", async () => {
  const page = checkoutPage();
  function makeMockChrome(onRegions, onCapture) {
    return {
      runtime: { id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
      tabs: {
        query: async () => [{ id: 7, windowId: 3, url: page.url, title: page.title }],
        captureVisibleTab: onCapture
      },
      scripting: {
        executeScript: async (options) => {
          if (options.files) return [{}];
          const src = String(options.func);
          if (src.includes("Boolean(globalThis.darklens)")) return [{ result: true }];
          if (src.includes("describe()")) return [{ result: JSON.parse(JSON.stringify(page)) }];
          if (src.includes("regions()")) return [{ result: onRegions() }];
          return [{}];
        }
      }
    };
  }

  // 1. Mid-capture layout drift on attempt 1 settles on attempt 2 -> retries and masks fresh coordinates
  let measureIdx = 0;
  let captureCount = 0;
  const snapshots = [
    // Attempt 1 before -> after (drifted +80px vertically during capture!)
    { viewport: { width: 1000, height: 800 }, regions: [{ kind: "input", label: "Card", x: 10, y: 100, width: 200, height: 30 }] },
    { viewport: { width: 1000, height: 800 }, regions: [{ kind: "input", label: "Card", x: 10, y: 180, width: 200, height: 30 }] },
    // Attempt 2 before -> after (settled at y=180!)
    { viewport: { width: 1000, height: 800 }, regions: [{ kind: "input", label: "Card", x: 10, y: 180, width: 200, height: 30 }] },
    { viewport: { width: 1000, height: 800 }, regions: [{ kind: "input", label: "Card", x: 10, y: 180, width: 200, height: 30 }] }
  ];
  let maskedRegions = null;
  const driftChrome = makeMockChrome(
    () => snapshots[Math.min(measureIdx++, snapshots.length - 1)],
    async () => {
      captureCount++;
      return "data:image/png;base64,RAW" + captureCount;
    }
  );
  const driftBundle = create({
    chrome: driftChrome,
    backendUrl: "http://127.0.0.1:8000",
    storage: memoryStorage(),
    maskImpl: async (_raw, regions) => {
      maskedRegions = regions;
      return "data:image/png;base64,MASKED";
    }
  });
  await driftBundle.pageReader.readSnapshot({});
  await driftBundle.privacyMasker.buildMaskedPreview({});
  assert.equal(captureCount, 2, "retried capture after mid-capture layout drift");
  assert.equal(maskedRegions[0].y, 180, "masked settled post-drift coordinates");

  // 2. Persistent same-viewport jitter on final attempt paints conservative union covering both before and after rects
  let jitterToggle = 0;
  let unionRegions = null;
  const jitterChrome = makeMockChrome(
    () => {
      const y = jitterToggle++ % 2 === 0 ? 100 : 140;
      return { viewport: { width: 1000, height: 800 }, regions: [{ kind: "text", pattern: "email", label: "Email", x: 20, y, width: 180, height: 24 }] };
    },
    async () => "data:image/png;base64,RAW"
  );
  const jitterBundle = create({
    chrome: jitterChrome,
    backendUrl: "http://127.0.0.1:8000",
    storage: memoryStorage(),
    maskImpl: async (_raw, regions) => {
      unionRegions = regions;
      return "data:image/png;base64,UNION";
    }
  });
  await jitterBundle.pageReader.readSnapshot({});
  await jitterBundle.privacyMasker.buildMaskedPreview({});
  assert.equal(unionRegions[0].y, 100, "conservative union starts at min(before.y, after.y)");
  assert.equal(unionRegions[0].height, 64, "conservative union spans from y=100 to y=164");
  assert.equal(unionRegions[0].visible, false, "drifted region is forced masked");

  // 3. Persistent viewport resize fails closed with STALE_OR_INVALID_RESPONSE rather than sending misaligned mask
  let resizeToggle = 0;
  const resizeChrome = makeMockChrome(
    () => {
      const width = resizeToggle++ % 2 === 0 ? 1000 : 840;
      return { viewport: { width, height: 800 }, regions: [{ kind: "input", label: "Card", x: 10, y: 100, width: 200, height: 30 }] };
    },
    async () => "data:image/png;base64,RAW"
  );
  const resizeBundle = create({
    chrome: resizeChrome,
    backendUrl: "http://127.0.0.1:8000",
    storage: memoryStorage(),
    maskImpl: async () => "data:image/png;base64,SHOULD_NOT_RUN"
  });
  await resizeBundle.pageReader.readSnapshot({});
  await assert.rejects(
    resizeBundle.privacyMasker.buildMaskedPreview({}),
    (err) => err.code === "STALE_OR_INVALID_RESPONSE"
  );
});

test("aligned 10px faint-font threshold and cancellable Before/After recheck AbortSignal", async () => {
  // 1. 10px fee line is caught locally by pageReader.localFindings (aligned with analyzerClient, rules.py, and Gemini)
  const tenPxFindings = globalThis.DarkLensPageReader.localFindings({
    controls: [
      { id: "c1", text: "Item ₹500", kind: "text", font_px: 15, contrast: 14 },
      { id: "c2", text: "Platform fee ₹10", kind: "text", font_px: 10, contrast: 7.5 }
    ],
    lines: [
      { control_id: "c1", label: "Item", amount: "₹500", period: "once", optional: false },
      { control_id: "c2", label: "Platform fee", amount: "₹10", period: "once", optional: false }
    ]
  }, null);
  assert.deepEqual(
    tenPxFindings.map((f) => [f.type, f.control_id]),
    [["drip_pricing", "c2"]]
  );

  // 2. comparisonProvider.getCheckoutRecheck forwards AbortSignal to fetch and rejects with AbortError on cancel
  const page = checkoutPage();
  let callCount = 0;
  let recheckSignal = null;
  const fetchImpl = async (_url, opts) => {
    callCount++;
    if (callCount === 1) {
      return { ok: true, status: 200, json: async () => planAnswer(true), text: async () => "" };
    }
    recheckSignal = opts.signal;
    return await new Promise((_resolve, reject) => {
      if (opts.signal && opts.signal.aborted) {
        reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
        return;
      }
      if (opts.signal) {
        opts.signal.addEventListener("abort", () => {
          reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
        });
      }
    });
  };
  const { bundle } = bundleFor(page, fetchImpl);
  await bundle.pageReader.readSnapshot({});
  await bundle.analyzerClient.analyze({ mode: "cloud-deep-scan" });

  const ctrl = new AbortController();
  const pending = bundle.comparisonProvider.getCheckoutRecheck("standard", { signal: ctrl.signal });
  setTimeout(() => ctrl.abort(), 15);
  await assert.rejects(pending, (err) => err && err.name === "AbortError");
  assert.ok(recheckSignal && recheckSignal.aborted, "AbortSignal was forwarded to /analyze fetch");
});
