# DarkLens Evaluation Results

> **Mode:** Offline deterministic + keyword-rules baseline (`python -m eval.run --offline`). Live Gemini scores require `GEMINI_API_KEY` and running `python -m eval.run` without `--offline`.

## Corpus Coverage

| Metric | Value |
| --- | --- |
| Total cases | 42 |
| Finding-evaluation cases (`use_gemini=true`) | 32 |
| Honest control cases | 10 (5 finding-eval) |
| `FindingType` coverage | 6 / 6 |
| Deterministic money & timer checks | 42 / 42 (100.0%) |
| Keyword rules median latency | 0.03 ms |

## Per-FindingType Metrics

| FindingType | Expected | Rules TP | Rules FP | Rules FN | Precision | Recall | F1 | Live Gemini |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `basket_sneaking` | 9 | 9 | 0 | 0 | 1.00 | 1.00 | 1.00 | Requires `GEMINI_API_KEY` |
| `drip_pricing` | 10 | 9 | 0 | 1 | 1.00 | 0.90 | 0.95 | Requires `GEMINI_API_KEY` |
| `confirm_shaming` | 8 | 7 | 0 | 1 | 1.00 | 0.88 | 0.93 | Requires `GEMINI_API_KEY` |
| `false_urgency` | 4 | 3 | 0 | 1 | 1.00 | 0.75 | 0.86 | Requires `GEMINI_API_KEY` |
| `interface_interference` | 5 | 4 | 0 | 1 | 1.00 | 0.80 | 0.89 | Requires `GEMINI_API_KEY` |
| `subscription_trap` | 4 | 4 | 2 | 0 | 0.67 | 1.00 | 0.80 | Requires `GEMINI_API_KEY` |
| **Macro F1** | — | — | — | — | — | — | **0.90** | Requires `GEMINI_API_KEY` |

## False Alarms on Honest Pages

- **Keyword rules:** 1 of 10 honest cases flagged
- **Live Gemini:** Not run in offline mode (requires `GEMINI_API_KEY`)

## Reproduce

```bash
# Offline deterministic money/timer + rules baseline (CI-safe, no API key):
python -m eval.run --offline --markdown-out eval/RESULTS.md

# Live Gemini benchmark (requires GEMINI_API_KEY):
python -m eval.run --repeat 5 --markdown-out eval/RESULTS.md
```
