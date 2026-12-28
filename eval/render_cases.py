"""Render HTML eval templates (`eval/pages/*.html`) to PNG screenshots (`eval/cases/*.png`).

Usage:
    python -m eval.render_cases
    python -m eval.render_cases --only hard_drip_assurance_levy
    python -m eval.render_cases --skip-existing
    python -m eval.render_cases --width 720 --height 540
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
PAGES_DIR = Path(__file__).resolve().parent / "pages"
CASES_DIR = Path(__file__).resolve().parent / "cases"


def _cft_executables(root: Path, version: str) -> list[Path]:
    if sys.platform == "win32":
        return [
            root / version / "chrome-win64" / "chrome.exe",
            root / version / "chrome-win32" / "chrome.exe",
        ]
    if sys.platform == "darwin":
        return [
            root
            / version
            / "chrome-mac-arm64"
            / "Google Chrome for Testing.app"
            / "Contents"
            / "MacOS"
            / "Google Chrome for Testing",
            root
            / version
            / "chrome-mac-x64"
            / "Google Chrome for Testing.app"
            / "Contents"
            / "MacOS"
            / "Google Chrome for Testing",
        ]
    return [root / version / "chrome-linux64" / "chrome"]


def chrome_candidates() -> list[Path]:
    """Return candidate Chrome/Chromium executable paths across Windows, macOS, and Linux."""
    candidates: list[Path] = []
    seen: set[str] = set()

    def push(path: Path | str | None) -> None:
        if not path:
            return
        resolved = str(path)
        if resolved not in seen:
            seen.add(resolved)
            candidates.append(Path(resolved))

    push(os.environ.get("DARKLENS_CHROME", "").strip())

    cft_roots = [
        ROOT_DIR / "chrome",
        Path.home() / ".omp" / "puppeteer" / "chrome",
        Path.home() / ".cache" / "puppeteer" / "chrome",
    ]
    for root in cft_roots:
        if not root.is_dir():
            continue
        for entry in sorted((p.name for p in root.iterdir()), reverse=True):
            for exe in _cft_executables(root, entry):
                push(exe)

    if sys.platform == "win32":
        local_app = os.environ.get("LOCALAPPDATA", "")
        program_files = os.environ.get("PROGRAMFILES", r"C:\Program Files")
        program_files_x86 = os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)")
        for base in (program_files, program_files_x86, local_app):
            if base:
                push(Path(base) / "Google" / "Chrome" / "Application" / "chrome.exe")
                push(Path(base) / "Chromium" / "Application" / "chrome.exe")
                push(Path(base) / "Microsoft" / "Edge" / "Application" / "msedge.exe")
    elif sys.platform == "darwin":
        push("/Applications/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing")
        push("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
        push("/Applications/Chromium.app/Contents/MacOS/Chromium")
    else:
        for name in ("chromium", "chromium-browser", "google-chrome", "google-chrome-stable"):
            push(shutil.which(name))
        for fixed in (
            "/usr/bin/chromium",
            "/usr/bin/chromium-browser",
            "/usr/bin/google-chrome",
            "/usr/bin/google-chrome-stable",
            "/snap/bin/chromium",
        ):
            push(fixed)

    return candidates


def find_chrome(explicit: Path | None = None) -> Path | None:
    """Return the first existing Chrome/Chromium binary, or None if unavailable."""
    if explicit is not None:
        return explicit if explicit.is_file() else None
    for candidate in chrome_candidates():
        if candidate.is_file():
            return candidate
    return None


def link_screenshot_in_case(case_path: Path, png_name: str) -> bool:
    """Set `"screenshot": png_name` in `case_path` if the JSON file exists. Returns True if updated."""
    if not case_path.is_file():
        return False
    data = json.loads(case_path.read_text(encoding="utf-8"))
    if data.get("screenshot") == png_name:
        return False

    ordered: dict[str, object] = {}
    inserted = False
    anchor = "difficulty" if "difficulty" in data else "honest"
    for key, value in data.items():
        if key == "screenshot":
            continue
        ordered[key] = value
        if key == anchor and not inserted:
            ordered["screenshot"] = png_name
            inserted = True
    if not inserted:
        ordered["screenshot"] = png_name

    case_path.write_text(json.dumps(ordered, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return True


def render_page(
    chrome: Path,
    html_path: Path,
    png_path: Path,
    *,
    width: int = 720,
    height: int = 540,
    timeout_seconds: float = 30.0,
) -> None:
    """Render one HTML template into a PNG screenshot using headless Chrome."""
    png_path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="darklens-render-") as profile_dir:
        cmd = [
            str(chrome),
            "--headless=new",
            "--disable-gpu",
            "--hide-scrollbars",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-background-networking",
            f"--user-data-dir={profile_dir}",
            f"--window-size={width},{height}",
            f"--screenshot={png_path.resolve()}",
        ]
        if sys.platform.startswith("linux") and (
            os.environ.get("CI") or (hasattr(os, "geteuid") and os.geteuid() == 0)
        ):
            cmd.extend(["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"])
        cmd.append(html_path.resolve().as_uri())

        completed = subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=timeout_seconds,
            check=False,
        )
        if completed.returncode != 0 or not png_path.is_file() or png_path.stat().st_size == 0:
            err = completed.stderr.decode("utf-8", errors="replace").strip()
            raise RuntimeError(f"Chrome failed to render {html_path.name} (rc={completed.returncode}): {err[:300]}")


def render_all(
    *,
    only: list[str] | None = None,
    width: int = 720,
    height: int = 540,
    chrome_path: Path | None = None,
    skip_existing: bool = False,
) -> tuple[int, int]:
    """Render all matching HTML templates and link screenshots in their JSON case files."""
    chrome = find_chrome(chrome_path)
    if chrome is None:
        raise FileNotFoundError("Chrome/Chromium binary not found; set DARKLENS_CHROME or install Chrome.")

    html_files = sorted(PAGES_DIR.glob("*.html"))
    if only:
        wanted = set(only)
        html_files = [p for p in html_files if p.stem in wanted]

    rendered = 0
    linked = 0
    for html_path in html_files:
        png_name = f"{html_path.stem}.png"
        png_path = CASES_DIR / png_name
        if not (skip_existing and png_path.is_file()):
            render_page(chrome, html_path, png_path, width=width, height=height)
            rendered += 1
            print(f"Rendered {png_path.relative_to(ROOT_DIR)} ({width}x{height})")
        if link_screenshot_in_case(CASES_DIR / f"{html_path.stem}.json", png_name):
            linked += 1
    return rendered, linked


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Render eval/pages/*.html templates into eval/cases/*.png.")
    parser.add_argument("--only", nargs="*", metavar="NAME", help="template stems to render (default: all)")
    parser.add_argument("--width", type=int, default=720, help="viewport width in CSS px (default: 720)")
    parser.add_argument("--height", type=int, default=540, help="viewport height in CSS px (default: 540)")
    parser.add_argument("--chrome", type=Path, help="explicit path to Chrome/Chromium binary")
    parser.add_argument("--skip-existing", action="store_true", help="skip rendering PNGs that already exist")
    args = parser.parse_args(argv)

    try:
        rendered, linked = render_all(
            only=args.only,
            width=args.width,
            height=args.height,
            chrome_path=args.chrome,
            skip_existing=args.skip_existing,
        )
    except FileNotFoundError as exc:
        print(f"WARNING: {exc}", file=sys.stderr)
        return 1

    print(f"Done: rendered {rendered} screenshot(s), linked {linked} case file(s).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
