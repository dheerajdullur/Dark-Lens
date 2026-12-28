"""Shared anonymous price & commercial claim history repository (zero-PII, SQLite stdlib).

Defines a swappable `HistoryRepository` protocol and a default `SQLiteHistoryStore`
implementation using Python's built-in `sqlite3` module (WAL mode, no extra dependencies).
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import sqlite3
import statistics
import threading
import time
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from enum import Enum
from pathlib import Path
from typing import Literal, Protocol, runtime_checkable

from pydantic import BaseModel, ConfigDict, Field, field_validator

IST = timezone(timedelta(hours=5, minutes=30))
PRODUCT_KEY_RE = re.compile(r"^[0-9a-f]{64}$")
DAY_IST_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

DEFAULT_DB_PATH = Path("data") / "history.db"
MAX_PRICE_PAISE = 1_000_000_000
HISTORY_WINDOW_DAYS = 90
DAILY_SERIES_LIMIT = 30

# Process-ephemeral random salt used when DARKLENS_CONTRIBUTOR_SALT is not configured.
# Never written to disk, so contributor hashes cannot be reversed back to client IPs.
_EPHEMERAL_SALT = secrets.token_hex(32)

DEMO_BARS_TITLE = "Cocoa oat bars · pack of two"
DEMO_BARS_URLS = (
    "http://127.0.0.1:8080/offers.html?shop=bars",
    "http://localhost:8080/offers.html?shop=bars",
)
DEMO_CONTRIBUTORS = ("demo_c1", "demo_c2", "demo_c3")


class HistoryClaimType(str, Enum):
    PRICE_PROMOTION = "price_promotion"
    SAME_DAY_DISPATCH = "same_day_dispatch"
    FREE_DELIVERY = "free_delivery"
    COUPON_OR_BUNDLE = "coupon_or_bundle"
    CART_RESERVATION = "cart_reservation"
    OTHER_OR_AMBIGUOUS = "other_or_ambiguous"


def today_ist(now_ms: int | None = None) -> str:
    """Return today's calendar date in IST (+05:30) as YYYY-MM-DD."""
    dt = (
        datetime.now(IST)
        if now_ms is None
        else datetime.fromtimestamp(now_ms / 1000.0, tz=IST)
    )
    return dt.strftime("%Y-%m-%d")


def canonical_product_key(
    url: str,
    title: str,
    variants: list[str] | None = None,
    quantity: str = "",
) -> str:
    """Compute the exact 64-char lowercase SHA-256 product key used by `deals.js`."""
    payload = json.dumps(
        [[url], title, list(variants or []), quantity],
        ensure_ascii=False,
        separators=(",", ":"),
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def make_contributor_hash(
    client_ip: str,
    *,
    salt: str | None = None,
    day_salt: str = "",
) -> str:
    """Return a truncated 16-char salted SHA-256 hex digest of the client IP (never raw IP)."""
    effective_salt = (
        salt
        if salt is not None
        else (os.environ.get("DARKLENS_CONTRIBUTOR_SALT", "").strip() or _EPHEMERAL_SALT)
    )
    material = f"{effective_salt}:{day_salt}:{client_ip or 'unknown'}".encode("utf-8")
    return hashlib.sha256(material).hexdigest()[:16]


def validate_product_key(product_key: str) -> str:
    if not isinstance(product_key, str) or not PRODUCT_KEY_RE.fullmatch(product_key):
        raise ValueError("product_key must be a 64-character lowercase SHA-256 hex digest.")
    return product_key


def validate_day_ist(day_ist: str) -> str:
    if not isinstance(day_ist, str) or not DAY_IST_RE.fullmatch(day_ist):
        raise ValueError("observed_day_ist must be YYYY-MM-DD.")
    # Reject invalid calendar dates like 2026-02-30.
    date.fromisoformat(day_ist)
    return day_ist


class HistoryObservationRequest(BaseModel):
    """Public-only anonymous product observation submitted to `POST /history/observe`."""

    model_config = ConfigDict(extra="ignore")

    product_key: str
    price_paise: int = Field(ge=0, le=MAX_PRICE_PAISE)
    reference_paise: int | None = Field(default=None, ge=0, le=MAX_PRICE_PAISE)
    currency: str = Field(default="INR", min_length=3, max_length=10)
    claim_type: HistoryClaimType | None = None
    deadline_ms: int | None = Field(default=None, ge=0)
    deadline_extended: bool = False
    is_demo: bool = False
    observed_day_ist: str | None = None

    @field_validator("product_key")
    @classmethod
    def _check_product_key(cls, value: str) -> str:
        return validate_product_key(value)

    @field_validator("currency")
    @classmethod
    def _check_currency(cls, value: str) -> str:
        cleaned = value.strip().upper()
        if not (3 <= len(cleaned) <= 10) or not cleaned.isascii():
            raise ValueError("currency must be 3 to 10 ASCII characters.")
        return cleaned

    @field_validator("claim_type", mode="before")
    @classmethod
    def _normalize_claim_type(cls, value: object) -> object:
        if value is None or value == "":
            return None
        if isinstance(value, str) and value.strip().lower() == "other":
            return HistoryClaimType.OTHER_OR_AMBIGUOUS
        return value

    @field_validator("observed_day_ist")
    @classmethod
    def _check_day_ist(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_day_ist(value)


class DailyHistoryPoint(BaseModel):
    day_ist: str
    median_paise: int
    observations: int


class HistorySummary(BaseModel):
    product_key: str
    source: Literal["demo_seeded", "community"]
    is_demo: bool
    sampled_days: int
    total_observations: int
    distinct_contributors: int
    quorum_met: bool
    median_paise: int | None
    min_paise: int | None
    max_paise: int | None
    reference_paise: int | None
    deadline_extensions: int
    claim_types: list[str]
    daily: list[DailyHistoryPoint]
    note: str


@runtime_checkable
class HistoryRepository(Protocol):
    """Swappable storage contract so SQLite can be replaced with Cloud SQL/Postgres/Firestore."""

    def record_observation(
        self,
        observation: HistoryObservationRequest,
        *,
        contributor_hash: str,
        observed_day_ist: str | None = None,
        created_at_ms: int | None = None,
    ) -> HistorySummary: ...

    def get_summary(
        self,
        product_key: str,
        *,
        is_demo: bool = False,
    ) -> HistorySummary: ...

    def seed_demo_history(self) -> int: ...


_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS observations (
    product_key TEXT NOT NULL CHECK(length(product_key) = 64),
    observed_day_ist TEXT NOT NULL CHECK(length(observed_day_ist) = 10),
    price_paise INTEGER NOT NULL CHECK(price_paise >= 0 AND price_paise <= 1000000000),
    reference_paise INTEGER CHECK(reference_paise IS NULL OR (reference_paise >= 0 AND reference_paise <= 1000000000)),
    currency TEXT NOT NULL DEFAULT 'INR' CHECK(length(currency) >= 3 AND length(currency) <= 10),
    claim_type TEXT CHECK(
        claim_type IS NULL OR claim_type IN (
            'price_promotion',
            'same_day_dispatch',
            'free_delivery',
            'coupon_or_bundle',
            'cart_reservation',
            'other_or_ambiguous'
        )
    ),
    deadline_ms INTEGER CHECK(deadline_ms IS NULL OR deadline_ms >= 0),
    deadline_extended INTEGER NOT NULL DEFAULT 0 CHECK(deadline_extended IN (0, 1)),
    contributor_hash TEXT NOT NULL CHECK(length(contributor_hash) BETWEEN 1 AND 32),
    is_demo INTEGER NOT NULL DEFAULT 0 CHECK(is_demo IN (0, 1)),
    created_at_ms INTEGER NOT NULL,
    UNIQUE(product_key, is_demo, observed_day_ist, contributor_hash)
);
"""

_UPSERT_SQL = """
INSERT INTO observations (
    product_key,
    observed_day_ist,
    price_paise,
    reference_paise,
    currency,
    claim_type,
    deadline_ms,
    deadline_extended,
    contributor_hash,
    is_demo,
    created_at_ms
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(product_key, is_demo, observed_day_ist, contributor_hash) DO UPDATE SET
    price_paise = excluded.price_paise,
    reference_paise = COALESCE(excluded.reference_paise, observations.reference_paise),
    currency = excluded.currency,
    claim_type = COALESCE(excluded.claim_type, observations.claim_type),
    deadline_ms = COALESCE(excluded.deadline_ms, observations.deadline_ms),
    deadline_extended = MAX(observations.deadline_extended, excluded.deadline_extended),
    created_at_ms = excluded.created_at_ms
"""


class SQLiteHistoryStore:
    """Thread-safe SQLite implementation of `HistoryRepository`."""

    def __init__(self, db_path: str | Path | None = None) -> None:
        raw = db_path if db_path is not None else os.environ.get("DARKLENS_HISTORY_DB", "")
        raw_str = str(raw).strip()
        self._db_path = Path(raw_str) if raw_str else DEFAULT_DB_PATH
        self._lock = threading.Lock()
        if str(self._db_path) != ":memory:":
            self._db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_db()

    @property
    def db_path(self) -> Path:
        return self._db_path

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self._db_path), timeout=5.0)
        conn.row_factory = sqlite3.Row
        if str(self._db_path) != ":memory:":
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.execute("PRAGMA synchronous=NORMAL;")
            conn.execute("PRAGMA busy_timeout=5000;")
        return conn

    def _init_db(self) -> None:
        with self._lock, closing(self._connect()) as conn:
            with conn:
                conn.executescript(_SCHEMA_SQL)

    def record_observation(
        self,
        observation: HistoryObservationRequest,
        *,
        contributor_hash: str,
        observed_day_ist: str | None = None,
        created_at_ms: int | None = None,
    ) -> HistorySummary:
        if not contributor_hash or len(contributor_hash) > 32:
            raise ValueError("contributor_hash must be 1 to 32 characters.")
        day = validate_day_ist(observed_day_ist or observation.observed_day_ist or today_ist())
        now_ms = int(time.time() * 1000) if created_at_ms is None else int(created_at_ms)
        claim_val = observation.claim_type.value if observation.claim_type is not None else None
        is_demo_int = 1 if observation.is_demo else 0
        ext_int = 1 if observation.deadline_extended else 0

        with self._lock, closing(self._connect()) as conn:
            with conn:
                conn.execute(
                    _UPSERT_SQL,
                    (
                        observation.product_key,
                        day,
                        observation.price_paise,
                        observation.reference_paise,
                        observation.currency,
                        claim_val,
                        observation.deadline_ms,
                        ext_int,
                        contributor_hash,
                        is_demo_int,
                        now_ms,
                    ),
                )
        return self.get_summary(observation.product_key, is_demo=observation.is_demo)

    def get_summary(
        self,
        product_key: str,
        *,
        is_demo: bool = False,
    ) -> HistorySummary:
        validate_product_key(product_key)
        today_date = date.fromisoformat(today_ist())
        cutoff_day = (today_date - timedelta(days=HISTORY_WINDOW_DAYS)).isoformat()
        is_demo_int = 1 if is_demo else 0

        with self._lock, closing(self._connect()) as conn:
            rows = conn.execute(
                """
                SELECT
                    observed_day_ist,
                    price_paise,
                    reference_paise,
                    claim_type,
                    deadline_extended,
                    contributor_hash,
                    created_at_ms
                FROM observations
                WHERE product_key = ?
                  AND is_demo = ?
                  AND observed_day_ist >= ?
                ORDER BY observed_day_ist ASC, created_at_ms ASC
                """,
                (product_key, is_demo_int, cutoff_day),
            ).fetchall()

        source: Literal["demo_seeded", "community"] = "demo_seeded" if is_demo else "community"
        if not rows:
            return HistorySummary(
                product_key=product_key,
                source=source,
                is_demo=is_demo,
                sampled_days=0,
                total_observations=0,
                distinct_contributors=0,
                quorum_met=False,
                median_paise=None,
                min_paise=None,
                max_paise=None,
                reference_paise=None,
                deadline_extensions=0,
                claim_types=[],
                daily=[],
                note="No shared observations recorded for this product yet.",
            )

        by_day: dict[str, list[int]] = {}
        contributors: set[str] = set()
        claim_types_set: set[str] = set()
        deadline_extensions = 0
        latest_reference: int | None = None

        for row in rows:
            day = str(row["observed_day_ist"])
            by_day.setdefault(day, []).append(int(row["price_paise"]))
            contributors.add(str(row["contributor_hash"]))
            if row["claim_type"]:
                claim_types_set.add(str(row["claim_type"]))
            if int(row["deadline_extended"]) == 1:
                deadline_extensions += 1
            if row["reference_paise"] is not None:
                latest_reference = int(row["reference_paise"])

        daily_all = [
            DailyHistoryPoint(
                day_ist=day,
                median_paise=int(round(statistics.median(prices))),
                observations=len(prices),
            )
            for day, prices in by_day.items()
        ]
        daily_medians = [point.median_paise for point in daily_all]

        sampled_days = len(daily_all)
        total_observations = len(rows)
        distinct_contributors = len(contributors)
        quorum_met = (sampled_days >= 3) and (is_demo or distinct_contributors >= 2)
        median_paise = int(round(statistics.median(daily_medians)))
        min_paise = min(daily_medians)
        max_paise = max(daily_medians)
        note = (
            f"{'Demo community sample' if is_demo else 'Community-observed'} "
            f"({total_observations} checks across {sampled_days} days). "
            "Not audited merchant history; cannot verify seller reliability or fulfilment."
        )

        return HistorySummary(
            product_key=product_key,
            source=source,
            is_demo=is_demo,
            sampled_days=sampled_days,
            total_observations=total_observations,
            distinct_contributors=distinct_contributors,
            quorum_met=quorum_met,
            median_paise=median_paise,
            min_paise=min_paise,
            max_paise=max_paise,
            reference_paise=latest_reference,
            deadline_extensions=deadline_extensions,
            claim_types=sorted(claim_types_set),
            daily=daily_all[-DAILY_SERIES_LIMIT:],
            note=note,
        )

    def seed_demo_history(self) -> int:
        """Idempotently seed isolated `is_demo=1` history for the local `shop=bars` simulator."""
        today_date = date.fromisoformat(today_ist())
        day_offsets = (-4, -3, -2, -1)
        extended_offsets = {-4, -3, -2}  # 3 of the 4 earlier IST days
        now_ms = int(time.time() * 1000)

        rows_to_seed: list[tuple[object, ...]] = []
        for url in DEMO_BARS_URLS:
            product_key = canonical_product_key(url, DEMO_BARS_TITLE, [], "")
            for offset in day_offsets:
                day_str = (today_date + timedelta(days=offset)).isoformat()
                day_extended = offset in extended_offsets
                for idx, contributor in enumerate(DEMO_CONTRIBUTORS):
                    # Mark deadline_extended=1 for one synthetic observation per extended day
                    # so `deadline_extensions` accurately reflects 3 observed extensions across 4 days.
                    ext_flag = 1 if (day_extended and idx == 0) else 0
                    rows_to_seed.append(
                        (
                            product_key,
                            day_str,
                            8900,
                            22500,
                            "INR",
                            HistoryClaimType.PRICE_PROMOTION.value,
                            None,
                            ext_flag,
                            contributor,
                            1,
                            now_ms + offset * 86_400_000 + idx,
                        )
                    )

        with self._lock, closing(self._connect()) as conn:
            with conn:
                conn.executemany(_UPSERT_SQL, rows_to_seed)
        return len(rows_to_seed)
