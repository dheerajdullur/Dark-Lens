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

  // Injected in the active tab only. Never read typed values or send a screenshot.
  function readOffer() {
    const visible = el => el && el.getClientRects().length && getComputedStyle(el).visibility === "visible";
    const all = selectors => [...document.querySelectorAll(selectors)].filter(visible);
    const text = el => (el?.innerText || "").trim().replace(/\s+/g, " ").slice(0, 200);
    const one = selector => {
      const values = [...new Set(all(selector).map(text).filter(Boolean))];
      return values.length === 1 ? values[0] : "";
    };
    let title = one("h1");
    if (!title) {
      const h1s = all("h1").filter(el => text(el));
      if (h1s.length > 1) {
        const mainH1s = all('main h1,[role="main"] h1').filter(el => text(el));
        const mainVals = [...new Set(mainH1s.map(text))];
        if (mainVals.length === 1) title = mainVals[0];
        else {
          const pool = mainH1s.length ? mainH1s : h1s;
          const sized = pool.map(el => ({ t: text(el), size: parseFloat(getComputedStyle(el).fontSize) || 0 }))
            .sort((a, b) => b.size - a.size);
          const topVals = [...new Set(sized.filter(s => s.size === sized[0].size).map(s => s.t))];
          if (topVals.length === 1) title = topVals[0];
        }
      }
    }
    const sku = one('[itemprop="sku"],.product-sku');
    const price = one('[itemprop="price"],.sale-price,.product-price,.price-item--sale,.price-current') ||
      one(".price,.price-item--regular");
    const variantEls = all('select,[aria-pressed="true"],input[type=radio]:checked,input[type=checkbox]:checked,[data-variant].selected')
      .filter(el => /size|variant|pack|flavo[u]?r|colour|color|quantity|qty|subscription|plan/i.test(
        [el.name,el.id,el.className,el.getAttribute("aria-label"),el.closest("fieldset")?.querySelector("legend")?.textContent].join(" ")));
    const variants = [];
    for (const el of variantEls) {
      const label = text(el.selectedOptions?.[0] || el.labels?.[0] || el) ||
        (el.getAttribute("aria-label") || el.getAttribute("title") || el.dataset?.variant || "").trim();
      const isFormControl = el.tagName === "SELECT" || el.tagName === "INPUT";
      if (label || isFormControl) variants.push(label);
    }
    const quantity = one('[itemprop="quantity"],.quantity-value,.cart-quantity');
    const unknownQty = all('input[name*="quantity" i],input[name="qty" i],input[id*="quantity" i]').length && !quantity;
    const method = all('input[type=radio]:checked,[role=radio][aria-checked=true],option:checked')
      .map(el => text(el.labels?.[0] || el.closest("label") || el));
    const lines = document.body.innerText.slice(0, 50000).split(/\n+/).map(s => s.trim()).filter(s => s && s.length < 180);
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
    return {
      url: location.href, title, sku, price, variants, quantity, unknownQty, method,
      reference: one("del,s,.compare-at-price,.price-item--regular"),
      total: one(".grand-total,.order-total,#total,[data-order-total]"),
      claims,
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
    return { signals, payment, simulation:x.simulation, prices:days.slice(-30).map(d=>[d.at,d.price]),
      heading: money(x.price) + " · " + count(daily.size,"sampled day"), notes,
      rows: days.slice(-7).reverse().map(d => new Date(d.at).toLocaleDateString("en-IN",{timeZone:"Asia/Kolkata"}) + " · " + money(d.price)),
      dealQuality, median, unverifiedReference };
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
