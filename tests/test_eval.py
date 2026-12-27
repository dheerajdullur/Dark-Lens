"""The benchmark's own arithmetic."""

from backend.schemas import GeminiStatus
from eval.run import _report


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
