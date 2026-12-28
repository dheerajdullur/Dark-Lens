/* The page reader on page shapes real shops use: split prices, coupons, web components, addresses.
 * Runs extension/core in Chrome for Testing, without the panel or a backend. DARKLENS_SKIP_E2E=1 skips. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const { Browser, findChrome } = require("./cdp.js");

const CORE = path.resolve(__dirname, "../../extension/core");
const SCRIPTS = ["parse.js", "extract.js"].map((name) => fs.readFileSync(path.join(CORE, name), "utf8"));
const CHROME = findChrome();
const skip = process.env.DARKLENS_SKIP_E2E === "1" || !CHROME;

/* Moves the content of every <x-box> into a shadow root, as a shop's own components do. */
const BOXES = `<script>
  customElements.define("x-box", class extends HTMLElement {
    connectedCallback() {
      setTimeout(() => {
        const inner = this.innerHTML;
        this.innerHTML = "";
        this.attachShadow({ mode: "open" }).innerHTML = "<style>b{font-weight:700}</style>" + inner;
      });
    }
  });
</script>`;

const PAGES = {
  intro: "<div><p>Music ₹99 for the first month, then ₹799/month</p><p>Total ₹99</p></div>",
  plain: "<h1>Book</h1><p>₹499</p><div>10:00</div>",
  coupon: `<div><p>Annual plan <b>₹999</b></p><p>Coupon SAVE51 <b>-₹51</b></p><p>Wallet <b><i>−</i><i>₹100</i></b></p><p>Total <b>₹848</b></p></div>`,
  dash: `<div><p>Basic plan - ₹999</p><p>Range ₹100-₹200</p><p>Total ₹1,199</p></div>`,
  split: `<div>
    <p>Lamp <span><i>₹</i><i>1,447</i><i>.50</i></span></p>
    <p>Bulb ₹<span>200</span></p>
    <p>Total <span><i>₹</i><i>1,647</i><i>.50</i></span></p></div>`,
  loose: `<div><i>₹</i><i>1,447</i><p>Total ₹1,447</p></div>`,
  component: `${BOXES}<x-box><p>Lamp <b>₹900</b></p><p>Processing fee <b>₹49</b></p>
    <label><input type="checkbox" checked> Cover plan ₹99</label>
    <p>Total <b>₹1,048</b></p>
    <label>Name <input value="Ananya Rao"></label><p>ananya.rao@example.in</p></x-box>`,
  price: `${BOXES}<div><p>Lamp <x-box><b>₹900</b></x-box></p><p>Shade <x-box><b>₹100</b></x-box></p><p>Total <x-box><b>₹1,000</b></x-box></p></div>`,
  address: `<div><p>Lamp ₹900</p><p>Total ₹900</p></div>
    <p>Deliver to: Flat 12, Rose Towers</p><p>Kondapur, Hyderabad 500084</p>
    <p>Flat 50% off today</p><p>Flat ₹200 off on 2 items</p><p>House of Candles, pack of 3</p>`,
  label: `<div><p>Delivery to 98765 43210 ₹40</p><p>Lamp ₹900</p><p>Total ₹940</p></div>`,
  // A Shopflo cart: the saving and the old price sit in the total's own row.
  saved: `<div><p>Biscoff ₹89</p><p>Truffle ₹89</p><p><span>Estimated total</span> <span><s>₹675</s> <b>₹178</b></span> <span>You saved ₹497!</span></p></div>`,
  savedFirst: `<div><p>Lamp ₹900</p><p><span>Savings ₹100</span> <span>Total</span> <s>₹1,000</s> <b>₹900</b></p></div>`,
  // The same, in the boxes Shopflo uses: the price and the saving share one box under the row.
  savedBoxed: `<div><p>Biscoff ₹89</p><p>Truffle ₹89</p>
    <p><span><span>Estimated total</span></span> <span><span><span><s>₹675</s></span><span><span></span><span>₹178</span></span></span><span><span>You saved</span> <span>₹497!</span></span></span></span></p></div>`,
  onlySavings: `<div><p>Lamp ₹900</p><p>Total <s>₹1,000</s> <span>You saved ₹100</span></p></div>`
};

test("page shapes real shops use", { skip, timeout: 90000 }, async (t) => {
  const server = http.createServer((req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(`<!doctype html><body style="font:16px sans-serif">${PAGES[req.url.slice(1)] || ""}</body>`);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await Browser.launch({ chromePath: CHROME });
  t.after(async () => {
    await browser.close();
    server.close();
  });

  const read = async (name) => {
    const tab = await browser.openTab(`http://127.0.0.1:${server.address().port}/${name}`);
    await tab.evaluate("new Promise((resolve) => setTimeout(resolve, 150))");
    for (const script of SCRIPTS) {
      await tab.evaluate(script + "\n;undefined");
    }
    const page = JSON.parse(await tab.evaluate("JSON.stringify(darklens.describe())"));
    await browser.closeTab(tab.targetId);
    return page;
  };
  const amounts = (page) => page.lines.map((line) => line.amount);
  const labels = (page) => page.lines.map((line) => line.label);
  const sent = (page) => JSON.stringify([page.controls, page.lines]);

  await t.test("explicit first-month rate is separate from recurring price", async () => {
    const page = await read("intro");
    assert.equal(page.lines[0].intro_amount, "₹99");
    assert.equal(page.lines[0].intro_months, 1);
    assert.equal(page.lines[0].amount, "₹799");
    assert.equal(page.lines[0].period, "monthly");
  });

  await t.test("a price and an unrelated clock do not make a sale", async () => {
    const page = await read("plain");
    assert.equal(page.page_type, "none");
    assert.equal(page.timer_control, null);
  });
  await t.test("a coupon keeps its minus sign", async () => {
    const page = await read("coupon");
    assert.deepEqual(amounts(page), ["₹999", "-₹51", "-₹100"]);
    assert.deepEqual(labels(page), ["Annual plan", "Coupon SAVE51", "Wallet"]);
    assert.equal(page.displayed_total, "₹848");
  });

  await t.test("a dash between words and a price is not a minus sign", async () => {
    assert.deepEqual(amounts(await read("dash")), ["₹999", "₹200"]);
  });

  await t.test("a price cut into symbol, rupees and paise is one amount", async () => {
    const page = await read("split");
    assert.deepEqual(amounts(page), ["₹1,447.50", "₹200"]);
    assert.equal(page.displayed_total, "₹1,647.50");
  });

  await t.test("a cut price without a row of its own does not stop the scan", async () => {
    assert.equal((await read("loose")).displayed_total, "₹1,447");
  });

  await t.test("a checkout inside a web component is read, and its fields are painted over", async () => {
    const page = await read("component");
    assert.equal(page.page_type, "checkout");
    assert.equal(page.displayed_total, "₹1,048");
    assert.deepEqual(amounts(page), ["₹900", "₹49", "₹99"]);
    assert.equal(page.lines[2].optional, true);
    assert.equal(sent(page).includes("Ananya"), false);
    assert.equal(sent(page).includes("ananya.rao"), false);
    assert.equal(sent(page).includes("font-weight"), false);
    assert.deepEqual(page.private_regions.map((region) => region.kind).sort(), ["input", "text"]);
  });

  await t.test("prices inside small components belong to their row", async () => {
    const page = await read("price");
    assert.deepEqual(labels(page), ["Lamp", "Shade"]);
    assert.equal(page.displayed_total, "₹1,000");
  });

  await t.test("an address is hidden in the text as well as in the picture", async () => {
    const page = await read("address");
    assert.equal(/Rose Towers|500084/.test(sent(page)), false);
    assert.deepEqual(page.private_regions.map((region) => region.pattern), ["address", "address"]);
    for (const offer of ["Flat 50% off today", "Flat ₹200 off on 2 items", "House of Candles, pack of 3"]) {
      assert.ok(sent(page).includes(offer), offer + " is an offer, not an address");
    }
  });

  await t.test("a phone number in a price row is hidden in the line's label too", async () => {
    assert.equal(sent(await read("label")).includes("98765"), false);
  });

  await t.test("'You saved ₹497' and a struck ₹675 beside 'Estimated total ₹178' give ₹178", async () => {
    const page = await read("saved");
    assert.equal(page.page_type, "checkout");
    assert.equal(page.displayed_total, "₹178");
    assert.deepEqual(amounts(page), ["₹89", "₹89"], "the two items, each once; the struck price and the saving are no lines");
  });

  await t.test("the total is still found when the price and the saving share a box", async () => {
    const page = await read("savedBoxed");
    assert.equal(page.page_type, "checkout");
    assert.equal(page.displayed_total, "₹178");
    assert.deepEqual(amounts(page), ["₹89", "₹89"]);
  });

  await t.test("a saving printed before the total is not the total either", async () => {
    const page = await read("savedFirst");
    assert.equal(page.displayed_total, "₹900");
    assert.deepEqual(labels(page), ["Lamp"]);
  });

  await t.test("a row whose only amounts are a struck price and a saving shows no total", async () => {
    const page = await read("onlySavings");
    assert.equal(page.displayed_total, null);
    assert.equal(page.page_type, "none");
  });
});
