# Contributing to DarkLens

Thank you for helping improve DarkLens! This guide covers repository architecture invariants, local setup, testing commands, and pull request expectations.

---

## Core Architectural Invariants (Read First)

Before modifying code, preserve these core boundaries:

1. **Deterministic math & timers; Gemini never calculates** ([ADR-001](docs/adr/ADR-001-deterministic-math-vs-llm.md))
   - All money arithmetic uses whole integer paise in [`backend/money.py`](backend/money.py) (zero floats, exposing both `first_year` and `ongoing_annual` renewal figures when intro rates apply) and cross-reload countdown checks live in [`backend/timer.py`](backend/timer.py).
   - Client-side offline Local-Only Mode mirrors the same integer-paise money, countdown, and Before/After checks in `extension/core/verify.js` with zero network requests; cross-engine parity is enforced by `tests/parity.test.js`.
   - Never ask Gemini to sum prices, compute renewal totals, or issue legal claims.
2. **Local-first PII redaction, per-scan mask isolation & evidence-backed verdicts** ([ADR-002](docs/adr/ADR-002-client-side-masking-and-grounding.md))
   - `extension/core/extract.js` must **never** read `.value` from text/email/tel/password/card inputs.
   - Optional text mask overrides must reset automatically on every scan and page change so unmasked regions never carry over to another tab or checkout.
   - Sale countdown checks (`use_gemini: false`) must send `controls: []` and `screenshot: null`.
   - Every Gemini finding must pass `ground_findings()` in `backend/gemini_client.py`. `basket_sneaking` and `drip_pricing` findings may only receive `VERIFIED` when linked to an actually counted charge line on a reconciled checkout bill, and every finding must expose its `Verdict basis` under *"Why was this flagged?"*.
3. **UI vs. adapter separation (`ui/` vs. `extension/`)**
   - `ui/` is pure presentation: no `fetch()`, no `chrome.*`, no DOM scraping, and no raw `innerHTML` with dynamic data (always use `DarkLensHelpers.el()`).
   - All runtime wiring flows through the validated contract in [`services/interfaces.js`](services/interfaces.js).
4. **Zero mock or dev-harness files in production bundles**
   - `extension/sidepanel.html` and `npm run pack:extension` (`dist/darklens-extension-v*.zip`) must **never** include `mock-data.js`, `mock-adapters.js`, `dev-harness.js`, or `preview-harness.css`.
5. **No secrets, tokens, or real user PII in git**
   - Never commit `.env`, API keys, bearer tokens, or unredacted screenshots containing real personal data.

---

## Local Development Setup

**Prerequisites:** Python 3.12+, Node.js 22+, and Google Chrome (or Chrome for Testing for `--load-extension` E2E).

```bash
# 1. Create virtualenv and install dev dependencies
python -m venv .venv
# Windows PowerShell:
.venv\Scripts\python -m pip install -r requirements-dev.txt
# macOS / Linux:
.venv/bin/python -m pip install -r requirements-dev.txt

# 2. Start local FastAPI backend (:8000) + synthetic demo shops (:8080)
npm run dev

# 3. Optional: serve interactive zero-install sandbox on :8081 (no port conflict with backend :8000)
npm run preview
# Open http://localhost:8081/demo-sandbox.html
```

> **Windows PowerShell tip:** If PowerShell execution policy blocks `npm`, invoke `npm.cmd run <script>` or call `node` directly (e.g., `node scripts/dev.mjs`).

---

## Required Verification Before Opening a PR

Run the full check suite locally (identical to [`.github/workflows/ci.yml`](.github/workflows/ci.yml)):

```bash
# Python lint, static type check, unit tests, and 60-case offline deterministic benchmark
ruff check backend eval tests
mypy backend eval tests/e2e/mock_backend.py --ignore-missing-imports
pytest -q
python -m eval.run --offline

# Extension core, adapter, UI, and 60-case JS↔Python parity tests + TypeScript checkJs check + production .zip verification
npm run test:unit
npm run typecheck
npm run pack:extension

# Chrome E2E suites (local FastAPI backend + 12 synthetic HTML reproductions modeling Indian checkout DOM patterns)
npm run test:e2e
```

> **TypeScript `checkJs` scope (`tsconfig.json`):** `npm run typecheck` runs `tsc` with `allowJs: true`, `checkJs: true`, `noEmit: true`, and `strict: false`, enabling `alwaysStrict`, `noImplicitThis`, `strictBindCallApply`, and `strictFunctionTypes` across `services/`, `extension/core/`, `extension/adapters/`, and `ui/`.

### Adding New Evaluation Cases (`eval/cases/`)
- The 60-case corpus under `eval/cases/` is an **author-curated synthetic regression benchmark** (not an independent unseen live-store accuracy benchmark).
- Add a JSON fixture under `eval/cases/` with `"difficulty": "standard"` or `"hard"` and `"honest": true|false`.
- For multimodal screenshot cases, add an HTML template under `eval/pages/` and render PNGs with `python -m eval.render_cases`.
- Verify `pytest -q` and `python -m eval.run --offline` both pass.
- If updating `eval/RESULTS.md` with live Gemini numbers, never edit metrics by hand — generate them directly via `python -m eval.run --repeat 3 --markdown-out eval/RESULTS.md` with `GEMINI_API_KEY` set in your shell.

### Regenerating Visual Showcase Media (`docs/media/`)
Whenever you change the Side Panel UI, Options page, Evidence Report HTML, or interactive sandbox layout, regenerate and inspect the headless Chrome screenshots, GIF, and WebM walkthrough:

```bash
node scripts/capture-readme-media.mjs
```

See [`docs/MEDIA.md`](docs/MEDIA.md) for the complete media inventory and how to capture optional live-Gemini Chrome extension side-panel screenshots.

---

## Pull Request Checklist

- [ ] Changes stay focused and preserve existing behavior & privacy guarantees
- [ ] New logic or bug fixes include targeted unit/fixture tests (no happy-path-only fluff)
- [ ] `ruff`, `mypy`, `pytest`, `eval.run --offline`, `npm run test:unit`, `npm run typecheck`, and `npm run pack:extension` all pass
- [ ] Documentation (`README.md`, `UI.md`, `.env.example`, `docs/`) stays aligned with implementation
- [ ] Zero API keys, tokens, or real shopper PII in diffs, logs, or screenshots
