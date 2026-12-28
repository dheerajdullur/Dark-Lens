"""Tests for the Day-1 Instagram-ad Store Authenticity & Past-Price History engine (`POST /investigate`)."""

from __future__ import annotations

import asyncio
import json
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient

from backend import app as app_mod
from backend import gemini_client, investigate
from backend.investigate import (
    ArchivedPricePoint,
    DomainTrust,
    InvestigateRequest,
    StoreTransparency,
    WaybackSummary,
    WebFootprint,
    clean_public_url,
    extract_archived_price_paise,
    extract_root_domain,
    format_inr,
    investigate_offer,
    lookup_rdap,
    lookup_wayback,
    lookup_web_footprint,
    synthesize_verdict,
)

client = TestClient(app_mod.app)
EXTENSION_ORIGIN = "chrome-extension://" + "a" * 32


@pytest.fixture(autouse=True)
def _reset_state() -> None:
    investigate.clear_cache()
    app_mod._hits.clear()
    yield
    investigate.clear_cache()
    app_mod._hits.clear()


# ---------------------------------------------------------------------------
# URL validation, cleaning, root domain, INR formatting
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "bad_url",
    [
        "",
        "ftp://example.com/product",
        "javascript:alert(1)",
        "https://",
        "http://localhost/product",
        "http://sub.localhost:8000/product",
        "http://127.0.0.1/product",
        "http://127.1/product",
        "http://10.0.0.5/product",
        "http://172.16.0.1/product",
        "http://172.31.255.254/product",
        "http://192.168.1.10/product",
        "http://169.254.169.254/latest/meta-data",
        "http://[::1]/product",
        "https://[2001:db8::1]/product",
        "https://8.8.8.8/product",
        "https://2130706433/product",
        "https://shop.example/checkout",
        "https://shop.example/checkout/step-2",
        "https://shop.example/cart/",
        "https://shop.example/basket/view",
        "https://shop.example/payment/confirm",
        "https://shop.example/pay",
        "https://shop.example/billing",
        "https://shop.example/account/settings",
        "https://shop.example/profile",
        "https://shop.example/order/123",
        "https://shop.example/my/orders",
        "https://intranet/product",
    ],
)
def test_rejects_private_ip_and_checkout_urls_with_422(bad_url: str) -> None:
    resp = client.post("/investigate", json={"url": bad_url})
    assert resp.status_code == 422


def test_clean_public_url_strips_tracking_and_fragment_and_sorts_params() -> None:
    raw = (
        "HTTPS://Shop.Example.COM:443/products/cartoon-mug"
        "?utm_source=instagram&fbclid=abc&color=blue&gclid=xyz&igshid=123&ref=ad&mc_cid=9&size=M#details"
    )
    assert clean_public_url(raw) == "https://shop.example.com/products/cartoon-mug?color=blue&size=M"
    assert clean_public_url("https://shop.example.com") == "https://shop.example.com/"


@pytest.mark.parametrize(
    ("host", "expected"),
    [
        ("www.boat-lifestyle.com", "boat-lifestyle.com"),
        ("shop.foo.co.in", "foo.co.in"),
        ("www.store.org.in", "store.org.in"),
        ("m.brand.co.uk", "brand.co.uk"),
        ("cdn.shop.com.au", "shop.com.au"),
        ("a.b.example.com", "example.com"),
        ("example.in", "example.in"),
    ],
)
def test_extract_root_domain(host: str, expected: str) -> None:
    assert extract_root_domain(host) == expected


def test_format_inr() -> None:
    assert format_inr(158900) == "₹1,589"
    assert format_inr(158950) == "₹1,589.50"
    assert format_inr(12500000) == "₹1,25,000"


def test_unknown_request_fields_are_ignored() -> None:
    req = InvestigateRequest.model_validate(
        {
            "url": "https://shop.example.com/products/payment-guide",
            "extra_field": "ignored",
            "transparency": {"is_https": True, "unknown_flag": 123},
        }
    )
    assert req.transparency.is_https is True


# ---------------------------------------------------------------------------
# RDAP domain age lookup
# ---------------------------------------------------------------------------


def _rdap_transport(status_code: int, payload: dict | None = None) -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "rdap.org"
        if payload is None:
            return httpx.Response(status_code)
        return httpx.Response(status_code, json=payload)

    return httpx.MockTransport(handler)


@pytest.mark.parametrize(
    ("days_ago", "expected_status"),
    [
        (15, "very_new"),
        (180, "moderate"),
        (800, "established"),
    ],
)
def test_lookup_rdap_age_buckets(days_ago: int, expected_status: str) -> None:
    reg_dt = (datetime.now(timezone.utc) - timedelta(days=days_ago)).strftime("%Y-%m-%dT%H:%M:%SZ")
    exp_dt = (datetime.now(timezone.utc) + timedelta(days=300)).strftime("%Y-%m-%dT%H:%M:%SZ")
    payload = {
        "events": [
            {"eventAction": "registration", "eventDate": reg_dt},
            {"eventAction": "expiration", "eventDate": exp_dt},
        ]
    }

    async def run() -> DomainTrust:
        async with httpx.AsyncClient(transport=_rdap_transport(200, payload)) as http:
            return await lookup_rdap("example.com", client=http)

    result = asyncio.run(run())
    assert result.status == expected_status
    assert result.domain == "example.com"
    assert result.registered_at == reg_dt[:10]
    assert result.expires_at == exp_dt[:10]
    assert result.age_days is not None
    assert abs(result.age_days - days_ago) <= 1


def test_lookup_rdap_404_returns_unavailable() -> None:
    async def run() -> DomainTrust:
        async with httpx.AsyncClient(transport=_rdap_transport(404)) as http:
            return await lookup_rdap("unknown-store.in", client=http)

    result = asyncio.run(run())
    assert result.status == "unavailable"
    assert result.summary == "Registration date not published by registry."


# ---------------------------------------------------------------------------
# Archived price extraction
# ---------------------------------------------------------------------------


def test_extract_archived_price_jsonld_single_in_stock_inr() -> None:
    html = """
    <html><head>
    <script type="application/ld+json">
    {"@context":"https://schema.org","@type":"Product","name":"Bottle",
     "offers":[
       {"@type":"Offer","price":"1589.00","priceCurrency":"INR","availability":"https://schema.org/InStock"},
       {"@type":"Offer","price":"999.00","priceCurrency":"INR","availability":"https://schema.org/OutOfStock"}
     ]}
    </script>
    </head></html>
    """
    assert extract_archived_price_paise(html) == 158900


def test_extract_archived_price_jsonld_rejects_usd_or_conflicting() -> None:
    usd_html = """
    <script type="application/ld+json">
    {"@type":"Product","offers":{"price":"25.00","priceCurrency":"USD"}}
    </script>
    """
    assert extract_archived_price_paise(usd_html) is None

    conflict_html = """
    <script type="application/ld+json">
    {"@type":"ProductGroup","offers":[
      {"price":"1200","priceCurrency":"INR"},
      {"price":"1500","priceCurrency":"INR"}
    ]}
    </script>
    """
    assert extract_archived_price_paise(conflict_html) is None


def test_extract_archived_price_meta_both_attribute_orders() -> None:
    html1 = '<meta property="product:price:amount" content="1,499.50"><meta property="product:price:currency" content="INR">'
    assert extract_archived_price_paise(html1) == 149950

    html2 = '<meta content="799" property="og:price:amount">'
    assert extract_archived_price_paise(html2) == 79900

    html_usd = '<meta content="19.99" property="og:price:amount"><meta property="og:price:currency" content="USD">'
    assert extract_archived_price_paise(html_usd) is None


def test_extract_archived_price_shopify_embedded_json() -> None:
    assert extract_archived_price_paise('var meta = {"price_min":158900,"price_max":158900};') == 158900
    assert extract_archived_price_paise('var meta = {"price_min": 158900, "price_max": 199900};') is None
    assert extract_archived_price_paise('var meta = {"price_min":1589.00,"price_max":1589.00};') is None
    assert extract_archived_price_paise('var meta = {"price_min":50,"price_max":50};') is None


# ---------------------------------------------------------------------------
# Wayback Machine lookup
# ---------------------------------------------------------------------------


def test_lookup_wayback_prices_found_excludes_today_and_omits_id_flag() -> None:
    today_ts = datetime.now(timezone.utc).strftime("%Y%m%d120000")
    product_url = "https://shop.example.com/products/serum"
    cdx_rows = [
        ["timestamp", "original"],
        ["20240110090000", product_url],
        ["20240415090000", product_url],
        ["20240720090000", product_url],
        ["20241025090000", product_url],
        [today_ts, product_url],
    ]
    prices_by_ts = {
        "20240110090000": "1200.00",
        "20240720090000": "1400.00",
        "20241025090000": "1800.00",
    }
    requested_snapshots: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/cdx/search/cdx":
            return httpx.Response(200, json=cdx_rows)
        if request.url.path.startswith("/web/"):
            requested_snapshots.append(str(request.url))
            for ts, price in prices_by_ts.items():
                if f"/web/{ts}id_/" in request.url.path:
                    html = f'<meta property="product:price:amount" content="{price}">'
                    return httpx.Response(200, text=html)
            return httpx.Response(404)
        return httpx.Response(404)

    async def run() -> WaybackSummary:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            return await lookup_wayback(product_url, "shop.example.com", client=http)

    summary = asyncio.run(run())
    assert summary.status == "prices_found"
    assert summary.snapshot_count == 5
    assert summary.first_archived == "2024-01-10"
    assert len(requested_snapshots) == 3
    assert all(today_ts not in url for url in requested_snapshots)
    assert [(p.date, p.price_paise) for p in summary.prices] == [
        ("2024-01-10", 120000),
        ("2024-07-20", 140000),
        ("2024-10-25", 180000),
    ]
    assert all("id_/" not in p.archive_url for p in summary.prices)
    assert summary.min_paise == 120000
    assert summary.max_paise == 180000
    assert summary.median_paise == 140000


def test_lookup_wayback_store_only_fallback_and_none() -> None:
    def store_only_handler(request: httpx.Request) -> httpx.Response:
        if request.url.params.get("url") == "https://shop.example.com/":
            return httpx.Response(
                200,
                json=[
                    ["timestamp", "original"],
                    ["20230501000000", "https://shop.example.com/"],
                    ["20240201000000", "https://shop.example.com/"],
                ],
            )
        return httpx.Response(200, json=[])

    async def run_store_only() -> WaybackSummary:
        async with httpx.AsyncClient(transport=httpx.MockTransport(store_only_handler)) as http:
            return await lookup_wayback("https://shop.example.com/p/new", "shop.example.com", client=http)

    res = asyncio.run(run_store_only())
    assert res.status == "store_only"
    assert res.snapshot_count == 2
    assert res.first_archived == "2023-05-01"

    def none_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=[])

    async def run_none() -> WaybackSummary:
        async with httpx.AsyncClient(transport=httpx.MockTransport(none_handler)) as http:
            return await lookup_wayback("https://newshop.example/p/1", "newshop.example", client=http)

    assert asyncio.run(run_none()).status == "none"


def test_lookup_wayback_archived_no_prices() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/cdx/search/cdx":
            return httpx.Response(
                200,
                json=[["timestamp", "original"], ["20240101000000", "https://shop.example.com/p/x"]],
            )
        return httpx.Response(200, text="<html><body>No structured price here</body></html>")

    async def run() -> WaybackSummary:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            return await lookup_wayback("https://shop.example.com/p/x", "shop.example.com", client=http)

    res = asyncio.run(run())
    assert res.status == "archived_no_prices"
    assert res.snapshot_count == 1
    assert res.prices == []


# ---------------------------------------------------------------------------
# Gemini Google Search grounding
# ---------------------------------------------------------------------------


def test_lookup_web_footprint_missing_key_returns_unavailable(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    res = asyncio.run(lookup_web_footprint("example.com", "Watch", 199900))
    assert res.status == "unavailable"


def test_lookup_web_footprint_parses_fenced_json_filters_unsafe_and_extracts_sources(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured: dict = {}
    payload_text = """Here are the findings:
```json
{
  "reputation_notes": [
    "Brand sells through its website and major marketplaces.",
    "This store is a total scam and fraud.",
    "Guaranteed 100% legit and completely safe to buy.",
    "Independent buyers mention standard 4-6 day shipping."
  ],
  "cross_store_offers": [
    {"store": "Amazon India", "price_text": "₹1,499", "price_paise": 149900, "url": "https://www.amazon.in/dp/B001"},
    {"store": "Unsafe HTTP Store", "price_text": "₹1,400", "price_paise": 140000, "url": "http://insecure.example/item"}
  ]
}
```"""
    grounding_chunks = [
        SimpleNamespace(web=SimpleNamespace(title="Amazon", uri="https://www.amazon.in/dp/B001")),
        SimpleNamespace(web=SimpleNamespace(title="Duplicate", uri="https://www.amazon.in/dp/B001")),
        SimpleNamespace(web=SimpleNamespace(title="HTTP ignored", uri="http://not-https.example/x")),
        SimpleNamespace(web=SimpleNamespace(title="Reddit", uri="https://www.reddit.com/r/india/comments/1")),
    ]
    fake_response = SimpleNamespace(
        text=payload_text,
        candidates=[
            SimpleNamespace(grounding_metadata=SimpleNamespace(grounding_chunks=grounding_chunks))
        ],
    )

    class _FakeClient:
        def __init__(self) -> None:
            self.aio = SimpleNamespace(models=SimpleNamespace(generate_content=self._gen))

        async def _gen(self, *, model, contents, config):
            captured["model"] = model
            captured["contents"] = contents
            captured["config"] = config
            return fake_response

    monkeypatch.setenv("GEMINI_API_KEY", "test-key-not-real")
    monkeypatch.setattr(gemini_client, "_get_client", lambda api_key: _FakeClient())

    res = asyncio.run(lookup_web_footprint("example.com", "Vitamin C Serum", 159900))
    assert res.status == "found"
    assert res.reputation_notes == [
        "Brand sells through its website and major marketplaces.",
        "Independent buyers mention standard 4-6 day shipping.",
    ]
    assert len(res.cross_store_offers) == 2
    assert res.cross_store_offers[0].url == "https://www.amazon.in/dp/B001"
    assert res.cross_store_offers[1].url is None
    assert [(s.title, s.url) for s in res.sources] == [
        ("Amazon", "https://www.amazon.in/dp/B001"),
        ("Reddit", "https://www.reddit.com/r/india/comments/1"),
    ]
    cfg = captured["config"]
    assert getattr(cfg, "response_schema", None) is None
    assert getattr(cfg, "store", None) is False
    assert cfg.tools and cfg.tools[0].google_search is not None


# ---------------------------------------------------------------------------
# Verdict synthesis & caching
# ---------------------------------------------------------------------------


def test_synthesize_verdict_bands_and_price_comparison() -> None:
    established_domain = DomainTrust(domain="brand.in", status="established", summary="Old domain.")
    wayback_prices = WaybackSummary(
        status="prices_found",
        snapshot_count=3,
        first_archived="2023-01-01",
        prices=[
            ArchivedPricePoint(date="2023-01-01", price_paise=120000, archive_url="https://web.archive.org/web/1/x"),
            ArchivedPricePoint(date="2024-01-01", price_paise=140000, archive_url="https://web.archive.org/web/2/x"),
        ],
        min_paise=120000,
        max_paise=140000,
        median_paise=130000,
        summary="Found 2 prices.",
    )
    band, headline, takeaway, note, checks, limits = synthesize_verdict(
        established_domain,
        wayback_prices,
        WebFootprint(status="no_results"),
        StoreTransparency(is_https=True, has_returns_policy=True, has_contact_info=True),
        current_price_paise=160000,
        reference_price_paise=240000,
    )
    assert band == "established_footprint"
    assert len(checks) == 5
    assert "₹300 above" in (note or "")
    assert "Pack sizes, variants, or bundles" in (note or "")
    assert any("cannot verify live stock" in lim for lim in limits)
    assert "scam" not in (headline + takeaway).lower()

    new_domain = DomainTrust(domain="fresh.shop", status="very_new", summary="New.")
    band_new, *_ = synthesize_verdict(
        new_domain,
        WaybackSummary(status="none", summary="None."),
        WebFootprint(status="no_results"),
        StoreTransparency(is_https=True),
        None,
        None,
    )
    assert band_new == "verify_carefully"

    low_band, *_ = synthesize_verdict(
        DomainTrust(domain="quiet.in", status="moderate", summary="Moderate."),
        WaybackSummary(status="none", summary="None."),
        WebFootprint(status="no_results"),
        StoreTransparency(
            is_https=True,
            has_returns_policy=True,
            has_contact_info=True,
            has_shipping_policy=True,
            has_legal_policies=True,
        ),
        None,
        None,
    )
    assert low_band == "low_public_trail"


def test_investigate_offer_caches_results_and_skips_all_unavailable(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls = {"rdap": 0, "wayback": 0, "web": 0}

    async def fake_rdap(root_domain: str) -> DomainTrust:
        calls["rdap"] += 1
        return DomainTrust(domain=root_domain, status="established", age_days=900, summary="Established.")

    async def fake_wayback(clean_url: str, host: str) -> WaybackSummary:
        calls["wayback"] += 1
        return WaybackSummary(status="store_only", snapshot_count=2, first_archived="2023-01-01", summary="Store only.")

    async def fake_web(root_domain: str, title: str, current_price_paise: int | None) -> WebFootprint:
        calls["web"] += 1
        return WebFootprint(status="no_results")

    monkeypatch.setattr(investigate, "lookup_rdap", fake_rdap)
    monkeypatch.setattr(investigate, "lookup_wayback", fake_wayback)
    monkeypatch.setattr(investigate, "lookup_web_footprint", fake_web)

    req1 = InvestigateRequest(url="https://www.brand.in/products/shoe?utm_source=ig", current_price_paise=199900)
    req2 = InvestigateRequest(url="https://www.brand.in/products/shoe?fbclid=xyz", current_price_paise=199900)

    first = asyncio.run(investigate_offer(req1))
    second = asyncio.run(investigate_offer(req2))
    assert first.cached is False
    assert second.cached is True
    assert first.overall_band == "established_footprint"
    assert calls == {"rdap": 1, "wayback": 1, "web": 1}

    investigate.clear_cache()
    unavail_calls = 0

    async def unavail_rdap(root_domain: str) -> DomainTrust:
        nonlocal unavail_calls
        unavail_calls += 1
        return DomainTrust(domain=root_domain, status="unavailable", summary="Unavailable.")

    async def unavail_wb(clean_url: str, host: str) -> WaybackSummary:
        return WaybackSummary(status="unavailable", summary="Unavailable.")

    async def unavail_web(root_domain: str, title: str, current_price_paise: int | None) -> WebFootprint:
        return WebFootprint(status="unavailable")

    monkeypatch.setattr(investigate, "lookup_rdap", unavail_rdap)
    monkeypatch.setattr(investigate, "lookup_wayback", unavail_wb)
    monkeypatch.setattr(investigate, "lookup_web_footprint", unavail_web)

    asyncio.run(investigate_offer(req1))
    asyncio.run(investigate_offer(req1))
    assert unavail_calls == 2


# ---------------------------------------------------------------------------
# HTTP route, CORS, rate-limiting
# ---------------------------------------------------------------------------


def test_post_investigate_route_cors_and_rate_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    async def fake_rdap(root_domain: str) -> DomainTrust:
        return DomainTrust(domain=root_domain, status="established", age_days=1000, summary="Established.")

    async def fake_wayback(clean_url: str, host: str) -> WaybackSummary:
        return WaybackSummary(status="none", summary="No archive.")

    async def fake_web(root_domain: str, title: str, current_price_paise: int | None) -> WebFootprint:
        return WebFootprint(status="found", reputation_notes=["Listed on official brand website."])

    monkeypatch.setattr(investigate, "lookup_rdap", fake_rdap)
    monkeypatch.setattr(investigate, "lookup_wayback", fake_wayback)
    monkeypatch.setattr(investigate, "lookup_web_footprint", fake_web)

    payload = {
        "url": "https://www.boat-lifestyle.com/products/airdopes?utm_source=ig",
        "title": "Airdopes 141",
        "current_price_paise": 129900,
        "transparency": {
            "is_https": True,
            "has_returns_policy": True,
            "has_contact_info": True,
            "has_shipping_policy": True,
            "has_legal_policies": True,
        },
    }
    resp = client.post("/investigate", json=payload, headers={"Origin": EXTENSION_ORIGIN})
    assert resp.status_code == 200
    assert resp.headers["access-control-allow-origin"] == EXTENSION_ORIGIN
    body = resp.json()
    assert body["root_domain"] == "boat-lifestyle.com"
    assert body["url"] == "https://www.boat-lifestyle.com/products/airdopes"
    assert body["overall_band"] == "established_footprint"
    assert body["cached"] is False

    monkeypatch.setattr(app_mod, "_RATE_LIMIT_PER_MIN", 1)
    app_mod._hits.clear()
    assert client.post("/investigate", json=payload).status_code == 200
    assert client.post("/investigate", json=payload).status_code == 429
