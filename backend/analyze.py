"""The whole check for one page: money, timer and Gemini, combined into one answer."""

from __future__ import annotations

import logging

from backend.gemini_client import (
    GeminiError,
    ask_gemini,
    ask_gemini_claims,
    ground_claims,
    ground_findings,
)
from backend.money import check_money
from backend.schemas import (
    AnalyzeRequest,
    AnalyzeResponse,
    ClaimType,
    CommercialClaim,
    Finding,
    GeminiStatus,
    PageType,
)
from backend.timer import timer_verdict

_log = logging.getLogger(__name__)


def _resolve_claim_type(claims: list[CommercialClaim]) -> ClaimType | None:
    """Resolve one effective ClaimType from grounded claims, abstaining on conflicts."""
    if not claims:
        return None
    distinct = {claim.claim_type for claim in claims}
    if len(distinct) == 1:
        return next(iter(distinct))
    non_ambiguous = distinct - {ClaimType.OTHER_OR_AMBIGUOUS}
    if len(non_ambiguous) == 1:
        return next(iter(non_ambiguous))
    return ClaimType.OTHER_OR_AMBIGUOUS


async def analyze(request: AnalyzeRequest) -> AnalyzeResponse:
    is_checkout = request.page_type is PageType.CHECKOUT
    is_product = request.page_type is PageType.PRODUCT
    money = check_money(request.lines, request.controls, request.displayed_total) if is_checkout else None

    findings: list[Finding] = []
    claims: list[CommercialClaim] = []
    status = GeminiStatus.NOT_ASKED
    used_screenshot = False

    if is_checkout or is_product:
        timer = None
        if request.use_gemini:
            status = GeminiStatus.FAILED
            try:
                answer, used_screenshot = await ask_gemini(request)
            except GeminiError as exc:
                _log.warning("Gemini failed on a %s page: %s", request.page_type.value, exc)
            else:
                findings = ground_findings(answer.findings, request.controls)
                status = GeminiStatus.USED
    else:
        effective_request = request
        if request.use_gemini and request.controls:
            status = GeminiStatus.FAILED
            try:
                claim_answer = await ask_gemini_claims(request)
            except GeminiError as exc:
                _log.warning("Gemini failed on a %s page: %s", request.page_type.value, exc)
            else:
                claims = ground_claims(claim_answer.claims, request.controls)
                status = GeminiStatus.USED
                if request.claim_type is None:
                    resolved = _resolve_claim_type(claims)
                    if resolved is not None:
                        effective_request = request.model_copy(update={"claim_type": resolved})
        timer = timer_verdict(effective_request)

    return AnalyzeResponse(
        findings=findings,
        claims=claims,
        timer=timer,
        money=money,
        gemini=status,
        used_screenshot=used_screenshot,
    )
