"""DarkLens HTTP backend: `GET /healthz`, `GET /readyz`, and `POST /analyze`."""

from __future__ import annotations

import hmac
import json
import logging
import os
import re
import time
import uuid
from collections import defaultdict, deque
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from backend.analyze import analyze
from backend.gemini_client import close, get_model, load
from backend.ratelimit import (
    InMemoryRateLimiter,
    RateLimiter,
    RateLimiterUnavailableError,
    build_rate_limiter,
)
from backend.schemas import MAX_BODY_BYTES, AnalyzeRequest, AnalyzeResponse

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
_log = logging.getLogger(__name__)

_WINDOW_SECONDS = 60.0
_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
_rate_limiter: RateLimiter = build_rate_limiter(_WINDOW_SECONDS)
_hits: dict[str, deque[float]] = (
    _rate_limiter._hits if isinstance(_rate_limiter, InMemoryRateLimiter) else defaultdict(deque)
)


def _parse_int_env(name: str, default: int) -> int:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError:
        _log.warning("Invalid integer for %s=%r; falling back to %d", name, raw, default)
        return default


def _is_truthy_env(name: str) -> bool:
    return os.environ.get(name, "").strip().lower() in {"1", "true", "yes", "on"}


_INITIAL_RATE_LIMIT_PER_MIN = _parse_int_env("RATE_LIMIT_PER_MIN", 60)
_RATE_LIMIT_PER_MIN = _INITIAL_RATE_LIMIT_PER_MIN


def _effective_rate_limit(override: int | None) -> int:
    if override is not None:
        return override
    if _RATE_LIMIT_PER_MIN != _INITIAL_RATE_LIMIT_PER_MIN:
        return _RATE_LIMIT_PER_MIN
    return _parse_int_env("RATE_LIMIT_PER_MIN", _RATE_LIMIT_PER_MIN)


def _cors_origin_regex() -> str:
    ext_id = os.environ.get("ALLOWED_EXTENSION_ID", "").strip().lower()
    if ext_id and re.fullmatch(r"[a-p]{32}", ext_id):
        return rf"^chrome-extension://{ext_id}$"
    return r"^chrome-extension://[a-p]{32}$"


def _header(scope: Scope, target: bytes) -> str | None:
    for name, value in scope.get("headers", ()):
        if name.lower() == target:
            return value.decode("latin-1")
    return None


def _resolve_request_id(scope: Scope) -> str:
    incoming = (_header(scope, b"x-request-id") or "").strip()
    if incoming and _REQUEST_ID_RE.fullmatch(incoming):
        return incoming
    return uuid.uuid4().hex[:16]


def _client_ip(scope: Scope) -> str:
    if _is_truthy_env("TRUST_PROXY_HEADERS"):
        forwarded = _header(scope, b"x-forwarded-for")
        if forwarded:
            parts = [part.strip() for part in forwarded.split(",") if part.strip()]
            if parts:
                # Read from the right using trusted proxy hop count (default 1, e.g. Cloud Run GFE)
                # so attacker-supplied leftmost X-Forwarded-For values cannot spoof rate-limit buckets.
                hops = max(1, _parse_int_env("TRUST_PROXY_HOPS", 1))
                idx = max(0, len(parts) - hops)
                return parts[idx]
    client = scope.get("client")
    if client and client[0]:
        return str(client[0])
    return "unknown"


def _extract_api_token(scope: Scope) -> str:
    direct = (_header(scope, b"x-darklens-token") or "").strip()
    if direct:
        return direct
    auth = (_header(scope, b"authorization") or "").strip()
    if auth:
        parts = auth.split(None, 1)
        if len(parts) == 2 and parts[0].lower() == "bearer":
            return parts[1].strip()
    return ""


class BodyLimitMiddleware:
    """Pure ASGI middleware enforcing MAX_BODY_BYTES on declared and streamed request bodies."""

    def __init__(self, app: ASGIApp, max_body_bytes: int = MAX_BODY_BYTES) -> None:
        self.app = app
        self.max_body_bytes = max_body_bytes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        for name, value in scope.get("headers", ()):
            if name.lower() == b"content-length":
                try:
                    declared = int(value.decode("latin-1").strip())
                except ValueError:
                    response = JSONResponse(status_code=400, content={"detail": "Invalid Content-Length header."})
                    await response(scope, receive, send)
                    return
                if declared < 0:
                    response = JSONResponse(status_code=400, content={"detail": "Invalid Content-Length header."})
                    await response(scope, receive, send)
                    return
                if declared > self.max_body_bytes:
                    response = JSONResponse(
                        status_code=413,
                        content={"detail": f"Request body exceeds {self.max_body_bytes} bytes."},
                    )
                    await response(scope, receive, send)
                    return

        if scope.get("method", "").upper() not in {"POST", "PUT", "PATCH"}:
            await self.app(scope, receive, send)
            return

        content_encoding = _header(scope, b"content-encoding")
        if content_encoding is not None:
            encodings = [tok.strip().lower() for tok in content_encoding.split(",") if tok.strip()]
            if any(enc != "identity" for enc in encodings):
                response = JSONResponse(
                    status_code=415,
                    content={"detail": "Unsupported Content-Encoding."},
                )
                await response(scope, receive, send)
                return

        if scope.get("path", "") == "/analyze":
            content_type = _header(scope, b"content-type")
            media_type = content_type.split(";", 1)[0].strip().lower() if content_type is not None else ""
            if media_type != "application/json":
                response = JSONResponse(
                    status_code=415,
                    content={"detail": "Content-Type must be application/json."},
                )
                await response(scope, receive, send)
                return

        total = 0
        chunks: list[bytes] = []
        disconnected = False
        while True:
            message = await receive()
            msg_type = message["type"]
            if msg_type == "http.disconnect":
                disconnected = True
                break
            if msg_type != "http.request":
                continue
            chunk = message.get("body", b"")
            if chunk:
                total += len(chunk)
                if total > self.max_body_bytes:
                    response = JSONResponse(
                        status_code=413,
                        content={"detail": f"Request body exceeds {self.max_body_bytes} bytes."},
                    )
                    await response(scope, receive, send)
                    return
                chunks.append(chunk)
            if not message.get("more_body", False):
                break

        body = b"".join(chunks)
        sent_body = False

        async def replay_receive() -> Message:
            nonlocal sent_body
            if not sent_body:
                sent_body = True
                if disconnected and not body:
                    return {"type": "http.disconnect"}
                return {"type": "http.request", "body": body, "more_body": False}
            return await receive()

        await self.app(scope, replay_receive, send)


class AuthAndRateLimitMiddleware:
    """Pure ASGI middleware for per-IP rate limiting and optional API token auth on /analyze."""

    def __init__(
        self,
        app: ASGIApp,
        rate_limit: int | None = None,
        rate_limiter: RateLimiter | None = None,
    ) -> None:
        self.app = app
        self.rate_limit = rate_limit
        self.rate_limiter = rate_limiter

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        path = scope.get("path", "")
        method = scope.get("method", "").upper()

        limit = _effective_rate_limit(self.rate_limit)
        if limit > 0 and method == "POST" and path == "/analyze":
            limiter = self.rate_limiter if self.rate_limiter is not None else _rate_limiter
            try:
                allowed = await limiter.allow(_client_ip(scope), limit)
            except RateLimiterUnavailableError:
                response = JSONResponse(
                    status_code=503,
                    content={"detail": "Rate limiter unavailable."},
                    headers={"Retry-After": "5"},
                )
                await response(scope, receive, send)
                return
            if not allowed:
                response = JSONResponse(
                    status_code=429,
                    content={"detail": "Rate limit exceeded."},
                    headers={"Retry-After": str(int(_WINDOW_SECONDS))},
                )
                await response(scope, receive, send)
                return

        if method == "POST" and path == "/analyze":
            expected = os.environ.get("DARKLENS_API_TOKEN", "").strip()
            if expected:
                provided = _extract_api_token(scope)
                if not provided or not hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8")):
                    response = JSONResponse(status_code=401, content={"detail": "Invalid or missing API token."})
                    await response(scope, receive, send)
                    return

        await self.app(scope, receive, send)


class RequestContextMiddleware:
    """Attach X-Request-ID to every HTTP response and log structured request telemetry."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        request_id = _resolve_request_id(scope)
        started = time.perf_counter()
        status_code = 500

        async def send_with_request_id(message: Message) -> None:
            nonlocal status_code
            if message["type"] == "http.response.start":
                status_code = int(message["status"])
                headers = list(message.get("headers", ()))
                lower_names = {name.lower() for name, _ in headers}
                if b"x-request-id" not in lower_names:
                    headers.append((b"x-request-id", request_id.encode("ascii")))
                if b"x-content-type-options" not in lower_names:
                    headers.append((b"x-content-type-options", b"nosniff"))
                if scope.get("path", "") in {"/analyze", "/healthz", "/readyz"} and b"cache-control" not in lower_names:
                    headers.append((b"cache-control", b"no-store"))
                message = {**message, "headers": headers}
            await send(message)

        try:
            await self.app(scope, receive, send_with_request_id)
        finally:
            _log.info(
                "%s",
                json.dumps(
                    {
                        "event": "http_request",
                        "request_id": request_id,
                        "method": scope.get("method", ""),
                        "path": scope.get("path", ""),
                        "status_code": status_code,
                        "latency_ms": round((time.perf_counter() - started) * 1000, 1),
                    },
                    separators=(",", ":"),
                ),
            )


@asynccontextmanager
async def lifespan(application: FastAPI) -> AsyncIterator[None]:
    if not os.environ.get("ALLOWED_EXTENSION_ID", "").strip():
        _log.warning(
            "ALLOWED_EXTENSION_ID is not set; CORS allows any chrome-extension:// origin. "
            "Set ALLOWED_EXTENSION_ID before exposing this backend publicly."
        )
    load()
    try:
        yield
    finally:
        try:
            await close()
        finally:
            limiter = getattr(application.state, "rate_limiter", None)
            seen: set[int] = set()
            for candidate in (limiter, _rate_limiter):
                if candidate is None or id(candidate) in seen:
                    continue
                seen.add(id(candidate))
                aclose = getattr(candidate, "aclose", None)
                if callable(aclose):
                    await aclose()


def create_app(
    *,
    rate_limit: int | None = None,
    max_body_bytes: int = MAX_BODY_BYTES,
    rate_limiter: RateLimiter | None = None,
) -> FastAPI:
    """Build a configured DarkLens FastAPI application."""
    application = FastAPI(title="DarkLens backend", docs_url="/docs", redoc_url=None, lifespan=lifespan)
    if rate_limiter is not None:
        application.state.rate_limiter = rate_limiter

    # Added from innermost to outermost so CORSMiddleware wraps every response
    # (including 400/401/413/415/429/503).
    application.add_middleware(BodyLimitMiddleware, max_body_bytes=max_body_bytes)
    application.add_middleware(AuthAndRateLimitMiddleware, rate_limit=rate_limit, rate_limiter=rate_limiter)
    application.add_middleware(RequestContextMiddleware)
    application.add_middleware(
        CORSMiddleware,
        allow_origin_regex=_cors_origin_regex(),
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type", "X-DarkLens-Token", "Authorization"],
        expose_headers=["X-Request-ID", "Retry-After"],
    )

    @application.get("/healthz")
    async def healthz() -> dict[str, object]:
        return {
            "status": "ok",
            "gemini": bool(os.environ.get("GEMINI_API_KEY", "").strip()),
            "model": get_model(),
        }

    @application.get("/readyz")
    async def readyz() -> dict[str, object]:
        return {
            "status": "ready",
            "gemini": bool(os.environ.get("GEMINI_API_KEY", "").strip()),
            "model": get_model(),
            "auth_required": bool(os.environ.get("DARKLENS_API_TOKEN", "").strip()),
        }

    @application.post("/analyze", response_model=AnalyzeResponse)
    async def analyze_route(request: AnalyzeRequest) -> AnalyzeResponse:
        return await analyze(request)

    return application


app = create_app()
