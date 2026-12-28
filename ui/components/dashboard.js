/* Live start screen. All page strings are placed into text nodes. */
(function (global) {
  "use strict";
  const {el,formatINR} = global.DarkLensHelpers;
  const label = text=>el("div",{className:"ds-label",text});
  const note = text=>el("p",{className:"dl-subtitle",text});
  const button = (text,onclick,kind="secondary",disabled=false)=>el("button",{
    type:"button",className:"dl-btn dl-btn-"+kind,text,onclick,disabled
  });
  function safeHttpsUrl(url) {
    if (typeof url !== "string") return null;
    const trimmed = url.trim();
    return /^https:\/\//i.test(trimmed) ? trimmed : null;
  }
  function safeWaybackUrl(url) {
    const safe = safeHttpsUrl(url);
    return safe && /^https:\/\/web\.archive\.org\//i.test(safe) ? safe : null;
  }
  function parseIsoDate(raw) {
    if (typeof raw !== "string" || !raw.trim()) return null;
    const s = raw.trim();
    const ms = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(s) ? s + "T12:00:00Z" : s);
    return Number.isNaN(ms) ? null : ms;
  }
  function formatMonthYear(raw) {
    const ms = parseIsoDate(raw);
    if (ms == null) return "";
    return new Date(ms).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", month: "short", year: "numeric" });
  }
  function formatShortDate(raw) {
    const ms = parseIsoDate(raw);
    if (ms == null) return String(raw || "");
    return new Date(ms).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
  }
  function formatDomainAge(domain) {
    if (!domain || domain.status === "unavailable" || domain.age_days == null) return "Not published";
    const days = Number(domain.age_days);
    if (Number.isNaN(days) || days < 0) return "Not published";
    const monYr = formatMonthYear(domain.registered_at);
    const ageText = days >= 365
      ? `${Math.floor(days / 365)} ${Math.floor(days / 365) === 1 ? "yr" : "yrs"}`
      : `${days} ${days === 1 ? "day" : "days"}`;
    return monYr ? `${ageText} · ${monYr}` : ageText;
  }
  function formatArchiveFact(wayback) {
    if (!wayback) return "No archive found";
    if (wayback.status === "unavailable") return "Archive unavailable";
    const count = Number(wayback.snapshot_count || 0);
    const monYr = formatMonthYear(wayback.first_archived);
    if (monYr && count > 0) return `Since ${monYr} · ${count} ${count === 1 ? "snapshot" : "snapshots"}`;
    if (monYr) return `Since ${monYr}`;
    if (count > 0) return `${count} ${count === 1 ? "snapshot" : "snapshots"}`;
    return "No archive found";
  }
  function bandMeta(band) {
    const map = {
      established_footprint: { label: "Established footprint", cls: "ok" },
      verify_carefully: { label: "Verify carefully", cls: "warn" },
      low_public_trail: { label: "Low public trail", cls: "danger" },
      limited_data: { label: "Limited public data", cls: "neutral" },
    };
    return map[band] || map.limited_data;
  }
  function safeExternalLink(url, text, className = "ds-link") {
    const href = safeHttpsUrl(url);
    if (!href) return null;
    return el("a", {
      className,
      href,
      target: "_blank",
      rel: "noopener noreferrer",
      text,
    });
  }
  function sourceLabel(src) {
    if (src?.title && String(src.title).trim()) return String(src.title).trim();
    try {
      return new URL(src.url).hostname.replace(/^www\./i, "");
    } catch (_) {
      return "Source";
    }
  }
  function buildTrustCard(inv) {
    if (!inv) return null;
    const band = bandMeta(inv.overall_band);
    const domain = inv.domain || {};
    const wayback = inv.wayback || {};
    const domainTone = domain.status === "very_new" ? "warn"
      : domain.status === "established" ? "ok"
      : "neutral";
    const archiveTone = wayback.status === "prices_found" ? "ok" : "neutral";
    const checks = Array.isArray(inv.transparency_checks) ? inv.transparency_checks : [];
    const policyPills = checks.length ? el("div", { className: "ds-policy-grid" }, checks.map(c => {
      const ok = c.present === true;
      const missing = c.present === false;
      const cls = ok ? "ok" : missing ? "warn" : "neutral";
      const icon = ok ? "✓" : missing ? "!" : "–";
      return el("span", {
        className: "ds-policy-pill ds-policy-" + cls,
        title: c.note || undefined,
        text: `${icon} ${c.label || "Check"}`,
      });
    })) : null;
    return el("section", { className: "dl-card ds-trust-card" }, [
      el("div", { className: "ds-split ds-wrap-row" }, [
        label("Store authenticity" + (inv.root_domain ? " · " + inv.root_domain : "")),
        el("span", { className: "ds-band ds-band-" + band.cls, text: band.label }),
      ]),
      inv.headline ? el("h2", { className: "ds-trust-headline", text: inv.headline }) : null,
      inv.takeaway ? note(inv.takeaway) : null,
      el("div", { className: "ds-fact-grid" }, [
        el("div", { className: "ds-fact ds-fact-" + domainTone }, [
          el("span", { className: "ds-fact-k", text: "Domain age" }),
          el("strong", { className: "ds-fact-v", text: formatDomainAge(domain) }),
        ]),
        el("div", { className: "ds-fact ds-fact-" + archiveTone }, [
          el("span", { className: "ds-fact-k", text: "Web archive" }),
          el("strong", { className: "ds-fact-v", text: formatArchiveFact(wayback) }),
        ]),
      ]),
      policyPills,
    ]);
  }
  function buildWaybackCard(inv) {
    if (!inv) return null;
    const wb = inv.wayback || {};
    const prices = Array.isArray(wb.prices) ? wb.prices.filter(p => p && p.price_paise != null) : [];
    const archiveRows = prices.length ? el("div", { className: "ds-archive-list" }, prices.map(p => {
      const linkUrl = safeWaybackUrl(p.archive_url);
      return el("div", { className: "ds-archive-row" }, [
        el("span", { className: "ds-archive-date", text: formatShortDate(p.date) }),
        el("strong", { className: "ds-archive-price", text: formatINR(p.price_paise) }),
        linkUrl ? el("a", {
          className: "ds-link",
          href: linkUrl,
          target: "_blank",
          rel: "noopener noreferrer",
          text: "View archive ↗",
        }) : null,
      ]);
    })) : null;
    const rangeNote = prices.length > 1 && wb.min_paise != null && wb.max_paise != null
      ? note(`Archived range: ${formatINR(wb.min_paise)} – ${formatINR(wb.max_paise)}` +
          (wb.median_paise != null ? ` · Median ${formatINR(wb.median_paise)}` : ""))
      : null;
    return el("section", { className: "dl-card ds-wayback-card" }, [
      label("Past prices · Wayback Machine"),
      inv.price_comparison_note ? el("div", { className: "ds-price-callout", text: inv.price_comparison_note }) : null,
      archiveRows || note(wb.summary || "No archived price snapshots found for this URL yet."),
      rangeNote,
    ]);
  }
  const UNPRICED_TEXT_RE = /^(?:none|null|n\/?a|unknown|unavailable|check\s+site|[-—.\s]+)$/i;
  function isPricedOffer(o) {
    if (!o || typeof o !== "object") return false;
    const paise = o.price_paise != null ? Number(o.price_paise) : null;
    if (paise != null && !Number.isNaN(paise) && paise > 0) return true;
    const txt = typeof o.price_text === "string" ? o.price_text.trim() : "";
    return Boolean(txt) && !UNPRICED_TEXT_RE.test(txt);
  }
  function buildOfferDeltaBadge(offerPaise, todayPaise) {
    if (offerPaise == null || todayPaise == null) return null;
    const op = Number(offerPaise);
    const tp = Number(todayPaise);
    if (Number.isNaN(op) || Number.isNaN(tp) || op <= 0 || tp <= 0) return null;
    const diff = op - tp;
    if (diff < 0) {
      return el("span", {
        className: "ds-delta-badge ds-delta-cheaper",
        text: `${formatINR(Math.abs(diff))} cheaper`,
      });
    }
    if (diff > 0) {
      return el("span", {
        className: "ds-delta-badge ds-delta-higher",
        text: `${formatINR(diff)} more`,
      });
    }
    return el("span", {
      className: "ds-delta-badge ds-delta-same",
      text: "Same",
    });
  }
  function buildMrpCalloutText(da) {
    if (!da || !da.mrp_inflation_flag) return null;
    const claimed = da.claimed_discount_pct != null && !Number.isNaN(Number(da.claimed_discount_pct))
      ? Math.round(Number(da.claimed_discount_pct))
      : null;
    const real = da.real_discount_pct != null && !Number.isNaN(Number(da.real_discount_pct))
      ? Math.round(Number(da.real_discount_pct))
      : null;
    if (claimed != null && real != null) {
      return `Claimed ${claimed}% off MRP · Real ${real}% below usual`;
    }
    if (claimed != null) {
      return `Claimed ${claimed}% off MRP · Above or at usual price`;
    }
    return da.mrp_inflation_note || null;
  }
  function buildMarketCard(inv, todayPaise) {
    const rawOffers = Array.isArray(inv?.web?.cross_store_offers) ? inv.web.cross_store_offers : [];
    const offers = rawOffers.filter(isPricedOffer);
    if (!offers.length) return null;
    const offerRows = offers.map(o => {
      const paise = o.price_paise != null ? Number(o.price_paise) : null;
      const hasValidPaise = paise != null && !Number.isNaN(paise) && paise > 0;
      const priceLabel = hasValidPaise ? formatINR(paise) : String(o.price_text).trim();
      const packNote = typeof o.pack_note === "string" && o.pack_note.trim() ? o.pack_note.trim() : null;
      return el("div", { className: "ds-offer-row" }, [
        el("div", { className: "ds-offer-main" }, [
          el("span", { className: "ds-offer-store", text: o.store || "Store" }),
          packNote ? el("span", { className: "ds-pack-note", text: packNote }) : null,
        ]),
        el("div", { className: "ds-offer-meta" }, [
          el("strong", { className: "ds-offer-price", text: priceLabel }),
          buildOfferDeltaBadge(hasValidPaise ? paise : null, todayPaise),
          safeExternalLink(o.url, "Open ↗"),
        ]),
      ]);
    });
    return el("section", { className: "dl-card ds-market-card" }, [
      el("div", { className: "ds-split ds-wrap-row" }, [
        label("Compare prices today"),
        el("span", {
          className: "ds-options-pill",
          text: `${offers.length} ${offers.length === 1 ? "store" : "stores"}`,
        }),
      ]),
      el("div", { className: "ds-offer-list" }, offerRows),
    ]);
  }
  function buildTacticsCard(inv, findings, hasScanned, footerNode) {
    const da = inv?.deal_assessment;
    const hasMrpFlag = Boolean(da?.mrp_inflation_flag);
    const hasFindings = Array.isArray(findings) && findings.length > 0;
    if (!hasMrpFlag && !hasFindings && !hasScanned) return null;
    const mrpItem = hasMrpFlag
      ? el("div", { className: "ds-tactic-item" }, [
          el("strong", { className: "ds-tactic-title", text: "High crossed-out MRP anchor" }),
          da.mrp_inflation_note ? note(da.mrp_inflation_note) : null,
        ])
      : null;
    const calmLine = hasScanned && !hasMrpFlag && !hasFindings
      ? note("No pre-selected extras, hidden fees, or urgency traps spotted on this product page.")
      : null;
    return el("section", { className: "dl-card ds-tactics-card" }, [
      label("Pricing & page tactics"),
      mrpItem,
      ...(hasFindings ? findings : []),
      calmLine,
      footerNode || null,
    ]);
  }
  function buildWebNotesCard(inv) {
    const web = inv?.web;
    if (!web) return null;
    const repNotes = Array.isArray(web.reputation_notes) ? web.reputation_notes.filter(Boolean) : [];
    const sources = Array.isArray(web.sources) ? web.sources.filter(s => safeHttpsUrl(s?.url)) : [];
    if (!repNotes.length && !sources.length) return null;
    const repList = repNotes.length ? el("ul", { className: "ds-reputation-list" },
      repNotes.map(n => el("li", { text: n }))
    ) : null;
    const chips = sources.length ? el("div", { className: "ds-source-chips" },
      sources.map(s => safeExternalLink(s.url, sourceLabel(s) + " ↗", "ds-source-chip"))
    ) : null;
    return el("section", { className: "dl-card ds-web-card" }, [
      label("Web footprint & sources"),
      repList,
      chips,
    ]);
  }
  function waybackChartRows(inv, todayPaise) {
    const prices = Array.isArray(inv?.wayback?.prices) ? inv.wayback.prices : [];
    const rows = [];
    for (const p of prices) {
      const ms = parseIsoDate(p?.date);
      const paise = Number(p?.price_paise);
      if (ms == null || p?.price_paise == null || Number.isNaN(paise)) continue;
      rows.push([ms, paise]);
    }
    if (!rows.length) return null;
    rows.sort((a, b) => a[0] - b[0]);
    if (todayPaise != null && !Number.isNaN(Number(todayPaise))) {
      const now = Date.now();
      const fmtDay = ms => new Date(ms).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      const last = rows[rows.length - 1];
      const sameDayAndPrice = fmtDay(last[0]) === fmtDay(now) && last[1] === Number(todayPaise);
      if (!sameDayAndPrice) rows.push([now, Number(todayPaise)]);
    }
    rows.sort((a, b) => a[0] - b[0]);
    return rows;
  }
  function scopeLimitFor(historySource) {
    if (historySource?.tier === "community" || historySource?.tier === "demo_seeded") {
      return "Checks visible page behaviour plus shared and local observations — cannot verify seller reliability, stock, or delivery fulfilment.";
    }
    return "Checks visible page behaviour and your local history only — cannot verify seller reliability, stock, or delivery fulfilment.";
  }
  function resolveLevel(state,report,signals) {
    if (state.dealBusy) return "scanning";
    let level = report?.level || "idle";
    if (!["high","review","clear","idle"].includes(level)) level = "idle";
    if (signals.length > 0 && (level === "clear" || level === "idle")) {
      level = signals.some(s=>s.strong) ? "high" : "review";
    }
    if (level === "clear" && report?.dealQuality === "above_usual") {
      level = "review";
    } else if (level === "clear" && report?.dealQuality === "insufficient") {
      level = "idle";
    }
    return level;
  }
  function sourcePill(source) {
    if (!source?.label) return null;
    const raw = String(source.kind || "").toLowerCase();
    const kind = raw === "demo" || source.isDemo || /\bdemo\b/i.test(source.label) ? "demo"
      : raw === "community" || /\bcommunity\b/i.test(source.label) ? "community"
      : "local";
    return el("div",{className:"ds-source ds-source-"+kind,text:source.label});
  }
  function chart(rows,historySource) {
    const values = rows.map(row=>row[1]);
    const low = Math.min(...values);
    const high = Math.max(...values);
    const fmt = at=>new Date(at).toLocaleDateString("en-IN",{timeZone:"Asia/Kolkata",day:"numeric",month:"short"});
    const svg = document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 300 80");
    svg.setAttribute("role","img");
    svg.setAttribute("aria-label","Daily sampled prices, "+formatINR(low)+" to "+formatINR(high));
    const points = values.map((v,i)=>[rows.length===1 ? 150 : 7+i*286/(rows.length-1),high===low ? 40 : 71-(v-low)*62/(high-low)]);
    function shape(tag,attrs) {
      const node = document.createElementNS(svg.namespaceURI,tag);
      for (const [k,v] of Object.entries(attrs)) node.setAttribute(k,v);
      svg.append(node);
      return node;
    }
    for (const y of [9,40,71]) shape("path",{d:"M0 "+y+" H300",stroke:"var(--dl-border)","stroke-dasharray":"4 4"});
    shape("polyline",{points:points.join(" "),fill:"none",stroke:"currentColor","stroke-width":2.5,"stroke-linejoin":"round"});
    points.forEach(([cx,cy],i)=>{
      const point = shape("circle",{cx,cy,r:4,fill:"currentColor",stroke:"var(--dl-surface)","stroke-width":1.5});
      const title = document.createElementNS(svg.namespaceURI,"title");
      title.textContent = fmt(rows[i][0])+" · "+formatINR(values[i]);
      point.append(title);
    });
    return el("section",{className:"dl-card ds-chart"},[
      sourcePill(historySource),
      label("Last price per sampled day · IST"),svg,
      el("div",{className:"ds-split"},[
        el("span",{text:fmt(rows[0][0])}),
        rows.length > 1 ? el("span",{text:fmt(rows.at(-1)[0])}) : null
      ]),
      note("Low "+formatINR(low)+" · High "+formatINR(high)+" · "+rows.length+" samples"),
      el("details",{},[el("summary",{text:"Daily observations"}),...rows.slice().reverse().map(([at,p])=>note(fmt(at)+" · "+formatINR(p)))])
    ]);
  }
  function dashboard(state,actions) {
    const site = state.site || {};
    const report = state.deal;
    const inv = state.investigation;
    const signals = report?.signals || [];
    const tab = state.dealTab || "Overview";
    const level = resolveLevel(state,report,signals);
    const fallbackVerdict = {high:"Repeated discrepancies",review:"Worth a closer look",clear:"No flags in checked items",
      scanning:state.investigating ? "Checking store & archive…" : "Checking locally…", idle:report ? "Limited evidence" : "Check before you buy"}[level] || "Limited evidence";
    let effectiveLevel = level;
    let headline = !state.dealBusy && report?.verdict?.headline ? report.verdict.headline : fallbackVerdict;
    let verdictDetail = !state.dealBusy && report?.verdict?.detail ? report.verdict.detail : null;
    const todayPaise = report?.prices?.at(-1)?.[1];
    const hasPriceData = todayPaise != null && !Number.isNaN(Number(todayPaise));
    const hasLocalMedian = report?.median != null;
    const invMedian = inv?.wayback?.status === "prices_found" && inv?.wayback?.median_paise != null
      ? Number(inv.wayback.median_paise)
      : null;
    const hasInvMedian = invMedian != null && !Number.isNaN(invMedian);
    const da = inv?.deal_assessment && typeof inv.deal_assessment === "object"
      ? inv.deal_assessment
      : null;
    if (!state.dealBusy && inv && signals.length === 0 && !hasLocalMedian) {
      if (da) {
        headline = da.headline || headline;
        verdictDetail = da.summary || verdictDetail;
        if (da.verdict_code === "overpriced_vs_market" || da.verdict_code === "above_archived") {
          effectiveLevel = "review";
        } else if (da.verdict_code === "good_deal") {
          effectiveLevel = inv.overall_band === "established_footprint" ? "clear" : "review";
        } else {
          effectiveLevel = inv.overall_band === "low_public_trail" || inv.overall_band === "verify_carefully"
            ? "review"
            : "idle";
        }
      } else if (hasInvMedian && hasPriceData) {
        const diff = Number(todayPaise) - invMedian;
        if (diff > 0) {
          headline = "Above archived price";
          verdictDetail = inv.price_comparison_note || inv.takeaway || null;
          effectiveLevel = "review";
        } else if (diff < 0) {
          headline = "Below archived price";
          verdictDetail = inv.price_comparison_note || inv.takeaway || null;
          effectiveLevel = inv.overall_band === "established_footprint" ? "clear" : "review";
        } else {
          headline = "Matches archived price";
          verdictDetail = inv.price_comparison_note || inv.takeaway || null;
          effectiveLevel = inv.overall_band === "low_public_trail" || inv.overall_band === "verify_carefully" ? "review" : "idle";
        }
      } else {
        headline = inv.headline || headline;
        verdictDetail = inv.takeaway || verdictDetail;
        if (inv.overall_band === "low_public_trail" || inv.overall_band === "verify_carefully") {
          effectiveLevel = "review";
        }
      }
    }
    const marketLowRaw = da?.market_lowest_paise != null ? Number(da.market_lowest_paise) : null;
    const marketLow = marketLowRaw != null && !Number.isNaN(marketLowRaw) && marketLowRaw > 0 ? marketLowRaw : null;
    const codDiff = report?.payment && report.payment.cod != null && report.payment.online != null
      ? report.payment.cod - report.payment.online
      : null;
    const codExtra = codDiff == null ? "—"
      : codDiff > 0 ? "+" + formatINR(codDiff)
      : codDiff < 0 ? formatINR(codDiff)
      : "Same";
    const refPaise = report?.reference;
    const claimedOffPct = refPaise != null && refPaise > todayPaise
      ? Math.round((1 - todayPaise / refPaise) * 100)
      : null;
    const domainAgeDays = inv?.domain && inv.domain.status !== "unavailable" && inv.domain.age_days != null
      ? Number(inv.domain.age_days)
      : null;
    const hasDomainAge = domainAgeDays != null && !Number.isNaN(domainAgeDays) && domainAgeDays >= 0;
    const shortDomainAge = hasDomainAge
      ? (domainAgeDays >= 365
          ? `${Math.floor(domainAgeDays / 365)} ${Math.floor(domainAgeDays / 365) === 1 ? "yr" : "yrs"}`
          : `${domainAgeDays} ${domainAgeDays === 1 ? "day" : "days"}`)
      : null;
    const tile2Label = hasLocalMedian ? "Usual"
      : marketLow != null ? "Market low"
      : hasInvMedian ? "Archived"
      : (refPaise != null && refPaise > todayPaise) ? "Listed MRP"
      : "Usual";
    const tile2Value = hasLocalMedian ? formatINR(report.median)
      : marketLow != null ? formatINR(marketLow)
      : hasInvMedian ? formatINR(invMedian)
      : (refPaise != null && refPaise > todayPaise) ? formatINR(refPaise)
      : "—";
    const tile3Label = codDiff != null ? "COD extra"
      : (marketLow != null && hasInvMedian) ? "Archived"
      : shortDomainAge != null ? "Domain age"
      : (claimedOffPct != null && claimedOffPct > 0) ? "Claimed off"
      : "COD extra";
    const tile3Value = codDiff != null ? codExtra
      : (marketLow != null && hasInvMedian) ? formatINR(invMedian)
      : shortDomainAge != null ? shortDomainAge
      : (claimedOffPct != null && claimedOffPct > 0) ? `${claimedOffPct}%*`
      : "—";
    let heroSource = report?.historySource;
    if (!state.dealBusy && inv && !hasLocalMedian) {
      const parts = [
        Number(da?.market_offer_count || 0) > 0 ? "Live market" : null,
        hasInvMedian ? "Wayback archive" : (Number(inv.wayback?.snapshot_count || 0) > 0 ? "Web archive" : null),
        inv.domain?.status && inv.domain.status !== "unavailable" ? "RDAP" : null,
        inv.web?.status === "found" ? "Web search" : null,
      ].filter(Boolean);
      heroSource = { kind: "community", label: parts.length ? parts.join(" · ") : "Public web signals" };
    }
    const mrpCalloutText = !state.dealBusy ? buildMrpCalloutText(da) : null;
    const metrics = hasPriceData ? el("div",{className:"ds-metrics"},[
      el("div",{className:"ds-metric"},[
        el("span",{className:"ds-metric-k",text:"Today"}),
        el("strong",{className:"ds-metric-v",text:formatINR(todayPaise)})
      ]),
      el("div",{className:"ds-metric"},[
        el("span",{className:"ds-metric-k",text:tile2Label}),
        el("strong",{className:"ds-metric-v",text:tile2Value})
      ]),
      el("div",{className:"ds-metric"},[
        el("span",{className:"ds-metric-k",text:tile3Label}),
        el("strong",{className:"ds-metric-v",text:tile3Value})
      ])
    ]) : null;
    function toggle(field,title) {
      return el("button",{className:"ds-toggle",type:"button",role:"switch","aria-checked":String(!!site[field]),
        disabled:state.configuring,onclick:()=>actions.configure(field,!site[field])},[title,el("span",{"aria-hidden":"true"})]);
    }
    const findings = signals.map((s,i)=>el("details",{className:"dl-card ds-finding",open:tab==="Evidence" || i===0 || s.strong},[
      el("summary",{},[el("b",{text:i+1}),s.title]),note(s.reason),
      s.linked ? button("Show on page",()=>actions.focusDeal(i)) : null
    ]));
    const isCheckoutLike = /\/(checkout|cart|basket|pay)\b|checkout|order summary|cart/i.test(
      (site.url || "") + " " + (state.context?.pageTitle || "")
    );
    const isLiveHttpsProduct = Boolean(site.url && /^https:\/\//i.test(site.url) && !isCheckoutLike);
    const localBtn = button(
      state.dealBusy && !state.investigating ? "Checking…" : "Check deal locally",
      () => actions.checkDeal(),
      isCheckoutLike || isLiveHttpsProduct ? "secondary" : "primary",
      state.dealBusy
    );
    const reviewBtn = button(
      "Review this offer",
      () => actions.startLocalScan(),
      isCheckoutLike && !isLiveHttpsProduct ? "primary" : "secondary"
    );
    const heroActions = isLiveHttpsProduct
      ? el("div", { className: "ds-hero-actions" }, [
          button(
            state.investigating ? "Checking store & archive…" : "Check store & past prices",
            () => actions.investigateStore(),
            "primary",
            state.dealBusy
          ),
          el("div", { className: "ds-hero-subactions" }, [localBtn, reviewBtn]),
        ])
      : el(
          "div",
          { className: "ds-hero-actions" },
          isCheckoutLike ? [reviewBtn, localBtn] : [localBtn, reviewBtn]
        );
    const heroHint = isLiveHttpsProduct
      ? "Checks domain age, Wayback past prices & web footprint for this public URL. No inputs read."
      : "Quick local check stays on-device · Offer review checks masked checkouts or timers.";
    const hero = el("section",{className:"dl-card ds-hero ds-"+effectiveLevel,"aria-live":"polite"},[
      el("div",{className:"ds-split"},[label(site.host || state.context.siteLabel),
        el("span",{className:"ds-tag",text:site.enabled ? "Auto Shield on" : "Manual"})]),
      el("h1",{text:headline}),
      verdictDetail ? note(verdictDetail) : null,
      note(report ? (report.heading || "Current page") + " · "+signals.length+" flag"+(signals.length===1?"":"s")
        : "Check visible prices and paid extras on this device. No upload."),
      metrics,
      mrpCalloutText ? el("div", { className: "ds-mrp-callout", text: mrpCalloutText }) : null,
      sourcePill(heroSource),
      report?.simulation ? label("Simulated shop") : null,
      heroActions,
      !inv ? el("p",{className:"ds-hero-hint",text:heroHint}) : null
    ]);
    const controls = el("details",{className:"dl-card ds-options"},[
      el("summary",{className:"ds-options-head"},[
        el("span",{className:"ds-options-title",text:"Site controls & settings"}),
        el("span",{className:"ds-options-pill",text:site.dark ? "Dark" : "Light"})
      ]),
      el("div",{className:"ds-options-body"},[
        site.supported ? toggle("enabled","Auto Shield") : note("Open an HTTPS shop and click the DarkLens icon to enable automatic checks."),
        site.supported ? note("On this host, automatically check visible offers and save local price samples. No screenshots or Gemini calls.") : null,
        site.enabled ? toggle("alerts","Floating alerts") : null,
        site.supported ? toggle("marks","Mark findings on the page") : null,
        toggle("dark","Dark theme"),
        toggle("sharedHistory","Shared anonymous history"),
        note("Public product pages only — never checkouts, carts, or personal inputs."),
        button("Clear all scan history",()=>{
          if (global.confirm("Remove saved offer and countdown history for all sites?")) actions.checkDeal(true);
        })
      ])
    ]);
    const nav = el("nav",{className:"ds-nav","aria-label":"Deal details"},["Overview","Evidence","History"].map(name=>
      el("button",{type:"button",text:name,"aria-pressed":String(tab===name),onclick:()=>actions.dealTab(name)})));
    const pay = report?.payment;
    const payment = pay ? el("section",{className:"dl-card ds-pay"},[label("Observed totals"),
      el("div",{className:"ds-split"},["online","cod"].map(key=>el("div",{},[
        label(key==="cod"?"COD":"Online"),el("strong",{text:formatINR(pay[key])}),
        pay[key+"Days"]!=null ? note(pay[key+"Days"]+" day estimate") : null
      ]))),note("Compare the same cart and destination.")]) : null;
    const notes = (report?.notes || []).filter(n=>!signals.some(s=>s.reason===n) && !n.startsWith("Simulated shop"));
    const summary = notes.length ? el("section",{className:"dl-card ds-summary"},[
      label("Observations"), ...notes.map(note)
    ]) : null;
    const invErrorCard = !inv && state.investigationError
      ? el("section", { className: "dl-card ds-inline-warn", role: "status" }, [
          label("Store & archive check"),
          note(state.investigationError),
        ])
      : null;
    const trustCard = buildTrustCard(inv);
    const waybackCard = buildWaybackCard(inv);
    const marketCard = buildMarketCard(inv, hasPriceData ? Number(todayPaise) : null);
    const webNotesCard = buildWebNotesCard(inv);
    const scopeItems = [scopeLimitFor(report?.historySource)];
    if (Array.isArray(inv?.limitations)) {
      for (const item of inv.limitations) {
        if (item && !scopeItems.includes(item)) scopeItems.push(item);
      }
    }
    const scopeNote = el("div",{className:"ds-scope"},scopeItems.map(note));
    const viewAllFlags = tab==="Overview" && signals.length > 1
      ? el("button",{type:"button",className:"dl-btn dl-btn-secondary dl-btn-sm ds-view-all",text:"View all "+signals.length+" flags",onclick:()=>actions.dealTab("Evidence")})
      : null;
    const tacticsCard = buildTacticsCard(inv, findings, Boolean(report || inv), viewAllFlags);
    if (tab==="History") {
      const wbRows = waybackChartRows(inv, todayPaise);
      const historyVisual = wbRows
        ? chart(wbRows, { kind: "community", label: "Wayback Machine + today" })
        : report?.prices?.length
          ? chart(report.prices, report.historySource)
          : el("section",{className:"dl-card ds-summary"},[sourcePill(report?.historySource),
              note("Check a single product to start a local price history.")]);
      return [hero,nav,invErrorCard,historyVisual,waybackCard,summary,controls];
    }
    if (tab==="Evidence") return [hero,nav,invErrorCard,tacticsCard,marketCard,webNotesCard,payment,summary,scopeNote];
    return [hero,nav,invErrorCard,marketCard,tacticsCard,waybackCard,trustCard,webNotesCard,payment,summary,scopeNote,controls];
  }
  global.DarkLensDashboard = dashboard;
})(window);
