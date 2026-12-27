/* Deliberately local. Observations contain numbers, booleans and an opaque product key.
 * The page cannot set observation times except on the explicit loopback simulator. */
(function (root) {
  "use strict";
  const P = root.DarkLensParse;
  const DAY = 86400000;
  const PREFIX = "deal:v1:";
  const money = P.formatPaise;
  const count = (n, unit) => n + " " + unit + (n === 1 ? "" : "s");

  // Injected in the active tab only. Never read typed values or send a screenshot.
  function readOffer() {
    const visible = el => el && el.getClientRects().length && getComputedStyle(el).visibility === "visible";
    const all = selectors => [...document.querySelectorAll(selectors)].filter(visible);
    const text = el => (el?.innerText || "").trim().replace(/\s+/g, " ").slice(0, 200);
    const one = selector => {
      const values = [...new Set(all(selector).map(text).filter(Boolean))];
      return values.length === 1 ? values[0] : "";
    };
    const title = one("h1");
    const sku = one('[itemprop="sku"],.product-sku');
    const price = one('[itemprop="price"],.sale-price,.product-price,.price-item--sale,.price-current') ||
      one(".price,.price-item--regular");
    const variants = all('select,[aria-pressed="true"],input[type=radio]:checked,input[type=checkbox]:checked,[data-variant].selected')
      .filter(el => /size|variant|pack|flavo[u]?r|colour|color|quantity|qty|subscription|plan/i.test(
        [el.name,el.id,el.className,el.getAttribute("aria-label"),el.closest("fieldset")?.querySelector("legend")?.textContent].join(" ")))
      .map(el => text(el.selectedOptions?.[0] || el.labels?.[0] || el));
    const quantity = one('[itemprop="quantity"],.quantity-value,.cart-quantity');
    const unknownQty = all('input[name*="quantity" i],input[name="qty" i],input[id*="quantity" i]').length && !quantity;
    const method = all('input[type=radio]:checked,[role=radio][aria-checked=true],option:checked')
      .map(el => text(el.labels?.[0] || el.closest("label") || el));
    const lines = document.body.innerText.slice(0, 50000).split(/\n+/).map(s => s.trim()).filter(s => s && s.length < 180);
    const demo = ["127.0.0.1","localhost"].includes(location.hostname) && location.pathname === "/offers.html";
    return {
      url: location.href, title, sku, price, variants, quantity, unknownQty, method,
      reference: one("del,s,.compare-at-price,.price-item--regular"),
      total: one(".grand-total,.order-total,#total,[data-order-total]"),
      claims: lines.filter(s => /fee|surcharge|handling charge|delivery|delivered|arrives|tomorrow|ends|expires|left|today|last chance|remaining|off\b/i.test(s)).slice(0, 40),
      offset: demo ? Number(document.body.dataset.minutes || 0) : null,
      hidden: document.hidden
    };
  }

  function amount(text) {
    const found = P.findAmounts(text || "");
    return found.length === 1 && Number.isSafeInteger(found[0].paise) && found[0].paise >= 0 ? found[0].paise : null;
  }
  function unique(items) {
    const set = [...new Set(items.filter(v => v != null))];
    return set.length === 1 ? set[0] : null;
  }

  async function observe(raw, now) {
    const price = amount(raw.price);
    if (raw.hidden || !raw.title || price == null || raw.unknownQty || raw.variants.some(v => !v)) return null;
    const url = new URL(raw.url);
    if (!/^https?:$/.test(url.protocol)) return null;
    for (const name of [...url.searchParams.keys()]) {
      if (/^(utm_.*|gclid|fbclid)$/i.test(name)) url.searchParams.delete(name);
    }
    url.searchParams.sort();
    // A visible SKU can follow the same product between product and checkout URLs.
    const identity = raw.sku ? [url.origin, raw.sku, url.searchParams.get("variant")] : [url.href];
    const id = JSON.stringify([identity, raw.title, raw.variants, raw.quantity]);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(id));
    const key = PREFIX + Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2,"0")).join("");
    const simulation = raw.offset !== null;
    const at = now + (simulation ? raw.offset * 60000 : 0);
    if (!Number.isSafeInteger(at)) return null;
    const clocks = raw.claims.filter(s => /sale|deal|offer|discount|promo/i.test(s) &&
      /ends|expires|left|remaining/i.test(s) && !/dispatch|delivery|ship/i.test(s));
    const relative = clocks.filter(s => !/\b(?:at|until)\s+\d|\b[ap]m\b/i.test(s));
    const seconds = unique(relative.map(s => P.countdownSeconds(s.match(/\b\d{1,3}:\d{2}(?::\d{2})?\b(?!\s*[ap]m)/i)?.[0])));
    const methods = raw.method.map(s => /\bcod\b|cash on delivery/i.test(s) ? "cod" :
      /\bprepaid\b|pay online|online payment|\bupi\b/i.test(s) ? "online" : null);
    const method = unique(methods);
    const delivery = raw.claims.filter(s => !/with online payment|with cod|if prepaid/i.test(s) && /delivery|delivered|arrives/i.test(s) && !/dispatch|ships|business|working/i.test(s));
    const eta = delivery.map(s => {
      if (/\d+\s*[-–]\s*\d+/.test(s)) return null;
      if (/tomorrow|next.day/i.test(s)) return 1;
      const m = s.match(/\b(\d{1,2})\s*days?\b/i);
      return m ? Number(m[1]) : null;
    }).filter(n => n != null);
    const scarcity = unique(raw.claims.map(s => s.match(/\bonly (\d{1,4}) (?:units? )?left\b/i)?.[1]));
    const sample = {
      at, price, reference: amount(raw.reference), total: amount(raw.total), method,
      end: seconds == null ? null : at + seconds * 1000,
      finalDay: raw.claims.some(s => /ends today|today only|final day|ends tonight/i.test(s)),
      stock: scarcity == null ? null : Number(scarcity), eta: unique(eta),
      conflicting: new Set(eta).size > 1, simulation
    };
    return { key, sample };
  }

  function assess(history) {
    const x = history.at(-1);
    const notes = [];
    const signals = [];
    let payment = null;
    function signal(kind, title, reason, strong = false) {
      signals.push({kind, title, reason, strong});
      notes.unshift(reason);
    }
    const daily = new Map();
    let extensions = 0, unchanged = 0, deadline = null;
    for (const row of history) {
      const date = Math.floor((row.at + 19800000) / DAY); // Indian calendar day
      daily.set(date, row);
      if (deadline && row.at >= deadline.end + 15000) {
        if (row.price === deadline.price) unchanged++;
        deadline = null;
      }
      if (row.end > row.at) {
        if (deadline && row.end > deadline.end + 5000) extensions++;
        if (!deadline || Math.abs(row.end - deadline.end) > 5000) deadline = row;
      }
    }
    const days = [...daily.values()];
    const previous = days.slice(0,-1).map(d => d.price).sort((a,b) => a-b);

    if (x.reference > x.price) notes.push(Math.round((1-x.price/x.reference)*100) + "% below the listed " + money(x.reference) + " reference price.");
    if (previous.length >= 3) {
      const mid = Math.floor(previous.length / 2);
      const median = Math.round((previous[mid] + previous[Math.floor((previous.length-1)/2)]) / 2);
      notes.push("Median on " + previous.length + " earlier sampled days: " + money(median) +
        ". Today is " + (x.price === median ? "the same." : money(Math.abs(median-x.price)) + (x.price < median ? " lower." : " higher.")));
    } else notes.push("Need 3 earlier sampled days to judge the usual price.");
    if (extensions) signal("timer","Deadline extended","Deadline moved later " + count(extensions,"time") + " before expiry.", extensions >= 2);
    if (unchanged) signal("expiry","Price held after expiry","Same price observed after " + count(unchanged,"deadline") + ".", unchanged >= 2);
    const repeated = days.filter(d => d.finalDay && d.price === x.price).length;
    if (repeated >= 2 && x.finalDay) signal("final","Recurring final-day offer","Final-day wording at this price on " + repeated + " sampled days.");
    const stockDays = days.filter(d => d.stock === x.stock).length;
    if (x.stock != null && stockDays > 1) signal("stock","Repeated stock claim","Same claim of " + x.stock + " left on " + stockDays + " days. Stock is unverified.");
    if (x.conflicting) signal("delivery","Different delivery estimates","Several delivery estimates are visible. Check the conditions.");
    if (x.eta != null) notes.push("Displayed delivery estimate: " + count(x.eta,"day") + ".");
    if (x.method && x.total != null) {
      notes.push((x.method === "cod" ? "COD" : "Online") + " total " + money(x.total) + ".");
      const other = history.findLast(r => r.method && r.method !== x.method && r.total != null &&
        r.price === x.price && x.at-r.at <= 15*60000);
      if (!other) notes.push("Switch payment method yourself and check again within 15 minutes. Keep the cart and destination unchanged.");
      else {
        const [cod, online] = x.method === "cod" ? [x,other] : [other,x];
        const diff = cod.total - online.total;
        notes.push("COD " + money(cod.total) + " vs online " + money(online.total) +
          (diff ? ". COD is " + money(Math.abs(diff)) + (diff > 0 ? " more." : " less.") : ". Same total."));
        payment = {cod:cod.total, online:online.total, codDays:cod.eta, onlineDays:online.eta};
        if (diff) signals.push({kind:"payment", title:"Payment totals differ", reason:notes.at(-1), strong:false});
        if (cod.eta != null && online.eta != null) notes.push("Delivery estimates: COD " + cod.eta + " vs online " + count(online.eta,"day") + ".");
      }
    }
    const last = history.slice(0,-1).findLast(r => (r.method === x.method || !r.method) && r.eta != null && x.at-r.at <= 15*60000);
    if (last && x.eta != null && x.eta !== last.eta) signal("delivery","Delivery estimate changed","Displayed estimate changed from " + last.eta + " to " + count(x.eta,"day") + ".");
    if (x.simulation) notes.unshift("Simulated shop · sample after each change.");
    if (x.reference > x.price && previous.length >= 3 &&
        previous.filter(p=>p === x.price).length > previous.length / 2) {
      signal("price","This price is common","The current price matches most earlier sampled days despite the displayed markdown.");
    }
    return { signals, payment, simulation:x.simulation, prices:days.slice(-30).map(d=>[d.at,d.price]),
      heading: money(x.price) + " · " + count(daily.size,"sampled day"), notes,
      rows: days.slice(-7).reverse().map(d => new Date(d.at).toLocaleDateString("en-IN",{timeZone:"Asia/Kolkata"}) + " · " + money(d.price)) };
  }

  async function save(storage, entry, now) {
    const all = await storage.get(null);
    const others = Object.keys(all).filter(k => k.startsWith(PREFIX) && k !== entry.key)
      .sort((a,b) => all[b].saved - all[a].saved);
    const remove = others.filter((k,i) => i >= 39 || all[k].saved < now-90*DAY);
    if (remove.length) await storage.remove(remove);
    const prior = all[entry.key]?.saved >= now-90*DAY ? all[entry.key].samples : [];
    const x = entry.sample;
    const samples = prior.filter(r => r.simulation === x.simulation && r.at >= x.at-90*DAY && r.at < x.at).slice(-119);
    samples.push(x);
    await storage.set({[entry.key]: {saved:now, samples}});
    return assess(samples);
  }

  function create(session) {
    return {
      async scan() {
        const tab = await root.DarkLensAdapterBase.activeTab(session);
        const [frame] = await session.chrome.scripting.executeScript({target:{tabId:tab.id}, func:readOffer});
        const now = session.now();
        const entry = await observe(frame.result, now);
        if (!entry) return {heading:"Couldn’t isolate a product", notes:["Open one product with a visible name and INR price. Ambiguous prices or quantities are skipped."], rows:[]};
        return save(session.storage, entry, now);
      },
      async clear() {
        const keys = Object.keys(await session.storage.get(null));
        await session.storage.remove(keys.filter(k => k.startsWith(PREFIX) || k.startsWith("scan:")));
      }
    };
  }
  root.DarkLensDeals = {create, observe, assess, save, readOffer};
  if (typeof module === "object") module.exports = root.DarkLensDeals;
})(globalThis);
