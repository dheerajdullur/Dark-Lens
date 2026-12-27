# How DarkLens compares offers

**Check deal locally** takes one snapshot per click. Auto Shield also checks visible pages on explicitly enabled hosts and can save samples on load and when offer terms change. Per-host preferences retain the hostname locally. Clear history leaves these preferences intact. Use it with a single product whose name, price and selected terms are visible. The offer reader runs in the main frame under activeTab. It does not follow links, place orders, change the payment method, track background browsing or query reputation services.

## Evidence and limits

- **Product identity.** A digest groups the page URL, heading, detected options and visible quantity, ignoring common tracking parameters. A visible SKU can link two URLs on the same origin if the heading, variant parameter and options agree. Dynamic URLs, missing variant details or cart changes can split or conflate observations. Check the actual product and quantity yourself. The reader skips ambiguous INR amounts and unsupported quantity inputs.
- **Price.** The reference comparison uses the crossed-out price when readable. The historical comparison uses the last observed price per Indian calendar day and requires three earlier days. It cannot establish the merchant's usual price outside the observed sample. A low price does not prove fraud.
- **Urgency.** The local check recognises common English sale labels and relative countdowns on the same line. It compares projected end times with five seconds of tolerance and waits 15 seconds past a deadline before recording a later observation at the same price. A new promotion can have the same price. A repeated scarcity claim does not measure inventory.
- **Payment.** Select online and COD in turn, sampling each within 15 minutes with the same product price, quantity, cart, coupon and destination. The panel compares displayed totals and estimates. Differences can be legitimate. Other changes during that interval can affect the result.
- **Delivery.** The reader compares simple single-day estimates, including next-day wording. It skips ranges and business-day language and cannot verify fulfilment. Multiple estimates may have different eligibility conditions. It reads only pages you check. No automatic policy crawl.
- **Compatibility.** English labels, common product price selectors, native radios and INR are the starting scope. Some layouts, frames, shadow trees, custom controls and dynamic checkout widgets are unsupported in this local reader. Use the separate checkout flow for detailed bill extraction. No production merchant has been certified.

## Storage and controls

Local offer records use an opaque product key, timestamps, amount fields, payment category, approximate delivery days and numeric or boolean claim evidence. They do not include screenshots, names, addresses, raw URLs or claim text. A digest is not a guarantee of anonymity. At most 120 samples per product and 40 product histories are kept. The reader filters samples to 90 days when revisiting an offer and prunes inactive keys on subsequent saves. Nothing runs on a timer to delete records while the extension is idle. The separate checkout review retains legacy countdown keys that can include a URL path. Clear all scan history removes both sets of persisted records.

## Regressions

Run the Python and Chrome tests described in the README. Use the following offline evaluation with the backend dependencies installed.

~~~powershell
python -m eval.run --strict --only checkout_coupon_discount checkout_mismatch checkout_unticked sale_a_past_end sale_a_reload sale_b_past_end sale_b_reload sale_first_scan
~~~

The optional strict flag also rejects missing or unexpected findings. The full evaluation uses live Gemini calls. Chrome integration uses a stand-in unless DARKLENS_BACKEND is configured. Keep all rehearsal data synthetic.

## Sprint work remaining

Gemini claim extraction, wider language coverage, history charts, full subscription projections, reputation sourcing and a shopper-facing decision summary are separate work. The current branch reports observations without assigning a merchant trust score.
