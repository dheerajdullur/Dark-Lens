"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");

/* --------------------------------------------------------------------------
 * Minimal zero-dependency DOM shim for testing pure UI modules in Node
 * ------------------------------------------------------------------------ */
function createDomSandbox() {
  class FakeNode {
    constructor(nodeType) {
      this.nodeType = nodeType;
      this.parentNode = null;
      this.childNodes = [];
    }

    appendChild(child) {
      if (child.parentNode) {
        child.parentNode.removeChild(child);
      }
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }

    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx !== -1) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }

    replaceChildren(...nodes) {
      for (const child of this.childNodes) {
        child.parentNode = null;
      }
      this.childNodes = [];
      for (const node of nodes) {
        if (node !== null && node !== undefined && node !== false) {
          this.appendChild(node);
        }
      }
    }

    get textContent() {
      return this.childNodes.map((c) => c.textContent).join("");
    }

    set textContent(value) {
      this.replaceChildren(new FakeTextNode(String(value)));
    }
  }

  class FakeTextNode extends FakeNode {
    constructor(data) {
      super(3);
      this.data = String(data);
    }

    get textContent() {
      return this.data;
    }

    set textContent(value) {
      this.data = String(value);
    }
  }

  class FakeElement extends FakeNode {
    constructor(tagName, ns) {
      super(1);
      this.tagName = String(tagName).toUpperCase();
      this.namespaceURI = ns || null;
      this.attributes = new Map();
      this.style = {};
      this.dataset = {};
      this.listeners = new Map();
      this.className = "";
      this.href = "";
      this.download = "";
    }

    setAttribute(name, value) {
      const key = String(name);
      const val = String(value);
      this.attributes.set(key, val);
      if (key === "class") this.className = val;
    }

    getAttribute(name) {
      const key = String(name);
      if (key === "class") return this.className;
      return this.attributes.has(key) ? this.attributes.get(key) : null;
    }

    addEventListener(type, fn) {
      const key = String(type).toLowerCase();
      if (!this.listeners.has(key)) this.listeners.set(key, []);
      this.listeners.get(key).push(fn);
    }

    click() {
      const handlers = this.listeners.get("click") || [];
      for (const fn of handlers) {
        fn({ target: this, preventDefault() {} });
      }
      if (typeof onAnchorClick === "function" && this.tagName === "A") {
        onAnchorClick(this);
      }
    }

    get children() {
      return this.childNodes.filter((c) => c.nodeType === 1);
    }

    findAll(predicate, out = []) {
      for (const child of this.childNodes) {
        if (child.nodeType === 1) {
          if (predicate(child)) out.push(child);
          child.findAll(predicate, out);
        }
      }
      return out;
    }

    findButton(text) {
      return (
        this.findAll((el) => el.tagName === "BUTTON" && el.textContent === text)[0] || null
      );
    }
  }

  let onAnchorClick = null;
  const downloads = [];
  const revokedUrls = [];

  const body = new FakeElement("body");
  const document = {
    body,
    createElement(tag) {
      return new FakeElement(tag);
    },
    createElementNS(ns, tag) {
      return new FakeElement(tag, ns);
    },
    createTextNode(text) {
      return new FakeTextNode(text);
    },
  };

  onAnchorClick = (anchor) => {
    downloads.push({ href: anchor.href, download: anchor.download });
  };

  const blobs = new Map();
  let blobCounter = 0;

  class FakeBlob {
    constructor(parts, opts) {
      this.parts = parts;
      this.type = (opts && opts.type) || "";
      this.text = parts.map(String).join("");
    }
  }

  const FakeURL = {
    createObjectURL(blob) {
      blobCounter += 1;
      const id = `blob:darklens-test-${blobCounter}`;
      blobs.set(id, blob);
      return id;
    },
    revokeObjectURL(url) {
      revokedUrls.push(url);
    },
  };

  const timers = new Set();
  const intervals = new Set();

  const ctx = vm.createContext({
    console,
    Node: FakeNode,
    document,
    navigator: {},
    Blob: FakeBlob,
    URL: FakeURL,
    AbortController,
    Math,
    Number,
    String,
    Array,
    Object,
    Set,
    Map,
    Date,
    JSON,
    Promise,
    Error,
    TypeError,
    RegExp,
    setTimeout(fn, ms) {
      const id = setTimeout(() => {
        timers.delete(id);
        fn();
      }, ms);
      timers.add(id);
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
      clearTimeout(id);
    },
    setInterval(fn, ms) {
      const id = setInterval(fn, ms);
      intervals.add(id);
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
      clearInterval(id);
    },
  });
  ctx.window = ctx;
  ctx.globalThis = ctx;

  const SCRIPTS = [
    "services/types.js",
    "services/interfaces.js",
    "services/mock-data.js",
    "services/mock-adapters.js",
    "ui/i18n.js",
    "ui/components/helpers.js",
    "ui/components/exportReport.js",
    "ui/components/header.js",
    "ui/screens/start.js",
    "ui/screens/loading.js",
    "ui/screens/maskedPreview.js",
    "ui/screens/results.js",
    "ui/screens/beforeAfter.js",
    "ui/screens/nothingFound.js",
    "ui/screens/errors.js",
    "ui/components/screens.js",
    "ui/app.js",
  ];

  for (const rel of SCRIPTS) {
    const abs = path.join(ROOT, rel);
    const code = fs.readFileSync(abs, "utf8");
    vm.runInContext(code, ctx, { filename: rel });
  }

  function cleanup() {
    for (const id of timers) clearTimeout(id);
    for (const id of intervals) clearInterval(id);
    timers.clear();
    intervals.clear();
  }

  return { ctx, document, downloads, blobs, revokedUrls, cleanup };
}

/* Helper to build a minimal live (isMock: false) adapter bundle with overrides */
function createLiveAdapters(ctx, overrides) {
  const o = overrides || {};
  const base = {
    isMock: false,
    adapterLabel: "Live test adapter",
    pageReader: Object.assign(
      {
        async getContext() {
          return {
            isMock: false,
            siteLabel: "shop.example.in",
            pageTitle: "Checkout",
            stage: "CHECKOUT",
            currency: "INR",
            locale: "en-IN",
            document_id: "doc_1",
            revision: 1,
            offer_ref: "doc_1",
            scan_id: "scan_1",
          };
        },
        async readSnapshot() {
          return { scan_id: "scan_1", document_id: "doc_1", revision: 1 };
        },
        getLoadingSteps(mode) {
          return {
            heading: mode === "cloud" ? "Checking the page" : "Reading locally",
            subtext: "Test subtext",
            steps: [{ id: "s1", label: "Step 1", detail: "Detail 1" }],
          };
        },
      },
      o.pageReader,
    ),
    privacyMasker: Object.assign(
      {
        async buildMaskedPreview() {
          return {
            summary: {
              scan_id: "scan_1",
              imageDataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
              pageType: "checkout",
              cropMeta: "Visible page",
              allowlistedControls: 3,
              excludedInputs: 2,
              apiDisclosure: "Test disclosure",
              keptVisible: ["Item ₹999"],
            },
            fields: [],
          };
        },
        applyOptionalMasks(fields) {
          return fields;
        },
      },
      o.privacyMasker,
    ),
    analyzerClient: Object.assign(
      {
        async analyze() {
          return {
            schema_version: "1.0",
            scan_id: "scan_1",
            document_id: "doc_1",
            revision: 1,
            offer_ref: "doc_1",
            mode: "cloud-deep-scan",
            model_label: "",
            siteLabel: "shop.example.in",
            pageTitle: "One-Time Checkout",
            coverage: ["visible_dom", "totals_in_paise"],
            limitations: ["Embedded frames skipped"],
            deadline_assessment: "INSUFFICIENT",
            money: {
              status: "verified",
              currency: "INR",
              due_now_paise: 135000,
              estimated_without_extra_paise: 130000,
              estimated_reduction_paise: 5000,
              observed_reduction_paise: null,
              coupled_discount_delta_paise: null,
              remaining_fee_paise: 5000,
              renewal_with_extra: { amount_paise: 0, period: "year" },
              renewal_without_extra: null,
            },
            findings: [
              {
                id: "f1",
                type: "basket_sneaking",
                title: "Optional gift wrap is ticked",
                summary: "Gift wrap adds ₹50 today.",
                categories: ["selected_recurring_extra"],
                control_id: "c3",
                evidence_ids: ["c3", "c4"],
                counterevidence_ids: [],
                observed_quote: "Gift wrapping, ₹50",
                assessment: "OBSERVED",
                verification: "VERIFIED",
                impact: "high",
                missing: [],
                action_label: "Highlight control",
                message_key: null,
              },
            ],
          };
        },
        async getEmptyResult() {
          return {
            schema_version: "1.0",
            scan_id: "scan_1",
            siteLabel: "shop.example.in",
            pageTitle: "Clean Checkout",
            checkedItems: ["Lines add up"],
            notCovered: ["Frames"],
            money: null,
            findings: [],
            limitations: ["No issues found."],
          };
        },
        async getErrorSample(kind) {
          return {
            kind: kind || "network",
            code: kind === "permission" ? "TAB_ACCESS_DENIED" : "BACKEND_TIMEOUT_8S",
            title: "Could not reach the checking service",
            message: "The backend did not respond in time.",
            privacyNote: "Nothing was saved.",
            primaryLabel: "Use Local-Only Mode",
            secondaryLabel: "Retry Deep Scan",
            canUseLocalFallback: kind === "network",
            meta: { scan_id: "scan_1", revision: 1, detail: "Simulated failure" },
          };
        },
      },
      o.analyzerClient,
    ),
    comparisonProvider: Object.assign(
      {
        async getCheckoutRecheck() {
          return {
            id: "recheck",
            label: "Checkout total recheck",
            badge: "VERIFIED CHANGE",
            userAction: "Total dropped by ₹50.",
            before: {
              label: "Before",
              total_paise: 135000,
              lines: [
                { label: "Book set", amount_paise: 125000, state: "kept" },
                { label: "Courier", amount_paise: 5000, state: "kept" },
                { label: "Gift wrap", amount_paise: 5000, state: "removed" },
              ],
              renewal_paise: 0,
            },
            after: {
              label: "After",
              total_paise: 130000,
              lines: [
                { label: "Book set", amount_paise: 125000, state: "kept" },
                { label: "Courier", amount_paise: 5000, state: "kept" },
              ],
              renewal_paise: 0,
            },
            predicted_reduction_paise: 5000,
            observed_reduction_paise: 5000,
            coupled_discount_delta_paise: 0,
            three_year_note: "The saving matches the estimate.",
            caveat: "Observed before payment.",
          };
        },
        async getRedactionDiff() {
          return {
            beforeLabel: "On page",
            afterLabel: "Masked",
            rows: [{ field: "Email", before: "(typed)", after: "[EXCLUDED_INPUT]", changed: true }],
          };
        },
      },
      o.comparisonProvider,
    ),
  };

  return ctx.DarkLensInterfaces.assertAdapterContract(base);
}

/* --------------------------------------------------------------------------
 * 1. helpers.js tests
 * ------------------------------------------------------------------------ */
test("helpers.js: formatINR handles positive, zero, negative, paise, Indian grouping, and invalid inputs", () => {
  const { ctx, cleanup } = createDomSandbox();
  try {
    const { formatINR } = ctx.DarkLensHelpers;
    assert.equal(formatINR(144700), "₹1,447");
    assert.equal(formatINR(0), "₹0");
    assert.equal(formatINR(-5100), "−₹51");
    assert.equal(formatINR(399920), "₹3,999.20");
    assert.equal(formatINR(105), "₹1.05");
    assert.equal(formatINR(12345600), "₹1,23,456");
    assert.equal(formatINR(1000000000), "₹1,00,00,000");
    assert.equal(formatINR(null), "—");
    assert.equal(formatINR(undefined), "—");
    assert.equal(formatINR(Number.NaN), "—");
  } finally {
    cleanup();
  }
});

test("helpers.js: assessmentBadge maps all epistemic values and unknown fallback", () => {
  const { ctx, cleanup } = createDomSandbox();
  try {
    const { assessmentBadge } = ctx.DarkLensHelpers;
    const { ASSESSMENT } = ctx.DarkLensTypes;
    assert.deepEqual(
      { ...assessmentBadge(ASSESSMENT.OBSERVED) },
      { cls: "dl-badge-warn", icon: "●", label: "Observed" },
    );
    assert.deepEqual(
      { ...assessmentBadge(ASSESSMENT.SUSPECTED) },
      { cls: "dl-badge-warn", icon: "▲", label: "Suspected" },
    );
    assert.deepEqual(
      { ...assessmentBadge(ASSESSMENT.CONTRADICTED) },
      { cls: "dl-badge-danger", icon: "✕", label: "Contradicted" },
    );
    assert.deepEqual(
      { ...assessmentBadge(ASSESSMENT.CONSISTENT) },
      { cls: "dl-badge-ok", icon: "✓", label: "Consistent" },
    );
    assert.deepEqual(
      { ...assessmentBadge(ASSESSMENT.INSUFFICIENT) },
      { cls: "dl-badge-neutral", icon: "?", label: "Insufficient" },
    );
    assert.equal(assessmentBadge("UNKNOWN").label, "Insufficient");
  } finally {
    cleanup();
  }
});

test("helpers.js: el() safely escapes XSS payloads via textContent and wires events", () => {
  const { ctx, cleanup } = createDomSandbox();
  try {
    const { el, renderFlowBar } = ctx.DarkLensHelpers;
    const payload = '<img src=x onerror="alert(1)"><script>evil()</script>';
    let clicked = 0;
    const node = el(
      "button",
      {
        type: "button",
        className: "dl-btn",
        text: payload,
        dataset: { testId: "safe" },
        onclick: () => {
          clicked += 1;
        },
      },
      null,
    );
    assert.equal(node.children.length, 0, "HTML string must stay a literal text node");
    assert.equal(node.textContent, payload);
    assert.equal(node.dataset.testId, "safe");
    node.click();
    assert.equal(clicked, 1);

    const bar = renderFlowBar(2);
    assert.equal(bar.tagName, "NAV");
    assert.equal(ctx.DarkLensScreens.renderFlowBar, renderFlowBar);
  } finally {
    cleanup();
  }
});

/* --------------------------------------------------------------------------
 * 2. exportReport.js tests
 * ------------------------------------------------------------------------ */
test("exportReport.js: buildReport emits full schema, formats INR, excludes raw PII, and escapes HTML", () => {
  const { ctx, downloads, blobs, cleanup } = createDomSandbox();
  try {
    const { buildReport, toPrintableHtml, downloadJson, downloadHtml } = ctx.DarkLensExport;
    const validPng =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const state = {
      context: {
        siteLabel: 'shop.example.in"><script>alert(1)</script>',
        pageTitle: "Checkout <script>evil()</script>",
        scan_id: "scan_99",
      },
      preview: {
        summary: { imageDataUrl: validPng },
        fields: [
          {
            id: "f_name",
            label: "Full name",
            rawSample: "Aarav Sharma",
            maskedToken: "[REDACTED_NAME]",
            enabled: true,
          },
          {
            id: "f_phone",
            label: "Phone",
            rawSample: "+91 98480 12345",
            maskedToken: "[REDACTED_PHONE]",
            enabled: true,
          },
          {
            id: "f_email",
            label: "Email",
            rawSample: "aarav.sharma@example.in",
            maskedToken: "[REDACTED_EMAIL]",
            enabled: true,
          },
          {
            id: "f_card",
            label: "Card",
            rawSample: "4532 1234 5678 9010",
            maskedToken: "[EXCLUDED_INPUT]",
            enabled: true,
          },
        ],
      },
      redactionDiff: {
        rows: [
          {
            field: "Secret",
            before: "SUPER_SECRET_RAW_INPUT_VALUE",
            after: "[EXCLUDED_INPUT]",
            changed: true,
          },
        ],
      },
      results: {
        schema_version: "1.0",
        scan_id: "scan_99",
        mode: "cloud-deep-scan",
        model_label: "Gemini (gemini-helium)",
        coverage: ["visible_dom", "totals_in_paise"],
        limitations: ["Cross-origin iframe skipped"],
        deadline_assessment: "INSUFFICIENT",
        money: {
          currency: "INR",
          due_now_paise: 144700,
          estimated_without_extra_paise: 104800,
          estimated_reduction_paise: 39900,
          observed_reduction_paise: null,
          coupled_discount_delta_paise: null,
          remaining_fee_paise: 4900,
          renewal_with_extra: { amount_paise: 139800, period: "year" },
          renewal_without_extra: { amount_paise: 0, period: "year" },
        },
        findings: [
          {
            type: "basket_sneaking",
            title: "Preselected extra <img src=x onerror=alert(1)>",
            summary: "Adds ₹399 today.",
            observed_quote: 'Protect+ "₹399/yr" <script>x</script>',
            control_id: "c3",
            evidence_ids: ["c3", "c4"],
            assessment: "OBSERVED",
            verification: "VERIFIED",
          },
        ],
      },
      comparison: {
        badge: "VERIFIED CHANGE",
        userAction: "Unticked Protect+.",
        before: {
          total_paise: 144700,
          lines: [{ label: "Plan", amount_paise: 99900, state: "kept" }],
          renewal_paise: 139800,
        },
        after: {
          total_paise: 104800,
          lines: [{ label: "Plan", amount_paise: 99900, state: "kept" }],
          renewal_paise: 99900,
        },
        predicted_reduction_paise: 39900,
        observed_reduction_paise: 34800,
        coupled_discount_delta_paise: -5100,
        caveat: "Observed before payment.",
      },
    };

    const report = buildReport(state);
    assert.equal(report.schema_version, "1.0");
    assert.equal(report.tool, "DarkLens");
    assert.ok(Date.parse(report.exported_at) > 0);
    assert.equal(report.scan_id, "scan_99");
    assert.equal(report.money.due_now_paise, 144700);
    assert.equal(report.money.due_now_formatted, "₹1,447");
    assert.equal(report.money.estimated_without_extra_formatted, "₹1,048");
    assert.equal(report.money.renewal_with_extra.formatted, "₹1,398");
    assert.equal(report.money.renewal_without_extra, null, "zero renewal omitted");
    assert.equal(report.findings.length, 1);
    assert.equal(report.findings[0].control_id, "c3");
    assert.equal(report.comparison.observed_reduction_formatted, "₹348");
    assert.equal(report.comparison.coupled_discount_delta_formatted, "−₹51");
    assert.equal(report.masked_screenshot_data_url, validPng);
    assert.equal(report.disclaimer, "Observed browser evidence only. Not a legal judgement.");

    const jsonStr = JSON.stringify(report);
    const html = toPrintableHtml(report);
    for (const secret of [
      "Aarav Sharma",
      "98480 12345",
      "aarav.sharma@example.in",
      "4532 1234 5678 9010",
      "SUPER_SECRET_RAW_INPUT_VALUE",
    ]) {
      assert.equal(jsonStr.includes(secret), false, `JSON must never leak ${secret}`);
      assert.equal(html.includes(secret), false, `HTML must never leak ${secret}`);
    }

    // Strict HTML escaping check
    assert.equal(html.includes("<script>"), false, "raw <script> must be escaped");
    assert.equal(html.includes("<img src=x"), false, "raw XSS <img> must be escaped");
    assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
    assert.ok(html.includes("Observed browser evidence only. Not a legal judgement."));

    // Unsafe screenshot URL rejected
    const badShotReport = buildReport({
      preview: { summary: { imageDataUrl: "javascript:alert(1)" } },
    });
    assert.equal(badShotReport.masked_screenshot_data_url, null);

    // Download helpers create valid JSON/HTML Blobs
    downloadJson(state);
    downloadHtml(state);
    assert.equal(downloads.length, 2);
    assert.match(downloads[0].download, /\.json$/);
    assert.match(downloads[1].download, /\.html$/);
    assert.equal(JSON.parse(blobs.get(downloads[0].href).text).tool, "DarkLens");
    assert.match(blobs.get(downloads[1].href).text, /^<!doctype html>/i);
  } finally {
    cleanup();
  }
});

/* --------------------------------------------------------------------------
 * 3. Live vs Mock UI gating tests (start, errors, header)
 * ------------------------------------------------------------------------ */
test("live mode (isMock: false) hides error switcher, hides preview clean button, and wires settings gear", async () => {
  const { ctx, document, cleanup } = createDomSandbox();
  try {
    const mountEl = document.createElement("div");
    let optionsOpened = 0;
    const controller = ctx.DarkLensApp.createController({
      mountEl,
      adapters: createLiveAdapters(ctx),
      onOpenOptions: () => {
        optionsOpened += 1;
      },
    });
    await controller.init();

    // Start screen checks
    assert.ok(mountEl.findButton("Review this offer"), "Review this offer CTA shown");
    assert.equal(mountEl.findButton("Preview clean store state"), null, "mock clean preview hidden in live mode");
    assert.equal(mountEl.findButton("View last clean page"), null, "clean page shortcut hidden in live mode");

    // Header gear icon shown in live mode when onOpenOptions is passed; no language switch
    const gearBtn = mountEl.findAll(
      (n) => n.tagName === "BUTTON" && n.getAttribute("aria-label") === "Backend settings",
    )[0];
    assert.ok(gearBtn, "settings gear button rendered in live mode");
    gearBtn.click();
    assert.equal(optionsOpened, 1);
    assert.equal(mountEl.findButton("EN"), null, "language switch hidden in live mode");

    // Errors screen must NOT render the 3-button dev error switcher in live mode
    await controller.actions.openError("network");
    assert.equal(mountEl.findButton("Permission"), null, "Permission tab hidden in live mode");
    assert.equal(mountEl.findButton("Network"), null, "Network tab hidden in live mode");
    assert.equal(mountEl.findButton("Unexpected"), null, "Unexpected tab hidden in live mode");
    assert.ok(mountEl.textContent.includes("Could not reach the checking service"));

    // Invalid screen name like "renderFlowBar" falls back safely to start
    await controller.actions.goToScreen("renderFlowBar");
    assert.equal(controller.getPublicState().screen, "start");

    // Live mode WITHOUT onOpenOptions hides the settings gear button
    const mountNoOpts = document.createElement("div");
    const ctrlNoOpts = ctx.DarkLensApp.createController({
      mountEl: mountNoOpts,
      adapters: createLiveAdapters(ctx),
    });
    await ctrlNoOpts.init();
    assert.equal(
      mountNoOpts.findAll(
        (n) => n.tagName === "BUTTON" && n.getAttribute("aria-label") === "Backend settings",
      ).length,
      0,
      "settings gear hidden when onOpenOptions is not wired",
    );
  } finally {
    cleanup();
  }
});

test("mock mode (isMock: true) shows error switcher, clean store button, and hides settings gear", async () => {
  const { ctx, document, cleanup } = createDomSandbox();
  try {
    const mountEl = document.createElement("div");
    const controller = ctx.DarkLensApp.createController({
      mountEl,
      adapters: ctx.DarkLensMockAdapters.createMockAdapters(),
      onOpenOptions: () => {},
    });
    await controller.init();

    assert.ok(mountEl.findButton("Preview clean store state"), "mock start shows clean preview CTA");
    assert.ok(mountEl.findButton("EN"), "mock header shows language switch");
    assert.equal(
      mountEl.findAll(
        (n) => n.tagName === "BUTTON" && n.getAttribute("aria-label") === "Backend settings",
      ).length,
      0,
      "settings gear never shown in mock preview",
    );

    await controller.actions.openError("permission");
    assert.ok(mountEl.findButton("Permission"), "Permission tab shown in mock mode");
    assert.ok(mountEl.findButton("Network"), "Network tab shown in mock mode");
    assert.ok(mountEl.findButton("Unexpected"), "Unexpected tab shown in mock mode");
  } finally {
    cleanup();
  }
});

/* --------------------------------------------------------------------------
 * 4. One-time purchase never renders "₹0/yr" + JSON & Printable HTML Export wiring
 * ------------------------------------------------------------------------ */
test("one-time purchase never renders ₹0/yr on results or before-after, and Export JSON + Printable HTML work on both", async () => {
  const { ctx, document, downloads, blobs, cleanup } = createDomSandbox();
  try {
    const mountEl = document.createElement("div");
    const controller = ctx.DarkLensApp.createController({
      mountEl,
      adapters: createLiveAdapters(ctx),
    });
    await controller.init();

    // Results screen (one-time purchase: renewal_with_extra.amount_paise = 0, renewal_without_extra = null)
    await controller.actions.approveDeepScan();
    assert.equal(controller.getPublicState().screen, "results");
    assert.equal(mountEl.textContent.includes("₹0/yr"), false, "results must never show ₹0/yr");
    assert.equal(mountEl.textContent.includes("mock"), false, "live results must never show mock");
    assert.ok(mountEl.textContent.includes("One-time purchase"));

    // Preserve exact E2E button labels on results screen
    assert.ok(mountEl.findButton("Compare Before & After"), "Compare Before & After CTA preserved");
    assert.ok(mountEl.findButton("Rescan page"), "Rescan page CTA preserved");
    assert.ok(mountEl.findButton("Back to Start"), "Back to Start CTA preserved");

    const jsonBtnResults = mountEl.findButton("Export JSON");
    const htmlBtnResults = mountEl.findButton("Printable HTML");
    assert.ok(jsonBtnResults, "Export JSON button present on results screen");
    assert.ok(htmlBtnResults, "Printable HTML button present on results screen");

    jsonBtnResults.click();
    assert.equal(downloads.length, 1);
    assert.match(downloads[0].download, /\.json$/);
    assert.ok(mountEl.textContent.includes("Saved redacted JSON evidence report"));
    assert.equal(JSON.parse(blobs.get(downloads[0].href).text).tool, "DarkLens");

    htmlBtnResults.click();
    assert.equal(downloads.length, 2);
    assert.match(downloads[1].download, /\.html$/);
    assert.ok(mountEl.textContent.includes("Saved printable HTML evidence report"));
    assert.match(blobs.get(downloads[1].href).text, /^<!doctype html>/i);

    // Before & After screen — checkout mode (before.renewal_paise = 0, after.renewal_paise = 0)
    await controller.actions.openBeforeAfter("checkout", "standard");
    assert.equal(controller.getPublicState().screen, "before-after");
    assert.equal(mountEl.textContent.includes("₹0/yr"), false, "before-after must never show ₹0/yr");
    assert.ok(mountEl.textContent.includes("One-time purchase"));
    assert.ok(mountEl.findButton("Back to Results"), "Back to Results CTA preserved");
    assert.ok(mountEl.findButton("Rescan page"), "Rescan page CTA preserved on before-after");

    const jsonBtnCompare = mountEl.findButton("Export JSON");
    const htmlBtnCompare = mountEl.findButton("Printable HTML");
    assert.ok(jsonBtnCompare, "Export JSON button present on before-after checkout view");
    assert.ok(htmlBtnCompare, "Printable HTML button present on before-after checkout view");

    jsonBtnCompare.click();
    assert.equal(downloads.length, 3);
    assert.match(downloads[2].download, /\.json$/);
    assert.ok(mountEl.textContent.includes("Saved redacted JSON evidence report"));

    htmlBtnCompare.click();
    assert.equal(downloads.length, 4);
    assert.match(downloads[3].download, /\.html$/);
    assert.ok(mountEl.textContent.includes("Saved printable HTML evidence report"));

    // Before & After screen — redaction mode also wires both export buttons
    controller.actions.setCompareState({ compareMode: "redaction" });
    const jsonBtnRedaction = mountEl.findButton("Export JSON");
    const htmlBtnRedaction = mountEl.findButton("Printable HTML");
    assert.ok(jsonBtnRedaction, "Export JSON button present on before-after redaction view");
    assert.ok(htmlBtnRedaction, "Printable HTML button present on before-after redaction view");
    assert.ok(mountEl.findButton("Back to Start"), "Back to Start CTA preserved on redaction view");

    jsonBtnRedaction.click();
    htmlBtnRedaction.click();
    assert.equal(downloads.length, 6);
    assert.match(downloads[4].download, /\.json$/);
    assert.match(downloads[5].download, /\.html$/);
  } finally {
    cleanup();
  }
});

/* --------------------------------------------------------------------------
 * 5. openBeforeAfter() catches errors cleanly (no unhandled rejection)
 * ------------------------------------------------------------------------ */
test("openBeforeAfter() catches adapter rejection and transitions cleanly to errors screen", async () => {
  const { ctx, document, cleanup } = createDomSandbox();
  try {
    const mountEl = document.createElement("div");
    const adapters = createLiveAdapters(ctx, {
      comparisonProvider: {
        async getCheckoutRecheck() {
          throw Object.assign(new Error("Backend offline"), { kind: "network" });
        },
      },
    });
    const controller = ctx.DarkLensApp.createController({ mountEl, adapters });
    await controller.init();

    // Must resolve without throwing an unhandled rejection
    await controller.actions.openBeforeAfter("checkout", "standard");
    assert.equal(controller.getPublicState().screen, "errors");
    assert.equal(controller.getPublicState().errorKind, "network");
    assert.ok(mountEl.textContent.includes("Could not reach the checking service"));
  } finally {
    cleanup();
  }
});

/* --------------------------------------------------------------------------
 * 6. cancelActiveTask() aborts in-flight scan and returns to start
 * ------------------------------------------------------------------------ */
test("cancelActiveTask() aborts in-flight scan signal and returns cleanly to start screen", async () => {
  const { ctx, document, cleanup } = createDomSandbox();
  try {
    const mountEl = document.createElement("div");
    let capturedSignal = null;
    const adapters = createLiveAdapters(ctx, {
      pageReader: {
        readSnapshot({ signal }) {
          capturedSignal = signal;
          return new Promise((_resolve, reject) => {
            signal.addEventListener("abort", () => {
              reject(Object.assign(new Error("Cancelled"), { name: "AbortError" }));
            });
          });
        },
      },
    });
    const controller = ctx.DarkLensApp.createController({ mountEl, adapters });
    await controller.init();

    const pendingScan = controller.actions.startLocalScan();
    assert.equal(controller.getPublicState().screen, "loading");
    assert.ok(capturedSignal, "AbortSignal passed to pageReader.readSnapshot");
    assert.equal(capturedSignal.aborted, false);

    controller.actions.cancelActiveTask();
    await pendingScan;

    assert.equal(capturedSignal.aborted, true, "AbortSignal was aborted on cancel");
    assert.equal(controller.getPublicState().screen, "start");
    assert.ok(mountEl.textContent.includes("Scan cancelled"));
  } finally {
    cleanup();
  }
});

/* --------------------------------------------------------------------------
 * 7. Production extension/sidepanel.html hygiene & icons verification
 * ------------------------------------------------------------------------ */
test("extension/sidepanel.html ships zero mock/dev code and loads all modular screens", () => {
  const html = fs.readFileSync(path.join(ROOT, "extension", "sidepanel.html"), "utf8");
  for (const forbidden of ["mock-data.js", "mock-adapters.js", "dev-harness.js", "preview-harness.css"]) {
    assert.equal(html.includes(forbidden), false, `sidepanel.html must not load ${forbidden}`);
  }
  for (const required of [
    "../ui/components/exportReport.js",
    "../ui/screens/start.js",
    "../ui/screens/loading.js",
    "../ui/screens/maskedPreview.js",
    "../ui/screens/results.js",
    "../ui/screens/beforeAfter.js",
    "../ui/screens/nothingFound.js",
    "../ui/screens/errors.js",
    "../ui/components/screens.js",
  ]) {
    assert.ok(html.includes(required), `sidepanel.html must load ${required}`);
  }
});

test("init() and goToScreen() catch adapter failures and transition cleanly to errors", async () => {
  const { ctx, document, cleanup } = createDomSandbox();
  try {
    const mountEl = document.createElement("div");
    let failContext = true;
    const adapters = createLiveAdapters(ctx, {
      pageReader: {
        async getContext() {
          if (failContext) {
            throw Object.assign(new Error("Tab closed"), { kind: "permission" });
          }
          return {
            isMock: false,
            siteLabel: "shop.example.in",
            pageTitle: "Checkout",
            stage: "CHECKOUT",
            revision: 1,
          };
        },
      },
    });
    const controller = ctx.DarkLensApp.createController({ mountEl, adapters });
    await controller.init();
    assert.equal(controller.getPublicState().screen, "errors");
    assert.equal(controller.getPublicState().errorKind, "permission");

    // goToScreen("start") failing also transitions cleanly to errors
    await controller.actions.goToScreen("start");
    assert.equal(controller.getPublicState().screen, "errors");

    // Once healthy, goToScreen("start") recovers cleanly
    failContext = false;
    await controller.actions.goToScreen("start");
    assert.equal(controller.getPublicState().screen, "start");
  } finally {
    cleanup();
  }
});

test("ui/styles/panel.css imports resolve cleanly to modular layout.css and screens.css on disk", () => {
  const stylesDir = path.join(ROOT, "ui", "styles");
  const panelCss = fs.readFileSync(path.join(stylesDir, "panel.css"), "utf8");
  const imports = [...panelCss.matchAll(/@import\s+url\(["']([^"']+)["']\)\s*;/g)].map((m) => m[1]);
  assert.deepEqual(imports, ["./layout.css", "./screens.css"]);

  for (const rel of imports) {
    const abs = path.resolve(stylesDir, rel);
    assert.ok(fs.existsSync(abs), `panel.css import exists on disk: ${rel}`);
    assert.ok(fs.readFileSync(abs, "utf8").trim().length > 200, `${rel} is non-empty`);
  }

  const layoutCss = fs.readFileSync(path.join(stylesDir, "layout.css"), "utf8");
  const screensCss = fs.readFileSync(path.join(stylesDir, "screens.css"), "utf8");
  for (const sel of [".dl-panel", ".dl-header", ".dl-actions-row", ".dl-toast", ".dl-checklist", ".dl-segmented"]) {
    assert.ok(layoutCss.includes(sel), `layout.css defines ${sel}`);
  }
  for (const sel of [
    ".dl-progress-track",
    ".dl-crop-frame",
    ".dl-money-grid",
    ".dl-finding",
    ".dl-compare-split",
    ".dl-state-hero",
    "@media (max-width: 340px)",
  ]) {
    assert.ok(screensCss.includes(sel), `screens.css defines ${sel}`);
  }
});

test("demo-sandbox.html loads demo-sandbox-engine.js before boot, and boot injects modular core scripts + file:// guard", () => {
  const html = fs.readFileSync(path.join(ROOT, "demo-sandbox.html"), "utf8");
  const engineJs = fs.readFileSync(path.join(ROOT, "demo-sandbox-engine.js"), "utf8");
  const bootJs = fs.readFileSync(path.join(ROOT, "demo-sandbox-boot.js"), "utf8");

  const engineIdx = html.indexOf("./demo-sandbox-engine.js");
  const bootIdx = html.indexOf("./demo-sandbox-boot.js");
  assert.ok(engineIdx !== -1, "demo-sandbox.html loads demo-sandbox-engine.js");
  assert.ok(bootIdx !== -1, "demo-sandbox.html loads demo-sandbox-boot.js");
  assert.ok(engineIdx < bootIdx, "demo-sandbox-engine.js loads right before demo-sandbox-boot.js");
  assert.ok(html.includes("./ui/components/exportReport.js"));

  for (const shop of [
    "demo/checkout.html",
    "demo/checkout-bundle.html",
    "demo/checkout-honest.html",
    "demo/sale-a.html",
    "demo/sale-b.html",
  ]) {
    assert.ok(bootJs.includes(shop), `demo-sandbox-boot.js includes ${shop}`);
  }

  // Modular core scripts injected in exact dependency order
  const orderedCore = [
    "./extension/core/parse.js",
    "./extension/core/domWalk.js",
    "./extension/core/piiRegions.js",
    "./extension/core/highlight.js",
    "./extension/core/extract.js",
  ];
  let lastPos = -1;
  for (const scriptRef of orderedCore) {
    const pos = bootJs.indexOf(scriptRef);
    assert.ok(pos > lastPos, `demo-sandbox-boot.js injects ${scriptRef} in order`);
    lastPos = pos;
  }

  // Immediate file:// protocol guard
  assert.ok(bootJs.includes('window.location.protocol === "file:"'), "boot checks file:// protocol");
  assert.ok(
    bootJs.includes("Run npm run preview (or python -m http.server 8081)"),
    "boot explains HTTP preview command for file://",
  );

  assert.equal(engineJs.includes("innerHTML"), false, "demo-sandbox-engine.js must not use innerHTML");
  assert.equal(bootJs.includes("innerHTML"), false, "demo-sandbox-boot.js must not use innerHTML");
  assert.doesNotThrow(() => new vm.Script(engineJs, { filename: "demo-sandbox-engine.js" }));
  assert.doesNotThrow(() => new vm.Script(bootJs, { filename: "demo-sandbox-boot.js" }));
});

test("demo-sandbox-engine.js: checkMoneyLive handles standard checkouts, intro rates, unticked extras, and mismatches", () => {
  const ctx = vm.createContext({
    console,
    Math,
    Number,
    String,
    Array,
    Object,
    Set,
    Map,
    RegExp,
  });
  ctx.window = ctx;
  ctx.globalThis = ctx;
  for (const rel of ["services/types.js", "extension/core/parse.js", "extension/core/verify.js", "demo-sandbox-engine.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, rel), "utf8"), ctx, { filename: rel });
  }
  const Engine = ctx.DarkLensSandboxEngine;

  // Standard checkout with ticked optional extra and one-time fee
  const standard = Engine.checkMoneyLive({
    page_type: "checkout",
    displayed_total: "₹1,447",
    controls: [
      { id: "c1", kind: "text", text: "Annual membership ₹999" },
      { id: "c2", kind: "text", text: "Processing fee ₹49" },
      { id: "c3", kind: "checkbox", checked: true, text: "Protect+ ₹399/yr" },
    ],
    lines: [
      { label: "Annual membership", amount: "₹999", period: "yearly", optional: false, control_id: "c1" },
      { label: "Processing fee", amount: "₹49", period: "once", optional: false, control_id: "c2" },
      { label: "Protect+", amount: "₹399", period: "yearly", optional: true, control_id: "c3" },
    ],
  });
  assert.equal(standard.status, "verified");
  assert.equal(standard.due_now_paise, 144700);
  assert.equal(standard.estimated_without_extra_paise, 104800);
  assert.equal(standard.estimated_reduction_paise, 39900);
  assert.equal(standard.remaining_fee_paise, 4900);
  assert.equal(standard.renewal_with_extra.amount_paise, 139800);
  assert.equal(standard.renewal_without_extra.amount_paise, 99900);

  // Intro monthly rate: Year 1 = ₹99 + 11 × ₹799 = ₹8,888; ongoing annual = 12 × ₹799 = ₹9,588/yr
  const introSingle = Engine.checkMoneyLive({
    page_type: "checkout",
    displayed_total: "₹99",
    controls: [{ id: "c1", kind: "text", text: "Pro ₹99 first month then ₹799/mo" }],
    lines: [
      {
        label: "Pro monthly",
        amount: "₹799",
        period: "monthly",
        optional: false,
        control_id: "c1",
        intro_amount: "₹99",
        intro_months: 1,
        intro_is_total: false,
      },
    ],
  });
  assert.equal(introSingle.status, "verified");
  assert.equal(introSingle.due_now_paise, 9900);
  assert.equal(introSingle.first_year_with_extra.amount_paise, 888800);
  assert.equal(introSingle.renewal_with_extra.amount_paise, 958800);

  // Intro multi-month total: Year 1 = ₹199 + 9 × ₹500 = ₹4,699; ongoing annual = 12 × ₹500 = ₹6,000/yr
  const introBundle = Engine.checkMoneyLive({
    page_type: "checkout",
    displayed_total: "₹199",
    controls: [{ id: "c1", kind: "text", text: "Intro ₹199 for 3 months then ₹500/mo" }],
    lines: [
      {
        label: "Streaming monthly",
        amount: "₹500",
        period: "monthly",
        optional: false,
        control_id: "c1",
        intro_amount: "₹199",
        intro_months: 3,
        intro_is_total: true,
      },
    ],
  });
  assert.equal(introBundle.status, "verified");
  assert.equal(introBundle.due_now_paise, 19900);
  assert.equal(introBundle.first_year_with_extra.amount_paise, 469900);
  assert.equal(introBundle.renewal_with_extra.amount_paise, 600000);

  // Mismatched total returns uncertain
  const mismatch = Engine.checkMoneyLive({
    page_type: "checkout",
    displayed_total: "₹1,500",
    controls: [{ id: "c1", kind: "text", text: "Plan ₹999" }],
    lines: [{ label: "Plan", amount: "₹999", period: "once", optional: false, control_id: "c1" }],
  });
  assert.equal(mismatch.status, "uncertain");
});

test("demo-sandbox-engine.js: checkTimerLive handles has_timer:false, post-expiry price drop, shifts, and contradictions", () => {
  const ctx = vm.createContext({
    console,
    Math,
    Number,
    String,
    Array,
    Object,
    Set,
    Map,
    RegExp,
  });
  ctx.window = ctx;
  ctx.globalThis = ctx;
  for (const rel of ["services/types.js", "extension/core/parse.js", "extension/core/verify.js", "demo-sandbox-engine.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, rel), "utf8"), ctx, { filename: rel });
  }
  const Engine = ctx.DarkLensSandboxEngine;
  const T0 = 1_700_000_000_000;

  // No timer observed previously -> not_enough_yet
  const noPrevTimer = Engine.checkTimerLive(
    { time_ms: T0 + 120_000, timer_seconds: 0, price: "₹499", tab_hidden: false },
    { time_ms: T0, timer_seconds: null, has_timer: false, price: "₹499", tab_hidden: false },
  );
  assert.equal(noPrevTimer.verdict, "not_enough_yet");

  // Consistent deadline (end time holds across reload)
  const consistent = Engine.checkTimerLive(
    { time_ms: T0 + 360_000, timer_seconds: 540, price: "₹499", tab_hidden: false },
    { time_ms: T0, timer_seconds: 900, has_timer: true, price: "₹499", tab_hidden: false },
  );
  assert.equal(consistent.verdict, "consistent");

  // Resetting timer (+6 min shift) -> suspicious
  const shifted = Engine.checkTimerLive(
    { time_ms: T0 + 360_000, timer_seconds: 900, price: "₹499", tab_hidden: false },
    { time_ms: T0, timer_seconds: 900, has_timer: true, price: "₹499", tab_hidden: false },
  );
  assert.equal(shifted.verdict, "suspicious");

  // Past deadline + grace window, same price -> contradicted
  const contradicted = Engine.checkTimerLive(
    { time_ms: T0 + 930_000, timer_seconds: 0, price: "₹499", tab_hidden: false },
    { time_ms: T0, timer_seconds: 900, has_timer: true, price: "₹499", tab_hidden: false },
  );
  assert.equal(contradicted.verdict, "contradicted");

  // Past deadline + grace window, price dropped -> suspicious
  const dropped = Engine.checkTimerLive(
    { time_ms: T0 + 930_000, timer_seconds: 0, price: "₹399", tab_hidden: false },
    { time_ms: T0, timer_seconds: 900, has_timer: true, price: "₹499", tab_hidden: false },
  );
  assert.equal(dropped.verdict, "suspicious");
  assert.ok(dropped.reason.includes("dropped"));

  // Past deadline + grace window, price rose -> consistent
  const rose = Engine.checkTimerLive(
    { time_ms: T0 + 930_000, timer_seconds: 0, price: "₹699", tab_hidden: false },
    { time_ms: T0, timer_seconds: 900, has_timer: true, price: "₹499", tab_hidden: false },
  );
  assert.equal(rose.verdict, "consistent");
});

test("demo-sandbox-engine.js: buildGroundedFindings & buildCompareColumn ground checkout and sale findings", () => {
  const ctx = vm.createContext({
    console,
    Math,
    Number,
    String,
    Array,
    Object,
    Set,
    Map,
    RegExp,
  });
  ctx.window = ctx;
  ctx.globalThis = ctx;
  for (const rel of ["services/types.js", "extension/core/parse.js", "extension/core/verify.js", "demo-sandbox-engine.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, rel), "utf8"), ctx, { filename: rel });
  }
  const Engine = ctx.DarkLensSandboxEngine;

  const checkoutPage = {
    page_type: "checkout",
    displayed_total: "₹1,447",
    total_control: "c4",
    controls: [
      { id: "c1", kind: "text", text: "Annual membership ₹999", font_px: 15, contrast: 12 },
      { id: "c2", kind: "text", text: "Processing fee ₹49", font_px: 8, contrast: 2.5 },
      { id: "c3", kind: "checkbox", checked: true, text: "Protect+ ₹399/yr", font_px: 14, contrast: 10 },
      { id: "c4", kind: "text", text: "Total ₹1,447", font_px: 18, contrast: 15 },
      { id: "c5", kind: "link", text: "No thanks, I would rather pay full price", font_px: 11, contrast: 2.4 },
      { id: "c6", kind: "text", text: "Only 2 left in stock", font_px: 12, contrast: 7 },
    ],
    lines: [
      { label: "Annual membership", amount: "₹999", period: "yearly", optional: false, control_id: "c1" },
      { label: "Processing fee", amount: "₹49", period: "once", optional: false, control_id: "c2" },
      { label: "Protect+", amount: "₹399", period: "yearly", optional: true, control_id: "c3" },
    ],
  };

  const money = Engine.checkMoneyLive(checkoutPage);
  const cloudFindings = Engine.buildGroundedFindings(checkoutPage, money, null, "cloud-deep-scan");
  assert.deepEqual(
    Array.from(cloudFindings, (f) => f.type),
    ["basket_sneaking", "drip_pricing", "confirm_shaming", "stock_claim"],
  );
  assert.equal(cloudFindings[0].impact, "high");
  assert.equal(cloudFindings[3].impact, "info");

  const localFindings = Engine.buildGroundedFindings(checkoutPage, null, null, "local-only");
  assert.equal(
    localFindings.some((f) => f.type === "confirm_shaming"),
    false,
    "local-only skips recorded Gemini confirm_shaming replay",
  );

  // Sale page contradicted timer emits high-impact false_urgency finding
  const saleFindings = Engine.buildGroundedFindings(
    {
      page_type: "sale",
      timer_control: "t1",
      timer_seconds: 0,
      controls: [{ id: "t1", kind: "text", text: "00:00" }],
      lines: [],
    },
    null,
    { verdict: "contradicted", reason: "The countdown ended but the price is still ₹499." },
    "cloud-deep-scan",
  );
  assert.equal(saleFindings.length, 1);
  assert.equal(saleFindings[0].type, "false_urgency");
  assert.equal(saleFindings[0].assessment, "CONTRADICTED");

  // Compare columns accurately diff removed optional line
  const afterPage = Object.assign({}, checkoutPage, {
    displayed_total: "₹1,048",
    controls: checkoutPage.controls.map((c) => (c.id === "c3" ? Object.assign({}, c, { checked: false }) : c)),
  });
  const afterMoney = Engine.checkMoneyLive(afterPage);
  const beforeCol = Engine.buildCompareColumn("Before", checkoutPage, money, afterPage, "before");
  const afterCol = Engine.buildCompareColumn("After", afterPage, afterMoney, checkoutPage, "after");
  assert.equal(beforeCol.total_paise, 144700);
  assert.equal(afterCol.total_paise, 104800);
  assert.equal(beforeCol.lines.find((l) => l.label === "Protect+").state, "removed");
  assert.equal(afterCol.lines.find((l) => l.label === "Protect+").state, "note");
});

test("all script/stylesheet references in sidepanel.html, preview.html, and demo-sandbox.html exist on disk", () => {
  const entrypoints = [
    path.join(ROOT, "extension", "sidepanel.html"),
    path.join(ROOT, "preview.html"),
    path.join(ROOT, "demo-sandbox.html"),
  ];
  const refRe = /(?:src|href)="([^"]+)"/g;
  for (const htmlPath of entrypoints) {
    const html = fs.readFileSync(htmlPath, "utf8");
    const dir = path.dirname(htmlPath);
    let m;
    while ((m = refRe.exec(html)) !== null) {
      const ref = m[1];
      if (/^https?:\/\//i.test(ref)) continue;
      const target = path.resolve(dir, ref);
      assert.ok(fs.existsSync(target), `${path.relative(ROOT, htmlPath)} references missing asset: ${ref}`);
    }
  }
});

test("assets/icons/* exist with valid PNG signatures and exact dimensions", () => {
  const iconsDir = path.join(ROOT, "assets", "icons");
  const svg = fs.readFileSync(path.join(iconsDir, "icon.svg"), "utf8");
  assert.ok(svg.includes("<svg") && svg.includes("#0F172A"));

  const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (const sz of [16, 32, 48, 128]) {
    const buf = fs.readFileSync(path.join(iconsDir, `icon${sz}.png`));
    assert.deepEqual(buf.subarray(0, 8), PNG_SIG, `icon${sz}.png has valid PNG signature`);
    assert.equal(buf.readUInt32BE(16), sz, `icon${sz}.png width === ${sz}`);
    assert.equal(buf.readUInt32BE(20), sz, `icon${sz}.png height === ${sz}`);
  }
});

test("UI polish regressions: Open settings on backend errors, clean-scan export, no empty quote, no false NO CHANGE discount note, clear() on start", async () => {
  const { ctx, document, downloads, cleanup } = createDomSandbox();
  try {
    const mountEl = document.createElement("div");
    let optionsOpened = 0;
    let clearedCount = 0;
    const adapters = createLiveAdapters(ctx, {
      pageReader: {
        clear() {
          clearedCount += 1;
        },
      },
      analyzerClient: {
        async analyze() {
          return {
            schema_version: "1.0",
            scan_id: "scan_q",
            document_id: "doc_1",
            revision: 1,
            offer_ref: "doc_1",
            mode: "cloud-deep-scan",
            model_label: "Deterministic checks",
            siteLabel: "shop.example.in",
            pageTitle: "Sale Page",
            coverage: ["visible_dom"],
            limitations: [],
            deadline_assessment: "CONTRADICTED",
            money: null,
            findings: [
              {
                id: "f1",
                type: "false_urgency",
                title: "Countdown contradicted",
                summary: "Price did not change.",
                categories: ["deadline_shift"],
                control_id: null,
                evidence_ids: [],
                counterevidence_ids: [],
                observed_quote: "",
                assessment: "CONTRADICTED",
                verification: "VERIFIED",
                impact: "high",
                missing: [],
                action_label: null,
                message_key: null,
              },
            ],
          };
        },
      },
      comparisonProvider: {
        async getCheckoutRecheck() {
          return {
            id: "recheck",
            label: "Checkout total recheck",
            badge: "NO CHANGE",
            userAction: "Total is still ₹1,447.",
            before: { label: "Before", total_paise: 144700, lines: [], renewal_paise: 0 },
            after: { label: "After", total_paise: 144700, lines: [], renewal_paise: 0 },
            predicted_reduction_paise: 39900,
            observed_reduction_paise: 0,
            coupled_discount_delta_paise: -39900,
            three_year_note: "No total change observed yet.",
            caveat: "Observed before payment.",
          };
        },
      },
    });

    const controller = ctx.DarkLensApp.createController({
      mountEl,
      adapters,
      onOpenOptions: () => {
        optionsOpened += 1;
      },
    });
    await controller.init();

    // 1. Results screen omits empty blockquote when observed_quote is ""
    await controller.actions.goToScreen("results");
    assert.equal(mountEl.findAll((n) => n.tagName === "BLOCKQUOTE").length, 0, "empty quote must not render empty blockquote");

    // 2. Before & After NO CHANGE never renders "discount dropped"
    await controller.actions.openBeforeAfter("checkout", "standard");
    assert.equal(mountEl.textContent.includes("discount dropped"), false, "NO CHANGE must not show discount dropped warning");

    // 3. Nothing Found renders Export JSON & Printable HTML for completed clean scans
    await controller.actions.openEmptySample();
    const jsonBtn = mountEl.findButton("Export JSON");
    const htmlBtn = mountEl.findButton("Printable HTML");
    assert.ok(jsonBtn && htmlBtn, "completed clean scan renders export buttons");
    jsonBtn.click();
    assert.equal(downloads.length, 1);

    // 4. Backend error renders direct Open settings button when onOpenOptions is wired
    await controller.actions.openError("network");
    const settingsBtn = mountEl.findButton("Open settings");
    assert.ok(settingsBtn, "backend error renders Open settings recovery button");
    settingsBtn.click();
    assert.equal(optionsOpened, 1);

    // 5. Loading screen progressbar has accessible aria-label
    await controller.actions.goToScreen("loading");
    const pb = mountEl.findAll((n) => n.getAttribute("role") === "progressbar")[0];
    assert.ok(pb && pb.getAttribute("aria-label"), "progressbar must expose an aria-label");

    // 6. Returning to Start clears active page highlights
    await controller.actions.goToScreen("start");
    assert.equal(clearedCount, 1, "goToScreen('start') calls pageReader.clear()");
  } finally {
    cleanup();
  }
});

/* --------------------------------------------------------------------------
 * 8. Intro-rate renewal truthfulness, verdict basis, and verified local-only UI
 * ------------------------------------------------------------------------ */
test("intro-rate checkout renders Year 1 vs steady-state ongoing annual renewal cleanly in results, before-after, and exports", async () => {
  const { ctx, document, downloads, blobs, cleanup } = createDomSandbox();
  try {
    const mountEl = document.createElement("div");
    const adapters = createLiveAdapters(ctx, {
      analyzerClient: {
        async analyze() {
          return {
            schema_version: "1.0",
            scan_id: "scan_intro",
            document_id: "doc_intro",
            revision: 1,
            offer_ref: "doc_intro",
            mode: "cloud-deep-scan",
            model_label: "Deterministic checks",
            siteLabel: "stream.example.in",
            pageTitle: "Pro Monthly Intro Checkout",
            coverage: ["visible_dom", "totals_in_paise"],
            limitations: [],
            deadline_assessment: "INSUFFICIENT",
            money: {
              status: "verified",
              currency: "INR",
              due_now_paise: 9900,
              estimated_without_extra_paise: 9900,
              estimated_reduction_paise: 0,
              observed_reduction_paise: null,
              coupled_discount_delta_paise: null,
              remaining_fee_paise: null,
              first_year_with_extra: { amount_paise: 888800, period: "year" },
              renewal_with_extra: { amount_paise: 958800, period: "year" },
              first_year_without_extra: { amount_paise: 888800, period: "year" },
              renewal_without_extra: { amount_paise: 958800, period: "year" },
            },
            findings: [
              {
                id: "f1",
                type: "subscription_trap",
                title: "Introductory rate jumps after Month 1",
                summary: "Month 1 is ₹99, then ₹799/mo ongoing.",
                categories: ["intro_rate_jump"],
                control_id: "c1",
                evidence_ids: ["c1"],
                counterevidence_ids: [],
                observed_quote: "₹99 first month, then ₹799/mo",
                assessment: "OBSERVED",
                verification: "VERIFIED",
                verification_basis:
                  "Verified deterministically in paise: ₹99 × 1 mo + ₹799 × 11 mo = ₹8,888 Year 1; ₹799 × 12 mo = ₹9,588/yr ongoing.",
                impact: "high",
                missing: [],
                action_label: "Highlight control",
                message_key: null,
              },
            ],
          };
        },
      },
      comparisonProvider: {
        async getCheckoutRecheck() {
          return {
            id: "recheck_intro",
            label: "Checkout total recheck",
            badge: "VERIFIED CHANGE",
            userAction: "Total dropped by ₹399.",
            before: {
              label: "Before",
              total_paise: 49800,
              lines: [
                { label: "Pro monthly (Month 1)", amount_paise: 9900, state: "kept" },
                { label: "Protect+", amount_paise: 39900, state: "removed" },
              ],
              first_year_paise: 928700,
              renewal_paise: 998700,
            },
            after: {
              label: "After",
              total_paise: 9900,
              lines: [{ label: "Pro monthly (Month 1)", amount_paise: 9900, state: "kept" }],
              first_year_paise: 888800,
              renewal_paise: 958800,
            },
            predicted_reduction_paise: 39900,
            observed_reduction_paise: 39900,
            coupled_discount_delta_paise: 0,
            three_year_note: "The saving matches the estimate.",
            caveat: "Observed before payment.",
          };
        },
      },
    });

    const controller = ctx.DarkLensApp.createController({ mountEl, adapters });
    await controller.init();
    await controller.actions.approveDeepScan();

    // Results screen: truthful intro-rate phrasing without redundant duplication
    const expectedIntro = "Year 1: ₹8,888 · then ₹9,588/yr";
    assert.ok(mountEl.textContent.includes(expectedIntro), "results shows Year 1 + ongoing annual");
    assert.equal(
      mountEl.textContent.includes("Then ₹8,888/yr"),
      false,
      "results must NEVER mislabel Year 1 total as ongoing renewal",
    );
    const matchesInResults = mountEl.textContent.split(expectedIntro).length - 1;
    assert.equal(
      matchesInResults,
      1,
      "pure intro-rate checkout shows renewal note once on Fair Path without duplicating on Due Today",
    );

    // verification_basis renders inside "Why was this flagged?" <details>
    const details = mountEl.findAll((n) => n.tagName === "DETAILS")[0];
    assert.ok(details, "finding renders details drawer");
    assert.ok(details.textContent.includes("Why was this flagged?"));
    assert.ok(details.textContent.includes("Verdict basis: "));
    assert.ok(details.textContent.includes("Verified deterministically in paise"));

    // Export JSON & Printable HTML surface first_year_without_extra, ongoing_annual, and verification_basis
    mountEl.findButton("Export JSON").click();
    mountEl.findButton("Printable HTML").click();
    const jsonReport = JSON.parse(blobs.get(downloads[0].href).text);
    const htmlReport = blobs.get(downloads[1].href).text;

    assert.equal(jsonReport.money.first_year_without_extra.amount_paise, 888800);
    assert.equal(jsonReport.money.first_year_without_extra.formatted, "₹8,888");
    assert.equal(jsonReport.money.ongoing_annual.amount_paise, 958800);
    assert.equal(jsonReport.money.ongoing_annual.formatted, "₹9,588");
    assert.ok(jsonReport.findings[0].verification_basis.includes("Verified deterministically in paise"));

    assert.ok(htmlReport.includes(expectedIntro), "printable HTML shows Year 1 + ongoing annual");
    assert.equal(htmlReport.includes("Then ₹8,888/yr"), false, "printable HTML never mislabels Year 1");
    assert.ok(htmlReport.includes("<strong>Verdict basis:</strong>"));
    assert.ok(htmlReport.includes("Verified deterministically in paise"));

    // Before & After screen: renders Year 1 + ongoing annual on both columns
    await controller.actions.openBeforeAfter("checkout", "standard");
    assert.ok(
      mountEl.textContent.includes("Year 1: ₹9,287 · then ₹9,987/yr"),
      "before column shows Year 1 + ongoing annual with extra",
    );
    assert.ok(
      mountEl.textContent.includes(expectedIntro),
      "after column shows Year 1 + ongoing annual without extra",
    );
    assert.equal(
      mountEl.textContent.includes("Then ₹8,888/yr"),
      false,
      "before-after must NEVER render Then ₹8,888/yr",
    );
    assert.equal(
      mountEl.textContent.includes("Renewal: ₹8,888/yr"),
      false,
      "before-after must NEVER mislabel Year 1 as steady-state renewal",
    );
  } finally {
    cleanup();
  }
});

test("intro-rate checkout with optional add-on shows add-on intro note on Due Today and Fair Path intro note", async () => {
  const { ctx, document, cleanup } = createDomSandbox();
  try {
    const mountEl = document.createElement("div");
    const adapters = createLiveAdapters(ctx, {
      analyzerClient: {
        async analyze() {
          return {
            schema_version: "1.0",
            scan_id: "scan_intro_addon",
            document_id: "doc_intro_addon",
            revision: 1,
            offer_ref: "doc_intro_addon",
            mode: "cloud-deep-scan",
            model_label: "Deterministic checks",
            siteLabel: "stream.example.in",
            pageTitle: "Intro + Add-on Checkout",
            coverage: ["visible_dom", "totals_in_paise"],
            limitations: [],
            deadline_assessment: "INSUFFICIENT",
            money: {
              status: "verified",
              currency: "INR",
              due_now_paise: 49800,
              estimated_without_extra_paise: 9900,
              estimated_reduction_paise: 39900,
              observed_reduction_paise: null,
              coupled_discount_delta_paise: null,
              remaining_fee_paise: null,
              first_year_with_extra: { amount_paise: 928700, period: "year" },
              renewal_with_extra: { amount_paise: 998700, period: "year" },
              first_year_without_extra: { amount_paise: 888800, period: "year" },
              renewal_without_extra: { amount_paise: 958800, period: "year" },
            },
            findings: [
              {
                id: "f1",
                type: "basket_sneaking",
                title: "Preselected Protect+ add-on",
                summary: "Adds ₹399 today.",
                categories: ["selected_recurring_extra"],
                control_id: "c3",
                evidence_ids: ["c3"],
                counterevidence_ids: [],
                observed_quote: "Protect+ ₹399/yr",
                assessment: "OBSERVED",
                verification: "VERIFIED",
                impact: "high",
                missing: [],
                action_label: "Highlight control",
                message_key: null,
              },
            ],
          };
        },
      },
    });

    const controller = ctx.DarkLensApp.createController({ mountEl, adapters });
    await controller.init();
    await controller.actions.approveDeepScan();

    assert.ok(mountEl.textContent.includes("Year 1: ₹9,287 · then ₹9,987/yr with the add-on"));
    assert.ok(mountEl.textContent.includes("Year 1: ₹8,888 · then ₹9,588/yr"));
  } finally {
    cleanup();
  }
});

test("standard non-intro checkout (first_year === renewal === 99900) still renders Then ₹999/yr and Renewal: ₹999/yr", async () => {
  const { ctx, document, cleanup } = createDomSandbox();
  try {
    const mountEl = document.createElement("div");
    const adapters = createLiveAdapters(ctx, {
      analyzerClient: {
        async analyze() {
          return {
            schema_version: "1.0",
            scan_id: "scan_std",
            document_id: "doc_std",
            revision: 1,
            offer_ref: "doc_std",
            mode: "cloud-deep-scan",
            model_label: "Deterministic checks",
            siteLabel: "shop.example.in",
            pageTitle: "Annual Plan Checkout",
            coverage: ["visible_dom", "totals_in_paise"],
            limitations: [],
            deadline_assessment: "INSUFFICIENT",
            money: {
              status: "verified",
              currency: "INR",
              due_now_paise: 144700,
              estimated_without_extra_paise: 104800,
              estimated_reduction_paise: 39900,
              observed_reduction_paise: null,
              coupled_discount_delta_paise: null,
              remaining_fee_paise: 4900,
              first_year_with_extra: { amount_paise: 139800, period: "year" },
              renewal_with_extra: { amount_paise: 139800, period: "year" },
              first_year_without_extra: { amount_paise: 99900, period: "year" },
              renewal_without_extra: { amount_paise: 99900, period: "year" },
            },
            findings: [
              {
                id: "f1",
                type: "basket_sneaking",
                title: "Preselected extra",
                summary: "Adds ₹399 today.",
                categories: ["selected_recurring_extra"],
                control_id: "c3",
                evidence_ids: ["c3"],
                counterevidence_ids: [],
                observed_quote: "Protect+ ₹399/yr",
                assessment: "OBSERVED",
                verification: "VERIFIED",
                impact: "high",
                missing: [],
                action_label: "Highlight control",
                message_key: null,
              },
            ],
          };
        },
      },
      comparisonProvider: {
        async getCheckoutRecheck() {
          return {
            id: "recheck_std",
            label: "Checkout total recheck",
            badge: "VERIFIED CHANGE",
            userAction: "Total dropped by ₹399.",
            before: {
              label: "Before",
              total_paise: 144700,
              lines: [{ label: "Plan", amount_paise: 99900, state: "kept" }],
              first_year_paise: 139800,
              renewal_paise: 139800,
            },
            after: {
              label: "After",
              total_paise: 104800,
              lines: [{ label: "Plan", amount_paise: 99900, state: "kept" }],
              first_year_paise: 99900,
              renewal_paise: 99900,
            },
            predicted_reduction_paise: 39900,
            observed_reduction_paise: 39900,
            coupled_discount_delta_paise: 0,
            three_year_note: "The saving matches the estimate.",
            caveat: "Observed before payment.",
          };
        },
      },
    });

    const controller = ctx.DarkLensApp.createController({ mountEl, adapters });
    await controller.init();
    await controller.actions.approveDeepScan();

    assert.ok(mountEl.textContent.includes("Then ₹999/yr"), "standard non-intro Fair Path keeps Then ₹999/yr");
    assert.ok(
      mountEl.textContent.includes("Then ₹1,398/yr with the add-on"),
      "standard non-intro Due Today keeps Then ₹1,398/yr with the add-on",
    );
    assert.equal(mountEl.textContent.includes("Year 1:"), false, "non-intro omits Year 1 prefix");

    await controller.actions.openBeforeAfter("checkout", "standard");
    assert.ok(mountEl.textContent.includes("Renewal: ₹999/yr"));
    assert.ok(mountEl.textContent.includes("Renewal: ₹1,398/yr"));
    assert.equal(mountEl.textContent.includes("Year 1:"), false);
  } finally {
    cleanup();
  }
});

test("local-only verified checkout shows Compare Before & After and Local-Only · Verified on device badge; unverified local-only keeps Local rules only", async () => {
  const { ctx, document, cleanup } = createDomSandbox();
  try {
    // 1. Local-only verified checkout
    const mountVerified = document.createElement("div");
    const verifiedAdapters = createLiveAdapters(ctx, {
      analyzerClient: {
        async analyze() {
          return {
            schema_version: "1.0",
            scan_id: "scan_local_ok",
            document_id: "doc_local",
            revision: 1,
            offer_ref: "doc_local",
            mode: "local-only",
            model_label: "Checked on this device, nothing sent",
            siteLabel: "shop.example.in",
            pageTitle: "Checkout",
            coverage: ["visible_dom", "totals_in_paise"],
            limitations: ["Wording was not read by Gemini."],
            deadline_assessment: "INSUFFICIENT",
            page_facts: { page_type: "checkout" },
            money: {
              status: "verified",
              currency: "INR",
              due_now_paise: 144700,
              estimated_without_extra_paise: 104800,
              estimated_reduction_paise: 39900,
              observed_reduction_paise: null,
              coupled_discount_delta_paise: null,
              remaining_fee_paise: 4900,
              renewal_with_extra: { amount_paise: 139800, period: "year" },
              renewal_without_extra: { amount_paise: 99900, period: "year" },
            },
            findings: [
              {
                id: "f1",
                type: "basket_sneaking",
                title: "Preselected extra",
                summary: "Adds ₹399 today.",
                categories: ["selected_recurring_extra"],
                control_id: "c3",
                evidence_ids: ["c3"],
                counterevidence_ids: [],
                observed_quote: "Protect+ ₹399/yr",
                assessment: "OBSERVED",
                verification: "VERIFIED",
                verification_basis: "Verified on device via deterministic integer-paise line summation.",
                impact: "high",
                missing: [],
                action_label: "Highlight control",
                message_key: null,
              },
            ],
          };
        },
      },
    });
    const ctrlVerified = ctx.DarkLensApp.createController({
      mountEl: mountVerified,
      adapters: verifiedAdapters,
    });
    await ctrlVerified.init();
    await ctrlVerified.actions.runLocalOnly();

    assert.ok(
      mountVerified.textContent.includes("Local-Only · Verified on device"),
      "verified local-only checkout shows Local-Only · Verified on device badge",
    );
    assert.ok(
      mountVerified.findButton("Compare Before & After"),
      "verified local-only checkout enables Compare Before & After CTA",
    );

    // 2. Local-only unverified scan keeps "Local rules only" and hides Compare Before & After
    const mountUnverified = document.createElement("div");
    const unverifiedAdapters = createLiveAdapters(ctx, {
      analyzerClient: {
        async analyze() {
          return {
            schema_version: "1.0",
            scan_id: "scan_local_raw",
            document_id: "doc_local_raw",
            revision: 1,
            offer_ref: "doc_local_raw",
            mode: "local-only",
            model_label: "Checked on this device, nothing sent",
            siteLabel: "shop.example.in",
            pageTitle: "Checkout",
            coverage: ["visible_dom"],
            limitations: ["Totals were not added up."],
            deadline_assessment: "INSUFFICIENT",
            page_facts: { page_type: "checkout" },
            money: null,
            findings: [
              {
                id: "f1",
                type: "basket_sneaking",
                title: "Preselected extra",
                summary: "An optional extra is ticked.",
                categories: ["selected_recurring_extra"],
                control_id: "c3",
                evidence_ids: ["c3"],
                counterevidence_ids: [],
                observed_quote: "Protect+",
                assessment: "OBSERVED",
                verification: "UNCERTAIN",
                impact: "high",
                missing: [],
                action_label: "Highlight control",
                message_key: null,
              },
            ],
          };
        },
      },
    });
    const ctrlUnverified = ctx.DarkLensApp.createController({
      mountEl: mountUnverified,
      adapters: unverifiedAdapters,
    });
    await ctrlUnverified.init();
    await ctrlUnverified.actions.runLocalOnly();

    assert.ok(
      mountUnverified.textContent.includes("Local rules only"),
      "unverified local-only scan keeps Local rules only badge",
    );
    assert.equal(
      mountUnverified.findButton("Compare Before & After"),
      null,
      "unverified local-only scan without money hides Compare Before & After",
    );

    // 3. Local-only verified sale timer shows badge but still hides Compare Before & After on sale pages
    const mountSale = document.createElement("div");
    const saleAdapters = createLiveAdapters(ctx, {
      analyzerClient: {
        async analyze() {
          return {
            schema_version: "1.0",
            scan_id: "scan_local_sale",
            document_id: "doc_local_sale",
            revision: 1,
            offer_ref: "doc_local_sale",
            mode: "local-only",
            model_label: "Checked on this device, nothing sent",
            siteLabel: "shop.example.in",
            pageTitle: "Flash Sale",
            coverage: ["visible_dom", "countdown_compared"],
            limitations: [],
            deadline_assessment: "CONTRADICTED",
            page_facts: { page_type: "sale" },
            money: null,
            findings: [
              {
                id: "f1",
                type: "false_urgency",
                title: "Countdown contradicted",
                summary: "Price stayed ₹499 after countdown ended.",
                categories: ["deadline_shift"],
                control_id: "t1",
                evidence_ids: ["t1"],
                counterevidence_ids: [],
                observed_quote: "00:00",
                assessment: "CONTRADICTED",
                verification: "VERIFIED",
                verification_basis: "Compared two local snapshots past deadline + grace window.",
                impact: "high",
                missing: [],
                action_label: "Highlight control",
                message_key: null,
              },
            ],
          };
        },
      },
    });
    const ctrlSale = ctx.DarkLensApp.createController({
      mountEl: mountSale,
      adapters: saleAdapters,
    });
    await ctrlSale.init();
    await ctrlSale.actions.runLocalOnly();

    assert.ok(mountSale.textContent.includes("Local-Only · Verified on device"));
    assert.equal(mountSale.findButton("Compare Before & After"), null);
  } finally {
    cleanup();
  }
});

test("sale pages never auto-send to backend: startLocalScan pauses at consent preview and startLocalOnlyScan runs 1-click offline", async () => {
  const { ctx, document, cleanup } = createDomSandbox();
  try {
    let analyzeModes = [];
    const mount = document.createElement("div");
    const adapters = createLiveAdapters(ctx, {
      pageReader: {
        async getContext() {
          return {
            isMock: false,
            siteLabel: "sale.example.in",
            pageTitle: "Flash Sale",
            stage: "SALE",
            currency: "INR",
            locale: "en-IN",
            document_id: "doc_sale_ux",
            revision: 1,
            offer_ref: "doc_sale_ux",
            scan_id: "scan_sale_ux",
            coverageNote: "Active tab · INR",
          };
        },
        async readSnapshot() {
          return {
            scan_id: "scan_sale_ux",
            document_id: "doc_sale_ux",
            revision: 1,
            offer_ref: "doc_sale_ux",
            stage: "SALE",
            currency: "INR",
            controlsCount: 2,
            excludedInputs: 0,
          };
        },
      },
      privacyMasker: {
        async buildMaskedPreview() {
          return {
            summary: {
              scan_id: "scan_sale_ux",
              document_id: "doc_sale_ux",
              revision: 1,
              offer_ref: "doc_sale_ux",
              pageType: "sale",
              imageDataUrl: null,
              cropMeta: "No screenshot captured on countdown pages · price, timer, and timestamp only",
              allowlistedControls: 0,
              excludedInputs: 0,
              apiDisclosure: "Countdown checks can run 100% locally on this device.",
              keptVisible: ["Price: ₹499", "Countdown: 14:59", "No screenshot or page text"],
            },
            fields: [],
          };
        },
      },
      analyzerClient: {
        async analyze(opts) {
          analyzeModes.push(opts && opts.mode);
          return {
            schema_version: "1.0",
            scan_id: "scan_sale_ux",
            document_id: "doc_sale_ux",
            revision: 1,
            offer_ref: "doc_sale_ux",
            mode: opts && opts.mode === "local-only" ? "local-only" : "cloud-deep-scan",
            siteLabel: "sale.example.in",
            pageTitle: "Flash Sale",
            coverage: ["visible_dom", "countdown_compared"],
            limitations: [],
            deadline_assessment: "CONSISTENT",
            page_facts: { page_type: "sale" },
            checkedItems: ["The end time did not move since the last scan"],
            notCovered: [],
            money: null,
            findings: [],
          };
        },
      },
    });
    const controller = ctx.DarkLensApp.createController({ mountEl: mount, adapters });
    await controller.init();

    // Start screen exposes 1-click offline button
    assert.ok(mount.findButton("Verify locally (offline)"), "Start exposes 1-click offline check");

    // startLocalScan on sale page stops on masked-preview consent screen with 0 backend calls
    await controller.actions.startLocalScan();
    assert.equal(controller.getPublicState().screen, "masked-preview");
    assert.deepEqual(analyzeModes, [], "sale page never auto-calls analyzerClient.analyze");
    assert.ok(mount.textContent.includes("Review before checking countdown"));
    assert.ok(mount.findButton("Verify locally (offline)"));
    assert.ok(mount.findButton("Send countdown check"));

    // Choosing offline verifies locally with zero cloud call
    await controller.actions.runLocalOnly();
    assert.deepEqual(analyzeModes, ["local-only"]);
    assert.equal(controller.getPublicState().screen, "nothing-found");

    // 1-click startLocalOnlyScan from Start runs directly in local-only mode
    await controller.actions.goToScreen("start");
    await controller.actions.startLocalOnlyScan();
    assert.deepEqual(analyzeModes, ["local-only", "local-only"]);
    assert.equal(controller.getPublicState().screen, "nothing-found");
  } finally {
    cleanup();
  }
});
