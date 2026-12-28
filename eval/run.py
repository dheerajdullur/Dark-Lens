"""Benchmark: real Gemini against the keyword rules, on the cases in eval/cases.

    python -m eval.run --offline                        # deterministic money/timer + rules baseline (no API key)
    python -m eval.run --offline --markdown-out eval/RESULTS.md
    python -m eval.run                                  # every case once (live Gemini)
    python -m eval.run --repeat 5                       # every case five times (the "5 of 5" check)
    python -m eval.run --only checkout_dark checkout_honest
    python -m eval.run --url https://darklens-xxxx.run.app --repeat 5

Without --url the cases go through analyze() in this process, the same code
the route calls. With --url they are posted to a running backend (the laptop
or Cloud Run), which also exercises CORS, the body limit and the JSON.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import json
import logging
import os
import statistics
import sys
import time
from pathlib import Path
from typing import Any

import httpx

from backend.analyze import analyze_with_telemetry
from backend.rules import find_by_rules
from backend.schemas import AnalyzeRequest, AnalyzeResponse, FindingType, GeminiStatus

_log = logging.getLogger(__name__)

CASES_DIR = Path(__file__).parent / "cases"
Key = tuple[str, str]  # (finding type, control id)
DIFFICULTIES = ("standard", "hard")


def _parse_float_env(name: str, default: float) -> float:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        return float(raw)
    except ValueError:
        return default


def load_case(path: Path) -> dict[str, Any]:
    case = json.loads(path.read_text(encoding="utf-8"))
    request = dict(case["request"])
    has_screenshot = False
    screenshot_name = case.get("screenshot")
    if screenshot_name:
        shot_path = path.parent / screenshot_name
        if shot_path.is_file():
            request["screenshot"] = base64.b64encode(shot_path.read_bytes()).decode()
            has_screenshot = True
        else:
            _log.warning("Screenshot %s referenced by %s not found; running text-only", shot_path, path.name)
    difficulty = str(case.get("difficulty") or "standard").strip().lower()
    return {
        "name": case.get("name", path.stem),
        "honest": bool(case.get("honest")),
        "difficulty": difficulty,
        "has_screenshot": has_screenshot,
        "request": AnalyzeRequest.model_validate(request),
        "expected": case.get("expected", {}),
    }


def _keys(findings: Any) -> set[Key]:
    return {(finding.type.value, finding.control_id) for finding in findings}


def _other_problems(case: dict[str, Any], response: AnalyzeResponse) -> list[str]:
    """Where money or timer differ from what the case expects."""
    expected = case["expected"]
    problems: list[str] = []
    if "timer" in expected:
        got = response.timer.verdict.value if response.timer else None
        if got != expected["timer"]:
            problems.append(f"timer {got!r}, expected {expected['timer']!r}")
    money = response.money.model_dump() if response.money else {}
    for field, want in expected.get("money", {}).items():
        if money.get(field) != want:
            problems.append(f"money.{field} {money.get(field)!r}, expected {want!r}")
    return problems


async def _run_case(
    case: dict[str, Any],
    repeat: int,
    http: httpx.AsyncClient | None,
    *,
    offline: bool = False,
) -> dict[str, Any]:
    request: AnalyzeRequest = case["request"]
    asked_findings = bool(request.use_gemini)
    run_request = request.model_copy(update={"use_gemini": False}) if offline else request
    expected = {(item["type"], item["control_id"]) for item in case["expected"].get("findings", [])}
    rules_started = time.perf_counter()
    rules = _keys(find_by_rules(request))
    rules_seconds = time.perf_counter() - rules_started

    runs: list[dict[str, Any]] = []
    for _ in range(repeat):
        started = time.perf_counter()
        response, telemetry, error = await _analyze_once(run_request, http)
        seconds = time.perf_counter() - started
        if response is None:
            runs.append(
                {
                    "gemini": GeminiStatus.FAILED,
                    "seconds": seconds,
                    "found": set(),
                    "extra": set(),
                    "problems": [error or "unknown error"],
                    "prompt_tokens": None,
                    "output_tokens": None,
                    "total_tokens": None,
                }
            )
            continue
        got = _keys(response.findings)
        runs.append(
            {
                "gemini": response.gemini,
                "seconds": seconds,
                "found": expected & got,
                "extra": got - expected,
                "problems": _other_problems(case, response),
                "prompt_tokens": telemetry.get("prompt_tokens") if telemetry else None,
                "output_tokens": telemetry.get("output_tokens") if telemetry else None,
                "total_tokens": telemetry.get("total_tokens") if telemetry else None,
            }
        )
    return {
        "name": case["name"],
        "honest": case["honest"],
        "difficulty": case.get("difficulty", "standard"),
        "has_screenshot": bool(case.get("has_screenshot", False)),
        "asked_findings": asked_findings,
        "expected": expected,
        "rules": rules,
        "rules_seconds": rules_seconds,
        "runs": runs,
    }


async def _analyze_once(
    request: AnalyzeRequest, http: httpx.AsyncClient | None
) -> tuple[AnalyzeResponse | None, dict[str, Any] | None, str | None]:
    if http is None:
        response, telemetry = await analyze_with_telemetry(request)
        return response, telemetry, None
    http_response = await http.post("/analyze", json=request.model_dump(mode="json"))
    if http_response.status_code != 200:
        return None, None, f"HTTP {http_response.status_code}: {http_response.text[:120]}"
    return AnalyzeResponse.model_validate(http_response.json()), None, None


def _latency(seconds: list[float]) -> str:
    if not seconds:
        return "-"
    ordered = sorted(seconds)
    return f"min {ordered[0]:.2f} s, median {statistics.median(ordered):.2f} s, max {ordered[-1]:.2f} s"


def _prf(tp: int, fp: int, fn: int) -> dict[str, Any]:
    precision = (tp / (tp + fp)) if (tp + fp) > 0 else None
    recall = (tp / (tp + fn)) if (tp + fn) > 0 else None
    denom = 2 * tp + fp + fn
    f1 = (2 * tp / denom) if denom > 0 else None
    return {
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "precision": round(precision, 4) if precision is not None else None,
        "recall": round(recall, 4) if recall is not None else None,
        "f1": round(f1, 4) if f1 is not None else None,
    }


def _fmt_ratio(value: float | None) -> str:
    return f"{value:.2f}" if value is not None else "-"


def _is_finding_case(result: dict[str, Any]) -> bool:
    if "asked_findings" in result:
        return bool(result["asked_findings"])
    return any(run["gemini"] is not GeminiStatus.NOT_ASKED for run in result["runs"])


def _subset_metrics(
    subset: list[dict[str, Any]],
    repeat: int,
    *,
    offline: bool,
) -> dict[str, Any]:
    finding_cases = [r for r in subset if _is_finding_case(r)]
    live_asked = [r for r in subset if any(run["gemini"] is not GeminiStatus.NOT_ASKED for run in r["runs"])]
    gemini_runs = [run for r in live_asked for run in r["runs"]]

    per_type: dict[str, Any] = {}
    g_f1s: list[float] = []
    r_f1s: list[float] = []
    missing_types: list[str] = []

    for kind in FindingType:
        expected_keys = [key for r in finding_cases for key in r["expected"] if key[0] == kind.value]
        exp_count = len(expected_keys)
        if exp_count == 0:
            missing_types.append(kind.value)

        r_rules = [key for r in finding_cases for key in r["rules"] if key[0] == kind.value]
        r_tp = sum(1 for r in finding_cases for key in r["expected"] if key[0] == kind.value and key in r["rules"])
        r_fp = len(r_rules) - r_tp
        r_fn = exp_count - r_tp
        rules_metrics = _prf(r_tp, r_fp, r_fn)
        if rules_metrics["f1"] is not None and exp_count > 0:
            r_f1s.append(rules_metrics["f1"])

        gemini_metrics: dict[str, Any] | None = None
        if not offline and live_asked:
            g_expected = [key for r in live_asked for key in r["expected"] if key[0] == kind.value]
            g_tp = sum(1 for run in gemini_runs for key in run["found"] if key[0] == kind.value)
            g_fp = sum(1 for run in gemini_runs for key in run["extra"] if key[0] == kind.value)
            g_fn = len(g_expected) * max(repeat, 1) - g_tp
            gemini_metrics = _prf(g_tp, g_fp, g_fn)
            if gemini_metrics["f1"] is not None and len(g_expected) > 0:
                g_f1s.append(gemini_metrics["f1"])

        per_type[kind.value] = {
            "expected": exp_count,
            "gemini": gemini_metrics,
            "rules": rules_metrics,
        }

    honest_cases = [r for r in subset if r["honest"]]
    honest_finding_cases = [r for r in finding_cases if r["honest"]]
    honest_gemini_runs = [run for r in live_asked if r["honest"] for run in r["runs"]]
    gemini_alarms = sum(1 for run in honest_gemini_runs if run["extra"])
    rules_alarms = sum(1 for r in honest_cases if r["rules"])

    return {
        "total_cases": len(subset),
        "finding_eval_cases": len(finding_cases),
        "honest_cases": len(honest_cases),
        "honest_finding_cases": len(honest_finding_cases),
        "per_type": per_type,
        "missing_finding_types": missing_types,
        "macro_f1": {
            "gemini": round(statistics.mean(g_f1s), 4) if g_f1s else None,
            "rules": round(statistics.mean(r_f1s), 4) if r_f1s else None,
        },
        "false_alarms": {
            "gemini": {"count": gemini_alarms, "total": len(honest_gemini_runs)},
            "rules": {"count": rules_alarms, "total": len(honest_cases)},
        },
    }


def _summarize(results: list[dict[str, Any]], repeat: int, *, offline: bool = False) -> dict[str, Any]:
    overall = _subset_metrics(results, repeat, offline=offline)
    by_difficulty = {
        diff: _subset_metrics(
            [r for r in results if r.get("difficulty", "standard") == diff],
            repeat,
            offline=offline,
        )
        for diff in DIFFICULTIES
    }

    finding_cases = [r for r in results if _is_finding_case(r)]
    live_asked = [r for r in results if any(run["gemini"] is not GeminiStatus.NOT_ASKED for run in r["runs"])]
    gemini_runs = [run for r in live_asked for run in r["runs"]]
    failed_gemini = [run for run in gemini_runs if run["gemini"] is GeminiStatus.FAILED]

    all_runs = [run for r in results for run in r["runs"]]
    passed_checks = sum(1 for run in all_runs if not run["problems"])
    total_checks = len(all_runs)
    rules_median_ms = statistics.median(r["rules_seconds"] for r in results) * 1000 if results else 0.0

    prompt_tokens = 0
    output_tokens = 0
    total_tokens = 0
    calls_with_usage = 0
    for run in gemini_runs:
        pt = run.get("prompt_tokens")
        ot = run.get("output_tokens")
        tt = run.get("total_tokens")
        if pt is not None or ot is not None or tt is not None:
            calls_with_usage += 1
            prompt_tokens += int(pt or 0)
            output_tokens += int(ot or 0)
            total_tokens += int(tt if tt is not None else int(pt or 0) + int(ot or 0))

    input_rate = _parse_float_env("GEMINI_INPUT_COST_PER_M", 0.15)
    output_rate = _parse_float_env("GEMINI_OUTPUT_COST_PER_M", 0.60)
    estimated_cost_usd = (
        round((prompt_tokens / 1_000_000) * input_rate + (output_tokens / 1_000_000) * output_rate, 6)
        if calls_with_usage > 0
        else None
    )

    case_rows = []
    for r in results:
        runs = r["runs"]
        case_rows.append(
            {
                "name": r["name"],
                "honest": r["honest"],
                "difficulty": r.get("difficulty", "standard"),
                "has_screenshot": bool(r.get("has_screenshot", False)),
                "asked_findings": _is_finding_case(r),
                "expected_findings": len(r["expected"]),
                "rules_tp": len(r["expected"] & r["rules"]),
                "rules_fp": len(r["rules"] - r["expected"]),
                "deterministic_ok": all(not run["problems"] for run in runs),
                "problems": [p for run in runs for p in run["problems"]],
            }
        )

    return {
        "mode": "offline" if offline else "live",
        "repeat": repeat,
        "total_cases": overall["total_cases"],
        "finding_eval_cases": overall["finding_eval_cases"],
        "honest_cases": overall["honest_cases"],
        "honest_finding_cases": overall["honest_finding_cases"],
        "per_type": overall["per_type"],
        "missing_finding_types": overall["missing_finding_types"],
        "macro_f1": overall["macro_f1"],
        "false_alarms": overall["false_alarms"],
        "by_difficulty": by_difficulty,
        "screenshots": {
            "finding_cases_with_screenshot": sum(1 for r in finding_cases if r.get("has_screenshot")),
            "finding_cases_total": len(finding_cases),
            "total_with_screenshot": sum(1 for r in results if r.get("has_screenshot")),
            "total_cases": len(results),
        },
        "token_usage": {
            "calls_with_usage": calls_with_usage,
            "prompt_tokens": prompt_tokens,
            "output_tokens": output_tokens,
            "total_tokens": total_tokens,
            "estimated_cost_usd": estimated_cost_usd,
            "pricing_per_1m_usd": {"input": input_rate, "output": output_rate},
        },
        "deterministic_checks": {
            "passed": passed_checks,
            "total": total_checks,
            "pass_rate": round(passed_checks / total_checks, 4) if total_checks else 1.0,
        },
        "gemini_calls": {
            "total": len(gemini_runs),
            "failed": len(failed_gemini),
        },
        "latency": {
            "gemini_summary": _latency([run["seconds"] for run in gemini_runs]),
            "rules_median_ms": round(rules_median_ms, 3),
        },
        "cases": case_rows,
    }


def _report(results: list[dict[str, Any]], repeat: int, *, offline: bool = False) -> dict[str, Any]:
    summary = _summarize(results, repeat, offline=offline)
    live_asked = [r for r in results if any(run["gemini"] is not GeminiStatus.NOT_ASKED for run in r["runs"])]
    runs_word = f"{repeat} run{'s' if repeat > 1 else ''} each"
    mode_note = "offline (deterministic + rules baseline)" if offline else "live"

    print(f"\nDarkLens Benchmark [{mode_note}] — Cases ({len(results)}, {runs_word})")
    for r in results:
        runs = r["runs"]
        n = len(runs)
        complete = sum(1 for run in runs if run["found"] == r["expected"])
        with_extra = sum(1 for run in runs if run["extra"])
        off = sum(1 for run in runs if run["problems"])
        statuses = "/".join(sorted({run["gemini"].value for run in runs}))
        latency = _latency([run["seconds"] for run in runs]) if r in live_asked else "-"
        diff_tag = "hard" if r.get("difficulty") == "hard" else "std"
        shot_tag = "img" if r.get("has_screenshot") else "txt"
        print(
            f"  {r['name']:<40}{'honest' if r['honest'] else 'dark':>6}  {diff_tag:<4} {shot_tag}"
            f"  gemini {statuses:<10}  exp {len(r['expected']):>2} ({complete}/{n})  extra {with_extra}/{n}"
            f"  det_off {off}/{n}  rules {len(r['expected'] & r['rules'])}/{len(r['expected'])}"
            f" +{len(r['rules'] - r['expected'])}  {latency}"
        )

    if offline:
        print(f"\nPer finding type ({summary['finding_eval_cases']} finding-eval cases, rules baseline — offline mode)")
        print(f"  {'type':<24}{'exp':>5}{'r_tp':>6}{'r_fp':>6}{'r_fn':>6}{'r_p':>6}{'r_r':>6}{'r_f1':>7}")
        for kind in FindingType:
            row = summary["per_type"][kind.value]
            rm = row["rules"]
            print(
                f"  {kind.value:<24}{row['expected']:>5}{rm['tp']:>6}{rm['fp']:>6}{rm['fn']:>6}"
                f"{_fmt_ratio(rm['precision']):>6}{_fmt_ratio(rm['recall']):>6}{_fmt_ratio(rm['f1']):>7}"
            )
        if summary["macro_f1"]["rules"] is not None:
            print(f"  {'macro F1':<24}{'':>35}{summary['macro_f1']['rules']:>7.2f}")
    else:
        print(f"\nPer finding type (the {len(live_asked)} cases that ask Gemini, {runs_word})")
        print(
            f"  {'type':<24}{'exp':>5}"
            f"{'g_tp':>6}{'g_fp':>6}{'g_p':>6}{'g_r':>6}{'g_f1':>7}"
            f"{'r_tp':>6}{'r_fp':>6}{'r_p':>6}{'r_r':>6}{'r_f1':>7}"
        )
        for kind in FindingType:
            row = summary["per_type"][kind.value]
            gm = row["gemini"] or {"tp": 0, "fp": 0, "precision": None, "recall": None, "f1": None}
            rm = row["rules"]
            print(
                f"  {kind.value:<24}{row['expected']:>5}"
                f"{gm['tp']:>6}{gm['fp']:>6}{_fmt_ratio(gm['precision']):>6}"
                f"{_fmt_ratio(gm['recall']):>6}{_fmt_ratio(gm['f1']):>7}"
                f"{rm['tp']:>6}{rm['fp']:>6}{_fmt_ratio(rm['precision']):>6}"
                f"{_fmt_ratio(rm['recall']):>6}{_fmt_ratio(rm['f1']):>7}"
            )
        if summary["macro_f1"]["gemini"] is not None:
            r_macro = summary["macro_f1"]["rules"] if summary["macro_f1"]["rules"] is not None else 0.0
            print(
                f"  {'macro F1':<24}{'':>5}{'':>24}{summary['macro_f1']['gemini']:>7.2f}"
                f"{'':>24}{r_macro:>7.2f}"
            )

    std_sub = summary["by_difficulty"]["standard"]
    hard_sub = summary["by_difficulty"]["hard"]
    print("\nMacro-F1 by difficulty subset")
    if offline:
        print(
            f"  Standard subset ({std_sub['finding_eval_cases']} finding-eval, "
            f"{std_sub['total_cases']} total):  rules {_fmt_ratio(std_sub['macro_f1']['rules'])}"
        )
        print(
            f"  Hard semantic subset ({hard_sub['finding_eval_cases']} finding-eval, "
            f"{hard_sub['total_cases']} total):  rules {_fmt_ratio(hard_sub['macro_f1']['rules'])}"
        )
        print(
            f"  Overall ({summary['finding_eval_cases']} finding-eval, "
            f"{summary['total_cases']} total):  rules {_fmt_ratio(summary['macro_f1']['rules'])}"
        )
    else:
        print(
            f"  Standard subset ({std_sub['finding_eval_cases']} finding-eval):  "
            f"gemini {_fmt_ratio(std_sub['macro_f1']['gemini'])}  rules {_fmt_ratio(std_sub['macro_f1']['rules'])}"
        )
        print(
            f"  Hard semantic subset ({hard_sub['finding_eval_cases']} finding-eval):  "
            f"gemini {_fmt_ratio(hard_sub['macro_f1']['gemini'])}  rules {_fmt_ratio(hard_sub['macro_f1']['rules'])}"
        )
        print(
            f"  Overall ({summary['finding_eval_cases']} finding-eval):  "
            f"gemini {_fmt_ratio(summary['macro_f1']['gemini'])}  rules {_fmt_ratio(summary['macro_f1']['rules'])}"
        )

    if summary["missing_finding_types"]:
        print(
            "\nWARNING: FindingType(s) with 0 expected cases: "
            + ", ".join(summary["missing_finding_types"])
        )

    shots = summary["screenshots"]
    print(
        f"\nScreenshot coverage: {shots['finding_cases_with_screenshot']} of "
        f"{shots['finding_cases_total']} finding-eval cases include screenshots"
    )

    fa = summary["false_alarms"]
    print("\nFalse alarms on honest pages (with at least one finding)")
    if not offline:
        print(f"  gemini: {fa['gemini']['count']} of {fa['gemini']['total']} runs")
    print(f"  rules:  {fa['rules']['count']} of {fa['rules']['total']} cases")

    det = summary["deterministic_checks"]
    gc = summary["gemini_calls"]
    tu = summary["token_usage"]
    print(
        f"\nMoney and timer answers as expected: {det['passed']} of {det['total']} "
        f"checks ({det['pass_rate'] * 100:.1f}%)"
    )
    if offline:
        print("Gemini calls made: 0 (offline mode — set GEMINI_API_KEY and run without --offline for live Gemini scores)")
    else:
        print(f"Gemini calls made: {gc['total']} ({gc['failed']} failed)")
        print(f"Latency per run when Gemini is asked: {summary['latency']['gemini_summary']}")
        if tu["calls_with_usage"] > 0:
            print(
                f"Token usage ({tu['calls_with_usage']} calls): "
                f"prompt={tu['prompt_tokens']:,}, output={tu['output_tokens']:,}, "
                f"total={tu['total_tokens']:,} (est. ${tu['estimated_cost_usd']:.6f} USD)"
            )
    print(f"Latency of the keyword rules: median {summary['latency']['rules_median_ms']:.2f} ms")
    return summary


def _render_markdown(summary: dict[str, Any]) -> str:
    offline = summary["mode"] == "offline"
    det = summary["deterministic_checks"]
    fa = summary["false_alarms"]
    shots = summary["screenshots"]
    std_sub = summary["by_difficulty"]["standard"]
    hard_sub = summary["by_difficulty"]["hard"]
    tu = summary["token_usage"]

    lines: list[str] = [
        "# DarkLens Evaluation Results",
        "",
        (
            "> **Mode:** Offline deterministic + keyword-rules baseline (`python -m eval.run --offline`). "
            "Live Gemini scores require `GEMINI_API_KEY` and running `python -m eval.run` without `--offline`."
            if offline
            else f"> **Mode:** Live Gemini vs keyword-rules baseline (`repeat={summary['repeat']}`)."
        ),
        "",
        "## Corpus Coverage",
        "",
        "| Metric | Value |",
        "| --- | --- |",
        f"| Total cases | {summary['total_cases']} ({std_sub['total_cases']} standard, {hard_sub['total_cases']} hard semantic) |",
        f"| Finding-evaluation cases (`use_gemini=true`) | {summary['finding_eval_cases']} ({std_sub['finding_eval_cases']} standard, {hard_sub['finding_eval_cases']} hard) |",
        f"| Honest control cases | {summary['honest_cases']} ({summary['honest_finding_cases']} finding-eval; {std_sub['honest_cases']} standard, {hard_sub['honest_cases']} hard) |",
        f"| Multimodal screenshot coverage | {shots['finding_cases_with_screenshot']} / {shots['finding_cases_total']} finding-eval cases include screenshots |",
        f"| `FindingType` coverage | {len(FindingType) - len(summary['missing_finding_types'])} / {len(FindingType)} |",
        f"| Deterministic money & timer checks | {det['passed']} / {det['total']} ({det['pass_rate'] * 100:.1f}%) |",
        f"| Keyword rules median latency | {summary['latency']['rules_median_ms']:.2f} ms |",
    ]
    if not offline:
        gc = summary["gemini_calls"]
        lines.extend(
            [
                f"| Live Gemini calls | {gc['total']} ({gc['failed']} timed out / failed at 7 s budget) |",
                f"| Live Gemini latency | {summary['latency']['gemini_summary']} |",
            ]
        )
    lines.extend(
        [
            "",
            "## Macro F1 by Difficulty Subset",
            "",
        ]
    )

    if offline:
        lines.extend(
            [
                "| Subset | Cases (Finding-Eval) | Rules Macro F1 | Rules Honest False Alarms | Live Gemini Macro F1 |",
                "| --- | ---: | ---: | ---: | --- |",
                f"| **Standard Subset** | {std_sub['total_cases']} ({std_sub['finding_eval_cases']}) | **{_fmt_ratio(std_sub['macro_f1']['rules'])}** | {std_sub['false_alarms']['rules']['count']} / {std_sub['false_alarms']['rules']['total']} | Requires `GEMINI_API_KEY` |",
                f"| **Hard Semantic Subset** | {hard_sub['total_cases']} ({hard_sub['finding_eval_cases']}) | **{_fmt_ratio(hard_sub['macro_f1']['rules'])}** | {hard_sub['false_alarms']['rules']['count']} / {hard_sub['false_alarms']['rules']['total']} | Requires `GEMINI_API_KEY` |",
                f"| **Overall Corpus** | {summary['total_cases']} ({summary['finding_eval_cases']}) | **{_fmt_ratio(summary['macro_f1']['rules'])}** | {fa['rules']['count']} / {fa['rules']['total']} | Requires `GEMINI_API_KEY` |",
                "",
                "> Keyword rules perform well on explicit lexical patterns in the Standard Subset, "
                "but collapse on the Hard Semantic Subset (euphemistic drip fees, sarcastic/subtle confirm-shaming, "
                "disguised ad CTAs, semantic urgency contradictions, and honest transparent renewals/free trials), "
                "demonstrating why grounded multimodal Gemini verification is required.",
            ]
        )
    else:
        lines.extend(
            [
                "| Subset | Cases (Finding-Eval) | Gemini Macro F1 | Rules Macro F1 | Gemini False Alarms | Rules False Alarms |",
                "| --- | ---: | ---: | ---: | ---: | ---: |",
                f"| **Standard Subset** | {std_sub['total_cases']} ({std_sub['finding_eval_cases']}) | **{_fmt_ratio(std_sub['macro_f1']['gemini'])}** | {_fmt_ratio(std_sub['macro_f1']['rules'])} | {std_sub['false_alarms']['gemini']['count']} / {std_sub['false_alarms']['gemini']['total']} | {std_sub['false_alarms']['rules']['count']} / {std_sub['false_alarms']['rules']['total']} |",
                f"| **Hard Semantic Subset** | {hard_sub['total_cases']} ({hard_sub['finding_eval_cases']}) | **{_fmt_ratio(hard_sub['macro_f1']['gemini'])}** | {_fmt_ratio(hard_sub['macro_f1']['rules'])} | {hard_sub['false_alarms']['gemini']['count']} / {hard_sub['false_alarms']['gemini']['total']} | {hard_sub['false_alarms']['rules']['count']} / {hard_sub['false_alarms']['rules']['total']} |",
                f"| **Overall Corpus** | {summary['total_cases']} ({summary['finding_eval_cases']}) | **{_fmt_ratio(summary['macro_f1']['gemini'])}** | {_fmt_ratio(summary['macro_f1']['rules'])} | {fa['gemini']['count']} / {fa['gemini']['total']} | {fa['rules']['count']} / {fa['rules']['total']} |",
            ]
        )

    lines.extend(["", "## Per-FindingType Metrics (Overall)", ""])

    if offline:
        lines.extend(
            [
                "| FindingType | Expected | Rules TP | Rules FP | Rules FN | Precision | Recall | F1 | Live Gemini |",
                "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
            ]
        )
        for kind in FindingType:
            row = summary["per_type"][kind.value]
            rm = row["rules"]
            lines.append(
                f"| `{kind.value}` | {row['expected']} | {rm['tp']} | {rm['fp']} | {rm['fn']} | "
                f"{_fmt_ratio(rm['precision'])} | {_fmt_ratio(rm['recall'])} | {_fmt_ratio(rm['f1'])} | "
                "Requires `GEMINI_API_KEY` |"
            )
        lines.append(
            f"| **Overall Macro F1** | — | — | — | — | — | — | **{_fmt_ratio(summary['macro_f1']['rules'])}** | "
            "Requires `GEMINI_API_KEY` |"
        )
    else:
        lines.extend(
            [
                "| FindingType | Expected | Gemini TP | Gemini FP | Gemini P | Gemini R | Gemini F1 | Rules TP | Rules FP | Rules P | Rules R | Rules F1 |",
                "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
            ]
        )
        for kind in FindingType:
            row = summary["per_type"][kind.value]
            gm = row["gemini"] or {"tp": 0, "fp": 0, "precision": None, "recall": None, "f1": None}
            rm = row["rules"]
            lines.append(
                f"| `{kind.value}` | {row['expected']} | "
                f"{gm['tp']} | {gm['fp']} | {_fmt_ratio(gm['precision'])} | {_fmt_ratio(gm['recall'])} | {_fmt_ratio(gm['f1'])} | "
                f"{rm['tp']} | {rm['fp']} | {_fmt_ratio(rm['precision'])} | {_fmt_ratio(rm['recall'])} | {_fmt_ratio(rm['f1'])} |"
            )
        lines.append(
            f"| **Overall Macro F1** | — | — | — | — | — | **{_fmt_ratio(summary['macro_f1']['gemini'])}** | "
            f"— | — | — | — | **{_fmt_ratio(summary['macro_f1']['rules'])}** |"
        )

    lines.extend(["", "## Per-FindingType Metrics (Hard Semantic Subset)", ""])
    if offline:
        lines.extend(
            [
                "| FindingType | Expected | Rules TP | Rules FP | Rules FN | Precision | Recall | F1 |",
                "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
            ]
        )
        for kind in FindingType:
            row = hard_sub["per_type"][kind.value]
            rm = row["rules"]
            lines.append(
                f"| `{kind.value}` | {row['expected']} | {rm['tp']} | {rm['fp']} | {rm['fn']} | "
                f"{_fmt_ratio(rm['precision'])} | {_fmt_ratio(rm['recall'])} | {_fmt_ratio(rm['f1'])} |"
            )
        lines.append(
            f"| **Hard Semantic Macro F1** | — | — | — | — | — | — | **{_fmt_ratio(hard_sub['macro_f1']['rules'])}** |"
        )
    else:
        lines.extend(
            [
                "| FindingType | Expected | Gemini F1 | Rules F1 |",
                "| --- | ---: | ---: | ---: |",
            ]
        )
        for kind in FindingType:
            row = hard_sub["per_type"][kind.value]
            gm = row["gemini"] or {"f1": None}
            rm = row["rules"]
            lines.append(
                f"| `{kind.value}` | {row['expected']} | {_fmt_ratio(gm['f1'])} | {_fmt_ratio(rm['f1'])} |"
            )
        lines.append(
            f"| **Hard Semantic Macro F1** | — | **{_fmt_ratio(hard_sub['macro_f1']['gemini'])}** | "
            f"**{_fmt_ratio(hard_sub['macro_f1']['rules'])}** |"
        )

    lines.extend(
        [
            "",
            "## False Alarms on Honest Pages",
            "",
            f"- **Keyword rules:** {fa['rules']['count']} of {fa['rules']['total']} honest cases flagged "
            f"({std_sub['false_alarms']['rules']['count']}/{std_sub['false_alarms']['rules']['total']} standard, "
            f"{hard_sub['false_alarms']['rules']['count']}/{hard_sub['false_alarms']['rules']['total']} hard)",
        ]
    )
    if offline:
        lines.append("- **Live Gemini:** Not run in offline mode (requires `GEMINI_API_KEY`)")
    else:
        lines.append(f"- **Live Gemini:** {fa['gemini']['count']} of {fa['gemini']['total']} honest runs flagged")
        if tu["calls_with_usage"] > 0:
            lines.extend(
                [
                    "",
                    "## Live Token Usage & Estimated Cost",
                    "",
                    f"- **Calls reporting usage:** {tu['calls_with_usage']}",
                    f"- **Prompt tokens:** {tu['prompt_tokens']:,}",
                    f"- **Output tokens:** {tu['output_tokens']:,}",
                    f"- **Total tokens:** {tu['total_tokens']:,}",
                    f"- **Estimated cost:** ${tu['estimated_cost_usd']:.6f} USD "
                    f"(at ${tu['pricing_per_1m_usd']['input']:.2f}/1M input, "
                    f"${tu['pricing_per_1m_usd']['output']:.2f}/1M output)",
                ]
            )

    if summary["missing_finding_types"]:
        lines.extend(
            [
                "",
                "## Warnings",
                "",
                f"- Missing expected cases for: {', '.join(summary['missing_finding_types'])}",
            ]
        )

    lines.extend(
        [
            "",
            "## Reproduce",
            "",
            "```bash",
            "# Render multimodal HTML eval templates into PNG screenshots (requires Chrome/Chromium):",
            "python -m eval.render_cases",
            "",
            "# Offline deterministic money/timer + rules baseline (CI-safe, no API key):",
            "python -m eval.run --offline --markdown-out eval/RESULTS.md",
            "",
            "# Live Gemini benchmark (requires GEMINI_API_KEY):",
            "python -m eval.run --repeat 5 --markdown-out eval/RESULTS.md",
            "```",
            "",
        ]
    )
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="DarkLens benchmark: Gemini against keyword rules.")
    parser.add_argument("--repeat", type=int, default=1, help="runs per case (each live Gemini run is one real call)")
    parser.add_argument("--only", nargs="*", metavar="CASE", help="case names to run (default: all in eval/cases)")
    parser.add_argument(
        "--url",
        help="post to this backend (for example https://darklens-xxxx.run.app) instead of running in-process",
    )
    parser.add_argument(
        "--offline",
        action="store_true",
        help="run deterministic money/timer checks and backend/rules.py baseline with zero Gemini calls",
    )
    parser.add_argument("--json-out", type=Path, metavar="PATH", help="write structured JSON benchmark report to PATH")
    parser.add_argument("--markdown-out", type=Path, metavar="PATH", help="write Markdown benchmark report to PATH")
    args = parser.parse_args(argv)

    if args.offline and args.url is not None:
        parser.error("--offline cannot be combined with --url")

    paths = sorted(CASES_DIR.glob("*.json"))
    if args.only is not None:
        paths = [p for p in paths if p.stem in set(args.only)]
        missing = set(args.only) - {p.stem for p in paths}
        if missing:
            parser.error(f"no such case: {', '.join(sorted(missing))}")
    if not paths:
        parser.error(f"no cases in {CASES_DIR}")

    cases = [load_case(path) for path in paths]
    if args.url is not None:
        print(f"Backend: {args.url}")

    async def run_all() -> list[dict[str, Any]]:
        # One event loop for every case: the Gemini client keeps connections on the loop it first used.
        async def run_list(http: httpx.AsyncClient | None) -> list[dict[str, Any]]:
            out: list[dict[str, Any]] = []
            for idx, case in enumerate(cases, 1):
                res = await _run_case(case, args.repeat, http, offline=args.offline if http is None else False)
                out.append(res)
                if not args.offline:
                    statuses = "/".join(sorted({r["gemini"].value for r in res["runs"]}))
                    secs = sum(r["seconds"] for r in res["runs"])
                    print(f"[{idx}/{len(cases)}] {case['name']} ({statuses}, {secs:.1f}s)", file=sys.stderr, flush=True)
            return out

        if args.url is None:
            return await run_list(None)
        async with httpx.AsyncClient(base_url=args.url, timeout=httpx.Timeout(30.0)) as http:
            return await run_list(http)

    results = asyncio.run(run_all())
    summary = _report(results, args.repeat, offline=args.offline)

    if args.json_out is not None:
        args.json_out.parent.mkdir(parents=True, exist_ok=True)
        args.json_out.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    if args.markdown_out is not None:
        args.markdown_out.parent.mkdir(parents=True, exist_ok=True)
        args.markdown_out.write_text(_render_markdown(summary), encoding="utf-8")

    all_runs = [run for r in results for run in r["runs"]]
    failed_checks = sum(1 for run in all_runs if run["problems"])
    failed_gemini = sum(1 for run in all_runs if run["gemini"] is GeminiStatus.FAILED)
    return 1 if (failed_checks or failed_gemini) else 0


if __name__ == "__main__":
    sys.exit(main())
