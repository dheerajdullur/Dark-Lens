/**
 * DarkLens UI — Redacted Evidence Report Exporter
 *
 * Pure, zero-dependency module that bundles ONLY redacted, verified evidence
 * into downloadable JSON or printable HTML reports. Never exports raw form
 * inputs, raw preview field samples, or unmasked PII.
 */
(function (/** @type {any} */ global) {
  "use strict";

  const { formatINR } = global.DarkLensHelpers;
  const SCHEMA_VERSION =
    (global.DarkLensTypes && global.DarkLensTypes.SCHEMA_VERSION) || "1.0";

  const DISCLAIMER = "Observed browser evidence only. Not a legal judgement.";
  const SAFE_DATA_IMG_RE = /^data:image\/(?:png|jpeg|webp|gif|svg\+xml)(?:;charset=[^;,]+)?;base64,[A-Za-z0-9+/=\s]+$/i;

  const FALLBACK_EMAIL_RE = /\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b/g;
  const FALLBACK_PHONE_RE = /(?<!\d)(?:\+91[\s\-]?|0)?[6-9]\d{4}[\s\-]?\d{5}\b(?!\d)/g;
  const FALLBACK_CARD_RE = /\b(?:\d[ \-]?){13,19}\b/g;

  function redactString(value) {
    if (value === null || value === undefined) return "";
    const str = String(value);
    if (global.DarkLensParse && typeof global.DarkLensParse.maskSensitiveText === "function") {
      return global.DarkLensParse.maskSensitiveText(str);
    }
    return str
      .replace(FALLBACK_EMAIL_RE, "[REDACTED_EMAIL]")
      .replace(FALLBACK_PHONE_RE, "[REDACTED_PHONE]")
      .replace(FALLBACK_CARD_RE, (m) => {
        const digits = m.replace(/\D/g, "").length;
        return digits >= 13 && digits <= 19 ? "[REDACTED_CARD]" : m;
      });
  }

  function escapeHtml(value) {
    return String(value === null || value === undefined ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function sanitizeFilenamePart(value) {
    const cleaned = String(value || "report")
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48);
    return cleaned || "report";
  }

  function formatRenewal(renewal) {
    if (!renewal || typeof renewal !== "object") return null;
    const amt = Number(renewal.amount_paise);
    if (!Number.isFinite(amt) || amt <= 0) return null;
    return {
      amount_paise: Math.round(amt),
      formatted: formatINR(amt),
      period: String(renewal.period || "year"),
    };
  }

  function formatRenewalSummary(renewal, firstYear, suffix = "") {
    if (!renewal || !(Number(renewal.amount_paise) > 0)) return null;
    const periodLabel = renewal.period === "year" ? "yr" : renewal.period;
    if (
      firstYear &&
      Number(firstYear.amount_paise) > 0 &&
      Number(firstYear.amount_paise) !== Number(renewal.amount_paise)
    ) {
      return `Year 1: ${firstYear.formatted} · then ${renewal.formatted}/${periodLabel}${suffix}`;
    }
    return `Then ${renewal.formatted}/${periodLabel}${suffix}`;
  }

  function buildMoneySection(money) {
    if (!money || typeof money !== "object") return null;
    const numOrNull = (v) =>
      v === null || v === undefined || Number.isNaN(Number(v)) ? null : Math.round(Number(v));

    const dueNow = numOrNull(money.due_now_paise);
    const estWithout = numOrNull(money.estimated_without_extra_paise);
    const estReduction = numOrNull(money.estimated_reduction_paise);
    const obsReduction = numOrNull(money.observed_reduction_paise);
    const coupledDelta = numOrNull(money.coupled_discount_delta_paise);
    const remainingFee = numOrNull(money.remaining_fee_paise);
    const renewalWith = formatRenewal(money.renewal_with_extra);
    const renewalWithout = formatRenewal(money.renewal_without_extra);
    const firstYearWith = formatRenewal(money.first_year_with_extra);
    const firstYearWithout = formatRenewal(money.first_year_without_extra);

    return {
      currency: money.currency || "INR",
      due_now_paise: dueNow,
      due_now_formatted: formatINR(dueNow),
      estimated_without_extra_paise: estWithout,
      estimated_without_extra_formatted: formatINR(estWithout),
      estimated_reduction_paise: estReduction,
      estimated_reduction_formatted: formatINR(estReduction),
      observed_reduction_paise: obsReduction,
      observed_reduction_formatted: formatINR(obsReduction),
      coupled_discount_delta_paise: coupledDelta,
      coupled_discount_delta_formatted: formatINR(coupledDelta),
      remaining_fee_paise: remainingFee,
      remaining_fee_formatted: formatINR(remainingFee),
      renewal_with_extra: renewalWith,
      renewal_without_extra: renewalWithout,
      first_year_with_extra: firstYearWith,
      first_year_without_extra: firstYearWithout,
      ongoing_annual: renewalWithout || renewalWith,
    };
  }

  function buildComparisonSection(cmp) {
    if (!cmp || typeof cmp !== "object") return null;
    const mapLines = (col) =>
      col && Array.isArray(col.lines)
        ? col.lines.map((line) => ({
            label: redactString(line.label),
            amount_paise:
              line.amount_paise === null || line.amount_paise === undefined
                ? null
                : Math.round(Number(line.amount_paise)),
            formatted: line.note ? redactString(line.note) : formatINR(line.amount_paise),
            state: String(line.state || "kept"),
          }))
        : [];

    const beforeTotal =
      cmp.before && cmp.before.total_paise !== null && cmp.before.total_paise !== undefined
        ? Number(cmp.before.total_paise)
        : null;
    const afterTotal =
      cmp.after && cmp.after.total_paise !== null && cmp.after.total_paise !== undefined
        ? Number(cmp.after.total_paise)
        : null;
    const predicted =
      cmp.predicted_reduction_paise === null || cmp.predicted_reduction_paise === undefined
        ? null
        : Math.round(Number(cmp.predicted_reduction_paise));
    const observed =
      cmp.observed_reduction_paise === null || cmp.observed_reduction_paise === undefined
        ? null
        : Math.round(Number(cmp.observed_reduction_paise));
    const coupled =
      cmp.coupled_discount_delta_paise === null || cmp.coupled_discount_delta_paise === undefined
        ? null
        : Math.round(Number(cmp.coupled_discount_delta_paise));

    const beforeRenewal =
      cmp.before && Number(cmp.before.renewal_paise) > 0
        ? Math.round(Number(cmp.before.renewal_paise))
        : null;
    const afterRenewal =
      cmp.after && Number(cmp.after.renewal_paise) > 0
        ? Math.round(Number(cmp.after.renewal_paise))
        : null;
    const beforeFirstYear =
      cmp.before && Number(cmp.before.first_year_paise) > 0
        ? Math.round(Number(cmp.before.first_year_paise))
        : null;
    const afterFirstYear =
      cmp.after && Number(cmp.after.first_year_paise) > 0
        ? Math.round(Number(cmp.after.first_year_paise))
        : null;

    return {
      badge: String(cmp.badge || ""),
      user_action: redactString(cmp.userAction || ""),
      before_total_paise:
        beforeTotal !== null && Number.isFinite(beforeTotal) ? Math.round(beforeTotal) : null,
      before_total_formatted: formatINR(beforeTotal),
      after_total_paise:
        afterTotal !== null && Number.isFinite(afterTotal) ? Math.round(afterTotal) : null,
      after_total_formatted: formatINR(afterTotal),
      before_renewal_paise: beforeRenewal,
      before_renewal_formatted: beforeRenewal ? formatINR(beforeRenewal) : null,
      before_first_year_paise: beforeFirstYear,
      before_first_year_formatted: beforeFirstYear ? formatINR(beforeFirstYear) : null,
      after_renewal_paise: afterRenewal,
      after_renewal_formatted: afterRenewal ? formatINR(afterRenewal) : null,
      after_first_year_paise: afterFirstYear,
      after_first_year_formatted: afterFirstYear ? formatINR(afterFirstYear) : null,
      predicted_reduction_paise: predicted,
      predicted_reduction_formatted: formatINR(predicted),
      observed_reduction_paise: observed,
      observed_reduction_formatted: formatINR(observed),
      coupled_discount_delta_paise: coupled,
      coupled_discount_delta_formatted: formatINR(coupled),
      before_lines: mapLines(cmp.before),
      after_lines: mapLines(cmp.after),
      caveat: redactString(cmp.caveat || ""),
    };
  }

  function safeMaskedImageUrl(state) {
    const raw =
      state &&
      state.preview &&
      state.preview.summary &&
      typeof state.preview.summary.imageDataUrl === "string"
        ? state.preview.summary.imageDataUrl.trim()
        : null;
    if (!raw || !SAFE_DATA_IMG_RE.test(raw)) {
      return null;
    }
    return raw;
  }

  /**
   * Builds a strictly redacted, self-contained evidence object from UI state.
   * Explicitly excludes preview.fields (which may carry mock rawSamples) and
   * redactionDiff (which may carry raw before text).
   */
  function buildReport(state) {
    const st = state || {};
    const res = st.results || st.emptyResult || null;
    const ctx = st.context || {};

    const rawFindings = res && Array.isArray(res.findings) ? res.findings : [];
    const findings = rawFindings.map((f) => ({
      type: String(
        f.type || (Array.isArray(f.categories) && f.categories[0]) || "observed_cue",
      ),
      title: redactString(f.title),
      summary: redactString(f.summary),
      observed_quote: redactString(f.observed_quote),
      control_id: f.control_id ? String(f.control_id) : null,
      evidence_ids: Array.isArray(f.evidence_ids)
        ? f.evidence_ids.map((id) => String(id))
        : [],
      assessment: String(f.assessment || "INSUFFICIENT"),
      verification: String(f.verification || "UNCERTAIN"),
      verification_basis: f.verification_basis ? redactString(f.verification_basis) : null,
    }));

    return {
      schema_version: String((res && res.schema_version) || SCHEMA_VERSION),
      exported_at: new Date().toISOString(),
      tool: "DarkLens",
      site: redactString((res && res.siteLabel) || ctx.siteLabel || "unknown"),
      page_title: redactString((res && res.pageTitle) || ctx.pageTitle || ""),
      scan_id: String((res && res.scan_id) || ctx.scan_id || "—"),
      mode: String((res && res.mode) || "local-only"),
      model: res && res.model_label ? String(res.model_label) : null,
      money: buildMoneySection(res && res.money),
      deadline_assessment: String((res && res.deadline_assessment) || "INSUFFICIENT"),
      findings,
      comparison: buildComparisonSection(st.comparison),
      masked_screenshot_data_url: safeMaskedImageUrl(st),
      coverage: res && Array.isArray(res.coverage) ? res.coverage.map(String) : [],
      limitations:
        res && Array.isArray(res.limitations)
          ? res.limitations.map((item) => redactString(item))
          : [],
      disclaimer: DISCLAIMER,
    };
  }

  function formatComparisonRenewalHtml(renewalPaise, renewalFmt, firstYearPaise, firstYearFmt) {
    if (!(Number(renewalPaise) > 0)) return "";
    if (Number(firstYearPaise) > 0 && Number(firstYearPaise) !== Number(renewalPaise)) {
      return `<div class="note">Year 1: ${escapeHtml(firstYearFmt)} · then ${escapeHtml(renewalFmt)}/yr</div>`;
    }
    return `<div class="note">Renewal: ${escapeHtml(renewalFmt)}/yr</div>`;
  }

  /**
   * Renders a self-contained, XSS-safe printable HTML report from buildReport().
   */
  function toPrintableHtml(report) {
    const r = report || buildReport({});
    const fairRenewalText = r.money
      ? formatRenewalSummary(r.money.renewal_without_extra, r.money.first_year_without_extra) ||
        (r.money.estimated_without_extra_paise !== null &&
        r.money.estimated_without_extra_paise !== undefined
          ? "One-time purchase"
          : "Pending your choice")
      : "";
    const hasAddOnMoneyDiff = Boolean(
      r.money &&
        (r.money.due_now_paise !== r.money.estimated_without_extra_paise ||
          (r.money.renewal_with_extra &&
            (!r.money.renewal_without_extra ||
              r.money.renewal_with_extra.amount_paise !==
                r.money.renewal_without_extra.amount_paise))),
    );
    const hasUniqueWithExtraIntro = Boolean(
      r.money &&
        r.money.renewal_with_extra &&
        r.money.first_year_with_extra &&
        r.money.first_year_with_extra.amount_paise !== r.money.renewal_with_extra.amount_paise &&
        !(
          r.money.first_year_without_extra &&
          r.money.first_year_without_extra.amount_paise ===
            r.money.first_year_with_extra.amount_paise
        ),
    );
    const dueRenewalText = r.money
      ? hasAddOnMoneyDiff
        ? formatRenewalSummary(
            r.money.renewal_with_extra,
            r.money.first_year_with_extra,
            " with the add-on",
          )
        : hasUniqueWithExtraIntro
          ? formatRenewalSummary(r.money.renewal_with_extra, r.money.first_year_with_extra)
          : null
      : null;

    const moneyHtml = r.money
      ? `<section class="card">
          <h2>Totals (INR)</h2>
          <div class="grid">
            <div class="metric">
              <div class="k">Due today (observed)</div>
              <div class="v">${escapeHtml(r.money.due_now_formatted)}</div>
              ${r.money.remaining_fee_paise > 0 ? `<div class="note">Incl. ${escapeHtml(r.money.remaining_fee_formatted)} fee</div>` : ""}
              ${dueRenewalText ? `<div class="note">${escapeHtml(dueRenewalText)}</div>` : ""}
            </div>
            <div class="metric fair">
              <div class="k">Fair Path (estimate)</div>
              <div class="v">${escapeHtml(r.money.estimated_without_extra_formatted)}</div>
              <div class="note">${escapeHtml(fairRenewalText)}</div>
            </div>
          </div>
        </section>`
      : "";

    const comparisonHtml = r.comparison
      ? `<section class="card">
          <h2>Before &amp; After Recheck — ${escapeHtml(r.comparison.badge)}</h2>
          <p>${escapeHtml(r.comparison.user_action)}</p>
          <div class="grid">
            <div class="metric">
              <div class="k">Before</div>
              <div class="v">${escapeHtml(r.comparison.before_total_formatted)}</div>
              ${formatComparisonRenewalHtml(
                r.comparison.before_renewal_paise,
                r.comparison.before_renewal_formatted,
                r.comparison.before_first_year_paise,
                r.comparison.before_first_year_formatted,
              )}
            </div>
            <div class="metric fair">
              <div class="k">After</div>
              <div class="v">${escapeHtml(r.comparison.after_total_formatted)}</div>
              ${formatComparisonRenewalHtml(
                r.comparison.after_renewal_paise,
                r.comparison.after_renewal_formatted,
                r.comparison.after_first_year_paise,
                r.comparison.after_first_year_formatted,
              )}
            </div>
          </div>
          <p class="note">Predicted reduction: ${escapeHtml(r.comparison.predicted_reduction_formatted)} · Observed reduction: ${escapeHtml(r.comparison.observed_reduction_formatted)}${r.comparison.coupled_discount_delta_paise ? ` · Coupled delta: ${escapeHtml(r.comparison.coupled_discount_delta_formatted)}` : ""}</p>
          ${r.comparison.caveat ? `<p class="note">${escapeHtml(r.comparison.caveat)}</p>` : ""}
        </section>`
      : "";

    const findingsHtml = r.findings.length
      ? r.findings
          .map(
            (f) => `<article class="finding">
              <div class="badges">
                <span class="badge">${escapeHtml(f.assessment)}</span>
                <span class="badge">${escapeHtml(f.verification)}</span>
                <span class="mono">${escapeHtml(f.type)}</span>
              </div>
              <h3>${escapeHtml(f.title)}</h3>
              <p>${escapeHtml(f.summary)}</p>
              ${f.observed_quote ? `<blockquote>&ldquo;${escapeHtml(f.observed_quote)}&rdquo;</blockquote>` : ""}
              ${f.verification_basis ? `<div class="meta"><strong>Verdict basis:</strong> ${escapeHtml(f.verification_basis)}</div>` : ""}
              <div class="meta">Control: <span class="mono">${escapeHtml(f.control_id || "—")}</span> · Evidence IDs: <span class="mono">${escapeHtml(f.evidence_ids.join(", ") || "—")}</span></div>
            </article>`,
          )
          .join("\n")
      : `<p class="note">No findings flagged in this scan.</p>`;

    const screenshotHtml =
      r.masked_screenshot_data_url && SAFE_DATA_IMG_RE.test(r.masked_screenshot_data_url)
        ? `<section class="card">
            <h2>Redacted Page Screenshot</h2>
            <p class="note">Private fields were painted over locally before capture.</p>
            <img class="shot" src="${escapeHtml(r.masked_screenshot_data_url)}" alt="Redacted page screenshot" />
          </section>`
        : "";

    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>DarkLens Evidence Report — ${escapeHtml(r.site)}</title>
  <style>
    body { font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #0f172a; background: #f8fafc; margin: 0; padding: 24px; line-height: 1.5; }
    main { max-width: 820px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
    header { background: #0f172a; color: #f8fafc; padding: 18px 20px; border-radius: 10px; }
    header h1 { margin: 0 0 4px; font-size: 20px; }
    header .meta { font-size: 12px; color: #cbd5e1; }
    .card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 16px; }
    h2 { margin: 0 0 10px; font-size: 15px; text-transform: uppercase; letter-spacing: 0.04em; color: #475569; }
    h3 { margin: 6px 0 4px; font-size: 15px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .metric { background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px; }
    .metric.fair { background: #ecfdf5; border-color: #a7f3d0; }
    .k { font-size: 12px; color: #475569; font-weight: 600; }
    .v { font-size: 22px; font-weight: 800; margin-top: 2px; }
    .note { font-size: 12px; color: #475569; margin: 6px 0 0; }
    .finding { border-left: 4px solid #1d4ed8; padding: 10px 12px; background: #f8fafc; border-radius: 6px; margin-bottom: 10px; }
    .badges { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; font-size: 11px; }
    .badge { background: #e2e8f0; color: #0f172a; padding: 2px 8px; border-radius: 999px; font-weight: 700; }
    blockquote { margin: 6px 0; padding: 6px 10px; background: #ffffff; border-left: 3px solid #94a3b8; font-size: 13px; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
    .shot { max-width: 100%; border: 1px solid #cbd5e1; border-radius: 6px; margin-top: 8px; }
    footer { font-size: 12px; color: #475569; text-align: center; padding: 8px; }
    @media print { body { background: #ffffff; padding: 0; } }
  </style>
</head>
<body>
  <main>
    <header>
      <h1>DarkLens Redacted Evidence Report</h1>
      <div class="meta">Site: ${escapeHtml(r.site)} · Page: ${escapeHtml(r.page_title || "—")} · Scan: ${escapeHtml(r.scan_id)} · Mode: ${escapeHtml(r.mode)}${r.model ? ` · Model: ${escapeHtml(r.model)}` : ""} · Exported: ${escapeHtml(r.exported_at)}</div>
    </header>
    ${moneyHtml}
    ${comparisonHtml}
    <section class="card">
      <h2>Observed Findings (${r.findings.length})</h2>
      ${findingsHtml}
    </section>
    ${screenshotHtml}
    <section class="card">
      <h2>Coverage &amp; Limitations</h2>
      <p class="note"><strong>Coverage:</strong> ${escapeHtml(r.coverage.join(", ") || "—")}</p>
      <p class="note"><strong>Deadline assessment:</strong> ${escapeHtml(r.deadline_assessment)}</p>
      <ul>${r.limitations.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
    </section>
    <footer>${escapeHtml(r.disclaimer)}</footer>
  </main>
</body>
</html>`;
  }

  function triggerDownload(content, mimeType, filename) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.style.display = "none";
    if (document.body) {
      document.body.appendChild(link);
    }
    link.click();
    if (link.parentNode) {
      link.parentNode.removeChild(link);
    }
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch (_) {
        // Ignore cleanup failures in non-browser environments
      }
    }, 1000);
  }

  function buildFilename(report, ext) {
    const sitePart = sanitizeFilenamePart(report.site);
    const scanPart = sanitizeFilenamePart(report.scan_id);
    return `darklens-evidence-${sitePart}-${scanPart}.${ext}`;
  }

  function downloadJson(state) {
    const report = buildReport(state);
    const json = JSON.stringify(report, null, 2);
    triggerDownload(json, "application/json;charset=utf-8", buildFilename(report, "json"));
    return report;
  }

  function downloadHtml(state) {
    const report = buildReport(state);
    const html = toPrintableHtml(report);
    triggerDownload(html, "text/html;charset=utf-8", buildFilename(report, "html"));
    return report;
  }

  global.DarkLensExport = Object.freeze({
    buildReport,
    toPrintableHtml,
    downloadJson,
    downloadHtml,
  });
})(typeof globalThis !== "undefined" ? globalThis : window);
