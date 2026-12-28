# DarkLens — Product & Engineering Plan (Production-Hardened Build)

> **Documentation & ADRs:** See [`docs/README.md`](docs/README.md), [`deploy/cloudrun.md`](deploy/cloudrun.md), and [`docs/adr/`](docs/adr/) (`ADR-001`–`ADR-003`). The original 3,399-line sprint planning archive (21-company evidence register and 66 `DL01`–`DL22` decision fixtures) is preserved in git history at commit `42b3521` (`git show 42b3521:docs/archive/plan-full-archive.md`).

**Finance FIN-034 · Gemini 4 Sprints Hyderabad · Open-Source Production Upgrade**

## Current Build State (`v0.2.0`)

A local-first Chrome Manifest V3 Side Panel (`ui/`, `services/`, `extension/`, `assets/`) paired with a stateless FastAPI verification backend (`backend/`), an interactive zero-install sandbox (`demo-sandbox.html`, publishable via `.github/workflows/pages.yml`), 5 synthetic demo shops (`demo/`), a 60-case evaluation benchmark (`eval/`), Cloud Run deployment manifests (`deploy/`), zero-dependency release tooling (`scripts/`), and automated GitHub Actions CI/CD (`.github/workflows/ci.yml`).

| Component | Status | Key Guarantees |
|---|---|---|
| Chrome MV3 Side Panel, Options & Packager | **Built & Hardened** | Modular 7-screen UI (`ui/screens/*.js`), zero mock/dev scripts shipped in `extension/sidepanel.html` or `dist/darklens-extension-v0.2.0.zip` (`npm run pack:extension`), dev error-scenario tabs hidden in live mode, redacted JSON/printable-HTML evidence exporter (`ui/components/exportReport.js`), toolbar/manifest PNG icons (`assets/icons/`), Extension Options (`extension/options.html`) with `optional_host_permissions` for custom Cloud Run URLs + optional API token |
| Zero-Install Sandbox, Preview & Visual Docs | **Built** | Interactive split-pane `demo-sandbox.html` (served locally via `npm run preview` on `:8081` or hosted via `.github/workflows/pages.yml`), 60-case JS↔Python parity suite (`tests/parity.test.js`), standalone 7-screen `preview.html`, and automated headless Chrome media suite (`scripts/capture-readme-media.mjs` → 14 `@2x` PNGs + `darklens-demo.gif` + `darklens-walkthrough.webm` in `docs/media/`, cataloged in [`docs/MEDIA.md`](docs/MEDIA.md)) |
| Modular Page Reader & Indian PII Masker (`extension/core/`) | **Built & Hardened** | Split cleanly into `parse.js`, `domWalk.js`, `piiRegions.js`, and `extract.js` with strict `checkJs: true` typechecking; open & closed Shadow DOM (`chrome.dom.openOrClosedShadowRoot`), split-rupee, CSS `::before` pseudo-element currency (`₹`), and trailing-minus coupons; rejects `"Total savings"` decoys and `"(save ₹100)"` callouts; extracts introductory monthly rates (`intro_amount`/`intro_months`/`intro_is_total`); distinguishes honest non-timer product pages (`page_type: "none"`, `has_timer: false`); masks inputs/iframes/saved-address radio cards + email/UPI (incl. `@waaxis`)/OTP/phone/Luhn cards/Aadhaar/PAN/GSTIN/Tier-1 & Tier-2 Indian addresses while keeping fee amounts intact; sends zero-text payloads (`controls: []`, `screenshot: null`) on non-Gemini sale timer checks |
| FastAPI Backend (`backend/`) | **Built & Hardened** | `GET /healthz`, `GET /readyz`, `POST /analyze`; pure ASGI streaming 5 MiB `BodyLimitMiddleware` with JSON `Content-Type` and `Content-Encoding` (`415`) guards; `AuthAndRateLimitMiddleware` (constant-time `DARKLENS_API_TOKEN`, pluggable `InMemoryRateLimiter` or multi-instance `RedisRateLimiter` via `RATE_LIMIT_REDIS_URL`, right-to-left `TRUST_PROXY_HEADERS` + `TRUST_PROXY_HOPS` extraction); `RequestContextMiddleware` (`X-Request-ID` + structured JSON metadata logs); `ALLOWED_EXTENSION_ID` CORS locking |
| Deterministic Money & Timer Engines (`backend/money.py`, `timer.py`) | **Built & Hardened** | Whole-paise integer arithmetic (zero floats), signed coupons, intro monthly rate math (no 13-month bug), `next_year: null` when no recurring lines exist, `has_timer` check + `EXPIRY_GRACE_SECONDS = 15`, explicit fail-closed abstention on mismatches/hidden tabs/backwards clocks/currency swaps |
| Grounded Gemini Verifier (`backend/gemini_client.py`) | **Built & Hardened** | `google-genai>=2.33.0` with `store=False`, configurable `GEMINI_DISABLE_THINKING` with automatic fallback retry, 3.5 s speculative text-only hedge inside 7 s server budget, honest `used_screenshot` + `model` reporting, `</page_data` XML delimiter escaping, `ground_findings` verifier (`>=4`-char verbatim quote + valid `control_id` + `checked is True` for tickable `basket_sneaking`), graceful async client shutdown |
| Evaluation Benchmark (`eval/`) | **Built & Expanded** | 60 cases (`eval/cases/`) spanning all 6 dark-pattern categories, honest controls, and a dedicated **hard semantic subset** (reporting hard semantic subset F1 vs. standard subset F1), `--offline` deterministic CI mode, per-category precision/recall/F1 & macro F1 vs. `rules.py`, documented in [`eval/RESULTS.md`](eval/RESULTS.md) |
| Packaging, Cloud Run Deploy & CI/CD | **Built** | MIT `LICENSE`, `CHANGELOG.md`, `SECURITY.md`, `CONTRIBUTING.md`, split `requirements.txt` (plus optional `requirements.lock` support in non-root `Dockerfile`) vs. `requirements-dev.txt`, `pyproject.toml`, `package.json` (`npm run dev`, `npm run typecheck`, `npm run pack:extension`), strict `checkJs: true` `tsconfig.json`, Cloud Run manifest & recipe (`deploy/service.yaml`, `deploy/cloudrun.md`), cross-platform CDP E2E running against the **real FastAPI backend** by default (`tests/e2e/mock_backend.py`) + **12 real-world Indian merchant checkout HTML fixtures** (`tests/e2e/real_checkout_fixtures.test.js`), 4-job GitHub Actions CI with `pip-audit` & Markdown link verification (`.github/workflows/ci.yml`), tagged GitHub Release packaging + `SHA256SUMS.txt` (`.github/workflows/release.yml`), weekly Dependabot (`.github/dependabot.yml`), and GitHub Pages workflow (`.github/workflows/pages.yml`) |

## Honest Known Limits & Deferred Items

- **Unlabelled free-form person names:** Heuristic masking covers form inputs, iframes, saved-address radio cards, and structured Indian PII (addresses, PINs, UPI, phone, email, cards, Aadhaar, PAN, GSTIN). An unlabelled plain-text person name outside inputs or address blocks may still appear in screenshots — shoppers should always review the **Masked Preview** before clicking **Send redacted check** or choose **Stay local only**.
- **Cross-origin iframes:** Inaccessible by design under `activeTab` (always masked as opaque `#111827` frames in screenshots).
- **Live Hindi / Telugu finding translations:** UI chrome drafts exist in mock/preview mode (`state.isMock === true`); live findings remain English until translated and reviewed by fluent native speakers.
- **Hosted public backend:** The production `Dockerfile`, `deploy/service.yaml`, and [`deploy/cloudrun.md`](deploy/cloudrun.md) are ready to deploy into your own Google Cloud project; no public shared API endpoint is hosted by default.
- **Multi-instance rate limiting setup:** Multi-instance Cloud Run deployments share per-IP rate limits when `RATE_LIMIT_REDIS_URL` is configured (with the `redis` package installed) and/or when fronted by Google Cloud Armor (`TRUST_PROXY_HOPS=2`); otherwise rate limiting defaults to per-instance in-memory windows.
- **Authenticated live merchant checkouts:** Automated fixture coverage verifies 12 realistic anonymized Indian checkout shapes (`tests/e2e/real_checkout_fixtures.test.js`, including Amazon.in, Flipkart, BookMyShow, MakeMyTrip, and Zepto/Blinkit patterns), while live logged-in production checkout flows across third-party merchants remain manual verification items.
- **Out of scope:** Auto-clicking/purchasing, warehouse stock verification, fake-review scoring, legal verdicts, user accounts, and crowdsourced price ledgers.

## Verification Commands

```bash
# Single-command local dev stack (FastAPI backend + synthetic demo shops)
npm run dev

# Backend checks (no Gemini key needed)
ruff check backend eval tests
mypy backend eval --ignore-missing-imports
pytest -q
python -m eval.run --offline

# Extension unit tests, strict checkJs typecheck & Chrome Web Store .zip packaging (Node 22+)
npm run test:unit
npm run typecheck
npm run pack:extension

# Cross-platform Chrome E2E (real FastAPI backend by default) + 7 real-world Indian checkout fixtures
npm run test:e2e
```

See [`README.md`](README.md) for cross-platform setup and the full JSON API contract, [`UI.md`](UI.md) for the side-panel UI guide, [`deploy/cloudrun.md`](deploy/cloudrun.md) for Google Cloud Run deployment, and [`docs/README.md`](docs/README.md) for ADRs.
