"""Benchmark: real Gemini against the keyword rules, on the cases in eval/cases.

    python -m eval.run              # every case once
    python -m eval.run --repeat 5   # every case five times (the "5 of 5" check)
    python -m eval.run --only checkout_dark checkout_honest
    python -m eval.run --url https://darklens-xxxx.run.app --repeat 5   # against a real server

Without --url the cases go through analyze() in this process, the same code
the route calls. With --url they are posted to a running backend (the laptop
or Cloud Run), which also exercises CORS, the body limit and the JSON.

A case is a JSON file: the exact /analyze request, whether the page is honest,
and what the answer should contain (copy an existing one to start). The runner
prints, per finding type, what Gemini and the rules found; false alarms on
honest pages; money and timer answers against the expected ones; latency.
Every run with use_gemini true costs one real Gemini call.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import json
import statistics
import sys
import time
from pathlib import Path

import httpx

from backend.analyze import analyze
from backend.rules import find_by_rules
from backend.schemas import AnalyzeRequest, AnalyzeResponse, FindingType, GeminiStatus

CASES_DIR = Path(__file__).parent / "cases"
Key = tuple[str, str]  # (finding type, control id)


def load_case(path: Path) -> dict:
    case = json.loads(path.read_text(encoding="utf-8"))
    request = dict(case["request"])
    if case.get("screenshot"):
        request["screenshot"] = base64.b64encode((path.parent / case["screenshot"]).read_bytes()).decode()
    return {
        "name": case.get("name", path.stem),
        "honest": bool(case.get("honest")),
        "rules_false_positive_trap": bool(case.get("rules_false_positive_trap")),
        "request": AnalyzeRequest.model_validate(request),
        "expected": case.get("expected", {}),
    }


def _keys(findings) -> set[Key]:
    return {(finding.type.value, finding.control_id) for finding in findings}


def _other_problems(case: dict, response: AnalyzeResponse) -> list[str]:
    """Where money or timer differ from what the case expects."""
    expected = case["expected"]
    problems = []
    if "timer" in expected:
        got = response.timer.verdict.value if response.timer else None
        if got != expected["timer"]:
            problems.append(f"timer {got!r}, expected {expected['timer']!r}")
    if "claims" in expected:
        want_claims = {(item["claim_type"], item["control_id"]) for item in expected["claims"]}
        got_claims = {(c.claim_type.value, c.control_id) for c in response.claims}
        if got_claims != want_claims:
            problems.append(f"claims {sorted(got_claims)!r}, expected {sorted(want_claims)!r}")
    money = response.money.model_dump() if response.money else {}
    for field, want in expected.get("money", {}).items():
        if money.get(field) != want:
            problems.append(f"money.{field} {money.get(field)!r}, expected {want!r}")
    return problems


async def _run_case(case: dict, repeat: int, http: httpx.AsyncClient | None) -> dict:
    request = case["request"]
    expected = {(item["type"], item["control_id"]) for item in case["expected"].get("findings", [])}
    rules_started = time.perf_counter()
    rules = _keys(find_by_rules(request))
    rules_seconds = time.perf_counter() - rules_started

    runs = []
    for _ in range(repeat):
        started = time.perf_counter()
        response, error = await _analyze_once(request, http)
        seconds = time.perf_counter() - started
        if response is None:
            runs.append({"gemini": GeminiStatus.FAILED, "seconds": seconds, "found": set(), "extra": set(), "problems": [error]})
            continue
        got = _keys(response.findings)
        runs.append(
            {
                "gemini": response.gemini,
                "seconds": seconds,
                "found": expected & got,
                "extra": got - expected,
                "problems": _other_problems(case, response),
            }
        )
    return {"name": case["name"], "honest": case["honest"], "expected": expected, "rules": rules, "rules_seconds": rules_seconds, "runs": runs}


async def _analyze_once(
    request: AnalyzeRequest, http: httpx.AsyncClient | None
) -> tuple[AnalyzeResponse | None, str | None]:
    if http is None:
        return await analyze(request), None
    http_response = await http.post("/analyze", json=request.model_dump(mode="json"))
    if http_response.status_code != 200:
        return None, f"HTTP {http_response.status_code}: {http_response.text[:120]}"
    return AnalyzeResponse.model_validate(http_response.json()), None


def _latency(seconds: list[float]) -> str:
    if not seconds:
        return "-"
    ordered = sorted(seconds)
    return f"min {ordered[0]:.2f} s, median {statistics.median(ordered):.2f} s, max {ordered[-1]:.2f} s"


def _report(results: list[dict], repeat: int) -> None:
    asked = [r for r in results if any(run["gemini"] is not GeminiStatus.NOT_ASKED for run in r["runs"])]
    gemini_runs = [run for r in asked for run in r["runs"]]
    failed = [run for run in gemini_runs if run["gemini"] is GeminiStatus.FAILED]
    runs_word = f"{repeat} run{'s' if repeat > 1 else ''} each"

    print(f"\nCases ({len(results)}, {runs_word})")
    for r in results:
        runs = r["runs"]
        n = len(runs)
        complete = sum(1 for run in runs if run["found"] == r["expected"])
        with_extra = sum(1 for run in runs if run["extra"])
        off = sum(1 for run in runs if run["problems"])
        statuses = "/".join(sorted({run["gemini"].value for run in runs}))
        latency = _latency([run["seconds"] for run in runs]) if r in asked else "-"
        print(
            f"  {r['name']:<20}{'honest' if r['honest'] else 'dark':>7}  gemini {statuses:<13}"
            f"all {len(r['expected'])} expected in {complete}/{n}  extra in {with_extra}/{n}  "
            f"money/timer off in {off}/{n}  rules {len(r['expected'] & r['rules'])}/{len(r['expected'])} +{len(r['rules'] - r['expected'])}  {latency}"
        )

    print(f"\nPer finding type (the {len(asked)} cases that ask Gemini, {runs_word})")
    print(f"  {'type':<22}{'exp':>5}{'g_tp':>6}{'g_fp':>6}{'g_f1':>7}{'r_tp':>6}{'r_fp':>6}{'r_f1':>7}")
    g_f1s: list[float] = []
    r_f1s: list[float] = []

    def _f1(tp: int, fp: int, fn: int) -> float | None:
        denom = 2 * tp + fp + fn
        return (2 * tp / denom) if denom > 0 else None

    for kind in FindingType:
        expected_keys = [key for r in asked for key in r["expected"] if key[0] == kind.value]
        # Control ids repeat between cases, so a run is only counted against its own case.
        g_tp = sum(1 for run in gemini_runs for key in run["found"] if key[0] == kind.value)
        g_fp = sum(1 for run in gemini_runs for key in run["extra"] if key[0] == kind.value)
        g_fn = len(expected_keys) * max(repeat, 1) - g_tp
        r_rules = [key for r in asked for key in r["rules"] if key[0] == kind.value]
        r_tp = sum(1 for r in asked for key in r["expected"] if key[0] == kind.value and key in r["rules"])
        r_fp = len(r_rules) - r_tp
        r_fn = len(expected_keys) - r_tp
        gf1 = _f1(g_tp, g_fp, g_fn)
        rf1 = _f1(r_tp, r_fp, r_fn)
        if gf1 is not None and len(expected_keys) > 0:
            g_f1s.append(gf1)
        if rf1 is not None and len(expected_keys) > 0:
            r_f1s.append(rf1)
        gf1_s = f"{gf1:.2f}" if gf1 is not None else "-"
        rf1_s = f"{rf1:.2f}" if rf1 is not None else "-"
        print(f"  {kind.value:<22}{len(expected_keys):>5}{g_tp:>6}{g_fp:>6}{gf1_s:>7}{r_tp:>6}{r_fp:>6}{rf1_s:>7}")
    if g_f1s:
        print(f"  {'macro F1':<22}{'':>5}{'':>6}{'':>6}{statistics.mean(g_f1s):>7.2f}{'':>6}{'':>6}{statistics.mean(r_f1s) if r_f1s else 0:>7.2f}")

    honest_runs = [run for r in asked if r["honest"] for run in r["runs"]]
    honest_cases = [r for r in results if r["honest"]]
    gemini_alarms = sum(1 for run in honest_runs if run["extra"])
    rules_alarms = sum(1 for r in honest_cases if r["rules"])
    print("\nFalse alarms on honest pages (with at least one finding)")
    print(f"  gemini: {gemini_alarms} of {len(honest_runs)} runs")
    print(f"  rules:  {rules_alarms} of {len(honest_cases)} cases")

    all_runs = [run for r in results for run in r["runs"]]
    print(f"\nMoney, timer and claim answers as expected: {sum(1 for run in all_runs if not run['problems'])} of {len(all_runs)} checks")
    print(f"Gemini calls made: {len(gemini_runs)} ({len(failed)} failed)")
    print(f"Latency per run when Gemini is asked: {_latency([run['seconds'] for run in gemini_runs])}")
    print(f"Latency of the keyword rules: median {statistics.median(r['rules_seconds'] for r in results) * 1000:.2f} ms")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="DarkLens benchmark: Gemini against keyword rules.")
    parser.add_argument("--repeat", type=int, default=1, help="runs per case (each Gemini run is one real call)")
    parser.add_argument("--only", nargs="*", metavar="CASE", help="case names to run (default: all in eval/cases)")
    parser.add_argument("--url", help="post to this backend (for example https://darklens-xxxx.run.app) instead of running in-process")
    parser.add_argument("--strict", action="store_true", help="fail on missing or extra findings")
    args = parser.parse_args(argv)
    if args.repeat < 1:
        parser.error("--repeat must be positive")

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

    async def run_all() -> list[dict]:
        # One event loop for every case: the Gemini client keeps connections on the loop it first used.
        if args.url is None:
            return [await _run_case(case, args.repeat, None) for case in cases]
        async with httpx.AsyncClient(base_url=args.url, timeout=httpx.Timeout(30.0)) as http:
            return [await _run_case(case, args.repeat, http) for case in cases]

    results = asyncio.run(run_all())
    _report(results, args.repeat)
    all_runs = [run for r in results for run in r["runs"]]
    failed_checks = sum(1 for run in all_runs if run["problems"])
    failed_gemini = sum(1 for run in all_runs if run["gemini"] is GeminiStatus.FAILED)
    mismatch = any(run["extra"] or run["found"] != result["expected"]
                   for result in results for run in result["runs"])
    return 1 if (failed_checks or failed_gemini or (args.strict and mismatch)) else 0


if __name__ == "__main__":
    sys.exit(main())
