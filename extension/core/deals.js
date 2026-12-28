/* Deliberately local. Observations contain numbers, booleans and an opaque product key.
 * The page cannot set observation times except on the explicit loopback simulator. */
(function (root) {
  "use strict";
  const P = root.DarkLensParse;
  const DAY = 86400000;
  const PREFIX = "deal:v1:";
  const money = P.formatPaise;
  const count = (n, unit) => n + " " + unit + (n === 1 ? "" : "s");

  const MONTHS = {
    jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3,
    may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7,
    sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11
  };
  const DEADLINE_CUE_RE = /\b(?:ends?|ending|expires?|expiring|valid\s+(?:until|till|through|for)|until|till|within|left|remaining|countdown|timer|hurry|last\s+chance|cutoff|cut-off|closes?|closing|reserved\s+for|holding\s+(?:your|for))\b/i;
  const PRIVATE_PATH_RE = /\/(checkout|cart|basket|payment|pay|billing|account|profile|order|orders)\b/i;

  function isPublicOfferUrl(url, raw) {
    if (!url || raw?.hasPrivateInputs === true) return false;
    let parsed;
    try {
      parsed = new URL(String(url));
    } catch (_) {
      return false;
    }
    if (!/^https?:$/.test(parsed.protocol)) return false;
    if (PRIVATE_PATH_RE.test(parsed.pathname)) return false;
    return true;
  }

  function isDemoHost(urlOrHost) {
    if (!urlOrHost) return false;
    let host = String(urlOrHost);
    if (/^https?:\/\//i.test(host)) {
      try { host = new URL(host).hostname; } catch (_) { return false; }
    }
    return host === "127.0.0.1" || host === "localhost";
  }

  function istDayKey(at) {
    const shifted = new Date(at + 19800000);
    return shifted.getUTCFullYear() + "-" +
      String(shifted.getUTCMonth() + 1).padStart(2, "0") + "-" +
      String(shifted.getUTCDate()).padStart(2, "0");
  }

  function classifyClaim(text) {
    if (/dispatch|ships?\s+(?:today|within)|order\s+within.*(?:delivery|tomorrow|dispatch)|delivery\s+by/i.test(text)) return "same_day_dispatch";
    if (/free\s+(?:delivery|shipping)|shipping\s+(?:offer|deal|discount)/i.test(text)) return "free_delivery";
    if (/coupon|voucher|promo\s*code|bundle/i.test(text)) return "coupon_or_bundle";
    if (/reserved|reservation|holding\s+your\s+(?:cart|items?)/i.test(text)) return "cart_reservation";
    if (/sale|deal|offer|discount|promo|price\s+drop|flash|off\b/i.test(text)) return "price_promotion";
    return "other";
  }

  function parseTzOffset(tz, at) {
    if (!tz) return -new Date(at).getTimezoneOffset();
    const up = tz.trim().toUpperCase();
    if (up === "IST") return 330;
    if (up === "UTC" || up === "GMT" || up === "Z") return 0;
    const m = up.match(/^([+-])(\d{2}):?(\d{2})$/);
    if (!m) return null;
    const h = Number(m[2]), min = Number(m[3]);
    if (h > 14 || min > 59) return null;
    return (m[1] === "-" ? -1 : 1) * (h * 60 + min);
  }

  function to24Hour(hour, ampm) {
    if (ampm) {
      if (hour < 1 || hour > 12) return null;
      const pm = ampm[0].toLowerCase() === "p";
      if (pm && hour < 12) return hour + 12;
      if (!pm && hour === 12) return 0;
      return hour;
    }
    return hour >= 0 && hour <= 23 ? hour : null;
  }

  function parseDateDeadline(text, at) {
    const dmy = text.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s*,?\s*(\d{4})\b/i);
    const mdy = !dmy && text.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\s*,?\s*(\d{4})\b/i);
    const iso = !dmy && !mdy && text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
    const m = dmy || mdy || iso;
    if (!m) return null;
    let year, month, day;
    if (dmy) { day = Number(m[1]); month = MONTHS[m[2].toLowerCase()]; year = Number(m[3]); }
    else if (mdy) { month = MONTHS[m[1].toLowerCase()]; day = Number(m[2]); year = Number(m[3]); }
    else { year = Number(m[1]); month = Number(m[2]) - 1; day = Number(m[3]); }
    const check = new Date(Date.UTC(year, month, day));
    if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month || check.getUTCDate() !== day) return null;

    const after = text.slice(m.index + m[0].length);
    const before = text.slice(0, m.index);
    let hour = 23, minute = 59, second = 59, tz = null;
    const t12After = after.match(/^(?:\s*(?:,|at|T)\s*|\s+)(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?\s*([ap])\.?m\.?(?:\s*(IST|UTC|GMT|Z|[+-]\d{2}:?\d{2}))?(?![A-Za-z0-9])/i);
    const t24After = !t12After && after.match(/^(?:\s*(?:,|at|T)\s*|\s+)(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(IST|UTC|GMT|Z|[+-]\d{2}:?\d{2}))?(?![A-Za-z0-9])/i);
    const tzOnlyAfter = !t12After && !t24After && after.match(/^\s*(IST|UTC|GMT|Z|[+-]\d{2}:?\d{2})(?![A-Za-z0-9])/i);
    const t12Before = !t12After && !t24After && before.match(/(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?\s*([ap])\.?m\.?(?:\s*(IST|UTC|GMT|Z|[+-]\d{2}:?\d{2}))?\s*(?:on|,)?\s*$/i);
    const t24Before = !t12After && !t24After && !t12Before && before.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(IST|UTC|GMT|Z|[+-]\d{2}:?\d{2}))?\s*(?:on|,)?\s*$/i);
    const tm = t12After || t24After || t12Before || t24Before;
    if (tm) {
      const is12 = tm === t12After || tm === t12Before;
      hour = to24Hour(Number(tm[1]), is12 ? tm[4] : null);
      minute = tm[2] == null ? 0 : Number(tm[2]);
      second = tm[3] == null ? 0 : Number(tm[3]);
      tz = is12 ? tm[5] : tm[4];
      if (hour == null || minute > 59 || second > 59) return null;
    } else if (tzOnlyAfter) {
      tz = tzOnlyAfter[1];
    }
    const offsetMin = parseTzOffset(tz, at);
    if (offsetMin == null) return null;
    const ms = Date.UTC(year, month, day, hour, minute, second) - offsetMin * 60000;
    return Number.isSafeInteger(ms) && ms > at ? ms : null;
  }

  function parseClockDeadline(text, at) {
    const m12 = text.match(/(?:(?:at|until|till|by|before)\s+)?\b(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?\s*([ap])\.?m\.?(?:\s*(IST|UTC|GMT|Z|[+-]\d{2}:?\d{2}))?(?![A-Za-z0-9])/i);
    const m24Prep = !m12 && text.match(/\b(?:at|until|till|by|before)\s+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(IST|UTC|GMT|Z|[+-]\d{2}:?\d{2}))?(?![A-Za-z0-9])/i);
    const m24Tz = !m12 && !m24Prep && text.match(/\b(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(IST|UTC|GMT|Z|[+-]\d{2}:?\d{2})(?![A-Za-z0-9])/i);
    const m = m12 || m24Prep || m24Tz;
    if (!m) return null;
    const is12 = m === m12;
    const hour = to24Hour(Number(m[1]), is12 ? m[4] : null);
    const minute = m[2] == null ? 0 : Number(m[2]);
    const second = m[3] == null ? 0 : Number(m[3]);
    const tz = is12 ? m[5] : m[4];
    if (hour == null || minute > 59 || second > 59) return null;
    const offsetMin = parseTzOffset(tz, at);
    if (offsetMin == null) return null;
    const shifted = new Date(at + offsetMin * 60000);
    let ms = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate(), hour, minute, second) - offsetMin * 60000;
    if (ms <= at && /\btomorrow\b/i.test(text)) ms += DAY;
    return Number.isSafeInteger(ms) && ms > at ? ms : null;
  }

  function parseRelativeSeconds(text) {
    if (/\b(?:at|until|till|by|before)\s+\d{1,2}:\d{2}\b|\b\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?(?![a-z])/i.test(text)) return null;
    const colon = text.match(/\b(\d{1,3}:\d{2}(?::\d{2})?)\b(?!\s*(?:[ap]\.?m\.?|IST|UTC|GMT|[+-]\d{2}:?\d{2}))/i);
    if (colon) {
      const secs = P.countdownSeconds(colon[1]);
      return secs != null && secs > 0 ? secs : null;
    }
    const hm = text.match(/\b(\d{1,3})\s*(?:h|hrs?|hours?)\s*(\d{1,2})\s*(?:m|mins?|minutes?)(?:\s*(\d{1,2})\s*(?:s|secs?|seconds?))?\b/i);
    if (hm) {
      const secs = Number(hm[1]) * 3600 + Number(hm[2]) * 60 + Number(hm[3] || 0);
      return secs > 0 && secs <= 30 * 86400 ? secs : null;
    }
    const hOnly = text.match(/(?:\b(?:in|within|for)\s+(\d{1,3})\s*(?:h|hrs?|hours?)\b|\b(\d{1,3})\s*(?:hrs?|hours?)\s*(?:left|remaining)\b)/i);
    if (hOnly) {
      const secs = Number(hOnly[1] || hOnly[2]) * 3600;
      return secs > 0 && secs <= 30 * 86400 ? secs : null;
    }
    const mOnly = text.match(/(?:\b(?:in|within|for)\s+(\d{1,3})\s*(?:m|mins?|minutes?)(?:\s*(\d{1,2})\s*(?:s|secs?|seconds?))?\b|\b(\d{1,3})\s*(?:mins?|minutes?)\s*(?:left|remaining)\b)/i);
    if (mOnly) {
      const secs = Number(mOnly[1] || mOnly[3]) * 60 + Number(mOnly[2] || 0);
      return secs > 0 && secs <= 30 * 86400 ? secs : null;
    }
    return null;
  }

  function parseDeadline(text, at) {
    if (!text || /demo\s*time/i.test(text)) return null;
    const dated = parseDateDeadline(text, at);
    if (dated != null) return dated;
    const clocked = parseClockDeadline(text, at);
    if (clocked != null) return clocked;
    const secs = parseRelativeSeconds(text);
    return secs != null ? at + secs * 1000 : null;
  }

  function extractDeadlines(claims, at) {
    const list = Array.isArray(claims) ? claims : [];
    const found = [];
    const used = new Set();
    for (let i = 0; i < list.length; i++) {
      if (used.has(i)) continue;
      const cur = list[i] || "";
      const curEnd = parseDeadline(cur, at);
      const curType = classifyClaim(cur);
      const curHasCue = DEADLINE_CUE_RE.test(cur);
      if (curEnd != null && (curType !== "other" || curHasCue)) {
        if (curType === "other" && i + 1 < list.length && !used.has(i + 1)) {
          const next = list[i + 1] || "";
          if (parseDeadline(next, at) == null && (classifyClaim(next) !== "other" || DEADLINE_CUE_RE.test(next))) {
            const pair = cur + " " + next;
            const pairEnd = parseDeadline(pair, at);
            if (pairEnd != null) {
              found.push({ end: pairEnd, claimType: classifyClaim(pair) });
              used.add(i + 1);
              continue;
            }
          }
        }
        found.push({ end: curEnd, claimType: curType });
        continue;
      }
      if (i + 1 < list.length && !used.has(i + 1)) {
        const next = list[i + 1] || "";
        const nextEnd = parseDeadline(next, at);
        const nextType = classifyClaim(next);
        if (curEnd == null && nextEnd != null && nextType === "other" && (curHasCue || curType !== "other")) {
          const pair = cur + " " + next;
          const pairEnd = parseDeadline(pair, at);
          if (pairEnd != null && (DEADLINE_CUE_RE.test(pair) || classifyClaim(pair) !== "other")) {
            found.push({ end: pairEnd, claimType: classifyClaim(pair) });
            used.add(i + 1);
            continue;
          }
        }
        if (curEnd != null && nextEnd == null && (DEADLINE_CUE_RE.test(next) || nextType !== "other")) {
          const pair = cur + " " + next;
          const pairEnd = parseDeadline(pair, at);
          if (pairEnd != null && (DEADLINE_CUE_RE.test(pair) || classifyClaim(pair) !== "other")) {
            found.push({ end: pairEnd, claimType: classifyClaim(pair) });
            used.add(i + 1);
          }
        }
      }
    }
    return found;
  }

  function extractStructuredProduct(jsonLdTexts, metaMap, pageUrl) {
    const out = { title: "", sku: "", price: "" };
    const typeList = (node) => {
      const t = node && node["@type"];
      if (typeof t === "string") return [t.toLowerCase()];
      return Array.isArray(t) ? t.filter((v) => typeof v === "string").map((v) => v.toLowerCase()) : [];
    };
    const isProduct = (node) => typeList(node).includes("product");
    const isProductGroup = (node) => typeList(node).includes("productgroup");
    const variantParam = (() => {
      if (!pageUrl) return "";
      try { return new URL(String(pageUrl)).searchParams.get("variant") || ""; } catch (_) { return ""; }
    })();
    const toInr = (value, currency) => {
      const cur = String(currency || "").trim().toUpperCase();
      if (cur && cur !== "INR" && cur !== "₹" && cur !== "RS" && cur !== "RS.") return "";
      if (typeof value === "number" && Number.isFinite(value) && value >= 0) return "₹" + value;
      if (typeof value === "string") {
        const clean = value.trim();
        if (/^\d+(?:,\d+)*(?:\.\d{1,2})?$/.test(clean)) return "₹" + clean;
        const found = P.findAmounts(clean);
        if (found.length === 1) return found[0].amount;
      }
      return "";
    };
    const matchesVariant = (obj) => {
      if (!variantParam || !obj || typeof obj !== "object") return false;
      const needle = String(variantParam);
      for (const field of [obj.sku, obj.url, obj["@id"]]) {
        if (field != null && String(field).includes(needle)) return true;
      }
      return false;
    };
    const extractOfferPrice = (offers) => {
      const list = Array.isArray(offers) ? offers : offers ? [offers] : [];
      if (variantParam && list.length > 1) {
        const matched = list.filter(matchesVariant);
        if (matched.length === 1) {
          const mp = toInr(matched[0].price, matched[0].priceCurrency);
          if (mp) return mp;
        }
      }
      const inStock = list.filter((o) => o && /InStock/i.test(String(o.availability || "")));
      const pool = inStock.length ? inStock : list;
      const prices = new Set();
      for (const offer of pool) {
        if (!offer || typeof offer !== "object") continue;
        const oType = String(offer["@type"] || "").toLowerCase();
        if (oType === "aggregateoffer") {
          if (offer.lowPrice != null && offer.highPrice != null && String(offer.lowPrice) === String(offer.highPrice)) {
            const p = toInr(offer.lowPrice, offer.priceCurrency);
            if (p) prices.add(p);
          } else {
            return "";
          }
          continue;
        }
        const p = toInr(offer.price, offer.priceCurrency);
        if (p) prices.add(p);
      }
      return prices.size === 1 ? [...prices][0] : "";
    };
    const products = [];
    const groups = [];
    const visit = (node) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) { node.forEach(visit); return; }
      if (isProductGroup(node)) { groups.push(node); return; }
      if (isProduct(node)) products.push(node);
      if (Array.isArray(node["@graph"])) visit(node["@graph"]);
    };
    for (const raw of (jsonLdTexts || [])) {
      try { visit(JSON.parse(raw)); } catch (_) {}
    }
    const normText = (v) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").toLowerCase() : "");
    const normSku = (v) => (typeof v === "string" || typeof v === "number" ? String(v).trim().toLowerCase() : "");
    const normUrl = (v) => {
      if (typeof v !== "string") return "";
      const s = v.trim();
      if (!s) return "";
      try {
        const u = new URL(s);
        return (u.origin + u.pathname + u.search).toLowerCase();
      } catch (_) {
        return s.toLowerCase();
      }
    };
    const rawTitle = (v) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, 200) : "");
    const rawSku = (v) => (typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, 100) : "");
    const sameProduct = (a, b) => {
      const na = normText(a && a.name), nb = normText(b && b.name);
      if (na && nb && na === nb) return true;
      const sa = normSku(a && a.sku), sb = normSku(b && b.sku);
      if (sa && sb && sa === sb) return true;
      return false;
    };
    const allSameProduct = (list) => {
      if (list.length <= 1) return true;
      const seen = [list[0]];
      const remaining = list.slice(1);
      let changed = true;
      while (remaining.length && changed) {
        changed = false;
        for (let i = remaining.length - 1; i >= 0; i--) {
          if (seen.some((s) => sameProduct(s, remaining[i]))) {
            seen.push(remaining[i]);
            remaining.splice(i, 1);
            changed = true;
          }
        }
      }
      return remaining.length === 0;
    };
    const productMatchesGroup = (prod, group) => {
      const gName = normText(group && group.name);
      const pName = normText(prod && prod.name);
      if (gName && pName && pName === gName) return true;
      const pSku = normSku(prod && prod.sku);
      const pUrl = normUrl(prod && prod.url);
      const variants = Array.isArray(group && group.hasVariant) ? group.hasVariant : [];
      for (const v of variants) {
        if (!v || typeof v !== "object") continue;
        const vName = normText(v.name);
        const vSku = normSku(v.sku);
        const vUrl = normUrl(v.url);
        if (pName && vName && pName === vName) return true;
        if (pSku && vSku && pSku === vSku) return true;
        if (pUrl && vUrl && pUrl === vUrl) return true;
      }
      return false;
    };
    const resolveFromProductList = (list) => {
      const res = { title: "", sku: "", price: "" };
      if (!list.length) return res;
      const matched = variantParam
        ? list.filter((p) => matchesVariant(p) || (p && p.offers && (Array.isArray(p.offers) ? p.offers.some(matchesVariant) : matchesVariant(p.offers))))
        : [];
      const ordered = matched.length ? [...matched, ...list.filter((p) => !matched.includes(p))] : list;
      const candidatePrices = [];
      for (const prod of ordered) {
        if (!res.title && rawTitle(prod.name)) res.title = rawTitle(prod.name);
        if (!res.sku && rawSku(prod.sku)) res.sku = rawSku(prod.sku);
        const p = extractOfferPrice(prod.offers);
        if (p) candidatePrices.push(p);
      }
      if (candidatePrices.length === 1) {
        res.price = candidatePrices[0];
      } else if (candidatePrices.length > 1) {
        const uniq = new Set(candidatePrices);
        if (uniq.size === 1) {
          res.price = candidatePrices[0];
        } else if (matched.length === 1) {
          const mp = extractOfferPrice(matched[0].offers);
          if (mp) res.price = mp;
        } else {
          const byPaise = new Map();
          for (const cp of candidatePrices) {
            const found = P.findAmounts(cp);
            if (found.length === 1 && !byPaise.has(found[0].paise)) byPaise.set(found[0].paise, cp);
          }
          if (byPaise.size === 1) res.price = [...byPaise.values()][0];
        }
      }
      return res;
    };
    const resolveFromGroup = (group) => {
      const res = { title: "", sku: "", price: "" };
      if (typeof group.name === "string") res.title = rawTitle(group.name);
      const variants = Array.isArray(group.hasVariant) ? group.hasVariant : [];
      let chosen = null;
      if (variantParam && variants.length) {
        const hit = variants.filter((v) => matchesVariant(v) || (v && v.offers && (Array.isArray(v.offers) ? v.offers.some(matchesVariant) : matchesVariant(v.offers))));
        if (hit.length === 1) chosen = hit[0];
      }
      if (!chosen && variants.length === 1) {
        chosen = variants[0];
      }
      if (chosen) {
        if (!res.title && typeof chosen.name === "string") res.title = rawTitle(chosen.name);
        if (typeof chosen.sku === "string" || typeof chosen.sku === "number") res.sku = rawSku(chosen.sku);
        res.price = extractOfferPrice(chosen.offers);
      } else if (variants.length > 1) {
        const variantPrices = new Set();
        let allValid = true;
        for (const v of variants) {
          const vp = extractOfferPrice(v && v.offers);
          if (!vp) { allValid = false; break; }
          variantPrices.add(vp);
        }
        if (allValid && variantPrices.size === 1) {
          res.price = [...variantPrices][0];
        }
      }
      return res;
    };
    if (products.length >= 1 && groups.length === 0 && allSameProduct(products)) {
      const pRes = resolveFromProductList(products);
      out.title = pRes.title;
      out.sku = pRes.sku;
      out.price = pRes.price;
    } else if (groups.length === 1 && products.length === 0) {
      const gRes = resolveFromGroup(groups[0]);
      out.title = gRes.title;
      out.sku = gRes.sku;
      out.price = gRes.price;
    } else if (groups.length === 1 && products.length >= 1 && products.every((p) => productMatchesGroup(p, groups[0]))) {
      const gRes = resolveFromGroup(groups[0]);
      const pRes = resolveFromProductList(products);
      out.title = gRes.title || pRes.title;
      out.sku = gRes.sku || pRes.sku;
      out.price = gRes.price || pRes.price;
    }
    if (metaMap) {
      if (!out.title && metaMap["og:title"]) out.title = String(metaMap["og:title"]).trim().replace(/\s+/g, " ").slice(0, 200);
      if (!out.price && metaMap["product:price:amount"]) {
        out.price = toInr(metaMap["product:price:amount"], metaMap["product:price:currency"]);
      }
    }
    return out;
  }

  // Injected in the active tab only. Never read typed values or send a screenshot.
  function readOffer() {
    const visible = el => el && el.getClientRects().length && getComputedStyle(el).visibility === "visible";
    const visibleOrParent = el => el && (visible(el) || (el.classList?.contains("a-offscreen") && el.parentElement && visible(el.parentElement)));
    const all = (selectors, scope = document) => [...scope.querySelectorAll(selectors)].filter(visible);
    const text = el => {
      if (!el) return "";
      const raw = el.classList?.contains("a-offscreen") ? el.textContent : (el.innerText || el.textContent);
      return String(raw || "").trim().replace(/\s+/g, " ").slice(0, 200);
    };
    const isRecommendation = el => Boolean(
      el && el.closest && el.closest('.related,.related-products,.recommended,[class*="recommend" i],[class*="cross-sell" i],[class*="cross_sell" i],[class*="upsell" i],[class*="similar" i],[class*="goes-well" i],[id*="recommend" i],[id*="related" i]')
    );
    const one = (selector, scope = document, allowOffscreen = false) => {
      const filt = allowOffscreen ? visibleOrParent : visible;
      const values = [...new Set([...scope.querySelectorAll(selector)].filter(el => filt(el) && !isRecommendation(el)).map(text).filter(Boolean))];
      return values.length === 1 ? values[0] : "";
    };
    const firstPrice = (scope, selectors) => {
      for (const sel of selectors) {
        const allowOff = sel.includes(".a-offscreen");
        const val = one(sel, scope, allowOff);
        if (val && P.findAmounts(val).length === 1) return val;
      }
      return "";
    };
    let h1El = null;
    let title = one("h1");
    if (title) {
      h1El = all("h1").find(el => text(el) === title) || null;
    } else {
      const h1s = all("h1").filter(el => text(el));
      if (h1s.length > 1) {
        const mainH1s = all('main h1,[role="main"] h1').filter(el => text(el));
        const mainVals = [...new Set(mainH1s.map(text))];
        if (mainVals.length === 1) {
          title = mainVals[0];
          h1El = mainH1s[0];
        } else {
          const pool = mainH1s.length ? mainH1s : h1s;
          const sized = pool.map(el => ({ el, t: text(el), size: parseFloat(getComputedStyle(el).fontSize) || 0 }))
            .sort((a, b) => b.size - a.size);
          const topVals = [...new Set(sized.filter(s => s.size === sized[0].size).map(s => s.t))];
          if (topVals.length === 1) {
            title = topVals[0];
            h1El = sized[0].el;
          }
        }
      }
    }
    let heroScope = document;
    if (h1El) {
      const namedHero = h1El.closest('#dp-container,#centerCol,.product__info-wrapper,.product-info,.product-detail,.product-single,[itemtype*="Product"],main,[role="main"]');
      if (namedHero && namedHero !== document.body) {
        heroScope = namedHero;
      } else {
        let cur = h1El.parentElement;
        while (cur && cur !== document.body) {
          const rect = cur.getBoundingClientRect();
          if (rect.height > 0 && rect.height < 2600) heroScope = cur;
          else break;
          cur = cur.parentElement;
        }
      }
    }
    const priceSelectors = [
      '[itemprop="price"]',
      '.a-price:not([data-a-strike]) .a-offscreen',
      '.Nx9bqj.CxhGGd',
      '.price__sale .price-item--sale',
      '.price--on-sale .price-item--sale',
      '[data-product-price]',
      '.current-price',
      '.pdp-price',
      '.product-price__price',
      '.sale-price',
      '.product-price',
      '.product__price',
      '.price-item--sale',
      '.price-current',
      '.price',
      '.price-item--regular',
      '.money'
    ];
    const refSelectors = 'del,s,.compare-at-price,.price__regular .price-item--regular,.price-item--regular,.compare-price,[data-compare-price],.mrp,.strike-price,.basisPrice .a-offscreen,.a-price[data-a-strike] .a-offscreen,.yRaY8j';
    const pickReference = (scope, salePaise) => {
      if (salePaise == null) return "";
      const uniquePaise = new Set();
      for (const el of scope.querySelectorAll(refSelectors)) {
        const allowOff = Boolean(el.classList?.contains("a-offscreen"));
        const isVis = allowOff ? visibleOrParent(el) : visible(el);
        if (!isVis || isRecommendation(el)) continue;
        const found = P.findAmounts(text(el));
        if (found.length === 1 && Number.isSafeInteger(found[0].paise) && found[0].paise > salePaise) {
          uniquePaise.add(found[0].paise);
        }
      }
      return uniquePaise.size === 1 ? P.formatPaise([...uniquePaise][0]) : "";
    };
    let sku = one('[itemprop="sku"],.product-sku', heroScope) || one('[itemprop="sku"],.product-sku');
    let price = firstPrice(heroScope, priceSelectors) || firstPrice(document, priceSelectors);
    if (!title || !sku || !price) {
      const jsonLd = [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0, 12).map((s) => s.textContent || "");
      const metaMap = {};
      for (const prop of ["og:title", "product:price:amount", "product:price:currency"]) {
        const el = document.querySelector('meta[property="' + prop + '"],meta[name="' + prop + '"]');
        if (el && el.content) metaMap[prop] = el.content;
      }
      const fallback = extractStructuredProduct(jsonLd, metaMap, location.href);
      if (!title && fallback.title) title = fallback.title;
      if (!sku && fallback.sku) sku = fallback.sku;
      if (!price && fallback.price) price = fallback.price;
    }
    const variantEls = all('select,[aria-pressed="true"],input[type=radio]:checked,input[type=checkbox]:checked,[data-variant].selected')
      .filter(el => /size|variant|pack|flavo[u]?r|colour|color|quantity|qty|subscription|plan/i.test(
        [el.name,el.id,el.className,el.getAttribute("aria-label"),el.closest("fieldset")?.querySelector("legend")?.textContent].join(" ")));
    const variants = [];
    for (const el of variantEls) {
      const label = text(el.selectedOptions?.[0] || el.labels?.[0] || el) ||
        (el.getAttribute("aria-label") || el.getAttribute("title") || el.dataset?.variant || "").trim() ||
        (el.tagName === "INPUT" && (el.type === "radio" || el.type === "checkbox") && el.value && el.value.toLowerCase() !== "on" ? String(el.value).trim() : "");
      const isFormControl = el.tagName === "SELECT" || el.tagName === "INPUT";
      if (label || isFormControl) variants.push(label);
    }
    let quantity = one('[itemprop="quantity"],.quantity-value,.cart-quantity', heroScope) || one('[itemprop="quantity"],.quantity-value,.cart-quantity');
    const qtyInputs = all('input[name*="quantity" i],input[name="qty" i],input[id*="quantity" i]', heroScope);
    const allQtyInputs = qtyInputs.length ? qtyInputs : all('input[name*="quantity" i],input[name="qty" i],input[id*="quantity" i]');
    if (!quantity && allQtyInputs.length) {
      const vals = [...new Set(allQtyInputs.map(el => String(el.value || "").trim()).filter(v => /^\d{1,3}$/.test(v) && Number(v) >= 1))];
      if (vals.length === 1) quantity = vals[0];
    }
    const unknownQty = allQtyInputs.length > 0 && !quantity;
    const method = all('input[type=radio]:checked,[role=radio][aria-checked=true],option:checked')
      .map(el => text(el.labels?.[0] || el.closest("label") || el));
    const bodyText = String(document.body?.innerText || "").slice(0, 50000);
    const lines = bodyText.split(/\n+/).map(s => s.trim()).filter(s => s && s.length < 180);
    const claimRe = /fee|surcharge|handling charge|delivery|delivered|arrives|tomorrow|dispatch|ships?\b|order\s+within|ends|expires|valid\s+(?:until|till|through)|left|today|last chance|remaining|off\b|coupon|voucher|promo|bundle|reserved|reservation|holding\s+your|sale|deal|offer|discount|flash/i;
    const timeLikeRe = /\b\d{1,3}:\d{2}(?::\d{2})?\b|\b\d{1,3}\s*(?:h|hrs?|hours?|m|mins?|minutes?)\b|\b\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?(?![a-z])|\b\d{4}-\d{2}-\d{2}\b|\b(?:\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2})\b/i;
    const claims = [];
    for (let i = 0; i < lines.length && claims.length < 44; i++) {
      const s = lines[i];
      const keep = claimRe.test(s) ||
        (timeLikeRe.test(s) && ((i > 0 && claimRe.test(lines[i - 1])) || (i + 1 < lines.length && claimRe.test(lines[i + 1]))));
      if (keep) claims.push(s);
    }
    const timerEls = all('[role="timer"],[data-countdown],.countdown,.timer,.offer-timer');
    for (const el of timerEls) {
      if (claims.length >= 50) break;
      const val = text(el) || (el.getAttribute("data-countdown") || "").trim();
      if (!val) continue;
      const prevText = el.previousElementSibling ? text(el.previousElementSibling) : "";
      const parentText = el.parentElement ? text(el.parentElement) : "";
      const entry = prevText && !prevText.includes(val) && (prevText.length + val.length + 1) < 180 ? (prevText + " " + val).trim() :
        parentText && parentText.length < 180 && parentText.includes(val) ? parentText : val;
      if (entry && !claims.includes(entry)) claims.push(entry);
    }
    const demo = ["127.0.0.1","localhost"].includes(location.hostname) && location.pathname === "/offers.html";
    const privateInputEls = [
      ...document.querySelectorAll('input[type="password"],input[autocomplete*="cc-"],input[name*="card" i],input[name*="cvv" i]')
    ];
    const benignCardNameRe = /(?:gift|post|dis|loyalty|reward|wish|greeting|flash|product|promo)[_-]?card|card[_-]?(?:type|style|view|layout|id|title|name|label|count|index)/i;
    const hasPrivateInputs = privateInputEls.some((el) => {
      if (!el || String(el.type || "").toLowerCase() === "hidden") return false;
      const st = typeof getComputedStyle === "function" ? getComputedStyle(el) : null;
      if (st && (st.display === "none" || st.visibility === "hidden" || Number(st.opacity) === 0)) return false;
      if (typeof el.getClientRects === "function" && el.getClientRects().length === 0) return false;
      const isPassword = String(el.type || "").toLowerCase() === "password";
      const isCcAuto = /cc-/i.test(String((el.getAttribute && el.getAttribute("autocomplete")) || ""));
      const nameVal = String((el.getAttribute && el.getAttribute("name")) || el.name || "");
      if (isPassword || isCcAuto || /cvv/i.test(nameVal)) return true;
      return !benignCardNameRe.test(nameVal);
    });
    const saleFound = price ? P.findAmounts(price) : [];
    const salePaise = saleFound.length === 1 && Number.isSafeInteger(saleFound[0].paise) && saleFound[0].paise >= 0 ? saleFound[0].paise : null;
    const reference = salePaise != null
      ? (pickReference(heroScope, salePaise) || pickReference(document, salePaise))
      : (one(refSelectors, heroScope, true) || one(refSelectors, document, true));
    const footerLinks = [...document.querySelectorAll("footer a[href]")];
    const seenLinks = new Set(footerLinks);
    const links = footerLinks.slice(0, 800);
    if (links.length < 800) {
      for (const a of document.querySelectorAll("a[href]")) {
        if (seenLinks.has(a)) continue;
        links.push(a);
        if (links.length >= 800) break;
      }
    }
    const returnsLinkRe = /\b(?:return|refund|cancellation|exchange)(?:\s*(?:policy|&\s*refund|and\s*refund))?\b/i;
    const returnsBodyRe = /(?:return|refund|cancellation|exchange)\s+policy|\d+\s*-?\s*day\s+(?:return|refund|exchange)/i;
    const contactLinkRe = /\b(?:contact(?:\s+us)?|support|help\s*center|customer\s*care|reach\s*us)\b/i;
    const shippingLinkRe = /\b(?:shipping|delivery)(?:\s*(?:policy|info|details))?\b/i;
    const legalRe = /\b(?:privacy\s*policy|terms\s*(?:of\s*(?:service|use)|&\s*conditions|and\s*conditions)|grievance|gstin)\b/i;
    const noCodRe = /\b(?:no\s+cod|cod\s+not\s+available|prepaid\s+only)\b/i;
    const codRe = /\b(?:cash\s+on\s+delivery|cod\s+available|pay\s+on\s+delivery)\b/i;
    let has_returns_policy = returnsBodyRe.test(bodyText);
    let has_contact_info = false;
    let has_shipping_policy = false;
    let has_legal_policies = legalRe.test(bodyText);
    for (const a of links) {
      const href = String((a.getAttribute && a.getAttribute("href")) || a.href || "").trim();
      const label = String(a.innerText || a.textContent || (a.getAttribute && a.getAttribute("aria-label")) || "").trim();
      const combined = href + " " + label;
      if (!has_returns_policy && returnsLinkRe.test(combined)) has_returns_policy = true;
      if (!has_contact_info && (/^(?:mailto|tel):/i.test(href) || contactLinkRe.test(combined))) has_contact_info = true;
      if (!has_shipping_policy && shippingLinkRe.test(combined)) has_shipping_policy = true;
      if (!has_legal_policies && legalRe.test(combined)) has_legal_policies = true;
      if (has_returns_policy && has_contact_info && has_shipping_policy && has_legal_policies) break;
    }
    const has_cod_option = noCodRe.test(bodyText) ? false : (codRe.test(bodyText) ? true : null);
    const transparency = {
      is_https: location.protocol === "https:",
      has_returns_policy,
      has_contact_info,
      has_shipping_policy,
      has_legal_policies,
      has_cod_option
    };
    return {
      url: location.href, title, sku, price, variants, quantity, unknownQty, method,
      reference,
      total: one(".grand-total,.order-total,#total,[data-order-total]"),
      claims,
      offset: demo ? Number(document.body.dataset.minutes || 0) : null,
      hidden: document.hidden,
      hasPrivateInputs,
      transparency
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
    const productKey = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2,"0")).join("");
    const key = PREFIX + productKey;
    const isPublic = isPublicOfferUrl(raw.url, raw);
    const simulation = raw.offset !== null;
    const at = now + (simulation ? raw.offset * 60000 : 0);
    if (!Number.isSafeInteger(at)) return null;
    const deadlines = extractDeadlines(raw.claims, at);
    const pricePromoEnd = unique(deadlines.filter(d => d.claimType === "price_promotion").map(d => d.end));
    const dispatchEnd = unique(deadlines.filter(d => d.claimType === "same_day_dispatch").map(d => d.end));
    const uniqueClaimType = unique(deadlines.map(d => d.claimType));
    const uniqueClaimEnd = unique(deadlines.map(d => d.end));
    let claimType = null, claimEnd = null;
    if (uniqueClaimType && uniqueClaimEnd != null) {
      claimType = uniqueClaimType;
      claimEnd = uniqueClaimEnd;
    } else if (dispatchEnd != null) {
      claimType = "same_day_dispatch";
      claimEnd = dispatchEnd;
    } else if (pricePromoEnd != null) {
      claimType = "price_promotion";
      claimEnd = pricePromoEnd;
    }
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
      end: pricePromoEnd,
      claimType,
      claimEnd,
      finalDay: raw.claims.some(s => /ends today|today only|final day|ends tonight/i.test(s)),
      stock: scarcity == null ? null : Number(scarcity), eta: unique(eta),
      conflicting: new Set(eta).size > 1, simulation
    };
    return { key, productKey, isPublic, sample };
  }

  function buyOrWaitVerdict(report) {
    const signals = Array.isArray(report?.signals) ? report.signals : [];
    const dealQuality = report?.dealQuality || "insufficient";
    const hasTimerIssue = signals.some(s => s.kind === "timer" || s.kind === "expiry");
    const hasPriceSignal = signals.some(s => s.kind === "price");
    const hasPaymentGap = signals.some(s =>
      s.kind === "payment" ||
      (s.kind === "delivery" && /payment|cod|online/i.test((s.title || "") + " " + (s.reason || "")))
    );
    const hasChargeIssue = signals.some(s => s.kind === "extra" || s.kind === "fee");

    if (hasTimerIssue && (dealQuality === "typical" || dealQuality === "above_usual" || hasPriceSignal)) {
      return {
        code: "wait",
        headline: "No rush — consider waiting",
        detail: "This countdown moved or ended while the price stayed the same. There is no rush to buy right now.",
        tone: "high"
      };
    }
    if (dealQuality === "above_usual") {
      return {
        code: "above_usual",
        headline: "Higher than usual — consider waiting",
        detail: report?.median != null
          ? "Today's price is above the " + money(report.median) + " usual price we've seen. Waiting may save you money."
          : "Today's price is higher than the usual price we've seen.",
        tone: "review"
      };
    }
    if (hasPaymentGap) {
      return {
        code: "compare_payment",
        headline: "Compare payment terms first",
        detail: "Online payment and Cash on Delivery show different totals or delivery times. Compare both before you order.",
        tone: "review"
      };
    }
    if (hasChargeIssue) {
      return {
        code: "review_charges",
        headline: "Review charges before paying",
        detail: "An optional paid add-on is ticked or a fee is in small, faint print. Double-check the total before paying.",
        tone: "review"
      };
    }
    if (dealQuality === "below_usual" && signals.length === 0) {
      return {
        code: "favorable",
        headline: "Below observed usual price",
        detail: report?.median != null
          ? "Today's price is lower than the " + money(report.median) + " usual price we've seen, with no flags in checked items."
          : "Today's price is lower than the usual price we've seen, with no flags in checked items.",
        tone: "clear"
      };
    }
    return {
      code: "limited",
      headline: "Limited evidence so far",
      detail: signals.length > 0
        ? "A few claims on this page are worth checking. Open Evidence to see what we spotted."
        : "We don't have enough price history yet to tell if today's price is a good deal.",
      tone: "idle"
    };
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
    let dispatchDeadline = null, dispatchUpdate = null;
    for (const row of history) {
      const date = Math.floor((row.at + 19800000) / DAY); // Indian calendar day
      daily.set(date, row);
      if (deadline && row.at >= deadline.end + 15000) {
        if (row.at - deadline.end <= 7 * DAY && row.price === deadline.price) unchanged++;
        deadline = null;
      }
      if (row.end > row.at) {
        if (deadline && row.end > deadline.end + 5000) extensions++;
        if (!deadline || Math.abs(row.end - deadline.end) > 5000) deadline = row;
      }
      if (dispatchDeadline && row.at >= dispatchDeadline.claimEnd + 15000) {
        if (row.at - dispatchDeadline.claimEnd <= 7 * DAY && dispatchDeadline.eta != null && row.eta != null && row.eta > dispatchDeadline.eta) {
          dispatchUpdate = { from: dispatchDeadline.eta, to: row.eta, at: row.at };
        }
        dispatchDeadline = null;
      }
      if (row.claimType === "same_day_dispatch" && row.claimEnd > row.at) {
        if (!dispatchDeadline || Math.abs(row.claimEnd - dispatchDeadline.claimEnd) > 5000) dispatchDeadline = row;
      }
    }
    const days = [...daily.values()];
    const previous = days.slice(0,-1).map(d => d.price).sort((a,b) => a-b);
    let median = null;
    let dealQuality = "insufficient";
    const unverifiedReference = Boolean(x.reference > x.price && !previous.some(p => p >= x.reference));

    if (x.reference > x.price) notes.push(Math.round((1-x.price/x.reference)*100) + "% below the listed " + money(x.reference) + " reference price.");
    if (previous.length >= 3) {
      const mid = Math.floor(previous.length / 2);
      median = Math.round((previous[mid] + previous[Math.floor((previous.length-1)/2)]) / 2);
      notes.push("Median on " + previous.length + " earlier sampled days: " + money(median) +
        ". Today is " + (x.price === median ? "the same." : money(Math.abs(median-x.price)) + (x.price < median ? " lower." : " higher.")));
      if (x.price > median) {
        dealQuality = "above_usual";
        signal("price", "Higher than observed usual price",
          "Current price (" + money(x.price) + ") is " + money(x.price - median) + " above the " + money(median) + " median on " + previous.length + " earlier sampled days." +
          (x.reference > x.price ? " The listed " + money(x.reference) + " reference price is not verified by your history." : ""),
          false);
      } else if (x.price < median) {
        dealQuality = "below_usual";
      } else {
        dealQuality = "typical";
      }
    } else notes.push("Need 3 earlier sampled days to judge the usual price.");
    if (extensions) signal("timer","Deadline extended","Deadline moved later " + count(extensions,"time") + " before expiry.", extensions >= 2);
    if (unchanged) signal("expiry","Price held after expiry","Same price observed after " + count(unchanged,"deadline") + ".", unchanged >= 2);
    if (dispatchUpdate) {
      notes.push("Dispatch cutoff passed and the delivery estimate updated from " + dispatchUpdate.from + " to " + count(dispatchUpdate.to, "day") + ". Unchanged product price is expected.");
    }
    const repeated = days.filter(d => d.finalDay && d.price === x.price).length;
    const finalObs = history.filter(r => r.finalDay && r.price === x.price);
    const finalSpan = finalObs.length >= 2 ? finalObs.at(-1).at - finalObs[0].at : 0;
    if (repeated >= 2 && finalSpan >= 26 * 3600000 && x.finalDay) {
      signal("final","Recurring final-day offer","Final-day wording at this price on " + repeated + " sampled days.");
    }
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
        if (cod.eta != null && online.eta != null) {
          notes.push("Delivery estimates: COD " + cod.eta + " vs online " + count(online.eta,"day") + ".");
          if (Math.abs(cod.eta - online.eta) >= 2) {
            signal("delivery", "Delivery estimates differ by payment method",
              "COD shows " + count(cod.eta, "day") + " vs online " + count(online.eta, "day") +
              (diff === 0 ? " at the same total." : ".") + " Differences can reflect handling or courier rules.",
              false);
          }
        }
      }
    }
    const last = history.slice(0,-1).findLast(r => (r.method === x.method || !r.method) && r.eta != null && x.at-r.at <= 15*60000);
    const explainedByDispatch = dispatchUpdate && dispatchUpdate.at === x.at && last &&
      dispatchUpdate.from === last.eta && dispatchUpdate.to === x.eta;
    if (last && x.eta != null && x.eta !== last.eta && !explainedByDispatch) signal("delivery","Delivery estimate changed","Displayed estimate changed from " + last.eta + " to " + count(x.eta,"day") + ".");
    if (x.simulation) notes.unshift("Simulated shop · sample after each change.");
    if (x.reference > x.price && previous.length >= 3 &&
        previous.filter(p=>p === x.price).length > previous.length / 2) {
      signal("price","This price is common","The current price matches most earlier sampled days despite the displayed markdown.");
    }
    const historySource = previous.length >= 3
      ? { tier: "local", label: "Observed on your device", days: daily.size }
      : { tier: "cold_start", label: "Limited evidence (Day-1 visit)", days: daily.size };
    const report = { signals, payment, simulation:x.simulation, prices:days.slice(-30).map(d=>[d.at,d.price]),
      heading: money(x.price) + " · " + count(daily.size,"sampled day"), notes,
      rows: days.slice(-7).reverse().map(d => new Date(d.at).toLocaleDateString("en-IN",{timeZone:"Asia/Kolkata"}) + " · " + money(d.price)),
      reference: x.reference != null ? x.reference : null,
      dealQuality, median, unverifiedReference, historySource };
    report.verdict = buyOrWaitVerdict(report);
    return report;
  }

  function assessWithShared(localSamples, sharedSummary) {
    const base = assess(localSamples);
    const x = localSamples.at(-1);
    const daily = new Map();
    for (const row of localSamples) {
      daily.set(Math.floor((row.at + 19800000) / DAY), row);
    }
    const dailyCount = daily.size;
    const localPrevious = [...daily.values()].slice(0, -1).map(d => d.price);

    if (localPrevious.length >= 3) {
      const result = {
        ...base,
        historySource: { tier: "local", label: "Observed on your device", days: dailyCount }
      };
      result.verdict = buyOrWaitVerdict(result);
      return result;
    }

    if (sharedSummary && sharedSummary.quorum_met && sharedSummary.median_paise != null) {
      const isDemo = Boolean(sharedSummary.is_demo);
      const sourceName = isDemo ? "Demo community history" : "Community history";
      const totalObs = Number(sharedSummary.total_observations || 0);
      const sampledDays = Number(sharedSummary.sampled_days || 0);
      const historySource = {
        tier: isDemo ? "demo_seeded" : "community",
        label: (isDemo ? "Demo community sample" : "Community-observed") +
          " (" + totalObs + " checks across " + sampledDays + " days)",
        days: sampledDays,
        observations: totalObs
      };

      const signals = base.signals.slice();
      const notes = base.notes.filter(n => n !== "Need 3 earlier sampled days to judge the usual price.");
      const sharedMedian = sharedSummary.median_paise;
      let dealQuality = "typical";
      const unverifiedReference = Boolean(
        x.reference > x.price &&
        !localPrevious.some(p => p >= x.reference) &&
        !(sharedSummary.max_paise != null && sharedSummary.max_paise >= x.reference)
      );

      notes.push(
        sourceName + " median across " + count(sampledDays, "day") + " (" + count(totalObs, "check") + "): " +
        money(sharedMedian) + ". Today is " +
        (x.price === sharedMedian ? "the same." : money(Math.abs(sharedMedian - x.price)) + (x.price < sharedMedian ? " lower." : " higher."))
      );

      function addSharedSignal(kind, title, reason) {
        signals.push({ kind, title, reason, strong: false });
        notes.unshift(reason);
      }

      if (x.price > sharedMedian) {
        dealQuality = "above_usual";
        addSharedSignal(
          "price",
          "Higher than observed usual price",
          sourceName + ": current price (" + money(x.price) + ") is " + money(x.price - sharedMedian) +
            " above the " + money(sharedMedian) + " median across " + count(sampledDays, "day") + "." +
            (x.reference > x.price ? " The listed " + money(x.reference) + " reference price is not verified." : "")
        );
      } else if (x.price < sharedMedian) {
        dealQuality = "below_usual";
      } else {
        dealQuality = "typical";
      }

      const sharedDaily = Array.isArray(sharedSummary.daily) ? sharedSummary.daily : [];
      const commonInShared = sharedDaily.length >= 3
        ? sharedDaily.filter(d => d && d.median_paise === x.price).length > sharedDaily.length / 2
        : x.price === sharedMedian;
      if (x.reference > x.price && commonInShared && !signals.some(s => s.kind === "price" && s.title === "This price is common")) {
        addSharedSignal(
          "price",
          "This price is common",
          sourceName + " shows this price (" + money(x.price) + ") on most sampled days despite the displayed markdown."
        );
      }

      const hasLocalExtension = signals.some(s => s.kind === "timer");
      if (!hasLocalExtension && Number(sharedSummary.deadline_extensions || 0) >= 2) {
        const extCount = Number(sharedSummary.deadline_extensions);
        addSharedSignal(
          "timer",
          "Deadline extended",
          sourceName + " recorded deadline extensions " + count(extCount, "time") + " across earlier checks."
        );
      }

      let prices = base.prices;
      if (dailyCount < 2 && sharedDaily.length > 0) {
        const todayKey = istDayKey(x.at);
        const series = [];
        for (const pt of sharedDaily) {
          if (!pt || !pt.day_ist || pt.median_paise == null || pt.day_ist === todayKey) continue;
          const ts = Date.parse(pt.day_ist + "T12:00:00+05:30");
          if (Number.isFinite(ts)) series.push([ts, pt.median_paise]);
        }
        series.push([x.at, x.price]);
        prices = series.slice(-30);
      }

      const result = {
        ...base,
        signals,
        notes,
        prices,
        dealQuality,
        median: sharedMedian,
        unverifiedReference,
        historySource
      };
      result.verdict = buyOrWaitVerdict(result);
      return result;
    }

    const result = {
      ...base,
      historySource: { tier: "cold_start", label: "Limited evidence (Day-1 visit)", days: dailyCount }
    };
    result.verdict = buyOrWaitVerdict(result);
    return result;
  }

  function buildObservePayload(productKey, sample, report, isDemo) {
    if (!productKey || !sample) return null;
    const claimType = sample.claimType === "other" ? "other_or_ambiguous" : (sample.claimType || null);
    const deadlineMs = sample.claimEnd != null ? sample.claimEnd : (sample.end != null ? sample.end : null);
    const deadlineExtended = Boolean(report && Array.isArray(report.signals) && report.signals.some(s => s.kind === "timer"));
    return {
      product_key: productKey,
      price_paise: sample.price,
      reference_paise: sample.reference != null ? sample.reference : null,
      currency: "INR",
      claim_type: claimType,
      deadline_ms: deadlineMs,
      deadline_extended: deadlineExtended,
      is_demo: Boolean(isDemo)
    };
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
    const productKey = entry.productKey || (entry.key && entry.key.startsWith(PREFIX) ? entry.key.slice(PREFIX.length) : null);
    const isPublic = entry.isPublic !== undefined ? Boolean(entry.isPublic) : false;
    return Object.assign(assess(samples), { productKey, isPublic });
  }

  function create(session) {
    return {
      async scan() {
        const tab = await root.DarkLensAdapterBase.activeTab(session);
        const [frame] = await session.chrome.scripting.executeScript({target:{tabId:tab.id}, func:readOffer});
        const now = session.now();
        const raw = frame.result;
        const entry = await observe(raw, now);
        if (!entry) return {heading:"Couldn’t isolate a product", notes:["Open one product with a visible name and INR price. Ambiguous prices or quantities are skipped."], rows:[]};
        const localReport = await save(session.storage, entry, now);
        const isDemo = isDemoHost(raw.url);
        const optedInRes = session.storage ? await session.storage.get("sharedHistoryOptIn").catch(() => null) : null;
        const optedIn = optedInRes && typeof optedInRes.sharedHistoryOptIn === "boolean" ? optedInRes.sharedHistoryOptIn : undefined;
        const sharedEnabled = optedIn !== undefined ? optedIn : isDemo;
        if (sharedEnabled && entry.isPublic && entry.productKey && session.backendUrl && root.DarkLensApi) {
          const stored = await session.storage.get(entry.key).catch(() => null);
          const samples = stored && stored[entry.key] && Array.isArray(stored[entry.key].samples)
            ? stored[entry.key].samples
            : [entry.sample];
          const sharedSummary = await root.DarkLensApi.getHistory(session.backendUrl, entry.productKey, {
            demo: isDemo,
            fetchImpl: session.fetchImpl
          }).catch(() => null);
          if (optedIn === true) {
            const payload = buildObservePayload(entry.productKey, entry.sample, localReport, isDemo);
            if (payload) {
              await root.DarkLensApi.observeHistory(session.backendUrl, payload, {
                fetchImpl: session.fetchImpl
              }).catch(() => null);
            }
          }
          if (sharedSummary) {
            return Object.assign(assessWithShared(samples, sharedSummary), {
              productKey: entry.productKey,
              isPublic: entry.isPublic
            });
          }
        }
        return localReport;
      },
      async clear() {
        const keys = Object.keys(await session.storage.get(null));
        await session.storage.remove(keys.filter(k => k.startsWith(PREFIX) || k.startsWith("scan:")));
      }
    };
  }
  root.DarkLensDeals = {create, observe, assess, assessWithShared, buyOrWaitVerdict, isPublicOfferUrl, buildObservePayload, extractStructuredProduct, save, readOffer};
  if (typeof module === "object") module.exports = root.DarkLensDeals;
})(globalThis);
