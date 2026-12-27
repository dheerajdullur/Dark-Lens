"""The whole check for one page: money, timer and Gemini, combined into one answer."""

from __future__ import annotations

import logging

from backend.gemini_client import GeminiError, ask_gemini, ground_findings
from backend.money import check_money
from backend.schemas import AnalyzeRequest, AnalyzeResponse, Finding, GeminiStatus, PageType
from backend.timer import timer_verdict

_log = logging.getLogger(__name__)


async def analyze(request: AnalyzeRequest) -> AnalyzeResponse:
    is_checkout = request.page_type is PageType.CHECKOUT
    money = check_money(request.lines, request.controls, request.displayed_total) if is_checkout else None
    timer = None if is_checkout else timer_verdict(request)

    findings: list[Finding] = []
    status = GeminiStatus.NOT_ASKED
    used_screenshot = False
    if request.use_gemini:
        status = GeminiStatus.FAILED
        try:
            answer, used_screenshot = await ask_gemini(request)
        except GeminiError as exc:
            _log.warning("Gemini failed on a %s page: %s", request.page_type.value, exc)
        else:
            findings = ground_findings(answer.findings, request.controls)
            status = GeminiStatus.USED
    return AnalyzeResponse(
        findings=findings,
        timer=timer,
        money=money,
        gemini=status,
        used_screenshot=used_screenshot,
    )
