"""DarkLens backend: `GET /healthz`, `POST /analyze`, and `/history/*` endpoints."""

from __future__ import annotations

import logging
import os
import re
import time
from collections import defaultdict, deque
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from backend.analyze import analyze
from backend.gemini_client import get_model, load
from backend.history_store import (
    PRODUCT_KEY_RE,
    HistoryObservationRequest,
    HistoryRepository,
    HistorySummary,
    SQLiteHistoryStore,
    make_contributor_hash,
    today_ist,
)
from backend.investigate import InvestigateRequest, InvestigateResponse, investigate_offer
from backend.schemas import MAX_BODY_BYTES, AnalyzeRequest, AnalyzeResponse

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
_log = logging.getLogger(__name__)

_RATE_LIMIT_PER_MIN = int(os.environ.get("RATE_LIMIT_PER_MIN", "60"))
_WINDOW_SECONDS = 60.0
_hits: dict[str, deque[float]] = defaultdict(deque)
_history_store: HistoryRepository | None = None


def get_history_store() -> HistoryRepository:
    global _history_store
    if _history_store is None:
        store = SQLiteHistoryStore()
        store.seed_demo_history()
        _history_store = store
    return _history_store


def set_history_store(store: HistoryRepository | None) -> None:
    global _history_store
    _history_store = store


def _is_rate_limited_path(path: str) -> bool:
    return path == "/analyze" or path == "/investigate" or path.startswith("/history/")


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    if not os.environ.get("ALLOWED_EXTENSION_ID", "").strip():
        _log.warning(
            "ALLOWED_EXTENSION_ID is not set; CORS allows any chrome-extension:// origin. "
            "Set ALLOWED_EXTENSION_ID before exposing this backend publicly."
        )
    load()
    get_history_store().seed_demo_history()
    yield


app = FastAPI(title="DarkLens backend", docs_url="/docs", redoc_url=None, lifespan=lifespan)


def _cors_origin_regex() -> str:
    ext_id = os.environ.get("ALLOWED_EXTENSION_ID", "").strip().lower()
    if ext_id and re.fullmatch(r"[a-p]{32}", ext_id):
        return rf"^chrome-extension://{ext_id}$"
    return r"^chrome-extension://[a-p]{32}$"


def _client_ip(request: Request) -> str:
    """Resolve client IP, trusting X-Forwarded-For only behind Cloud Run or explicit opt-in."""
    trust_proxy = bool(os.environ.get("K_SERVICE", "").strip()) or (
        os.environ.get("TRUST_PROXY_HEADERS", "").strip().lower() in {"1", "true", "yes"}
    )
    if trust_proxy:
        forwarded = request.headers.get("x-forwarded-for", "")
        for part in forwarded.split(","):
            candidate = part.strip()
            if candidate:
                if 1 <= len(candidate) <= 64 and not any(ch.isspace() for ch in candidate):
                    return candidate
                break
    return request.client.host if request.client else "unknown"


@app.middleware("http")
async def body_limit_and_rate_limit(request: Request, call_next):
    """Enforce per-IP rate limiting and stream-cap request bodies at MAX_BODY_BYTES."""
    if _RATE_LIMIT_PER_MIN > 0 and _is_rate_limited_path(request.url.path):
        client_ip = _client_ip(request)
        now = time.monotonic()
        # Periodically prune stale empty IP buckets so memory stays bounded on long-lived instances.
        if len(_hits) > 256:
            stale_ips = [ip for ip, b in _hits.items() if not b or now - b[-1] > _WINDOW_SECONDS]
            for ip in stale_ips:
                _hits.pop(ip, None)
        bucket = _hits[client_ip]
        while bucket and now - bucket[0] > _WINDOW_SECONDS:
            bucket.popleft()
        if len(bucket) >= _RATE_LIMIT_PER_MIN:
            return JSONResponse(status_code=429, content={"detail": "Rate limit exceeded."})
        bucket.append(now)

    declared = request.headers.get("content-length")
    if declared is not None:
        try:
            if int(declared) > MAX_BODY_BYTES:
                return JSONResponse(
                    status_code=413,
                    content={"detail": f"Request body exceeds {MAX_BODY_BYTES} bytes."},
                )
        except ValueError:
            return JSONResponse(status_code=400, content={"detail": "Invalid Content-Length header."})

    if request.method == "POST":
        total = 0
        chunks: list[bytes] = []
        async for chunk in request.stream():
            total += len(chunk)
            if total > MAX_BODY_BYTES:
                return JSONResponse(
                    status_code=413,
                    content={"detail": f"Request body exceeds {MAX_BODY_BYTES} bytes."},
                )
            chunks.append(chunk)
        request._body = b"".join(chunks)

    return await call_next(request)


# Added last, so it runs outermost and every answer (including 413/429) carries CORS headers.
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=_cors_origin_regex(),
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)


@app.get("/")
async def root() -> dict[str, str]:
    return {
        "service": "DarkLens backend",
        "status": "ok",
        "healthz": "/healthz",
        "docs": "/docs",
    }


@app.get("/healthz")
async def healthz() -> dict[str, object]:
    return {
        "status": "ok",
        "gemini": bool(os.environ.get("GEMINI_API_KEY", "").strip()),
        "model": get_model(),
    }


@app.post("/analyze", response_model=AnalyzeResponse)
async def analyze_route(request: AnalyzeRequest) -> AnalyzeResponse:
    return await analyze(request)


@app.post("/investigate", response_model=InvestigateResponse)
async def investigate_route(request: InvestigateRequest) -> InvestigateResponse:
    return await investigate_offer(request)


@app.get("/history/{product_key:path}", response_model=HistorySummary)
async def get_history_route(
    product_key: str,
    demo: bool = Query(default=False),
) -> HistorySummary:
    if not PRODUCT_KEY_RE.fullmatch(product_key):
        raise HTTPException(
            status_code=422,
            detail="product_key must be a 64-character lowercase SHA-256 hex digest.",
        )
    return get_history_store().get_summary(product_key, is_demo=demo)


@app.post("/history/observe", response_model=HistorySummary)
async def observe_history_route(
    observation: HistoryObservationRequest,
    request: Request,
) -> HistorySummary:
    client_ip = _client_ip(request)
    day_ist = (
        observation.observed_day_ist
        if observation.is_demo and observation.observed_day_ist
        else today_ist()
    )
    contributor_hash = make_contributor_hash(client_ip)
    return get_history_store().record_observation(
        observation,
        contributor_hash=contributor_hash,
        observed_day_ist=day_ist,
    )
