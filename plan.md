# DarkLens — Product & Engineering Plan

> **Documentation & ADRs:** See [`docs/README.md`](docs/README.md), [`deploy/cloudrun.md`](deploy/cloudrun.md), and [`docs/adr/`](docs/adr/) (`ADR-001`–`ADR-003`). The original 3,399-line sprint planning archive (21-company evidence register and 66 `DL01`–`DL22` decision fixtures) is preserved in git history at commit `42b3521` (`git show 42b3521:docs/archive/plan-full-archive.md`).

**Finance FIN-034 · Gemini 4 Sprints Hyderabad**

## Current Build State

A local-first Chrome Manifest V3 Side Panel (`ui/`, `services/`, `extension/`, `assets/`) paired with a stateless FastAPI verification backend (`backend/`), an interactive zero-install sandbox (`demo-sandbox.html`, publishable via `.github/workflows/pages.yml`), 5 synthetic demo shops (`demo/`), a 60-case author-curated synthetic evaluation corpus (`eval/`), Cloud Run deployment manifests (`deploy/`), zero-dependency release tooling (`scripts/`), and automated GitHub Actions CI/CD (`.github/workflows/ci.yml`, using `actions/checkout@v7` for this repository's SHA-256 git object format).

| Component | Status | Key Guarantees |
|---|---|---|
| Chrome MV3 Side Panel, Options & Packager | **Built** | Modular 7-screen UI (`ui/screens/*.js`), zero mock/dev scripts shipped in `extension/sidepanel.html` or `dist/darklens-extension-v*.zip` (`npm run pack:extension`), dev error-scenario tabs hidden in live mode, per-scan privacy mask isolation (optional text mask overrides reset on every scan and page change), evidence-backed `VERIFIED` verdicts with `Verdict basis` shown under *"Why was this flagged?"*, `"Year 1: ₹8,888 · then ₹9,588/yr"` intro-rate renewal rendering, redacted JSON/printable-HTML evidence exporter (`ui/components/exportReport.js`), toolbar/manifest PNG icons (`assets/icons/`), and Extension Options (`extension/options.html`) with `optional_host_permissions` for custom Cloud Run URLs + optional API token |
| Zero-Install Sandbox, Preview & Visual Docs | **Built** | Interactive split-pane `demo-sandbox.html` (served locally via `npm run preview` on `:8081` or hosted via `.github/workflows/pages.yml`), 60-case JS↔Python parity suite (`tests/parity.test.js`), standalone 7-screen `preview.html`, and automated headless Chrome media suite (`scripts/capture-readme-media.mjs` → 14 `@2x` PNGs + `darklens-demo.gif` + `darklens-walkthrough.webm` in `docs/media/`, cataloged in [`docs/MEDIA.md`](docs/MEDIA.md)) |
| Modular Page Reader, Local-Only Engine & Indian PII Masker (`extension/core/`) | **Built** | Split into `parse.js`, `domWalk.js`, `piiRegions.js`, `highlight.js`, `extract.js`, `mask.js`, and `verify.js`; `verify.js` runs deterministic integer-paise total checks, Year-1 vs ongoing annual renewal math, cross-reload countdown comparison (via `chrome.storage.local`), and offline Before/After rechecks directly in the browser with zero network requests for Local-Only Mode; open & closed Shadow DOM (`chrome.dom.openOrClosedShadowRoot`), split-rupee, CSS `::before` pseudo-element currency (`₹`), and split-node minus coupons; rejects `"Total savings"` decoys and `"(save ₹100)"` callouts; extracts introductory monthly rates (`intro_amount`/`intro_months`/`intro_is_total`); distinguishes non-timer product pages (`page_type: "none"`, `has_timer: false`); masks inputs/iframes/saved-address radio cards + email/UPI (incl. `@waaxis`)/OTP/phone/Luhn cards/Aadhaar/PAN/GSTIN/Tier-1 & Tier-2 Indian addresses while keeping fee amounts intact; sends zero-text payloads (`controls: []`, `screenshot: null`) on non-Gemini sale timer checks |
| FastAPI Backend (`backend/`) | **Built** | `GET /healthz`, `GET /readyz`, `POST /analyze`; pure ASGI streaming 5 MiB `BodyLimitMiddleware` with JSON `Content-Type` and `Content-Encoding` (`415`) guards; `AuthAndRateLimitMiddleware` (constant-time `DARKLENS_API_TOKEN`, pluggable `InMemoryRateLimiter` or non-blocking `redis.asyncio` `RedisRateLimiter` via `RATE_LIMIT_REDIS_URL` with optional `RATE_LIMIT_FAIL_CLOSED=1` returning HTTP `503` vs fail-open default, right-to-left `TRUST_PROXY_HEADERS` + `TRUST_PROXY_HOPS` extraction); `RequestContextMiddleware` (`X-Request-ID` + structured JSON metadata logs); `ALLOWED_EXTENSION_ID` CORS locking |
| Deterministic Money & Timer Engines (`backend/money.py`, `timer.py`) | **Built** | Whole-paise integer arithmetic (zero floats), signed coupons, truthful intro monthly rate math (`MoneyResult` exposes both `first_year` and `ongoing_annual` alongside `next_year` / `next_year_without_extras`, avoiding 13-month double-counting), `next_year: null` when no recurring lines exist, `has_timer` check + `EXPIRY_GRACE_SECONDS = 15`, explicit fail-closed abstention on mismatches/hidden tabs/backwards clocks/currency swaps |
| Grounded Gemini Verifier (`backend/gemini_client.py`) | **Built** | `google-genai>=2.33.0` with `store=False`, configurable `GEMINI_DISABLE_THINKING` with automatic fallback retry, 3.5 s speculative text-only hedge inside 7 s server budget, honest `used_screenshot` + `model` reporting, `</page_data` XML delimiter escaping, `ground_findings` verifier (`>=4`-char verbatim quote + valid `control_id` + `checked is True` for tickable `basket_sneaking`), evidence-backed `VERIFIED` gating (`basket_sneaking` and `drip_pricing` require a counted charge line on a reconciled checkout bill), graceful async client shutdown |
| Author-Curated Synthetic Regression Benchmark (`eval/`) | **Built** | 60 author-curated synthetic cases (`eval/cases/`) spanning all 6 dark-pattern categories, synthetic honest controls, and an 18-case hard semantic subset, `--offline` deterministic CI mode, per-category precision/recall/F1 & macro F1 vs. `rules.py`, documented in [`eval/RESULTS.md`](eval/RESULTS.md) (unseen live-store precision/recall remains an open milestone) |
| Packaging, Cloud Run Deploy & CI/CD | **Built** | MIT `LICENSE`, `CHANGELOG.md`, `SECURITY.md`, `CONTRIBUTING.md`, split `requirements.txt` (plus `requirements.lock`, which intentionally excludes `redis` for default single-instance installs) vs. `requirements-dev.txt`, optional `pip install ".[redis]"` extra in `pyproject.toml`, `package.json` (`npm run dev`, `npm run typecheck`, `npm run pack:extension`), TypeScript `checkJs` config (`tsconfig.json`: `allowJs: true`, `checkJs: true`, `noEmit: true`, `strict: false`, with `alwaysStrict`, `noImplicitThis`, `strictBindCallApply`, `strictFunctionTypes` across `services/`, `extension/core/`, `extension/adapters/`, and `ui/`), Cloud Run manifest & recipe (`deploy/service.yaml`, `deploy/cloudrun.md`), cross-platform CDP E2E running against the local FastAPI backend (`tests/e2e/mock_backend.py`) + 12 synthetic HTML reproductions modeling Indian checkout DOM patterns (`tests/e2e/real_checkout_fixtures.test.js`), 4-job GitHub Actions CI with `actions/checkout@v7` (SHA-256 repo compatible), `pip-audit` & Markdown link verification (`.github/workflows/ci.yml`), tagged GitHub Release packaging + `SHA256SUMS.txt` (`.github/workflows/release.yml`), weekly Dependabot (`.github/dependabot.yml`), and GitHub Pages workflow (`.github/workflows/pages.yml`) |

## Honest Known Limits & Deferred Items

- **Independent unseen real-world checkout benchmark (open milestone):** The 60-case `1.00` F1 result in [`eval/RESULTS.md`](eval/RESULTS.md) comes from an author-curated synthetic regression suite. Live precision/recall on unseen, anonymized production checkouts with documented failure cases has not been measured yet.
- **Unlabelled free-form person names:** Heuristic masking covers form inputs, iframes, saved-address radio cards, and structured Indian PII (addresses, PINs, UPI, phone, email, cards, Aadhaar, PAN, GSTIN). An unlabelled plain-text person name outside inputs or address blocks may still appear in screenshots — shoppers should always review the **Masked Preview** before clicking **Send redacted check** or choose **Stay local only**.
- **Cross-origin iframes:** Inaccessible by design under `activeTab` (always masked as opaque `#111827` frames in screenshots).
- **Live Hindi / Telugu finding translations:** UI chrome drafts exist in mock/preview mode (`state.isMock === true`); live findings remain English until translated and reviewed by fluent native speakers.
- **Hosted public backend:** The production `Dockerfile`, `deploy/service.yaml`, and [`deploy/cloudrun.md`](deploy/cloudrun.md) can be deployed into your own Google Cloud project; no public shared API endpoint is hosted by default, and live Cloud Run deployment is not exercised in automated CI.
- **Multi-instance rate limiting setup:** Multi-instance Cloud Run deployments share per-IP rate limits when `RATE_LIMIT_REDIS_URL` is configured (installing the optional `pip install ".[redis]"` extra, since `requirements.lock` intentionally excludes `redis` for default single-instance installs, with optional `RATE_LIMIT_FAIL_CLOSED=1` returning HTTP `503` on Redis outage) and/or when fronted by Google Cloud Armor (`TRUST_PROXY_HOPS=2`); otherwise rate limiting defaults to per-instance in-memory windows.
- **Authenticated live merchant checkouts:** Automated E2E fixture coverage verifies 12 synthetic HTML reproductions modeling Indian checkout DOM patterns (`tests/e2e/real_checkout_fixtures.test.js` — Amazon.in, Flipkart, BookMyShow, MakeMyTrip, and Zepto/Blinkit shapes), not live authenticated merchant captures. Live logged-in production checkout flows remain manual verification items.
- **Out of scope:** Auto-clicking/purchasing, warehouse stock verification, fake-review scoring, legal verdicts, user accounts, and crowdsourced price ledgers.

## Verification Commands

```bash
# Single-command local dev stack (FastAPI backend + synthetic demo shops)
npm run dev

# Backend checks (no Gemini key needed)
ruff check backend eval tests
mypy backend eval tests/e2e/mock_backend.py --ignore-missing-imports
pytest -q
python -m eval.run --offline

# Extension unit + 60-case parity tests, TypeScript checkJs check & Chrome Web Store .zip packaging (Node 22+)
npm run test:unit
npm run typecheck
npm run pack:extension

# Cross-platform Chrome E2E (local FastAPI backend + 12 synthetic HTML checkout fixture reproductions)
npm run test:e2e
```

See [`README.md`](README.md) for cross-platform setup and the full JSON API contract, [`UI.md`](UI.md) for the side-panel UI guide, [`deploy/cloudrun.md`](deploy/cloudrun.md) for Google Cloud Run deployment, and [`docs/README.md`](docs/README.md) for ADRs.
