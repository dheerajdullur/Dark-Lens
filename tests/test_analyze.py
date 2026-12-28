"""Unit tests for `backend.analyze`, including `PageType.PRODUCT` support."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from backend import gemini_client
from backend.analyze import analyze
from backend.app import app
from backend.schemas import (
    AnalyzeRequest,
    FindingType,
    GeminiAnswer,
    GeminiFinding,
    GeminiStatus,
    PageType,
)

client = TestClient(app)


class _FakeGemini:
    def __init__(self, answer: GeminiAnswer | None = None, error: Exception | None = None) -> None:
        self.calls: list[dict] = []
        self.answer = answer
        self.error = error
        self.aio = SimpleNamespace(models=SimpleNamespace(generate_content=self._generate_content))

    async def _generate_content(self, *, model, contents, config):
        self.calls.append({"model": model, "contents": contents, "config": config})
        if self.error is not None:
            raise self.error
        assert self.answer is not None
        return SimpleNamespace(parsed=self.answer, text=self.answer.model_dump_json())


def _use_gemini(monkeypatch: pytest.MonkeyPatch, **kwargs) -> _FakeGemini:
    monkeypatch.setenv("GEMINI_API_KEY", "test-key-not-real")
    fake = _FakeGemini(**kwargs)
    monkeypatch.setattr(gemini_client, "_get_client", lambda api_key: fake)
    return fake


def test_product_page_enum_and_gemini_grounded_findings(monkeypatch: pytest.MonkeyPatch) -> None:
    assert PageType.PRODUCT.value == "product"

    fake = _use_gemini(
        monkeypatch,
        answer=GeminiAnswer(
            findings=[
                GeminiFinding(
                    type=FindingType.BASKET_SNEAKING,
                    control_id="p1",
                    quote="2-year extended warranty ₹499",
                    explanation="Warranty checkbox is pre-selected by default.",
                ),
                GeminiFinding(
                    type=FindingType.BASKET_SNEAKING,
                    control_id="p2",
                    quote="Gift wrap ₹49",
                    explanation="Should be dropped because checkbox is unticked.",
                ),
                GeminiFinding(
                    type=FindingType.FALSE_URGENCY,
                    control_id="p3",
                    quote="Invented quote not on page",
                    explanation="Should be dropped by verifier.",
                ),
                GeminiFinding(
                    type=FindingType.CONFIRM_SHAMING,
                    control_id="p4",
                    quote="Skip protection",
                    explanation="This wording is a scam.",
                ),
                GeminiFinding(
                    type=FindingType.DRIP_PRICING,
                    control_id="p5",
                    quote="Handling charge ₹39",
                    explanation="Fee is displayed in very small low-contrast text.",
                ),
            ]
        ),
    )

    request = AnalyzeRequest.model_validate(
        {
            "page_type": "product",
            "use_gemini": True,
            "controls": [
                {"id": "p1", "kind": "checkbox", "text": "Add 2-year extended warranty ₹499", "checked": True},
                {"id": "p2", "kind": "checkbox", "text": "Gift wrap ₹49", "checked": False},
                {"id": "p3", "kind": "text", "text": "Offer ends tonight"},
                {"id": "p4", "kind": "link", "text": "Skip protection"},
                {"id": "p5", "kind": "text", "text": "Handling charge ₹39", "font_px": 9, "contrast": 2.2},
            ],
            "lines": [],
        }
    )

    response = asyncio.run(analyze(request))
    assert response.money is None
    assert response.timer is None
    assert response.claims == []
    assert response.gemini is GeminiStatus.USED
    assert [(f.type, f.control_id, f.quote) for f in response.findings] == [
        (FindingType.BASKET_SNEAKING, "p1", "2-year extended warranty ₹499"),
        (FindingType.DRIP_PRICING, "p5", "Handling charge ₹39"),
    ]
    assert len(fake.calls) == 1
    assert "product" in fake.calls[0]["config"].system_instruction.casefold()


def test_product_page_without_gemini_and_on_gemini_failure(monkeypatch: pytest.MonkeyPatch) -> None:
    payload = {
        "page_type": "product",
        "use_gemini": False,
        "controls": [{"id": "p1", "kind": "heading", "text": "Wireless Earbuds ₹1,299"}],
        "lines": [],
    }
    resp = client.post("/analyze", json=payload)
    assert resp.status_code == 200
    assert resp.json() == {
        "findings": [],
        "claims": [],
        "timer": None,
        "money": None,
        "gemini": "not_asked",
        "used_screenshot": False,
    }

    _use_gemini(monkeypatch, error=RuntimeError("503 upstream"))
    failed = client.post("/analyze", json={**payload, "use_gemini": True})
    assert failed.status_code == 200
    body = failed.json()
    assert body["gemini"] == "failed"
    assert body["findings"] == []
    assert body["claims"] == []
    assert body["money"] is None
    assert body["timer"] is None


def test_system_instruction_covers_product_page_guidance() -> None:
    instruction = gemini_client.SYSTEM_INSTRUCTION.casefold()
    assert "(a checkout, product, or sale page)" in instruction
    assert "product pages" in instruction
    assert "warranties" in instruction
    assert "0 findings" in instruction
