# DarkLens Documentation

Core documentation and Architecture Decision Records (ADRs) for DarkLens.

## Guides & References

| Document | Purpose |
|---|---|
| [`README.md`](../README.md) | Overview, animated walkthrough, visual showcase, architecture diagram, quickstart, full HTTP API contract, troubleshooting, limitations, and testing |
| [`docs/MEDIA.md`](MEDIA.md) | Complete 14-screenshot gallery, animated walkthrough GIF, 1280×880 HD WebM video, capture provenance, and regeneration guide |
| [`UI.md`](../UI.md) | Side Panel UI architecture, all 7 screens, standalone preview (`preview.html`), interactive sandbox (`demo-sandbox.html`), and Extension Options |
| [`eval/RESULTS.md`](../eval/RESULTS.md) | 60-case dark-pattern evaluation benchmark methodology and live Gemini vs. rules results |
| [`deploy/cloudrun.md`](../deploy/cloudrun.md) | Optional self-hosted Google Cloud Run deployment guide & Knative manifest ([`deploy/service.yaml`](../deploy/service.yaml)) |
| [`PRIVACY.md`](../PRIVACY.md) | Concise user-facing privacy notice covering scan data flow, local/sync storage, and controls |
| [`SECURITY.md`](../SECURITY.md) | Threat model, local-first PII redaction guarantees, server hardening, honest boundaries, and vulnerability reporting |
| [`CONTRIBUTING.md`](../CONTRIBUTING.md) | Architectural invariants, dev workflow, required checks, and PR guidelines |
| [`CHANGELOG.md`](../CHANGELOG.md) | Keep-a-Changelog release history (`v0.1.0` → `v0.2.1`) and release tag packaging |
| [`plan.md`](../plan.md) | Current production-hardened build state, verification summary, and known limits |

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
