"""Local static server for the DarkLens demo pages.

Run from the project root:  python -m demo.server
Serves this folder on http://127.0.0.1:8080/ and never lets the browser cache a page,
so a reload always runs the page's script from scratch. --port 0 picks any free port
and the first line printed gives the address.
"""

from __future__ import annotations

import argparse
import functools
import http.server
from pathlib import Path

DEMO_DIR = Path(__file__).resolve().parent


class DemoRequestHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


def main() -> None:
    parser = argparse.ArgumentParser(description="DarkLens demo pages")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8080)
    args = parser.parse_args()

    handler = functools.partial(DemoRequestHandler, directory=str(DEMO_DIR))
    server = http.server.ThreadingHTTPServer((args.host, args.port), handler)
    print(f"DarkLens demo pages on http://{args.host}:{server.server_address[1]}/", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
