"""Money check in whole paise. There are no floats in this module.

`check_money` adds up the lines the page shows, leaves out the unticked
optional ones, and compares the sum with the total the page displays. Anything
that does not read cleanly or add up is "uncertain" with a reason; nothing is
guessed.
"""

from __future__ import annotations

import re
from collections.abc import Sequence

from backend.schemas import Control, Line, MoneyResult, MoneyStatus, Period

# ₹ / Rs / Rs. / INR, optional "+", digits with 3-digit or Indian grouping, 0-2 decimals.
_CURRENCY_RE = re.compile(r"^(?:₹|rs\.?|inr)\s*", re.IGNORECASE)
_AMOUNT_RE = re.compile(
    r"^(?P<whole>\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.(?P<frac>\d{1,2}))?$"
)
_PERIODS_PER_YEAR = {Period.ONCE: 0, Period.MONTHLY: 12, Period.YEARLY: 1}


def parse_amount(text: str | None) -> int | None:
    """Rupee text such as "₹1,447", "Rs. 49", "-₹51" or "(₹100)" -> signed paise, or None if unreadable."""
    if text is None:
        return None
    value = text.strip()
    if not value:
        return None
    negative = False
    if value.startswith("(") and value.endswith(")"):
        negative = True
        value = value[1:-1].strip()
    if value.startswith(("-", "−", "–")):
        negative = True
        value = value[1:].strip()
    elif value.startswith("+"):
        value = value[1:].strip()
    match = _AMOUNT_RE.match(_CURRENCY_RE.sub("", value, count=1))
    if match is None:
        return None
    rupees = int(match.group("whole").replace(",", ""))
    paise = rupees * 100 + int((match.group("frac") or "").ljust(2, "0"))
    return -paise if negative else paise


def format_paise(paise: int) -> str:
    """Paise -> "₹1,048" with Indian grouping ("₹1,25,000.50" when the paise are not zero)."""
    sign = "-" if paise < 0 else ""
    rupees, rem = divmod(abs(paise), 100)
    digits = str(rupees)
    last, rest = digits[-3:], digits[:-3]
    groups: list[str] = []
    while len(rest) > 2:
        groups.insert(0, rest[-2:])
        rest = rest[:-2]
    if rest:
        groups.insert(0, rest)
    text = f"{sign}₹{','.join(groups + [last])}"
    return text if rem == 0 else f"{text}.{rem:02d}"


def _is_unticked(line: Line, controls: dict[str, Control]) -> bool:
    control = controls.get(line.control_id) if line.control_id else None
    return line.optional and control is not None and control.checked is False


def check_money(
    lines: Sequence[Line],
    controls: Sequence[Control],
    displayed_total: str | None,
) -> MoneyResult:
    by_id = {control.id: control for control in controls}
    counted: list[tuple[Line, int]] = []
    for line in lines:
        if _is_unticked(line, by_id):
            continue
        paise = parse_amount(line.amount)
        if paise is None:
            return MoneyResult(
                status=MoneyStatus.UNCERTAIN,
                reason=f'Could not read the amount "{line.amount}" on the line "{line.label}".',
            )
        counted.append((line, paise))

    if not counted:
        return MoneyResult(status=MoneyStatus.UNCERTAIN, reason="No price lines were found on the page.")
    total = parse_amount(displayed_total)
    if total is None or total < 0:
        return MoneyResult(
            status=MoneyStatus.UNCERTAIN,
            reason="The total shown by the page could not be read.",
        )

    today = sum(paise for _, paise in counted)
    extras = sum(paise for line, paise in counted if line.optional)
    next_year = sum(paise * _PERIODS_PER_YEAR[line.period] for line, paise in counted)
    next_year_extras = sum(
        paise * _PERIODS_PER_YEAR[line.period] for line, paise in counted if line.optional
    )
    if today != total:
        return MoneyResult(
            status=MoneyStatus.UNCERTAIN,
            reason=(
                f"The lines add up to {format_paise(today)} "
                f"but the page shows {format_paise(total)}."
            ),
        )
    return MoneyResult(
        status=MoneyStatus.VERIFIED,
        today=format_paise(today),
        without_extras=format_paise(today - extras),
        next_year=format_paise(next_year),
        next_year_without_extras=format_paise(next_year - next_year_extras),
    )
