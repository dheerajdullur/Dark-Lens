# ADR-003: Vision + Text Hedging and Latency Budgeting

- **Status:** Accepted
- **Date:** 2026-12-28
- **Components:** `backend/gemini_client.py`, `backend/app.py`, `extension/adapters/analyzerClient.js`

## Context

DarkLens runs synchronously while a shopper pauses before clicking **Pay**. If a check hangs for 12–15 seconds, shoppers abandon the tool or assume it broke.

We set a strict end-to-end latency budget:
- **Extension side-panel timeout:** `TIMEOUT_MS = 8000` (8 seconds) in `extension/adapters/analyzerClient.js`.
- **Backend Gemini deadline:** `TIMEOUT_SECONDS = 7` (7 seconds) in `backend/gemini_client.py`, leaving 1 second for serialization, HTTP transit, and graceful fallback so `POST /analyze` still delivers verified `money` and `timer` results even if Gemini fails.

During live evaluation against `gemini-helium`, two latency pathologies appeared:
1. **Multimodal tail latency:** Roughly 1 in 8 calls including a redacted PNG screenshot took 9–11 seconds, blowing past the 7 s server deadline, whereas text-only calls (`<page_data>` JSON alone) consistently completed in under 3 seconds and caught the same copy/style findings (because `extract.js` already computes exact `font_px` and WCAG `contrast` locally for every control).
2. **Thinking-token overhead & cold starts:** Default model thinking raised median latency from ~2.4 s to ~6.5 s with no accuracy improvement on our 6 dark-pattern categories, and lazy-importing `google.genai` on the first request consumed seconds of the first scan's budget.

## Decision

We implement speculative hedging, configurable thinking control, eager startup loading, and transparent capability reporting:

1. **3.5 s speculative text-only hedge (`_first_answer`):**
   - When a screenshot is attached, the backend immediately starts the multimodal request (`image + <page_data>`).
   - If the multimodal task has not returned after `TEXT_ONLY_AFTER_SECONDS = 3.5`, the backend starts a parallel text-only request (`<page_data>` only) and returns whichever task finishes first with a valid schema response.
   - Losing in-flight tasks are cancelled and cleanly awaited (`asyncio.gather(..., return_exceptions=True)`) so no background exceptions leak.
2. **Honest `used_screenshot` reporting:**
   - `AnalyzeResponse` returns `used_screenshot: bool` and `model: str`. When the text-only hedge wins, `used_screenshot` is `false`, and the side panel explicitly discloses in its limitations: *"The screenshot check timed out; Gemini read the visible page text only."*
3. **Configurable thinking budget with safe fallback:**
   - `GEMINI_DISABLE_THINKING` defaults to enabled (`1`), passing `ThinkingConfig(thinking_budget=0)` for sub-3 s median latency.
   - If a configured `GEMINI_MODEL` rejects `thinking_config`, `ask_gemini_detailed` automatically retries once without `thinking_config` within the remaining time budget.
4. **Lifespan pre-warming & client pooling:**
   - FastAPI's `lifespan` hook calls `load()` on startup to pre-import `google.genai` and warm the cached async client, and `await close()` on shutdown to close HTTP pools cleanly.

## Consequences

- **Positive:** Preserves full visual screenshot inspection on normal (<3.5 s) calls while preventing ~12% multimodal tail-latency spikes from timing out the side panel. Shoppers always know truthfully whether the screenshot was analyzed.
- **Trade-off:** Requests that cross the 3.5 s mark issue a second text-only call, modestly increasing token spend on slow tail requests. This is bounded by the 7 s outer deadline and immediate cancellation of the slower task.
