"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
require("../extension/core/parse");
require("../extension/adapters/errors");
const {recheckOf} = require("../extension/adapters/comparisonProvider");
require("../extension/core/api");
const {observe, assess, assessWithShared, buyOrWaitVerdict, isPublicOfferUrl, extractStructuredProduct, save, create, readOffer} = require("../extension/core/deals");
const day = 86400000;
const now = Date.UTC(2026,11,21,6);
const raw = {
  title:"Cocoa bars", url:"https://example.test/shop?variant=1", price:"₹89", reference:"₹225",
  quantity:"2", variants:["Milk"], offset:null, method:["Pay online"], total:"₹89",
  claims:["Delivery in 1 day", "Offer ends in 15:00", "Today only", "Only 2 left"]
};
function capture(changes={}, time=now) {
  return observe({...raw,...changes},time);
}
const notes = rows => assess(rows.map(r=>r.sample)).notes.join(" ");
test("tracking tags don't split history, variants and quantities do", async () => {
  const first = await capture();
  assert.equal(first.key,(await capture({url:raw.url+"&utm_source=test"})).key);
  for (const change of [{quantity:"3"},{variants:["Dark"]},{url:"https://example.test/shop?variant=2"}]) {
    assert.notEqual(first.key,(await capture(change)).key);
  }
  assert.doesNotMatch(JSON.stringify(first), /Cocoa|Milk|example|Delivery|Pay online/);
  for (const change of [{price:"₹89 or ₹99"},{unknownQty:true},{hidden:true},{title:""}]) {
    assert.equal(await capture(change),null);
  }
});
test("same SKU carries the delivery promise across matching pages on one shop",async()=>{
  const product=await capture({sku:"B3",method:[],url:"https://example.test/item"});
  const checkout=await capture({sku:"B3",claims:["Delivery in 7 days"],url:"https://example.test/pay"},now+10000);
  assert.equal(product.key,checkout.key);
  assert.match(notes([product,checkout]), /changed from 1 to 7 days/);
  assert.notEqual(product.key,(await capture({sku:"B3",url:"https://other.test/item"})).key);
});
test("one daily sample despite refreshes, rolling median excludes today", async () => {
  const rows = await Promise.all([0,1,2,3,4].map(i=>capture({},now+i*1000)));
  assert.match(notes(rows),/Need 3 earlier/);
  for (let i=1;i<=3;i++) rows.push(await capture({},now+i*day));
  assert.match(notes(rows), /Today is the same/);
  assert.match(notes(rows), /Final-day wording at this price on 4/);
  assert.match(notes(rows), /Same claim of 2 left on 4/);
  assert.match(notes(rows), /after 3 deadline/);
});
test("distinguish a renewed timer, absent timer, and genuine price increase", async () => {
  const first = await capture();
  const shifted = await capture({},now+60000);
  assert.match(notes([first,shifted]), /Deadline moved later 1/);
  const noClock = await capture({claims:[]});
  const higher = await capture({price:"₹225",claims:[]}, now+day);
  assert.doesNotMatch(notes([first,higher]), /Same price|moved later/);
  assert.doesNotMatch(notes([noClock,shifted]), /Same price|moved later/);
  assert.equal((await capture({claims:["Dispatch ends in 15:00"]})).sample.end,null);
});
test("payment comparison expires and distinguishes display claims from deliveries", async () => {
  const first = await capture();
  const cod = {method:["Cash on delivery"],total:"₹208",claims:["Delivery in 7 days"]};
  const second = await capture(cod, now+1000);
  assert.match(notes([first,second]), /COD is ₹119 more.*COD 7 vs online 1/);
  assert.doesNotMatch(notes([first,await capture(cod,now+day)]), /COD is/);
  assert.match(notes([await capture({claims:["Next day delivery","Delivery in 7 days"]})]),/Several delivery/);
});
test("history bounds and clear leave other extension preferences intact",async () => {
  const data = {locale:"en","scan:old":{}};
  const storage = {get:async()=>data,set:async obj=>Object.assign(data,obj),remove:async keys=>keys.forEach(k=>delete data[k])};
  for(let i=0;i<42;i++) await save(storage,await capture({quantity:String(i)}),now+i);
  assert.equal(Object.keys(data).length,42);
  const item=await capture();
  for(let i=0;i<125;i++) await save(storage,await capture({},now+100+i),now+100+i);
  assert.equal(data[item.key].samples.length,120);
  await save(storage,await capture({},now+91*day),now+91*day);
  assert.equal(data[item.key].samples.length,1);
  await create({storage}).clear();
  assert.deepEqual(data,{locale:"en"});
});
test("delivery fees and duplicate rows don't invent a discount",()=>{
  const book = {label:"Book",amount:"₹100"};
  const bill = (lines,total)=>({page:{lines,controls:[]},result:{money:{due_now_paise:total}}});
  const first = bill([book],10000);
  const more = recheckOf(first,bill([book,{label:"Delivery",amount:"₹50"}],15000));
  assert.equal(more.coupled_discount_delta_paise,0);
  assert.match(more.three_year_note,/Delivery added ₹50/);
  assert.equal(recheckOf(bill([book,book],20000),first).three_year_note,"Book removed ₹100");
});
test("above-median price with unverified reference emits price signal and never falsely clears", async () => {
  const rows = [
    await capture({price:"₹79", reference:"₹225", claims:[]}, now),
    await capture({price:"₹79", reference:"₹225", claims:[]}, now + day),
    await capture({price:"₹79", reference:"₹225", claims:[]}, now + 2 * day),
    await capture({price:"₹89", reference:"₹225", claims:[]}, now + 3 * day)
  ];
  const result = assess(rows.map(r => r.sample));
  assert.equal(result.dealQuality, "above_usual");
  assert.equal(result.median, 7900);
  assert.equal(result.unverifiedReference, true);
  assert.ok(result.signals.some(s => s.kind === "price" && s.title === "Higher than observed usual price"));
  assert.match(result.notes.join(" "), /above the ₹79 median on 3 earlier sampled days.*not verified by your history/);

  const insufficient = assess(rows.slice(0, 3).map(r => r.sample));
  assert.equal(insufficient.dealQuality, "insufficient");
  assert.equal(insufficient.median, null);

  const lowerRows = rows.slice(0, 3).concat(await capture({price:"₹69", reference:"₹225", claims:[]}, now + 3 * day));
  const lowerResult = assess(lowerRows.map(r => r.sample));
  assert.equal(lowerResult.dealQuality, "below_usual");
  assert.equal(lowerResult.signals.length, 0);
});
test("equal-total COD vs online with different delivery estimates emits independent delivery signal", async () => {
  const online = await capture({price:"₹499", reference:"", method:["Pay online"], total:"₹499", claims:["Delivery in 1 day"]}, now);
  const cod = await capture({price:"₹499", reference:"", method:["Cash on delivery"], total:"₹499", claims:["Delivery in 7 days"]}, now + 1000);
  const result = assess([online.sample, cod.sample]);
  assert.equal(result.signals.some(s => s.kind === "payment"), false);
  const deliverySig = result.signals.find(s => s.kind === "delivery" && s.title === "Delivery estimates differ by payment method");
  assert.ok(deliverySig);
  assert.equal(deliverySig.strong, false);
  assert.match(deliverySig.reason, /COD shows 7 days vs online 1 day at the same total\..*handling or courier rules/);
  assert.match(result.notes.join(" "), /Delivery estimates: COD 7 vs online 1 day\./);

  const closeCod = await capture({price:"₹499", reference:"", method:["Cash on delivery"], total:"₹499", claims:["Delivery in 2 days"]}, now + 1000);
  const closeResult = assess([online.sample, closeCod.sample]);
  assert.equal(closeResult.signals.some(s => s.title === "Delivery estimates differ by payment method"), false);
});
test("split-line countdowns, explicit clock times, and calendar dates parse valid deadlines", async () => {
  const split = await capture({claims:["Offer ends in", "14:59"]});
  assert.equal(split.sample.end, now + (14 * 60 + 59) * 1000);
  assert.equal(split.sample.claimType, "price_promotion");

  const clock = await capture({claims:["Sale ends at 2:59 PM IST"]});
  assert.equal(clock.sample.end, Date.UTC(2026, 11, 21, 9, 29, 0));
  assert.equal(clock.sample.claimType, "price_promotion");

  const pastClock = await capture({claims:["Sale ends at 9:00 AM IST"]});
  assert.equal(pastClock.sample.end, null);

  const dated = await capture({claims:["Offer valid until 31 Dec 2026 23:59 IST"]});
  assert.equal(dated.sample.end, Date.UTC(2026, 11, 31, 18, 29, 0));
  assert.equal(dated.sample.claimType, "price_promotion");

  const hm = await capture({claims:["Offer ends in 2h 30m"]});
  assert.equal(hm.sample.end, now + (2 * 3600 + 30 * 60) * 1000);
  assert.equal(hm.sample.claimType, "price_promotion");
});
test("same-day dispatch and non-price deadlines never trigger false price-urgency signals", async () => {
  const before = await capture({
    reference:"",
    claims:["Delivery in 1 day", "Order within 15:00 for same-day dispatch"]
  }, now);
  assert.equal(before.sample.claimType, "same_day_dispatch");
  assert.equal(before.sample.end, null);
  assert.equal(before.sample.claimEnd, now + 15 * 60 * 1000);

  const after = await capture({
    reference:"",
    claims:["Delivery in 2 days"]
  }, now + 16 * 60 * 1000);
  const result = assess([before.sample, after.sample]);
  assert.equal(result.signals.length, 0);
  assert.match(result.notes.join(" "), /Dispatch cutoff passed and the delivery estimate updated from 1 to 2 days\. Unchanged product price is expected\./);

  const freeShip = await capture({claims:["Free delivery offer ends in 15:00"]});
  assert.equal(freeShip.sample.claimType, "free_delivery");
  assert.equal(freeShip.sample.end, null);

  const coupon = await capture({claims:["Promo code expires in 15:00"]});
  assert.equal(coupon.sample.claimType, "coupon_or_bundle");
  assert.equal(coupon.sample.end, null);

  const cart = await capture({claims:["Cart reserved for 10:00"]});
  assert.equal(cart.sample.claimType, "cart_reservation");
  assert.equal(cart.sample.end, null);
});
test("single 24-hour flash sale crossing midnight IST does not trigger recurring final-day signal", async () => {
  // 2026-12-21 17:30 UTC = 23:00 IST; +11h = 2026-12-22 10:00 IST (different Indian calendar day, < 26h span)
  const lateNight = Date.UTC(2026, 11, 21, 17, 30);
  const first = await capture({reference:"", claims:["Today only"]}, lateNight);
  const nextMorning = await capture({reference:"", claims:["Today only"]}, lateNight + 11 * 3600000);
  const midnightResult = assess([first.sample, nextMorning.sample]);
  assert.equal(midnightResult.signals.some(s => s.kind === "final"), false);

  // Spanning >= 26h across >= 2 sampled days SHOULD emit the recurring final-day signal
  const later = await capture({reference:"", claims:["Today only"]}, lateNight + 27 * 3600000);
  const recurringResult = assess([first.sample, later.sample]);
  assert.equal(recurringResult.signals.some(s => s.kind === "final" && s.title === "Recurring final-day offer"), true);
});
test("stale deadline expired more than 7 days ago does not count unrelated future sale as unchanged expiry", async () => {
  const first = await capture({reference:"", claims:["Offer ends in 15:00"]}, now);
  const eightDaysLater = await capture({reference:"", claims:[]}, now + 8 * day);
  const staleResult = assess([first.sample, eightDaysLater.sample]);
  assert.equal(staleResult.signals.some(s => s.kind === "expiry"), false);

  const oneDayLater = await capture({reference:"", claims:[]}, now + day);
  const freshResult = assess([first.sample, oneDayLater.sample]);
  assert.equal(freshResult.signals.some(s => s.kind === "expiry"), true);
});

test("isPublicOfferUrl blocks private paths, private inputs, and non-http protocols while allowing public offers", () => {
  const blocked = [
    "https://shop.test/checkout",
    "https://shop.test/checkout.html",
    "https://shop.test/cart",
    "https://shop.test/cart/summary",
    "https://shop.test/basket",
    "https://shop.test/payment",
    "https://shop.test/pay/upi",
    "https://shop.test/billing/address",
    "https://shop.test/account/settings",
    "https://shop.test/profile",
    "https://shop.test/order/12345",
    "https://shop.test/orders",
    "file:///C:/offers.html",
    "chrome://extensions",
    ""
  ];
  for (const url of blocked) {
    assert.equal(isPublicOfferUrl(url), false, "must block " + url);
  }
  assert.equal(isPublicOfferUrl("https://shop.test/offers.html?shop=bars", { hasPrivateInputs: true }), false);
  assert.equal(isPublicOfferUrl("http://127.0.0.1:8080/offers.html?shop=bars", { hasPrivateInputs: false }), true);
  assert.equal(isPublicOfferUrl("https://shop.test/offers.html?shop=bars"), true);
});

test("assessWithShared implements 3-tier Day-1 merge: Tier 1 local, Tier 2 community/demo, Tier 3 cold start", async () => {
  const sharedDemo = {
    product_key: "a".repeat(64),
    source: "demo_seeded",
    is_demo: true,
    sampled_days: 4,
    total_observations: 12,
    distinct_contributors: 3,
    quorum_met: true,
    median_paise: 8900,
    min_paise: 8900,
    max_paise: 8900,
    reference_paise: 22500,
    deadline_extensions: 3,
    claim_types: ["price_promotion"],
    daily: [
      { day_ist: "2026-12-17", median_paise: 8900, observations: 3 },
      { day_ist: "2026-12-18", median_paise: 8900, observations: 3 },
      { day_ist: "2026-12-19", median_paise: 8900, observations: 3 },
      { day_ist: "2026-12-20", median_paise: 8900, observations: 3 }
    ]
  };

  // Tier 2 (demo_seeded Day-1 merge)
  const day1 = await capture({ price: "₹89", reference: "₹225", claims: ["Offer ends in 15:00"] }, now);
  const demoMerged = assessWithShared([day1.sample], sharedDemo);
  assert.equal(demoMerged.historySource.tier, "demo_seeded");
  assert.equal(demoMerged.historySource.label, "Demo community sample (12 checks across 4 days)");
  assert.equal(demoMerged.median, 8900);
  assert.equal(demoMerged.dealQuality, "typical");
  assert.equal(demoMerged.rows.length, 1, "community history must never be silently merged into local rows");
  assert.equal(demoMerged.prices.length, 5, "Day-1 chart renders 4 shared daily points plus today");
  assert.equal(demoMerged.prices.at(-1)[1], 8900);
  assert.ok(demoMerged.signals.some(s => s.kind === "price" && /Demo community history/.test(s.reason)));
  assert.ok(demoMerged.signals.some(s => s.kind === "timer" && /Demo community history/.test(s.reason)));
  assert.equal(demoMerged.verdict.code, "wait");
  assert.equal(demoMerged.verdict.tone, "high");

  // Tier 2 (production community above_usual)
  const sharedCommunity = {
    ...sharedDemo,
    source: "community",
    is_demo: false,
    total_observations: 9,
    sampled_days: 4,
    median_paise: 7900,
    max_paise: 8200,
    deadline_extensions: 0,
    daily: [
      { day_ist: "2026-12-17", median_paise: 7900, observations: 2 },
      { day_ist: "2026-12-18", median_paise: 7900, observations: 2 },
      { day_ist: "2026-12-19", median_paise: 8200, observations: 3 },
      { day_ist: "2026-12-20", median_paise: 7900, observations: 2 }
    ]
  };
  const commMerged = assessWithShared([day1.sample], sharedCommunity);
  assert.equal(commMerged.historySource.tier, "community");
  assert.equal(commMerged.historySource.label, "Community-observed (9 checks across 4 days)");
  assert.equal(commMerged.dealQuality, "above_usual");
  assert.equal(commMerged.median, 7900);
  assert.ok(commMerged.signals.some(s => s.kind === "price" && /Community history/.test(s.reason)));
  assert.equal(commMerged.verdict.code, "above_usual");

  // Tier 3 (cold start when quorum_met is false)
  const cold = assessWithShared([day1.sample], { ...sharedCommunity, quorum_met: false });
  assert.equal(cold.historySource.tier, "cold_start");
  assert.equal(cold.historySource.label, "Limited evidence (Day-1 visit)");
  assert.equal(cold.dealQuality, "insufficient");
  assert.equal(cold.median, null);
  assert.equal(cold.verdict.code, "limited");

  // Tier 1 (local history takes precedence when >= 3 earlier local days exist)
  const local4 = [
    await capture({ price: "₹120", reference: "₹225", claims: [] }, now),
    await capture({ price: "₹120", reference: "₹225", claims: [] }, now + day),
    await capture({ price: "₹120", reference: "₹225", claims: [] }, now + 2 * day),
    await capture({ price: "₹89", reference: "₹225", claims: [] }, now + 3 * day)
  ];
  const localWins = assessWithShared(local4.map(r => r.sample), sharedCommunity);
  assert.equal(localWins.historySource.tier, "local");
  assert.equal(localWins.historySource.label, "Observed on your device");
  assert.equal(localWins.median, 12000, "local median takes precedence over shared median");
  assert.equal(localWins.dealQuality, "below_usual");
  assert.equal(localWins.verdict.code, "favorable");
});

test("buyOrWaitVerdict covers all 6 deterministic priority paths", () => {
  // Priority 1: timer/expiry + typical / above_usual / price signal
  const p1 = buyOrWaitVerdict({
    dealQuality: "typical",
    signals: [{ kind: "timer", title: "Deadline extended", reason: "Moved later" }, { kind: "payment", title: "Payment totals differ", reason: "COD more" }]
  });
  assert.equal(p1.code, "wait");
  assert.equal(p1.headline, "No rush — consider waiting");
  assert.equal(p1.tone, "high");

  const p1b = buyOrWaitVerdict({
    dealQuality: "insufficient",
    signals: [{ kind: "expiry", title: "Price held after expiry", reason: "Same price" }, { kind: "price", title: "This price is common", reason: "Common" }]
  });
  assert.equal(p1b.code, "wait");

  // Priority 2: above_usual
  const p2 = buyOrWaitVerdict({
    dealQuality: "above_usual",
    median: 7900,
    signals: [{ kind: "price", title: "Higher than observed usual price", reason: "Above median" }, { kind: "payment", title: "Payment totals differ", reason: "COD more" }]
  });
  assert.equal(p2.code, "above_usual");
  assert.equal(p2.headline, "Higher than usual — consider waiting");
  assert.equal(p2.tone, "review");

  // Priority 3: payment gap (payment OR payment-linked delivery)
  const p3a = buyOrWaitVerdict({
    dealQuality: "insufficient",
    signals: [{ kind: "payment", title: "Payment totals differ", reason: "COD is ₹50 more" }, { kind: "fee", title: "Hard-to-read fee", reason: "Small print" }]
  });
  assert.equal(p3a.code, "compare_payment");
  assert.equal(p3a.headline, "Compare payment terms first");
  assert.equal(p3a.tone, "review");

  const p3b = buyOrWaitVerdict({
    dealQuality: "insufficient",
    signals: [{ kind: "delivery", title: "Delivery estimates differ by payment method", reason: "COD shows 7 days vs online 1 day" }]
  });
  assert.equal(p3b.code, "compare_payment");

  // Priority 4: paid extra / hidden fee
  const p4a = buyOrWaitVerdict({
    dealQuality: "insufficient",
    signals: [{ kind: "extra", title: "Paid extra selected", reason: "₹399 selected" }]
  });
  assert.equal(p4a.code, "review_charges");
  assert.equal(p4a.headline, "Review charges before paying");
  assert.equal(p4a.tone, "review");

  const p4b = buyOrWaitVerdict({
    dealQuality: "insufficient",
    signals: [{ kind: "fee", title: "Hard-to-read fee", reason: "₹49 in small print" }]
  });
  assert.equal(p4b.code, "review_charges");

  // Priority 5: below_usual AND signals.length === 0
  const p5 = buyOrWaitVerdict({
    dealQuality: "below_usual",
    median: 12000,
    signals: []
  });
  assert.equal(p5.code, "favorable");
  assert.equal(p5.headline, "Below observed usual price");
  assert.equal(p5.tone, "clear");

  // Priority 6: otherwise (including insufficient or non-priority signal)
  const p6 = buyOrWaitVerdict({ dealQuality: "insufficient", signals: [] });
  assert.equal(p6.code, "limited");
  assert.equal(p6.headline, "Limited evidence so far");
  assert.equal(p6.tone, "idle");

  const p6WithStock = buyOrWaitVerdict({
    dealQuality: "below_usual",
    signals: [{ kind: "stock", title: "Repeated stock claim", reason: "2 left" }]
  });
  assert.equal(p6WithStock.code, "limited", "below_usual with remaining signals must not claim favorable");
});

test("deals.create(session).scan() queries shared history for public demo offers, never for checkouts, and degrades silently", async () => {
  const savedBase = globalThis.DarkLensAdapterBase;
  globalThis.DarkLensAdapterBase = { activeTab: async () => ({ id: 1 }) };
  try {
    const data = {};
    const storage = {
      get: async (k) => (k === null ? { ...data } : { [k]: data[k] }),
      set: async (obj) => Object.assign(data, obj),
      remove: async (keys) => keys.forEach(k => delete data[k])
    };
    const publicRaw = { ...raw, url: "http://127.0.0.1:8080/offers.html?shop=bars", hasPrivateInputs: false };
    const fetched = [];
    const session = {
      chrome: { scripting: { executeScript: async () => [{ result: publicRaw }] } },
      storage,
      backendUrl: "http://127.0.0.1:8000",
      now: () => now,
      fetchImpl: async (url, init) => {
        fetched.push({ url, method: init.method });
        return {
          ok: true,
          json: async () => ({
            product_key: "0".repeat(64),
            source: "demo_seeded",
            is_demo: true,
            sampled_days: 4,
            total_observations: 12,
            distinct_contributors: 3,
            quorum_met: true,
            median_paise: 8900,
            min_paise: 8900,
            max_paise: 8900,
            reference_paise: 22500,
            deadline_extensions: 3,
            claim_types: ["price_promotion"],
            daily: [{ day_ist: "2026-12-20", median_paise: 8900, observations: 3 }]
          })
        };
      }
    };
    const report = await create(session).scan();
    assert.equal(fetched.length, 1);
    assert.match(fetched[0].url, /\/history\/[0-9a-f]{64}\?demo=true$/);
    assert.equal(report.isPublic, true);
    assert.match(report.productKey, /^[0-9a-f]{64}$/);
    assert.equal(report.historySource.tier, "demo_seeded");

    // Private checkout URL must NEVER contact backend
    fetched.length = 0;
    session.chrome.scripting.executeScript = async () => [{ result: { ...raw, url: "http://127.0.0.1:8080/checkout.html", hasPrivateInputs: false } }];
    const checkoutReport = await create(session).scan();
    assert.equal(fetched.length, 0);
    assert.equal(checkoutReport.isPublic, false);

    // Unreachable backend degrades silently to local-only
    session.chrome.scripting.executeScript = async () => [{ result: publicRaw }];
    session.fetchImpl = async () => { throw new TypeError("Failed to fetch"); };
    const offlineReport = await create(session).scan();
    assert.equal(offlineReport.historySource.tier, "cold_start");
    assert.equal(offlineReport.verdict.code, "limited");
  } finally {
    globalThis.DarkLensAdapterBase = savedBase;
  }
});

test("recheckOf uses calm TOTAL INCREASED badge when total goes up", () => {
  const book = { label: "Book", amount: "₹100" };
  const bill = (lines, total) => ({ page: { lines, controls: [] }, result: { money: { due_now_paise: total } } });
  const more = recheckOf(bill([book], 10000), bill([book, { label: "Delivery", amount: "₹50" }], 15000));
  assert.equal(more.badge, "TOTAL INCREASED");
});

test("extractStructuredProduct parses @graph INR Product and OG tags, rejects USD, ranges, and multi-product pages", () => {
  const graphLd = JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebSite", name: "Example Shop" },
      {
        "@type": "Product",
        name: "Cocoa oat bars — pack of two",
        sku: "BARS-02",
        offers: { "@type": "Offer", price: "89", priceCurrency: "INR" }
      }
    ]
  });
  assert.deepEqual(extractStructuredProduct([graphLd], {}), {
    title: "Cocoa oat bars — pack of two",
    sku: "BARS-02",
    price: "₹89"
  });

  // OpenGraph fallback when JSON-LD is absent
  assert.deepEqual(
    extractStructuredProduct([], {
      "og:title": "Cotton overshirt",
      "product:price:amount": "499.00",
      "product:price:currency": "INR"
    }),
    { title: "Cotton overshirt", sku: "", price: "₹499.00" }
  );

  // Reject USD currency in both JSON-LD and OG tags
  const usdLd = JSON.stringify({
    "@type": "Product",
    name: "Imported earbuds",
    sku: "US-1",
    offers: { "@type": "Offer", price: 29, priceCurrency: "USD" }
  });
  assert.equal(extractStructuredProduct([usdLd], {}).price, "");
  assert.equal(
    extractStructuredProduct([], { "og:title": "US item", "product:price:amount": "19", "product:price:currency": "USD" }).price,
    ""
  );

  // Reject ambiguous AggregateOffer range (lowPrice != highPrice)
  const rangeLd = JSON.stringify({
    "@type": "Product",
    name: "Running shoes",
    sku: "SH-1",
    offers: { "@type": "AggregateOffer", lowPrice: "799", highPrice: "1299", priceCurrency: "INR" }
  });
  assert.equal(extractStructuredProduct([rangeLd], {}).price, "");

  // Accept AggregateOffer only when lowPrice == highPrice
  const equalRangeLd = JSON.stringify({
    "@type": "Product",
    name: "Running shoes",
    sku: "SH-1",
    offers: { "@type": "AggregateOffer", lowPrice: "799", highPrice: "799", priceCurrency: "INR" }
  });
  assert.equal(extractStructuredProduct([equalRangeLd], {}).price, "₹799");

  // Reject multi-product arrays (listing pages)
  const multiLd = JSON.stringify([
    { "@type": "Product", name: "Item A", offers: { price: "100", priceCurrency: "INR" } },
    { "@type": "Product", name: "Item B", offers: { price: "200", priceCurrency: "INR" } }
  ]);
  assert.deepEqual(extractStructuredProduct([multiLd], {}), { title: "", sku: "", price: "" });
});

test("extractStructuredProduct supports Shopify ProductGroup hasVariant with ?variant= matching", () => {
  const groupLd = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "ProductGroup",
    name: "Cold-pressed Serum",
    hasVariant: [
      {
        "@type": "Product",
        sku: "SER-30",
        url: "https://shop.example.in/products/serum?variant=111",
        offers: { "@type": "Offer", price: "399", priceCurrency: "INR", availability: "https://schema.org/InStock" }
      },
      {
        "@type": "Product",
        sku: "SER-50",
        url: "https://shop.example.in/products/serum?variant=222",
        offers: { "@type": "Offer", price: "599", priceCurrency: "INR", availability: "https://schema.org/InStock" }
      }
    ]
  });
  assert.deepEqual(
    extractStructuredProduct([groupLd], {}, "https://shop.example.in/products/serum?variant=222"),
    { title: "Cold-pressed Serum", sku: "SER-50", price: "₹599" }
  );
  // Ambiguous when no ?variant= param and variants have different prices
  assert.equal(extractStructuredProduct([groupLd], {}, "https://shop.example.in/products/serum").price, "");
  // Unambiguous when all variants share the same price
  const samePriceGroup = JSON.stringify({
    "@type": "ProductGroup",
    name: "Tee",
    hasVariant: [
      { "@type": "Product", sku: "T-S", offers: { price: "499", priceCurrency: "INR" } },
      { "@type": "Product", sku: "T-M", offers: { price: "499", priceCurrency: "INR" } }
    ]
  });
  assert.equal(extractStructuredProduct([samePriceGroup], {}, "https://shop.example.in/products/tee").price, "₹499");
});

test("extractStructuredProduct deduplicates same Product blocks and handles ProductGroup + Product (beminimalist pattern)", () => {
  // Duplicate Product blocks describing the same product (case/whitespace normalized name)
  const dupByName = [
    JSON.stringify({ "@type": "Product", name: "  Vitamin C 10% Serum ", sku: "", offers: { price: "664", priceCurrency: "INR" } }),
    JSON.stringify({ "@type": "Product", name: "vitamin c 10% serum", sku: "MIN-VC-30" })
  ];
  assert.deepEqual(extractStructuredProduct(dupByName, {}), {
    title: "Vitamin C 10% Serum",
    sku: "MIN-VC-30",
    price: "₹664"
  });

  // Duplicate Product blocks matching by non-empty SKU
  const dupBySku = [
    JSON.stringify({ "@type": "Product", name: "Protein Bar Box", sku: "YB-PRO-10", offers: { price: "450", priceCurrency: "INR" } }),
    JSON.stringify({ "@type": "Product", name: "Protein Bar Box (Pack of 10)", sku: "yb-pro-10", offers: { price: "450.00", priceCurrency: "INR" } })
  ];
  assert.deepEqual(extractStructuredProduct(dupBySku, {}), {
    title: "Protein Bar Box",
    sku: "YB-PRO-10",
    price: "₹450"
  });

  // Duplicate Product blocks with conflicting INR prices stay ambiguous for price
  const conflictDup = [
    JSON.stringify({ "@type": "Product", name: "Vitamin C Serum", offers: { price: "599", priceCurrency: "INR" } }),
    JSON.stringify({ "@type": "Product", name: "Vitamin C Serum", offers: { price: "699", priceCurrency: "INR" } })
  ];
  assert.equal(extractStructuredProduct(conflictDup, {}).price, "");

  // Distinct multi-product array must STILL be rejected
  const distinctMulti = JSON.stringify([
    { "@type": "Product", name: "Item A", offers: { price: "100", priceCurrency: "INR" } },
    { "@type": "Product", name: "Item B", offers: { price: "200", priceCurrency: "INR" } }
  ]);
  assert.deepEqual(extractStructuredProduct([distinctMulti], {}), { title: "", sku: "", price: "" });

  // ProductGroup + matching Product (beminimalist.co Shopify pattern)
  const groupBlock = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "ProductGroup",
    name: "Niacinamide 10% Face Serum",
    hasVariant: [
      {
        "@type": "Product",
        name: "Niacinamide 10% Face Serum - 30 ml",
        sku: "MIN-NIA-30",
        url: "https://beminimalist.co/products/niacinamide-10?variant=101",
        offers: { "@type": "Offer", price: "599", priceCurrency: "INR", availability: "https://schema.org/InStock" }
      },
      {
        "@type": "Product",
        name: "Niacinamide 10% Face Serum - 60 ml",
        sku: "MIN-NIA-60",
        url: "https://beminimalist.co/products/niacinamide-10?variant=202",
        offers: { "@type": "Offer", price: "999", priceCurrency: "INR", availability: "https://schema.org/InStock" }
      }
    ]
  });
  const matchingProdByName = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "Product",
    name: "Niacinamide 10% Face Serum",
    sku: "MIN-NIA-30",
    offers: { "@type": "Offer", price: "599", priceCurrency: "INR" }
  });
  assert.deepEqual(
    extractStructuredProduct([groupBlock, matchingProdByName], {}, "https://beminimalist.co/products/niacinamide-10?variant=202"),
    { title: "Niacinamide 10% Face Serum", sku: "MIN-NIA-60", price: "₹999" }
  );
  // Falls back to matching Product's price/SKU when ProductGroup yields no unambiguous price
  assert.deepEqual(
    extractStructuredProduct([groupBlock, matchingProdByName], {}, "https://beminimalist.co/products/niacinamide-10"),
    { title: "Niacinamide 10% Face Serum", sku: "MIN-NIA-30", price: "₹599" }
  );
  // Matching via hasVariant SKU/name/URL works too
  const matchingProdByVariantSku = JSON.stringify({
    "@type": "Product",
    name: "30ml Bottle",
    sku: "MIN-NIA-30",
    offers: { "@type": "Offer", price: "599", priceCurrency: "INR" }
  });
  assert.deepEqual(
    extractStructuredProduct([groupBlock, matchingProdByVariantSku], {}, "https://beminimalist.co/products/niacinamide-10"),
    { title: "Niacinamide 10% Face Serum", sku: "MIN-NIA-30", price: "₹599" }
  );

  // Unrelated Product + ProductGroup must STILL be rejected
  const unrelatedProd = JSON.stringify({
    "@type": "Product",
    name: "Completely Different Sunscreen",
    sku: "SUN-999",
    url: "https://beminimalist.co/products/sunscreen",
    offers: { "@type": "Offer", price: "399", priceCurrency: "INR" }
  });
  assert.deepEqual(
    extractStructuredProduct([groupBlock, unrelatedProd], {}, "https://beminimalist.co/products/niacinamide-10?variant=202"),
    { title: "", sku: "", price: "" }
  );
});

test("readOffer extracts Shopify sale-price selectors and color-swatch radio values without reading text inputs", () => {
  const savedDoc = globalThis.document;
  const savedLoc = globalThis.location;
  const savedGcs = globalThis.getComputedStyle;
  const makeEl = (opts = {}) => ({
    tagName: opts.tagName || "DIV",
    type: opts.type || "",
    name: opts.name || "",
    id: opts.id || "",
    className: opts.className || "",
    value: opts.value ?? "",
    innerText: opts.innerText ?? "",
    textContent: opts.textContent ?? opts.innerText ?? "",
    labels: opts.labels || [],
    selectedOptions: opts.selectedOptions || [],
    dataset: opts.dataset || {},
    parentElement: opts.parentElement || null,
    previousElementSibling: null,
    classList: { contains: () => false },
    getClientRects: () => [{}],
    getBoundingClientRect: () => ({ height: 400 }),
    getAttribute: (k) => (opts.attrs && opts.attrs[k]) || "",
    closest: () => null,
    querySelectorAll: () => []
  });
  const h1El = makeEl({ tagName: "H1", innerText: "boAt Airdopes 141" });
  const salePriceEl = makeEl({ tagName: "SPAN", className: "price-item price-item--sale", innerText: "₹1,299" });
  const swatchEl = makeEl({
    tagName: "INPUT",
    type: "radio",
    name: "Color",
    value: "Hulk Green",
    labels: [makeEl({ tagName: "LABEL", innerText: "" })]
  });
  const defaultOnRadio = makeEl({
    tagName: "INPUT",
    type: "radio",
    name: "Color",
    value: "on",
    labels: [makeEl({ tagName: "LABEL", innerText: "" })]
  });
  const textInput = makeEl({
    tagName: "INPUT",
    type: "text",
    name: "Color",
    value: "SECRET-TYPED-VALUE",
    labels: [makeEl({ tagName: "LABEL", innerText: "" })]
  });
  try {
    globalThis.location = { href: "https://www.boat-lifestyle.com/products/airdopes-141", hostname: "www.boat-lifestyle.com", pathname: "/products/airdopes-141" };
    globalThis.getComputedStyle = () => ({ visibility: "visible", fontSize: "20px" });
    globalThis.document = {
      hidden: false,
      body: { innerText: "", dataset: {} },
      querySelector: () => null,
      querySelectorAll: (sel) => {
        if (sel === "h1") return [h1El];
        if (sel === ".price__sale .price-item--sale") return [salePriceEl];
        if (sel.includes("input[type=radio]:checked")) return [swatchEl, defaultOnRadio, textInput];
        return [];
      }
    };
    const offer = readOffer();
    assert.equal(offer.title, "boAt Airdopes 141");
    assert.equal(offer.price, "₹1,299");
    assert.equal(offer.variants[0], "Hulk Green");
    assert.equal(offer.variants[1], "");
    assert.equal(offer.variants[2], "");
    assert.equal(JSON.stringify(offer).includes("SECRET-TYPED-VALUE"), false);
  } finally {
    globalThis.document = savedDoc;
    globalThis.location = savedLoc;
    globalThis.getComputedStyle = savedGcs;
  }
});

test("extract.js TOTAL_LABEL_RE matches Indian D2C checkout totals and findTotalRow logic excludes Subtotal", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const src = fs.readFileSync(path.join(__dirname, "../extension/core/extract.js"), "utf8");
  const totalMatch = src.match(/const TOTAL_LABEL_RE = \/(.+?)\/([a-z]*);/);
  const subMatch = src.match(/const SUBTOTAL_RE = \/(.+?)\/([a-z]*);/);
  assert.ok(totalMatch, "TOTAL_LABEL_RE must exist in extract.js");
  assert.ok(subMatch, "SUBTOTAL_RE must exist in extract.js");
  const totalRe = new RegExp(totalMatch[1], totalMatch[2]);
  const subtotalRe = new RegExp(subMatch[1], subMatch[2]);
  const isTotalLabel = (s) => totalRe.test(s) && !subtotalRe.test(s);

  for (const label of ["Estimated total", "Order Total", "Grand Total", "Total", "To Pay", "Net Payable", "Payable Amount", "Amount Due", "Amount Payable", "You Pay"]) {
    assert.equal(isTotalLabel(label), true, "expected total match for: " + label);
  }
  for (const label of ["Subtotal", "Sub-total", "Sub Total", "Discount", "You saved ₹200"]) {
    assert.equal(isTotalLabel(label), false, "expected rejection for: " + label);
  }
});

test("assess exposes report.reference in paise (or null) and assessWithShared preserves it", async () => {
  const withRef = await capture({ price: "₹89", reference: "₹225", claims: [] }, now);
  const report = assess([withRef.sample]);
  assert.equal(report.reference, 22500);

  const withoutRef = await capture({ price: "₹89", reference: "", claims: [] }, now);
  assert.equal(assess([withoutRef.sample]).reference, null);

  const sharedDemo = {
    product_key: "b".repeat(64),
    source: "demo_seeded",
    is_demo: true,
    sampled_days: 4,
    total_observations: 12,
    distinct_contributors: 3,
    quorum_met: true,
    median_paise: 8900,
    min_paise: 8900,
    max_paise: 8900,
    reference_paise: 22500,
    deadline_extensions: 0,
    claim_types: [],
    daily: [
      { day_ist: "2026-12-17", median_paise: 8900, observations: 3 },
      { day_ist: "2026-12-18", median_paise: 8900, observations: 3 },
      { day_ist: "2026-12-19", median_paise: 8900, observations: 3 },
      { day_ist: "2026-12-20", median_paise: 8900, observations: 3 }
    ]
  };
  assert.equal(assessWithShared([withRef.sample], sharedDemo).reference, 22500);
  assert.equal(assessWithShared([withoutRef.sample], sharedDemo).reference, null);
});

test("readOffer deduplicates equivalent MRP formats, rejects conflicting MRPs, and excludes cross-sells", () => {
  const savedDoc = globalThis.document;
  const savedGcs = globalThis.getComputedStyle;
  const hadLocation = "location" in globalThis && globalThis.location != null;
  const savedLoc = hadLocation ? undefined : globalThis.location;
  const makeEl = (opts = {}) => ({
    tagName: opts.tagName || "DIV",
    type: opts.type || "",
    name: opts.name || "",
    id: opts.id || "",
    className: opts.className || "",
    value: opts.value ?? "",
    innerText: opts.innerText ?? "",
    textContent: opts.textContent ?? opts.innerText ?? "",
    labels: [],
    selectedOptions: [],
    dataset: {},
    parentElement: opts.parentElement || null,
    previousElementSibling: null,
    classList: { contains: (cls) => Boolean(opts.classes && opts.classes.includes(cls)) },
    getClientRects: () => [{}],
    getBoundingClientRect: () => ({ height: 400 }),
    getAttribute: () => "",
    closest: (sel) => (opts.closestMatch && opts.closestMatch(sel) ? {} : null),
    querySelectorAll: (sel) => (opts.queryAll ? opts.queryAll(sel) : [])
  });
  const isCrossSell = (sel) => sel.includes("cross-sell") || sel.includes("goes-well");
  const runCase = ({ h1Text, saleText, refEls, saleEls = [] }) => {
    const h1El = makeEl({ tagName: "H1", innerText: h1Text });
    const priceEl = makeEl({ tagName: "SPAN", className: "price-item price-item--sale", innerText: saleText });
    globalThis.getComputedStyle = () => ({ visibility: "visible", fontSize: "20px" });
    globalThis.document = {
      hidden: false,
      body: { innerText: "", dataset: {} },
      querySelector: () => null,
      querySelectorAll: (sel) => {
        if (sel === "h1") return [h1El];
        if (sel === ".price__sale .price-item--sale") return [...saleEls, priceEl];
        if (sel.includes(".compare-at-price")) return refEls;
        return [];
      }
    };
    return readOffer();
  };
  try {
    if (!hadLocation) {
      globalThis.location = { href: "https://shop.example.in/products/item", hostname: "shop.example.in", pathname: "/products/item" };
    }
    // boAt-style duplicate MRP formats collapse to a single clean INR value
    const boat = runCase({
      h1Text: "boAt Airdopes 141",
      saleText: "₹1,299",
      refEls: [
        makeEl({ tagName: "DEL", innerText: "₹3,490" }),
        makeEl({ tagName: "S", innerText: "₹3,490.00" }),
        makeEl({ tagName: "SPAN", innerText: "₹1,299" })
      ]
    });
    assert.equal(boat.price, "₹1,299");
    assert.equal(boat.reference, "₹3,490");

    // Distinct conflicting MRPs above sale price remain ambiguous
    const conflict = runCase({
      h1Text: "boAt Airdopes 141",
      saleText: "₹1,299",
      refEls: [
        makeEl({ tagName: "DEL", innerText: "₹3,490" }),
        makeEl({ tagName: "S", innerText: "₹3,990" })
      ]
    });
    assert.equal(conflict.reference, "");

    // Minimalist-style cross-sell inside <main> is excluded from both hero price and MRP
    const minimalist = runCase({
      h1Text: "Niacinamide 10% Face Serum",
      saleText: "₹359",
      saleEls: [
        makeEl({ tagName: "SPAN", innerText: "₹349", closestMatch: isCrossSell })
      ],
      refEls: [
        makeEl({ tagName: "DEL", innerText: "₹349", closestMatch: isCrossSell }),
        makeEl({ tagName: "DEL", innerText: "₹499", closestMatch: isCrossSell }),
        makeEl({ tagName: "DEL", innerText: "₹399" })
      ]
    });
    assert.equal(minimalist.price, "₹359");
    assert.equal(minimalist.reference, "₹399");
  } finally {
    globalThis.document = savedDoc;
    globalThis.getComputedStyle = savedGcs;
    if (!hadLocation) globalThis.location = savedLoc;
  }
});

test("buyOrWaitVerdict details use calm, non-accusatory plain English", () => {
  const cases = [
    buyOrWaitVerdict({ dealQuality: "typical", signals: [{ kind: "timer", title: "Deadline extended", reason: "Moved" }] }),
    buyOrWaitVerdict({ dealQuality: "above_usual", median: 7900, signals: [] }),
    buyOrWaitVerdict({ dealQuality: "above_usual", signals: [] }),
    buyOrWaitVerdict({ dealQuality: "insufficient", signals: [{ kind: "payment", title: "Diff", reason: "COD" }] }),
    buyOrWaitVerdict({ dealQuality: "insufficient", signals: [{ kind: "fee", title: "Fee", reason: "Small" }] }),
    buyOrWaitVerdict({ dealQuality: "below_usual", median: 9900, signals: [] }),
    buyOrWaitVerdict({ dealQuality: "below_usual", signals: [] }),
    buyOrWaitVerdict({ dealQuality: "insufficient", signals: [{ kind: "stock", title: "Stock", reason: "2 left" }] }),
    buyOrWaitVerdict({ dealQuality: "insufficient", signals: [] })
  ];
  for (const v of cases) {
    assert.ok(v.detail && v.detail.length > 10);
    assert.doesNotMatch(v.detail, /\b(?:scam|fraud|fake|safe)\b/i);
  }
});

test("readOffer extracts deterministic on-page transparency signals without reading inputs", () => {
  const savedDoc = globalThis.document;
  const savedGcs = globalThis.getComputedStyle;
  const hadLocation = "location" in globalThis && globalThis.location != null;
  const savedLoc = hadLocation ? undefined : globalThis.location;
  const makeLink = (href, innerText, ariaLabel = "") => ({
    href,
    innerText,
    textContent: innerText,
    getAttribute: (k) => (k === "href" ? href : k === "aria-label" ? ariaLabel : "")
  });
  const makeOffer = ({ links, bodyText }) => {
    globalThis.getComputedStyle = () => ({ visibility: "visible", fontSize: "20px" });
    globalThis.document = {
      hidden: false,
      body: { innerText: bodyText, dataset: {} },
      querySelector: () => null,
      querySelectorAll: (sel) => (sel === "a[href]" ? links : [])
    };
    return readOffer();
  };
  try {
    if (!hadLocation) {
      globalThis.location = { protocol: "https:", href: "https://shop.example.in/products/kettle", hostname: "shop.example.in", pathname: "/products/kettle" };
    }
    const rich = makeOffer({
      links: [
        makeLink("/pages/returns-policy", "Return & Refund Policy"),
        makeLink("mailto:care@shop.example.in", "Email us"),
        makeLink("/pages/shipping-details", "Shipping info"),
        makeLink("/pages/privacy-policy", "Privacy Policy")
      ],
      bodyText: "Cash on Delivery available across India."
    });
    assert.equal(typeof rich.transparency.is_https, "boolean");
    if (!hadLocation) assert.equal(rich.transparency.is_https, true);
    assert.equal(rich.transparency.has_returns_policy, true);
    assert.equal(rich.transparency.has_contact_info, true);
    assert.equal(rich.transparency.has_shipping_policy, true);
    assert.equal(rich.transparency.has_legal_policies, true);
    assert.equal(rich.transparency.has_cod_option, true);

    const noCod = makeOffer({
      links: [makeLink("#help", "", "Customer care")],
      bodyText: "7-day return available. Prepaid only — no COD. GSTIN: 29ABCDE1234F1Z5"
    });
    assert.equal(noCod.transparency.has_returns_policy, true);
    assert.equal(noCod.transparency.has_contact_info, true);
    assert.equal(noCod.transparency.has_shipping_policy, false);
    assert.equal(noCod.transparency.has_legal_policies, true);
    assert.equal(noCod.transparency.has_cod_option, false);

    const sparse = makeOffer({
      links: [],
      bodyText: "Product description with no policy or payment statements."
    });
    assert.equal(sparse.transparency.has_returns_policy, false);
    assert.equal(sparse.transparency.has_contact_info, false);
    assert.equal(sparse.transparency.has_shipping_policy, false);
    assert.equal(sparse.transparency.has_legal_policies, false);
    assert.equal(sparse.transparency.has_cod_option, null);
  } finally {
    globalThis.document = savedDoc;
    globalThis.getComputedStyle = savedGcs;
    if (!hadLocation) globalThis.location = savedLoc;
  }
});

test("readOffer prioritizes footer links and scans up to 800 links so mega-menus cannot hide policy links", () => {
  const savedDoc = globalThis.document;
  const savedGcs = globalThis.getComputedStyle;
  const hadLocation = "location" in globalThis && globalThis.location != null;
  const savedLoc = hadLocation ? undefined : globalThis.location;
  const makeLink = (href, innerText) => ({
    href,
    innerText,
    textContent: innerText,
    getAttribute: (k) => (k === "href" ? href : "")
  });
  try {
    if (!hadLocation) {
      globalThis.location = { protocol: "https:", href: "https://www.boat-lifestyle.com/products/airdopes", hostname: "www.boat-lifestyle.com", pathname: "/products/airdopes" };
    }
    const megaMenuLinks = Array.from({ length: 500 }, (_, i) => makeLink("/collections/cat-" + i, "Category " + i));
    const footerLinks = [
      makeLink("/pages/return-policy", "Return Policy"),
      makeLink("/pages/contact-us", "Contact Us"),
      makeLink("/pages/shipping-policy", "Shipping Policy"),
      makeLink("/pages/privacy-policy", "Privacy Policy")
    ];
    const allLinks = [...megaMenuLinks, ...footerLinks];
    globalThis.getComputedStyle = () => ({ visibility: "visible", fontSize: "20px" });
    globalThis.document = {
      hidden: false,
      body: { innerText: "boAt Airdopes ₹1,299", dataset: {} },
      querySelector: () => null,
      querySelectorAll: (sel) => {
        if (sel === "footer a[href]") return footerLinks;
        if (sel === "a[href]") return allLinks;
        return [];
      }
    };
    const offer = readOffer();
    assert.equal(offer.transparency.has_returns_policy, true);
    assert.equal(offer.transparency.has_contact_info, true);
    assert.equal(offer.transparency.has_shipping_policy, true);
    assert.equal(offer.transparency.has_legal_policies, true);

    // Even if footer selector yields nothing, scanning up to 800 total links still finds links past index 400.
    globalThis.document.querySelectorAll = (sel) => (sel === "a[href]" ? allLinks : []);
    const fallbackOffer = readOffer();
    assert.equal(fallbackOffer.transparency.has_returns_policy, true);
    assert.equal(fallbackOffer.transparency.has_contact_info, true);
    assert.equal(fallbackOffer.transparency.has_shipping_policy, true);
    assert.equal(fallbackOffer.transparency.has_legal_policies, true);
  } finally {
    globalThis.document = savedDoc;
    globalThis.getComputedStyle = savedGcs;
    if (!hadLocation) globalThis.location = savedLoc;
  }
});

test("readOffer hasPrivateInputs ignores hidden/benign card inputs but blocks visible password/payment fields", () => {
  const savedDoc = globalThis.document;
  const savedGcs = globalThis.getComputedStyle;
  const hadLocation = "location" in globalThis && globalThis.location != null;
  const savedLoc = hadLocation ? undefined : globalThis.location;
  const makeInput = ({ type = "text", name = "", autocomplete = "", display = "block", visibility = "visible", opacity = "1", rects = 1 }) => ({
    type,
    name,
    getAttribute: (k) => (k === "name" ? name : k === "autocomplete" ? autocomplete : k === "type" ? type : ""),
    getClientRects: () => (rects > 0 ? [{ width: 100, height: 24 }] : []),
    _style: { display, visibility, opacity, fontSize: "14px" }
  });
  const check = (inputs) => {
    globalThis.getComputedStyle = (el) => (el && el._style) || { visibility: "visible", display: "block", opacity: "1", fontSize: "20px" };
    globalThis.document = {
      hidden: false,
      body: { innerText: "boAt Stone 352 ₹799", dataset: {} },
      querySelector: () => null,
      querySelectorAll: (sel) => (sel.includes('type="password"') ? inputs : [])
    };
    return readOffer().hasPrivateInputs;
  };
  try {
    if (!hadLocation) {
      globalThis.location = { protocol: "https:", href: "https://www.boat-lifestyle.com/products/stone-352", hostname: "www.boat-lifestyle.com", pathname: "/products/stone-352" };
    }
    assert.equal(check([makeInput({ type: "hidden", name: "card_number" })]), false);
    assert.equal(check([makeInput({ type: "password", display: "none" })]), false);
    assert.equal(check([makeInput({ type: "password", rects: 0 })]), false);
    assert.equal(check([makeInput({ type: "text", name: "gift_card" })]), false);
    assert.equal(check([makeInput({ type: "text", name: "card_layout" })]), false);
    assert.equal(check([makeInput({ type: "password" })]), true);
    assert.equal(check([makeInput({ type: "text", name: "card_number" })]), true);
    assert.equal(check([makeInput({ type: "text", name: "cvv" })]), true);
    assert.equal(check([makeInput({ type: "text", autocomplete: "cc-number" })]), true);
  } finally {
    globalThis.document = savedDoc;
    globalThis.getComputedStyle = savedGcs;
    if (!hadLocation) globalThis.location = savedLoc;
  }
});
