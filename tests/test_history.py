"""Tests for the shared anonymous price & commercial claim history backend."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from datetime import date, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend import app as app_mod
from backend.history_store import (
    DEMO_BARS_TITLE,
    DEMO_BARS_URLS,
    HistoryClaimType,
    HistoryObservationRequest,
    HistoryRepository,
    SQLiteHistoryStore,
    canonical_product_key,
    make_contributor_hash,
    today_ist,
)


def _key(seed: str) -> str:
    return hashlib.sha256(seed.encode("utf-8")).hexdigest()


def _day(offset_days: int) -> str:
    return (date.fromisoformat(today_ist()) + timedelta(days=offset_days)).isoformat()


@pytest.fixture()
def isolated_client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_file = tmp_path / "nested" / "history.db"
    monkeypatch.setenv("DARKLENS_HISTORY_DB", str(db_file))
    store = SQLiteHistoryStore(db_file)
    store.seed_demo_history()
    app_mod.set_history_store(store)
    app_mod._hits.clear()
    with TestClient(app_mod.app) as test_client:
        yield test_client, store, db_file
    app_mod.set_history_store(None)
    app_mod._hits.clear()


def test_sqlite_persistence_and_repository_protocol(tmp_path: Path) -> None:
    db_file = tmp_path / "persist" / "history.db"
    key = _key("persist-product")

    store1 = SQLiteHistoryStore(db_file)
    assert isinstance(store1, HistoryRepository)
    assert db_file.exists()

    store1.record_observation(
        HistoryObservationRequest(
            product_key=key,
            price_paise=49900,
            reference_paise=89900,
            claim_type=HistoryClaimType.PRICE_PROMOTION,
            deadline_extended=True,
        ),
        contributor_hash="contrib_a",
        observed_day_ist=_day(-2),
    )

    # Re-open from disk to prove real SQLite persistence.
    store2 = SQLiteHistoryStore(db_file)
    summary = store2.get_summary(key, is_demo=False)
    assert summary.product_key == key
    assert summary.source == "community"
    assert summary.is_demo is False
    assert summary.sampled_days == 1
    assert summary.total_observations == 1
    assert summary.distinct_contributors == 1
    assert summary.quorum_met is False
    assert summary.median_paise == 49900
    assert summary.min_paise == 49900
    assert summary.max_paise == 49900
    assert summary.reference_paise == 89900
    assert summary.deadline_extensions == 1
    assert summary.claim_types == ["price_promotion"]
    assert len(summary.daily) == 1
    assert summary.daily[0].day_ist == _day(-2)
    assert summary.daily[0].median_paise == 49900
    assert summary.daily[0].observations == 1


def test_daily_median_resists_outlier_bot(tmp_path: Path) -> None:
    store = SQLiteHistoryStore(tmp_path / "outlier.db")
    key = _key("outlier-product")
    day = _day(-1)

    for contrib, price in (("user_1", 8900), ("user_2", 9100), ("poison_bot", 9_999_900)):
        store.record_observation(
            HistoryObservationRequest(product_key=key, price_paise=price),
            contributor_hash=contrib,
            observed_day_ist=day,
        )

    summary = store.get_summary(key, is_demo=False)
    assert summary.total_observations == 3
    assert summary.sampled_days == 1
    assert summary.distinct_contributors == 3
    # Median of [8900, 9100, 9_999_900] is 9100 — single ₹99,999 bot cannot skew it.
    assert summary.median_paise == 9100
    assert summary.daily[0].median_paise == 9100
    assert summary.daily[0].observations == 3


def test_contributor_dedup_allows_at_most_one_vote_per_day(tmp_path: Path) -> None:
    store = SQLiteHistoryStore(tmp_path / "dedup.db")
    key = _key("dedup-product")
    day = _day(0)

    # Same contributor tries to flood 5 observations on the same IST day.
    for price in (8900, 10000, 12000, 15000, 9500):
        store.record_observation(
            HistoryObservationRequest(product_key=key, price_paise=price),
            contributor_hash="same_user",
            observed_day_ist=day,
        )

    summary = store.get_summary(key, is_demo=False)
    assert summary.total_observations == 1
    assert summary.distinct_contributors == 1
    assert summary.median_paise == 9500


def test_production_multi_contributor_quorum(tmp_path: Path) -> None:
    store = SQLiteHistoryStore(tmp_path / "quorum.db")
    key = _key("quorum-product")

    # 1 contributor across 3 days -> quorum_met MUST remain False in production.
    for offset, price in ((-3, 49900), (-2, 50900), (-1, 51900)):
        store.record_observation(
            HistoryObservationRequest(product_key=key, price_paise=price),
            contributor_hash="solo_user",
            observed_day_ist=_day(offset),
        )

    solo_summary = store.get_summary(key, is_demo=False)
    assert solo_summary.sampled_days == 3
    assert solo_summary.distinct_contributors == 1
    assert solo_summary.quorum_met is False

    # Adding a second distinct contributor reaches quorum (>=3 days AND >=2 contributors).
    store.record_observation(
        HistoryObservationRequest(product_key=key, price_paise=50900),
        contributor_hash="second_user",
        observed_day_ist=_day(-1),
    )

    quorum_summary = store.get_summary(key, is_demo=False)
    assert quorum_summary.sampled_days == 3
    assert quorum_summary.distinct_contributors == 2
    assert quorum_summary.quorum_met is True
    assert quorum_summary.min_paise == 49900
    assert quorum_summary.max_paise == 51400
    assert quorum_summary.median_paise == 50900


def test_ninety_day_window_and_thirty_day_daily_cap(tmp_path: Path) -> None:
    store = SQLiteHistoryStore(tmp_path / "window.db")
    key = _key("window-product")

    # Observation older than 90 days must be excluded.
    store.record_observation(
        HistoryObservationRequest(product_key=key, price_paise=1000),
        contributor_hash="old_user",
        observed_day_ist=_day(-120),
    )

    # 35 recent days -> sampled_days=35, daily series capped at most recent 30 oldest->newest.
    for offset in range(-35, 0):
        store.record_observation(
            HistoryObservationRequest(product_key=key, price_paise=50000 + offset),
            contributor_hash="u1" if offset % 2 == 0 else "u2",
            observed_day_ist=_day(offset),
        )

    summary = store.get_summary(key, is_demo=False)
    assert summary.sampled_days == 35
    assert summary.min_paise == 50000 - 35
    assert len(summary.daily) == 30
    assert summary.daily[0].day_ist == _day(-30)
    assert summary.daily[-1].day_ist == _day(-1)


def test_demo_seeder_exact_sha256_match_idempotency_and_namespace_isolation(
    isolated_client,
) -> None:
    client, store, _ = isolated_client

    # Re-seeding must be strictly idempotent (no duplicate rows).
    store.seed_demo_history()

    for url in DEMO_BARS_URLS:
        expected_id = json.dumps([[url], DEMO_BARS_TITLE, [], ""], ensure_ascii=False, separators=(",", ":"))
        expected_key = hashlib.sha256(expected_id.encode("utf-8")).hexdigest()
        assert canonical_product_key(url, DEMO_BARS_TITLE, [], "") == expected_key

        # Production lookup (demo=False) MUST NEVER return seeded demo rows!
        prod_resp = client.get(f"/history/{expected_key}")
        assert prod_resp.status_code == 200
        prod_body = prod_resp.json()
        assert prod_body["is_demo"] is False
        assert prod_body["source"] == "community"
        assert prod_body["sampled_days"] == 0
        assert prod_body["total_observations"] == 0
        assert prod_body["quorum_met"] is False
        assert prod_body["median_paise"] is None
        assert prod_body["note"] == "No shared observations recorded for this product yet."

        # Demo lookup (demo=True) immediately returns Day-1 seeded history!
        demo_resp = client.get(f"/history/{expected_key}", params={"demo": "true"})
        assert demo_resp.status_code == 200
        demo_body = demo_resp.json()
        assert demo_body["product_key"] == expected_key
        assert demo_body["source"] == "demo_seeded"
        assert demo_body["is_demo"] is True
        assert demo_body["sampled_days"] == 4
        assert demo_body["total_observations"] == 12
        assert demo_body["distinct_contributors"] == 3
        assert demo_body["quorum_met"] is True
        assert demo_body["median_paise"] == 8900
        assert demo_body["min_paise"] == 8900
        assert demo_body["max_paise"] == 8900
        assert demo_body["reference_paise"] == 22500
        assert demo_body["deadline_extensions"] == 3
        assert demo_body["claim_types"] == ["price_promotion"]
        assert len(demo_body["daily"]) == 4
        assert [d["day_ist"] for d in demo_body["daily"]] == [_day(-4), _day(-3), _day(-2), _day(-1)]
        assert "Demo community sample (12 checks across 4 days)." in demo_body["note"]
        assert "cannot verify seller reliability or fulfilment" in demo_body["note"]


@pytest.mark.parametrize(
    "bad_key",
    [
        "https://shop.example/offers/item?token=secret",
        "http://127.0.0.1:8080/offers.html?shop=bars",
        "deal:v1:" + "a" * 64,
        "A" * 64,
        "g" * 64,
        "abc123",
    ],
)
def test_invalid_product_key_and_raw_url_rejected_with_422(isolated_client, bad_key: str) -> None:
    client, _, _ = isolated_client

    get_resp = client.get(f"/history/{bad_key}")
    assert get_resp.status_code == 422

    post_resp = client.post(
        "/history/observe",
        json={"product_key": bad_key, "price_paise": 8900},
    )
    assert post_resp.status_code == 422


def test_post_observe_endpoint_stores_salted_hash_never_raw_ip(isolated_client) -> None:
    client, _, db_file = isolated_client
    key = _key("http-observe-product")

    resp = client.post(
        "/history/observe",
        json={
            "product_key": key,
            "price_paise": 64900,
            "reference_paise": 84900,
            "currency": "INR",
            "claim_type": "same_day_dispatch",
            "deadline_ms": 1_800_000_000_000,
            "deadline_extended": False,
            "is_demo": False,
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["product_key"] == key
    assert body["source"] == "community"
    assert body["sampled_days"] == 1
    assert body["total_observations"] == 1
    assert body["median_paise"] == 64900
    assert body["reference_paise"] == 84900
    assert body["claim_types"] == ["same_day_dispatch"]
    assert body["quorum_met"] is False
    assert "Community-observed (1 checks across 1 days)." in body["note"]

    # Inspect raw SQLite row to guarantee zero PII (no raw IP stored).
    conn = sqlite3.connect(str(db_file))
    try:
        stored_hash = conn.execute(
            "SELECT contributor_hash FROM observations WHERE product_key = ? AND is_demo = 0",
            (key,),
        ).fetchone()[0]
    finally:
        conn.close()

    assert len(stored_hash) == 16
    assert all(ch in "0123456789abcdef" for ch in stored_hash)
    assert "testclient" not in stored_hash
    assert "127.0.0.1" not in stored_hash
    assert stored_hash == make_contributor_hash("testclient")


def test_history_endpoints_enforce_rate_limiting(
    isolated_client,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, _, _ = isolated_client
    key = _key("rate-limit-product")

    app_mod._hits.clear()
    monkeypatch.setattr(app_mod, "_RATE_LIMIT_PER_MIN", 2)

    assert client.get(f"/history/{key}").status_code == 200
    assert client.post("/history/observe", json={"product_key": key, "price_paise": 10000}).status_code == 200
    assert client.get(f"/history/{key}").status_code == 429
    assert client.post("/history/observe", json={"product_key": key, "price_paise": 10000}).status_code == 429
    app_mod._hits.clear()


def test_validation_guards_and_cors_on_history_routes(isolated_client) -> None:
    client, _, _ = isolated_client
    key = _key("guards-product")
    ext_origin = "chrome-extension://" + "a" * 32

    # Out-of-range prices and invalid claim_type rejected with 422.
    assert client.post("/history/observe", json={"product_key": key, "price_paise": -1}).status_code == 422
    assert client.post("/history/observe", json={"product_key": key, "price_paise": 1_000_000_001}).status_code == 422
    assert (
        client.post(
            "/history/observe",
            json={"product_key": key, "price_paise": 5000, "claim_type": "not_a_claim"},
        ).status_code
        == 422
    )

    # Production observations ignore client-spoofed dates and record under server today_ist().
    resp = client.post(
        "/history/observe",
        json={
            "product_key": key,
            "price_paise": 12900,
            "observed_day_ist": _day(-5),
            "is_demo": False,
        },
        headers={"Origin": ext_origin},
    )
    assert resp.status_code == 200
    assert resp.headers["access-control-allow-origin"] == ext_origin
    assert resp.json()["daily"] == [{"day_ist": today_ist(), "median_paise": 12900, "observations": 1}]

