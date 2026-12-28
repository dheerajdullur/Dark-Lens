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
 * 4. One-time purchase never renders "₹0/yr" + Export Evidence wiring
 * ------------------------------------------------------------------------ */
test("one-time purchase never renders ₹0/yr on results or before-after, and Export evidence works on both", async () => {
  const { ctx, document, downloads, cleanup } = createDomSandbox();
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

    const exportBtnResults = mountEl.findButton("Export evidence");
    assert.ok(exportBtnResults, "Export evidence button present on results screen");
    exportBtnResults.click();
    assert.equal(downloads.length, 1);
    assert.ok(mountEl.textContent.includes("Saved redacted evidence report"));

    // Before & After screen (before.renewal_paise = 0, after.renewal_paise = 0)
    await controller.actions.openBeforeAfter("checkout", "standard");
    assert.equal(controller.getPublicState().screen, "before-after");
    assert.equal(mountEl.textContent.includes("₹0/yr"), false, "before-after must never show ₹0/yr");
    assert.ok(mountEl.textContent.includes("One-time purchase"));

    const exportBtnCompare = mountEl.findButton("Export evidence");
    assert.ok(exportBtnCompare, "Export evidence button present on before-after screen");
    exportBtnCompare.click();
    assert.equal(downloads.length, 2);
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

test("demo-sandbox.html and demo-sandbox-boot.js wire all 5 demo shops cleanly without innerHTML", () => {
  const html = fs.readFileSync(path.join(ROOT, "demo-sandbox.html"), "utf8");
  const js = fs.readFileSync(path.join(ROOT, "demo-sandbox-boot.js"), "utf8");
  assert.ok(html.includes("./demo-sandbox-boot.js"));
  assert.ok(html.includes("./ui/components/exportReport.js"));
  for (const shop of [
    "demo/checkout.html",
    "demo/checkout-bundle.html",
    "demo/checkout-honest.html",
    "demo/sale-a.html",
    "demo/sale-b.html",
  ]) {
    assert.ok(js.includes(shop), `demo-sandbox-boot.js includes ${shop}`);
  }
  assert.equal(js.includes("innerHTML"), false, "demo-sandbox-boot.js must not use innerHTML");
  assert.doesNotThrow(() => new vm.Script(js, { filename: "demo-sandbox-boot.js" }));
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
