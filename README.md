# DarkLens

[![CI](https://github.com/dheerajdullur/Dark-Lens/actions/workflows/ci.yml/badge.svg)](https://github.com/dheerajdullur/Dark-Lens/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Python 3.12+](https://img.shields.io/badge/Python-3.12%2B-3776AB.svg)](pyproject.toml)
[![Node 22+](https://img.shields.io/badge/Node-22%2B-339933.svg)](package.json)
[![Chrome MV3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4.svg)](manifest.json)

A local-first **Chrome Manifest V3 Side Panel** and stateless **FastAPI verification backend** that inspect Indian checkout and flash-sale pages for dark patterns — reporting plain-language findings grounded in exact page quotes alongside deterministic rupee and countdown math.

![DarkLens End-to-End Walkthrough](docs/media/darklens-demo.gif)

*Real Chrome walkthrough of DarkLens inspecting a checkout page: local `#111827` PII redaction preview → grounded findings with on-page highlighting → verified `−₹399` Before & After opt-out delta → coupled `−₹51` bundle discount loss detection.*

> **Full Media Suite:** Watch the **[1280×880 HD WebM Video Walkthrough](docs/media/darklens-walkthrough.webm)** (6 stages with smooth transitions) or browse all **14 `@2x` screenshots** in **[`docs/MEDIA.md`](docs/MEDIA.md)**.

---

## Problem & Design Boundaries

Online checkouts and flash-sale pages routinely stack manipulative design patterns right before payment: pre-ticked recurring protection add-ons, tiny low-contrast processing fees, guilt-trip decline links (*"No thanks, I'd rather pay full price"*), hidden bundle-discount clawbacks when you untick an extra, and fake countdown timers that reset on reload.

Sending raw checkout pages straight to an LLM is both **unsafe** (shipping names, emails, phones, UPI handles, addresses, and payment fields off-device) and **unreliable** (LLMs hallucinate rupee arithmetic, double-count introductory monthly renewals, and invent claims not present on the page).

DarkLens addresses both with four core engineering boundaries:
- **Local-first privacy & per-scan mask isolation:** Form inputs, iframes, saved-address radio cards, and detected Indian PII are never read from `.value` and are painted over with `#111827` bars on your device before you preview and explicitly approve **Send redacted check** — or choose **Stay local only** for zero network requests. Optional text mask overrides reset automatically on every scan and page change so an unmasked region never carries over to another tab or checkout.
- **Deterministic math & true offline Local-Only Mode:** Integer-paise totals, coupled discount losses, Year-1 vs. ongoing annual renewal totals (`first_year` and `ongoing_annual`), and cross-reload countdown deadlines are verified deterministically in Python (`backend/money.py`, `backend/timer.py`) and mirrored locally in `extension/core/verify.js` (using `chrome.storage.local` for cross-reload countdowns and offline Before/After rechecks with zero network requests). Gemini never calculates totals or deadlines; only wording and visual checks require Deep Scan.
- **Evidence-backed findings & explainability:** Every Gemini finding must cite an existing `control_id` and quote verbatim normalized text (`≥ 4` chars) from that control, or `ground_findings()` drops it before it reaches the UI. `basket_sneaking` and `drip_pricing` findings only receive `VERIFIED` when linked to an actually counted charge line on a reconciled checkout bill (never from overall bill balance alone), and every finding displays its `Verdict basis` inside *"Why was this flagged?"*.
- **Read-only & epistemically honest:** DarkLens never clicks anything on your behalf, separates **Verified / Suspected / Contradicted / Insufficient** badges, and never presents findings as legal verdicts.

---

## Visual Showcase

All screenshots, the animated GIF, and the WebM video are rendered by headless Google Chrome (`node scripts/capture-readme-media.mjs`) against the 5 synthetic demo shops (`demo/*.html`). See **[`docs/MEDIA.md`](docs/MEDIA.md)** for the complete **14-screenshot gallery**, **[1280×880 WebM video walkthrough](docs/media/darklens-walkthrough.webm)**, exact capture provenance (live DOM/paise/timer checks vs. recorded replay), and optional live-Gemini Side Panel capture steps.

### 1. Local `#111827` PII Masking & Grounded On-Page Highlighting

| Live Masked Preview (`6/6` inputs blacked out before upload) | Grounded Findings, Expanded Quote & Live On-Page Highlight |
| :---: | :---: |
| ![DarkLens Live Masked Preview](docs/media/02-masked-preview-live.png) | ![DarkLens Grounded Findings and Highlight](docs/media/03-checkout-findings-highlight.png) |

### 2. Before & After Rechecks (Standard Opt-Out vs. Coupled Bundle Loss)

| Standard Opt-Out Recheck (`₹1,447 → ₹1,048`, `−₹399` verified) | Coupled Bundle Discount Loss (`₹1,447 → ₹1,099`, `−₹51` dropped) |
| :---: | :---: |
| ![DarkLens Before and After Standard](docs/media/04-before-after-standard.png) | ![DarkLens Before and After Bundle Delta](docs/media/05-before-after-bundle-delta.png) |

### 3. Clean Controls & Cross-Reload Countdown Timer Verification

| Clean Store Control (`Tarang Books`, 0 findings on synthetic control) | Resetting Sale Timer Caught (`Sale B`, deadline shifted `+6 min`) |
| :---: | :---: |
| ![DarkLens Clean Store Control](docs/media/07-honest-checkout-clean.png) | ![DarkLens Fake Sale Timer Suspicious](docs/media/09-sale-b-fake-timer-suspicious.png) |

### 4. Extension Options (`/readyz` Probe) & Printable Redacted Evidence Report

| Extension Options (`extension/options.html` live `/readyz` probe) | Printable HTML Evidence Report (`ui/components/exportReport.js`) |
| :---: | :---: |
| ![DarkLens Extension Options](docs/media/11-options-readyz-check.png) | ![DarkLens Printable HTML Evidence Report](docs/media/12-evidence-report-html.png) |

> Browse all **14 screenshots** and the **[1280×880 HD WebM video walkthrough](docs/media/darklens-walkthrough.webm)** (including Start screen, PII Redaction diff, Honest Sale A timer, Contradicted Sale B timer, Local-Only error fallback, and `320px` responsive layout) in **[`docs/MEDIA.md`](docs/MEDIA.md)**.

---

## Key Features

- **Modular DOM & Shadow DOM Reader (`extension/core/`):** Handles open & closed Shadow DOM, split rupee nodes (`₹` + `1,447` + `.50`), CSS `::before` pseudo-element currency symbols, split-node minus coupon discounts, introductory monthly subscription rates (`₹99 for 1st month, then ₹799/month`), multi-amount upsell rows (`Protect+ ₹399 (save ₹100)`), `"To Pay"` / `"Order Total"` / `"Amount Payable"` headers (excluding `"Item Total"` / `"Total savings"` decoys), and computed WCAG contrast ratios — tested in Chrome E2E against **12 synthetic HTML reproductions** modeling Indian checkout DOM patterns (`tests/e2e/real_checkout_fixtures.test.js`: Amazon.in, Flipkart, BookMyShow, MakeMyTrip, Zepto/Blinkit, flight, food delivery, OTT, and CSS `::before` shapes — not live authenticated captures).
- **True Offline Local-Only Mode (`extension/core/verify.js`):** Runs deterministic integer-paise total verification, Year-1 vs. ongoing annual renewal calculation, cross-reload countdown comparison (via `chrome.storage.local`), and offline Before & After rechecks directly inside the browser with **zero network requests**. Only Gemini wording and visual checks require Deep Scan (**Send redacted check**).
- **Truthful Intro-Rate Renewal Math:** `MoneyResult` exposes both `first_year` (Year 1 including the intro rate, e.g., `₹8,888`) and `ongoing_annual` (Year 2+ recurring annual rate, e.g., `₹9,588/yr`), and the Side Panel renders `"Year 1: ₹8,888 · then ₹9,588/yr"` whenever an intro rate differs from the ongoing annual rate.
- **Indian-First PII Redactor & Per-Scan Mask Isolation (`extension/core/parse.js`, `piiRegions.js`, `mask.js`):** Masks form fields, iframes, saved-address radio cards, multi-node Tier-1/Tier-2 Indian addresses & PIN codes (preserving nearby delivery fees like `₹40`), emails, phone numbers, Indian UPI PSP handles (`@ok*`, `@ybl`, `@waaxis`, `@ptsbi`, etc.), OTPs/PINs, Luhn/grouped cards (exempting `ORDER`/`AWB`/`TRACKING` IDs), Aadhaar, PAN, and GSTIN. Optional text mask overrides reset automatically on every scan and page change.
- **Evidence-Backed Verdicts & Explainability:** `basket_sneaking` and `drip_pricing` findings only receive `VERIFIED` when linked to an actually counted charge line on a reconciled checkout bill (never from overall bill balance alone), and every finding displays its `Verdict basis` inside *"Why was this flagged?"*.
- **Zero-Text Sale Timer Checks:** On flash-sale countdown pages (`use_gemini: false`), only timestamps, remaining seconds, `has_timer`, and the price string are sent (`controls: []`, `screenshot: null`) — or checked completely offline in Local-Only Mode.
- **Before & After Checkout Verification:** Re-reads the settled checkout page after you untick an add-on yourself (both online and offline via `extension/core/verify.js`), catching silent bundle-discount clawbacks (`Predicted ₹399 → Observed ₹348`).
- **Redacted Evidence Export:** One-click downloadable **JSON** and XSS-escaped **Printable HTML** evidence reports on flagged and clean scans alike (zero raw PII).
- **Live Hot-Reload Extension Options (`extension/options.html`):** Switch between localhost and a custom HTTPS backend URL with optional `X-DarkLens-Token`, on-demand `optional_host_permissions`, and live `/readyz` connection diagnostics.

---

## Architecture & Request Flow

```mermaid
flowchart LR
    subgraph EXT["Chrome MV3 Side Panel (Local-First)"]
        EX["parse.js + domWalk.js + piiRegions.js + extract.js\n(DOM, Shadow DOM, Split/CSS ::before ₹, WCAG Contrast)"]
        MK["mask.js\n(Opaque #111827 PII Masking, Per-Scan Reset)"]
        VF["verify.js\n(True Offline Local-Only Paise, Renewal & Timer Checks)"]
        PV["Masked Preview\n(Shopper Consent / Stay Local Only)"]
        UI["Side Panel UI + exportReport.js\n(Findings, Verdict Basis, Fair Path, JSON/HTML Export)"]
        EX --> MK --> PV
        PV -- "Stay local only (0 network)" --> VF --> UI
    end

    subgraph API["Stateless FastAPI Backend (Python 3.12)"]
        BL["ASGI BodyLimitMiddleware\n(5 MiB Stream Cap + JSON/Encoding Guards)"]
        AR["AuthAndRateLimitMiddleware\n(Token Auth + In-Memory / redis.asyncio Rate Limit + TRUST_PROXY_HOPS)"]
        MN["money.py\n(Integer Paise, first_year & ongoing_annual)"]
        TM["timer.py\n(Grace-Window State Machine)"]
        GM["gemini_client.py\n(3.5s Text Hedge + store=False + ground_findings)"]
        BL --> AR
        AR --> MN
        AR --> TM
        AR --> GM
    end

    PV -- "POST /analyze (Deep Scan)\n(Checkout: Redacted PNG + Controls\nSale: Zero-Text Timer Payload)" --> BL
    MN --> UI
    TM --> UI
    GM --> UI
```

Deep-dive Architecture Decision Records live in [`docs/adr/`](docs/adr/):
- [ADR-001: Deterministic Math vs. LLM Judgment](docs/adr/ADR-001-deterministic-math-vs-llm.md)
- [ADR-002: Client-Side Masking, Zero-Text Payloads & Server-Side Grounding](docs/adr/ADR-002-client-side-masking-and-grounding.md)
- [ADR-003: Vision + Text Hedging & Latency Budgeting](docs/adr/ADR-003-vision-text-hedging-latency.md)

---

## Zero-Install Interactive Sandbox

Try DarkLens immediately **with zero backend setup or API keys**:

- **Hosted GitHub Pages Sandbox:** Open **[https://dheerajdullur.github.io/Dark-Lens/demo-sandbox.html](https://dheerajdullur.github.io/Dark-Lens/demo-sandbox.html)** in any modern browser (auto-published by [`.github/workflows/pages.yml`](.github/workflows/pages.yml)).
- **Run Locally Over HTTP (port `8081` — never collides with backend `:8000`):**
  ```bash
  npm run preview
  # or: python -m http.server 8081
  ```
  Open **`http://localhost:8081/demo-sandbox.html`** for the interactive split-pane sandbox, or **`http://localhost:8081/preview.html`** for the standalone 7-screen UI preview across `320px–420px` widths (see [`UI.md`](UI.md)).
  > **Why HTTP instead of `file://`?** Browsers block same-origin `<iframe>` DOM inspection over `file://`, preventing the sandbox from injecting the live `extension/core/` extractor into the demo shop frame.

---

## Prerequisites & Installation

**Prerequisites:**
- **Python 3.12+**
- **Node.js 22+**
- **Google Chrome** (or Chrome for Testing if running the `--load-extension` E2E test)
- **Gemini API key** from [Google AI Studio](https://aistudio.google.com/apikey) *(optional: without a key, deterministic rupee totals, timer verification, local PII masking, and offline tests still work; Gemini wording checks report `failed`)*

### 1. Clone & Install Python Dependencies

**Windows (PowerShell):**
```powershell
git clone https://github.com/dheerajdullur/Dark-Lens.git
cd Dark-Lens
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements-dev.txt
```

**macOS / Linux (bash / zsh):**
```bash
git clone https://github.com/dheerajdullur/Dark-Lens.git
cd Dark-Lens
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-dev.txt
```

### 2. Configure Environment Variables

Set `GEMINI_API_KEY` in your shell session before starting the backend (never commit `.env` or paste keys into source files). See [`.env.example`](.env.example) for all options:

| Variable | Default | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | *(unset)* | Gemini API key from Google AI Studio (required for live wording/vision checks) |
| `GEMINI_MODEL` | `gemini-helium` | Model override (set e.g. `gemini-2.5-flash` if `gemini-helium` is not enabled on your API key) |
| `GEMINI_DISABLE_THINKING` | `1` | Disables thinking budget for `<3 s` median latency (auto-retries without it if unsupported) |
| `DARKLENS_API_TOKEN` | *(unset)* | Optional shared secret required on `POST /analyze` (`X-DarkLens-Token` or `Authorization: Bearer`) |
| `ALLOWED_EXTENSION_ID` | *(any MV3 ext)* | Optional 32-char Chrome extension ID (`a–p`) to lock CORS to one extension |
| `RATE_LIMIT_PER_MIN` | `60` | Per-IP `POST /analyze` requests per 60 s window (`0` disables rate limiting) |
| `RATE_LIMIT_REDIS_URL` | *(unset)* | Optional Redis URL (`rediss://...`) for shared multi-instance async rate limiting (`redis.asyncio`, requires `pip install ".[redis]"`; `requirements.lock` intentionally excludes `redis` for default single-instance installs) |
| `RATE_LIMIT_FAIL_CLOSED` | `0` | Default `0` fails open if Redis is unreachable; set `1` to fail closed and return HTTP `503` when Redis is unreachable |
| `TRUST_PROXY_HEADERS` | `0` | Set `1` only behind a trusted reverse proxy so rate limiting reads `X-Forwarded-For` |
| `TRUST_PROXY_HOPS` | `1` | Trusted proxy hop count read from right side of `X-Forwarded-For` (`1` = Cloud Run GFE; `2` = ALB + Cloud Armor) |
| `UVICORN_WORKERS` | `1` | Worker count inside the container |

**Setting `GEMINI_API_KEY` securely for your current terminal session:**
```powershell
# Windows PowerShell (prompted and masked — never stored in shell history):
$sec = Read-Host "GEMINI_API_KEY" -AsSecureString
$env:GEMINI_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
```
```bash
# macOS / Linux (silent prompt — never echoed):
read -rsp "GEMINI_API_KEY: " GEMINI_API_KEY && export GEMINI_API_KEY && echo
```

### 3. Start Local Backend + Demo Shops (Single Command)

```bash
npm run dev
# Windows PowerShell if execution policy blocks npm.ps1:
node scripts/dev.mjs
```

Starts both the FastAPI backend (`http://127.0.0.1:8000/healthz`, OpenAPI at `/docs`) and the 5 synthetic demo shops (`http://127.0.0.1:8080/`) with prefixed logs and clean `Ctrl+C` shutdown.

### 4. Load or Package the Chrome Extension

**Load unpacked (development):**
1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select the `Dark-Lens/` root folder (containing `manifest.json`).
3. Pin **DarkLens** to Chrome's toolbar.
4. *(Optional custom backend)* Click the **gear icon** in the side panel header (or right-click DarkLens → **Options**, opening `extension/options.html`), enter your backend URL + optional token, click **Test connection**, and click **Save settings**.

**Package a clean Chrome Web Store `.zip` (zero npm dependencies):**
```bash
npm run pack:extension
```
Writes `dist/darklens-extension-v0.2.1.zip` containing only production MV3 extension files and verifies zero dev, mock, backend, or test files entered the archive.

---

## Usage & Examples

### A. Walk Through the 5 Local Demo Shops (`http://127.0.0.1:8080/`)

| Demo Page | Steps | Expected Result |
|---|---|---|
| [`checkout.html`](demo/checkout.html) | **Review this offer** → inspect masked preview → **Send redacted check** | `₹1,447` today, `₹1,048` without extras, `₹1,398/yr` renewal, 3 grounded findings |
| [`checkout.html`](demo/checkout.html) | Untick **Protect+** yourself → **Compare Before & After** | Verified `−₹399` reduction (`₹1,447 → ₹1,048`) |
| [`checkout-bundle.html`](demo/checkout-bundle.html) | Untick **Protect+** → **Compare Before & After** | `₹1,447 → ₹1,099` (`−₹348` net; `₹51` bundle discount removed) |
| [`checkout-honest.html`](demo/checkout-honest.html) | Review → Send redacted check | Nothing flagged (`₹1,300` verified, `next_year: null`) |
| [`sale-a.html`](demo/sale-a.html) | Review → **Skip 6 minutes** → reload → Review → **Skip past the end** → Review | End time holds (`consistent`), price rises `₹499 → ₹699` |
| [`sale-b.html`](demo/sale-b.html) | Same steps | End time shifts (`suspicious`), price remains `₹499` past deadline (`contradicted`) |

### B. Testing on Real Indian Shopping Websites
1. Open any Indian cart, order summary, or checkout page showing `₹` / `Rs.` / `INR` prices and a **Total / Amount Due / You Pay** row — or a flash-sale product page with a live countdown timer (`mm:ss` / `hh:mm:ss`) + `₹` price.
2. Click the **DarkLens toolbar icon** once on that tab (required per tab by Chrome's minimal `activeTab` permission).
3. Click **Review this offer** → verify your personal details are covered in **Masked Preview** → choose **Send redacted check** or **Stay local only**.

### C. Calling the Backend API Directly (`curl`)

```bash
# Check readiness & Gemini status
curl -sS http://127.0.0.1:8000/readyz

# Run deterministic money verification (no API key required when use_gemini is false)
curl -sS -X POST http://127.0.0.1:8000/analyze \
  -H "Content-Type: application/json" \
  -d '{
    "page_type": "checkout",
    "use_gemini": false,
    "displayed_total": "₹1,447",
    "controls": [
      { "id": "c1", "text": "Annual membership ₹999/year", "kind": "text", "font_px": 15, "contrast": 12.6 },
      { "id": "c2", "text": "Processing fee ₹49", "kind": "text", "font_px": 8, "contrast": 2.54 },
      { "id": "c3", "text": "KoraClub Protect+ cover ₹399/year", "kind": "checkbox", "checked": true, "font_px": 14, "contrast": 11.4 }
    ],
    "lines": [
      { "control_id": "c1", "label": "Annual membership", "amount": "₹999", "period": "yearly", "optional": false },
      { "control_id": "c2", "label": "Processing fee", "amount": "₹49", "period": "once", "optional": false },
      { "control_id": "c3", "label": "KoraClub Protect+ cover", "amount": "₹399", "period": "yearly", "optional": true }
    ]
  }'
```

---

## HTTP API Contract

Every HTTP response attaches `X-Request-ID` (echoed if valid `[A-Za-z0-9._-]{1,64}`, otherwise generated), `X-Content-Type-Options: nosniff`, and `Cache-Control: no-store` on `/analyze`, `/healthz`, and `/readyz`. Interactive OpenAPI documentation is served at `GET /docs`.

- **`GET /healthz`** → `{"status": "ok", "gemini": true, "model": "gemini-helium"}`
- **`GET /readyz`** → `{"status": "ready", "gemini": true, "model": "gemini-helium", "auth_required": false}`
- **`POST /analyze`** — Runs deterministic money verification (`page_type: "checkout"`), deterministic countdown verification (`page_type: "sale"`), and optional grounded Gemini wording/vision analysis (`use_gemini: true`). Unknown request fields are ignored for forward compatibility.
  - **Limits:** `5 MiB` max streaming body (`413`), `4 MiB` max decoded PNG/JPEG screenshot (`422`), `500` max controls, `100` max lines.
  - **Headers:** `Content-Type: application/json` required (`415` otherwise, or `415` on non-`identity` `Content-Encoding`), optional `X-DarkLens-Token` / `Authorization: Bearer` (`401` if `DARKLENS_API_TOKEN` is set), `Retry-After: 60` on rate limit (`429`). All error responses include CORS headers.

<details>
<summary><strong>Full <code>AnalyzeRequest</code> &amp; <code>AnalyzeResponse</code> JSON Schema</strong></summary>

| Request Field | Type | Description |
|---|---|---|
| `page_type` | `"checkout" \| "sale"` | Required. Selects money check (`checkout`) or countdown check (`sale`). |
| `use_gemini` | `boolean` | Default `false`. Enables multimodal/text Gemini dark-pattern analysis. |
| `time_ms` | `integer \| null` | Client timestamp in epoch ms (countdown deadlines). |
| `tab_hidden` | `boolean` | Default `false`. Timer abstains if `true` on current or previous scan. |
| `currency` | `string \| null` | Optional currency code (max 10 chars) for cross-scan currency checks. |
| `grace_seconds` | `integer \| null` | Optional post-expiry buffer (`0–900`, default `15`) before `contradicted`. |
| `has_timer` | `boolean \| null` | Whether an active countdown or ended-offer marker exists on the page. |
| `timer_seconds` | `integer \| null` | Remaining seconds (`0` to `366 * 86400`). |
| `price` | `string \| null` | Prominent sale price string (e.g. `"₹499"`). |
| `previous` | `PreviousScan \| null` | `{ time_ms, timer_seconds, has_timer, price, tab_hidden, currency }`. |
| `controls` | `Control[]` | `{ id, text, kind, checked?, font_px?, contrast? }`. Always `[]` on sale timer scans. |
| `lines` | `Line[]` | `{ control_id?, label, amount, period ("once"\|"monthly"\|"yearly"), optional, intro_amount?, intro_months? (1–11), intro_is_total }`. |
| `displayed_total` | `string \| null` | Total printed on the checkout page (e.g. `"₹1,447"`). |
| `screenshot` | `string \| null` | Base64 PNG/JPEG (`null` on sale pages and Before/After rechecks). |

**Response (`AnalyzeResponse`):**
- `findings[]`: `{ type, control_id, quote, explanation }` where `type` ∈ `basket_sneaking | drip_pricing | confirm_shaming | false_urgency | interface_interference | subscription_trap`.
- `timer`: `null` on checkouts; `{ verdict: "not_enough_yet" | "consistent" | "suspicious" | "contradicted", reason }` on sales.
- `money`: `null` on sales; `{ status: "verified" | "uncertain", today, without_extras, next_year, next_year_without_extras, first_year, first_year_without_extras, ongoing_annual, ongoing_annual_without_extras, reason }` on checkouts (`next_year*`, `first_year*`, and `ongoing_annual*` are `null` for one-time orders; when an intro rate differs from the ongoing rate, `first_year` gives Year 1 incl. intro rate and `ongoing_annual` gives Year 2+ recurring cost, e.g., `"Year 1: ₹8,888 · then ₹9,588/yr"`).
- `gemini`: `"used" | "not_asked" | "failed"`.
- `used_screenshot`: `true` if multimodal vision answered; `false` if the 3.5 s text-only hedge won or Gemini wasn't used.
- `model`: active Gemini model name when invoked (`null` otherwise).

</details>

---

## Testing, Verification Boundaries & Author-Curated Benchmark

**Independent text benchmark.** The offline scarcity detector reached 88.0% precision and 56.7% recall across 1,090 distinct shopping-site messages. It missed 151 of 349 low-stock or high-demand messages. [Method, limitations and reproduction](eval/RESULTS.md#independent-scarcity-test).

[Report a missed or incorrect finding](https://github.com/dheerajdullur/Dark-Lens/issues/new?template=checkout-feedback.yml) using invented examples only. GitHub issues are public.

```bash
# Backend lint, static typing, unit tests, and 60-case offline deterministic check (no API key)
ruff check backend eval tests
mypy backend eval tests/e2e/mock_backend.py --ignore-missing-imports
pytest -q
python -m eval.run --offline

# Live Gemini benchmark vs. keyword-rules baseline (requires GEMINI_API_KEY in shell)
python -m eval.run --repeat 3 --markdown-out eval/RESULTS.md

# Extension, adapter, UI, and 60-case JS↔Python parity tests + TypeScript checkJs check + Chrome Web Store .zip
npm run test:unit
npm run typecheck
npm run pack:extension

# Chrome E2E: DOM shapes, 12 synthetic Indian merchant checkout HTML fixture reproductions, and MV3 Side Panel suite
npm run test:e2e
```

### Verification Boundaries (What Automated CI Verifies vs. What It Does Not)

- **Verified locally & in automated CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)):**
  - Python unit, API, and security tests (`pytest`)
  - JS unit + 60-case JS↔Python parity tests (`npm run test:unit`)
  - 60-case author-curated offline deterministic eval corpus (`python -m eval.run --offline`)
  - Headless Chrome E2E on the 5 synthetic demo pages and 12 synthetic HTML reproductions modeling Indian checkout DOM patterns (`tests/e2e/real_checkout_fixtures.test.js`)
  - Ruff linting, Mypy static checking, TypeScript `checkJs` checking (`npm run typecheck`), `pip-audit`, Markdown link verification, Chrome extension `.zip` packaging, and production Docker image build
- **Not verified in automated CI:**
  - Live Gemini model precision and recall against unseen real-world web checkouts (requires an API key, live calls, and an independent unseen production checkout corpus)
  - Live Docker / Google Cloud Run production deployment (and live Redis / Cloud Armor integration)

### TypeScript `checkJs` Scope (`tsconfig.json`)

`npm run typecheck` runs `tsc` with `allowJs: true`, `checkJs: true`, `noEmit: true`, and `strict: false`, enabling `alwaysStrict`, `noImplicitThis`, `strictBindCallApply`, and `strictFunctionTypes` across `services/`, `extension/core/`, `extension/adapters/`, and `ui/`. It is a JS contract and type check, not full `strict: true` TypeScript compilation.

### Cross-Engine Parity & Synthetic Checkout E2E Fixtures

- **60-Case Cross-Engine Parity (`tests/parity.test.js`):** Runs the browser deterministic engine (`demo-sandbox-engine.js` / `extension/core/verify.js`) against every `eval/cases/*.json` money and timer expectation so local offline execution and the Python backend (`backend/money.py` / `backend/timer.py`) stay mathematically identical.
- **12 Synthetic Indian Checkout HTML Fixture Reproductions (`tests/e2e/real_checkout_fixtures.test.js`):** Synthetic HTML reproductions modeling Indian checkout DOM patterns (Amazon.in, Flipkart, BookMyShow/District, MakeMyTrip/Goibibo, Zepto/Blinkit, flight, food-delivery, OTT intro, saved-address radio card, honest product, multi-amount upsell, and CSS `::before` currency shapes) used to test Chrome extraction and PII redaction — **not** live authenticated merchant page captures.

### 60-Case Author-Curated Synthetic Regression Benchmark

> **Important Scope Note:** The 60-case `1.00` F1 benchmark below is an **author-curated synthetic regression benchmark** (`eval/cases/`), **not** an independent real-world accuracy benchmark on unseen live stores. Live real-world precision and recall on unseen, anonymized production checkouts have **not** been measured yet — building an independent unseen anonymized checkout benchmark with documented failure cases is a key open milestone.

Measured live on the 60-case author-curated synthetic corpus (`gemini-helium` + grounding gate, `repeat=3` → **150 live calls**, 16/50 multimodal PNG screenshots — full breakdown in [`eval/RESULTS.md`](eval/RESULTS.md)):

| Subset | Cases (Finding-Eval) | Live Gemini Macro F1 | Keyword Rules Macro F1 | Live Gemini False Alarms | Rules False Alarms |
| --- | ---: | ---: | ---: | ---: | ---: |
| **Standard Subset** | 42 (32) | **1.00** | 0.90 | 0 / 15 | 1 / 10 |
| **Hard Semantic Subset** | 18 (18) | **1.00** | 0.00 | 0 / 15 | 2 / 5 |
| **Overall Synthetic Corpus** | 60 (50) | **1.00** | 0.75 | 0 / 30 | 3 / 15 |

- **Deterministic money & timer checks:** `180 / 180 (100.0%)`
- **Live Gemini latency:** `150 / 150` completed within the 7 s budget (`min 1.26 s`, `median 2.40 s`, `max 6.00 s`; an earlier `repeat=1` run observed `3 / 50` 7 s timeouts, exercising graceful degradation with verified totals intact).
- **Measured token cost:** `253,963` total tokens across 150 calls (`$0.044` total, `~$0.29` per 1,000 checkouts).

---

## Troubleshooting

| Symptom | Cause & Fix |
|---|---|
| **“Cannot read this page” (`TAB_ACCESS_DENIED`)** | Chrome's minimal `activeTab` permission grants access only after you click the **DarkLens toolbar icon** on the active tab (switching tabs requires clicking the icon once on the new tab). Browser pages (`chrome://`, New Tab, Chrome Web Store) are blocked for all extensions. |
| **“Nothing to check on this page” (`NOTHING_TO_CHECK`)** | DarkLens intentionally skips pages with neither an INR (`₹` / `Rs.` / `INR`) **Total / Amount Due** row nor a countdown timer + `₹` price (for example, product listing pages without a countdown, blogs, or `$`-only US stores). Open the **Cart / Order Summary / Checkout** screen and scan again. |
| **Backend returns `gemini: "failed"` or Options warns `GEMINI_API_KEY not configured`** | Export `GEMINI_API_KEY` in the same terminal where `npm run dev` runs and restart the backend. Deterministic money & timer checks still work without a key. |
| **HTTP 401 (`BACKEND_UNAUTHORIZED`) or HTTP 429 (`BACKEND_RATE_LIMITED`)** | Click **Open settings** right on the error card to check your `X-DarkLens-Token` in `extension/options.html`, or use **Use Local-Only Mode** immediately. |
| **Sandbox shows `file://` warning banner** | Serve over HTTP with `npm run preview` (`http://localhost:8081/demo-sandbox.html`) instead of double-clicking `demo-sandbox.html`. |
| **Windows PowerShell blocks `npm run ...`** | Use `npm.cmd run <script>` or call `node` directly (e.g., `node scripts/dev.mjs`, `node scripts/pack-extension.mjs`). |
| **`integrated.test.js` skips or fails to load unpacked extension** | Branded Google Chrome 137+ disables `--load-extension`. Install Chrome for Testing once via `npx --yes @puppeteer/browsers install chrome@stable` (headless `shapes.test.js`, `real_checkout_fixtures.test.js`, and `capture-readme-media.mjs` work with standard Chrome). |

---

## Honest Limitations & Non-Goals

- **Unmeasured live-store accuracy (open milestone):** The 60-case `1.00` F1 results are from an author-curated synthetic regression benchmark. Real-world precision and recall on unseen, anonymized production checkouts have not been measured yet.
- **INR-focused extraction:** Currency parsing targets Indian checkout conventions (`₹`, `Rs.`, `INR`, Indian comma grouping). Non-INR stores (`$`, `€`, `£`) are currently out of scope.
- **Unlabelled free-form person names:** Heuristic text masking catches form inputs, iframes, saved-address cards, and structured Indian PII, but cannot guarantee redaction of an unlabelled plain-text name sitting outside an input or address block — always inspect **Masked Preview** before clicking **Send redacted check**, or stay local-only.
- **Cross-origin payment iframes:** Masked as opaque `#111827` frames and never inspected by design.
- **English live findings:** Draft Hindi (`हिं`) and Telugu (`తె`) UI chrome exist in `preview.html` mock mode only; live findings remain English pending fluent native-speaker review.
- **Out of scope:** Auto-clicking or completing purchases, verifying warehouse inventory, fake-review scoring, user accounts, crowdsourced price histories, and legal advice.

---

## Security, Self-Hosting & Contributing

Read [how DarkLens handles your data](PRIVACY.md) before using it on a real checkout.

- **Security & Privacy:** See [`SECURITY.md`](SECURITY.md) for the full threat model, privacy boundaries, and vulnerability reporting process.
- **Optional Self-Hosting (Docker / Cloud Run):** Production non-root [`Dockerfile`](Dockerfile), Knative manifest [`deploy/service.yaml`](deploy/service.yaml), and optional step-by-step guide in [`deploy/cloudrun.md`](deploy/cloudrun.md) (no public shared API endpoint is hosted by default).
- **Contributing & Release History:** See [`CONTRIBUTING.md`](CONTRIBUTING.md) for architectural invariants, local verification commands, and PR guidelines, and [`CHANGELOG.md`](CHANGELOG.md) for versioned release notes (tagged `v*` releases publish verified extension `.zip` + `SHA256SUMS.txt` automatically via [`.github/workflows/release.yml`](.github/workflows/release.yml)).

## Repository Map

| Path | Description |
|---|---|
| `backend/` | Stateless FastAPI app, pure ASGI `BodyLimitMiddleware` & `AuthAndRateLimitMiddleware`, in-memory / `redis.asyncio` `ratelimit.py` (with optional `RATE_LIMIT_FAIL_CLOSED=1`), integer-paise `money.py` (`first_year` + `ongoing_annual`), grace-window `timer.py`, hedged `gemini_client.py`, keyword baseline `rules.py` |
| `extension/core/` | Modular page reader (`parse.js`, `domWalk.js`, `piiRegions.js`, `highlight.js`, `extract.js`), offline Local-Only verifier (`verify.js`), canvas masker (`mask.js`), zero-text payload builder, sync storage config |
| `extension/adapters/` | Live MV3 adapters (`pageReader`, `privacyMasker`, `analyzerClient`, `comparisonProvider`, `errors`) |
| `extension/options.html` | Extension Options page for custom backend URL, optional API token, and `/readyz` diagnostics |
| `ui/`, `services/` | Presentation layer (7 modular `ui/screens/*.js`, `exportReport.js`, `i18n.js`) and `checkJs`-checked contract boundary |
| `scripts/` | Single-command dev runner (`dev.mjs`), zero-dependency Chrome Web Store `.zip` packager (`pack-extension.mjs`), and headless Chrome media generator (`capture-readme-media.mjs`) |
| `demo-sandbox.html`, `preview.html` | Zero-install interactive split-pane sandbox and standalone 7-screen UI preview |
| `demo/` | Five synthetic Indian demo shop pages (`python -m demo.server`) |
| `eval/` | 60-case author-curated synthetic regression benchmark (`eval/cases/`, `eval/pages/`), offline/live runner (`eval/run.py`), and [`eval/RESULTS.md`](eval/RESULTS.md) |
| `tests/` | `pytest` backend unit/API/security suite, Node unit + 60-case JS↔Python parity suite (`tests/parity.test.js`), and Chrome CDP E2E + 12 synthetic HTML checkout fixture reproductions (`tests/e2e/`) |
| `docs/` | Documentation index ([`docs/README.md`](docs/README.md)), media showcase ([`docs/MEDIA.md`](docs/MEDIA.md) — 14 `@2x` PNGs, looping GIF & WebM video), and ADRs ([`ADR-001`](docs/adr/ADR-001-deterministic-math-vs-llm.md), [`ADR-002`](docs/adr/ADR-002-client-side-masking-and-grounding.md), [`ADR-003`](docs/adr/ADR-003-vision-text-hedging-latency.md)) |
| `deploy/` | Optional self-hosted Google Cloud Run deployment guide ([`deploy/cloudrun.md`](deploy/cloudrun.md)) and service manifest ([`deploy/service.yaml`](deploy/service.yaml)) |
| `SECURITY.md`, `CONTRIBUTING.md`, `CHANGELOG.md` | Security & privacy policy, contributor invariants/PR checklist, and Keep-a-Changelog release history |
| `.github/` | SHA-256-compatible GitHub Actions workflows (`actions/checkout@v7`): 4-job CI with `pip-audit` & Markdown link verification ([`ci.yml`](.github/workflows/ci.yml)), GitHub Pages sandbox deployment ([`pages.yml`](.github/workflows/pages.yml)), tagged Release packaging + SHA-256 checksums ([`release.yml`](.github/workflows/release.yml)), and weekly Dependabot updates ([`dependabot.yml`](.github/dependabot.yml)) |

## License

MIT — see [`LICENSE`](LICENSE).
