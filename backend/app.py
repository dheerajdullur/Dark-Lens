"""DarkLens backend: `GET /healthz` and `POST /analyze` (see README for the JSON contract)."""

from __future__ import annotations

import logging
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from backend.analyze import analyze
from backend.gemini_client import get_model, load
from backend.schemas import MAX_BODY_BYTES, AnalyzeRequest, AnalyzeResponse

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    load()
    yield


app = FastAPI(title="DarkLens backend", docs_url="/docs", redoc_url=None, lifespan=lifespan)


@app.middleware("http")
async def body_limit(request: Request, call_next):
    """Answer 413 above MAX_BODY_BYTES, before anything parses the body."""
    declared = request.headers.get("content-length")
    too_large = False
    if declared is not None:
        try:
            too_large = int(declared) > MAX_BODY_BYTES
        except ValueError:
            return JSONResponse(status_code=400, content={"detail": "Invalid Content-Length header."})
    if not too_large:
        too_large = len(await request.body()) > MAX_BODY_BYTES
    if too_large:
        return JSONResponse(
            status_code=413,
            content={"detail": f"Request body exceeds {MAX_BODY_BYTES} bytes."},
        )
    return await call_next(request)


# Added last, so it runs outermost and every answer (including 413) carries CORS headers.
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"^chrome-extension://[a-p]{32}$",
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)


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
