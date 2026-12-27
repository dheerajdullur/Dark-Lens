# DarkLens — Product & Engineering Plan

The sections below describe the main branch baseline. For feat/deal-intelligence, start with [the deal history guide](docs/deal-history.md) and the current README. The separate embedded-carts branch is not required.

> **Full historical archive** (3,399 lines: chronology, 21-company evidence register, 66 inline `DL01`–`DL22` decision fixtures, Appendix A Neon prompt, and Appendix B Deep Research dump) is preserved untouched at [`docs/archive/plan-full-archive.md`](docs/archive/plan-full-archive.md).

**Finance FIN-034 · Gemini 4 Sprints Hyderabad · Two-person team**

## What Is Built Today (Branch `main`, 27 December 2026)

A Chrome Manifest V3 side panel (`ui/`, `services/`, `extension/`) paired with a stateless FastAPI backend (`backend/`) running against 5 synthetic demo shops (`demo/`).

| Component | Status | Key Guarantees |
|---|---|---|
| Chrome MV3 Side Panel (7 screens) | **Built** | `activeTab`, `scripting`, `sidePanel`, `storage`; strict `ui/` vs. `services/` separation; `320px–420px` responsive; mock preview works standalone via `preview.html` |
| Page reader & PII masker (`extension/core/`) | **Built** | Open & closed Shadow DOM (`chrome.dom.openOrClosedShadowRoot`) + split-rupee nodes (`₹` + digits / `.50`) + trailing-minus coupons (`<b>−</b><b>₹51</b>`), multi-ancestor `summaryRoot`, masks inputs/iframes + email/UPI/OTP/PIN/phone/card/Aadhaar/PAN/GSTIN/context-labelled addresses, skips `ORDER`/`TRACKING` IDs from `CARD_RE`, downscales screenshots (`<=1440px`), hashes non-UTM query params in `chrome.storage.local` so products never collide and query PII is never saved |
| FastAPI backend (`backend/`) | **Built** | `GET /healthz`, `POST /analyze`, stream-capped 5 MB body limit, configurable `ALLOWED_EXTENSION_ID` CORS locking, per-IP rate limiting (with stale-bucket pruning), `Dockerfile` on `python:3.12-slim` |
| Deterministic money check (`backend/money.py`) | **Built** | Integer paise, zero floats, signed discount lines (`-₹51`, `−₹200`, `(₹100)`), intro-rate monthly math (`₹99 × 1 + ₹799 × 11 = ₹8,888` — no 13-month bug), explicit `uncertain` on mismatches |
| Countdown verifier (`backend/timer.py`) | **Built** | `EXPIRY_GRACE_SECONDS = 15` (configurable per request), abstains on `tab_hidden`, backwards clocks, or currency swaps |
| Gemini verifier (`backend/gemini_client.py`) | **Built** | `gemini-helium` via `google-genai>=2.33.0` with `store=False`, thinking off, quote-and-ID grounding gate, honest `used_screenshot` flag when text-only fallback wins |
| Evaluation (`eval/run.py`) | **Built** | 13 cases (`eval/cases/`), precision/recall/F1 + macro F1 table, exits non-zero on failure, fairer `rules.py` baseline |

## Known Limits & Deferred Items

- **Free-form names/unlabelled addresses:** Heuristic masking covers labelled Indian addresses, PINs, Aadhaar, PAN, and GSTIN; an unlabelled plain-text person name outside an `<input>` may still remain visible — review the masked preview before sending.
- **Cross-origin iframes:** Inaccessible by design under `activeTab` (always masked as opaque frames in screenshots). Closed shadow roots are read inside the extension's isolated world via `chrome.dom.openOrClosedShadowRoot`.
- **Live Hindi / Telugu findings:** Button/label drafts exist in mock/preview mode (`state.isMock === true`); live mode displays English until finding sentences are translated and reviewed by fluent speakers.
- **Tested on 27 December 2026:** `pytest` (69) and `node --test` (34, including the demo in Chrome with a stand-in backend) pass. With real Gemini, the last three demo runs gave two passes and one stop: a Gemini call took over 7 s, so the panel showed the totals without the wording check. Send it again when that happens.
- **Orders written inside the screenshot:** in 10 real calls, none changed the findings (9 answers, 1 timeout).
- **Real shopping sites:** the page reader ran without errors on 7 public Indian shop pages (listings and home pages). Five others refused the test browser. No real checkout has been tested.
- **Cloud Run:** not deployed.
- **In-memory rate limiter:** Per-instance only (adequate for a single-instance sprint demo; use Cloud Armor / Redis for multi-instance production).
- **Out of scope:** Auto-clicking/purchasing, warehouse stock verification, fake-review scoring, legal verdicts, accounts, and crowdsourced price ledgers.

## Quick Verification Commands

```powershell
.venv\Scripts\python -m pytest -q
.venv\Scripts\python -m eval.run --only sale_a_past_end sale_b_past_end checkout_mismatch checkout_coupon_discount
node --test   # requires Node 22+
```

See [`README.md`](README.md) for setup and demo walkthrough, and [`UI.md`](UI.md) for the standalone side-panel UI guide.
