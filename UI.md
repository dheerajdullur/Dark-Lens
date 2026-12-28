# DarkLens Side Panel — UI Guide (`UI.md`)

Presentation layer for the **DarkLens Chrome Extension Side Panel** (`v0.2.0`, narrow vertical layout `320px–420px` wide, zero horizontal overflow). Works both as a live Chrome MV3 Side Panel and standalone with sample data via `preview.html` or the interactive split-pane `demo-sandbox.html` (**no backend required**).

---

## 1. Architecture (Strict UI vs. Logic Separation)

```text
manifest.json                     # Chrome MV3 manifest (v0.2.0, icons, options_ui, host + optional_host_permissions)
assets/icons/                     # Extension toolbar & manifest icons (icon.svg, icon16/32/48/128.png)
demo-sandbox.html / -boot.js      # Zero-install interactive split-pane sandbox (simulated shop + live side panel)
preview.html / preview-boot.js    # Standalone browser-tab UI preview wrapper (320/360/380/420px frame)
scripts/
  pack-extension.mjs              # Zero-dependency Chrome Web Store .zip packager (dist/darklens-extension-v0.2.0.zip)
  capture-readme-media.mjs        # Headless Chrome media capture for docs/media/*.png + darklens-demo.gif
extension/
  background.js                   # Minimal MV3 service worker (opens side panel on toolbar click)
  sidepanel.html / -boot.js       # Production Chrome Side Panel entry (ships ZERO mock or dev-harness scripts)
  options.html / options.js       # Extension Options: custom Cloud Run backend URL, optional API token, permission check
  core/                           # Modular reader (parse.js, domWalk.js, piiRegions.js, extract.js), masker, payload, config, API
  adapters/                       # Live adapters implementing services/interfaces.js
services/                         # Logic boundary (checkJs-verified) — swap mock-adapters.js without touching ui/
  types.js                        # Shared v1.0 contract enums & JSDoc typedefs (matches POST /analyze)
  interfaces.js                   # Adapter contract validator + stub factory
  mock-data.js                    # Realistic Indian/INR sample fixtures (preview/sandbox ONLY; excluded from .zip)
  mock-adapters.js                # Drop-in offline mock adapters (preview/sandbox ONLY; excluded from sidepanel.html & .zip)
ui/                               # Pure presentation layer — zero API, DOM-scraping, or chrome.* logic
  styles/tokens.css               # High-contrast slate + cobalt palette (#0F172A, #F6F8FB, #1D4ED8, #047857, #B45309, #B91C1C)
  styles/panel.css                # Narrow vertical layout, accessible focus & tap targets (>=44px)
  styles/preview-harness.css      # Dev switcher bar + tab preview frame (loaded only in preview.html; excluded from .zip)
  i18n.js                         # EN / हिं / తె strings (draft Hindi/Telugu pending native review)
  components/helpers.js           # Safe DOM builder + integer-paise INR formatter + badge icons
  components/exportReport.js      # Redacted evidence report exporter (downloadable JSON & printable HTML; zero raw PII)
  components/header.js            # Sticky header, language toggle (mock/preview only), footer
  components/screens.js           # Thin barrel aggregator exposing global DarkLensScreens
  screens/
    start.js                      # 1. Start / idle screen
    loading.js                    # 2. Local scan / cloud verification progress screen
    maskedPreview.js              # 3. Masked screenshot preview + field toggles + send/local-only consent
    results.js                    # 4. Money summary, grounded finding cards, Fair Path, evidence export
    beforeAfter.js                # 5. Checkout total recheck (incl. bundle loss) & PII redaction diff
    nothingFound.js               # 6. Calm clean-page empty state with explicit coverage limits
    errors.js                     # 7. Permission / network / unexpected errors + technical ref (no page text)
  app.js                          # Thin UI state controller wired to injected adapters
  dev-harness.js                  # 7-screen switcher & ?screen= URL sync (loaded only in preview.html; excluded from .zip)
```

> **Production hygiene:** `extension/sidepanel.html` and the packaged Chrome Web Store archive (`npm run pack:extension`) ship **zero** mock or dev-harness scripts (`mock-data.js`, `mock-adapters.js`, `dev-harness.js`, and `preview-harness.css` are strictly excluded). Similarly, the inline `Permission | Network | Unexpected` error-scenario switcher tabs, the `EN | हिं | తె` draft language toggle, and the `Standard M1 / Lost ₹51` scenario toggles only render in mock/preview mode (`state.isMock === true`).

**Swapping adapters:** implement `pageReader`, `privacyMasker`, `analyzerClient`, and `comparisonProvider` matching `services/interfaces.js`, then pass them into `DarkLensApp.createController({ adapters })`.

---

## 2. All 7 Screens & Sample Data *(Preview / Sandbox Values Below Are Sample Data)*

| # | Screen (`?screen=`) | What It Displays / Expects | Preview / Sandbox Sample Data |
|---|---|---|---|
| 1 | **Start** (`start`) | Idle state with active-tab context, local-first guarantee, scope summary, primary **Review this offer** button, and quick link to clean-store empty state. | Host `demo-checkout.local` · `Annual Pro Plan — Checkout` · stage `CHECKOUT`, `INR`, `rev 7`. |
| 2 | **Loading** (`loading`) | In-progress step checklist (`read → 4s timer → mask`, or `send → gemini → verify`), progress bar, `0 raw inputs read` badge, and working **Cancel** button. | Local scan (~1.2 s simulated) & Cloud Deep Scan (~1.1 s simulated). |
| 3 | **Masked Preview** (`masked-preview`) | Visual redacted crop preview (opaque `#111827` bars over private regions), list of detected fields with **optional mask toggle**, allowlisted facts kept visible, `store=False` disclosure, **Send redacted check**, and **Stay local only**. | Name `Aarav Sharma`, Phone `+91 98480 12345`, Email `aarav.sharma@example.in`, Address `Flat 402, Kondapur, Hyderabad 500084`, Card/UPI `•••• 4242 · aarav@okaxis`, toggleable `Member #DL-9042 · Gift wrap note`. Kept: `₹999`, `₹49`, `₹399/yr`, `₹1,447`, `Accept Risk`, `04:55`. |
| 4 | **Results** (`results`) | Due-today vs. Fair Path **estimate** card, expandable finding cards (**Why was this flagged?** with verbatim quote, `evidence_ids`, missing context), separate **Observation / Assessment / Verification** badges, single economic-event grouping (no double-counting `₹399`), **Show Fair Path**, **Compare Before & After**, **Export redacted report** (`exportReport.js` JSON / printable HTML), and explicit scan limits. | `₹1,447` due today → `₹1,048` est. (`₹999/yr`). 5 sample notes: preselected `₹399/yr` protection (`OBSERVED / VERIFIED`), `8 px` faint `₹49` fee (`2.4:1`), `"Accept Risk"` refusal copy (`2.1:1`, `SUSPECTED`), `+6 min` reload timer shift (`SUSPECTED`, expiry unobserved), `"Only 2 left"` stock (`INSUFFICIENT / UNCERTAIN`). |
| 5 | **Before and After** (`before-after`) | Supports **Side-by-side** (auto-stacks cleanly at `≤340px`) **and Toggle Before/After**, across two modes: **Checkout Total Recheck** (including the `−₹51` coupled bundle-discount loss case) and **PII Redaction Diff** (raw vs. `[REDACTED_*]`). | Standard `M1`: `₹1,447 → ₹1,048` (`−₹399` verified). Coupled variant: `₹1,447 → ₹1,099` (`−₹348` net; `₹51` bundle discount dropped). Renewal drops `₹1,398/yr → ₹999/yr`. Redaction diff maps all 5 private fields to `[REDACTED_*]`/`[EXCLUDED_INPUT]`. |
| 6 | **Nothing Found** (`nothing-found`) | Calm empty state showing **what was checked**, **what was NOT covered** (never overstates silence as a legal guarantee), **Export JSON / Printable HTML** on completed scans, plus **Rescan page** and **Back to Start**. | `clean-store.local` · `Starter Kit — Checkout (Clean Control)`, `₹999.00` balanced, 0 preselected add-ons, 0 timers. Notes skipped iframe & no prior history. |
| 7 | **Errors** (`errors`) | Clear error card, privacy status confirmation, expandable technical ref (`code`, `scan_id`, `revision` — zero page text), **Copy error ID**, direct **Open settings** recovery on backend/auth errors, and retry / **Use Local-Only Mode** fallback actions. Dev scenario tabs (`Permission \| Network \| Unexpected`) appear in `preview.html` only. | **Permission:** `TAB_ACCESS_DENIED` (`activeTab` revoked). **Network:** `BACKEND_TIMEOUT_8S` / `BACKEND_RATE_LIMITED` (offers **Use Local-Only Mode**). **Unexpected:** `STALE_OR_INVALID_RESPONSE` (rev 7 dropped vs rev 8). |

---

## 3. Open & Preview in a Browser Tab (No Backend Required)

**Option A — Hosted Interactive Split-Pane Sandbox (GitHub Pages):**
- Open **[https://dheerajdullur.github.io/Dark-Lens/demo-sandbox.html](https://dheerajdullur.github.io/Dark-Lens/demo-sandbox.html)** directly in any browser (auto-deployed by `.github/workflows/pages.yml`).

**Option B — Local Interactive Split-Pane Sandbox (HTTP required for iframe inspection):**
```bash
cd Dark-Lens
npm run preview
# or: python -m http.server 8081
```
Open **`http://localhost:8081/demo-sandbox.html`** in Chrome/Edge *(uses port `8081` so it never collides with the local FastAPI backend on `:8000` or demo shops on `:8080`)*. *(Note: browsers block cross-origin `<iframe>` DOM inspection over `file://`, so always serve `demo-sandbox.html` over `http://localhost` or GitHub Pages.)*

**Option C — Standalone 7-Screen UI Preview (`preview.html`):**
- Open `http://localhost:8081/preview.html` (or double-click `preview.html` directly — zero build tools or npm packages required).

**Quick URL query parameters on `preview.html`:**
- `?screen=start|loading|masked-preview|results|before-after|nothing-found|errors`
- `?screen=errors&error=permission|network|unexpected`
- `?lang=en-IN|hi-IN|te-IN`
- `?width=320|360|380|420`
- Example: `preview.html?screen=results&width=320&lang=en-IN`

**Load as a real Chrome Side Panel + Extension Options:**
1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select the `Dark-Lens/` repository root (where `manifest.json` lives) — or package a clean Chrome Web Store zip with `npm run pack:extension`.
3. Click the **DarkLens** toolbar icon to open the real Chrome Side Panel.
4. Right-click the DarkLens icon → **Options** (opens `extension/options.html`) to point the extension at a custom Cloud Run URL and optional `DARKLENS_API_TOKEN`, granting host permission on demand via `optional_host_permissions`.
