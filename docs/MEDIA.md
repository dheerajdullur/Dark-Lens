# DarkLens Visual Showcase & Media Guide (`docs/MEDIA.md`)

Every image, animation, and video in `docs/media/` is rendered by headless Google Chrome (`scripts/capture-readme-media.mjs`) against the DarkLens application — no hand-edited mockups, no external video binaries, and no real shopper PII.

> **Fixture Scope Note:** All captures below run against the 5 synthetic local demo pages (`demo/*.html`), not live authenticated storefronts. Similarly, the 12 Chrome E2E merchant fixtures (`tests/e2e/real_checkout_fixtures.test.js`) are **synthetic HTML reproductions** modeling Indian checkout DOM patterns (Amazon.in, Flipkart, BookMyShow, MakeMyTrip, Zepto/Blinkit shapes), not live authenticated merchant page captures.

---

## Capture Provenance (Honest Breakdown)

| Media Files | How They Were Captured | What Runs Live vs. Replay |
|---|---|---|
| `01`–`10`, `darklens-demo.gif` | Real Chrome rendering `demo-sandbox.html` against the 5 synthetic demo shops (`demo/*.html`) | **Live** `extension/core/` DOM extractor (`parse.js`, `domWalk.js`, `piiRegions.js`, `highlight.js`, `extract.js`), **live** `#111827` masked canvas renderer, **live** integer-paise arithmetic & countdown timer checks, and **recorded** Gemini wording replay (`demo-sandbox-engine.js`) |
| `darklens-walkthrough.webm` | Real Chrome recording a `1280×880 @ 30fps` canvas compositor (`HTMLCanvasElement.captureStream(30)` + `MediaRecorder`, VP9/VP8 WebM) directly from the 6 freshly captured `@2x` screenshots (`01`, `02`, `03`, `04`, `05`, `09`) | Composed from the headless Chrome frames above with `400 ms` alpha crossfades and a bottom step-caption/progress ribbon — no FFmpeg or external binaries |
| `11-options-readyz-check.png` | Real Chrome rendering `extension/options.html` probing a live local FastAPI server (`backend/app.py`) | **Live** `GET /readyz` probe against the actual FastAPI backend (honestly showing `Gemini: not configured` when captured without `GEMINI_API_KEY`) |
| `12-evidence-report-html.png` | Real Chrome rendering the HTML string produced by `ui/components/exportReport.js` | **Live** `DarkLensExport.toPrintableHtml(DarkLensExport.buildReport(...))` from the completed KoraClub checkout + Before/After recheck |
| `13`, `14` | Real Chrome rendering `preview.html` (standalone UI harness) | Explicitly labeled **UI Preview** states verifying error recovery (`BACKEND_TIMEOUT_8S` + Local-Only Mode fallback) and ultra-narrow `320px` responsive stacking |

---

## HD Video Walkthrough (`docs/media/darklens-walkthrough.webm`) & Animated GIF

### HD Video Walkthrough (1280×880 @ 30fps WebM)

- **File:** [`docs/media/darklens-walkthrough.webm`](media/darklens-walkthrough.webm) (`1280×880`, `30 fps`, `~18.4 s`, VP9/VP8 WebM, `1.2 Mbps` target bitrate, smooth `400 ms` crossfades, `#020617` bottom caption & progress ribbon)
- **Playback:** Open [`media/darklens-walkthrough.webm`](media/darklens-walkthrough.webm) directly in Google Chrome, Edge, Firefox, Safari 17.4+, VLC, or any HTML5 `<video>` player. On GitHub Markdown pages where local `.webm` files do not inline-autoplay, click the file link to view or download the WebM recording, or preview the inline looping GIF below.

| Step | Source `@2x` Frame | Walkthrough Caption |
| :---: | --- | --- |
| **1/6** | `01-sandbox-checkout-start.png` | Local-First Side Panel Start (Zero Auto-Clicks) |
| **2/6** | `02-masked-preview-live.png` | Local `#111827` PII Masking Before Any Upload |
| **3/6** | `03-checkout-findings-highlight.png` | Grounded Findings, Exact Quotes & On-Page Highlight |
| **4/6** | `04-before-after-standard.png` | Verified `−₹399` Opt-Out Delta After Shopper Unticks |
| **5/6** | `05-before-after-bundle-delta.png` | Coupled `−₹51` Bundle Discount Clawback Caught |
| **6/6** | `09-sale-b-fake-timer-suspicious.png` | Resetting Flash-Sale Countdown Caught Deterministically |

### Inline Looping Animated GIF (`docs/media/darklens-demo.gif`)

![DarkLens End-to-End Checkout Walkthrough](media/darklens-demo.gif)

*Looping GIF89a walkthrough captured directly from live Chrome frames: KoraClub Checkout Start → Live `#111827` Masked Preview → Grounded Findings + Live On-Page Highlight → Verified `−₹399` Before & After Delta → Coupled `−₹51` Bundle Discount Detection.*

---

## Complete 14-Screenshot Gallery

### 1. Checkout Audit, Local PII Masking & On-Page Highlighting

| # | Preview | What It Demonstrates |
| :---: | --- | --- |
| **01** | ![KoraClub Checkout Start](media/01-sandbox-checkout-start.png) | **Start Screen (`demo/checkout.html`):** Split-pane view of KoraClub checkout (`₹1,447` due today, pre-ticked `Protect+` add-on, tiny `8 px` `₹49` fee, guilt-trip decline link) alongside the live Side Panel Start screen (`Adapter: live`) showing scope and honest limits before any scan runs. |
| **02** | ![Live Masked Preview](media/02-masked-preview-live.png) | **Local-First Masked Preview (`#111827`):** All 6 typed personal/payment inputs (`Full name`, `Email`, `Mobile number`, `Card number`, `Expiry`, `CVV`) are painted over locally before upload (`6/6 masked`, zero `.value` reads). Only allowlisted price/offer facts remain visible for shopper review before clicking **Send redacted check** or **Stay local only**. |
| **03** | ![Grounded Findings & Live Highlight](media/03-checkout-findings-highlight.png) | **Grounded Findings & On-Page Highlight:** Verified `₹1,447` due today vs. `₹1,048` Fair Path estimate (`₹1,398/yr` renewal), 3 findings with **"Why was this flagged?"** expanded (`observed_quote`, `evidence_ids`, missing context), and `highlight.js`'s live amber outline drawn directly over `KoraClub Protect+ cover` on the page without clicking anything. |

### 2. Before & After Rechecks, Coupled Bundle Math & PII Redaction Diff

| # | Preview | What It Demonstrates |
| :---: | --- | --- |
| **04** | ![Before & After Standard Recheck](media/04-before-after-standard.png) | **Standard Opt-Out Recheck (`−₹399`):** After the shopper unticks `Protect+` themselves (`Pay ₹1,048`), DarkLens re-reads the checkout and verifies `₹1,447 → ₹1,048` (`−₹399 today`, renewal drops `₹1,398/yr → ₹999/yr`). |
| **05** | ![Coupled Bundle Discount Delta](media/05-before-after-bundle-delta.png) | **Coupled Bundle Discount Loss (`demo/checkout-bundle.html`):** When removing `Protect+` causes the store to drop a `₹51` bundle discount (`₹1,447 → ₹1,099`), DarkLens catches the discrepancy between predicted (`₹399`) and observed (`₹348`) savings (`−₹51 discount dropped`). |
| **06** | ![PII Redaction Diff](media/06-pii-redaction-diff.png) | **PII Redaction Diff (`Before & After → PII redaction`):** Transparent row-by-row proof that every typed input is `[EXCLUDED_INPUT]` (never read) while price rows and totals stay visible. |
| **07** | ![Honest Clean Control Store](media/07-honest-checkout-clean.png) | **Clean Control Page (`demo/checkout-honest.html`):** One-time purchase (`Tarang Books`, `₹1,300` with unticked gift wrap) produces a **Nothing flagged on this page** state with 0 findings on this synthetic control, explicit coverage limits, and JSON/HTML report export. |

### 3. Deterministic Cross-Reload Sale Timer Verification

| # | Preview | What It Demonstrates |
| :---: | --- | --- |
| **08** | ![Sale A Honest Timer](media/08-sale-a-honest-timer.png) | **Honest Countdown (`demo/sale-a.html`):** After advancing past expiry, the offer ends and the price rises `₹499 → ₹699` — marked `Consistent` under **What we checked**. |
| **09** | ![Sale B Resetting Timer Suspicious](media/09-sale-b-fake-timer-suspicious.png) | **Resetting Countdown (`demo/sale-b.html`, +6 min reload):** Reloading resets the timer back to `15:00` while the clock advances 6 minutes — deterministic timer math flags `The end of the sale moved 6 min later` (`Suspected`). |
| **10** | ![Sale B Past Expiry Contradicted](media/10-sale-b-fake-timer-contradicted.png) | **Expired Countdown Contradicted (`demo/sale-b.html`, past deadline):** Countdown hits `00:00` past the 15 s grace window while price stays `₹499` — escalated to high-impact `Contradicted`. |

### 4. Configuration, Evidence Export, Error Resilience & Responsive Layout

| # | Preview | What It Demonstrates |
| :---: | --- | --- |
| **11** | ![Extension Options Live /readyz Probe](media/11-options-readyz-check.png) | **Chrome Extension Options (`extension/options.html`):** Localhost / Cloud Run HTTPS endpoint presets, optional `X-DarkLens-Token` input, and live `GET /readyz` probe against the actual FastAPI backend (here honestly warning that `GEMINI_API_KEY` is not yet set in the capture environment). |
| **12** | ![Printable HTML Evidence Report](media/12-evidence-report-html.png) | **Printable HTML Evidence Report (`ui/components/exportReport.js`):** Self-contained, XSS-escaped printable HTML report containing verified INR totals, Before & After delta, grounded findings, embedded `#111827`-masked screenshot, limitations, and non-legal disclaimer — zero raw PII. |
| **13** | ![Error Resilience & Local Fallback](media/13-error-resilience-fallback.png) | **Error Recovery & Local-Only Fallback (`preview.html` UI Preview):** When the backend times out (`BACKEND_TIMEOUT_8S`), DarkLens confirms no redacted preview was kept, offers one-click **Use Local-Only Mode**, and keeps zero page text in technical diagnostics. |
| **14** | ![320px Narrow Responsive Layout](media/14-narrow-320px-responsive.png) | **Ultra-Narrow `320px` Side Panel (`preview.html` UI Preview):** At Chrome's narrowest `320px` side-panel width, Before & After columns, line items, and rupee amounts stay cleanly aligned with zero horizontal overflow or awkward wrapping. |

---

## Regenerating Media Locally

Regenerate all 14 `@2x` PNGs, `darklens-demo.gif`, and `darklens-walkthrough.webm` at any time with zero external video binaries or extra installs (requires Node 22+ and Google Chrome):

```bash
node scripts/capture-readme-media.mjs
```

Set `DARKLENS_PYTHON=/path/to/python` (optional) if your FastAPI/uvicorn virtual environment lives outside `.venv/` so `11-options-readyz-check.png` probes a live local `/readyz` server.

### Capturing Live-Gemini Chrome Extension Side-Panel Screenshots (Optional)

The automated gallery above runs offline without requiring a Gemini API key. To capture full live Chrome MV3 Side Panel screenshots backed by real Gemini inference against the 5 demo shops:

1. Install Chrome for Testing (supports `--load-extension`):
   ```bash
   npx --yes @puppeteer/browsers install chrome@stable
   ```
2. Start the local FastAPI backend in your terminal with your `GEMINI_API_KEY` set securely in the shell (never commit or log the key):
   ```powershell
   # Windows PowerShell
   $env:GEMINI_API_KEY = "paste-your-key"
   .venv\Scripts\python -m uvicorn backend.app:app --host 127.0.0.1 --port 8000
   ```
   ```bash
   # macOS / Linux
   export GEMINI_API_KEY="paste-your-key"
   .venv/bin/python -m uvicorn backend.app:app --host 127.0.0.1 --port 8000
   ```
3. Run the integrated Chrome Side Panel E2E suite pointing at your live backend — it saves 19 full page + real Chrome Side Panel side-by-side PNGs into `tests/e2e/shots/` (gitignored by default so private captures are never committed accidentally):
   ```bash
   DARKLENS_BACKEND=http://127.0.0.1:8000 node --test tests/e2e/integrated.test.js
   ```
