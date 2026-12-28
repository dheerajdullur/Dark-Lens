"use strict";
/* Small Chrome DevTools Protocol driver for the end-to-end tests.
 * Node's built-in WebSocket and fetch only: no npm packages.
 * Every browser it starts gets its own temporary profile and is stopped by its own PID. */

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

function cftExecutablesForVersion(root, version) {
  if (process.platform === "win32") {
    return [
      path.join(root, version, "chrome-win64", "chrome.exe"),
      path.join(root, version, "chrome-win32", "chrome.exe"),
    ];
  }
  if (process.platform === "darwin") {
    return [
      path.join(root, version, "chrome-mac-arm64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"),
      path.join(root, version, "chrome-mac-x64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"),
    ];
  }
  return [
    path.join(root, version, "chrome-linux64", "chrome"),
  ];
}

function findOnPath(names) {
  const pathEnv = process.env.PATH || "";
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const found = [];
  for (const name of names) {
    for (const dir of dirs) {
      const full = path.join(dir, name);
      if (fs.existsSync(full)) {
        found.push(full);
        break;
      }
    }
  }
  return found;
}

function buildChromeCandidates() {
  const candidates = [];
  const pushUnique = (candidate) => {
    if (candidate && !candidates.includes(candidate)) {
      candidates.push(candidate);
    }
  };

  pushUnique(process.env.DARKLENS_CHROME);

  // `npx @puppeteer/browsers install chrome@stable` puts Chrome for Testing in ./chrome.
  const cftRoots = [
    path.resolve(__dirname, "..", "..", "chrome"),
    path.join(os.homedir(), ".omp", "puppeteer", "chrome"),
    path.join(os.homedir(), ".cache", "puppeteer", "chrome"),
  ];
  for (const root of cftRoots) {
    if (!fs.existsSync(root)) {
      continue;
    }
    const versions = fs.readdirSync(root).sort().reverse();
    for (const version of versions) {
      for (const exe of cftExecutablesForVersion(root, version)) {
        pushUnique(exe);
      }
    }
  }

  // Platform fallbacks when Chrome for Testing is not installed locally.
  if (process.platform === "win32") {
    const programFiles = process.env.ProgramFiles || "C:\\Program Files";
    const programFilesX86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
    const localAppData = process.env.LOCALAPPDATA || "";
    pushUnique(path.join(programFiles, "Google", "Chrome", "Application", "chrome.exe"));
    pushUnique(path.join(programFilesX86, "Google", "Chrome", "Application", "chrome.exe"));
    if (localAppData) {
      pushUnique(path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe"));
    }
  } else if (process.platform === "darwin") {
    pushUnique("/Applications/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing");
    pushUnique("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
    pushUnique("/Applications/Chromium.app/Contents/MacOS/Chromium");
  } else if (process.platform === "linux") {
    for (const exe of findOnPath(["chromium", "chromium-browser", "google-chrome", "google-chrome-stable"])) {
      pushUnique(exe);
    }
    pushUnique("/usr/bin/chromium");
    pushUnique("/usr/bin/chromium-browser");
    pushUnique("/usr/bin/google-chrome");
    pushUnique("/usr/bin/google-chrome-stable");
    pushUnique("/snap/bin/chromium");
  }

  return candidates;
}

const CHROME_CANDIDATES = buildChromeCandidates();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function findChrome() {
  for (const candidate of buildChromeCandidates()) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

async function waitFor(fn, { timeout = 15000, interval = 100, what = "condition" } = {}) {
  const start = Date.now();
  for (;;) {
    try {
      const value = await fn();
      if (value) {
        return value;
      }
    } catch (err) {
      // A service that is still starting answers with a refused connection; keep trying until the deadline.
      if (Date.now() - start > timeout) {
        throw err;
      }
    }
    if (Date.now() - start > timeout) {
      throw new Error("Timed out waiting for " + what);
    }
    await sleep(interval);
  }
}

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error("HTTP " + res.status + " from " + url);
  }
  return res.json();
}

class CdpError extends Error {
  constructor(err) {
    super(err.message + " (CDP " + err.code + ")");
    this.code = err.code;
    this.cdpData = err.data;
  }
}

class Connection {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.handlers = new Set();
    ws.addEventListener("message", (ev) => this.receive(JSON.parse(ev.data)));
    ws.addEventListener("close", () => {
      for (const p of this.pending.values()) {
        p.reject(new Error("DevTools connection closed"));
      }
      this.pending.clear();
    });
  }

  static connect(url) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      ws.addEventListener("open", () => resolve(new Connection(ws)));
      ws.addEventListener("error", () => reject(new Error("Could not connect to " + url)));
    });
  }

  receive(msg) {
    if (msg.id !== undefined) {
      const p = this.pending.get(msg.id);
      if (!p) {
        return;
      }
      this.pending.delete(msg.id);
      if (msg.error) {
        p.reject(new CdpError(msg.error));
      } else {
        p.resolve(msg.result);
      }
      return;
    }
    for (const handler of this.handlers) {
      handler(msg);
    }
  }

  onEvent(fn) {
    this.handlers.add(fn);
    return () => this.handlers.delete(fn);
  }

  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    const msg = { id, method, params };
    if (sessionId) {
      msg.sessionId = sessionId;
    }
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(msg));
    });
  }

  close() {
    this.ws.close();
  }
}

/* One attached target: a page tab, the side panel, or another extension page. */
class Session {
  constructor(conn, sessionId, targetId) {
    this.conn = conn;
    this.sessionId = sessionId;
    this.targetId = targetId;
  }

  send(method, params) {
    return this.conn.send(method, params, this.sessionId);
  }

  async evaluate(expression, { awaitPromise = true, returnByValue = true, userGesture = false } = {}) {
    const res = await this.send("Runtime.evaluate", { expression, awaitPromise, returnByValue, userGesture });
    if (res.exceptionDetails) {
      const detail = res.exceptionDetails.exception ? res.exceptionDetails.exception.description : res.exceptionDetails.text;
      throw new Error("Script in " + this.targetId + " failed: " + detail);
    }
    return res.result.value;
  }

  waitEvent(method, timeout = 15000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new Error("Timed out waiting for " + method));
      }, timeout);
      const off = this.conn.onEvent((msg) => {
        if (msg.method === method && msg.sessionId === this.sessionId) {
          clearTimeout(timer);
          off();
          resolve(msg.params);
        }
      });
    });
  }

  async navigate(url) {
    const loaded = this.waitEvent("Page.loadEventFired");
    await this.send("Page.navigate", { url });
    await loaded;
  }

  reload() {
    const loaded = this.waitEvent("Page.loadEventFired");
    return this.send("Page.reload").then(() => loaded);
  }

  async screenshot(file) {
    const { data } = await this.send("Page.captureScreenshot", { format: "png" });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(data, "base64"));
    return file;
  }

  /* Centre of an element's box in CSS pixels, or null when it has no box. */
  async centre(selector) {
    return this.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) { return null; }
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) { return null; }
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, width: r.width, height: r.height };
    })()`);
  }

  async click(x, y) {
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
    await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  }

  async clickSelector(selector) {
    const c = await this.centre(selector);
    if (!c) {
      throw new Error("No clickable box for " + selector);
    }
    await this.click(c.x, c.y);
    return c;
  }

  async setZoom(factor) {
    return this.evaluate(
      `(async () => {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        await chrome.tabs.setZoom(tab.id, ${factor});
        return tab.id;
      })()`
    );
  }

  detach() {
    return this.send("Target.detachFromTarget", { targetId: this.targetId }).catch(() => {});
  }
}

class Browser {
  static async launch({
    chromePath,
    extensionDir,
    width = 1380,
    height = 880,
    headless = process.env.DARKLENS_HEADLESS === "1",
  }) {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "darklens-e2e-"));
    const port = 9300 + Math.floor(Math.random() * 600);
    const args = [
      "--remote-debugging-port=" + port,
      "--user-data-dir=" + userDataDir,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-sync",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-default-apps",
      // A window behind another one stops painting, and then no picture of its tab can be taken.
      "--disable-features=CalculateNativeWinOcclusion",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--window-size=" + width + "," + height,
      "--window-position=40,40",
    ];
    if (headless) {
      args.push("--headless=new", "--disable-gpu");
    }
    if (process.platform === "linux" && (process.env.CI || (typeof process.getuid === "function" && process.getuid() === 0))) {
      args.push("--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage");
    }
    if (extensionDir) {
      args.push("--load-extension=" + extensionDir);
    }
    args.push("about:blank");
    const proc = spawn(chromePath, args, { stdio: "ignore" });
    proc.on("error", () => {});

    let conn;
    try {
      const version = await waitFor(() => getJson("http://127.0.0.1:" + port + "/json/version"), {
        timeout: 20000,
        what: "Chrome's DevTools endpoint",
      });
      conn = await Connection.connect(version.webSocketDebuggerUrl);
    } catch (err) {
      proc.kill();
      try {
        fs.rmSync(userDataDir, { recursive: true, force: true });
      } catch (_) {}
      throw err;
    }
    return new Browser({ proc, conn, userDataDir });
  }

  constructor({ proc, conn, userDataDir }) {
    this.proc = proc;
    this.conn = conn;
    this.userDataDir = userDataDir;
  }

  async targets() {
    const res = await this.conn.send("Target.getTargets");
    return res.targetInfos;
  }

  async findTarget(predicate) {
    return (await this.targets()).find(predicate) || null;
  }

  /* The id Chrome gave the unpacked extension. Chrome's own component extensions have service
   * workers too, so the extension is recognised by its manifest name. */
  async extensionId(name) {
    return waitFor(
      async () => {
        const workers = (await this.targets()).filter((t) => t.type === "service_worker" && t.url.startsWith("chrome-extension://"));
        for (const worker of workers) {
          const session = await this.attach(worker.targetId);
          const manifestName = await session.evaluate("chrome.runtime.getManifest().name").catch(() => null);
          await session.detach();
          if (manifestName === name) {
            return new URL(worker.url).host;
          }
        }
        return null;
      },
      { what: "the " + name + " extension" }
    );
  }

  async openTab(url) {
    const { targetId } = await this.conn.send("Target.createTarget", { url: "about:blank" });
    const session = await this.attach(targetId, "page");
    await session.navigate(url);
    return session;
  }

  /* kind "page" gets the Page domain; anything else (side panel, service worker) only Runtime. */
  async attach(targetId, kind = "other") {
    const { sessionId } = await this.conn.send("Target.attachToTarget", { targetId, flatten: true });
    const session = new Session(this.conn, sessionId, targetId);
    if (kind === "page") {
      await session.send("Page.enable");
    }
    await session.send("Runtime.enable");
    return session;
  }

  async closeTab(targetId) {
    await this.conn.send("Target.closeTarget", { targetId }).catch(() => {});
  }

  async close() {
    const exited = new Promise((resolve) => this.proc.once("exit", resolve));
    try {
      await Promise.race([this.conn.send("Browser.close"), sleep(3000)]);
    } catch (_) {
      // The socket may close before the reply arrives; that is a normal shutdown.
    }
    this.conn.close();
    await Promise.race([exited, sleep(5000)]);
    if (this.proc.exitCode === null) {
      this.proc.kill();
      await Promise.race([exited, sleep(5000)]);
    }
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        fs.rmSync(this.userDataDir, { recursive: true, force: true });
        return;
      } catch (_) {
        await sleep(300);
      }
    }
  }
}

module.exports = { Browser, CHROME_CANDIDATES, findChrome, waitFor, sleep };
