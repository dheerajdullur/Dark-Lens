# DarkLens — Submission Packet

**Event:** Google Gemini 4 Sprints — Hyderabad Edition  
**Project:** DarkLens — Evidence-First Shopping Assistant for India (Chrome MV3 Extension + FastAPI + Gemini)

---

## Elevator Pitches

### 15-Second Pitch
DarkLens is a Chrome side panel for Indian shoppers that checks whether a deal is real **on Day 1**—combining RDAP domain age, Wayback Machine past prices, and Gemini Google Search grounding across Indian marketplaces—while masking private fields on-device before Gemini flags dark patterns on checkouts and sales.

### 30-Second Pitch
Online shoppers face two blind spots: inflated "77% off" MRPs on unfamiliar or fast-changing product pages, and sneaky checkout tactics like pre-ticked add-ons, faint fees, and resetting timers. DarkLens pairs two engines in one MV3 side panel: `POST /investigate` gives instant Day-1 context using RDAP, Wayback Machine archive proof links, dual concurrent Gemini Search grounding across Indian marketplaces, and deterministic `DealAssessment` + MRP anchor math; `POST /analyze` masks private fields on-device, runs deterministic Python paise arithmetic, and asks Gemini for strictly verbatim-quoted dark-pattern findings. Zero accusations, zero legal verdicts, zero over-assurances.

---

## Architecture

```mermaid
flowchart LR
    Tab["Active Chrome Tab (Product / Sale / Checkout)"] --> Panel["DarkLens MV3 Side Panel"]
    Panel --> Local["On-Device Engine (mask.js, deals.js, shield.js)"]
    Local -->|"Redacts inputs & PII + Auto Shield local history"| Panel
    Panel -->|"POST /investigate (Public URL & title only)"| Inv["FastAPI Store & Market Engine"]
    Panel -->|"POST /analyze (Redacted PNG + pruned DOM)"| Anz["FastAPI Dark Pattern Engine"]
    Inv --> RDAP["RDAP Domain Age (rdap.org)"]
    Inv --> WB["Wayback CDX & Archives (web.archive.org)"]
    Inv --> GSearch["Dual Gemini Search Grounding (Prices + Reputation)"]
    RDAP --> DA["Deterministic DealAssessment & MRP Anchor Math"]
    WB --> DA
    GSearch --> DA
    Anz --> PyMath["Python Paise & Timer Verifier"]
    Anz --> GemVision["Gemini Vision + Text (gemini-helium)"]
    GemVision --> Verifier["Verbatim Quote & Non-Accusatory Grounder"]
    DA --> Panel
    PyMath --> Panel
    Verifier --> Panel
```

---

## 90-Second Live Real-Website Demo Script

**Setup before presenting:**
- Backend running locally (`.venv\Scripts\python -m uvicorn backend.app:app --host 127.0.0.1 --port 8000 --reload`) with `/healthz` returning `"gemini":true` (or deployed Cloud Run URL).
- Demo server running (`.venv\Scripts\python -m demo.server`) for beat 3.
- DarkLens unpacked extension pinned in Chrome; three tabs pre-opened.

### Beat 1 (0:00–0:35) — **boAt Stone 352** (Live Market + Wayback + MRP Anchor)
- **Open:** boAt Stone 352 live product page.
- **Click:** DarkLens toolbar icon → **Check store & past prices** (`POST /investigate`).
- **Point out:**
  1. **Compare prices today**: Live Indian marketplace listings pulled via Gemini Google Search grounding, with clickable HTTPS source links.
  2. **Wayback Machine Day-1 chart**: Archived median **₹1,589** vs **₹799** today, with direct archive proof links.
  3. **MRP Inflation Anchor**: **Claimed 77% off** crossed-out **₹3,490 MRP** vs **Real 50% off** against the archived ₹1,589 median.
  4. **Transparency policy pills**: Footer-first audit checking HTTPS, return/refund policy, contact details, shipping details, Privacy & Terms, and COD availability.

### Beat 2 (0:35–1:05) — **Yoga Bar** (Real Archive Price Rise + Domain Age)
- **Open:** Yoga Bar live product page (`yogabars.in`).
- **Click:** DarkLens toolbar icon → **Check store & past prices**.
- **Point out:**
  1. **Wayback Machine proof**: **₹140** in a **2025 Wayback archive** vs **₹250** today, surfaced alongside today's live Indian marketplace prices so shoppers can check whether pack size or variant changed.
  2. **Domain trust**: **14-year `yogabars.in` RDAP domain**—factual registration age, never claiming the store is "safe" or "100% legit".
  3. **Two-sided trust**: Neutral wording ("Check whether pack size or variant changed since then") instead of accusing the brand or over-promising.

### Beat 3 (1:05–1:30) — **KoraClub Bundle Checkout** (Privacy Masking + Deterministic Math)
- **Open:** `http://127.0.0.1:8080/checkout-bundle.html`.
- **Click:** **Review this offer** → show the **redacted screenshot preview** (name, email, phone, and card number painted solid black before sending).
- **Click:** sticky **Send redacted check** → Gemini flags the pre-ticked Protect+ add-on (₹399/yr) with verbatim page quote.
- **Action:** Untick Protect+ on the page → **Compare Before & After**.
- **Point out:** The ₹399 add-on only drops the checkout total by **₹348** (`₹1,447 → ₹1,099`), because a **₹51 bundle discount is removed** (`Bundle price removed`, ₹51). Python computes the exact paise difference; Gemini never does arithmetic.

*(Close in one line: "Public evidence on Day 1, privacy-first redaction at checkout, and zero legal verdicts.")*

---

## Verified Benchmarks & Honest Limitations

### Verified Test & Eval Results
| Suite / Check | Result | Notes |
|---|---|---|
| Backend `pytest -q` | **169 passed** | No live Gemini calls |
| Extension `node --test` | **65 / 65 passed** | Core parsing, masking, deals, payload |
| Headless Chrome harness — `deals` | **30/30** | Local history, timers, signals |
| Headless Chrome harness — `adapters` | **24/24** | Page reader, provider, analyzer client |
| Headless Chrome harness — `extension` | **13/13** | End-to-end extension checks |
| Headless Chrome harness — UI & DealAssessment | **29/29** | `DealAssessment`, `Compare prices today`, `Pricing & page tactics`, MRP checks |
| Live Gemini strict eval (pre-`Product` baseline, 23 cases × 3 runs) | **69/69** money, timer & claim checks | **0/18** false alarms on honest pages |
| Latency (same baseline) | **2.28 s** median (Gemini) | **0.02 ms** keyword rules latency |

### Honest Limitations
- Public web & archive signals cannot verify live warehouse stock, seller intent, or guarantee order fulfilment.
- Newly launched products or changed pack sizes may lack Wayback snapshots or exact cross-store matches (`limited_data` is shown explicitly).
- The 69/69 & 0/18 live Gemini eval reflects the **pre-`Product` baseline** (checkout & sale cases); a live eval for the new `Product` `PageType` has not yet been run.
- Unlabelled plain-text names outside form inputs may remain visible in checkout previews—users always inspect and confirm before sending.
- Rupee arithmetic and live marketplace grounding are currently scoped to India (`INR` / `en-IN`).

---

## Top 8 Judge Q&A

### 1. Why Gemini instead of deterministic rules or regex?
Rules run in **0.02 ms** and handle everything exact—rupee sums, timer deltas, footer policy links, and `DealAssessment` math. Gemini handles what brittle rules miss: guilt-tripping `confirm_shaming` copy, disguised fees, visual hierarchy (`interface_interference`) via multimodal screenshot inspection, ambiguous commercial countdown claims (`same_day_dispatch` vs `price_promotion`), and live cross-store price discovery across Indian marketplaces via Google Search grounding. Even when Gemini runs, our verifier drops any finding without an exact verbatim page quote.

### 2. How do you protect shopper privacy before sending screenshots to Gemini?
Redaction happens **on-device** (`extension/core/mask.js`) before any network request exists. Every form input, embedded frame, and detected email, phone number, UPI ID, OTP/PIN, card number, Aadhaar, PAN, GSTIN, and labelled address is painted solid black. Checkouts always pause on a visual preview requiring an explicit **Send redacted check** click. `POST /investigate` never receives screenshots, cookies, or checkout/cart paths. On the backend, `google-genai>=2.33.0` sets `store=False` when supported by `GenerateContentConfig`.

### 3. How do you prevent false positives and enforce two-sided epistemic trust?
Three layers: (1) our prompt explicitly states that an honest page has **zero findings** (verified at **0/18** false alarms on honest pages in the pre-`Product` live eval); (2) `ground_findings` enforces verbatim quote matching, drops `basket_sneaking` findings on unticked boxes, and filters accusatory language server-side; and (3) both engines reject over-assurances—DarkLens never calls a merchant a "scam", "fraud", "fake", or "illegal", and never certifies a store as "safe", "guaranteed", or "100% legit".

### 4. Is this fair to honest merchants?
Yes. Genuine sales (`Sale A`, `checkout-honest.html`) produce zero warnings. Domain age, Wayback prices, and policy pills present observable facts with clickable proof links so shoppers can evaluate context (such as pack-size changes) themselves. And Auto Shield is opt-in per host with no all-sites installation permission—it never alters a merchant's DOM or clicks buttons.

### 5. How do you solve the Day-1 cold start problem when a shopper has zero local history?
Instead of forcing shoppers to track a product for days before getting value, `POST /investigate` delivers Day-1 evidence immediately from three public sources in parallel: **RDAP** domain age, **Wayback Machine** archived price snapshots (with proof links and an SVG chart), and **dual concurrent Gemini Google Search grounding** for live Indian marketplace prices and neutral public footprint. When archives and live offers are sparse, DarkLens honestly reports `limited_data` rather than fabricating a verdict.

### 6. How do you defend against SSRF and prompt injection from untrusted pages?
- **SSRF defense:** `POST /investigate` never fetches the merchant URL directly. It validates public `http(s)` hosts (blocking `localhost`, private/IP-literal hosts, and `/checkout`/`/cart`/`/payment`/`/account`/`/order` paths) and contacts only allowlisted endpoints (`rdap.org`, `web.archive.org`, and Gemini Search grounding).
- **Prompt injection defense:** Page domains, titles, DOM controls, and screenshots are isolated inside `<store_query>` and `<page_data>` tags and explicitly marked as untrusted data, never instructions. Combined with strict Pydantic structured outputs and verbatim quote verification, injected text cannot bypass schema checks or forge citations.

### 7. Why don't you let Gemini calculate discounts, totals, or timer verdicts?
LLMs hallucinate arithmetic under edge cases like intro subscriptions, Indian digit grouping, and coupled bundle discounts. In DarkLens, `backend/money.py` computes every checkout total, add-on delta, and next-year recurring cost in exact **integer paise**; `backend/timer.py` evaluates elapsed wall-clock seconds against promised metrics; and `_compute_deal_assessment` calculates claimed vs real discount percentages and MRP inflation flags deterministically in Python.

### 8. What's next after the hackathon?
1. Run a fresh live Gemini strict evaluation covering the new `Product` `PageType` and expand Indian marketplace grounding benchmarks.
2. Tighten `ALLOWED_EXTENSION_ID` and publish to the Chrome Web Store via `scripts/package_extension.py --prod` backed by Cloud Run (`asia-south1`).
3. Broaden multi-variant pack-size matching (e.g., 100 g vs 200 g normalization) so Wayback and cross-store comparisons flag unit-price differences directly.
4. Expand privacy-preserving community price quorum (`POST /history/observe`) with zero-PII hashed product keys for fast-moving Indian e-commerce SKUs.
