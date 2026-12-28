# ADR-001: Deterministic Money & Timer Arithmetic vs. LLM Judgment

- **Status:** Accepted
- **Date:** 2026-12-28
- **Components:** `backend/money.py`, `backend/timer.py`, `backend/gemini_client.py`

## Context

DarkLens inspects Indian checkout and flash-sale pages for dark patterns and reports real financial impact: due-today totals, savings from removing pre-ticked optional add-ons, bundled discount losses, first-year renewal totals on introductory monthly subscriptions, and whether a countdown timer actually enforces a deadline.

Large language models excel at reading persuasive copy (guilt-trip decline links, disguised renewal terms, visual hierarchy tricks), but fail unpredictably on exact quantitative verification:

1. **Floating-point and comma-grouping errors:** Indian currency formatting (`₹1,25,000.50`, `Rs. 49`, `-₹51`, `(₹100)`) and multi-row sums frequently produce off-by-one or mis-grouped LLM outputs.
2. **The 13-month introductory-rate bug:** Subscription offers like `"₹99 for 1st month, then ₹799/month"` are routinely miscalculated by LLMs as `₹99 + 12 × ₹799` instead of `₹99 × 1 + ₹799 × 11 = ₹8,888`.
3. **Cross-reload state verification:** Proving a countdown timer moved or expired without a price change requires comparing wall-clock timestamps across reloads with strict clock-drift and grace tolerances.

## Decision

We enforce a hard boundary: **Python owns all quantitative truth; Gemini never calculates.**

1. **Integer-paise money engine (`backend/money.py`):**
   - Zero `float` values exist in the module. Every currency string parses into signed integer paise (`parse_amount`) and formats with Indian comma grouping (`format_paise`).
   - Unticked optional controls (`optional=True` with `control.checked is False`) are excluded deterministically.
   - Monthly introductory rates (`intro_amount`, `intro_months`, `intro_is_total`) compute `due_today = intro_paise` and `first_year = intro_total + regular_paise * (12 - intro_months)`.
   - When no recurring (`monthly` or `yearly`) lines are present on the bill, `next_year` and `next_year_without_extras` return `null` rather than a misleading `"₹0"`.
   - **Fail closed:** If any line is unreadable or the sum of counted lines differs from `displayed_total`, `check_money` returns `status: "uncertain"` with a plain explanation. DarkLens never guesses totals.
2. **Grace-window countdown state machine (`backend/timer.py`):**
   - Computes `end_ms = time_ms + timer_seconds * 1000` in whole milliseconds against the previous scan saved locally in `chrome.storage.local`.
   - Applies `TOLERANCE_SECONDS = 5` to absorb whole-second DOM rounding and reload jitter, and `EXPIRY_GRACE_SECONDS = 15` (overridable via `grace_seconds`) so a slow server-side price flip never triggers a false `contradicted` verdict.
   - Abstains (`not_enough_yet`) on first scans, non-timer pages (`has_timer: false`), hidden tabs (`tab_hidden: true`), backwards clocks, missing prices, or currency changes.
3. **Prompt isolation (`backend/gemini_client.py`):**
   - `SYSTEM_INSTRUCTION` explicitly prohibits Gemini from performing arithmetic or making legal claims.
   - If Gemini times out or errors (`gemini: "failed"`), `POST /analyze` still returns verified `money` and `timer` results intact.

## Consequences

- **Positive:** 100% deterministic, reproducible money and timer verification with fast unit-test coverage (`tests/test_money.py`, `tests/test_timer.py`) and zero arithmetic hallucinations. Graceful degradation when Gemini is slow or offline.
- **Trade-off:** Money verification depends on DOM extraction accuracy (`extension/core/extract.js`), such as ignoring `"Total savings ₹500"` decoys and parenthesized `"(save ₹100)"` callouts. We mitigate this with fail-closed `uncertain` status and Chrome fixture regression tests (`tests/e2e/real_checkout_fixtures.test.js`).
