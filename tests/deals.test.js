"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
require("../extension/core/parse");
require("../extension/adapters/errors");
const {recheckOf} = require("../extension/adapters/comparisonProvider");
const {observe, assess, save, create} = require("../extension/core/deals");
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
