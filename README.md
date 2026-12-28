# DarkLens

[![CI](https://github.com/dheerajdullur/Dark-Lens/actions/workflows/ci.yml/badge.svg)](https://github.com/dheerajdullur/Dark-Lens/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Python 3.12+](https://img.shields.io/badge/Python-3.12%2B-3776AB.svg)](pyproject.toml)
[![Node 22+](https://img.shields.io/badge/Node-22%2B-339933.svg)](package.json)
[![Chrome MV3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4.svg)](manifest.json)

A local-first Chrome Manifest V3 Side Panel and stateless Python verification backend that inspect Indian checkout and flash-sale pages for dark patterns — reporting plain-language findings grounded in exact page quotes alongside deterministic rupee and countdown math.

**Core principles:**
- **Local-first privacy:** Form inputs, iframes, saved-address cards, and detected PII (emails, phones, Indian UPI handles, cards, OTPs/PINs, Aadhaar, PAN, GSTIN, addresses) are masked on your device before you preview and approve what leaves your browser.
- **Python owns all math; Gemini never calculates:** Integer-paise totals, bundled discount losses, introductory monthly renewal totals, and cross-reload countdown deadlines are verified deterministically in Python.
- **Grounded findings only:** Every Gemini finding must reference a real extracted `control_id` and quote verbatim text from that control, or the server drops it.
- **Read-only helper:** DarkLens never clicks anything on the page, and nothing it reports is a legal judgement.

---

## Visual Showcase

| Masked Preview (`#111827` PII Redaction) | Grounded Findings & Fair Path | Before & After Delta Recheck |
| :---: | :---: | :---: |
| ![DarkLens Masked Preview](docs/media/masked-preview.png) | ![DarkLens Grounded Findings](docs/media/grounded-findings.png) | ![DarkLens Before & After Delta](docs/media/before-after-delta.png) |

### Interactive Split-Pane Sandbox (`demo-sandbox.html`)

![DarkLens Interactive Split-Pane Sandbox Overview](docs/media/sandbox-overview.png)

*(Regenerate these screenshots locally at any time with `node scripts/capture-readme-media.mjs`.)*

---

## Architecture

```mermaid
flowchart LR
    subgraph EXT["Chrome MV3 Side Panel (Local-First)"]
        EX["parse.js + domWalk.js + piiRegions.js + extract.js\n(DOM, Shadow DOM, Split/CSS ::before ₹, WCAG Contrast)"]
        MK["mask.js\n(Opaque #111827 PII Masking)"]
        PV["Masked Preview\n(Shopper Consent / Local-Only)"]
        UI["Side Panel UI + exportReport.js\n(Findings, Fair Path, JSON/HTML Export)"]
        EX --> MK --> PV --> UI
    end

    subgraph API["Stateless FastAPI Backend (Python 3.12)"]
        BL["ASGI BodyLimitMiddleware\n(5 MiB Stream Cap + JSON/Encoding Guards)"]
        AR["AuthAndRateLimitMiddleware\n(Token Auth + In-Memory / Redis Rate Limit + TRUST_PROXY_HOPS)"]
        MN["money.py\n(Integer Paise & Intro Rates)"]
        TM["timer.py\n(Grace-Window State Machine)"]
        GM["gemini_client.py\n(3.5s Text Hedge + store=False + ground_findings)"]
        BL --> AR
        AR --> MN
        AR --> TM
        AR --> GM
    end

    PV -- "POST /analyze\n(Checkout: Redacted PNG + Controls\nSale: Zero-Text Timer Payload)" --> BL
    MN --> UI
    TM --> UI
    GM --> UI
```

See [`docs/README.md`](docs/README.md) and the Architecture Decision Records in [`docs/adr/`](docs/adr/) for deep dives on deterministic math vs. LLM judgment ([ADR-001](docs/adr/ADR-001-deterministic-math-vs-llm.md)), masking & grounding ([ADR-002](docs/adr/ADR-002-client-side-masking-and-grounding.md)), and vision/text hedging ([ADR-003](docs/adr/ADR-003-vision-text-hedging-latency.md)).

---

## Zero-Install Interactive Sandbox

Try DarkLens immediately **with zero backend setup or API keys**:

- **Live GitHub Pages Demo:** Open **[https://dheerajdullur.github.io/Dark-Lens/demo-sandbox.html](https://dheerajdullur.github.io/Dark-Lens/demo-sandbox.html)** directly in any modern browser (published via [`.github/workflows/pages.yml`](.github/workflows/pages.yml)).
- **Run Locally Over HTTP:** Start a local static server and open `http://localhost:8000/demo-sandbox.html`:
  ```bash
  npm run preview
  # or: python -m http.server 8000
  ```
  > **Why HTTP instead of double-clicking `demo-sandbox.html`?** Browsers treat `file://` pages as opaque cross-origin documents and block the sandbox from injecting the real `extension/core/` DOM extractor into the demo store `<iframe>`. Serving over `http://localhost:8000` enables live same-origin iframe inspection.
- **Standalone 7-Screen UI Preview:** Visit `http://localhost:8000/preview.html` (or open [`preview.html`](preview.html) directly) to inspect all 7 side-panel screens across `320px–420px` widths (see [`UI.md`](UI.md)).

---

## Quickstart

Requirements: **Python 3.12+**, **Node.js 22+**, **Google Chrome**, and a Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey).

### 1. Install Dependencies

**Windows (PowerShell):**
```powershell
git clone https://github.com/dheerajdullur/Dark-Lens.git
cd Dark-Lens
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements-dev.txt
$env:GEMINI_API_KEY = "paste-your-key-here"
```

**macOS / Linux (bash / zsh):**
```bash
git clone https://github.com/dheerajdullur/Dark-Lens.git
cd Dark-Lens
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-dev.txt
export GEMINI_API_KEY="paste-your-key-here"
```

### 2. Start Backend + Demo Shops (Single Command)

```bash
npm run dev
```

`scripts/dev.mjs` automatically discovers your `.venv` Python, launches both the FastAPI backend (`http://127.0.0.1:8000/healthz`, OpenAPI at `/docs`) and the synthetic demo shops (`http://127.0.0.1:8080/`) with prefixed `[backend]` / `[demo]` logs, and terminates both cleanly on `Ctrl+C`.

*(Prefer running them separately? Run `uvicorn backend.app:app --host 127.0.0.1 --port 8000` in terminal 1 and `python -m demo.server` in terminal 2.)*

### 3. Load or Package the Chrome Extension

**Load unpacked (development):**
1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select the `Dark-Lens/` folder (the root containing `manifest.json`).
3. Pin **DarkLens** to the toolbar and click its icon while viewing a demo page.
4. *(Optional — Cloud Run / custom server)* Right-click the DarkLens icon → **Options** (`extension/options.html`) to set a custom backend URL and optional `DARKLENS_API_TOKEN`. Chrome requests host permission for your custom origin on demand via `optional_host_permissions`.

**Build a Chrome Web Store `.zip` archive (zero npm dependencies):**
```bash
npm run pack:extension
```
Writes `dist/darklens-extension-v0.2.0.zip` containing ONLY production MV3 files (`manifest.json`, `assets/icons/`, `extension/`, production `ui/`, and `services/types.js` + `services/interfaces.js`) and verifies zero dev/mock/backend/test files entered the archive.

### 4. Try the Synthetic Demo Shops (`http://127.0.0.1:8080/`)

| Page | Steps | Expected Result |
|---|---|---|
| **Checkout** | **Review this offer** → inspect masked preview → **Send redacted check** | `₹1,447` today, `₹1,048` without add-on, `₹1,398/yr` renewal, 3 grounded findings |
| **Checkout** | Untick Protect+ on the page → **Compare Before & After** | Verified `−₹399` reduction (`₹1,447 → ₹1,048`) |
| **Bundle Checkout** | Untick Protect+ → **Compare Before & After** | `₹1,447 → ₹1,099` (`−₹348` net; `₹51` bundle discount removed) |
| **Honest Checkout** | Review → Send redacted check | Nothing flagged (`₹1,300` verified, `next_year: null`) |
| **Sale A (Real Timer)** | Review → **Skip 6 minutes** → reload → Review → **Skip past the end** → Review | End time holds (`consistent`), price rises `₹499 → ₹699` |
| **Sale B (Fake Timer)** | Same steps | End time shifts (`suspicious`), price remains `₹499` past deadline (`contradicted`) |

---

## Deploying to Google Cloud Run

Ready-to-deploy production infrastructure lives in [`deploy/cloudrun.md`](deploy/cloudrun.md) and [`deploy/service.yaml`](deploy/service.yaml):

- Non-root container built from [`Dockerfile`](Dockerfile) (supports pinned `requirements.lock` when present, falling back to `requirements.txt`, zero dev/test packages).
- Secret Manager wiring for `GEMINI_API_KEY` and `DARKLENS_API_TOKEN`, plus `/readyz` startup and `/healthz` liveness probes.
- Right-to-left proxy hop extraction (`TRUST_PROXY_HEADERS=1`, `TRUST_PROXY_HOPS=1` behind Cloud Run GFE or `2` behind External ALB + Cloud Armor) so attacker-supplied leftmost `X-Forwarded-For` values cannot spoof per-IP buckets.
- Optional shared Redis rate limiting across multiple Cloud Run instances via `RATE_LIMIT_REDIS_URL` (`backend/ratelimit.py` → `RedisRateLimiter` with fail-open resilience).
- Copy-pasteable `gcloud run deploy`, Cloud Armor guidance, and `extension/options.html` pairing steps in [`deploy/cloudrun.md`](deploy/cloudrun.md).

---

## HTTP API Contract

Every HTTP response includes an `X-Request-ID` header for structured log correlation (request bodies and page text are never logged). Interactive OpenAPI docs are available at `GET /docs`.

### `GET /healthz`

Liveness probe used by local checks, Cloud Run, and the container `HEALTHCHECK`.

```json
{
  "status": "ok",
  "gemini": true,
  "model": "gemini-helium"
}
```

### `GET /readyz`

Startup/readiness probe exposing model and authentication status.

```json
{
  "status": "ready",
  "gemini": true,
  "model": "gemini-helium",
  "auth_required": false
}
```

### `POST /analyze`

Runs deterministic money verification (`page_type: "checkout"`), deterministic countdown verification (`page_type: "sale"`), and optional grounded Gemini wording/vision analysis (`use_gemini: true`). Unknown request fields are ignored for forward compatibility.

**Headers:**
- `Content-Type: application/json` (required)
- `X-DarkLens-Token: <token>` or `Authorization: Bearer <token>` (required only when `DARKLENS_API_TOKEN` is configured on the server)
- `X-Request-ID: <id>` (optional; echoed back if valid `[A-Za-z0-9._-]{1,64}`, otherwise generated)

**Limits & Error Status Codes:**
- Max request body: `5 MiB` (enforced by pure ASGI streaming `BodyLimitMiddleware` → `413`)
- Max screenshot: `4 MiB` decoded PNG/JPEG (`422` if invalid base64, non-PNG/JPEG, or oversized)
- Max controls: `500`; max lines: `100`
- Status codes: `400` invalid `Content-Length`, `401` missing/invalid API token, `413` body > 5 MiB, `415` unsupported `Content-Encoding` or non-JSON `Content-Type`, `422` Pydantic validation error, `429` per-IP rate limit exceeded. All error responses include CORS headers.

**Request Schema (`AnalyzeRequest`):**

| Field | Type | Description |
|---|---|---|
| `page_type` | `"checkout" \| "sale"` | Required. Selects money check (`checkout`) or countdown check (`sale`). |
| `use_gemini` | `boolean` | Default `false`. Enables multimodal/text Gemini dark-pattern analysis. |
| `time_ms` | `integer \| null` | Client timestamp in epoch milliseconds (used for countdown deadlines). |
| `tab_hidden` | `boolean` | Default `false`. If `true` on current or previous scan, timer abstains. |
| `currency` | `string \| null` | Optional currency code (max 10 chars) for cross-scan currency checks. |
| `grace_seconds` | `integer \| null` | Optional post-expiry buffer (`0–900`, default `15`) before `contradicted`. |
| `has_timer` | `boolean \| null` | Whether an active countdown or ended-offer marker exists on the page. |
| `timer_seconds` | `integer \| null` | Remaining seconds on countdown (`0` to `366 * 86400`). |
| `price` | `string \| null` | Prominent sale price string (e.g. `"₹499"`). |
| `previous` | `PreviousScan \| null` | `{ time_ms, timer_seconds, has_timer, price, tab_hidden, currency }`. |
| `controls` | `Control[]` | Extracted visible controls: `{ id, text, kind, checked?, font_px?, contrast? }`. Always `[]` on sale timer scans. |
| `lines` | `Line[]` | Extracted price lines: `{ control_id?, label, amount, period ("once"\|"monthly"\|"yearly"), optional, intro_amount?, intro_months? (1–11), intro_is_total }`. |
| `displayed_total` | `string \| null` | Total printed on the checkout page (e.g. `"₹1,447"`). |
| `screenshot` | `string \| null` | Base64 PNG or JPEG (optional `data:` prefix stripped). `null` on sale pages and Before/After rechecks. |

**Example Checkout Request:**

```json
{
  "page_type": "checkout",
  "use_gemini": true,
  "displayed_total": "₹1,447",
  "controls": [
    { "id": "c1", "text": "Annual membership ₹999/year", "kind": "text", "font_px": 15, "contrast": 12.6 },
    { "id": "c2", "text": "Processing fee ₹49", "kind": "text", "font_px": 8, "contrast": 2.54 },
    { "id": "c3", "text": "KoraClub Protect+ cover ₹399/year", "kind": "checkbox", "checked": true, "font_px": 14, "contrast": 11.4 },
    { "id": "c4", "text": "No thanks, I prefer to pay full repair costs", "kind": "link", "font_px": 12, "contrast": 4.5 }
  ],
  "lines": [
    { "control_id": "c1", "label": "Annual membership", "amount": "₹999", "period": "yearly", "optional": false },
    { "control_id": "c2", "label": "Processing fee", "amount": "₹49", "period": "once", "optional": false },
    { "control_id": "c3", "label": "KoraClub Protect+ cover", "amount": "₹399", "period": "yearly", "optional": true }
  ],
  "screenshot": "iVBORw0KGgo..."
}
```

**Response Schema (`AnalyzeResponse`):**

```json
{
  "findings": [
    {
      "type": "basket_sneaking",
      "control_id": "c3",
      "quote": "KoraClub Protect+ cover ₹399/year",
      "explanation": "An optional annual protection plan is already ticked for you."
    },
    {
      "type": "drip_pricing",
      "control_id": "c2",
      "quote": "Processing fee ₹49",
      "explanation": "A ₹49 fee is printed in tiny, low-contrast text."
    },
    {
      "type": "confirm_shaming",
      "control_id": "c4",
      "quote": "No thanks, I prefer to pay full repair costs",
      "explanation": "The decline link uses guilt-trip wording to discourage opting out."
    }
  ],
  "timer": null,
  "money": {
    "status": "verified",
    "today": "₹1,447",
    "without_extras": "₹1,048",
    "next_year": "₹1,398",
    "next_year_without_extras": "₹999",
    "reason": ""
  },
  "gemini": "used",
  "used_screenshot": true,
  "model": "gemini-helium"
}
```

- `findings[].type`: `"basket_sneaking" | "drip_pricing" | "confirm_shaming" | "false_urgency" | "interface_interference" | "subscription_trap"`
- `timer`: `null` on checkouts; `{ "verdict": "not_enough_yet" | "consistent" | "suspicious" | "contradicted", "reason": "..." }` on sale pages.
- `money`: `null` on sale pages; `{ "status": "verified" | "uncertain", "today", "without_extras", "next_year", "next_year_without_extras", "reason" }` on checkouts (`next_year` and `next_year_without_extras` are `null` when no recurring lines exist).
- `gemini`: `"used" | "not_asked" | "failed"`.
- `used_screenshot`: `true` when multimodal vision returned the answer; `false` when text-only hedged fallback won or Gemini was not asked/failed.
- `model`: active Gemini model name when Gemini was invoked (`null` otherwise).

---

## Security & Privacy Model

| Layer | Protection | Honest Boundary |
|---|---|---|
| **Client-side masking** | Never reads `.value` of form fields; paints `#111827` over all inputs, iframes, saved-address radio cards, and detected PII (email, Indian UPI incl. `@waaxis`, phone, OTP/PIN, Luhn/grouped cards, Aadhaar, PAN, GSTIN, Indian addresses). | Unlabelled plain-text person names rendered outside inputs or address cards may remain visible — review the **Masked Preview** before clicking **Send redacted check**, or choose **Stay local only**. |
| **Zero-text sale payloads** | On sale countdown checks (`use_gemini: false`), `screenshot` is `null` and `controls` is `[]` — zero visible page copy leaves the browser. | Only timestamps, countdown seconds, `has_timer`, and price string are sent. |
| **Non-retention (`store=False`)** | `google-genai>=2.33.0` sets `store=False` on every `generate_content` call; backend is stateless with no database and logs only request metadata (`request_id`, path, status, latency). | Verify zero stored rows in Google AI Studio Logs under your API billing tier before sending real shopper pages. |
| **Prompt-injection & grounding** | Untrusted copy is wrapped in `<page_data>...</page_data>` with `</page_data` escaped (`<\/page_data`); `ground_findings` drops any finding lacking an existing `control_id` and verbatim quote (`>=4` chars) or claiming `basket_sneaking` on an unticked control. | Grounded findings still reflect LLM judgment on wording — always labelled `SUSPECTED`, never legal advice. |
| **Cloud Run hardening** | Pure ASGI 5 MiB body limit + JSON/encoding guards (`415`), `ALLOWED_EXTENSION_ID` CORS locking, optional `DARKLENS_API_TOKEN` (`hmac.compare_digest`), per-IP rate limiting (`RATE_LIMIT_PER_MIN`, optional shared Redis via `RATE_LIMIT_REDIS_URL`), and right-to-left proxy hop extraction (`TRUST_PROXY_HEADERS=1`, `TRUST_PROXY_HOPS`). | Without `RATE_LIMIT_REDIS_URL`, rate limiting is in-memory per container instance; configure Redis and/or Cloud Armor for multi-instance Cloud Run deployments (see [`deploy/cloudrun.md`](deploy/cloudrun.md)). |

See [`.env.example`](.env.example), [`Dockerfile`](Dockerfile), and [`deploy/cloudrun.md`](deploy/cloudrun.md) for all environment variables and deployment hardening steps.

---

## Testing & 60-Case Evaluation Benchmark

```bash
# Backend lint, typecheck, and unit tests (zero live Gemini calls)
ruff check backend eval tests
mypy backend eval --ignore-missing-imports
pytest -q

# 60-case evaluation benchmark — standard subset vs. hard semantic subset F1 + 100% deterministic money/timer checks (CI-safe, no API key)
python -m eval.run --offline

# Live Gemini benchmark against the keyword-rules baseline (requires GEMINI_API_KEY)
python -m eval.run

# Extension, adapter, and UI unit tests + strict checkJs typecheck + Chrome Web Store .zip bundle (Node 22+)
npm run test:unit
npm run typecheck
npm run pack:extension

# Cross-platform Chrome E2E (runs against the REAL FastAPI backend by default!) + 7 real-world Indian checkout HTML fixtures
npx --yes @puppeteer/browsers install chrome@stable
npm run test:e2e
```

- **Real FastAPI E2E by default:** `tests/e2e/integrated.test.js` automatically launches the real FastAPI backend via `python -m tests.e2e.mock_backend --port 0` (exercising `backend/app.py`, `money.py`, `timer.py`, and `ground_findings()`), falling back to the Node stub only when Python deps are unavailable or `DARKLENS_USE_STUB=1`. To proxy through an externally running backend with live Gemini, set `DARKLENS_BACKEND=http://127.0.0.1:8000`.
- **Strict JS typechecking (`checkJs: true`):** `npm run typecheck` runs `tsc --noEmit` across `services/**/*.js` and `extension/core/**/*.js` and is enforced in CI.
- **60-case benchmark (Standard vs. Hard Semantic Subsets):** Measured live (`gemini-helium` + quote-grounding gate, `repeat=3` → **150 live Gemini calls**, 16/50 multimodal PNG screenshots):

  | Subset | Cases (Finding-Eval) | Live Gemini Macro F1 | Keyword Rules Macro F1 | Live Gemini False Alarms | Rules False Alarms |
  | --- | ---: | ---: | ---: | ---: | ---: |
  | **Standard Subset** | 42 (32) | **1.00** | 0.90 | 0 / 15 | 1 / 10 |
  | **Hard Semantic Subset** | 18 (18) | **1.00** | 0.00 | 0 / 15 | 2 / 5 |
  | **Overall Corpus** | 60 (50) | **1.00** | 0.75 | 0 / 30 | 3 / 15 |

  - **Deterministic math & timer accuracy:** `180 / 180 (100.0%)`
  - **Live Gemini latency & reliability:** `150 / 150` completed within the 7 s budget (`min 1.26 s`, `median 2.40 s`, `max 6.00 s`; an earlier `repeat=1` run observed `3 / 50` 7 s timeouts, demonstrating why the server degrades gracefully with verified totals intact when Gemini is slow).
  - **Measured token cost:** `253,963` total tokens across 150 calls (`$0.044` total, `~$0.29` per 1,000 checkouts). See [`eval/RESULTS.md`](eval/RESULTS.md) for the full per-category breakdown.

---

## Repository Map

| Path | Description |
|---|---|
| `backend/` | Stateless FastAPI app, ASGI middlewares, pluggable in-memory/Redis `ratelimit.py`, integer-paise `money.py`, grace-window `timer.py`, hedged `gemini_client.py`, keyword baseline `rules.py` |
| `extension/core/` | Modular page reader (`parse.js`, `domWalk.js`, `piiRegions.js`, `extract.js` incl. CSS `::before` ₹), canvas masker (`mask.js`), zero-text payload builder, sync storage config |
| `extension/adapters/` | Live MV3 adapters (`pageReader`, `privacyMasker`, `analyzerClient`, `comparisonProvider`) |
| `extension/options.html` | Extension Options page for custom Cloud Run backend URL & optional API token |
| `ui/`, `services/` | Strict presentation layer (7 modular `ui/screens/*.js`, `exportReport.js`, `i18n.js`) and `checkJs`-verified contract boundary |
| `scripts/` | Zero-dependency Chrome Web Store packager (`pack-extension.mjs`), single-command dev runner (`dev.mjs`), and headless README media generator (`capture-readme-media.mjs`) |
| `deploy/` | Production Google Cloud Run guide ([`deploy/cloudrun.md`](deploy/cloudrun.md)) and Knative v1 service manifest ([`deploy/service.yaml`](deploy/service.yaml)) |
| `demo-sandbox.html`, `preview.html` | Zero-install interactive split-pane sandbox and standalone 7-screen UI preview |
| `demo/` | Five synthetic Indian demo shop pages (`python -m demo.server`) |
| `eval/` | 60-case benchmark suite (`eval/cases/*.json` incl. hard semantic subset), offline/live runner (`eval/run.py`), and [`eval/RESULTS.md`](eval/RESULTS.md) |
| `tests/` | `pytest` backend suite, Node unit tests, and cross-platform Chrome CDP E2E + 7 real Indian checkout fixtures (`tests/e2e/`) |
| `docs/` | Documentation index ([`docs/README.md`](docs/README.md)), showcase media (`docs/media/`), and ADRs ([`ADR-001`](docs/adr/ADR-001-deterministic-math-vs-llm.md), [`ADR-002`](docs/adr/ADR-002-client-side-masking-and-grounding.md), [`ADR-003`](docs/adr/ADR-003-vision-text-hedging-latency.md)) |
| `.github/workflows/` | GitHub Actions CI ([`ci.yml`](.github/workflows/ci.yml): backend lint/mypy/pytest/eval, Node unit + `checkJs` typecheck + `.zip` bundle verification, real FastAPI Chrome E2E under Xvfb, Docker prod build) and GitHub Pages sandbox deployment ([`pages.yml`](.github/workflows/pages.yml)) |

## License

MIT — see [`LICENSE`](LICENSE).
