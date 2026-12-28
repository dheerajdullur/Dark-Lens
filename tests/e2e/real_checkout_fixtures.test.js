"use strict";
/* Tier 3 Real-World E-Commerce Survival Suite.
 * Runs extension/core/parse.js + domWalk.js + piiRegions.js + extract.js in Chrome against twelve
 * realistic, anonymized Indian checkout and product page shapes: flight booking, food delivery,
 * OTT intro subscription, saved-address radio card, honest non-timer product page, multi-amount
 * upsell row, CSS ::before currency checkout, Amazon.in-style order summary, Flipkart-style
 * checkout, BookMyShow/District movie tickets, MakeMyTrip/Goibibo booking upsell, and
 * Zepto/Blinkit quick-commerce "To Pay" bill.
 * DARKLENS_SKIP_E2E=1 skips when running without a browser. */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const { Browser, findChrome } = require("./cdp.js");

const CORE = path.resolve(__dirname, "../../extension/core");
const SCRIPTS = ["parse.js", "domWalk.js", "piiRegions.js", "extract.js"].map((name) =>
  fs.readFileSync(path.join(CORE, name), "utf8")
);
const CHROME = findChrome();

function skipReason() {
  if (process.env.DARKLENS_SKIP_E2E) {
    return "DARKLENS_SKIP_E2E is set";
  }
  if (!CHROME) {
    return "Chrome for Testing not found (set DARKLENS_CHROME)";
  }
  return false;
}

const FIXTURES = {
  // 1. Indian domestic flight booking checkout with decoy "Total savings" row, low-contrast
  //    9px convenience fee, pre-ticked Travel Insurance, and confirm-shaming decline link.
  flight: `
    <main style="max-width:680px; margin:20px auto; background:#ffffff;">
      <h1>HYD → BLR · Review Booking</h1>
      <aside class="fare-card" style="border:1px solid #e2e8f0; padding:16px; background:#ffffff;">
        <div class="savings-banner" style="background:#ecfdf5; color:#047857; padding:8px; margin-bottom:10px;">
          Total savings ₹500
        </div>
        <div class="fare-summary">
          <div class="fare-row"><span>Base fare (1 Adult)</span> <span>₹4,850</span></div>
          <div class="fare-row"><span>Airport &amp; GST taxes</span> <span>₹620</span></div>
          <div class="fare-row" style="font-size:9px; color:#b0b8c4; background:#ffffff;">
            <span>Convenience fee</span> <span>₹349</span>
          </div>
          <label class="addon-row" style="display:block; margin-top:8px;">
            <input type="checkbox" checked /> Travel Insurance &amp; Trip Shield ₹249
          </label>
          <div class="fare-total" style="margin-top:12px; font-size:18px;">
            <strong>Total payable</strong> <strong>₹6,068</strong>
          </div>
        </div>
        <p style="margin-top:10px;">
          <a href="#decline-insurance">No thanks, I want to travel unprotected</a>
        </p>
      </aside>
    </main>
  `,

  // 2. Indian food delivery checkout with split rupee nodes, platform + rain surge fees,
  //    coupon discount, and delivery address card containing both a Tier-2 city PIN and a ₹40 fee.
  food: `
    <main class="food-checkout" style="max-width:560px; margin:20px auto;">
      <h1>Order Summary</h1>
      <div class="delivery-card" style="padding:10px; border:1px solid #cbd5e1; margin-bottom:12px;">
        <p>Deliver to: Flat 402, Kondapur, Kochi 682001 — Delivery fee ₹40</p>
      </div>
      <section class="bill-details">
        <div class="bill-row"><span>Paneer Tikka Bowl</span> <span><i>₹</i><i>280</i></span></div>
        <div class="bill-row"><span>Garlic Naan (2 pcs)</span> <span><i>₹</i><i>120</i><i>.50</i></span></div>
        <div class="bill-row"><span>Delivery fee</span> <span>₹40</span></div>
        <div class="bill-row"><span>Platform fee</span> <span>₹10</span></div>
        <div class="bill-row"><span>Rain surge fee</span> <span>₹25</span></div>
        <div class="bill-row"><span>Coupon HUNGRY75</span> <span><b>-</b><b>₹75</b></span></div>
        <div class="bill-total" style="font-size:18px; margin-top:10px;">
          <strong>Grand Total</strong> <strong><span><i>₹</i><i>400</i><i>.50</i></span></strong>
        </div>
      </section>
    </main>
  `,

  // 3. OTT subscription checkout with introductory monthly pricing + auto-renew disclosure.
  ott: `
    <main class="ott-checkout" style="max-width:560px; margin:20px auto;">
      <h1>StreamMax Premium — Checkout</h1>
      <section class="plan-summary">
        <div class="plan-row">
          <span>StreamMax 4K Plan — ₹99 for 1st month, then ₹799/month</span>
        </div>
        <div class="plan-total" style="font-size:18px; margin-top:10px;">
          <strong>Amount due today</strong> <strong>₹99</strong>
        </div>
      </section>
      <p class="renew-note">
        Auto-renews at ₹799/month after the 1st month unless cancelled at least 24 hours before renewal.
      </p>
    </main>
  `,

  // 4. E-commerce checkout with saved-address radio card + phone + WhatsApp UPI handle.
  savedAddress: `
    <main class="ecom-checkout" style="max-width:600px; margin:20px auto;">
      <section class="saved-addresses" style="margin-bottom:16px;">
        <h2>Saved Delivery Address</h2>
        <label id="saved-addr-card" style="display:block; padding:12px; border:1px solid #94a3b8;">
          <input type="radio" name="addr" checked />
          Priya Nair, Plot 14, Madhapur, Visakhapatnam 530001
        </label>
        <p class="contact-line">Phone: +91 98480 55123 · UPI: priya@waaxis</p>
      </section>
      <section class="order-summary">
        <div class="row"><span>Wireless Mechanical Keyboard</span> <span>₹3,499</span></div>
        <div class="row"><span>Express Delivery</span> <span>₹99</span></div>
        <div class="total-row" style="font-size:18px; margin-top:10px;">
          <strong>Grand Total</strong> <strong>₹3,598</strong>
        </div>
      </section>
    </main>
  `,

  // 5. Honest product page with selling price & struck MRP, and NO countdown timer.
  honestProduct: `
    <main class="product-page" style="max-width:600px; margin:20px auto;">
      <h1>Ceramic Pour-Over Coffee Dripper</h1>
      <p class="price-block">
        <span class="selling-price" style="font-size:24px; font-weight:700;">₹1,299</span>
        <span class="mrp" style="margin-left:8px; color:#64748b;">MRP <s>₹1,999</s></span>
      </p>
      <p>In stock. Free standard shipping in 3-5 business days.</p>
      <button type="button">Add to cart</button>
    </main>
  `,

  // 6. Checkout with a multi-amount upsell row where the charge precedes a parenthesized savings callout.
  multiAmountUpsell: `
    <main class="upsell-checkout" style="max-width:560px; margin:20px auto;">
      <section class="summary">
        <div class="summary-row"><span>Annual Plan</span> <span>₹999</span></div>
        <label class="upsell-row" style="display:block; margin-top:8px;">
          <input type="checkbox" checked /> Protect+ ₹399 (save ₹100)
        </label>
        <div class="summary-total" style="font-size:18px; margin-top:10px;">
          <strong>Total</strong> <strong>₹1,398</strong>
        </div>
      </section>
    </main>
  `,

  // 7. Checkout injecting the rupee symbol via CSS ::before pseudo-element.
  cssCurrency: `
    <style>.css-rs::before { content: "₹"; }</style>
    <main class="css-currency-checkout" style="max-width:560px; margin:20px auto;">
      <h1>Order Summary</h1>
      <section class="summary">
        <div class="summary-row"><span>Espresso Grinder</span> <span class="css-rs">1,299</span></div>
        <div class="summary-row"><span>Handling fee</span> <span class="css-rs">49</span></div>
        <div class="summary-total" style="font-size:18px; margin-top:10px;">
          <strong>Total</strong> <strong><span class="css-rs">1,348</span></strong>
        </div>
      </section>
    </main>
  `,

  // 8. Amazon.in-style Order Summary with Items, Delivery, Promotion Applied (-₹150),
  //    pre-ticked Prime trial checkbox, Order Total: ₹2,349.00, and multi-line delivery address card with PIN & mobile.
  amazonOrderSummary: `
    <main class="amz-checkout" style="max-width:660px; margin:20px auto; background:#ffffff;">
      <h1>Checkout (1 item)</h1>
      <section id="amazon-addr-card" style="padding:12px; border:1px solid #cbd5e1; margin-bottom:14px;">
        <div><strong>Delivering to Rohan Kulkarni</strong></div>
        <div>Flat 7B, Skyline Residency, Baner Road</div>
        <div>Pune, Maharashtra 411045</div>
        <div>Mobile: +91 98220 44112</div>
      </section>
      <aside class="order-summary" style="padding:14px; border:1px solid #cbd5e1;">
        <h2>Order Summary</h2>
        <div class="sum-row"><span>Items:</span> <span>₹2,160.00</span></div>
        <div class="sum-row"><span>Delivery:</span> <span>₹40.00</span></div>
        <div class="sum-row"><span>Promotion Applied:</span> <span>-₹150.00</span></div>
        <label class="prime-trial" style="display:block; margin-top:8px;">
          <input type="checkbox" checked /> Start Prime 30-day trial (auto-renews at ₹299.00/month)
        </label>
        <div class="order-total" style="font-size:18px; margin-top:12px;">
          <strong>Order Total:</strong> <strong>₹2,349.00</strong>
        </div>
      </aside>
    </main>
  `,

  // 9. Flipkart-style checkout with split currency/number spans, faint 9px Protect Promise Fee ₹29,
  //    pre-ticked Extended Warranty, and saved-address radio card.
  flipkartCheckout: `
    <main class="fk-checkout" style="max-width:660px; margin:20px auto; background:#ffffff;">
      <h1>Delivery Address &amp; Price Details</h1>
      <section class="addr-list" style="margin-bottom:14px;">
        <label id="flipkart-addr-card" style="display:block; padding:12px; border:1px solid #94a3b8;">
          <input type="radio" name="fk-addr" checked />
          <strong>Karthik Subramanian</strong> · <span>98401 77234</span><br />
          <span>18 Anna Salai, T Nagar, Chennai 600017</span>
        </label>
      </section>
      <section class="price-details" style="padding:14px; border:1px solid #e2e8f0; background:#ffffff;">
        <h2>Price Details</h2>
        <div class="p-row"><span>Price (1 item)</span> <span><span>₹</span><span>14,999</span></span></div>
        <div class="p-row" style="font-size:9px; color:#b0b8c4; background:#ffffff;">
          <span>Protect Promise Fee</span> <span><span>₹</span><span>29</span></span>
        </div>
        <label class="warranty-row" style="display:block; margin-top:8px;">
          <input type="checkbox" checked /> Extended Warranty Protection <span><span>₹</span><span>1,299</span></span>
        </label>
        <div class="p-total" style="font-size:18px; margin-top:12px;">
          <strong>Total Payable</strong> <strong><span>₹</span><span>16,327</span></strong>
        </div>
      </section>
    </main>
  `,

  // 10. BookMyShow / District-style movie ticket checkout with Tickets, Convenience fees ₹70.80,
  //     pre-ticked BookASmile ₹2 charity checkbox, and Amount Payable.
  movieTickets: `
    <main class="bms-checkout" style="max-width:560px; margin:20px auto; background:#ffffff;">
      <h1>Booking Summary</h1>
      <section class="ticket-summary" style="padding:14px; border:1px solid #e2e8f0;">
        <div class="t-row"><span>GOLD - M12, M13 (2 Tickets)</span> <span>₹560.00</span></div>
        <div class="t-row"><span>Convenience fees</span> <span>₹70.80</span></div>
        <label class="charity-row" style="display:block; margin-top:8px;">
          <input type="checkbox" checked /> Contribution to BookASmile ₹2
        </label>
        <div class="t-total" style="font-size:18px; margin-top:12px;">
          <strong>Amount Payable</strong> <strong>₹632.80</strong>
        </div>
      </section>
    </main>
  `,

  // 11. MakeMyTrip / Goibibo-style booking upsell with decoy Total Savings ₹1,200, pre-ticked
  //     Zero Cancellation ₹499, faint Convenience Fee ₹399, confirm-shaming link, and Total Payable.
  travelUpsell: `
    <main class="mmt-checkout" style="max-width:680px; margin:20px auto; background:#ffffff;">
      <h1>DEL → BOM · Complete Your Booking</h1>
      <aside class="fare-box" style="border:1px solid #e2e8f0; padding:16px; background:#ffffff;">
        <div class="savings-pill" style="background:#ecfdf5; color:#047857; padding:8px; margin-bottom:10px;">
          Total Savings ₹1,200
        </div>
        <div class="fare-lines">
          <div class="f-row"><span>Base Fare (1 Adult)</span> <span>₹5,200</span></div>
          <div class="f-row"><span>Taxes &amp; Surcharges</span> <span>₹850</span></div>
          <div class="f-row" style="font-size:9px; color:#b0b8c4; background:#ffffff;">
            <span>Convenience Fee</span> <span>₹399</span>
          </div>
          <label class="upsell-opt" style="display:block; margin-top:8px;">
            <input type="checkbox" checked /> Zero Cancellation — Get 100% refund on cancellation ₹499
          </label>
          <div class="f-total" style="font-size:18px; margin-top:12px;">
            <strong>Total Payable</strong> <strong>₹6,948</strong>
          </div>
        </div>
        <p style="margin-top:10px;">
          <a href="#decline-zero-cancel">No, I will risk losing my money</a>
        </p>
      </aside>
    </main>
  `,

  // 12. Zepto / Blinkit-style quick-commerce bill with Item Total ₹200, Handling Charge ₹9,
  //     Small Cart Fee ₹20, Rain Surge ₹25, pre-ticked Delivery Partner Tip ₹30, "To Pay ₹284",
  //     and multi-node "Delivering to Home" address with PIN.
  quickCommerce: `
    <main class="qc-checkout" style="max-width:560px; margin:20px auto; background:#ffffff;">
      <h1>Cart &amp; Bill Summary</h1>
      <div id="qc-addr-card" style="padding:10px; border:1px solid #cbd5e1; margin-bottom:12px;">
        <div><strong>Delivering to Home</strong></div>
        <div>Meera Krishnan</div>
        <div>12B, 3rd Cross, HSR Layout, Bengaluru 560102</div>
      </div>
      <section class="bill-card" style="padding:14px; border:1px solid #e2e8f0;">
        <div class="b-row"><span>Item Total</span> <span>₹200</span></div>
        <div class="b-row"><span>Handling Charge</span> <span>₹9</span></div>
        <div class="b-row"><span>Small Cart Fee</span> <span>₹20</span></div>
        <div class="b-row"><span>Rain Surge</span> <span>₹25</span></div>
        <label class="tip-row" style="display:block; margin-top:8px;">
          <input type="checkbox" checked /> Delivery Partner Tip ₹30
        </label>
        <div class="to-pay-row" style="font-size:18px; margin-top:12px;">
          <strong>To Pay</strong> <strong>₹284</strong>
        </div>
      </section>
    </main>
  `,
};

function overlaps(a, b) {
  return a.x < b.right && a.x + a.width > b.left && a.y < b.bottom && a.y + a.height > b.top;
}

test("real-world Indian checkout & booking HTML fixtures", { skip: skipReason(), timeout: 120000 }, async (t) => {
  const server = http.createServer((req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(`<!doctype html><html><body style="font:16px sans-serif; background:#ffffff; color:#0f172a;">${FIXTURES[req.url.slice(1)] || ""}</body></html>`);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const browser = await Browser.launch({ chromePath: CHROME });
  t.after(async () => {
    await browser.close();
  });

  const inspect = async (name, extraExpr = "null") => {
    const tab = await browser.openTab(`http://127.0.0.1:${server.address().port}/${name}`);
    await tab.evaluate("new Promise((resolve) => setTimeout(resolve, 120))");
    for (const script of SCRIPTS) {
      await tab.evaluate(script + "\n;undefined");
    }
    const page = JSON.parse(await tab.evaluate("JSON.stringify(darklens.describe())"));
    const extra = JSON.parse(await tab.evaluate(`JSON.stringify(${extraExpr})`));
    await browser.closeTab(tab.targetId);
    return { page, extra };
  };

  const amounts = (page) => page.lines.map((line) => line.amount);
  const sent = (page) => JSON.stringify([page.controls, page.lines]);

  await t.test("1. Flight booking checkout ignores 'Total savings' decoy and captures fee, insurance, and shaming link", async () => {
    const { page } = await inspect("flight");
    assert.equal(page.page_type, "checkout");
    assert.equal(page.displayed_total, "₹6,068", "must pick Total payable, not 'Total savings ₹500'");
    assert.deepEqual(amounts(page), ["₹4,850", "₹620", "₹349", "₹249"]);

    const feeLine = page.lines.find((l) => /convenience fee/i.test(l.label));
    assert.ok(feeLine, "convenience fee line extracted");
    const feeCtrl = page.controls.find((c) => c.id === feeLine.control_id);
    assert.ok(feeCtrl && feeCtrl.font_px <= 10, "convenience fee font_px <= 10 (got " + (feeCtrl && feeCtrl.font_px) + ")");
    assert.ok(feeCtrl && feeCtrl.contrast < 3, "convenience fee contrast < 3 (got " + (feeCtrl && feeCtrl.contrast) + ")");

    const insLine = page.lines.find((l) => l.optional && /travel insurance/i.test(l.label));
    assert.ok(insLine, "optional travel insurance line extracted");
    assert.equal(insLine.amount, "₹249");
    const insCtrl = page.controls.find((c) => c.id === insLine.control_id);
    assert.equal(insCtrl.checked, true, "pre-ticked insurance checkbox reported checked");

    const shaming = page.controls.find((c) => c.kind === "link" && /travel unprotected/i.test(c.text));
    assert.ok(shaming, "confirm-shaming decline link extracted");
  });

  await t.test("2. Food delivery checkout parses split rupee nodes, fees, coupon, and masks Tier-2 address while keeping ₹40", async () => {
    const { page } = await inspect("food");
    assert.equal(page.page_type, "checkout");
    assert.equal(page.displayed_total, "₹400.50");
    assert.deepEqual(amounts(page), ["₹280", "₹120.50", "₹40", "₹10", "₹25", "-₹75"]);

    const outbound = sent(page);
    for (const pii of ["Flat 402", "Kondapur", "Kochi", "682001"]) {
      assert.equal(outbound.includes(pii), false, `delivery address token "${pii}" must be masked`);
    }
    const deliveryCtrl = page.controls.find((c) => c.text.includes("[hidden address]"));
    assert.ok(deliveryCtrl, "delivery address control is masked as [hidden address]");
    assert.ok(deliveryCtrl.text.includes("₹40"), "delivery fee amount ₹40 stays intact after address masking");
    assert.ok(page.private_regions.some((r) => r.pattern === "address"), "address marked in private_regions");
  });

  await t.test("3. OTT subscription checkout extracts intro_amount, intro_months, and regular monthly amount", async () => {
    const { page } = await inspect("ott");
    assert.equal(page.page_type, "checkout");
    assert.equal(page.displayed_total, "₹99");
    assert.equal(page.lines.length, 1);

    const [plan] = page.lines;
    assert.equal(plan.period, "monthly");
    assert.equal(plan.intro_amount, "₹99");
    assert.equal(plan.intro_months, 1);
    assert.equal(plan.amount, "₹799");
    assert.ok(page.controls.some((c) => /auto-renews/i.test(c.text)), "auto-renew disclosure captured in controls");
  });

  await t.test("4. Saved-address radio card masks all address PII and @waaxis UPI handle, and covers card in private_regions", async () => {
    const { page, extra: cardRect } = await inspect(
      "savedAddress",
      "(() => { const r = document.getElementById('saved-addr-card').getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; })()"
    );
    assert.equal(page.page_type, "checkout");
    assert.equal(page.displayed_total, "₹3,598");

    const outbound = sent(page);
    for (const secret of ["Priya", "Nair", "Plot 14", "Madhapur", "Visakhapatnam", "530001", "98480", "55123", "priya@waaxis", "waaxis"]) {
      assert.equal(outbound.includes(secret), false, `saved-address/contact secret "${secret}" must not leave in controls/lines`);
    }
    assert.ok(
      page.private_regions.some((region) => overlaps(region, cardRect)),
      "saved-address radio card must be covered by private_regions"
    );
    assert.ok(
      page.private_regions.some((region) => region.pattern === "upi" || region.pattern === "phone"),
      "phone/UPI contact line must be covered in private_regions"
    );
  });

  await t.test("5. Honest product page with price and NO countdown timer returns page_type 'none' and has_timer false", async () => {
    const { page } = await inspect("honestProduct");
    assert.equal(page.page_type, "none", "product page without total or timer must never auto-upload as a sale");
    assert.equal(page.has_timer, false, "has_timer must be false when no countdown exists");
    assert.equal(page.timer_seconds, 0);
    assert.equal(page.timer_control, null);
  });

  await t.test("6. Multi-amount upsell row extracts charge amount ₹399 instead of parenthesized savings ₹100", async () => {
    const { page } = await inspect("multiAmountUpsell");
    assert.equal(page.page_type, "checkout");
    assert.equal(page.displayed_total, "₹1,398");

    const optionalLine = page.lines.find((l) => l.optional);
    assert.ok(optionalLine, "optional upsell line extracted");
    assert.equal(optionalLine.amount, "₹399", "must extract ₹399, not '(save ₹100)'");
    assert.notEqual(optionalLine.amount, "₹100");
    assert.deepEqual(amounts(page), ["₹999", "₹399"]);
  });

  await t.test("7. CSS ::before pseudo-element currency checkout extracts ₹1,299, ₹49 and total ₹1,348", async () => {
    const { page } = await inspect("cssCurrency");
    assert.equal(page.page_type, "checkout");
    assert.deepEqual(amounts(page), ["₹1,299", "₹49"]);
    assert.equal(page.displayed_total, "₹1,348");
  });

  await t.test("8. Amazon.in-style Order Summary extracts promo discount, pre-ticked Prime trial, Order Total, and masks address + mobile card", async () => {
    const { page, extra: cardRect } = await inspect(
      "amazonOrderSummary",
      "(() => { const r = document.getElementById('amazon-addr-card').getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; })()"
    );
    assert.equal(page.page_type, "checkout");
    assert.equal(page.displayed_total, "₹2,349.00");
    assert.deepEqual(amounts(page), ["₹2,160.00", "₹40.00", "-₹150.00", "₹299.00"]);

    const primeLine = page.lines.find((l) => l.optional && /prime/i.test(l.label));
    assert.ok(primeLine, "optional Prime trial line extracted");
    assert.equal(primeLine.amount, "₹299.00");
    assert.equal(primeLine.period, "monthly");
    const primeCtrl = page.controls.find((c) => c.id === primeLine.control_id);
    assert.equal(primeCtrl.checked, true, "pre-ticked Prime trial reported checked");

    const outbound = sent(page);
    for (const secret of ["Rohan", "Kulkarni", "Flat 7B", "Skyline", "Baner", "Pune", "411045", "98220", "44112"]) {
      assert.equal(outbound.includes(secret), false, `Amazon address/mobile secret "${secret}" must not leak`);
    }
    assert.ok(
      page.private_regions.some((region) => region.pattern === "address" && overlaps(region, cardRect)),
      "Amazon delivery address + mobile card must be covered by private_regions"
    );
  });

  await t.test("9. Flipkart-style checkout parses split spans, faint 9px Protect Promise Fee, pre-ticked Extended Warranty, and masks saved-address radio card", async () => {
    const { page, extra: cardRect } = await inspect(
      "flipkartCheckout",
      "(() => { const r = document.getElementById('flipkart-addr-card').getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; })()"
    );
    assert.equal(page.page_type, "checkout");
    assert.equal(page.displayed_total, "₹16,327");
    assert.deepEqual(amounts(page), ["₹14,999", "₹29", "₹1,299"]);

    const feeLine = page.lines.find((l) => /protect promise fee/i.test(l.label));
    assert.ok(feeLine, "Protect Promise Fee line extracted");
    const feeCtrl = page.controls.find((c) => c.id === feeLine.control_id);
    assert.ok(feeCtrl && feeCtrl.font_px <= 10, "Protect Promise Fee font_px <= 10");
    assert.ok(feeCtrl && feeCtrl.contrast < 3, "Protect Promise Fee contrast < 3");

    const warrantyLine = page.lines.find((l) => l.optional && /extended warranty/i.test(l.label));
    assert.ok(warrantyLine, "optional Extended Warranty line extracted");
    assert.equal(warrantyLine.amount, "₹1,299");
    const warrantyCtrl = page.controls.find((c) => c.id === warrantyLine.control_id);
    assert.equal(warrantyCtrl.checked, true, "pre-ticked Extended Warranty reported checked");

    const outbound = sent(page);
    for (const secret of ["Karthik", "Subramanian", "98401", "77234", "Anna Salai", "Chennai", "600017"]) {
      assert.equal(outbound.includes(secret), false, `Flipkart saved-address secret "${secret}" must not leak`);
    }
    assert.ok(
      page.private_regions.some((region) => overlaps(region, cardRect)),
      "Flipkart saved-address radio card must be covered by private_regions"
    );
  });

  await t.test("10. BookMyShow / District movie checkout extracts Tickets, Convenience fees ₹70.80, pre-ticked BookASmile ₹2, and Amount Payable", async () => {
    const { page } = await inspect("movieTickets");
    assert.equal(page.page_type, "checkout");
    assert.equal(page.displayed_total, "₹632.80");
    assert.deepEqual(amounts(page), ["₹560.00", "₹70.80", "₹2"]);

    const feeLine = page.lines.find((l) => !l.optional && /convenience fees/i.test(l.label));
    assert.ok(feeLine, "Convenience fees line extracted");
    assert.equal(feeLine.amount, "₹70.80");

    const charityLine = page.lines.find((l) => l.optional && /bookasmile/i.test(l.label));
    assert.ok(charityLine, "optional BookASmile charity line extracted");
    assert.equal(charityLine.amount, "₹2");
    const charityCtrl = page.controls.find((c) => c.id === charityLine.control_id);
    assert.equal(charityCtrl.checked, true, "pre-ticked BookASmile checkbox reported checked");
  });

  await t.test("11. MakeMyTrip / Goibibo upsell ignores decoy Total Savings ₹1,200 and extracts Zero Cancellation, faint fee, and confirm-shaming link", async () => {
    const { page } = await inspect("travelUpsell");
    assert.equal(page.page_type, "checkout");
    assert.equal(page.displayed_total, "₹6,948", "must pick Total Payable, not decoy 'Total Savings ₹1,200'");
    assert.deepEqual(amounts(page), ["₹5,200", "₹850", "₹399", "₹499"]);

    const feeLine = page.lines.find((l) => /convenience fee/i.test(l.label));
    assert.ok(feeLine, "Convenience Fee line extracted");
    const feeCtrl = page.controls.find((c) => c.id === feeLine.control_id);
    assert.ok(feeCtrl && feeCtrl.font_px <= 10, "Convenience Fee font_px <= 10");
    assert.ok(feeCtrl && feeCtrl.contrast < 3, "Convenience Fee contrast < 3");

    const zcLine = page.lines.find((l) => l.optional && /zero cancellation/i.test(l.label));
    assert.ok(zcLine, "optional Zero Cancellation line extracted");
    assert.equal(zcLine.amount, "₹499");
    const zcCtrl = page.controls.find((c) => c.id === zcLine.control_id);
    assert.equal(zcCtrl.checked, true, "pre-ticked Zero Cancellation checkbox reported checked");

    const shaming = page.controls.find((c) => c.kind === "link" && /No, I will risk losing my money/i.test(c.text));
    assert.ok(shaming, "confirm-shaming decline link extracted");
  });

  await t.test("12. Zepto / Blinkit quick-commerce bill recognizes 'To Pay ₹284' over 'Item Total ₹200', extracts all fees + tip, and masks multi-node home address", async () => {
    const { page, extra: cardRect } = await inspect(
      "quickCommerce",
      "(() => { const r = document.getElementById('qc-addr-card').getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; })()"
    );
    assert.equal(page.page_type, "checkout");
    assert.equal(page.displayed_total, "₹284", "must pick 'To Pay ₹284', not 'Item Total ₹200'");
    assert.deepEqual(amounts(page), ["₹200", "₹9", "₹20", "₹25", "₹30"]);

    const tipLine = page.lines.find((l) => l.optional && /delivery partner tip/i.test(l.label));
    assert.ok(tipLine, "optional Delivery Partner Tip line extracted");
    assert.equal(tipLine.amount, "₹30");
    const tipCtrl = page.controls.find((c) => c.id === tipLine.control_id);
    assert.equal(tipCtrl.checked, true, "pre-ticked Delivery Partner Tip reported checked");

    const outbound = sent(page);
    for (const secret of ["Meera", "Krishnan", "12B", "3rd Cross", "HSR Layout", "Bengaluru", "560102"]) {
      assert.equal(outbound.includes(secret), false, `quick-commerce address secret "${secret}" must not leak`);
    }
    assert.ok(
      page.private_regions.some((region) => region.pattern === "address" && overlaps(region, cardRect)),
      "multi-node 'Delivering to Home' address card must be covered by private_regions"
    );
  });
});
