"""The benchmark's own arithmetic and offline 42-case corpus validation."""

from __future__ import annotations

import json
from pathlib import Path

from backend.schemas import FindingType, GeminiStatus
from eval.run import CASES_DIR, _report, main


def _result(name: str, found: set) -> dict:
    expected = {("basket_sneaking", "c1")}
    run = {"gemini": GeminiStatus.USED, "seconds": 1.0, "found": found, "extra": set(), "problems": []}
    return {"name": name, "honest": False, "expected": expected, "rules": expected, "rules_seconds": 0.0, "runs": [run]}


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


def test_offline_benchmark_passes_all_42_cases_and_covers_all_finding_types(
    tmp_path: Path, capsys
) -> None:
    case_files = sorted(CASES_DIR.glob("*.json"))
    assert len(case_files) == 42

    json_out = tmp_path / "results.json"
    md_out = tmp_path / "RESULTS.md"
    rc = main(["--offline", "--json-out", str(json_out), "--markdown-out", str(md_out)])
    out = capsys.readouterr().out
    assert rc == 0
    assert "WARNING: FindingType(s) with 0 expected cases:" not in out

    summary = json.loads(json_out.read_text(encoding="utf-8"))
    assert summary["mode"] == "offline"
    assert summary["total_cases"] == 42
    assert summary["missing_finding_types"] == []
    assert summary["gemini_calls"]["total"] == 0
    assert summary["deterministic_checks"]["passed"] == 42
    assert summary["deterministic_checks"]["total"] == 42
    for kind in FindingType:
        assert summary["per_type"][kind.value]["expected"] > 0

    markdown = md_out.read_text(encoding="utf-8")
    assert "GEMINI_API_KEY" in markdown
    for kind in FindingType:
        assert f"`{kind.value}`" in markdown
