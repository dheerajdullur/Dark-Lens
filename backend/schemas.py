"""Request and response models for the DarkLens verification API (`POST /analyze`).

Unknown request fields are ignored so extension upgrades remain backwards-compatible;
responses always conform to the typed schema below.
"""

from __future__ import annotations

import base64
import binascii
from enum import Enum

from pydantic import BaseModel, ConfigDict, Field, PrivateAttr, model_validator

MAX_BODY_BYTES = 5 * 1024 * 1024
MAX_CONTROLS = 500
MAX_LINES = 100
MAX_SCREENSHOT_BYTES = 4 * 1024 * 1024

_SHORT = Field(max_length=64)
_TEXT = Field(default="", max_length=2000)


class PageType(str, Enum):
    SALE = "sale"
    CHECKOUT = "checkout"


class FindingType(str, Enum):
    BASKET_SNEAKING = "basket_sneaking"
    DRIP_PRICING = "drip_pricing"
    CONFIRM_SHAMING = "confirm_shaming"
    FALSE_URGENCY = "false_urgency"
    INTERFACE_INTERFERENCE = "interface_interference"
    SUBSCRIPTION_TRAP = "subscription_trap"


class Period(str, Enum):
    ONCE = "once"
    MONTHLY = "monthly"
    YEARLY = "yearly"


class Verdict(str, Enum):
    NOT_ENOUGH_YET = "not_enough_yet"
    CONSISTENT = "consistent"
    SUSPICIOUS = "suspicious"
    CONTRADICTED = "contradicted"


class MoneyStatus(str, Enum):
    VERIFIED = "verified"
    UNCERTAIN = "uncertain"


class GeminiStatus(str, Enum):
    USED = "used"
    NOT_ASKED = "not_asked"
    FAILED = "failed"


class PreviousScan(BaseModel):
    """The last scan of the same page, kept by the extension. Null on a first scan."""

    model_config = ConfigDict(extra="ignore")

    time_ms: int | None = None
    timer_seconds: int | None = None
    has_timer: bool | None = None
    price: str | None = None
    tab_hidden: bool = False
    currency: str | None = Field(default=None, max_length=10)


class Control(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: str = Field(min_length=1, max_length=64)
    text: str = _TEXT
    kind: str = Field(default="", max_length=32)
    checked: bool | None = None
    font_px: float | None = Field(default=None, gt=0, le=500)
    contrast: float | None = Field(default=None, ge=1, le=21)


class Line(BaseModel):
    """One charge shown on the page. `amount` is text from the page, never a number."""

    model_config = ConfigDict(extra="ignore")

    control_id: str | None = None
    label: str = Field(default="", max_length=200)
    amount: str = Field(min_length=1, max_length=40)
    period: Period
    optional: bool = False
    intro_amount: str | None = Field(default=None, max_length=40)
    intro_months: int | None = Field(default=None, ge=1, le=11)
    intro_is_total: bool = False  # True when intro_amount covers all intro_months upfront (e.g. ₹99 for 3 months)


class AnalyzeRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    page_type: PageType
    use_gemini: bool = False
    time_ms: int | None = None
    tab_hidden: bool = False
    currency: str | None = Field(default=None, max_length=10)
    grace_seconds: int | None = Field(default=None, ge=0, le=900)
    previous: PreviousScan | None = None
    timer_seconds: int | None = Field(default=None, ge=0, le=366 * 86400)
    has_timer: bool | None = None
    price: str | None = Field(default=None, max_length=40)
    controls: list[Control] = Field(default_factory=list, max_length=MAX_CONTROLS)
    lines: list[Line] = Field(default_factory=list, max_length=MAX_LINES)
    displayed_total: str | None = Field(default=None, max_length=40)
    screenshot: str | None = None

    _screenshot_decoded: tuple[bytes, str] | None = PrivateAttr(default=None)

    @model_validator(mode="after")
    def _check_screenshot(self) -> AnalyzeRequest:
        """Keep base64 PNG/JPEG only (a data: prefix is tolerated and removed) and cache decoded bytes."""
        value = self.screenshot
        if value is None:
            self._screenshot_decoded = None
            return self
        if value.startswith("data:"):
            value = value.split(",", 1)[1] if "," in value else ""
        try:
            raw = base64.b64decode(value, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise ValueError("screenshot must be base64") from exc
        if raw.startswith(b"\x89PNG"):
            mime = "image/png"
        elif raw.startswith(b"\xff\xd8"):
            mime = "image/jpeg"
        else:
            raise ValueError("screenshot must be a PNG or JPEG image")
        if len(raw) > MAX_SCREENSHOT_BYTES:
            raise ValueError("screenshot is too large")
        self.screenshot = value
        self._screenshot_decoded = (raw, mime)
        return self

    def decoded_screenshot(self) -> tuple[bytes, str] | None:
        """Return cached (raw_bytes, mime_type) for the screenshot without decoding base64 twice."""
        if self.screenshot is None:
            return None
        if self._screenshot_decoded is None:
            raw = base64.b64decode(self.screenshot, validate=True)
            mime = "image/jpeg" if raw.startswith(b"\xff\xd8") else "image/png"
            self._screenshot_decoded = (raw, mime)
        return self._screenshot_decoded


class Finding(BaseModel):
    type: FindingType
    control_id: str
    quote: str
    explanation: str


class TimerResult(BaseModel):
    verdict: Verdict
    reason: str = ""


class MoneyResult(BaseModel):
    status: MoneyStatus
    today: str | None = None
    without_extras: str | None = None
    next_year: str | None = None
    next_year_without_extras: str | None = None
    first_year: str | None = None
    first_year_without_extras: str | None = None
    ongoing_annual: str | None = None
    ongoing_annual_without_extras: str | None = None
    reason: str = ""


class AnalyzeResponse(BaseModel):
    findings: list[Finding] = Field(default_factory=list)
    timer: TimerResult | None = None
    money: MoneyResult | None = None
    gemini: GeminiStatus = GeminiStatus.NOT_ASKED
    used_screenshot: bool = False
    model: str | None = None


class GeminiFinding(BaseModel):
    """One finding as Gemini must return it (structured JSON output)."""

    type: FindingType
    control_id: str = _SHORT
    quote: str = Field(default="", max_length=300)
    explanation: str = Field(default="", max_length=300)


class GeminiAnswer(BaseModel):
    findings: list[GeminiFinding] = Field(default_factory=list, max_length=30)

    _usage: tuple[int | None, int | None, int | None] | None = PrivateAttr(default=None)
