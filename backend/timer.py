"""The countdown verdict, from the plan's table.

End of the sale = time_ms + timer_seconds. The current scan is compared with
the previous scan of the same page:

| What happened                                  | Verdict       |
|------------------------------------------------|---------------|
| First scan                                     | not_enough_yet|
| Same end time after a reload                   | consistent    |
| End time moved later (or earlier)              | suspicious    |
| Past the first end time, same price still there| contradicted  |
| Past the first end time, price went up         | consistent    |

All arithmetic is in whole milliseconds; `TOLERANCE_SECONDS` absorbs whole-
second timer text and reload delays.
"""

from __future__ import annotations

from backend.money import parse_amount
from backend.schemas import AnalyzeRequest, ClaimType, PreviousScan, TimerResult, Verdict

TOLERANCE_SECONDS = 5
# Require a short post-expiry buffer before calling a live countdown contradicted.
# demo/sale.js jumps +20 s past the deadline, so both real clocks and the demo stay clean.
EXPIRY_GRACE_SECONDS = 15

_NON_PRICE_ABSTAIN_REASONS = {
    ClaimType.COUPON_OR_BUNDLE: (
        "This countdown is for a coupon or bundle offer and did not promise a product price change, "
        "so an unchanged product price does not contradict it."
    ),
    ClaimType.CART_RESERVATION: (
        "This countdown is a cart reservation timer and did not promise a product price change, "
        "so an unchanged product price does not contradict it."
    ),
    ClaimType.OTHER_OR_AMBIGUOUS: (
        "This countdown did not clearly promise a product price change, "
        "so an unchanged product price does not contradict it."
    ),
}

_SHIFT_SUBJECT = {
    ClaimType.PRICE_PROMOTION: "The end of the sale",
    ClaimType.SAME_DAY_DISPATCH: "The stated cutoff",
    ClaimType.FREE_DELIVERY: "The stated deadline",
    ClaimType.CART_RESERVATION: "The stated deadline",
    ClaimType.COUPON_OR_BUNDLE: "The stated deadline",
}


def _same_price(a: str | None, b: str | None) -> bool:
    if parse_amount(a) is not None and parse_amount(a) == parse_amount(b):
        return True
    return a is not None and b is not None and " ".join(a.split()).casefold() == " ".join(b.split()).casefold()


def _duration(seconds: int) -> str:
    minutes, seconds = divmod(seconds, 60)
    if minutes == 0:
        return f"{seconds} s"
    if seconds == 0:
        return f"{minutes} min"
    return f"{minutes} min {seconds} s"


def _end_ms(time_ms: int, timer_seconds: int | None) -> int:
    return time_ms + max(timer_seconds or 0, 0) * 1000


def _currency_of(price: str | None) -> str | None:
    if not price:
        return None
    s = price.strip().upper()
    if s.startswith(("₹", "RS", "INR")):
        return "INR"
    if s.startswith(("USD", "US$")):
        return "USD"
    if s.startswith(("AUD", "A$")):
        return "AUD"
    if s.startswith(("EUR", "€")):
        return "EUR"
    if s.startswith(("GBP", "£")):
        return "GBP"
    if s.startswith("$"):
        return "$"
    return None


def _post_expiry_verdict(request: AnalyzeRequest, previous: PreviousScan, claim_type: ClaimType) -> TimerResult:
    if claim_type is ClaimType.PRICE_PROMOTION:
        if _same_price(request.price, previous.price):
            return TimerResult(
                verdict=Verdict.CONTRADICTED,
                reason=f"The countdown ended but the price is still {request.price}.",
            )
        return TimerResult(
            verdict=Verdict.CONSISTENT,
            reason=f"The countdown ended and the price changed from {previous.price} to {request.price}.",
        )
    if claim_type is ClaimType.SAME_DAY_DISPATCH:
        if previous.delivery_eta_days is None or request.delivery_eta_days is None:
            return TimerResult(
                verdict=Verdict.NOT_ENOUGH_YET,
                reason=(
                    "This countdown promises dispatch timing, not a price change, "
                    "and delivery estimates were not recorded on both scans."
                ),
            )
        if request.delivery_eta_days > previous.delivery_eta_days:
            return TimerResult(
                verdict=Verdict.CONSISTENT,
                reason=(
                    "The dispatch cutoff passed and the delivery estimate moved from "
                    f"{previous.delivery_eta_days} to {request.delivery_eta_days} days."
                ),
            )
        if request.delivery_eta_days == previous.delivery_eta_days:
            return TimerResult(
                verdict=Verdict.CONTRADICTED,
                reason=(
                    "The dispatch cutoff passed but the delivery estimate stayed at "
                    f"{request.delivery_eta_days} days."
                ),
            )
        return TimerResult(
            verdict=Verdict.NOT_ENOUGH_YET,
            reason=(
                "The dispatch cutoff passed and the delivery estimate changed from "
                f"{previous.delivery_eta_days} to {request.delivery_eta_days} days, "
                "so the cutoff could not be verified."
            ),
        )
    if claim_type is ClaimType.FREE_DELIVERY:
        prev_fee = previous.shipping_fee.strip() if previous.shipping_fee else None
        curr_fee = request.shipping_fee.strip() if request.shipping_fee else None
        if not prev_fee or not curr_fee:
            return TimerResult(
                verdict=Verdict.NOT_ENOUGH_YET,
                reason=(
                    "This countdown promises free delivery, not a product price change, "
                    "and shipping fees were not recorded on both scans."
                ),
            )
        prev_cur = previous.currency or _currency_of(prev_fee)
        curr_cur = request.currency or _currency_of(curr_fee)
        if prev_cur and curr_cur and prev_cur.upper() != curr_cur.upper():
            return TimerResult(
                verdict=Verdict.NOT_ENOUGH_YET,
                reason=f"The currency changed from {prev_cur} to {curr_cur}, so the shipping fees cannot be compared.",
            )
        if _same_price(curr_fee, prev_fee):
            return TimerResult(
                verdict=Verdict.CONTRADICTED,
                reason=f"The free-delivery countdown ended but the shipping fee is still {curr_fee}.",
            )
        return TimerResult(
            verdict=Verdict.CONSISTENT,
            reason=f"The free-delivery countdown ended and the shipping fee changed from {prev_fee} to {curr_fee}.",
        )
    return TimerResult(
        verdict=Verdict.NOT_ENOUGH_YET,
        reason=_NON_PRICE_ABSTAIN_REASONS[claim_type],
    )


def timer_verdict(request: AnalyzeRequest) -> TimerResult:
    previous = request.previous
    if previous is None or not previous.time_ms:
        return TimerResult(
            verdict=Verdict.NOT_ENOUGH_YET,
            reason="First scan on this page. Scan again after a reload to check the deadline.",
        )
    if not previous.timer_seconds:
        return TimerResult(verdict=Verdict.NOT_ENOUGH_YET, reason="No running countdown was recorded.")
    if request.tab_hidden or previous.tab_hidden:
        return TimerResult(
            verdict=Verdict.NOT_ENOUGH_YET,
            reason="The tab was hidden during one of the scans, so the countdown could not be verified.",
        )
    claim_type = request.claim_type or previous.claim_type or ClaimType.PRICE_PROMOTION
    if request.time_ms is None:
        return TimerResult(
            verdict=Verdict.NOT_ENOUGH_YET,
            reason="The page time or the price could not be read, so the deadline cannot be checked.",
        )
    if claim_type is ClaimType.PRICE_PROMOTION:
        if request.price is None:
            return TimerResult(
                verdict=Verdict.NOT_ENOUGH_YET,
                reason="The page time or the price could not be read, so the deadline cannot be checked.",
            )
        if previous.price is None:
            return TimerResult(
                verdict=Verdict.NOT_ENOUGH_YET,
                reason="The price could not be read on the last scan, so the deadline cannot be checked.",
            )
    if request.time_ms < previous.time_ms:
        return TimerResult(
            verdict=Verdict.NOT_ENOUGH_YET,
            reason="The clock went backwards between scans, so the deadline cannot be compared.",
        )
    if claim_type is ClaimType.PRICE_PROMOTION:
        prev_cur = previous.currency or _currency_of(previous.price)
        curr_cur = request.currency or _currency_of(request.price)
        if prev_cur and curr_cur and prev_cur.upper() != curr_cur.upper():
            return TimerResult(
                verdict=Verdict.NOT_ENOUGH_YET,
                reason=f"The currency changed from {prev_cur} to {curr_cur}, so the prices cannot be compared.",
            )

    grace_seconds = EXPIRY_GRACE_SECONDS if request.grace_seconds is None else request.grace_seconds
    previous_end = _end_ms(previous.time_ms, previous.timer_seconds)
    if request.time_ms >= previous_end + grace_seconds * 1000:
        # The deadline seen on the last scan has passed beyond the grace buffer.
        return _post_expiry_verdict(request, previous, claim_type)
    if request.time_ms >= previous_end - TOLERANCE_SECONDS * 1000:
        # Inside the pre-expiry / post-expiry grace buffer: too early to contradict.
        if claim_type is ClaimType.PRICE_PROMOTION:
            if not _same_price(request.price, previous.price):
                return TimerResult(
                    verdict=Verdict.CONSISTENT,
                    reason=f"The countdown ended and the price changed from {previous.price} to {request.price}.",
                )
            restarted = (request.timer_seconds or 0) > grace_seconds + TOLERANCE_SECONDS
            if request.time_ms >= previous_end and not restarted:
                return TimerResult(
                    verdict=Verdict.NOT_ENOUGH_YET,
                    reason="The countdown has only just ended. Scan again in a moment to see whether the price changes.",
                )
        elif claim_type is ClaimType.SAME_DAY_DISPATCH:
            if (
                previous.delivery_eta_days is not None
                and request.delivery_eta_days is not None
                and request.delivery_eta_days > previous.delivery_eta_days
            ):
                return TimerResult(
                    verdict=Verdict.CONSISTENT,
                    reason=(
                        "The dispatch cutoff passed and the delivery estimate moved from "
                        f"{previous.delivery_eta_days} to {request.delivery_eta_days} days."
                    ),
                )
            return TimerResult(
                verdict=Verdict.NOT_ENOUGH_YET,
                reason="The dispatch cutoff is at or just past expiry. Scan again in a moment to see whether the delivery estimate changes.",
            )
        elif claim_type is ClaimType.FREE_DELIVERY:
            prev_fee = previous.shipping_fee.strip() if previous.shipping_fee else None
            curr_fee = request.shipping_fee.strip() if request.shipping_fee else None
            if prev_fee and curr_fee and not _same_price(curr_fee, prev_fee):
                prev_cur = previous.currency or _currency_of(prev_fee)
                curr_cur = request.currency or _currency_of(curr_fee)
                if not (prev_cur and curr_cur and prev_cur.upper() != curr_cur.upper()):
                    return TimerResult(
                        verdict=Verdict.CONSISTENT,
                        reason=(
                            "The free-delivery countdown ended and the shipping fee changed from "
                            f"{prev_fee} to {curr_fee}."
                        ),
                    )
            return TimerResult(
                verdict=Verdict.NOT_ENOUGH_YET,
                reason="The free-delivery countdown is at or just past expiry. Scan again in a moment to see whether the shipping fee changes.",
            )
        else:
            return TimerResult(
                verdict=Verdict.NOT_ENOUGH_YET,
                reason=_NON_PRICE_ABSTAIN_REASONS[claim_type],
            )

    moved_ms = _end_ms(request.time_ms, request.timer_seconds) - previous_end
    if abs(moved_ms) <= TOLERANCE_SECONDS * 1000:
        return TimerResult(verdict=Verdict.CONSISTENT)
    direction = "later" if moved_ms > 0 else "earlier"
    if claim_type is ClaimType.OTHER_OR_AMBIGUOUS:
        return TimerResult(
            verdict=Verdict.NOT_ENOUGH_YET,
            reason=(
                f"The countdown shifted {_duration(abs(moved_ms) // 1000)} {direction}, "
                "but it did not state what changes when it ends, so it could not be verified."
            ),
        )
    subject = _SHIFT_SUBJECT[claim_type]
    return TimerResult(
        verdict=Verdict.SUSPICIOUS,
        reason=f"{subject} moved {_duration(abs(moved_ms) // 1000)} {direction} since the last scan.",
    )
