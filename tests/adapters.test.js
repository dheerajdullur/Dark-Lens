"use strict";
/* DarkLens adapters against the panel's contract: node --test tests/adapters.test.js */

const test = require("node:test");
const assert = require("node:assert/strict");

require("../extension/core/parse.js");
require("../extension/core/payload.js");
require("../extension/core/deals.js");
require("../extension/core/store.js");
require("../extension/core/api.js");
require("../extension/core/mask.js");
require("../extension/core/tabReader.js");
require("../extension/adapters/errors.js");
require("../extension/adapters/shield.js");
require("../extension/adapters/pageReader.js");
require("../extension/adapters/privacyMasker.js");
require("../extension/adapters/analyzerClient.js");
require("../extension/adapters/comparisonProvider.js");
const { create } = require("../extension/adapters/index.js");
const P = globalThis.DarkLensParse;
const Payload = globalThis.DarkLensPayload;
const Api = globalThis.DarkLensApi;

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
  assert.equal(ticked.message_key, "optional_annual_extra_selected");
  assert.equal(fee.assessment, "OBSERVED");
  assert.equal(fee.verification, "VERIFIED", "the fee is a counted line in a verified total");
  assert.equal(guilt.assessment, "SUSPECTED");
  assert.equal(guilt.verification, "SUSPECTED", "Gemini's judgement is never verified");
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

test("stay local only sends nothing and claims no money or deadline", async () => {
  const page = checkoutPage();
  let fetches = 0;
  const { bundle, chrome } = bundleFor(page, async () => {
    fetches++;
    return { ok: true, json: async () => ({}) };
  });
  await bundle.pageReader.readSnapshot({});
  const result = await bundle.analyzerClient.analyze({ mode: "local-only" });
  assert.equal(fetches, 0);
  assert.equal(chrome.calls.includes("capture"), false, "no picture is taken for a local-only scan");
  assert.equal(result.mode, "local-only");
  assert.equal(result.money, null);
  assert.equal(result.deadline_assessment, "INSUFFICIENT");
  assert.ok(result.limitations.some((line) => /Totals were not added up/.test(line)));
  assert.deepEqual(
    result.findings.map((f) => [f.type, f.assessment, f.verification]),
    [
      ["drip_pricing", "OBSERVED", "UNCERTAIN"],
      ["basket_sneaking", "OBSERVED", "UNCERTAIN"],
      ["stock_claim", "INSUFFICIENT", "UNCERTAIN"]
    ],
    "the stock claim is noted, never called fake"
  );
  assert.match(result.findings[2].observed_quote, /Only 2 left/);
});

test("cancel rejects with AbortError; a stale revision is dropped; no backend is BACKEND_TIMEOUT_8S", async () => {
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
  await assert.rejects(offline.analyzerClient.analyze({ mode: "cloud-deep-scan" }), (err) => err.code === "BACKEND_TIMEOUT_8S" && err.kind === "network");
});

test("a backend that does not answer in time is BACKEND_TIMEOUT_8S", async () => {
  const page = checkoutPage();
  const { bundle } = bundleFor(page, (url, init) => new Promise((resolve, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted")))), { timeoutMs: 60 });
  await bundle.pageReader.readSnapshot({});
  const started = Date.now();
  await assert.rejects(bundle.analyzerClient.analyze({ mode: "cloud-deep-scan" }), (err) => err.code === "BACKEND_TIMEOUT_8S");
  assert.ok(Date.now() - started < 2000);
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
  assert.equal(asked.code, "BACKEND_TIMEOUT_8S");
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
    }
    if (n === 0) {
      assert.ok(result.checkedItems.includes("r"), "a consistent end time is listed under what was checked");
    }
    if (n === 3) {
      assert.ok(result.notCovered.includes("r"), "a first scan says why the end time is not covered");
    }
    assert.ok(
      result.notCovered.includes("Seller trustworthiness, live stock, and order fulfilment"),
      "results always state merchant trustworthiness, stock, and fulfilment are out of scope"
    );
  }
  assert.equal(P.formatPaise(34800), "₹348");
});

test("unmasking optional text r0 stays scoped to Scan 1 and resets on Scan 2", async () => {
  const page1 = Object.assign(checkoutPage(), {
    url: "http://127.0.0.1:8080/checkout-a.html",
    private_regions: [
      { x: 10, y: 20, width: 90, height: 14, kind: "text", label: "Email address", pattern: "email", toggleable: true },
      { x: 10, y: 80, width: 200, height: 30, kind: "input", inputType: "email", label: "Email", toggleable: false }
    ]
  });
  const page2 = Object.assign(checkoutPage(), {
    url: "http://127.0.0.1:8080/checkout-b.html",
    private_regions: [
      { x: 10, y: 20, width: 110, height: 14, kind: "text", label: "Phone number", pattern: "phone", toggleable: true },
      { x: 10, y: 80, width: 200, height: 30, kind: "input", inputType: "text", label: "Card", toggleable: false }
    ]
  });
  let current = page1;
  const chrome = {
    runtime: { id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
    tabs: {
      query: async () => [{ id: 7, windowId: 3, url: current.url, title: current.title }],
      captureVisibleTab: async () => "data:image/png;base64,RAW"
    },
    scripting: {
      async executeScript(options) {
        const source = options.func ? options.func.toString() : "";
        if (options.files) return [{}];
        if (source.includes("Boolean(globalThis.darklens)")) return [{ result: true }];
        if (source.includes("describe()")) return [{ result: JSON.parse(JSON.stringify(current)) }];
        if (source.includes("regions()")) return [{ result: { regions: current.private_regions, viewport: current.viewport } }];
        return [{}];
      }
    },
    storage: memoryStorage()
  };
  const bundle = create({ chrome, backendUrl: "http://127.0.0.1:8000", storage: chrome.storage, fetchImpl: jsonFetch(planAnswer(true)), maskImpl, timerGapMs: 0, timeoutMs: 200 });

  // Scan 1: intentional unmasking of optional text r0 works within Scan 1 preview.
  await bundle.pageReader.readSnapshot({});
  const preview1 = await bundle.privacyMasker.buildMaskedPreview({});
  assert.equal(preview1.fields[0].id, "r0");
  assert.equal(preview1.fields[0].enabled, true);
  assert.equal(preview1.summary.imageDataUrl, "data:image/png;base64,MASKED2x1000");

  const toggled = bundle.privacyMasker.applyOptionalMasks(preview1.fields, "r0", false);
  assert.equal(toggled[0].enabled, false);
  const preview1Again = await bundle.privacyMasker.buildMaskedPreview({});
  assert.equal(preview1Again.fields[0].enabled, false, "intentional toggle persists within the same Scan 1 preview");
  assert.equal(preview1Again.summary.imageDataUrl, "data:image/png;base64,MASKED1x1000");

  // Scan 2 on a different checkout: r0 must start masked again.
  current = page2;
  await bundle.pageReader.readSnapshot({});
  const preview2 = await bundle.privacyMasker.buildMaskedPreview({});
  assert.equal(preview2.fields[0].id, "r0");
  assert.equal(preview2.fields[0].enabled, true, "unmasking r0 on Scan 1 must never unmask r0 on Scan 2");
  assert.equal(preview2.summary.imageDataUrl, "data:image/png;base64,MASKED2x1000");
});

test("changing active tab or URL between readSnapshot and analyze rejects without calling fetchImpl", async () => {
  const page = checkoutPage();
  let active = { id: 7, windowId: 3, url: page.url, title: page.title };
  let fetches = 0;
  const chrome = {
    runtime: { id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
    tabs: {
      query: async () => [active],
      captureVisibleTab: async () => "data:image/png;base64,RAW"
    },
    scripting: {
      async executeScript(options) {
        const source = options.func ? options.func.toString() : "";
        if (options.files) return [{}];
        if (source.includes("Boolean(globalThis.darklens)")) return [{ result: true }];
        if (source.includes("describe()")) return [{ result: JSON.parse(JSON.stringify(page)) }];
        if (source.includes("regions()")) return [{ result: { regions: page.private_regions, viewport: page.viewport } }];
        return [{}];
      }
    },
    storage: memoryStorage()
  };
  const bundle = create({
    chrome,
    backendUrl: "http://127.0.0.1:8000",
    storage: chrome.storage,
    fetchImpl: async () => {
      fetches++;
      return { ok: true, json: async () => planAnswer(true) };
    },
    maskImpl,
    timerGapMs: 0,
    timeoutMs: 200
  });

  // Drift by URL on the same tab after readSnapshot + preview.
  await bundle.pageReader.readSnapshot({});
  await bundle.privacyMasker.buildMaskedPreview({});
  active = { id: 7, windowId: 3, url: "http://127.0.0.1:8080/other-checkout.html", title: "Other" };
  await assert.rejects(
    bundle.analyzerClient.analyze({ mode: "cloud-deep-scan" }),
    (err) => err.code === "STALE_OR_INVALID_RESPONSE" && err.kind === "unexpected"
  );
  assert.equal(fetches, 0, "fetchImpl must not be called after URL drift");

  // Drift by switching active tab id between readSnapshot and analyze.
  active = { id: 7, windowId: 3, url: page.url, title: page.title };
  await bundle.pageReader.readSnapshot({});
  active = { id: 99, windowId: 3, url: page.url, title: page.title };
  await assert.rejects(
    bundle.analyzerClient.analyze({ mode: "cloud-deep-scan" }),
    (err) => err.code === "STALE_OR_INVALID_RESPONSE" && err.kind === "unexpected"
  );
  assert.equal(fetches, 0, "fetchImpl must not be called after tab switch");
});

test("payload.js sends controls on sale pages when useGemini is true and carries claim context across scans", () => {
  const sale = {
    page_type: "sale",
    url: "http://127.0.0.1:8080/offers.html?shop=dispatch",
    time_ms: 1798436400000,
    timer_seconds: 900,
    price: "₹649",
    displayed_total: null,
    claim_type: "same_day_dispatch",
    delivery_eta_days: 1,
    shipping_fee: "₹0",
    currency: "INR",
    controls: [{ id: "c1", text: "Order within 15:00 for same-day dispatch — arrives tomorrow", kind: "text" }],
    lines: []
  };
  const withGemini = Payload.build(sale, { previous: null, useGemini: true, screenshot: null });
  assert.equal(withGemini.use_gemini, true);
  assert.deepEqual(withGemini.controls, sale.controls);
  assert.equal(withGemini.screenshot, null);
  assert.equal(withGemini.claim_type, "same_day_dispatch");
  assert.equal(withGemini.delivery_eta_days, 1);
  assert.equal(withGemini.shipping_fee, "₹0");
  assert.equal(withGemini.currency, "INR");

  const withoutGemini = Payload.build(sale, { previous: null, useGemini: false, screenshot: null });
  assert.deepEqual(withoutGemini.controls, []);

  const rec = Payload.recordOf(withGemini, null, 1000000);
  assert.equal(rec.request.claim_type, "same_day_dispatch");
  assert.equal(rec.request.delivery_eta_days, 1);
  assert.equal(rec.request.shipping_fee, "₹0");
  assert.equal(rec.request.currency, "INR");

  const prev = Payload.previousScan(rec, { timeMs: sale.time_ms + 60000, realNow: 1060000 });
  assert.equal(prev.claim_type, "same_day_dispatch");
  assert.equal(prev.delivery_eta_days, 1);
  assert.equal(prev.shipping_fee, "₹0");
  assert.equal(prev.currency, "INR");
});

test("analyzerClient enables text-only Gemini claim extraction on sale pages with controls and maps claims", async () => {
  const sale = {
    page_type: "sale",
    url: "http://127.0.0.1:8080/offers.html?shop=dispatch",
    title: "Oak reading lamp",
    time_ms: 1798436400000,
    timer_seconds: 900,
    timer_control: "c1",
    price: "₹649",
    displayed_total: null,
    total_control: null,
    controls: [{ id: "c1", text: "Order within 15:00 for same-day dispatch — arrives tomorrow", kind: "text" }],
    lines: [],
    private_regions: [],
    viewport: { width: 1000, height: 700 }
  };
  const sent = [];
  const { bundle } = bundleFor(sale, async (url, init) => {
    sent.push(JSON.parse(init.body));
    return {
      ok: true,
      json: async () => ({
        findings: [],
        claims: [
          {
            control_id: "c1",
            quote: "Order within 15:00 for same-day dispatch — arrives tomorrow",
            claim_type: "same_day_dispatch",
            target_metric: "delivery_eta_days",
            explanation: "Countdown promises same-day dispatch cutoff."
          }
        ],
        timer: { verdict: "not_enough_yet", reason: "First scan on this page." },
        money: null,
        gemini: "used",
        used_screenshot: false
      })
    };
  });
  await bundle.pageReader.readSnapshot({});
  const result = await bundle.analyzerClient.analyze({ mode: "cloud-deep-scan" });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].use_gemini, true);
  assert.equal(sent[0].screenshot, null);
  assert.deepEqual(sent[0].controls, sale.controls);
  assert.equal(result.claims.length, 1);
  assert.equal(result.claims[0].claim_type, "same_day_dispatch");
  assert.ok(result.checkedItems.includes("Gemini identified countdown claim: same_day_dispatch"));
  assert.ok(!result.limitations.some((line) => /screenshot check timed out/i.test(line)));
});

test("api.getHistory and api.observeHistory hit /history endpoints cleanly", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null });
    return { ok: true, json: async () => ({ quorum_met: true, median_paise: 8900 }) };
  };
  const key = "a".repeat(64);
  const res1 = await Api.getHistory("http://127.0.0.1:8000/", key, { demo: true, fetchImpl });
  assert.equal(res1.median_paise, 8900);
  assert.equal(calls[0].url, "http://127.0.0.1:8000/history/" + key + "?demo=true");
  assert.equal(calls[0].method, "GET");

  const payload = { product_key: key, price_paise: 8900, is_demo: false };
  await Api.observeHistory("http://127.0.0.1:8000", payload, { fetchImpl });
  assert.equal(calls[1].url, "http://127.0.0.1:8000/history/observe");
  assert.equal(calls[1].method, "POST");
  assert.deepEqual(calls[1].body, payload);
});

test("shield adapter manages sharedHistory default/opt-in and enriches public reports without touching checkouts", async () => {
  const now = Date.UTC(2026, 11, 21, 6);
  const raw = {
    title: "Cocoa oat bars",
    url: "http://127.0.0.1:8080/offers.html?shop=bars",
    price: "₹89",
    reference: "₹225",
    quantity: "",
    variants: [],
    offset: null,
    method: [],
    total: "",
    claims: ["Offer ends in 15:00"],
    hasPrivateInputs: false
  };
  const entry = await globalThis.DarkLensDeals.observe(raw, now);
  const storage = memoryStorage();
  const savedReport = await globalThis.DarkLensDeals.save(storage, entry, now);
  const contentReport = Object.assign({}, savedReport, {
    level: "review",
    signals: savedReport.signals.concat([{ kind: "extra", title: "Paid extra selected", reason: "₹399 selected", linked: true }])
  });

  let activeUrl = raw.url;
  const calls = [];
  const chrome = {
    runtime: { id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
    tabs: {
      query: async () => [{ id: 7, windowId: 3, url: activeUrl, title: "Bars" }],
      sendMessage: async () => contentReport
    },
    scripting: { executeScript: async () => [{}] },
    storage
  };
  const bundle = create({
    chrome,
    storage,
    backendUrl: "http://127.0.0.1:8000",
    fetchImpl: async (url, init) => {
      calls.push({ url, method: init.method });
      return {
        ok: true,
        json: async () => ({
          product_key: entry.productKey,
          source: "demo_seeded",
          is_demo: true,
          sampled_days: 4,
          total_observations: 12,
          distinct_contributors: 3,
          quorum_met: true,
          median_paise: 8900,
          min_paise: 8900,
          max_paise: 8900,
          reference_paise: 22500,
          deadline_extensions: 3,
          claim_types: ["price_promotion"],
          daily: [{ day_ist: "2026-12-20", median_paise: 8900, observations: 3 }]
        })
      };
    },
    maskImpl,
    timerGapMs: 0
  });

  // Loopback demo host defaults sharedHistory to true and enriches content-script report
  const demoStatus = await bundle.shield.get();
  assert.equal(demoStatus.sharedHistory, true);
  assert.equal(calls.length, 1);
  assert.equal(demoStatus.report.historySource.tier, "demo_seeded");
  assert.ok(demoStatus.report.signals.some((s) => s.kind === "extra"), "preserves DOM-only extra signal");
  assert.equal(demoStatus.report.verdict.code, "wait");

  // Live HTTPS host defaults sharedHistory to false (strict opt-in)
  calls.length = 0;
  activeUrl = "https://shop.example/product/bars";
  const liveStatus = await bundle.shield.get();
  assert.equal(liveStatus.sharedHistory, false);
  assert.equal(calls.length, 0);

  // Toggling sharedHistory persists opt-in and triggers observe on scan()
  const optedInStatus = await bundle.shield.configure("sharedHistory", true);
  assert.equal(optedInStatus.sharedHistory, true);
  assert.equal((await storage.get("sharedHistoryOptIn")).sharedHistoryOptIn, true);
  calls.length = 0;
  await bundle.shield.scan();
  assert.equal(calls.some((c) => c.method === "GET" && c.url.includes("/history/")), true);
  assert.equal(calls.some((c) => c.method === "POST" && c.url.endsWith("/history/observe")), true);

  // Checkout URL must NEVER call /history even when sharedHistory is opted in
  calls.length = 0;
  activeUrl = "https://shop.example/checkout.html";
  await bundle.shield.get();
  assert.equal(calls.length, 0);
});

test("shield.scan requests optional host permission on live HTTPS sites and syncs enriched badge count", async () => {
  const now = Date.UTC(2026, 11, 28, 6);
  const entry = await globalThis.DarkLensDeals.observe({
    title: "Live Shampoo",
    url: "https://mamaearth.in/product/onion-shampoo",
    price: "₹349",
    reference: "₹399",
    quantity: "1",
    variants: [],
    offset: null,
    method: [],
    total: "",
    claims: ["Offer ends in 15:00"],
    hasPrivateInputs: false
  }, now);
  const storage = memoryStorage();
  const baseReport = await globalThis.DarkLensDeals.save(storage, entry, now);
  const badgeMessages = [];
  let requested = null;
  let injectedCount = 0;

  const chrome = {
    runtime: {
      id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      sendMessage: async (msg) => {
        badgeMessages.push(msg);
        return true;
      }
    },
    permissions: {
      contains: async () => false,
      request: async (req) => {
        requested = req.origins;
        return true;
      }
    },
    tabs: {
      query: async () => [{ id: 12, windowId: 1, url: "https://mamaearth.in/product/onion-shampoo", title: "Shampoo" }],
      sendMessage: async () => baseReport
    },
    scripting: {
      executeScript: async () => {
        injectedCount++;
        if (injectedCount === 1) throw new Error("Cannot access contents of url");
        return [{}];
      }
    },
    storage
  };
  await storage.set({ sharedHistoryOptIn: true });
  const bundle = create({
    chrome,
    storage,
    backendUrl: "http://127.0.0.1:8000",
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        product_key: entry.productKey,
        source: "community",
        is_demo: false,
        sampled_days: 4,
        total_observations: 10,
        distinct_contributors: 3,
        quorum_met: true,
        median_paise: 29900,
        min_paise: 29900,
        max_paise: 34900,
        reference_paise: 39900,
        deadline_extensions: 2,
        claim_types: ["price_promotion"],
        daily: [{ day_ist: "2026-12-24", median_paise: 29900, observations: 3 }]
      })
    }),
    maskImpl,
    timerGapMs: 0
  });
  const report = await bundle.shield.scan();
  assert.deepEqual(requested, ["https://mamaearth.in/*"]);
  assert.equal(injectedCount, 2);
  assert.ok(badgeMessages.length >= 1);
  const badgeMsg = badgeMessages.at(-1);
  assert.equal(badgeMsg.dl, "badge");
  assert.equal(badgeMsg.tabId, 12);
  assert.equal(badgeMsg.count, report.signals.length);
  assert.equal(badgeMsg.level, report.level);
});

test("api.investigate posts JSON payload to /investigate", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: JSON.parse(init.body) });
    return { ok: true, json: async () => ({ store_trust: { status: "ok" } }) };
  };
  const payload = {
    url: "https://shop.example.in/products/kettle",
    title: "Steel Kettle",
    current_price_paise: 99900,
    reference_price_paise: 149900,
    transparency: { is_https: true, has_returns_policy: true }
  };
  const res = await Api.investigate("http://127.0.0.1:8000/", payload, { fetchImpl });
  assert.deepEqual(res, { store_trust: { status: "ok" } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "http://127.0.0.1:8000/investigate");
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].headers["Content-Type"], "application/json");
  assert.deepEqual(calls[0].body, payload);
});

test("shield.investigate runs on live public HTTPS products, blocks private/loopback URLs, and degrades offline", async () => {
  const now = Date.UTC(2026, 11, 28, 6);
  const liveUrl = "https://shop.example.in/products/kettle";
  const baseEntry = await globalThis.DarkLensDeals.observe({
    title: "Steel Kettle",
    url: liveUrl,
    price: "₹999",
    reference: "₹1,499",
    quantity: "1",
    variants: [],
    offset: null,
    method: [],
    total: "",
    claims: [],
    hasPrivateInputs: false
  }, now);
  const storage = memoryStorage();
  const baseReport = await globalThis.DarkLensDeals.save(storage, baseEntry, now);
  const transparency = {
    is_https: true,
    has_returns_policy: true,
    has_contact_info: true,
    has_shipping_policy: false,
    has_legal_policies: true,
    has_cod_option: true
  };
  let activeUrl = liveUrl;
  let pageMeta = {
    url: liveUrl,
    title: "Steel Kettle",
    price: "₹999",
    reference: "₹1,499",
    hasPrivateInputs: false,
    transparency
  };
  const calls = [];
  let fetchMode = "ok";
  const chrome = {
    runtime: { id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
    tabs: {
      query: async () => [{ id: 15, windowId: 1, url: activeUrl, title: "Kettle" }],
      sendMessage: async () => baseReport
    },
    scripting: {
      executeScript: async (options) => (options.func ? [{ result: pageMeta }] : [{}])
    },
    storage
  };
  const bundle = create({
    chrome,
    storage,
    backendUrl: "http://127.0.0.1:8000",
    fetchImpl: async (url, init) => {
      calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null });
      if (fetchMode === "offline") throw new TypeError("Failed to fetch");
      return { ok: true, json: async () => ({ archive: { snapshots: 3 } }) };
    },
    maskImpl,
    timerGapMs: 0
  });

  // Live public HTTPS product URL calls /investigate with transparency
  const okRes = await bundle.shield.investigate();
  assert.equal(okRes.investigationError, undefined);
  assert.deepEqual(okRes.investigation, { archive: { snapshots: 3 } });
  assert.ok(okRes.report);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "http://127.0.0.1:8000/investigate");
  assert.equal(calls[0].method, "POST");
  assert.deepEqual(calls[0].body, {
    url: liveUrl,
    title: "Steel Kettle",
    current_price_paise: 99900,
    reference_price_paise: 149900,
    transparency
  });

  // Empty raw.price/raw.reference falls back to report prices/reference
  calls.length = 0;
  pageMeta = { url: liveUrl, title: "Steel Kettle", price: "", reference: "", hasPrivateInputs: false, transparency };
  await bundle.shield.investigate();
  assert.equal(calls[0].body.current_price_paise, 99900);
  assert.equal(calls[0].body.reference_price_paise, 149900);

  // Private checkout URL must be blocked without calling fetch
  calls.length = 0;
  activeUrl = "https://shop.example.in/checkout";
  const checkoutRes = await bundle.shield.investigate();
  assert.equal(checkoutRes.investigation, null);
  assert.match(checkoutRes.investigationError, /live public HTTPS/i);
  assert.equal(calls.length, 0);

  // Loopback demo URL must not call /investigate (scan() may still fetch /history?demo=true)
  calls.length = 0;
  activeUrl = "http://127.0.0.1:8080/offers.html?shop=bars";
  const loopbackRes = await bundle.shield.investigate();
  assert.equal(loopbackRes.investigation, null);
  assert.match(loopbackRes.investigationError, /live public HTTPS/i);
  assert.equal(calls.some((c) => c.url.includes("/investigate")), false);

  // Page with sensitive form inputs must skip /investigate
  calls.length = 0;
  activeUrl = liveUrl;
  pageMeta = { url: liveUrl, title: "Steel Kettle", price: "₹999", reference: "", hasPrivateInputs: true, transparency };
  const privateInputRes = await bundle.shield.investigate();
  assert.equal(privateInputRes.investigation, null);
  assert.match(privateInputRes.investigationError, /sensitive form fields/i);
  assert.equal(calls.length, 0);

  // Offline backend degrades cleanly with investigationError
  calls.length = 0;
  fetchMode = "offline";
  pageMeta = { url: liveUrl, title: "Steel Kettle", price: "₹999", reference: "₹1,499", hasPrivateInputs: false, transparency };
  const offlineRes = await bundle.shield.investigate();
  assert.equal(offlineRes.investigation, null);
  assert.ok(offlineRes.report);
  assert.match(offlineRes.investigationError, /Could not reach/i);
});

test("page_type product is accepted, masks screenshot like checkout, sends to /analyze, and adds honest limitation", async () => {
  const productPage = {
    page_type: "product",
    url: "https://shop.example.in/products/kettle",
    title: "Steel Kettle",
    time_ms: 1798436400000,
    timer_seconds: 0,
    timer_control: null,
    price: "₹1,299",
    displayed_total: null,
    total_control: null,
    controls: [
      { id: "c1", text: "Steel Kettle ₹1,299", kind: "text", font_px: 20, contrast: 14 },
      { id: "c2", text: "Add to Cart", kind: "button", font_px: 14, contrast: 12 },
      { id: "c3", text: "2-year Warranty Protection ₹299", kind: "checkbox", checked: true, font_px: 13, contrast: 10 }
    ],
    lines: [],
    private_regions: [
      { x: 10, y: 20, width: 200, height: 30, kind: "input", inputType: "text", label: "Pincode", toggleable: false },
      { x: 10, y: 80, width: 120, height: 16, kind: "text", label: "Email address", pattern: "email", toggleable: true }
    ],
    viewport: { width: 1000, height: 700 }
  };
  const sent = [];
  const { bundle, chrome } = bundleFor(productPage, async (url, init) => {
    sent.push(JSON.parse(init.body));
    return {
      ok: true,
      json: async () => ({
        findings: [
          { type: "basket_sneaking", control_id: "c3", quote: "2-year Warranty Protection ₹299", explanation: "Pre-selected warranty add-on." }
        ],
        timer: null,
        money: null,
        gemini: "used",
        used_screenshot: true
      })
    };
  });

  const snapshot = await bundle.pageReader.readSnapshot({});
  assert.equal(snapshot.stage, "PRODUCT");
  assert.equal((await bundle.pageReader.getContext()).stage, "PRODUCT");

  const preview = await bundle.privacyMasker.buildMaskedPreview({});
  assert.equal(preview.summary.imageDataUrl, "data:image/png;base64,MASKED2x1000");
  assert.equal(preview.fields.length, 2);
  assert.equal(preview.summary.keptVisible.length, 3);

  const result = await bundle.analyzerClient.analyze({ mode: "cloud-deep-scan" });
  assert.equal(chrome.calls.includes("capture"), true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].page_type, "product");
  assert.equal(sent[0].use_gemini, true);
  assert.equal(sent[0].price, "₹1,299");
  assert.equal(sent[0].displayed_total, null);
  assert.equal(sent[0].timer_seconds, 0);
  assert.deepEqual(sent[0].lines, []);
  assert.deepEqual(sent[0].controls, productPage.controls);
  assert.match(sent[0].screenshot, /^MASKED2x1000/);

  assert.equal(result.money, null);
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].type, "basket_sneaking");
  assert.equal(result.findings[0].assessment, "OBSERVED");
  assert.equal(result.findings[0].verification, "UNCERTAIN");
  assert.ok(result.limitations.includes("Product page check — checkout totals and shipping fees are checked on the checkout page."));
  assert.ok(result.checkedItems.includes("Product page wording and controls read"));

  // Local-only product scan also carries the honest limitation note and sends nothing.
  sent.length = 0;
  const localResult = await bundle.analyzerClient.analyze({ mode: "local-only" });
  assert.equal(sent.length, 0);
  assert.ok(localResult.limitations.includes("Product page check — checkout totals and shipping fees are checked on the checkout page."));
});
