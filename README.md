# DarkLens

A Chrome side panel (Manifest V3) and a lightweight FastAPI backend powered by Gemini that helps shoppers in India evaluate online stores, live market pricing, product pages, sale countdowns, and checkouts—using plain words, deterministic rupee arithmetic, and strictly non-accusatory evidence.

DarkLens never clicks anything on the page, never calls a merchant a "scam", "fraud", "fake", or "illegal", and never certifies any store as "safe", "guaranteed", or "100% legit".

```mermaid
flowchart LR
    Page["Shop Page (Active Tab)"] --> Ext["Chrome Extension (MV3 Side Panel)"]
    Ext -->|"On-device masking & DOM checks"| Shield["Auto Shield & Local Deal History"]
    Ext -->|"POST /investigate (Public URL & title only)"| Inv["Store & Market Engine"]
    Ext -->|"POST /analyze (Redacted PNG + pruned DOM)"| Anz["Dark Pattern & Math Engine"]
    Inv --> RDAP["RDAP Domain Age"]
    Inv --> WB["Wayback Machine Archive"]
    Inv --> Search["Dual Gemini Google Search Grounding"]
    RDAP --> Deal["Deterministic DealAssessment"]
    WB --> Deal
    Search --> Deal
    Anz --> Math["Python Paise & Timer Verifier"]
    Anz --> Gem["Gemini Structured Vision + Text"]
    Gem --> Ground["Verbatim Quote Grounder"]
    Deal --> Ext
    Math --> Ext
    Ground --> Ext
```

---

## Core Engines

### 1. Day-1 Store Authenticity & Live Market Pricing (`POST /investigate`)

Works on a shopper's very first visit to a public product page—without ever fetching the merchant domain directly from the backend:

- **RDAP domain age**: Looks up registrable root domain registration and expiry dates via `https://rdap.org/domain/<root>` (`very_new`, `moderate`, `established`, or `unavailable`).
- **Wayback Machine archived past prices**: Queries CDX and archived snapshots via `https://web.archive.org/...` (strictly allowlisted, byte-capped) to extract past prices, compute min/max/median INR values, render a Day-1 price history SVG chart, and link directly to archive proof snapshots.
- **Dual concurrent Gemini Google Search grounding**: Runs two parallel grounded Gemini searches—one for **live Indian marketplace prices** (Amazon.in, Flipkart, Blinkit, Zepto, BigBasket, Nykaa, Myntra, Croma, Reliance Digital, Tata CLiQ, JioMart, Swiggy Instamart, 1mg) and one for **neutral public reputation notes** with verified HTTPS source links.
- **Deterministic `DealAssessment`**: Combines live cross-store offers, Wayback history, and current price in Python (no LLM arithmetic) into one of five verdicts:
  - `good_deal`
  - `fair_price`
  - `overpriced_vs_market`
  - `above_archived`
  - `limited_data`
- **MRP Inflation Anchor detection**: Compares the page's crossed-out MRP against the highest observed market/archived price. Computes **claimed discount %** (vs MRP) alongside **real discount %** (vs Wayback median or live market median), and flags inflated MRP anchors when MRP exceeds observed max by ≥35% and ≥₹200.
- **Deterministic on-page transparency policy audit**: Footer-first scan (up to 800 links) inspecting HTTPS, return/refund policy, contact details, shipping details, Privacy & Terms/grievance/GSTIN, and Cash on Delivery availability (`true`/`false`/`null`).

**Hard privacy boundary**: `POST /investigate` accepts public product URLs only—it rejects localhost/private/IP-literal hosts and private paths (`/checkout`, `/cart`, `/basket`, `/payment`, `/pay`, `/billing`, `/account`, `/profile`, `/order`, `/orders`). Tracking parameters (`utm_*`, `mc_*`, `fbclid`, `gclid`, `igshid`, `ref`) and URL fragments are stripped before lookup or caching.

### 2. Privacy-First Checkout, Sale & Product-Page Analysis (`POST /analyze`)

Supports three `PageType` modes (`sale`, `checkout`, and `product`):

- **On-device redaction before anything leaves the browser**: Reads the active tab (including web components, split prices, and opt-in cross-origin cart/checkout widgets) and paints over every form input, frame, and detected email, phone number, UPI ID, OTP/PIN, card number, Aadhaar, PAN, GSTIN, and labelled address. On checkouts, the shopper reviews the masked screenshot before clicking **Send redacted check**. Unlabelled plain-text names outside inputs may remain visible—review the preview before sending.
- **Pruned DOM controls + deterministic paise math**: Python (`backend/money.py`, `backend/timer.py`) handles all rupee sums, recurring/intro totals, and countdown deadline comparisons in integer paise. Gemini never calculates.
- **Six grounded dark-pattern categories**:
  1. `basket_sneaking` (pre-ticked optional add-ons, warranties, protection plans, donations)
  2. `drip_pricing` (tiny/faint fees, `font_px <= 10`, `contrast < 3`, or disguised charges)
  3. `confirm_shaming` (guilt-inducing decline wording)
  4. `false_urgency` (contradictory deadlines or high-pressure scarcity claims)
  5. `interface_interference` (visually suppressed decline/cancel options or disguised ads)
  6. `subscription_trap` (free trials/intro offers turning into hard-to-cancel recurring charges)
- **Strict verbatim quote grounding**: Every Gemini finding and commercial claim must reference a real `control_id` and quote verbatim text from that control. Unmatched quotes, unticked `basket_sneaking` claims, and accusatory wording are dropped server-side (`backend/gemini_client.py`).
- **Commercial claim lifecycle verification (`sale` pages)**: Extracts grounded countdown claims (`price_promotion`, `same_day_dispatch`, `free_delivery`, `coupon_or_bundle`, `cart_reservation`, `other_or_ambiguous`) so the timer verifier checks whether the *promised* metric actually changed when the deadline expired.
- **Auto Shield & local product-page signals (`extension/shield.js`)**: Opt-in per HTTPS host (no all-sites permission at install). Sends zero screenshots and zero Gemini calls. Tracks up to 30 sampled IST days locally, highlights page evidence, and flags:
  - Pre-selected paid add-ons/warranties (`input[type="checkbox"]:checked`)
  - Default auto-delivery / subscription selections (`Subscribe & Save` / recurring selected over one-time)
  - Unverified scarcity / viewer / sold-in-last-N-hours counters
  - Payment incentives (prepaid-only, COD surcharges, or online-payment discounts)
  - Conflicting delivery estimates or payment-method total differences

### 3. Privacy-Preserving Community History (`/history/*`)

- `GET /history/{product_key}` returns aggregated daily statistics keyed strictly by a 64-character lowercase SHA-256 hex digest.
- `POST /history/observe` records anonymous numeric observations using a salted contributor hash (`DARKLENS_CONTRIBUTOR_SALT`).
- `GET /healthz` returns `{"status": "ok", "gemini": true|false, "model": "..."}`.

---

## Local Setup (Windows PowerShell 5.1)

Requires **Python 3.12+**, **Git**, **Google Chrome**, and a Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey).

### 1. Clone and install dependencies

```powershell
git clone https://github.com/dheerajdullur/Dark-Lens.git
cd Dark-Lens
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
```

### 2. Start the FastAPI backend

Keep this PowerShell window open:

```powershell
$env:GEMINI_API_KEY = "your-key"
.venv\Scripts\python -m uvicorn backend.app:app --host 127.0.0.1 --port 8000 --reload
```

Verify health in your browser or PowerShell:

```powershell
Invoke-RestMethod http://127.0.0.1:8000/healthz
```

Expected response includes `"status":"ok"` and `"gemini":true`. (`"gemini":false` means `GEMINI_API_KEY` is not set in that window.)

### 3. Start the local demo shops

In a second PowerShell window in the same repo directory:

```powershell
.venv\Scripts\python -m demo.server
```

Open `http://127.0.0.1:8080/` to access the simulated checkouts (plain, standard, bundle), countdown sales (`Sale A`, `Sale B`), and six local offer simulations (`offers.html`).

### 4. Load the unpacked Chrome extension

1. Navigate to `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select the repo root folder containing `manifest.json`.
3. Pin **DarkLens** to the toolbar.
4. Click the DarkLens toolbar icon on any shop or demo tab to grant `activeTab` access for that check.

After editing extension files, click the reload icon on DarkLens's card in `chrome://extensions` and reopen the side panel.

---

## Try It Without an API Key

Local deal history and Auto Shield work fully offline with zero Gemini calls:

1. Start only `python -m demo.server` and load the unpacked extension.
2. Open `http://127.0.0.1:8080/offers.html?shop=bars` and click **Check deal locally**.
3. Switch between **Online** (₹89, 1-day estimate) and **Cash on delivery** (₹208, 7-day estimate), click **+ 6 minutes** to catch a restarted 15-minute clock, and click **+ 1 day** across multiple checks to build a 3-day median comparison.
4. Compare `http://127.0.0.1:8080/offers.html?shop=honest` (price genuinely rises to ₹225 after deadline) and `http://127.0.0.1:8080/offers.html?shop=shipping` (conflicting delivery estimates).
5. Try `http://127.0.0.1:8080/checkout.html` and enable **Settings → Auto Shield** to see live highlighting of the pre-selected ₹399 extra and faint ₹49 fee.

See [docs/deal-history.md](docs/deal-history.md) for local history rules and edge cases.

---

## Interactive Checkout & Sale Demo (With Backend)

| Page | Action | What You Should See |
|---|---|---|
| `checkout.html` | **Review this offer** → inspect masked screenshot → **Send redacted check** | ₹1,447 today, ₹1,048 without the add-on, 3 grounded notes |
| `checkout.html` | Untick Protect+ → **Compare Before & After** | Total decreases by ₹399 |
| `checkout-bundle.html` | Untick Protect+ → **Compare Before & After** | ₹1,447 → ₹1,099 (only ₹348 less because a ₹51 bundle discount is dropped) |
| `checkout-honest.html` | Same review | 0 findings |
| `sale-a.html` | Review → **Skip 6 minutes** → reload → Review → **Skip past the end** → Review | Deadline holds; price rises to ₹699 |
| `sale-b.html` | Same steps | Deadline resets; price stays ₹499 after the original end |

---

## Cloud Run Deployment & Extension Packaging

### Deploy the backend (`scripts/deploy_cloud_run.ps1` + `Dockerfile`)

The container (`python:3.12-slim`, non-root `runner` user) runs `uvicorn backend.app:app --host 0.0.0.0 --port ${PORT} --proxy-headers --forwarded-allow-ips='*'`.

```powershell
$env:GEMINI_API_KEY = "your-key"
.\scripts\deploy_cloud_run.ps1 -ProjectId "<your-gcp-project>" -Region "asia-south1" -ServiceName "darklens-api" -AllowedExtensionId "<32-char-a-p-id>"
```

Script parameters:
- `-ProjectId` (optional if configured via `gcloud config get-value project`)
- `-Region` (default: `asia-south1`)
- `-ServiceName` (default: `darklens-api`)
- `-AllowedExtensionId` (optional 32-character lowercase `a–p` Chrome extension ID for strict CORS; if omitted, CORS allows any `chrome-extension://` ID)

The script enables `run.googleapis.com` and `cloudbuild.googleapis.com`, generates a 32-byte `DARKLENS_CONTRIBUTOR_SALT` if unset, configures `GEMINI_MODEL=gemini-helium`, `TRUST_PROXY_HEADERS=1`, and `RATE_LIMIT_PER_MIN=60`, deploys with `--source . --no-invoker-iam-check`, verifies `/healthz`, and prints the deployed URL.

### Package the extension (`scripts/package_extension.py`)

Uses only the Python standard library to create a validated zip containing only runtime extension files (`manifest.json`, `extension/`, `ui/`, `services/`):

```powershell
python scripts/package_extension.py --prod --backend-url https://<your-cloud-run-service>.run.app --out dist/darklens-extension.zip
```

Flags:
- `--backend-url`: Backend origin URL (`https://...`, or `http://127.0.0.1:...` / `http://localhost:...`) written into `extension/core/config.js` and added to `manifest.json` `host_permissions`.
- `--out`: Output zip path (default: `dist/darklens-extension.zip`).
- `--prod`: Omits `preview.html` and `preview-boot.js` and strips localhost `host_permissions` (unless `--backend-url` is loopback).

The packager validates `manifest.json`, checks that declared icons, service worker, and side panel HTML exist, blocks `tests/`, `demo/`, `backend/`, `eval/`, `data/`, `.git/`, `.venv/`, and `.md`/`.zip`/`.pyc` files, and runs `zipfile.testzip()`.

---

## Verified Tests & Benchmarks

All numbers below are from verified runs in this repository:

- **Backend test suite** (`pytest -q`, no live Gemini calls): **169 passed**
- **Extension unit tests** (`node --test`): **65 / 65 passed**
- **Headless Chrome harness**:
  - `deals`: **30/30**
  - `adapters`: **24/24**
  - `extension`: **13/13**
  - UI / `DealAssessment` / `Compare prices today` / `Pricing & page tactics` / MRP checks: **29/29**
- **Live Gemini strict eval** (pre-`Product` baseline, 23 cases × 3 runs):
  - **69/69** money, timer & claim checks
  - **0/18** false alarms on honest pages
  - Median **2.28 s** latency when Gemini is called
  - **0.02 ms** keyword rules latency

Run locally:

```powershell
.venv\Scripts\python -m pytest -q
node --test
```

To point the Chrome harness at a running backend with real Gemini, set `$env:DARKLENS_BACKEND = "http://127.0.0.1:8000"` before running `node --test`. `eval/` compares Gemini against simple keyword rules using live Gemini calls.

---

## Repository Map

| Path | Purpose |
|---|---|
| `manifest.json` | Chrome Manifest V3 configuration |
| `extension/core/` | Page reader (`extract.js`), redaction (`mask.js`), price/timer parsing (`parse.js`), local deal history & transparency audit (`deals.js`), config (`config.js`), tab utilities |
| `extension/adapters/` | Connects page reader, comparison provider, and backend client to the UI |
| `extension/shield.js` | Top-frame Auto Shield local scanner and highlighter |
| `ui/`, `services/`, `preview.html` | Side panel UI and standalone mock preview (see [UI.md](UI.md)) |
| `backend/` | FastAPI app (`app.py`), store/market engine (`investigate.py`), analyzer (`analyze.py`), Gemini client & quote grounder (`gemini_client.py`), deterministic money/timer math (`money.py`, `timer.py`), SQLite history store (`history_store.py`), schemas (`schemas.py`) |
| `demo/` | Simulated shops, checkouts, countdown sales, and offer simulator |
| `scripts/` | `deploy_cloud_run.ps1` and `package_extension.py` |
| `tests/`, `eval/` | Automated backend/extension/Chrome tests and live Gemini eval harness |
| `docs/deal-history.md`, `plan.md` | Deal-history details and current build status |

---

## Security & Privacy Notes

- **Zero server-side data retention config**: `google-genai>=2.33.0` sets `store=False` on `GenerateContentConfig` when supported by the installed SDK schema (`backend/gemini_client.py`).
- **No direct merchant fetching (SSRF defense)**: `POST /investigate` never fetches merchant domains directly; it calls only allowlisted public endpoints (`rdap.org`, `web.archive.org`, and Gemini Search grounding).
- **Prompt-injection boundary**: Untrusted page titles, domains, DOM controls, and screenshots are wrapped in `<store_query>` / `<page_data>` tags and treated strictly as data, never instructions.
- **Request limits**: `MAX_BODY_BYTES` is capped at 5 MB (4 MB max screenshot PNG/JPEG), per-IP rate limiting defaults to `60/min` (`RATE_LIMIT_PER_MIN`), and CORS is locked to `chrome-extension://` (or exact `ALLOWED_EXTENSION_ID` when set).
- **Gemini timeout hedging**: Checkout/product Gemini calls run with a 7 s budget (`TIMEOUT_SECONDS`), launching a text-only fallback after 3.5 s (`TEXT_ONLY_AFTER_SECONDS`) if the screenshot request is still pending.

---

## Honest Limitations

- **Public web & archive signals only**: Cannot verify live warehouse stock, seller intent, counterfeit risk, or guarantee order fulfilment.
- **Day-1 archive & grounding gaps**: Newly launched products or variants with different pack sizes may lack Wayback snapshots or exact cross-store matches; DarkLens surfaces `limited_data` or flags pack-size caveats rather than guessing.
- **Live Gemini eval baseline**: The recorded 69/69 & 0/18 live Gemini eval ran on the pre-`Product` baseline (checkout + sale cases); a fresh live eval covering the new `Product` `PageType` has not yet been recorded.
- **Unlabelled plain-text PII**: Form inputs, frames, and pattern-matched identifiers (email, phone, UPI, OTP, card, Aadhaar, PAN, GSTIN, labelled addresses) are masked on-device, but unlabelled plain-text names outside inputs may remain visible in the checkout screenshot preview.
- **Local history scope**: On-device Auto Shield observes only what the shopper opens; a ticked checkbox cannot prove *who* ticked it.
- **Single-currency focus**: Rupee arithmetic and live marketplace grounding are currently tuned for INR (`en-IN`).
