/* Live start screen. All page strings are placed into text nodes. */
(function (global) {
  "use strict";
  const {el,formatINR} = global.DarkLensHelpers;
  const label = text=>el("div",{className:"ds-label",text});
  const note = text=>el("p",{className:"dl-subtitle",text});
  const button = (text,onclick,kind="secondary",disabled=false)=>el("button",{
    type:"button",className:"dl-btn dl-btn-"+kind,text,onclick,disabled
  });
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
    const signals = report?.signals || [];
    const tab = state.dealTab || "Overview";
    const level = resolveLevel(state,report,signals);
    const fallbackVerdict = {high:"Repeated discrepancies",review:"Worth a closer look",clear:"No flags in checked items",
      scanning:"Checking locally…", idle:report ? "Limited evidence" : "Check before you buy"}[level] || "Limited evidence";
    const headline = !state.dealBusy && report?.verdict?.headline ? report.verdict.headline : fallbackVerdict;
    const verdictDetail = !state.dealBusy && report?.verdict?.detail ? report.verdict.detail : null;
    const todayPaise = report?.prices?.at(-1)?.[1];
    const hasPriceData = todayPaise != null && !Number.isNaN(Number(todayPaise));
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
    const tile2Label = report?.median != null ? "Usual"
      : (refPaise != null && refPaise > todayPaise) ? "Listed MRP"
      : "Usual";
    const tile2Value = report?.median != null ? formatINR(report.median)
      : (refPaise != null && refPaise > todayPaise) ? formatINR(refPaise)
      : "—";
    const tile3Label = codDiff != null ? "COD extra"
      : (claimedOffPct != null && claimedOffPct > 0) ? "Claimed off"
      : "COD extra";
    const tile3Value = codDiff != null ? codExtra
      : (claimedOffPct != null && claimedOffPct > 0) ? `${claimedOffPct}%*`
      : "—";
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
    const localBtn = button(
      state.dealBusy ? "Checking…" : "Check deal locally",
      () => actions.checkDeal(),
      isCheckoutLike ? "secondary" : "primary",
      state.dealBusy
    );
    const reviewBtn = button(
      "Review this offer",
      () => actions.startLocalScan(),
      isCheckoutLike ? "primary" : "secondary"
    );
    const heroActions = el(
      "div",
      { className: "ds-hero-actions" },
      isCheckoutLike ? [reviewBtn, localBtn] : [localBtn, reviewBtn]
    );
    const hero = el("section",{className:"dl-card ds-hero ds-"+level,"aria-live":"polite"},[
      el("div",{className:"ds-split"},[label(site.host || state.context.siteLabel),
        el("span",{className:"ds-tag",text:site.enabled ? "Auto Shield on" : "Manual"})]),
      el("h1",{text:headline}),
      verdictDetail ? note(verdictDetail) : null,
      note(report ? (report.heading || "Current page") + " · "+signals.length+" flag"+(signals.length===1?"":"s")
        : "Check visible prices and paid extras on this device. No upload."),
      metrics,
      sourcePill(report?.historySource),
      report?.simulation ? label("Simulated shop") : null,
      heroActions,
      el("p",{className:"ds-hero-hint",text:"Quick local check stays on-device · Offer review checks masked checkouts or timers."})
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
    const scopeNote = el("div",{className:"ds-scope"},[note(scopeLimitFor(report?.historySource))]);
    const viewAllFlags = tab==="Overview" && signals.length > 1
      ? el("button",{type:"button",className:"dl-btn dl-btn-secondary dl-btn-sm ds-view-all",text:"View all "+signals.length+" flags",onclick:()=>actions.dealTab("Evidence")})
      : null;
    if (tab==="History") return [hero,nav,report?.prices?.length ? chart(report.prices,report.historySource) :
      el("section",{className:"dl-card ds-summary"},[sourcePill(report?.historySource),
        note("Check a single product to start a local price history.")]),summary,controls];
    if (tab==="Evidence") return [hero,nav,...findings,payment,summary,scopeNote];
    return [hero,nav,...findings,viewAllFlags,payment,summary,scopeNote,controls];
  }
  global.DarkLensDashboard = dashboard;
})(window);
