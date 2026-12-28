"""Every row of the plan's timer table, the tolerance, expired timers and the two demo sales."""

from __future__ import annotations

import pytest

from backend.schemas import AnalyzeRequest, PageType, PreviousScan, Verdict
from backend.timer import EXPIRY_GRACE_SECONDS, TOLERANCE_SECONDS, timer_verdict

T0 = 1_798_435_800_000  # ms; any epoch-like page time
MINUTE = 60_000
FIRST_SCAN = PreviousScan(time_ms=T0, timer_seconds=900, price="₹499")


def _sale(**fields) -> AnalyzeRequest:
    return AnalyzeRequest(page_type=PageType.SALE, **fields)


def _verdict(**fields) -> tuple[str, str]:
    result = timer_verdict(_sale(**fields))
    return result.verdict.value, result.reason


@pytest.mark.parametrize(
    ("fields", "verdict", "reason_part"),
    [
        # | First scan | not enough yet |
        (dict(time_ms=T0, timer_seconds=900, price="₹499", previous=None), "not_enough_yet", "First scan"),
        # | Same end time after a reload | consistent |
        (dict(time_ms=T0 + 6 * MINUTE, timer_seconds=540, price="₹499", previous=FIRST_SCAN), "consistent", ""),
        # | End time moved later | suspicious |
        (dict(time_ms=T0 + 6 * MINUTE, timer_seconds=900, price="₹499", previous=FIRST_SCAN), "suspicious", "6 min later"),
        # | Past the first end time (+grace), same price still there | contradicted |
        (dict(time_ms=T0 + 15 * MINUTE + 20_000, timer_seconds=0, price="₹499", previous=FIRST_SCAN), "contradicted", "still ₹499"),
        # | Past the first end time (+grace), price went up | consistent |
        (dict(time_ms=T0 + 15 * MINUTE + 20_000, timer_seconds=0, price="₹699", previous=FIRST_SCAN), "consistent", "₹499 to ₹699"),
    ],
    ids=["first-scan", "same-end-after-reload", "end-moved-later", "past-end-same-price", "past-end-price-up"],
)
def test_plan_table(fields, verdict, reason_part) -> None:
    got_verdict, reason = _verdict(**fields)
    assert got_verdict == verdict
    assert reason_part in reason


def test_few_seconds_of_drift_still_count_as_the_same_deadline() -> None:
    within = dict(previous=FIRST_SCAN, price="₹499")
    assert _verdict(time_ms=T0 + 360_000, timer_seconds=540 + TOLERANCE_SECONDS, **within)[0] == "consistent"
    assert _verdict(time_ms=T0 + 360_000, timer_seconds=540 + TOLERANCE_SECONDS + 1, **within)[0] == "suspicious"
    # Inside the pre-expiry / post-expiry grace buffer: too early to contradict.
    assert _verdict(time_ms=T0 + 900_000 - TOLERANCE_SECONDS * 1000, timer_seconds=5, **within)[0] == "consistent"
    assert _verdict(time_ms=T0 + 900_000 + (EXPIRY_GRACE_SECONDS - 1) * 1000, timer_seconds=0, **within)[0] == "not_enough_yet"
    # A clock that starts again right at zero has moved its deadline.
    assert _verdict(time_ms=T0 + 900_000 + 3_000, timer_seconds=897, **within)[0] == "suspicious"
    assert _verdict(time_ms=T0 + 900_000 - 3_000, timer_seconds=900, **within)[0] == "suspicious"
    assert _verdict(time_ms=T0 + 900_000 + EXPIRY_GRACE_SECONDS * 1000, timer_seconds=0, **within)[0] == "contradicted"
    assert _verdict(time_ms=T0 + 900_000 - (TOLERANCE_SECONDS + 1) * 1000, timer_seconds=6, **within)[0] == "consistent"


def test_end_time_moved_earlier_is_suspicious() -> None:
    verdict, reason = _verdict(time_ms=T0 + 60_000, timer_seconds=600, price="₹499", previous=FIRST_SCAN)
    assert verdict == "suspicious"
    assert "4 min earlier" in reason


def test_expired_timer() -> None:
    # A countdown that hit zero before the deadline it promised: the end moved earlier.
    verdict, reason = _verdict(time_ms=T0 + 60_000, timer_seconds=None, price="₹499", previous=FIRST_SCAN)
    assert (verdict, reason) == ("suspicious", "The end of the sale moved 14 min earlier since the last scan.")
    # Once the promised end time + grace has passed, a zero or missing timer means "ended".
    assert _verdict(time_ms=T0 + 900_000 + EXPIRY_GRACE_SECONDS * 1000, timer_seconds=0, price="₹699", previous=FIRST_SCAN)[0] == "consistent"
    assert _verdict(time_ms=T0 + 900_000 + EXPIRY_GRACE_SECONDS * 1000, timer_seconds=None, price="₹499", previous=FIRST_SCAN)[0] == "contradicted"
    # The previous scan may itself have seen an expired timer; its end time is then its scan time.
    later = PreviousScan(time_ms=T0 + 900_000, timer_seconds=0, price="₹499")
    assert _verdict(time_ms=T0 + 1_000_000, timer_seconds=0, price="₹499", previous=later)[0] == "contradicted"


def test_zero_filled_previous_counts_as_a_first_scan() -> None:
    zero = PreviousScan(time_ms=0, timer_seconds=0, price="₹499")
    verdict, reason = _verdict(time_ms=T0, timer_seconds=900, price="₹499", previous=zero)
    assert (verdict, reason) == ("not_enough_yet", "First scan on this page. Scan again after a reload to check the deadline.")


def test_unreadable_price_or_time_is_not_enough_yet() -> None:
    assert _verdict(time_ms=T0 + 60_000, timer_seconds=840, price=None, previous=FIRST_SCAN)[0] == "not_enough_yet"
    assert _verdict(time_ms=None, timer_seconds=840, price="₹499", previous=FIRST_SCAN)[0] == "not_enough_yet"
    unreadable_before = PreviousScan(time_ms=T0, timer_seconds=900, price=None)
    assert _verdict(time_ms=T0 + 60_000, timer_seconds=840, price="₹499", previous=unreadable_before)[0] == "not_enough_yet"


def test_hidden_tab_backwards_clock_and_currency_change_abstain() -> None:
    assert _verdict(time_ms=T0 + 60_000, timer_seconds=840, price="₹499", previous=FIRST_SCAN, tab_hidden=True)[0] == "not_enough_yet"
    hidden_prev = PreviousScan(time_ms=T0, timer_seconds=900, price="₹499", tab_hidden=True)
    assert _verdict(time_ms=T0 + 60_000, timer_seconds=840, price="₹499", previous=hidden_prev)[0] == "not_enough_yet"
    assert _verdict(time_ms=T0 - 5_000, timer_seconds=905, price="₹499", previous=FIRST_SCAN)[0] == "not_enough_yet"
    assert _verdict(time_ms=T0 + 60_000, timer_seconds=840, price="USD 499", previous=FIRST_SCAN)[0] == "not_enough_yet"
    assert _verdict(time_ms=T0 + 900_000 + 20_000, timer_seconds=0, price="₹499", previous=FIRST_SCAN, grace_seconds=60)[0] == "not_enough_yet"
    assert _verdict(time_ms=T0 + 900_000 + 65_000, timer_seconds=0, price="₹499", previous=FIRST_SCAN, grace_seconds=60)[0] == "contradicted"


class _SalePage:
    """The two demo sales from the plan: A keeps its deadline, B restarts at 15:00 on every reload."""

    def __init__(self, restarts_on_reload: bool) -> None:
        self.restarts = restarts_on_reload
        self.now = T0
        self.deadline = T0 + 900_000

    def skip(self, ms: int) -> None:
        self.now += ms

    def reload(self) -> None:
        if self.restarts:
            self.deadline = self.now + 900_000

    def scan(self, previous: PreviousScan | None) -> tuple[AnalyzeRequest, PreviousScan]:
        remaining = max(0, (self.deadline - self.now) // 1000)
        price = "₹699" if (not self.restarts and self.now >= self.deadline) else "₹499"
        request = _sale(time_ms=self.now, timer_seconds=remaining or None, price=price, previous=previous)
        return request, PreviousScan(time_ms=self.now, timer_seconds=remaining, price=price)


@pytest.mark.parametrize(
    ("restarts", "after_reload", "after_the_end"),
    [(False, "consistent", "consistent"), (True, "suspicious", "contradicted")],
    ids=["sale-a", "sale-b"],
)
def test_scan_skip_reload_scan_then_skip_past_the_end(restarts, after_reload, after_the_end) -> None:
    page = _SalePage(restarts)
    request, previous = page.scan(None)
    assert timer_verdict(request).verdict is Verdict.NOT_ENOUGH_YET

    page.skip(6 * MINUTE)
    page.reload()
    request, previous = page.scan(previous)
    assert timer_verdict(request).verdict.value == after_reload

    # Matches demo/sale.js "Skip past the end", which lands +20 s past the deadline.
    page.skip(900_000 + 20_000)
    request, _ = page.scan(previous)
    assert timer_verdict(request).verdict.value == after_the_end


def test_non_timer_product_page_never_false_contradicts() -> None:
    no_timer_prev = PreviousScan(time_ms=T0, timer_seconds=0, has_timer=False, price="₹499")
    verdict, reason = _verdict(time_ms=T0 + 300_000, timer_seconds=0, has_timer=False, price="₹499", previous=no_timer_prev)
    assert verdict == "not_enough_yet"
    assert "No countdown timer was observed" in reason

    none_timer_prev = PreviousScan(time_ms=T0, timer_seconds=None, price="₹499")
    verdict2, reason2 = _verdict(time_ms=T0 + 300_000, timer_seconds=None, price="₹499", previous=none_timer_prev)
    assert verdict2 == "not_enough_yet"
    assert "No countdown timer was observed" in reason2

    # Explicit has_timer=True with an already-expired 0 s countdown still compares cleanly.
    expired_prev = PreviousScan(time_ms=T0, timer_seconds=0, has_timer=True, price="₹499")
    assert _verdict(time_ms=T0 + 60_000, timer_seconds=0, has_timer=True, price="₹499", previous=expired_prev)[0] == "contradicted"


@pytest.mark.parametrize("current_price", ["₹499.00", "Rs. 499", "INR 499", "₹499.0"])
def test_same_price_treats_equivalent_rupee_formats_as_unchanged(current_price: str) -> None:
    verdict, _ = _verdict(
        time_ms=T0 + 15 * MINUTE + 20_000,
        timer_seconds=0,
        price=current_price,
        previous=FIRST_SCAN,
    )
    assert verdict == "contradicted"


def test_same_price_falls_back_to_normalised_strings_for_non_inr() -> None:
    usd_prev = PreviousScan(time_ms=T0, timer_seconds=900, price="$10")
    assert _verdict(time_ms=T0 + 15 * MINUTE + 20_000, timer_seconds=0, price="  $10 ", previous=usd_prev)[0] == "contradicted"
    assert _verdict(time_ms=T0 + 15 * MINUTE + 20_000, timer_seconds=0, price="$15", previous=usd_prev)[0] == "consistent"


def test_price_drop_after_deadline_is_suspicious_not_consistent() -> None:
    verdict, reason = _verdict(
        time_ms=T0 + 15 * MINUTE + 20_000,
        timer_seconds=0,
        price="₹399",
        previous=FIRST_SCAN,
    )
    assert verdict == "suspicious"
    assert reason == "The countdown ended and the price dropped from ₹499 to ₹399 instead of going up."

    # Also applies inside the grace window when the price drops instead of rising.
    grace_verdict, grace_reason = _verdict(
        time_ms=T0 + 15 * MINUTE + 5_000,
        timer_seconds=0,
        price="₹399",
        previous=FIRST_SCAN,
    )
    assert grace_verdict == "suspicious"
    assert "price dropped from ₹499 to ₹399" in grace_reason
