# Contributing to DarkLens

Thank you for helping improve DarkLens! This guide covers repository architecture invariants, local setup, testing commands, and pull request expectations.

---

## Core Architectural Invariants (Read First)

Before modifying code, keep these non-negotiable boundaries intact:

1. **Python owns all math; Gemini never calculates** ([ADR-001](docs/adr/ADR-001-deterministic-math-vs-llm.md))
   - All money arithmetic lives in whole integer paise inside [`backend/money.py`](backend/money.py) (zero floats).
   - All cross-reload countdown deadline checks live in [`backend/timer.py`](backend/timer.py).
   - Never ask Gemini to sum prices, compute renewal totals, or issue legal claims.
2. **Local-first PII redaction & grounded findings** ([ADR-002](docs/adr/ADR-002-client-side-masking-and-grounding.md))
   - `extension/core/extract.js` must **never** read `.value` from text/email/tel/password/card inputs.
   - Sale countdown checks (`use_gemini: false`) must send `controls: []` and `screenshot: null`.
   - Every Gemini finding must pass `ground_findings()` in `backend/gemini_client.py`.
3. **Strict UI vs. adapter separation (`ui/` vs. `extension/`)**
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

# Extension core, adapter, UI, and sandbox unit tests + strict checkJs typecheck + production .zip verification
npm run test:unit
npm run typecheck
npm run pack:extension

# Chrome E2E suites (real FastAPI backend by default + 7 real-world Indian checkout HTML fixtures)
npm run test:e2e
```

### Adding New Evaluation Cases (`eval/cases/`)
- Add a JSON fixture under `eval/cases/` with `"difficulty": "standard"` or `"hard"` and `"honest": true|false`.
- For multimodal screenshot cases, add an HTML template under `eval/pages/` and render PNGs with `python -m eval.render_cases`.
- Verify `pytest -q` and `python -m eval.run --offline` both pass.
- If updating `eval/RESULTS.md` with live Gemini numbers, never edit metrics by hand — generate them directly via `python -m eval.run --repeat 3 --markdown-out eval/RESULTS.md` with `GEMINI_API_KEY` set in your shell.

### Regenerating Visual Showcase Media (`docs/media/`)
Whenever you change the Side Panel UI, Options page, Evidence Report HTML, or interactive sandbox layout, regenerate and inspect the genuine screenshots and walkthrough GIF:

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
