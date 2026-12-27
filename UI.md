# DarkLens Side Panel — UI Guide (`UI.md`)

Beta appearance layer for the **DarkLens Chrome Extension Side Panel** (narrow vertical layout, `320px–420px` wide, zero horizontal overflow). Runs completely standalone with mock data and **no backend required**.

---

## 1. Architecture (Strict UI vs. Logic Separation)

```text
manifest.json                 # Chrome MV3 manifest (permissions: activeTab, scripting, sidePanel, storage)
preview.html / preview-boot.js # Standalone browser-tab preview wrapper (320/360/380/420px frame)
extension/
  background.js               # Minimal MV3 service worker (opens side panel on toolbar click)
  sidepanel.html / -boot.js   # Chrome Side Panel entry point (also works directly in a browser tab)
services/                     # Logic boundary — swap mock-adapters.js later without touching ui/
  types.js                    # Shared v1.0 contract enums & JSDoc typedefs (matches POST /analyze)
  interfaces.js               # Adapter contract validator + stub factory
  mock-data.js                # Realistic Indian/INR sample fixtures (MOCK DATA ONLY)
  mock-adapters.js            # Drop-in offline mock adapters (no chrome.*, no fetch)
ui/                           # Pure presentation layer — zero API, DOM-scraping, or PII-masking logic
  styles/tokens.css           # High-contrast slate + cobalt palette (#0F172A, #F6F8FB, #1D4ED8, #047857, #B45309, #B91C1C)
  styles/panel.css            # Narrow vertical layout, accessible focus & tap targets (>=44px)
  styles/preview-harness.css  # Dev switcher bar + tab preview frame (hidden inside Chrome Side Panel)
  i18n.js                     # EN / हिं / తె strings (draft Hindi/Telugu pending native review)
  components/helpers.js       # Safe DOM builder + integer-paise INR formatter + badge icons
  components/header.js        # Sticky header, language toggle, mock-data strip, footer
  components/screens.js       # Pure renderers for all 7 screens
  app.js                      # Thin UI state controller wired to injected adapters
  dev-harness.js              # Quick 7-screen switcher & URL ?screen= sync for tab preview
```

**Swapping in the real backend later:** implement `pageReader`, `privacyMasker`, `analyzerClient`, and `comparisonProvider` matching `services/interfaces.js`, then pass that object into `DarkLensApp.createController({ adapters })`.

---

## 2. All 7 Screens & Sample Data *(ALL VALUES BELOW ARE MOCK / SAMPLE DATA)*

| # | Screen (`?screen=`) | What It Displays / Expects | Mock / Sample Data Included |
|---|---|---|---|
| 1 | **Start** (`start`) | Idle state with active-tab context, local-first guarantee, scope summary, primary **Review this offer** button, and quick link to clean-store empty state. | Host `demo-checkout.local` · `Annual Pro Plan — Checkout` · stage `CHECKOUT`, `INR`, `rev 7`. |
| 2 | **Loading** (`loading`) | In-progress step checklist (`read → 4s timer → mask`, or `send → gemini-helium → verify`), progress bar, `0 raw inputs read` badge, and working **Cancel** button. | Local scan (~1.2s simulated) & Cloud Deep Scan (~1.1s simulated). |
| 3 | **Masked Preview** (`masked-preview`) | Visual redacted crop preview (opaque black bars over private regions), list of detected fields with **optional mask toggle**, allowlisted facts kept visible, `store=False` disclosure, **Send redacted check**, and **Stay local only**. | Name `Aarav Sharma`, Phone `+91 98480 12345`, Email `aarav.sharma@example.in`, Address `Flat 402, Kondapur, Hyderabad 500084`, Card/UPI `•••• 4242 · aarav@okaxis`, toggleable `Member #DL-9042 · Gift wrap note`. Kept: `₹999`, `₹49`, `₹399/yr`, `₹1,447`, `Accept Risk`, `04:55`. |
| 4 | **Results** (`results`) | Due-today vs. Fair Path **estimate** card, expandable finding cards (**Why was this flagged?** with quote, `evidence_ids`, missing context), separate **Observation / Assessment / Verification** badges, single economic-event grouping (no double-counting `₹399`), **Show Fair Path**, **Compare Before & After**, and explicit scan limits. | `₹1,447` due today → `₹1,048` est. (`₹999/yr`). 5 sample notes: preselected `₹399/yr` protection (`OBSERVED / VERIFIED`), `8 px` faint `₹49` fee (`2.4:1`), `"Accept Risk"` refusal copy (`2.1:1`, `SUSPECTED`), `+6 min` reload timer shift (`SUSPECTED`, expiry unobserved), `"Only 2 left"` stock (`INSUFFICIENT / UNCERTAIN`). |
| 5 | **Before and After** (`before-after`) | Supports **Side-by-side** (auto-stacks cleanly at `≤340px`) **and Toggle Before/After**, across two modes: **Checkout Total Recheck** (with toggle for the `−₹51` coupled discount loss case) and **PII Redaction Diff** (raw vs. `[REDACTED_*]`). | Standard `M1`: `₹1,447 → ₹1,048` (`−₹399` verified). Coupled variant: `₹1,447 → ₹1,099` (`−₹348` net; `₹51` bundle discount dropped). Renewal drops `₹1,398/yr → ₹999/yr`. Redaction diff maps all 5 private fields to `[REDACTED_*]`/`[EXCLUDED_INPUT]`. |
| 6 | **Nothing Found** (`nothing-found`) | Calm empty state showing **what was checked** and **what was NOT covered** (never overstates silence as a legal guarantee), plus **Rescan page** and **Back to Start**. | `clean-store.local` · `Starter Kit — Checkout (Clean Control)`, `₹999.00` balanced, 0 preselected add-ons, 0 timers. Notes skipped iframe & no prior history. |
| 7 | **Errors** (`errors`) | Clear inline selector for **3 error types**, privacy status confirmation, expandable technical ref (`code`, `scan_id`, `revision` — zero page text), **Copy error ID**, and retry / Local-Only fallback actions. | **Permission:** `TAB_ACCESS_DENIED` (`activeTab` revoked). **Network:** `BACKEND_TIMEOUT_8S` (offers **Use Local-Only Mode**). **Unexpected:** `STALE_OR_INVALID_RESPONSE` (rev 7 dropped vs rev 8). |

*Note:* The top-right **`EN | हिं | తె`** switch and the `Standard M1 / Lost ₹51` scenario toggles are shown in **mock/preview mode only**, until live finding sentences are translated. Hindi and Telugu strings are draft beta translations pending fluent review.

---

## 3. Open & Preview in a Normal Browser Tab (No Backend Required)

**Option A — Zero setup (double-click):**
1. Open **`preview.html`** directly in Chrome/Edge (centered `380px` side-panel frame + width buttons `320px` / `360px` / `380px` / `420px`).
   *(You can also double-click `extension/sidepanel.html` directly — it auto-detects tab mode and shows the switcher bar.)*
2. Zero build tools or servers needed because scripts use classic namespaced modules (no `file://` CORS module errors).

**Option B — Local static server (recommended if testing clipboard/URL reloads):**
```powershell
cd C:\Users\Dheeraj\.gemini\antigravity\scratch\Dark-Lens
python -m http.server 8000
```
Open `http://localhost:8000/preview.html` in Chrome.

**Switching screens quickly while testing:**
- Click any pill (`1. Start` … `7. Errors`) in the dark top preview bar, **or** use URL query params:
  - `?screen=start|loading|masked-preview|results|before-after|nothing-found|errors`
  - `?screen=errors&error=permission|network|unexpected`
  - `?lang=en-IN|hi-IN|te-IN`
  - `?width=320|360|380|420` (on `preview.html`)
  - Example: `preview.html?screen=results&width=320&lang=en-IN`
- Or click naturally through the flow: **Review this offer** → **Masked Preview** → **Send redacted check** (or **Stay local only**) → **Compare Before & After**.

**Optional — Load as a real Chrome Side Panel:**
1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select the repo root folder (`Dark-Lens/`, where `manifest.json` lives).
3. Click the **DarkLens** toolbar icon to open the real Chrome Side Panel (dev bar is hidden automatically; add `?dev=1` only if needed).
