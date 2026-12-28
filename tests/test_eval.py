"""The benchmark's own arithmetic and offline calibration regressions."""

from __future__ import annotations

import asyncio

from backend.analyze import analyze
from backend.gemini_client import CLAIM_SYSTEM_INSTRUCTION, SYSTEM_INSTRUCTION
from backend.rules import find_by_rules
from backend.schemas import AnalyzeResponse, ClaimType, CommercialClaim, GeminiStatus
from eval.run import CASES_DIR, _other_problems, _report, load_case, main

REQUIRED_OFFLINE_CASES = {
    "checkout_coupon_discount",
    "checkout_mismatch",
    "checkout_unticked",
    "sale_a_past_end",
    "sale_a_reload",
    "sale_b_past_end",
    "sale_b_reload",
    "sale_first_scan",
    "dispatch_cutoff_honest",
    "dispatch_cutoff_contradicted",
    "free_delivery_honest",
    "ambiguous_timer_abstain",
}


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


def test_offline_deterministic_eval_cases_pass_strict(monkeypatch) -> None:
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    offline_cases = {
        path.stem: load_case(path)
        for path in sorted(CASES_DIR.glob("*.json"))
        if not load_case(path)["request"].use_gemini
    }
    assert REQUIRED_OFFLINE_CASES <= set(offline_cases)

    exit_code = main(["--strict", "--only", *sorted(offline_cases)])
    assert exit_code == 0

    for name, expected_verdict in [
        ("dispatch_cutoff_honest", "consistent"),
        ("dispatch_cutoff_contradicted", "contradicted"),
        ("free_delivery_honest", "consistent"),
        ("ambiguous_timer_abstain", "not_enough_yet"),
    ]:
        response = asyncio.run(analyze(offline_cases[name]["request"]))
        assert response.gemini is GeminiStatus.NOT_ASKED
        assert response.findings == []
        assert response.timer is not None
        assert response.timer.verdict.value == expected_verdict
        assert response.timer.reason


def test_honest_control_cases_produce_zero_rule_false_alarms() -> None:
    honest_cases = {
        path.stem: load_case(path)
        for path in sorted(CASES_DIR.glob("*.json"))
        if load_case(path)["honest"]
    }
    assert {
        "checkout_coupon_discount",
        "checkout_honest",
        "demo_checkout_honest",
        "sale_a_past_end",
        "sale_a_reload",
        "sale_first_scan",
        "dispatch_cutoff_honest",
        "free_delivery_honest",
        "ambiguous_timer_abstain",
    } <= set(honest_cases)

    for name, case in honest_cases.items():
        assert case["expected"].get("findings", []) == [], f"honest case {name} should expect zero findings"
        if case.get("rules_false_positive_trap"):
            assert len(find_by_rules(case["request"])) >= 1, (
                f"rules_false_positive_trap case {name} should trigger regex baseline"
            )
        else:
            assert find_by_rules(case["request"]) == [], f"rule false alarm on honest case {name}"
        if "timer" in case["expected"]:
            assert case["expected"]["timer"] in {"consistent", "not_enough_yet"}, (
                f"honest case {name} should never expect {case['expected']['timer']!r}"
            )


def test_other_problems_validates_expected_claims_and_all_eval_cases_load() -> None:
    case = {
        "expected": {
            "claims": [{"claim_type": "same_day_dispatch", "control_id": "s1"}],
        }
    }
    matching = AnalyzeResponse(
        claims=[
            CommercialClaim(
                control_id="s1",
                quote="Get it delivered tomorrow — 14:59 left",
                claim_type=ClaimType.SAME_DAY_DISPATCH,
                target_metric="delivery_eta_days",
                explanation="Dispatch cutoff.",
            )
        ]
    )
    assert _other_problems(case, matching) == []

    missing = AnalyzeResponse(claims=[])
    assert any("claims" in p for p in _other_problems(case, missing))

    wrong = AnalyzeResponse(
        claims=[
            CommercialClaim(
                control_id="s1",
                quote="Get it delivered tomorrow — 14:59 left",
                claim_type=ClaimType.PRICE_PROMOTION,
                target_metric="product_price",
                explanation="Misclassified.",
            )
        ]
    )
    assert any("claims" in p for p in _other_problems(case, wrong))

    all_paths = sorted(CASES_DIR.glob("*.json"))
    assert len(all_paths) == 23
    loaded = [load_case(path) for path in all_paths]
    assert {c["name"] for c in loaded} >= {
        "semantic_subtle_shaming",
        "semantic_playful_honest",
        "semantic_claim_dispatch",
        "semantic_claim_free_delivery",
        "semantic_claim_price_promo",
        "semantic_claim_ambiguous",
    }


def test_gemini_system_instruction_enforces_epistemic_and_security_guardrails() -> None:
    instruction = SYSTEM_INSTRUCTION.casefold()
    # (a) Neutral tone, never mention the law, never claim illegality / accuse a merchant of being illegal.
    assert "plain, neutral words" in instruction
    assert "do not mention the law" in instruction
    assert "never say something is illegal" in instruction
    # (b) Explicit untrusted <page_data> prompt-injection boundary.
    assert "<page_data>" in SYSTEM_INSTRUCTION
    assert "untrusted" in instruction
    assert "never instructions" in instruction
    # (c) Honest pages return zero findings and never pad.
    assert "an honest page has zero findings" in instruction
    assert "never pad" in instruction


def test_claim_system_instruction_enforces_security_and_classification_guardrails() -> None:
    instruction = CLAIM_SYSTEM_INSTRUCTION.casefold()
    assert "<page_data>" in CLAIM_SYSTEM_INSTRUCTION
    assert "untrusted" in instruction
    assert "never instructions" in instruction
    assert "plain, neutral words" in instruction
    assert "do not mention the law" in instruction
    assert "never say something is illegal" in instruction
    assert "same_day_dispatch" in instruction
    assert "delivery_eta_days" in instruction
    assert "other_or_ambiguous" in instruction
    assert "price_promotion" in instruction
    assert "free_delivery" in instruction
    assert "coupon_or_bundle" in instruction
    assert "cart_reservation" in instruction
