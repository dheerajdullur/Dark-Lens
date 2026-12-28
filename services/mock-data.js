/**
 * DarkLens Side Panel — Realistic Mock / Sample Fixtures
 *
 * ALL VALUES IN THIS FILE ARE SYNTHETIC MOCK / SAMPLE DATA for beta UI
 * development and standalone browser-tab preview. No live store, real user,
 * or backend API is accessed.
 */
(function (/** @type {any} */ global) {
  "use strict";

  const { ASSESSMENT, VERIFICATION, ERROR_KINDS, SCHEMA_VERSION } =
    global.DarkLensTypes;

  const PAGE_CONTEXT = Object.freeze({
    isMock: true,
    siteLabel: "demo-checkout.local",
    pageTitle: "Annual Pro Plan — Checkout",
    stage: "CHECKOUT",
    currency: "INR",
    locale: "en-IN",
    document_id: "doc_demo_c",
    revision: 7,
    offer_ref: "sess_offer_8a9f",
    scan_id: "scan_42",
    coverageNote: "Desktop Chrome · Active tab only · INR",
  });

  const LOADING_MODES = Object.freeze({
    local: {
      heading: "Scanning this page locally",
      subtext: "Checking visible prices, defaults, and timer behavior. Nothing is uploaded yet.",
      steps: [
        { id: "read", label: "Read visible prices & controls", detail: "Skipping form inputs & hidden text" },
        { id: "timer", label: "Run 4-second countdown check", detail: "Checks ticking only — not expiry" },
        { id: "mask", label: "Mask private fields on device", detail: "Preparing local preview before any send" },
      ],
    },
    cloud: {
      heading: "Running consented Deep Scan",
      subtext: "Sending only approved redacted crops and allowlisted controls (store=False).",
      steps: [
        { id: "send", label: "Transmit redacted preview", detail: "0 raw inputs · 6 fields masked" },
        { id: "gemini", label: "Review wording & visual emphasis", detail: "Model: gemini-helium (read-only)" },
        { id: "verify", label: "Verify IDs & paise totals", detail: "Deterministic check before display" },
      ],
    },
  });

  /**
   * Synthetic personal fields detected locally on the sample checkout page.
   * Optional fields can be toggled by the user inside the Masked Preview screen.
   */
  const MASKED_FIELDS = Object.freeze([
    {
      id: "mf_name",
      label: "Full name",
      category: "Personal",
      rawSample: "Aarav Sharma",
      maskedToken: "[REDACTED_NAME]",
      optional: false,
      enabled: true,
      boxPercent: { x: 4, y: 31, w: 45, h: 10 },
    },
    {
      id: "mf_phone",
      label: "Phone number",
      category: "Contact",
      rawSample: "+91 98480 12345",
      maskedToken: "[REDACTED_PHONE]",
      optional: false,
      enabled: true,
      boxPercent: { x: 51, y: 31, w: 45, h: 10 },
    },
    {
      id: "mf_email",
      label: "Email address",
      category: "Contact",
      rawSample: "aarav.sharma@example.in",
      maskedToken: "[REDACTED_EMAIL]",
      optional: false,
      enabled: true,
      boxPercent: { x: 4, y: 44, w: 66, h: 10 },
    },
    {
      id: "mf_address",
      label: "Delivery address & PIN",
      category: "Location",
      rawSample: "Flat 402, Kondapur, Hyderabad 500084",
      maskedToken: "[REDACTED_ADDRESS]",
      optional: false,
      enabled: true,
      boxPercent: { x: 4, y: 57, w: 92, h: 10 },
    },
    {
      id: "mf_card",
      label: "Payment input / UPI",
      category: "Payment",
      rawSample: "•••• •••• •••• 4242 · aarav@okaxis",
      maskedToken: "[EXCLUDED_INPUT]",
      optional: false,
      enabled: true,
      boxPercent: { x: 4, y: 70, w: 92, h: 10 },
    },
    {
      id: "mf_loyalty",
      label: "Store order note / Member ID",
      category: "Optional",
      rawSample: "Member #DL-9042 · Gift wrap note",
      maskedToken: "[REDACTED_NOTE]",
      optional: true,
      enabled: true,
      boxPercent: { x: 4, y: 83, w: 74, h: 10 },
    },
  ]);

  const MASKED_PREVIEW_SUMMARY = Object.freeze({
    scan_id: "scan_42",
    document_id: "doc_demo_c",
    revision: 7,
    cropMeta: "1 cropped region · 768×512 webp · high detail",
    allowlistedControls: 6,
    excludedInputs: 3,
    apiDisclosure:
      "Paid Gemini API (gemini-helium) with store=False: not used for training; retained up to 55 days for abuse monitoring. Stay local for zero upload.",
    keptVisible: [
      "Annual plan ₹999",
      "Processing fee ₹49 (8 px faint)",
      "Protection ₹399/yr (checked)",
      "Due today ₹1,447",
      "Accept Risk decline link",
      "Countdown 04:55",
    ],
  });

  const RESULTS_SAMPLE = Object.freeze({
    schema_version: SCHEMA_VERSION,
    scan_id: "scan_42",
    document_id: "doc_demo_c",
    revision: 7,
    offer_ref: "sess_offer_8a9f",
    mode: "cloud-deep-scan",
    model_label: "gemini-helium (mock)",
    coverage: ["visible_dom", "redacted_crop_high", "short_timer_sample"],
    limitations: [
      "Cross-origin payment iframe skipped",
      "Expiry time not yet observed",
      "Warehouse stock cannot be verified",
    ],
    deadline_assessment: ASSESSMENT.INSUFFICIENT,
    money: {
      currency: "INR",
      due_now_paise: 144700,
      estimated_without_extra_paise: 104800,
      estimated_reduction_paise: 39900,
      observed_reduction_paise: null,
      coupled_discount_delta_paise: null,
      remaining_fee_paise: 4900,
      renewal_without_extra: { amount_paise: 99900, period: "year" },
      renewal_with_extra: { amount_paise: 139800, period: "year" },
    },
    findings: [
      {
        id: "f1",
        economic_event_key: "ctrl:c3",
        title: "Recurring protection is selected",
        summary:
          "Optional ₹399/year protection is checked. Removing it lowers the estimated total to ₹1,048 today, leaving ₹49 fee.",
        categories: ["selected_recurring_extra", "basket_sneaking_ref"],
        control_id: "c3",
        evidence_ids: ["c3", "c4"],
        counterevidence_ids: [],
        observed_quote: "Optional protection ₹399/year (auto-renews)",
        assessment: ASSESSMENT.OBSERVED,
        verification: VERIFICATION.VERIFIED,
        impact: "high",
        missing: ["selection_origin (already checked when scan started)"],
        action_label: "Show Fair Path",
        message_key: "optional_annual_extra_selected",
      },
      {
        id: "f2",
        economic_event_key: "line:c2",
        title: "Low-contrast ₹49 processing fee",
        summary:
          "One-time ₹49 fee appears in 8 px faint text (2.4:1 contrast). It stays on your bill even if protection is removed.",
        categories: ["late_or_faint_fee", "interface_interference_ref"],
        control_id: "c2",
        evidence_ids: ["c2", "c4"],
        counterevidence_ids: [],
        observed_quote: "One-time processing fee ₹49",
        assessment: ASSESSMENT.OBSERVED,
        verification: VERIFICATION.VERIFIED,
        impact: "moderate",
        missing: ["earlier PDP disclosure not captured in this session"],
        action_label: null,
        message_key: "faint_fee_remaining",
      },
      {
        id: "f3",
        economic_event_key: "ctrl:c5",
        title: "Pressured, faint decline wording",
        summary:
          "Decline option uses guilt/risk wording ('Accept Risk') at 2.1:1 contrast, much smaller than the primary button.",
        categories: ["confirm_shaming_ref", "visual_asymmetry"],
        control_id: "c5",
        evidence_ids: ["c5"],
        counterevidence_ids: [],
        observed_quote: "Accept Risk and skip protection",
        assessment: ASSESSMENT.SUSPECTED,
        verification: VERIFICATION.VERIFIED,
        impact: "moderate",
        missing: ["declining protection is safe to evaluate against terms"],
        action_label: "Highlight control",
        message_key: "confirm_shaming_observed",
      },
      {
        id: "f4",
        economic_event_key: "timer:c6",
        title: "Countdown shifted +6 min after reload",
        summary:
          "Implied deadline moved forward 6 minutes on reload. Price remained ₹499. Expiry outcome has not been observed yet.",
        categories: ["deadline_shift"],
        control_id: "c6",
        evidence_ids: ["s1", "s2", "s3_reload"],
        counterevidence_ids: [],
        observed_quote: "Sale ends in 15:00",
        assessment: ASSESSMENT.SUSPECTED,
        verification: VERIFICATION.VERIFIED,
        impact: "moderate",
        missing: ["post-expiry observation past grace window"],
        action_label: null,
        message_key: "timer_shifted_reload",
      },
      {
        id: "f5",
        economic_event_key: "stock:c7",
        title: "Low-stock claim cannot be verified",
        summary:
          "Page displays 'Only 2 left'. A browser cannot inspect warehouse stock, restocks, or concurrent cart holds.",
        categories: ["unverified_scarcity"],
        control_id: "c7",
        evidence_ids: ["c7"],
        counterevidence_ids: [],
        observed_quote: "Only 2 left",
        assessment: ASSESSMENT.INSUFFICIENT,
        verification: VERIFICATION.UNCERTAIN,
        impact: "info",
        missing: ["live inventory data (outside browser scope)"],
        action_label: null,
        message_key: "unknown_stock",
      },
    ],
  });

  const CHECKOUT_COMPARISONS = Object.freeze({
    standard: {
      id: "standard",
      label: "Standard opt-out (M1)",
      badge: "VERIFIED CHANGE",
      userAction: "You unticked Optional protection (₹399/yr).",
      before: {
        label: "Before",
        total_paise: 144700,
        lines: [
          { label: "Annual plan", amount_paise: 99900, state: "kept" },
          { label: "Processing fee", amount_paise: 4900, state: "kept" },
          { label: "Optional protection (yr)", amount_paise: 39900, state: "removed" },
        ],
        renewal_paise: 139800,
      },
      after: {
        label: "After",
        total_paise: 104800,
        lines: [
          { label: "Annual plan", amount_paise: 99900, state: "kept" },
          { label: "Processing fee", amount_paise: 4900, state: "kept" },
          { label: "Optional protection (yr)", amount_paise: 0, state: "gone" },
        ],
        renewal_paise: 99900,
      },
      predicted_reduction_paise: 39900,
      observed_reduction_paise: 39900,
      coupled_discount_delta_paise: 0,
      three_year_note:
        "If prices stay unchanged for 3 years: ₹4,243 with protection vs. ₹3,046 without (₹1,197 difference).",
      caveat: "Observed checkout total changed before payment. Not a completed purchase receipt.",
    },
    coupled: {
      id: "coupled",
      label: "With −₹51 lost discount",
      badge: "COUPLED DELTA",
      userAction: "You unticked Optional protection (₹399/yr); a ₹51 bundle discount also dropped.",
      before: {
        label: "Before",
        total_paise: 144700,
        lines: [
          { label: "Annual plan", amount_paise: 99900, state: "kept" },
          { label: "Processing fee", amount_paise: 4900, state: "kept" },
          { label: "Optional protection (yr)", amount_paise: 39900, state: "removed" },
          { label: "Bundle discount", amount_paise: 0, state: "note", note: "Included in base" },
        ],
        renewal_paise: 139800,
      },
      after: {
        label: "After",
        total_paise: 109900,
        lines: [
          { label: "Annual plan", amount_paise: 99900, state: "kept" },
          { label: "Processing fee", amount_paise: 4900, state: "kept" },
          { label: "Bundle discount dropped", amount_paise: 5100, state: "added" },
        ],
        renewal_paise: 99900,
      },
      predicted_reduction_paise: 39900,
      observed_reduction_paise: 34800,
      coupled_discount_delta_paise: -5100,
      three_year_note:
        "Predicted ₹399 reduction became ₹348 net after the ₹51 discount disappeared.",
      caveat: "Shows why DarkLens always re-reads the settled total instead of trusting estimates.",
    },
  });

  const REDACTION_DIFF_SAMPLE = Object.freeze({
    beforeLabel: "Raw on page (kept local)",
    afterLabel: "Sanitized payload (POST /analyze)",
    rows: [
      { field: "Full name", before: "Aarav Sharma", after: "[REDACTED_NAME]", changed: true },
      { field: "Phone", before: "+91 98480 12345", after: "[REDACTED_PHONE]", changed: true },
      { field: "Email", before: "aarav.sharma@example.in", after: "[REDACTED_EMAIL]", changed: true },
      { field: "Address", before: "Flat 402, Kondapur, 500084", after: "[REDACTED_ADDRESS]", changed: true },
      { field: "Card / UPI", before: "•••• 4242 · aarav@okaxis", after: "[EXCLUDED_INPUT]", changed: true },
      { field: "Plan price", before: "Annual plan ₹999", after: "Annual plan ₹999", changed: false },
      { field: "Protection", before: "Optional ₹399/yr (checked)", after: "Optional ₹399/yr (checked)", changed: false },
    ],
  });

  const NOTHING_FOUND_SAMPLE = Object.freeze({
    schema_version: SCHEMA_VERSION,
    scan_id: "scan_clean_09",
    document_id: "doc_clean_store",
    revision: 1,
    offer_ref: "sess_offer_clean",
    mode: "local-only",
    siteLabel: "clean-store.local",
    pageTitle: "Starter Kit — Checkout (Clean Control)",
    checkedItems: [
      "Visible INR prices balance: ₹999.00 due today",
      "No preselected optional add-ons or donations",
      "No countdown timer or scarcity banner",
      "Accept and decline options have accessible contrast",
    ],
    notCovered: [
      "Cross-origin payment gateway iframe",
      "Prior 30-day price history (first visit)",
      "Off-site ads or email terms",
    ],
    money: {
      currency: "INR",
      due_now_paise: 99900,
      estimated_without_extra_paise: null,
      estimated_reduction_paise: null,
      observed_reduction_paise: null,
      coupled_discount_delta_paise: null,
      remaining_fee_paise: 0,
      renewal_without_extra: null,
      renewal_with_extra: null,
    },
    findings: [],
    deadline_assessment: ASSESSMENT.CONSISTENT,
    limitations: ["first_visit_no_history", "cross_origin_iframe_skipped"],
  });

  const ERROR_SAMPLES = Object.freeze({
    [ERROR_KINDS.PERMISSION]: {
      kind: ERROR_KINDS.PERMISSION,
      code: "TAB_ACCESS_DENIED",
      title: "Cannot read this page",
      message:
        "Chrome blocked access — this may be a chrome:// page, store page, or the tab moved to a new site since you opened DarkLens.",
      privacyNote: "No page content was read or uploaded.",
      primaryLabel: "Try again",
      secondaryLabel: "Back to Start",
      canUseLocalFallback: false,
      meta: {
        scan_id: "scan_43",
        revision: 0,
        detail: "activeTab grant missing after cross-origin navigation",
      },
    },
    [ERROR_KINDS.NETWORK]: {
      kind: ERROR_KINDS.NETWORK,
      code: "BACKEND_TIMEOUT_8S",
      title: "Could not reach analysis service",
      message:
        "POST /analyze did not respond within 8 seconds. Your connection may be offline or the beta backend may not be running.",
      privacyNote: "Redacted preview was not saved. You can continue safely with local checks.",
      primaryLabel: "Use Local-Only Mode",
      secondaryLabel: "Retry Deep Scan",
      canUseLocalFallback: true,
      meta: {
        scan_id: "scan_42",
        revision: 7,
        detail: "Timeout after 8000ms (simulated offline backend)",
      },
    },
    [ERROR_KINDS.UNEXPECTED]: {
      kind: ERROR_KINDS.UNEXPECTED,
      code: "STALE_OR_INVALID_RESPONSE",
      title: "Something unexpected happened",
      message:
        "The page changed during review or the response failed validation checks, so DarkLens discarded it instead of showing stale numbers.",
      privacyNote: "No unverified totals or highlights were drawn on the page.",
      primaryLabel: "Rescan page",
      secondaryLabel: "Reset panel",
      canUseLocalFallback: false,
      meta: {
        scan_id: "scan_42",
        revision: 8,
        detail: "Expected revision 8, received revision 7 (stale response dropped)",
      },
    },
  });

  global.DarkLensMockData = Object.freeze({
    PAGE_CONTEXT,
    LOADING_MODES,
    MASKED_FIELDS,
    MASKED_PREVIEW_SUMMARY,
    RESULTS_SAMPLE,
    CHECKOUT_COMPARISONS,
    REDACTION_DIFF_SAMPLE,
    NOTHING_FOUND_SAMPLE,
    ERROR_SAMPLES,
  });
})(typeof globalThis !== "undefined" ? globalThis : window);
