"""Every row of the plan's timer table, the tolerance, expired timers and the two demo sales."""

from __future__ import annotations

import pytest

from backend.schemas import AnalyzeRequest, ClaimType, PageType, PreviousScan, Verdict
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
    # A previous zero is not evidence of a running timer.
    later = PreviousScan(time_ms=T0 + 900_000, timer_seconds=0, price="₹499")
    assert _verdict(time_ms=T0 + 1_000_000, timer_seconds=0, price="₹499", previous=later)[0] == "not_enough_yet"


def test_formatting_is_not_a_price_change() -> None:
    verdict, _ = _verdict(time_ms=T0 + 930_000, timer_seconds=0, price="INR 499.00", previous=FIRST_SCAN)
    assert verdict == "contradicted"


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


def test_same_day_dispatch_checks_delivery_eta_not_product_price() -> None:
    after_expiry = T0 + 15 * MINUTE + 20_000
    prev = PreviousScan(
        time_ms=T0,
        timer_seconds=900,
        price="₹499",
        claim_type=ClaimType.SAME_DAY_DISPATCH,
        delivery_eta_days=1,
    )

    # Delivery estimate shifted later even though product price stayed identical -> consistent.
    verdict, reason = _verdict(
        time_ms=after_expiry,
        timer_seconds=0,
        price="₹499",
        claim_type=ClaimType.SAME_DAY_DISPATCH,
        delivery_eta_days=2,
        previous=prev,
    )
    assert verdict == "consistent"
    assert reason == "The dispatch cutoff passed and the delivery estimate moved from 1 to 2 days."

    # Delivery estimate stayed flat after cutoff -> contradicted (and inherits claim_type from previous).
    verdict, reason = _verdict(
        time_ms=after_expiry,
        timer_seconds=0,
        price="₹499",
        delivery_eta_days=1,
        previous=prev,
    )
    assert verdict == "contradicted"
    assert reason == "The dispatch cutoff passed but the delivery estimate stayed at 1 days."

    # Missing delivery ETA on current or previous scan -> abstains instead of contradicting on unchanged price.
    verdict, reason = _verdict(
        time_ms=after_expiry,
        timer_seconds=0,
        price="₹499",
        claim_type=ClaimType.SAME_DAY_DISPATCH,
        delivery_eta_days=None,
        previous=prev,
    )
    assert verdict == "not_enough_yet"
    assert reason == (
        "This countdown promises dispatch timing, not a price change, "
        "and delivery estimates were not recorded on both scans."
    )

    prev_no_eta = PreviousScan(time_ms=T0, timer_seconds=900, price="₹499", claim_type=ClaimType.SAME_DAY_DISPATCH)
    verdict, reason = _verdict(
        time_ms=after_expiry,
        timer_seconds=0,
        price="₹499",
        claim_type=ClaimType.SAME_DAY_DISPATCH,
        delivery_eta_days=2,
        previous=prev_no_eta,
    )
    assert verdict == "not_enough_yet"
    assert "not a price change" in reason

    # Works even when product price is omitted on a dispatch-only scan.
    prev_no_price = PreviousScan(
        time_ms=T0,
        timer_seconds=900,
        price=None,
        claim_type=ClaimType.SAME_DAY_DISPATCH,
        delivery_eta_days=1,
    )
    verdict, _ = _verdict(
        time_ms=after_expiry,
        timer_seconds=0,
        price=None,
        claim_type=ClaimType.SAME_DAY_DISPATCH,
        delivery_eta_days=2,
        previous=prev_no_price,
    )
    assert verdict == "consistent"


def test_free_delivery_checks_shipping_fee_not_product_price() -> None:
    after_expiry = T0 + 15 * MINUTE + 20_000
    prev_free = PreviousScan(
        time_ms=T0,
        timer_seconds=900,
        price="₹499",
        claim_type=ClaimType.FREE_DELIVERY,
        shipping_fee="₹0",
    )

    # Shipping fee rose even though product price stayed identical -> consistent.
    verdict, reason = _verdict(
        time_ms=after_expiry,
        timer_seconds=0,
        price="₹499",
        claim_type=ClaimType.FREE_DELIVERY,
        shipping_fee="₹49",
        previous=prev_free,
    )
    assert verdict == "consistent"
    assert "₹0 to ₹49" in reason

    # Shipping fee stayed effectively unchanged ("INR 0.00" == "₹0") -> contradicted.
    verdict, reason = _verdict(
        time_ms=after_expiry,
        timer_seconds=0,
        price="₹499",
        claim_type=ClaimType.FREE_DELIVERY,
        shipping_fee="INR 0.00",
        previous=prev_free,
    )
    assert verdict == "contradicted"
    assert "shipping fee" in reason

    # Text shipping fees ("Free" -> "₹49" consistent; "Free" -> "free" contradicted).
    prev_text_free = PreviousScan(
        time_ms=T0,
        timer_seconds=900,
        price="₹499",
        claim_type=ClaimType.FREE_DELIVERY,
        shipping_fee="Free",
    )
    assert (
        _verdict(
            time_ms=after_expiry,
            timer_seconds=0,
            price="₹499",
            claim_type=ClaimType.FREE_DELIVERY,
            shipping_fee="₹49",
            previous=prev_text_free,
        )[0]
        == "consistent"
    )
    assert (
        _verdict(
            time_ms=after_expiry,
            timer_seconds=0,
            price="₹499",
            claim_type=ClaimType.FREE_DELIVERY,
            shipping_fee="free",
            previous=prev_text_free,
        )[0]
        == "contradicted"
    )

    # Missing shipping fee on either scan -> abstains instead of contradicting on unchanged product price.
    verdict, reason = _verdict(
        time_ms=after_expiry,
        timer_seconds=0,
        price="₹499",
        claim_type=ClaimType.FREE_DELIVERY,
        shipping_fee=None,
        previous=prev_free,
    )
    assert verdict == "not_enough_yet"
    assert "shipping fees were not recorded on both scans" in reason

    prev_no_fee = PreviousScan(time_ms=T0, timer_seconds=900, price="₹499", claim_type=ClaimType.FREE_DELIVERY)
    verdict, reason = _verdict(
        time_ms=after_expiry,
        timer_seconds=0,
        price="₹499",
        claim_type=ClaimType.FREE_DELIVERY,
        shipping_fee="₹49",
        previous=prev_no_fee,
    )
    assert verdict == "not_enough_yet"
    assert "shipping fees were not recorded on both scans" in reason


@pytest.mark.parametrize(
    "claim_type",
    [ClaimType.OTHER_OR_AMBIGUOUS, ClaimType.CART_RESERVATION, ClaimType.COUPON_OR_BUNDLE],
)
def test_non_price_or_ambiguous_claims_abstain_after_expiry(claim_type: ClaimType) -> None:
    after_expiry = T0 + 15 * MINUTE + 20_000
    prev = PreviousScan(time_ms=T0, timer_seconds=900, price="₹499", claim_type=claim_type)
    verdict, reason = _verdict(
        time_ms=after_expiry,
        timer_seconds=0,
        price="₹499",
        claim_type=claim_type,
        previous=prev,
    )
    assert verdict == "not_enough_yet"
    assert "did not" in reason and "product price change" in reason


def test_grace_window_rollover_on_non_price_claims_does_not_flag_suspicious() -> None:
    in_grace = T0 + 15 * MINUTE + 5_000

    # Legitimate dispatch cutoff rolling over to tomorrow's 24 h window during grace buffer.
    prev_dispatch = PreviousScan(
        time_ms=T0,
        timer_seconds=900,
        price="₹499",
        claim_type=ClaimType.SAME_DAY_DISPATCH,
        delivery_eta_days=1,
    )
    verdict, reason = _verdict(
        time_ms=in_grace,
        timer_seconds=86_400,
        price="₹499",
        claim_type=ClaimType.SAME_DAY_DISPATCH,
        delivery_eta_days=1,
        previous=prev_dispatch,
    )
    assert verdict == "not_enough_yet"
    assert "sale" not in reason.casefold()

    # If ETA already updated during the grace window, report consistent immediately.
    verdict, reason = _verdict(
        time_ms=in_grace,
        timer_seconds=86_400,
        price="₹499",
        claim_type=ClaimType.SAME_DAY_DISPATCH,
        delivery_eta_days=2,
        previous=prev_dispatch,
    )
    assert verdict == "consistent"
    assert "1 to 2 days" in reason

    # Free delivery rollover during grace buffer abstains until grace passes, or confirms if fee changed.
    prev_delivery = PreviousScan(
        time_ms=T0,
        timer_seconds=900,
        price="₹499",
        claim_type=ClaimType.FREE_DELIVERY,
        shipping_fee="₹0",
    )
    verdict, _ = _verdict(
        time_ms=in_grace,
        timer_seconds=3600,
        price="₹499",
        claim_type=ClaimType.FREE_DELIVERY,
        shipping_fee="₹0",
        previous=prev_delivery,
    )
    assert verdict == "not_enough_yet"

    verdict, _ = _verdict(
        time_ms=in_grace,
        timer_seconds=3600,
        price="₹499",
        claim_type=ClaimType.FREE_DELIVERY,
        shipping_fee="₹49",
        previous=prev_delivery,
    )
    assert verdict == "consistent"

    # Ambiguous / cart reservation / coupon rollover during grace buffer also abstains.
    for claim_type in (ClaimType.OTHER_OR_AMBIGUOUS, ClaimType.CART_RESERVATION, ClaimType.COUPON_OR_BUNDLE):
        prev_other = PreviousScan(time_ms=T0, timer_seconds=900, price="₹499", claim_type=claim_type)
        verdict, _ = _verdict(
            time_ms=in_grace,
            timer_seconds=900,
            price="₹499",
            claim_type=claim_type,
            previous=prev_other,
        )
        assert verdict == "not_enough_yet"


def test_pre_expiry_shift_respects_claim_type_wording_and_ambiguity() -> None:
    mid_scan = T0 + 6 * MINUTE

    # Ambiguous countdown shifting pre-expiry abstains instead of calling it a sale shift.
    prev_ambiguous = PreviousScan(
        time_ms=T0, timer_seconds=900, price="₹499", claim_type=ClaimType.OTHER_OR_AMBIGUOUS
    )
    verdict, reason = _verdict(
        time_ms=mid_scan,
        timer_seconds=900,
        price="₹499",
        claim_type=ClaimType.OTHER_OR_AMBIGUOUS,
        previous=prev_ambiguous,
    )
    assert verdict == "not_enough_yet"
    assert "did not state what changes" in reason

    # Same-day dispatch pre-expiry shift uses "The stated cutoff", never "The end of the sale".
    prev_dispatch = PreviousScan(
        time_ms=T0,
        timer_seconds=900,
        price="₹499",
        claim_type=ClaimType.SAME_DAY_DISPATCH,
        delivery_eta_days=1,
    )
    verdict, reason = _verdict(
        time_ms=mid_scan,
        timer_seconds=900,
        price="₹499",
        claim_type=ClaimType.SAME_DAY_DISPATCH,
        delivery_eta_days=1,
        previous=prev_dispatch,
    )
    assert verdict == "suspicious"
    assert reason.startswith("The stated cutoff moved ")
    assert "sale" not in reason.casefold()

    # Free delivery pre-expiry shift uses "The stated deadline", never "The end of the sale".
    prev_delivery = PreviousScan(
        time_ms=T0,
        timer_seconds=900,
        price="₹499",
        claim_type=ClaimType.FREE_DELIVERY,
        shipping_fee="₹0",
    )
    verdict, reason = _verdict(
        time_ms=mid_scan,
        timer_seconds=900,
        price="₹499",
        claim_type=ClaimType.FREE_DELIVERY,
        shipping_fee="₹0",
        previous=prev_delivery,
    )
    assert verdict == "suspicious"
    assert reason.startswith("The stated deadline moved ")
    assert "sale" not in reason.casefold()
