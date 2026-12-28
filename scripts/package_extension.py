"""Package the DarkLens Chrome extension into a clean, validated zip archive.

Uses only the Python standard library.
"""

from __future__ import annotations

import argparse
import json
import sys
import zipfile
from pathlib import Path
from urllib.parse import urlparse

REPO_ROOT = Path(__file__).resolve().parent.parent
RUNTIME_DIRS = ("extension", "ui", "services")
PREVIEW_FILES = ("preview.html", "preview-boot.js")
LOOPBACK_HOSTS = {"127.0.0.1", "localhost"}
LOOPBACK_PATTERNS = {"http://127.0.0.1:8080/*", "http://127.0.0.1:8000/*"}
FORBIDDEN_DIRS = {".git", ".venv", "demo", "tests", "eval", "backend", "data", "__pycache__"}
FORBIDDEN_SUFFIXES = {".md", ".zip", ".pyc", ".pyo"}
CONFIG_REL = "extension/core/config.js"
MANIFEST_REL = "manifest.json"


def validate_backend_url(raw_url: str) -> tuple[str, str, bool]:
    """Validate --backend-url and return (normalized_url, host_pattern, is_loopback)."""
    url = raw_url.strip().rstrip("/")
    parsed = urlparse(url)
    if parsed.scheme not in ("https", "http") or not parsed.netloc or not parsed.hostname:
        raise ValueError(
            f"Invalid --backend-url {raw_url!r}: expected https://... or http://127.0.0.1:... / http://localhost:..."
        )
    if parsed.path not in ("", "/") or parsed.query or parsed.fragment:
        raise ValueError(
            f"Invalid --backend-url {raw_url!r}: pass the origin URL without path, query, or fragment."
        )
    is_loopback = parsed.hostname in LOOPBACK_HOSTS
    if parsed.scheme == "http" and not is_loopback:
        raise ValueError(
            f"Invalid --backend-url {raw_url!r}: http:// is only allowed for 127.0.0.1 or localhost; use https://."
        )
    normalized = f"{parsed.scheme}://{parsed.netloc}"
    pattern = f"{normalized}/*"
    return normalized, pattern, is_loopback


def collect_runtime_files(root: Path, prod: bool) -> list[tuple[Path, str]]:
    """Return sorted list of (abs_path, arcname) runtime files."""
    files: list[tuple[Path, str]] = []

    manifest_path = root / MANIFEST_REL
    if not manifest_path.is_file():
        raise FileNotFoundError(f"Missing {MANIFEST_REL} in {root}")
    files.append((manifest_path, MANIFEST_REL))

    if not prod:
        for rel in PREVIEW_FILES:
            p = root / rel
            if p.is_file():
                files.append((p, rel))

    for dirname in RUNTIME_DIRS:
        base = root / dirname
        if not base.is_dir():
            continue
        for p in sorted(base.rglob("*")):
            if not p.is_file():
                continue
            rel = p.relative_to(root)
            if any(part in FORBIDDEN_DIRS for part in rel.parts):
                continue
            if p.suffix.lower() in FORBIDDEN_SUFFIXES:
                continue
            if p.name in (".DS_Store", "Thumbs.db"):
                continue
            files.append((p, rel.as_posix()))

    files.sort(key=lambda item: item[1])
    return files


def build_manifest(raw_manifest: str, backend_pattern: str | None, is_loopback: bool, prod: bool) -> str:
    manifest = json.loads(raw_manifest)
    host_perms: list[str] = list(manifest.get("host_permissions") or [])

    if prod and not is_loopback:
        host_perms = [p for p in host_perms if p not in LOOPBACK_PATTERNS]

    if backend_pattern and backend_pattern not in host_perms:
        host_perms.append(backend_pattern)

    manifest["host_permissions"] = host_perms
    return json.dumps(manifest, indent=2) + "\n"


def build_config_js(backend_url: str) -> str:
    return (
        "/* Where the backend listens. The laptop backend and the Cloud Run service answer the same two routes. */\n"
        "globalThis.DarkLensConfig = {\n"
        f"  backendUrl: {json.dumps(backend_url)}\n"
        "};\n"
    )


def validate_zip(zip_path: Path, prod: bool) -> tuple[int, float]:
    with zipfile.ZipFile(zip_path, "r") as zf:
        names = set(zf.namelist())

        if MANIFEST_REL not in names:
            raise ValueError(f"Zip is missing {MANIFEST_REL}")

        manifest = json.loads(zf.read(MANIFEST_REL).decode("utf-8"))

        icon_paths: list[str] = []
        if isinstance(manifest.get("icons"), dict):
            icon_paths.extend(manifest["icons"].values())
        action = manifest.get("action")
        if isinstance(action, dict) and isinstance(action.get("default_icon"), dict):
            icon_paths.extend(action["default_icon"].values())

        if not icon_paths:
            raise ValueError("manifest.json declares no icons")

        for icon_rel in sorted(set(icon_paths)):
            if icon_rel not in names:
                raise ValueError(f"Icon declared in manifest.json missing from zip: {icon_rel}")

        sw = manifest.get("background", {}).get("service_worker")
        if sw and sw not in names:
            raise ValueError(f"Service worker missing from zip: {sw}")

        sidepanel = manifest.get("side_panel", {}).get("default_path")
        if sidepanel and sidepanel not in names:
            raise ValueError(f"Side panel HTML missing from zip: {sidepanel}")

        if prod:
            for rel in PREVIEW_FILES:
                if rel in names:
                    raise ValueError(f"Production zip must not include {rel}")

        for name in sorted(names):
            parts = name.split("/")
            if any(part in FORBIDDEN_DIRS for part in parts):
                raise ValueError(f"Forbidden directory included in zip: {name}")
            if Path(name).suffix.lower() in FORBIDDEN_SUFFIXES:
                raise ValueError(f"Forbidden file type included in zip: {name}")

        bad = zf.testzip()
        if bad is not None:
            raise ValueError(f"Corrupt zip entry: {bad}")

        file_count = len(names)

    size_kb = zip_path.stat().st_size / 1024.0
    return file_count, size_kb


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Package the DarkLens Chrome extension into a zip.")
    parser.add_argument(
        "--backend-url",
        default=None,
        help="Optional backend origin URL (https://... or http://127.0.0.1:... / http://localhost:...).",
    )
    parser.add_argument(
        "--out",
        default="dist/darklens-extension.zip",
        help="Output zip path (default: dist/darklens-extension.zip).",
    )
    parser.add_argument(
        "--prod",
        action="store_true",
        help="Omit preview files and strip localhost host_permissions (unless --backend-url is loopback).",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)

    backend_url: str | None = None
    backend_pattern: str | None = None
    is_loopback = False
    if args.backend_url is not None:
        try:
            backend_url, backend_pattern, is_loopback = validate_backend_url(args.backend_url)
        except ValueError as exc:
            print(f"ERROR: {exc}", file=sys.stderr)
            return 1

    out_path = Path(args.out)
    if not out_path.is_absolute():
        out_path = REPO_ROOT / out_path
    out_path.parent.mkdir(parents=True, exist_ok=True)

    try:
        entries = collect_runtime_files(REPO_ROOT, prod=args.prod)
        raw_manifest = (REPO_ROOT / MANIFEST_REL).read_text(encoding="utf-8")
        manifest_text = build_manifest(raw_manifest, backend_pattern, is_loopback, prod=args.prod)
        config_text = build_config_js(backend_url) if backend_url else None

        with zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for abs_path, arcname in entries:
                if arcname == MANIFEST_REL:
                    zf.writestr(arcname, manifest_text.encode("utf-8"))
                elif arcname == CONFIG_REL and config_text is not None:
                    zf.writestr(arcname, config_text.encode("utf-8"))
                else:
                    zf.write(abs_path, arcname)

        count, size_kb = validate_zip(out_path, prod=args.prod)
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    mode = "prod" if args.prod else "dev"
    print(f"Packaged DarkLens ({mode}): {out_path} ({count} files, {size_kb:.1f} KB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
