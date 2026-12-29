# Security & Privacy Policy

DarkLens inspects live checkout and flash-sale web pages that frequently display sensitive personal and payment details alongside untrusted merchant text. Security and local-first privacy are core architectural requirements, not optional add-ons.

---

## Security & Privacy Model

### 1. Client-Side PII Minimization (Before Anything Leaves the Browser)
- **Zero form `.value` reads:** `extension/core/extract.js` never reads typed values from `<input>`, `<textarea>`, `<select>`, or `contenteditable` fields.
- **Opaque `#111827` screenshot redaction (`extension/core/mask.js` & `piiRegions.js`):** All visible form inputs, cross-origin `<iframe>` elements, saved-address radio cards, multi-node Indian address containers, and detected printed PII (emails, Indian UPI handles including `@waaxis`/`@ok*`/`@ybl`, phone numbers, OTPs/PINs, Luhn/grouped payment cards, Aadhaar, PAN, GSTIN) are painted over locally before rendering the **Masked Preview** consent screen.
- **Explicit consent & local-only fallback:** On checkout pages, nothing is transmitted until the shopper inspects the Masked Preview and clicks **Send redacted check**. Clicking **Stay local only** runs device-side checks with zero network upload.
- **Zero-text sale timer payloads (`extension/core/payload.js`):** On flash-sale countdown checks (`use_gemini: false`), `screenshot` is `null` and `controls` is `[]` — zero visible page copy leaves the browser.
- **Redacted evidence export (`ui/components/exportReport.js`):** JSON and printable HTML exports strictly exclude raw preview field samples and raw redaction-diff values, escape all dynamic text against HTML/XSS injection, and validate image data URLs.
- **HTTPS remote backend enforcement & device-local token storage (`extension/core/config.js`, `extension/options.js`):** Remote custom backend URLs must use `https://` (`http://` is permitted only for `localhost` / `127.0.0.1` / `[::1]`). Optional `X-DarkLens-Token` credentials are stored exclusively in device-local `chrome.storage.local` (never synced via `chrome.storage.sync`, with automatic one-way migration for older installs).

### 2. Server-Side Hardening (`backend/`)
- **Stateless & non-retaining:** The FastAPI backend maintains no database and never logs request bodies, page text, screenshots, or API keys. Structured logs contain metadata only (`request_id`, HTTP method/path, status code, latency, token counts, and finding counts). Every Gemini call passes `store=False` when supported by `google-genai>=2.33.0`.
- **Prompt-injection isolation & grounding (`backend/gemini_client.py`):**
  - Untrusted page data is serialized inside `<page_data>...</page_data>` with literal `</page_data` tags escaped (`<\/page_data`), and `SYSTEM_INSTRUCTION` treats all page/screenshot content strictly as untrusted data.
  - `ground_findings()` drops any model output that fails to cite an existing `control_id`, lacks a verbatim normalized quote (`>= 4` chars unless matching full control text), or claims `basket_sneaking` on an unticked control.
- **Transport & abuse protections (`backend/app.py`, `backend/ratelimit.py`):**
  - Pure ASGI streaming `BodyLimitMiddleware` enforces a hard `5 MiB` body cap (`413`), rejects non-`identity` `Content-Encoding` (`415`), and requires `Content-Type: application/json` (rejecting missing or non-JSON headers with `415`) on `POST /analyze` before buffering.
  - Optional constant-time shared-secret authentication (`DARKLENS_API_TOKEN` via `hmac.compare_digest`).
  - Per-IP rate limiting (`RATE_LIMIT_PER_MIN`, `Retry-After` header on `429`), with right-to-left proxy hop extraction (`TRUST_PROXY_HEADERS` + `TRUST_PROXY_HOPS`) and optional shared Redis (`RATE_LIMIT_REDIS_URL`).
  - Strict CORS (`^chrome-extension://[a-p]{32}$`, lockable to one extension via `ALLOWED_EXTENSION_ID`) plus `X-Content-Type-Options: nosniff` and `Cache-Control: no-store`.

### 3. Honest Boundaries
- **Unlabelled free-form person names:** Heuristic text redaction cannot guarantee detection of an unlabelled plain-text person name rendered outside an `<input>` or address card. Always review the **Masked Preview** before clicking **Send redacted check**, or choose **Stay local only**.
- **Third-party API tier policies:** `store=False` is passed to `google-genai`, but API retention/abuse-monitoring terms depend on your Google AI Studio / Gemini API billing tier. Verify your account's API data terms before sending real checkout screenshots.
- **Cross-origin payment iframes:** Inaccessible by design under MV3 `activeTab` and always masked as opaque `#111827` regions in screenshots.

---

## Reporting a Vulnerability

If you discover a security flaw, PII redaction bypass, prompt-injection bypass, or XSS issue:

1. **Do not open a public GitHub issue** with exploit payloads or live user data.
2. Report privately via [GitHub Security Advisories](https://github.com/dheerajdullur/Dark-Lens/security/advisories/new) (or contact the repository maintainer directly via GitHub).
3. Include:
   - Affected component (`extension/core/`, `ui/`, `backend/`, etc.)
   - Minimal synthetic HTML or JSON reproduction steps (never include real shopper PII or real API keys)
   - Expected vs. actual behavior

We aim to acknowledge reports promptly, validate fixes with regression tests (e.g., in `tests/extension.test.js`, `tests/test_api.py`, or `tests/e2e/real_checkout_fixtures.test.js`), and disclose responsibly once patched.
