# DarkLens Documentation

Core documentation and Architecture Decision Records (ADRs) for DarkLens.

## Guides & References

| Document | Purpose |
|---|---|
| [`README.md`](../README.md) | Overview, architecture diagram, quickstart (Windows / macOS / Linux), full HTTP API contract (`/healthz`, `/readyz`, `/analyze`), privacy model, and testing |
| [`UI.md`](../UI.md) | Side Panel UI architecture, all 7 screens, standalone preview (`preview.html`), interactive sandbox (`demo-sandbox.html`), and Extension Options |
| [`plan.md`](../plan.md) | Current production-hardened build state, verification summary, and honest known limits |
| [`eval/RESULTS.md`](../eval/RESULTS.md) | 42-case dark-pattern evaluation benchmark methodology and results (offline rules baseline vs. Gemini) |

## Architecture Decision Records (ADRs)

| ADR | Decision | Summary |
|---|---|---|
| [`ADR-001`](adr/ADR-001-deterministic-math-vs-llm.md) | Deterministic Math vs. LLM Judgment | Why Python owns all integer-paise money arithmetic and grace-window countdown verification while Gemini only judges wording and layout |
| [`ADR-002`](adr/ADR-002-client-side-masking-and-grounding.md) | Client-Side Masking & Server-Side Grounding | Defense-in-depth privacy and prompt-injection threat model: local redaction before upload, zero-text timer payloads, XML delimiter escaping, and quote+ID grounding |
| [`ADR-003`](adr/ADR-003-vision-text-hedging-latency.md) | Vision + Text Hedging & Latency Budgeting | Staying inside the 8 s side-panel budget via a 3.5 s text-only hedge, configurable thinking budget, and honest `used_screenshot` reporting |

## Historical Sprint Archive

The original 3,399-line sprint planning archive (`docs/archive/plan-full-archive.md`, 357 KB — containing sprint chronology, the 21-company Indian dark-pattern evidence register, 66 `DL01`–`DL22` decision fixtures, and early research notes) was removed from the working tree to keep the repository lean. It remains permanently preserved in git history at commit [`42b3521`](../../commit/42b3521):

```bash
git show 42b3521:docs/archive/plan-full-archive.md
```
