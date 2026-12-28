#!/usr/bin/env node
/**
 * Single-command cross-platform dev launcher (`npm run dev`).
 *
 * Discovers the project's `.venv` Python (or falls back to `python3`/`python`),
 * starts the FastAPI backend (`uvicorn backend.app:app`) and synthetic demo shop
 * server (`python -m demo.server`) in parallel, prefixes their logs, and shuts
 * both processes down cleanly on SIGINT / SIGTERM.
 */

import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

const BACKEND_PORT = String(process.env.PORT || "8000");
const DEMO_PORT = String(process.env.DEMO_PORT || "8080");

function findPython() {
  const candidates = [
    process.env.DARKLENS_PYTHON,
    process.platform === "win32"
      ? path.join(ROOT, ".venv", "Scripts", "python.exe")
      : path.join(ROOT, ".venv", "bin", "python"),
    "python3",
    "python",
  ].filter(Boolean);

  for (const candidate of candidates) {
    const isBare = !candidate.includes(path.sep) && !candidate.includes("/");
    if (!isBare && !fs.existsSync(candidate)) {
      continue;
    }
    const probe = spawnSync(candidate, ["--version"], { stdio: "ignore" });
    if (probe.status === 0) {
      return candidate;
    }
  }
  return null;
}

function pipePrefixed(stream, prefix, target) {
  let remainder = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    const lines = (remainder + chunk).split(/\r?\n/);
    remainder = lines.pop() ?? "";
    for (const line of lines) {
      target.write(`${prefix} ${line}\n`);
    }
  });
  stream.on("end", () => {
    if (remainder) {
      target.write(`${prefix} ${remainder}\n`);
      remainder = "";
    }
  });
}

function terminateChild(child) {
  if (!child || child.exitCode !== null || child.killed) {
    return;
  }
  if (process.platform === "win32" && child.pid) {
    spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    return;
  }
  try {
    child.kill("SIGTERM");
  } catch (_) {
    // Ignore already-exited child.
  }
}

function main() {
  const python = findPython();
  if (!python) {
    console.error(
      "Could not find Python 3.12+. Create a virtual environment first:\n" +
        "  python -m venv .venv\n" +
        "  .venv/Scripts/python -m pip install -r requirements-dev.txt  (Windows)\n" +
        "  .venv/bin/python -m pip install -r requirements-dev.txt      (macOS/Linux)",
    );
    process.exit(1);
  }

  console.log("Starting DarkLens local development stack...");
  console.log(`  Python:          ${python}`);
  console.log(`  Backend health:  http://127.0.0.1:${BACKEND_PORT}/healthz`);
  console.log(`  Backend OpenAPI: http://127.0.0.1:${BACKEND_PORT}/docs`);
  console.log(`  Demo shops:      http://127.0.0.1:${DEMO_PORT}/`);
  console.log(
    `  Sandbox note:    To open demo-sandbox.html without Chrome extension install, run "python -m http.server 8081" and visit http://localhost:8081/demo-sandbox.html`,
  );
  if (!process.env.GEMINI_API_KEY || !process.env.GEMINI_API_KEY.trim()) {
    console.log(
      "  Note:            GEMINI_API_KEY is not set — deterministic money & timer checks work, while Gemini wording checks will report 'failed'.",
    );
  }
  console.log("Press Ctrl+C to stop both services.\n");

  const backend = spawn(
    python,
    ["-m", "uvicorn", "backend.app:app", "--host", "127.0.0.1", "--port", BACKEND_PORT],
    { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] },
  );

  const demo = spawn(
    python,
    ["-m", "demo.server", "--host", "127.0.0.1", "--port", DEMO_PORT],
    { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] },
  );

  pipePrefixed(backend.stdout, "[backend]", process.stdout);
  pipePrefixed(backend.stderr, "[backend]", process.stderr);
  pipePrefixed(demo.stdout, "[demo]   ", process.stdout);
  pipePrefixed(demo.stderr, "[demo]   ", process.stderr);

  const children = [
    { name: "backend", proc: backend },
    { name: "demo", proc: demo },
  ];

  let shuttingDown = false;
  function shutdown(exitCode = 0) {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    for (const { proc } of children) {
      terminateChild(proc);
    }
    setTimeout(() => process.exit(exitCode), 150).unref();
  }

  for (const { name, proc } of children) {
    proc.on("error", (err) => {
      console.error(`[${name}] Failed to start: ${err.message}`);
      shutdown(1);
    });
    proc.on("exit", (code, signal) => {
      if (!shuttingDown) {
        console.error(
          `[${name}] Exited unexpectedly (${signal ? `signal ${signal}` : `code ${code}`}). Stopping sibling process.`,
        );
        shutdown(code && code !== 0 ? code : 1);
      }
    });
  }

  process.on("SIGINT", () => {
    console.log("\nStopping DarkLens services...");
    shutdown(0);
  });
  process.on("SIGTERM", () => {
    shutdown(0);
  });
}

main();
