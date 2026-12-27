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
