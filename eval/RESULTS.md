# DarkLens Evaluation Results

> **Mode:** Offline deterministic + keyword-rules baseline (`python -m eval.run --offline`). Live Gemini scores require `GEMINI_API_KEY` and running `python -m eval.run` without `--offline`.

## Corpus Coverage

| Metric | Value |
| --- | --- |
| Total cases | 60 (42 standard, 18 hard semantic) |
| Finding-evaluation cases (`use_gemini=true`) | 50 (32 standard, 18 hard) |
| Honest control cases | 15 (10 finding-eval; 10 standard, 5 hard) |
| Multimodal screenshot coverage | 16 / 50 finding-eval cases include screenshots |
| `FindingType` coverage | 6 / 6 |
| Deterministic money & timer checks | 60 / 60 (100.0%) |
| Keyword rules median latency | 0.03 ms |

## Macro F1 by Difficulty Subset

| Subset | Cases (Finding-Eval) | Rules Macro F1 | Rules Honest False Alarms | Live Gemini Macro F1 |
| --- | ---: | ---: | ---: | --- |
| **Standard Subset** | 42 (32) | **0.90** | 1 / 10 | Requires `GEMINI_API_KEY` |
| **Hard Semantic Subset** | 18 (18) | **0.00** | 2 / 5 | Requires `GEMINI_API_KEY` |
| **Overall Corpus** | 60 (50) | **0.75** | 3 / 15 | Requires `GEMINI_API_KEY` |

> Keyword rules perform well on explicit lexical patterns in the Standard Subset, but collapse on the Hard Semantic Subset (euphemistic drip fees, sarcastic/subtle confirm-shaming, disguised ad CTAs, semantic urgency contradictions, and honest transparent renewals/free trials), demonstrating why grounded multimodal Gemini verification is required.

## Per-FindingType Metrics (Overall)

| FindingType | Expected | Rules TP | Rules FP | Rules FN | Precision | Recall | F1 | Live Gemini |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `basket_sneaking` | 10 | 9 | 0 | 1 | 1.00 | 0.90 | 0.95 | Requires `GEMINI_API_KEY` |
| `drip_pricing` | 13 | 9 | 0 | 4 | 1.00 | 0.69 | 0.82 | Requires `GEMINI_API_KEY` |
| `confirm_shaming` | 12 | 7 | 0 | 5 | 1.00 | 0.58 | 0.74 | Requires `GEMINI_API_KEY` |
| `false_urgency` | 6 | 3 | 0 | 3 | 1.00 | 0.50 | 0.67 | Requires `GEMINI_API_KEY` |
| `interface_interference` | 7 | 4 | 0 | 3 | 1.00 | 0.57 | 0.73 | Requires `GEMINI_API_KEY` |
| `subscription_trap` | 5 | 4 | 4 | 1 | 0.50 | 0.80 | 0.62 | Requires `GEMINI_API_KEY` |
| **Overall Macro F1** | — | — | — | — | — | — | **0.75** | Requires `GEMINI_API_KEY` |

## Per-FindingType Metrics (Hard Semantic Subset)

| FindingType | Expected | Rules TP | Rules FP | Rules FN | Precision | Recall | F1 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `basket_sneaking` | 1 | 0 | 0 | 1 | - | 0.00 | 0.00 |
| `drip_pricing` | 3 | 0 | 0 | 3 | - | 0.00 | 0.00 |
| `confirm_shaming` | 4 | 0 | 0 | 4 | - | 0.00 | 0.00 |
| `false_urgency` | 2 | 0 | 0 | 2 | - | 0.00 | 0.00 |
| `interface_interference` | 2 | 0 | 0 | 2 | - | 0.00 | 0.00 |
| `subscription_trap` | 1 | 0 | 2 | 1 | 0.00 | 0.00 | 0.00 |
| **Hard Semantic Macro F1** | — | — | — | — | — | — | **0.00** |

## False Alarms on Honest Pages

- **Keyword rules:** 3 of 15 honest cases flagged (1/10 standard, 2/5 hard)
- **Live Gemini:** Not run in offline mode (requires `GEMINI_API_KEY`)

## Reproduce

```bash
# Render multimodal HTML eval templates into PNG screenshots (requires Chrome/Chromium):
python -m eval.render_cases

# Offline deterministic money/timer + rules baseline (CI-safe, no API key):
python -m eval.run --offline --markdown-out eval/RESULTS.md

# Live Gemini benchmark (requires GEMINI_API_KEY):
python -m eval.run --repeat 5 --markdown-out eval/RESULTS.md
```
