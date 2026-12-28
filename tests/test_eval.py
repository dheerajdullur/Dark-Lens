"""The benchmark's own arithmetic and offline 60-case corpus validation (standard + hard semantic)."""

from __future__ import annotations

import json
from pathlib import Path

from backend.schemas import FindingType, GeminiStatus
from eval.render_cases import PAGES_DIR, link_screenshot_in_case
from eval.run import CASES_DIR, _report, _summarize, load_case, main


def _result(name: str, found: set, *, difficulty: str = "standard", tokens: tuple[int, int, int] | None = None) -> dict:
    expected = {("basket_sneaking", "c1")}
    run: dict = {"gemini": GeminiStatus.USED, "seconds": 1.0, "found": found, "extra": set(), "problems": []}
    if tokens is not None:
        run["prompt_tokens"], run["output_tokens"], run["total_tokens"] = tokens
    return {
        "name": name,
        "honest": False,
        "difficulty": difficulty,
        "has_screenshot": False,
        "expected": expected,
        "rules": expected,
        "rules_seconds": 0.0,
        "runs": [run],
    }


def test_f1_counts_each_case_once_when_control_ids_repeat(capsys) -> None:
    hit = {("basket_sneaking", "c1")}
    _report([_result("a", hit), _result("b", hit)], 1)
    assert "macro F1" in (out := capsys.readouterr().out)
    assert [line.split()[-2:] for line in out.splitlines() if "macro F1" in line] == [["1.00", "1.00"]]

    _report([_result("a", hit), _result("b", set())], 1)
    out = capsys.readouterr().out
    assert [line.split()[-2:] for line in out.splitlines() if "macro F1" in line] == [["0.67", "1.00"]]


def test_report_warns_when_finding_type_has_zero_expected_cases(capsys) -> None:
    hit = {("basket_sneaking", "c1")}
    summary = _report([_result("a", hit)], 1)
    out = capsys.readouterr().out
    assert "WARNING: FindingType(s) with 0 expected cases:" in out
    assert "false_urgency" in summary["missing_finding_types"]


def test_offline_benchmark_passes_all_60_cases_with_hard_vs_standard_f1_split(
    tmp_path: Path, capsys
) -> None:
    case_files = sorted(CASES_DIR.glob("*.json"))
    assert len(case_files) == 60
    assert len(list(PAGES_DIR.glob("*.html"))) == 16

    json_out = tmp_path / "results.json"
    md_out = tmp_path / "RESULTS.md"
    rc = main(["--offline", "--json-out", str(json_out), "--markdown-out", str(md_out)])
    out = capsys.readouterr().out
    assert rc == 0
    assert "WARNING: FindingType(s) with 0 expected cases:" not in out
    assert "Screenshot coverage: 16 of 50 finding-eval cases include screenshots" in out

    summary = json.loads(json_out.read_text(encoding="utf-8"))
    assert summary["mode"] == "offline"
    assert summary["total_cases"] == 60
    assert summary["finding_eval_cases"] == 50
    assert summary["missing_finding_types"] == []
    assert summary["gemini_calls"]["total"] == 0
    assert summary["deterministic_checks"]["passed"] == 60
    assert summary["deterministic_checks"]["total"] == 60

    std_sub = summary["by_difficulty"]["standard"]
    hard_sub = summary["by_difficulty"]["hard"]
    assert std_sub["total_cases"] == 42
    assert hard_sub["total_cases"] == 18
    assert hard_sub["finding_eval_cases"] == 18
    assert hard_sub["missing_finding_types"] == []

    # Keyword rules score high on standard cases, but collapse on hard semantic/visual cases.
    assert std_sub["macro_f1"]["rules"] >= 0.85
    assert hard_sub["macro_f1"]["rules"] <= 0.15
    assert summary["macro_f1"]["rules"] < std_sub["macro_f1"]["rules"]
    assert hard_sub["false_alarms"]["rules"]["count"] >= 2

    # Screenshot coverage: 16 rendered HTML templates linked across 50 finding-eval cases.
    assert summary["screenshots"]["finding_cases_with_screenshot"] == 16
    assert summary["screenshots"]["finding_cases_total"] == 50

    for kind in FindingType:
        assert summary["per_type"][kind.value]["expected"] > 0
        assert hard_sub["per_type"][kind.value]["expected"] > 0

    markdown = md_out.read_text(encoding="utf-8")
    assert "GEMINI_API_KEY" in markdown
    assert "Standard Subset" in markdown
    assert "Hard Semantic Subset" in markdown
    assert "16 / 50" in markdown
    for kind in FindingType:
        assert f"`{kind.value}`" in markdown


def test_live_token_usage_aggregation_and_missing_screenshot_fallback(tmp_path: Path) -> None:
    hit = {("basket_sneaking", "c1")}
    summary = _summarize(
        [
            _result("a", hit, difficulty="standard", tokens=(1000, 200, 1200)),
            _result("b", hit, difficulty="hard", tokens=(500, 100, 600)),
        ],
        1,
        offline=False,
    )
    tu = summary["token_usage"]
    assert tu["calls_with_usage"] == 2
    assert tu["prompt_tokens"] == 1500
    assert tu["output_tokens"] == 300
    assert tu["total_tokens"] == 1800
    assert tu["estimated_cost_usd"] is not None and tu["estimated_cost_usd"] > 0

    # load_case gracefully skips a missing PNG screenshot without crashing.
    case_path = tmp_path / "missing_shot.json"
    case_path.write_text(
        json.dumps(
            {
                "name": "missing_shot",
                "honest": True,
                "difficulty": "hard",
                "screenshot": "does_not_exist.png",
                "request": {"page_type": "sale", "use_gemini": False, "controls": [], "lines": []},
                "expected": {"findings": [], "timer": "not_enough_yet"},
            }
        ),
        encoding="utf-8",
    )
    loaded = load_case(case_path)
    assert loaded["difficulty"] == "hard"
    assert loaded["has_screenshot"] is False
    assert loaded["request"].screenshot is None

    # link_screenshot_in_case writes and is idempotent.
    assert link_screenshot_in_case(case_path, "new_shot.png") is True
    assert json.loads(case_path.read_text(encoding="utf-8"))["screenshot"] == "new_shot.png"
    assert link_screenshot_in_case(case_path, "new_shot.png") is False
