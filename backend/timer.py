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
from backend.schemas import AnalyzeRequest, TimerResult, Verdict

TOLERANCE_SECONDS = 5
# Require a short post-expiry buffer before calling a live countdown contradicted.
# demo/sale.js jumps +20 s past the deadline, so both real clocks and the demo stay clean.
EXPIRY_GRACE_SECONDS = 15


def _same_price(a: str | None, b: str | None) -> bool:
    if a is None or b is None:
        return False
    pa, pb = parse_amount(a), parse_amount(b)
    if pa is not None and pb is not None:
        return pa == pb
    return " ".join(a.split()).casefold() == " ".join(b.split()).casefold()


def _post_expiry_change(previous_price: str, current_price: str) -> TimerResult:
    prev_paise = parse_amount(previous_price)
    curr_paise = parse_amount(current_price)
    if prev_paise is not None and curr_paise is not None and curr_paise < prev_paise:
        return TimerResult(
            verdict=Verdict.SUSPICIOUS,
            reason=(
                f"The countdown ended and the price dropped from {previous_price} "
                f"to {current_price} instead of going up."
            ),
        )
    return TimerResult(
        verdict=Verdict.CONSISTENT,
        reason=f"The countdown ended and the price changed from {previous_price} to {current_price}.",
    )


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


def timer_verdict(request: AnalyzeRequest) -> TimerResult:
    previous = request.previous
    if previous is None or not previous.time_ms:
        return TimerResult(
            verdict=Verdict.NOT_ENOUGH_YET,
            reason="First scan on this page. Scan again after a reload to check the deadline.",
        )
    if previous.has_timer is False or (previous.has_timer is None and previous.timer_seconds is None):
        return TimerResult(
            verdict=Verdict.NOT_ENOUGH_YET,
            reason="No countdown timer was observed on the earlier scan, so no deadline can be verified.",
        )
    if request.tab_hidden or previous.tab_hidden:
        return TimerResult(
            verdict=Verdict.NOT_ENOUGH_YET,
            reason="The tab was hidden during one of the scans, so the countdown could not be verified.",
        )
    if request.time_ms is None or request.price is None:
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
    prev_cur = (previous.currency or _currency_of(previous.price))
    curr_cur = (request.currency or _currency_of(request.price))
    if prev_cur and curr_cur and prev_cur.upper() != curr_cur.upper():
        return TimerResult(
            verdict=Verdict.NOT_ENOUGH_YET,
            reason=f"The currency changed from {prev_cur} to {curr_cur}, so the prices cannot be compared.",
        )

    grace_seconds = EXPIRY_GRACE_SECONDS if request.grace_seconds is None else request.grace_seconds
    previous_end = _end_ms(previous.time_ms, previous.timer_seconds)
    if request.time_ms >= previous_end + grace_seconds * 1000:
        # The deadline seen on the last scan has passed beyond the grace buffer.
        if _same_price(request.price, previous.price):
            return TimerResult(
                verdict=Verdict.CONTRADICTED,
                reason=f"The countdown ended but the price is still {request.price}.",
            )
        return _post_expiry_change(previous.price, request.price)
    if request.time_ms >= previous_end - TOLERANCE_SECONDS * 1000:
        # Inside the pre-expiry / post-expiry grace buffer: too early to contradict.
        if not _same_price(request.price, previous.price):
            return _post_expiry_change(previous.price, request.price)
        restarted = (request.timer_seconds or 0) > grace_seconds + TOLERANCE_SECONDS
        if request.time_ms >= previous_end and not restarted:
            return TimerResult(
                verdict=Verdict.NOT_ENOUGH_YET,
                reason="The countdown has only just ended. Scan again in a moment to see whether the price changes.",
            )

    moved_ms = _end_ms(request.time_ms, request.timer_seconds) - previous_end
    if abs(moved_ms) <= TOLERANCE_SECONDS * 1000:
        return TimerResult(verdict=Verdict.CONSISTENT)
    direction = "later" if moved_ms > 0 else "earlier"
    return TimerResult(
        verdict=Verdict.SUSPICIOUS,
        reason=f"The end of the sale moved {_duration(abs(moved_ms) // 1000)} {direction} since the last scan.",
    )
