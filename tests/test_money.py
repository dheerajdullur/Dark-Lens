"""Money in whole paise: the plan's example before and after unticking, mismatches, odd amounts."""

from __future__ import annotations

import pytest

from backend.money import check_money, format_paise, parse_amount
from backend.schemas import Control, Line, MoneyStatus

PLAN = Line(control_id="c1", label="Annual plan", amount="₹999", period="yearly")
FEE = Line(control_id="c2", label="Processing fee", amount="₹49", period="once")
PROTECTION = Line(control_id="c3", label="Protection plan", amount="₹399", period="yearly", optional=True)


def _checkout_controls(protection_checked: bool) -> list[Control]:
    return [
        Control(id="c1", text="Annual plan ₹999/year"),
        Control(id="c2", text="Processing fee ₹49", font_px=8, contrast=2.4),
        Control(id="c3", kind="checkbox", text="Protection plan ₹399/year", checked=protection_checked),
        Control(id="c4", kind="link", text="Pay ₹1,447"),
    ]


def _amounts(money) -> tuple[str | None, str | None, str | None, str | None]:
    return money.today, money.without_extras, money.next_year, money.next_year_without_extras


def test_plan_example_with_the_add_on_ticked() -> None:
    money = check_money([PLAN, FEE, PROTECTION], _checkout_controls(True), "₹1,447")
    assert money.status is MoneyStatus.VERIFIED
    assert money.reason == ""
    assert _amounts(money) == ("₹1,447", "₹1,048", "₹1,398", "₹999")
    assert (
        money.first_year,
        money.first_year_without_extras,
        money.ongoing_annual,
        money.ongoing_annual_without_extras,
    ) == ("₹1,398", "₹999", "₹1,398", "₹999")


def test_plan_example_after_unticking_the_add_on() -> None:
    money = check_money([PLAN, FEE, PROTECTION], _checkout_controls(False), "₹1,048")
    assert money.status is MoneyStatus.VERIFIED
    assert _amounts(money) == ("₹1,048", "₹1,048", "₹999", "₹999")


def test_lines_that_do_not_match_the_total_are_uncertain_with_a_reason() -> None:
    money = check_money([PLAN, FEE, PROTECTION], _checkout_controls(True), "₹1,299")
    assert money.status is MoneyStatus.UNCERTAIN
    assert money.reason == "The lines add up to ₹1,447 but the page shows ₹1,299."
    assert _amounts(money) == (None, None, None, None)
    assert (
        money.first_year,
        money.first_year_without_extras,
        money.ongoing_annual,
        money.ongoing_annual_without_extras,
    ) == (None, None, None, None)


@pytest.mark.parametrize(
    ("lines", "total", "reason"),
    [
        ([PLAN, Line(control_id="c2", label="Handling", amount="₹TBC", period="once")], "₹999", 'Could not read the amount "₹TBC" on the line "Handling".'),
        ([], "₹999", "No price lines were found on the page."),
        ([PLAN], None, "The total shown by the page could not be read."),
        ([PLAN], "1,499+", "The total shown by the page could not be read."),
    ],
)
def test_unreadable_pages_are_uncertain_with_a_reason(lines, total, reason) -> None:
    money = check_money(lines, [], total)
    assert money.status is MoneyStatus.UNCERTAIN
    assert money.reason == reason
    assert _amounts(money) == (None, None, None, None)


def test_optional_line_without_a_control_is_counted_as_shown() -> None:
    # Nothing on the page says the line is unticked, so the page's own total decides.
    shown = check_money([PLAN, PROTECTION], [], "₹1,398")
    assert shown.status is MoneyStatus.VERIFIED
    assert _amounts(shown) == ("₹1,398", "₹999", "₹1,398", "₹999")


def test_monthly_lines_count_twelve_times_next_year() -> None:
    lines = [Line(control_id="m", label="Pro membership", amount="₹199", period="monthly", optional=True)]
    money = check_money(lines, [Control(id="m", kind="checkbox", text="Pro membership", checked=True)], "₹199")
    assert _amounts(money) == ("₹199", "₹0", "₹2,388", "₹0")


def test_once_lines_add_nothing_to_next_year() -> None:
    money = check_money([FEE], [], "₹49")
    assert _amounts(money) == ("₹49", "₹49", None, None)
    assert (
        money.first_year,
        money.first_year_without_extras,
        money.ongoing_annual,
        money.ongoing_annual_without_extras,
    ) == (None, None, None, None)


def test_mixed_once_and_optional_recurring_sets_next_year_only_when_counted() -> None:
    ticked = check_money([FEE, PROTECTION], [Control(id="c3", kind="checkbox", text="Cover", checked=True)], "₹448")
    assert ticked.status is MoneyStatus.VERIFIED
    assert _amounts(ticked) == ("₹448", "₹49", "₹399", "₹0")

    unticked = check_money([FEE, PROTECTION], [Control(id="c3", kind="checkbox", text="Cover", checked=False)], "₹49")
    assert unticked.status is MoneyStatus.VERIFIED
    assert _amounts(unticked) == ("₹49", "₹49", None, None)


def test_optional_discounts_and_large_coupons_never_emit_negative_without_extras() -> None:
    item = Line(control_id="i1", label="Item", amount="₹100", period="once")
    opt_discount = Line(control_id="d1", label="Optional member rebate", amount="-₹50", period="once", optional=True)
    money = check_money([item, opt_discount], [], "₹50")
    assert money.status is MoneyStatus.VERIFIED
    assert _amounts(money) == ("₹50", "₹50", None, None)

    big_coupon = Line(control_id="d2", label="Promo voucher", amount="-₹150", period="once", optional=False)
    opt_addon = Line(control_id="a1", label="Gift box", amount="₹200", period="once", optional=True)
    clamped = check_money([item, big_coupon, opt_addon], [], "₹150")
    assert clamped.status is MoneyStatus.VERIFIED
    assert _amounts(clamped) == ("₹150", "₹0", None, None)


@pytest.mark.parametrize(
    ("text", "paise"),
    [
        ("₹1,447", 144700),
        ("₹ 49", 4900),
        ("+₹399", 39900),
        ("Rs. 1,048", 104800),
        ("INR 999", 99900),
        ("₹1,25,000.50", 12500050),
        ("1447", 144700),
        ("₹0", 0),
        ("₹TBC", None),
        ("₹1,499+", None),
        ("₹999.999", None),
        ("₹1,23", None),
        ("-₹49", -4900),
        ("−₹51", -5100),
        ("(₹100)", -10000),
        ("", None),
        (None, None),
    ],
)
def test_amounts_parse_to_whole_paise_or_nothing(text, paise) -> None:
    assert parse_amount(text) == paise


def test_negative_discount_line_reconciles_cleanly() -> None:
    discount = Line(control_id="d1", label="Coupon discount", amount="-₹51", period="once")
    money = check_money([PLAN, FEE, PROTECTION, discount], _checkout_controls(True), "₹1,396")
    assert money.status is MoneyStatus.VERIFIED
    assert _amounts(money) == ("₹1,396", "₹997", "₹1,398", "₹999")


def test_negative_displayed_total_is_uncertain() -> None:
    money = check_money([Line(control_id="d1", label="Discount", amount="-₹49", period="once")], [], "-₹49")
    assert money.status is MoneyStatus.UNCERTAIN


def test_intro_rate_avoids_13_month_double_count() -> None:
    ott = Line(
        control_id="s1",
        label="OTT Pro",
        amount="₹799",
        period="monthly",
        intro_amount="₹99",
        intro_months=1,
    )
    money = check_money([ott], [], "₹99")
    assert money.status is MoneyStatus.VERIFIED
    assert _amounts(money) == ("₹99", "₹99", "₹8,888", "₹8,888")
    assert money.first_year == "₹8,888"
    assert money.first_year_without_extras == "₹8,888"
    assert money.ongoing_annual == "₹9,588"
    assert money.ongoing_annual_without_extras == "₹9,588"

    spotify = Line(
        control_id="s2",
        label="Music Plan",
        amount="₹139",
        period="monthly",
        intro_amount="₹99",
        intro_months=3,
        intro_is_total=True,
    )
    money2 = check_money([spotify], [], "₹99")
    assert money2.status is MoneyStatus.VERIFIED
    assert _amounts(money2) == ("₹99", "₹99", "₹1,350", "₹1,350")
    assert money2.first_year == "₹1,350"
    assert money2.first_year_without_extras == "₹1,350"
    assert money2.ongoing_annual == "₹1,668"
    assert money2.ongoing_annual_without_extras == "₹1,668"


def test_optional_intro_rate_addon_separates_first_year_and_ongoing_annual() -> None:
    addon = Line(
        control_id="a1",
        label="Cloud Backup",
        amount="₹199",
        period="monthly",
        optional=True,
        intro_amount="₹49",
        intro_months=2,
    )
    ticked = check_money(
        [PLAN, addon],
        [Control(id="a1", kind="checkbox", text="Cloud Backup ₹49/mo for 2 mo then ₹199/mo", checked=True)],
        "₹1,048",
    )
    assert ticked.status is MoneyStatus.VERIFIED
    assert _amounts(ticked) == ("₹1,048", "₹999", "₹3,087", "₹999")
    assert ticked.first_year == "₹3,087"
    assert ticked.first_year_without_extras == "₹999"
    assert ticked.ongoing_annual == "₹3,387"
    assert ticked.ongoing_annual_without_extras == "₹999"

    unticked = check_money(
        [PLAN, addon],
        [Control(id="a1", kind="checkbox", text="Cloud Backup ₹49/mo for 2 mo then ₹199/mo", checked=False)],
        "₹999",
    )
    assert unticked.status is MoneyStatus.VERIFIED
    assert _amounts(unticked) == ("₹999", "₹999", "₹999", "₹999")
    assert unticked.first_year == "₹999"
    assert unticked.first_year_without_extras == "₹999"
    assert unticked.ongoing_annual == "₹999"
    assert unticked.ongoing_annual_without_extras == "₹999"

    one_time_base = Line(control_id="i1", label="Router", amount="₹500", period="once")
    with_opt_recurring = check_money(
        [one_time_base, addon],
        [Control(id="a1", kind="checkbox", text="Cloud Backup", checked=True)],
        "₹549",
    )
    assert with_opt_recurring.status is MoneyStatus.VERIFIED
    assert _amounts(with_opt_recurring) == ("₹549", "₹500", "₹2,088", "₹0")
    assert with_opt_recurring.first_year == "₹2,088"
    assert with_opt_recurring.first_year_without_extras == "₹0"
    assert with_opt_recurring.ongoing_annual == "₹2,388"
    assert with_opt_recurring.ongoing_annual_without_extras == "₹0"

    without_opt_recurring = check_money(
        [one_time_base, addon],
        [Control(id="a1", kind="checkbox", text="Cloud Backup", checked=False)],
        "₹500",
    )
    assert without_opt_recurring.status is MoneyStatus.VERIFIED
    assert _amounts(without_opt_recurring) == ("₹500", "₹500", None, None)
    assert (
        without_opt_recurring.first_year,
        without_opt_recurring.first_year_without_extras,
        without_opt_recurring.ongoing_annual,
        without_opt_recurring.ongoing_annual_without_extras,
    ) == (None, None, None, None)


@pytest.mark.parametrize(
    ("paise", "text"),
    [(104800, "₹1,048"), (144700, "₹1,447"), (12500050, "₹1,25,000.50"), (0, "₹0"), (4905, "₹49.05")],
)
def test_paise_format_with_indian_grouping(paise, text) -> None:
    assert format_paise(paise) == text
