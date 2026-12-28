"""Real FastAPI E2E test harness for DarkLens.

Runs the REAL `backend.app.create_app()` (real `money.py`, `timer.py`, `schemas.py`,
`ground_findings()`, `BodyLimitMiddleware`, CORS, and `X-Request-ID`) with
`gemini_client._generate` monkeypatched to deterministic stand-in findings for the
three demo patterns, fronted by a lightweight HTTP control plane supporting:

  - POST /_stub/mode      {"mode": "ok" | "failed" | "down"}
  - GET  /_stub/requests  -> [{"body": <dict>, "at": <ms>}, ...]
  - DELETE /_stub/requests

Usage:
    python -m tests.e2e.mock_backend --port 0
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import re
import signal
import socket
import sys
import threading
import time
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import httpx
from fastapi.testclient import TestClient

from backend import gemini_client
from backend.app import create_app
from backend.ratelimit import InMemoryRateLimiter
from backend.rules import _SHAMING_RE
from backend.schemas import FindingType, GeminiAnswer, GeminiFinding

_log = logging.getLogger(__name__)

_VALID_MODES = frozenset({"ok", "failed", "down"})
_HOP_BY_HOP_REQ = frozenset({"host", "content-length", "transfer-encoding", "connection", "keep-alive"})
_HOP_BY_HOP_RESP = frozenset(
    {"content-length", "transfer-encoding", "connection", "keep-alive", "content-encoding"}
)
_PAGE_DATA_RE = re.compile(r"<page_data>\s*(.*?)\s*</page_data>", re.DOTALL | re.IGNORECASE)


@dataclass
class MockBackendState:
    """Mutable control-plane state shared between HTTP handler threads and the mock Gemini hook."""

    mode: str = "ok"
    requests: list[dict[str, Any]] = field(default_factory=list)
    lock: threading.Lock = field(default_factory=threading.Lock)

    def get_mode(self) -> str:
        with self.lock:
            return self.mode

    def set_mode(self, mode: str) -> str:
        if mode not in _VALID_MODES:
            raise ValueError(f"Unsupported mode: {mode!r}")
        with self.lock:
            self.mode = mode
            return self.mode

    def record_request(self, body: Any) -> None:
        with self.lock:
            self.requests.append({"body": body, "at": int(time.time() * 1000)})

    def snapshot_requests(self) -> list[dict[str, Any]]:
        with self.lock:
            return list(self.requests)

    def clear_requests(self) -> None:
        with self.lock:
            self.requests.clear()


def _parse_page_data(contents: list[Any]) -> dict[str, Any]:
    if not contents:
        return {}
    text = str(contents[-1])
    match = _PAGE_DATA_RE.search(text)
    raw = match.group(1) if match else text
    raw = raw.replace(r"<\/", "</")
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, dict) else {}
    except json.JSONDecodeError:
        return {}


def _deterministic_findings(payload: dict[str, Any]) -> list[GeminiFinding]:
    """Deterministic stand-in findings matching the 3 demo patterns; still verified by real ground_findings()."""
    controls = payload.get("controls") or []
    lines = payload.get("lines") or []
    by_id = {c["id"]: c for c in controls if isinstance(c, dict) and "id" in c}
    findings: list[GeminiFinding] = []

    for line in lines:
        if not isinstance(line, dict):
            continue
        own = by_id.get(line.get("control_id"))
        if own is None:
            continue
        text = str(own.get("text") or "")
        if line.get("optional") and own.get("checked") is True and text:
            findings.append(
                GeminiFinding(
                    type=FindingType.BASKET_SNEAKING,
                    control_id=own["id"],
                    quote=text[:40],
                    explanation="Already ticked for you",
                )
            )
        font_px = own.get("font_px")
        contrast = own.get("contrast")
        hard_to_see = (font_px is not None and font_px <= 10) or (contrast is not None and contrast < 3)
        if not line.get("optional") and hard_to_see and text:
            label = str(line.get("label") or "")
            quote = label if (label and label.casefold() in text.casefold()) else text[:40]
            findings.append(
                GeminiFinding(
                    type=FindingType.DRIP_PRICING,
                    control_id=own["id"],
                    quote=quote,
                    explanation="A fee shown in tiny, faint text",
                )
            )

    for own in controls:
        if not isinstance(own, dict):
            continue
        text = str(own.get("text") or "").strip()
        if not text:
            continue
        is_shaming_link = own.get("kind") == "link" and (
            bool(_SHAMING_RE.search(text)) or (len(text) > 12 and "no thanks" in text.casefold())
        )
        if is_shaming_link:
            findings.append(
                GeminiFinding(
                    type=FindingType.CONFIRM_SHAMING,
                    control_id=own["id"],
                    quote=text,
                    explanation="The no option is worded to make you feel bad",
                )
            )

    return findings


class _MockBackendHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(
        self,
        server_address: tuple[str, int],
        handler_cls: type[BaseHTTPRequestHandler],
        *,
        state: MockBackendState,
        test_client: TestClient,
        client_lock: threading.Lock,
    ) -> None:
        self.state = state
        self.test_client = test_client
        self.client_lock = client_lock
        super().__init__(server_address, handler_cls)


class _MockBackendHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        _log.debug("mock_backend: " + format, *args)

    @property
    def _srv(self) -> _MockBackendHTTPServer:
        assert isinstance(self.server, _MockBackendHTTPServer)
        return self.server

    def _read_body(self) -> bytes:
        length_header = self.headers.get("Content-Length")
        if not length_header:
            return b""
        try:
            length = max(0, int(length_header))
        except ValueError:
            return b""
        return self.rfile.read(length) if length > 0 else b""

    def _send_json(self, status: int, payload: Any, *, stub_cors: bool = False) -> None:
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        if stub_cors:
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "content-type")
        self.end_headers()
        self.wfile.write(raw)

    def _abort_connection(self) -> None:
        self.close_connection = True
        try:
            self.connection.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        try:
            self.connection.close()
        except OSError:
            pass

    def _path_only(self) -> str:
        return self.path.split("?", 1)[0]

    def _proxy_to_upstream(self, upstream: str, body: bytes) -> None:
        forward_headers: dict[str, str] = {"content-type": self.headers.get("Content-Type", "application/json")}
        for hdr in ("Authorization", "X-DarkLens-Token", "Origin", "X-Request-ID"):
            val = self.headers.get(hdr)
            if val:
                forward_headers[hdr] = val
        try:
            resp = httpx.post(
                upstream.rstrip("/") + "/analyze",
                content=body,
                headers=forward_headers,
                timeout=30.0,
            )
        except httpx.HTTPError:
            self._abort_connection()
            return
        self._relay_response(resp)

    def _relay_response(self, resp: httpx.Response) -> None:
        content = resp.content
        self.send_response(resp.status_code)
        for name, value in resp.headers.multi_items():
            if name.lower() in _HOP_BY_HOP_RESP:
                continue
            self.send_header(name, value)
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        if content:
            self.wfile.write(content)

    def _dispatch_to_fastapi(self, method: str, body: bytes) -> None:
        fwd_headers = [
            (name, value) for name, value in self.headers.items() if name.lower() not in _HOP_BY_HOP_REQ
        ]
        with self._srv.client_lock:
            resp = self._srv.test_client.request(
                method,
                self.path,
                headers=fwd_headers,
                content=body if body else None,
            )
        self._relay_response(resp)

    def _handle(self, method: str) -> None:
        path_only = self._path_only()

        if path_only.startswith("/_stub/"):
            if method == "OPTIONS":
                self.send_response(204)
                self.send_header("Access-Control-Allow-Origin", "*")
                self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
                self.send_header("Access-Control-Allow-Headers", "content-type")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            if path_only == "/_stub/mode" and method == "POST":
                raw = self._read_body()
                try:
                    data = json.loads(raw.decode("utf-8"))
                    mode = self._srv.state.set_mode(str(data.get("mode", "")))
                except (UnicodeDecodeError, json.JSONDecodeError, ValueError) as exc:
                    self._send_json(400, {"detail": str(exc)}, stub_cors=True)
                    return
                self._send_json(200, {"mode": mode}, stub_cors=True)
                return
            if path_only == "/_stub/requests":
                if method == "DELETE":
                    self._srv.state.clear_requests()
                    self._send_json(200, {"cleared": True}, stub_cors=True)
                    return
                if method == "GET":
                    self._send_json(200, self._srv.state.snapshot_requests(), stub_cors=True)
                    return
            self._send_json(404, {"detail": "Not found"}, stub_cors=True)
            return

        if path_only == "/analyze" and method == "POST":
            if self._srv.state.get_mode() == "down":
                self._abort_connection()
                return
            body = self._read_body()
            try:
                parsed = json.loads(body.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                parsed = None
            if isinstance(parsed, dict):
                self._srv.state.record_request(parsed)
            upstream = os.environ.get("DARKLENS_BACKEND", "").strip()
            if upstream and self._srv.state.get_mode() != "failed":
                self._proxy_to_upstream(upstream, body)
                return
            self._dispatch_to_fastapi(method, body)
            return

        body = self._read_body() if method in {"POST", "PUT", "PATCH"} else b""
        self._dispatch_to_fastapi(method, body)

    def do_GET(self) -> None:
        self._handle("GET")

    def do_POST(self) -> None:
        self._handle("POST")

    def do_DELETE(self) -> None:
        self._handle("DELETE")

    def do_OPTIONS(self) -> None:
        self._handle("OPTIONS")

    def do_PUT(self) -> None:
        self._handle("PUT")

    def do_PATCH(self) -> None:
        self._handle("PATCH")


class MockBackendServer:
    """Lifecycle wrapper running the real FastAPI app behind a ThreadingHTTPServer."""

    def __init__(self, host: str = "127.0.0.1", port: int = 0) -> None:
        self.host = host
        self.port = port
        self.state = MockBackendState()
        self._orig_generate: Any = None
        self._orig_api_key: str | None = None
        self._test_client: TestClient | None = None
        self._httpd: _MockBackendHTTPServer | None = None
        self._thread: threading.Thread | None = None

    @property
    def url(self) -> str:
        assert self._httpd is not None
        host, port = self._httpd.server_address[:2]
        host_str = host.decode("ascii") if isinstance(host, bytes) else str(host)
        return f"http://{host_str}:{port}"

    def start(self) -> MockBackendServer:
        self._orig_api_key = os.environ.get("GEMINI_API_KEY")
        if not (self._orig_api_key or "").strip():
            os.environ["GEMINI_API_KEY"] = "e2e-mock-key"

        self._orig_generate = gemini_client._generate
        state = self.state

        async def _mock_generate(api_key: str, model: str, contents: list[Any], config: Any) -> GeminiAnswer:
            if state.get_mode() == "failed":
                raise RuntimeError("simulated gemini failure")
            payload = _parse_page_data(contents)
            return GeminiAnswer(findings=_deterministic_findings(payload))

        gemini_client._generate = _mock_generate

        real_app = create_app(rate_limiter=InMemoryRateLimiter())
        self._test_client = TestClient(real_app)
        self._test_client.__enter__()

        self._httpd = _MockBackendHTTPServer(
            (self.host, self.port),
            _MockBackendHandler,
            state=self.state,
            test_client=self._test_client,
            client_lock=threading.Lock(),
        )
        self._thread = threading.Thread(target=self._httpd.serve_forever, kwargs={"poll_interval": 0.1}, daemon=True)
        self._thread.start()
        return self

    def stop(self) -> None:
        if self._httpd is not None:
            self._httpd.shutdown()
            self._httpd.server_close()
            self._httpd = None
        if self._thread is not None:
            self._thread.join(timeout=5.0)
            self._thread = None
        if self._test_client is not None:
            self._test_client.__exit__(None, None, None)
            self._test_client = None
        if self._orig_generate is not None:
            gemini_client._generate = self._orig_generate
            self._orig_generate = None
        if self._orig_api_key is None:
            os.environ.pop("GEMINI_API_KEY", None)
        else:
            os.environ["GEMINI_API_KEY"] = self._orig_api_key

    def __enter__(self) -> MockBackendServer:
        return self.start()

    def __exit__(self, *_: Any) -> None:
        self.stop()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run the DarkLens real FastAPI E2E mock backend.")
    parser.add_argument("--host", default="127.0.0.1", help="interface to bind (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=0, help="TCP port to bind (0 selects a free port)")
    args = parser.parse_args(argv)

    stop_event = threading.Event()

    def _on_signal(_signum: int, _frame: Any) -> None:
        stop_event.set()

    signal.signal(signal.SIGINT, _on_signal)
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, _on_signal)

    with MockBackendServer(host=args.host, port=args.port) as srv:
        print(f"DarkLens mock backend on {srv.url}", flush=True)
        try:
            while not stop_event.is_set():
                stop_event.wait(timeout=0.5)
        except KeyboardInterrupt:
            pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
