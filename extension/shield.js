/* Top-frame isolated world. Runs after an explicit check or a site opt-in. */
(() => {
  "use strict";
  if (globalThis.__darkLensShield) return;
  globalThis.__darkLensShield = true;
  const site = "shield:" + location.protocol + "//" + location.hostname;
  const deals = globalThis.DarkLensDeals;
  const parse = globalThis.DarkLensParse;
  let prefs = {}, report = null, targets = [], host, layer, toast, timer, hideTimer;
  let lastKey, lastEnd, lastClaimEnd, lastUrl, busy, pending, suspended = false, generation = 0;
  let openUntil = 0;
  const seen = new Set();
  const send = msg => chrome.runtime.sendMessage(msg).catch(()=>false);
  const badge = (level,count=0) => send({dl:"badge",level,count});
  const visible = node => node && node.getClientRects().length && getComputedStyle(node).visibility === "visible";
  const amount = node => parse.findAmounts(node?.innerText || "")[0]?.paise;
  const money = parse.formatPaise;

  function inspect(data) {
    const findings = [];
    const links = [];
    const elements = [...document.querySelectorAll("p,span,label,small,strong,div,td,li,h2,h3,del,s,b")].slice(0,3500);
    const snippets = elements.filter(el => el.childElementCount <= 4 && el.textContent.length < 180 && visible(el));
    const match = re => snippets.find(el=>re.test(el.innerText));
    const anchors = {
      timer:/\b(?:ends|expires|remaining|valid\s+(?:until|till)|until|till)\b/i,
      expiry:/\b(?:ends|expires|remaining|valid\s+(?:until|till)|until|till)\b/i,
      final:/final day|today only|ends today|ends tonight/i, stock:/only \d+ .*left/i,
      delivery:/delivery|delivered|arrives/i, payment:/total due|grand total|amount payable/i
    };
    function add(signal,node) {
      findings.push({...signal, linked:!!node});
      links.push(node);
    }
    for (const s of data.signals) {
      const node = s.kind === "price" ?
        document.querySelector('del,s,[itemprop="price"],.sale-price,.product-price,.price-item--sale,.price-current,.price') :
        (anchors[s.kind] ? match(anchors[s.kind]) : null);
      add(s, visible(node) ? node : null);
    }
    const EXTRA_RE = /cover|insurance|protection|gift.?wrap|donation|warranty|care\+|protect\+|add.?on|tip\b|optional/i;
    const seenExtras = new Set();
    const extraContainer = (box) => {
      const candidates = [];
      if (box.labels && box.labels[0]) candidates.push(box.labels[0]);
      const enclosingLabel = box.closest && box.closest("label");
      if (enclosingLabel && enclosingLabel !== candidates[0]) candidates.push(enclosingLabel);
      for (const cand of candidates) {
        if (visible(cand) && EXTRA_RE.test(cand.innerText || cand.textContent || "") && amount(cand) > 0) return cand;
      }
      let cur = box.parentElement;
      for (let depth = 0; depth < 3 && cur && cur !== document.body; depth++) {
        const txt = cur.innerText || cur.textContent || "";
        if (txt.length >= 160) break;
        if (visible(cur) && EXTRA_RE.test(txt) && amount(cur) > 0) return cur;
        cur = cur.parentElement;
      }
      return null;
    };
    for (const box of document.querySelectorAll('input[type="checkbox"]:checked')) {
      const container = extraContainer(box);
      if (!container || seenExtras.has(container)) continue;
      const cost = amount(container);
      if (cost > 0) {
        seenExtras.add(container);
        add({kind:"extra", title:"Paid extra selected", reason:"A "+money(cost)+" option is currently selected. Check whether you want it."}, container);
      }
    }
    const SUB_RE = /\b(?:subscribe\s*(?:&|and)\s*save|auto[- ]?deliver|monthly\s+plan|recurring)\b/i;
    const ONE_TIME_RE = /\b(?:one[- ]?time|single\s+purchase|buy\s+once)\b/i;
    const optionTarget = (el) => {
      if (el.labels && el.labels[0] && visible(el.labels[0])) return el.labels[0];
      const lbl = el.closest && el.closest("label");
      if (lbl && visible(lbl)) return lbl;
      if (visible(el)) return el;
      const p = el.parentElement;
      return p && visible(p) && (p.innerText || p.textContent || "").length < 160 ? p : null;
    };
    const optionText = (el, target) =>
      String((target && (target.innerText || target.textContent)) || el.getAttribute?.("aria-label") || el.innerText || el.textContent || "").trim();
    const selectedOpts = [...document.querySelectorAll('input[type="radio"]:checked,[role="radio"][aria-checked="true"],[aria-pressed="true"]')];
    const unselectedOpts = [...document.querySelectorAll('input[type="radio"]:not(:checked),[role="radio"][aria-checked="false"],[aria-pressed="false"],[role="tab"][aria-selected="false"]')];
    let subTarget = null;
    for (const el of selectedOpts) {
      const target = optionTarget(el);
      if (target && SUB_RE.test(optionText(el, target))) {
        subTarget = target;
        break;
      }
    }
    if (subTarget && unselectedOpts.some((el) => {
      const target = optionTarget(el);
      return target && ONE_TIME_RE.test(optionText(el, target));
    })) {
      add({
        kind: "subscription",
        title: "Auto-delivery selected by default",
        reason: "A recurring subscription option is selected instead of one-time purchase. Check before adding to cart.",
        strong: false
      }, subTarget);
    }
    if (!findings.some((f) => f.kind === "stock")) {
      const VIEWER_RE = /\b\d{1,4}\+?\s*(?:people|shoppers|users|customers)\s+(?:are\s+)?(?:viewing|watching|looking\s+at|have\s+this\s+in\s+(?:their\s+)?cart)/i;
      const SOLD_RE = /\b\d{1,4}\+?\s*(?:sold|bought|ordered)\s+in\s+(?:the\s+)?(?:last|past)\s+\d*\s*(?:mins?|minutes?|hrs?|hours?|days?)/i;
      const URGENCY_RE = /\b(?:only\s+\d{1,3}\s+(?:units?\s+|items?\s+|pieces?\s+)?left(?:\s+in\s+stock)?|hurry[,!]?\s*(?:only|selling|almost)|selling\s+(?:out\s+)?fast|almost\s+gone|low\s+stock)\b/i;
      for (const node of snippets) {
        const txt = String(node.innerText || node.textContent || "").trim().replace(/\s+/g, " ");
        const m = txt.match(VIEWER_RE) || txt.match(SOLD_RE) || txt.match(URGENCY_RE);
        if (m) {
          add({
            kind: "scarcity",
            title: "Unverified urgency or viewer claim",
            reason: 'The page displays "' + m[0].slice(0, 100) + '". A browser cannot verify live stock or viewer counts.',
            strong: false
          }, node);
          break;
        }
      }
    }
    const PAYMENT_INCENTIVE_RE = /\b(?:prepaid\s+only|no\s+cod|cod\s+not\s+available|(?:extra|additional)\s+(?:₹|rs\.?|inr)\s*\d+\s*(?:for|on)?\s*cod|pay\s+online\s*(?:&|and)\s*get\s+(?:an\s+)?extra\s+\d+%\s*off)\b/i;
    for (const node of snippets) {
      const txt = String(node.innerText || node.textContent || "").trim().replace(/\s+/g, " ");
      const m = txt.match(PAYMENT_INCENTIVE_RE);
      if (m) {
        add({
          kind: "payment_incentive",
          title: "Payment-method incentive shown",
          reason: 'Observed "' + m[0].slice(0, 100) + '". Compare final prepaid vs Cash on Delivery totals at checkout.',
          strong: false
        }, node);
        break;
      }
    }
    const fees = new Set();
    for (const node of snippets) {
      if (!/\b(?:fee|surcharge|handling charge|service charge)\b/i.test(node.innerText)) continue;
      const row = amount(node) ? node : node.parentElement;
      if (!row || row.innerText.length > 140 || fees.has(row) || !(amount(row)>0) || parse.findAmounts(row.innerText).length !== 1) continue;
      const style = getComputedStyle(node);
      let parent = node;
      while (parent && getComputedStyle(parent).backgroundColor === "rgba(0, 0, 0, 0)") parent = parent.parentElement;
      const contrast = parent && parse.contrastRatio(style.color,getComputedStyle(parent).backgroundColor);
      if (parseFloat(style.fontSize) <= 10 || (contrast && contrast < 3)) {
        fees.add(row);
        add({kind:"fee",title:"Hard-to-read fee",reason:money(amount(row))+" appears in small or low-contrast print. Check the fee before paying."},row);
      }
    }
    targets = links;
    const canBeClear = data.prices?.length >= 4 &&
      (data.dealQuality === "below_usual" || (data.dealQuality === "typical" && !data.unverifiedReference));
    const level = findings.some(f=>f.strong) ? "high" : findings.length ? "review" :
      canBeClear ? "clear" : "idle";
    return {...data, signals:findings, level};
  }

  function removeLayer() {
    clearTimeout(hideTimer);
    host?.remove();
    host = layer = toast = null;
  }
  function make(tag,text) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  }
  function locate() {
    if (!layer) return;
    for (const mark of layer.querySelectorAll(".mark")) {
      const rect = targets[mark.dataset.index]?.getBoundingClientRect();
      mark.hidden = !rect?.width || !rect?.height;
      if (!mark.hidden) Object.assign(mark.style,{left:rect.left-3+"px",top:rect.top-3+"px",
        width:rect.width+6+"px",height:rect.height+6+"px"});
    }
  }
  function draw(announce=false,focus=-1) {
    removeLayer();
    if (!report?.signals.length || suspended) return;
    host = make("darklens-notice");
    host.style.cssText = "all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483646!important";
    layer = host.attachShadow({mode:"closed"});
    layer.append(make("style",[
      ":host{color-scheme:light}*{box-sizing:border-box;font:14px/1.45 system-ui,sans-serif}",
      ".mark{position:absolute;border-radius:6px;outline:2px solid #c86409;pointer-events:none}",
      ".hot{outline-color:#c62828}.focus{outline:3px solid #245bff}",
      ".pin{position:absolute;left:-3px;top:-14px;border-radius:20px;background:#9d4604;color:white;text-align:center;font:bold 12px/17px system-ui;width:17px}",
      "aside{pointer-events:auto;position:fixed;top:16px;right:16px;width:min(316px,90vw);padding:16px;background:#fff;border:1px solid #d9e1ec;border-radius:16px;box-shadow:0 10px 42px #0a1a3840;color:#172338}",
      "small{font-weight:700;font-size:12px;color:#984105}strong{display:block;font-size:17px;font-weight:750;margin:7px 0}p{margin:0 0 12px}",
      "button{border:0;border-radius:8px;background:#194dd4;padding:8px 12px;color:white;font-weight:650;cursor:pointer}button+button{background:white;color:#42526c}"
    ].join("")));
    if (prefs.marks !== false || focus >= 0) {
      const marked = new Set();
      targets.forEach((target,i)=>{
        if (!target || marked.has(target) || (focus>=0 && focus!==i)) return;
        marked.add(target);
        const mark = make("div");
        mark.className = "mark"+(i===focus ? " focus" : report.signals[i].strong ? " hot" : "");
        mark.dataset.index = i;
        const pin = make("span",String(i+1));
        pin.className = "pin";
        mark.append(pin);
        layer.append(mark);
      });
    }
    const issue = report.signals.find(s=>s.strong) || report.signals[0];
    const signature = location.pathname+"|"+issue.kind;
    if (announce && prefs.alerts !== false && !seen.has(signature)) {
      seen.add(signature);
      toast = make("aside");
      toast.setAttribute("role","status");
      const open = make("button","View evidence");
      const dismiss = make("button","Dismiss");
      open.onclick = async event=>{
        if (!event.isTrusted) return;
        openUntil = Date.now()+5000;
        const opened = await send({dl:"open"});
        if (opened) { toast?.remove(); send({dl:"evidence"}); }
        else open.textContent = "Open the DarkLens toolbar icon";
      };
      dismiss.onclick = ()=>toast?.remove();
      toast.append(make("small","DARKLENS   /   LOCAL CHECK"),make("strong",issue.title),make("p",issue.reason),open,dismiss);
      layer.append(toast);
      hideTimer = setTimeout(()=>toast?.remove(),12000);
    }
    if (!toast && !layer.querySelector(".mark")) return removeLayer();
    document.documentElement.append(host);
    locate();
    // Move away from visible controls under the notification.
    if (toast) {
      const t = toast.getBoundingClientRect();
      const covered = [...document.querySelectorAll("input,button,select,textarea,a[href],[role=button]")].map(n=>n.getBoundingClientRect());
      const blocks = rect=>covered.some(r=>r.width && r.left<rect.right && r.right>rect.left && r.top<rect.bottom && r.bottom>rect.top);
      if (blocks(t)) {
        Object.assign(toast.style,{top:"auto",bottom:"16px"});
        if (blocks(toast.getBoundingClientRect())) toast.remove();
      }
    }
  }

  async function scan(manual=false) {
    await ready;
    if (busy) { pending=true; return busy; }
    if (document.hidden || (!manual && (!prefs.enabled || suspended))) return report;
    suspended = false;
    const revision = generation;
    busy = (async()=>{
      const raw = deals.readOffer();
      const now = Date.now();
      const entry = await deals.observe(raw,now);
      if (revision !== generation) return null;
      const sample = entry?.sample;
      const fees = raw.claims.filter(line=>/fee|surcharge|handling charge/i.test(line));
      const key = JSON.stringify([location.href,entry?.key,{...sample,at:null,end:null,claimEnd:null},raw.offset,fees,
        [...document.querySelectorAll('input[type=checkbox]:checked')].map(n=>[n.id,amount(n.labels?.[0])])]);
      const changed = Math.abs((sample?.end || 0)-(lastEnd || 0)) > 5000 ||
        Math.abs((sample?.claimEnd || 0)-(lastClaimEnd || 0)) > 5000;
      if (!manual && key===lastKey && !changed) {
        if (targets.some(node=>node && !node.isConnected)) {
          report = inspect({...report,signals:report.signals.filter(s=>!["extra","fee"].includes(s.kind))});
          draw();
        }
        locate();
        return report;
      }
      if (lastUrl !== location.href) seen.clear();
      lastUrl = location.href;
      await badge("scanning");
      const data = entry ? await deals.save(chrome.storage.local,entry,now) :
        {signals:[],notes:["No single product price could be isolated. Only visible extras and fee styles were checked."],rows:[],prices:[]};
      if (generation !== revision || lastUrl !== location.href) return null;
      lastKey = key;
      lastEnd = sample?.end;
      lastClaimEnd = sample?.claimEnd;
      report = inspect(data);
      draw(!manual);
      await badge(report.level,report.signals.length);
      await send({dl:"updated"});
      return report;
    })();
    try {return await busy;}
    finally {busy=null; if (pending) {pending=false; schedule();}}
  }
  function schedule() {
    if (timer || !prefs.enabled || document.hidden || suspended) return;
    timer = setTimeout(()=>{
      timer=null;
      scan().catch(()=>badge("idle"));
    },550);
  }
  const observer = new MutationObserver(records=>{
    if (records.some(r=>r.target !== document.documentElement)) schedule();
  });
  function watch() {
    observer.disconnect();
    if (prefs.enabled) {
      observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,
        attributeFilter:["checked","aria-checked","data-minutes"]});
      schedule();
    }
  }
  function reset() {
    openUntil=0; seen.clear();
    generation++;
    report = lastKey = lastEnd = lastClaimEnd = null;
    targets = [];
    clearTimeout(timer);
    timer=null;
    removeLayer();
    badge("idle");
    send({dl:"updated"});
  }
  const ready = chrome.storage.local.get(site).then(obj=>{prefs=obj[site] || {};watch();});
  chrome.storage.onChanged.addListener((changes,area)=>{
    if (area !== "local" || !changes[site]) return;
    const previous = prefs;
    prefs=changes[site].newValue || {};
    if (previous.enabled && !prefs.enabled) reset();
    else draw();
    watch();
  });
  document.addEventListener("change",schedule,true);
  document.addEventListener("visibilitychange",schedule);
  addEventListener("scroll",locate,true);
  addEventListener("resize",locate);
  chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
    if (msg.dl==="status") {
      respond(report && {...report, openEvidence:Date.now()<openUntil});
      openUntil = 0;
    }
    if (msg.dl==="scan" || msg.dl==="enable") {
      scan(msg.dl==="scan").then(respond,()=>respond(null));
      return true;
    }
    if (msg.dl==="focus") {
      targets[msg.index]?.scrollIntoView({block:"center",behavior:"smooth"});
      draw(false,msg.index);
      respond(true);
    }
    if (msg.dl==="pause") { generation++; suspended=true; removeLayer(); respond(true); }
    if (msg.dl==="resume") { if (suspended) { suspended=false; schedule(); draw(); } respond(true); }
    if (msg.dl==="clear") { reset(); respond(true); }
  });
})();
