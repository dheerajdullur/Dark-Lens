# DarkLens — Product & Engineering Plan (Production-Hardened Build)

> **Documentation & ADRs:** See [`docs/README.md`](docs/README.md) and [`docs/adr/`](docs/adr/) (`ADR-001`–`ADR-003`). The original 3,399-line sprint planning archive (21-company evidence register and 66 `DL01`–`DL22` decision fixtures) is preserved in git history at commit `42b3521` (`git show 42b3521:docs/archive/plan-full-archive.md`).

**Finance FIN-034 · Gemini 4 Sprints Hyderabad · Open-Source Production Upgrade**

## Current Build State (`v0.2.0`)

A local-first Chrome Manifest V3 Side Panel (`ui/`, `services/`, `extension/`, `assets/`) paired with a stateless FastAPI verification backend (`backend/`), an interactive zero-install sandbox (`demo-sandbox.html`), 5 synthetic demo shops (`demo/`), a 42-case evaluation benchmark (`eval/`), and automated GitHub Actions CI/CD (`.github/workflows/ci.yml`).

| Component | Status | Key Guarantees |
|---|---|---|
| Chrome MV3 Side Panel & Options | **Built & Hardened** | Modular 7-screen UI (`ui/screens/*.js`), zero mock/dev scripts shipped in `extension/sidepanel.html`, dev error-scenario tabs hidden in live mode, redacted JSON/printable-HTML evidence exporter (`ui/components/exportReport.js`), toolbar/manifest PNG icons (`assets/icons/`), Extension Options (`extension/options.html`) with `optional_host_permissions` for custom Cloud Run URLs + optional API token |
| Zero-Install Sandbox & Preview | **Built** | Interactive split-pane `demo-sandbox.html` (simulated Indian checkouts + live panel UI) and standalone 7-screen `preview.html` (zero backend or npm install required) |
| Page Reader & Indian PII Masker (`extension/core/`) | **Built & Hardened** | Open & closed Shadow DOM (`chrome.dom.openOrClosedShadowRoot`), split-rupee & trailing-minus coupons, rejects `"Total savings"` decoys and `"(save ₹100)"` callouts, extracts introductory monthly rates (`intro_amount`/`intro_months`/`intro_is_total`), distinguishes honest non-timer product pages (`page_type: "none"`, `has_timer: false`), masks inputs/iframes/saved-address radio cards + email/UPI (incl. `@waaxis`)/OTP/phone/Luhn cards/Aadhaar/PAN/GSTIN/Tier-1 & Tier-2 Indian addresses while keeping fee amounts intact, sends zero-text payloads (`controls: []`, `screenshot: null`) on non-Gemini sale timer checks |
| FastAPI Backend (`backend/`) | **Built & Hardened** | `GET /healthz`, `GET /readyz`, `POST /analyze`; pure ASGI streaming 5 MiB `BodyLimitMiddleware`; `AuthAndRateLimitMiddleware` (constant-time `DARKLENS_API_TOKEN`, per-IP rate limiting with stale-bucket pruning, `TRUST_PROXY_HEADERS` opt-in); `RequestContextMiddleware` (`X-Request-ID` + structured JSON metadata logs); `ALLOWED_EXTENSION_ID` CORS locking |
| Deterministic Money & Timer Engines (`backend/money.py`, `timer.py`) | **Built & Hardened** | Whole-paise integer arithmetic (zero floats), signed coupons, intro monthly rate math (no 13-month bug), `next_year: null` when no recurring lines exist, `has_timer` check + `EXPIRY_GRACE_SECONDS = 15`, explicit fail-closed abstention on mismatches/hidden tabs/backwards clocks/currency swaps |
| Grounded Gemini Verifier (`backend/gemini_client.py`) | **Built & Hardened** | `google-genai>=2.33.0` with `store=False`, configurable `GEMINI_DISABLE_THINKING` with automatic fallback retry, 3.5 s speculative text-only hedge inside 7 s server budget, honest `used_screenshot` + `model` reporting, `</page_data` XML delimiter escaping, `ground_findings` verifier (`>=4`-char verbatim quote + valid `control_id` + `checked is True` for tickable `basket_sneaking`), graceful async client shutdown |
| Evaluation Benchmark (`eval/`) | **Built & Expanded** | 42 cases (`eval/cases/`) covering all 6 dark-pattern categories + honest controls, `--offline` deterministic CI mode, per-category precision/recall/F1 & macro F1 vs. `rules.py`, documented in [`eval/RESULTS.md`](eval/RESULTS.md) |
| Packaging, Container & CI/CD | **Built** | MIT `LICENSE`, split `requirements.txt` (prod-only) vs. `requirements-dev.txt`, `pyproject.toml` (pytest/ruff/mypy), `package.json` & `tsconfig.json`, hardened non-root `Dockerfile` with `HEALTHCHECK` & proxy headers, cross-platform CDP E2E + 6 real-world Indian checkout HTML fixtures (`tests/e2e/real_checkout_fixtures.test.js`), 4-job GitHub Actions CI (`.github/workflows/ci.yml`) |

## Honest Known Limits & Deferred Items

- **Unlabelled free-form person names:** Heuristic masking covers form inputs, iframes, saved-address radio cards, and structured Indian PII (addresses, PINs, UPI, phone, email, cards, Aadhaar, PAN, GSTIN). An unlabelled plain-text person name outside inputs or address blocks may still appear in screenshots — shoppers should always review the **Masked Preview** before clicking **Send redacted check** or choose **Stay local only**.
- **Cross-origin iframes:** Inaccessible by design under `activeTab` (always masked as opaque `#111827` frames in screenshots).
- **Live Hindi / Telugu finding translations:** UI chrome drafts exist in mock/preview mode (`state.isMock === true`); live findings remain English until translated and reviewed by fluent native speakers.
- **Cloud Run live deployment:** The production `Dockerfile`, `/healthz`, `/readyz`, `DARKLENS_API_TOKEN`, `TRUST_PROXY_HEADERS`, and Extension Options UI are ready, but a hosted Cloud Run instance has not yet been provisioned for public traffic.
- **Single-instance rate limiter:** The built-in sliding-window rate limiter is in-memory per process; multi-instance Cloud Run deployments should pair it with Cloud Armor or Redis.
- **Authenticated live merchant checkouts:** Automated fixture coverage now verifies 6 realistic anonymized Indian checkout shapes (`tests/e2e/real_checkout_fixtures.test.js`), while live logged-in production checkout flows across third-party merchants remain manual verification items.
- **Out of scope:** Auto-clicking/purchasing, warehouse stock verification, fake-review scoring, legal verdicts, user accounts, and crowdsourced price ledgers.

## Verification Commands

```bash
# Backend checks (no Gemini key needed)
ruff check backend eval tests
mypy backend eval --ignore-missing-imports
pytest -q
python -m eval.run --offline

# Extension, adapter & UI unit tests (Node 22+)
npm run test:unit

# Cross-platform Chrome E2E + real-world Indian checkout fixtures
npm run test:e2e
```

See [`README.md`](README.md) for cross-platform setup and the full JSON API contract, [`UI.md`](UI.md) for the side-panel UI guide, and [`docs/README.md`](docs/README.md) for ADRs.
