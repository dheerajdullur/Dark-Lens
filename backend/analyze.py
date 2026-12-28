"""The whole check for one page: money, timer and Gemini, combined into one answer."""

from __future__ import annotations

import json
import logging
import time

from backend.gemini_client import GeminiError, ask_gemini_detailed, get_model, ground_findings
from backend.money import check_money
from backend.schemas import AnalyzeRequest, AnalyzeResponse, Finding, GeminiStatus, PageType
from backend.timer import timer_verdict

_log = logging.getLogger(__name__)


async def analyze_with_telemetry(request: AnalyzeRequest) -> tuple[AnalyzeResponse, dict[str, object]]:
    started = time.perf_counter()
    is_checkout = request.page_type is PageType.CHECKOUT
    money = check_money(request.lines, request.controls, request.displayed_total) if is_checkout else None
    timer = None if is_checkout else timer_verdict(request)

    findings: list[Finding] = []
    status = GeminiStatus.NOT_ASKED
    used_screenshot = False
    hedged = False
    proposed_count = 0
    prompt_tokens: int | None = None
    output_tokens: int | None = None
    total_tokens: int | None = None
    model: str | None = get_model() if request.use_gemini else None

    if request.use_gemini:
        status = GeminiStatus.FAILED
        try:
            call = await ask_gemini_detailed(request)
        except GeminiError as exc:
            _log.warning("Gemini failed on a %s page: %s", request.page_type.value, exc)
        else:
            used_screenshot = call.used_screenshot
            hedged = call.hedged
            model = call.model
            prompt_tokens = call.prompt_tokens
            output_tokens = call.output_tokens
            total_tokens = call.total_tokens
            proposed_count = len(call.answer.findings)
            findings = ground_findings(call.answer.findings, request.controls, lines=request.lines)
            status = GeminiStatus.USED

    telemetry: dict[str, object] = {
        "event": "analyze_scan",
        "page_type": request.page_type.value,
        "latency_ms": round((time.perf_counter() - started) * 1000, 1),
        "gemini": status.value,
        "model": model,
        "used_screenshot": used_screenshot,
        "hedged": hedged,
        "prompt_tokens": prompt_tokens,
        "output_tokens": output_tokens,
        "total_tokens": total_tokens,
        "findings_proposed": proposed_count,
        "findings_kept": len(findings),
        "findings_dropped": proposed_count - len(findings),
        "money_status": money.status.value if money is not None else None,
        "timer_verdict": timer.verdict.value if timer is not None else None,
    }
    _log.info("%s", json.dumps(telemetry, separators=(",", ":")))

    response = AnalyzeResponse(
        findings=findings,
        timer=timer,
        money=money,
        gemini=status,
        used_screenshot=used_screenshot,
        model=model,
    )
    return response, telemetry


async def analyze(request: AnalyzeRequest) -> AnalyzeResponse:
    response, _ = await analyze_with_telemetry(request)
    return response
