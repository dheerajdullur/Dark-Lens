# DarkLens Evaluation Results

> **Benchmark Scope (Author-Curated Synthetic Regression Suite):** This 60-case evaluation suite (`eval/cases/`) is an **author-curated synthetic regression benchmark**, not an independent real-world accuracy benchmark on unseen live stores.
>
> **Open Milestone:** Live real-world precision and recall on unseen, anonymized production checkouts have **not** been measured yet. Building an independent unseen anonymized checkout benchmark with documented failure cases is a key open milestone.

> **Mode:** Live Gemini vs. keyword-rules baseline (`repeat=3`) on the 60-case author-curated synthetic corpus.

## Verification Boundaries (Automated CI vs. Unverified)

| Scope | Status | Details |
| --- | --- | --- |
| **Verified locally & in automated CI** | Automated on every push/PR | Python unit, API, and security tests (`pytest`); JS unit + 60-case JS↔Python parity tests (`npm run test:unit`); 60-case author-curated offline deterministic eval corpus (`python -m eval.run --offline`); headless Chrome E2E on the 5 synthetic demo pages and 12 synthetic HTML reproductions modeling Indian checkout DOM patterns (`tests/e2e/real_checkout_fixtures.test.js` — **not** live authenticated merchant captures); Ruff, Mypy, TypeScript `checkJs` (`npm run typecheck`), `pip-audit`, Markdown link verification, extension `.zip` packaging, and production Docker image build. |
| **Not verified in automated CI** | Manual / open milestone | Live Gemini model precision and recall against unseen real-world web checkouts (requires an API key, live network calls, and an independent unseen anonymized corpus), and live Docker / Google Cloud Run production deployment (including live Redis / Cloud Armor integration). |

## Corpus Coverage (Author-Curated Synthetic Suite)

| Metric | Value |
| --- | --- |
| Total cases | 60 (42 standard, 18 hard semantic) |
| Finding-evaluation cases (`use_gemini=true`) | 50 (32 standard, 18 hard) |
| Honest control cases | 15 (10 finding-eval; 10 standard, 5 hard) |
| Multimodal screenshot coverage | 16 / 50 finding-eval cases include screenshots |
| `FindingType` coverage | 6 / 6 |
| Deterministic money & timer checks | 180 / 180 (100.0%) |
| Keyword rules median latency | 0.05 ms |
| Live Gemini calls | 150 (0 timed out / failed at 7 s budget) |
| Live Gemini latency | min 1.26 s, median 2.40 s, max 6.00 s |

## Macro F1 by Difficulty Subset

| Subset | Cases (Finding-Eval) | Gemini Macro F1 | Rules Macro F1 | Gemini False Alarms | Rules False Alarms |
| --- | ---: | ---: | ---: | ---: | ---: |
| **Standard Subset** | 42 (32) | **1.00** | 0.90 | 0 / 15 | 1 / 10 |
| **Hard Semantic Subset** | 18 (18) | **1.00** | 0.00 | 0 / 15 | 2 / 5 |
| **Overall Corpus** | 60 (50) | **1.00** | 0.75 | 0 / 30 | 3 / 15 |

## Per-FindingType Metrics (Overall)

| FindingType | Expected | Gemini TP | Gemini FP | Gemini P | Gemini R | Gemini F1 | Rules TP | Rules FP | Rules P | Rules R | Rules F1 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `basket_sneaking` | 10 | 30 | 0 | 1.00 | 1.00 | 1.00 | 9 | 0 | 1.00 | 0.90 | 0.95 |
| `drip_pricing` | 13 | 39 | 0 | 1.00 | 1.00 | 1.00 | 9 | 0 | 1.00 | 0.69 | 0.82 |
| `confirm_shaming` | 12 | 36 | 0 | 1.00 | 1.00 | 1.00 | 7 | 0 | 1.00 | 0.58 | 0.74 |
| `false_urgency` | 6 | 18 | 0 | 1.00 | 1.00 | 1.00 | 3 | 0 | 1.00 | 0.50 | 0.67 |
| `interface_interference` | 7 | 21 | 0 | 1.00 | 1.00 | 1.00 | 4 | 0 | 1.00 | 0.57 | 0.73 |
| `subscription_trap` | 5 | 15 | 0 | 1.00 | 1.00 | 1.00 | 4 | 4 | 0.50 | 0.80 | 0.62 |
| **Overall Macro F1** | — | — | — | — | — | **1.00** | — | — | — | — | **0.75** |

## Per-FindingType Metrics (Hard Semantic Subset)

| FindingType | Expected | Gemini F1 | Rules F1 |
| --- | ---: | ---: | ---: |
| `basket_sneaking` | 1 | 1.00 | 0.00 |
| `drip_pricing` | 3 | 1.00 | 0.00 |
| `confirm_shaming` | 4 | 1.00 | 0.00 |
| `false_urgency` | 2 | 1.00 | 0.00 |
| `interface_interference` | 2 | 1.00 | 0.00 |
| `subscription_trap` | 1 | 1.00 | 0.00 |
| **Hard Semantic Macro F1** | — | **1.00** | **0.00** |

## False Alarms on Synthetic Honest Control Pages

- **Keyword rules:** 3 of 15 synthetic honest cases flagged (1/10 standard, 2/5 hard)
- **Live Gemini:** 0 of 30 synthetic honest runs flagged (on this author-curated corpus; unseen live store false-alarm rates have not yet been measured)

## Live Token Usage & Estimated Cost

- **Calls reporting usage:** 150
- **Prompt tokens:** 238,734
- **Output tokens:** 13,892
- **Total tokens:** 253,963
- **Estimated cost:** $0.044145 USD (at $0.15/1M input, $0.60/1M output)

## Reproduce

```bash
# Render multimodal HTML eval templates into PNG screenshots (requires Chrome/Chromium):
python -m eval.render_cases

# Offline deterministic money/timer + rules baseline (CI-safe, no API key):
python -m eval.run --offline --markdown-out eval/RESULTS.md

# Live Gemini benchmark (requires GEMINI_API_KEY):
python -m eval.run --repeat 5 --markdown-out eval/RESULTS.md
```

## Independent scarcity test

Run `python -m eval.external_scarcity` with Python 3.12+ and Node 22+. The command fetches a checksum-pinned CSV from [Mathur et al., Dark Patterns at Scale](https://github.com/aruneshmathur/dark-patterns/tree/f458f19c4814419acd691f2842d7e1123f14097c). For an offline run, pass the path to that exact CSV as the last argument. The script prints aggregate metrics only.

Each distinct nonempty message becomes one text control passed to the extension's unmodified `pageReader.localFindings`. We collapse whitespace and case, remove duplicates and exclude one message with conflicting binary labels. Low-stock and high-demand messages count as positives. Other labeled patterns serve as negatives.

| Messages | True positives | False positives | False negatives | True negatives | Precision | Recall |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1,090 | 198 | 27 | 151 | 714 | 88.0% | 56.7% |

The study collected historical shopping-site copy. Its other pattern types may also mention scarcity. This test measures agreement with the study labels for isolated text. It cannot estimate false alarms on clean pages, extraction accuracy, or performance on current Indian checkouts. No Gemini calls or live merchant sessions are involved.
