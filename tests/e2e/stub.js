/* A small stand-in for the backend, used only by the end-to-end test. It speaks the same JSON as
 * POST /analyze, GET /healthz, and GET /readyz, answers CORS the way the real backend must, and
 * records every request so the test can check exactly what left the browser. Its rules are simple
 * stand-ins: the real backend's maths and Gemini prompts are unit-tested separately in pytest. */

"use strict";

const http = require("node:http");

const TOLERANCE_SECONDS = 5;
const EXPIRY_GRACE_SECONDS = 15;

const CURRENCY_RE = /^(?:₹|rs\.?|inr)\s*/i;
const AMOUNT_RE = /^(\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.(\d{1,2}))?$/;
const PERIODS_PER_YEAR = { once: 0, monthly: 12, yearly: 1 };

/* Rupee text such as "₹1,447", "Rs. 49.50", "-₹51" or "(₹100)" -> signed integer paise, or null. */
function parseAmount(text) {
  if (typeof text !== "string") {
    return null;
  }
  let value = text.trim();
  if (!value) {
    return null;
  }
  let negative = false;
  if (value.startsWith("(") && value.endsWith(")")) {
    negative = true;
    value = value.slice(1, -1).trim();
  }
  if (/^[-−–]/.test(value)) {
    negative = true;
    value = value.slice(1).trim();
  } else if (value.startsWith("+")) {
    value = value.slice(1).trim();
  }
  value = value.replace(CURRENCY_RE, "");
  const match = AMOUNT_RE.exec(value);
  if (!match) {
    return null;
  }
  const rupees = Number(match[1].replace(/,/g, ""));
  const frac = Number((match[2] || "").padEnd(2, "0"));
  const paise = rupees * 100 + frac;
  return negative ? -paise : paise;
}

/* Paise to the way a page prints it: 144700 -> "₹1,447", 12500050 -> "₹1,25,000.50", -5100 -> "-₹51". */
function format(paise) {
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(Math.round(paise));
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  let digits = String(rupees);
  let grouped = "";
  while (digits.length > (grouped ? 2 : 3)) {
    const take = grouped ? 2 : 3;
    grouped = "," + digits.slice(digits.length - take) + grouped;
    digits = digits.slice(0, digits.length - take);
  }
  const text = `${sign}₹${digits}${grouped}`;
  return rem === 0 ? text : `${text}.${String(rem).padStart(2, "0")}`;
}

function control(body, id) {
  return (body.controls || []).find((c) => c.id === id) || null;
}

function isUnticked(line, body) {
  const own = line.control_id ? control(body, line.control_id) : null;
  return Boolean(line.optional && own && own.checked === false);
}

function moneyOf(body) {
  const counted = [];
  for (const line of body.lines || []) {
    if (isUnticked(line, body)) {
      continue;
    }
    const paise = parseAmount(line.amount);
    if (paise === null) {
      return {
        status: "uncertain",
        today: null,
        without_extras: null,
        next_year: null,
        next_year_without_extras: null,
        reason: `Could not read the amount "${line.amount}" on the line "${line.label}".`,
      };
    }
    let dueToday = paise;
    let firstYear = paise * (PERIODS_PER_YEAR[line.period] || 0);
    if (line.period === "monthly" && line.intro_amount != null && line.intro_months != null) {
      const introPaise = parseAmount(line.intro_amount);
      if (introPaise === null || introPaise < 0) {
        return {
          status: "uncertain",
          today: null,
          without_extras: null,
          next_year: null,
          next_year_without_extras: null,
          reason: `Could not read the intro amount "${line.intro_amount}" on the line "${line.label}".`,
        };
      }
      dueToday = introPaise;
      const introTotal = line.intro_is_total ? introPaise : introPaise * line.intro_months;
      firstYear = introTotal + paise * (12 - line.intro_months);
    }
    counted.push({ line, dueToday, firstYear });
  }

  if (!counted.length) {
    return {
      status: "uncertain",
      today: null,
      without_extras: null,
      next_year: null,
      next_year_without_extras: null,
      reason: "No price lines were found on the page.",
    };
  }

  const shown = parseAmount(body.displayed_total);
  const today = counted.reduce((sum, item) => sum + item.dueToday, 0);
  if (shown === null || shown < 0 || today !== shown) {
    return {
      status: "uncertain",
      today: null,
      without_extras: null,
      next_year: null,
      next_year_without_extras: null,
      reason: `Lines add up to ${format(today)}, page shows ${body.displayed_total}`,
    };
  }

  const extras = counted.filter((item) => item.line.optional).reduce((sum, item) => sum + item.dueToday, 0);
  const hasRecurring = counted.some((item) => item.line.period === "yearly" || item.line.period === "monthly");
  const nextYear = counted.reduce((sum, item) => sum + item.firstYear, 0);
  const nextYearExtras = counted.filter((item) => item.line.optional).reduce((sum, item) => sum + item.firstYear, 0);

  return {
    status: "verified",
    today: format(today),
    without_extras: format(today - extras),
    next_year: hasRecurring ? format(nextYear) : null,
    next_year_without_extras: hasRecurring ? format(nextYear - nextYearExtras) : null,
    reason: "",
  };
}

/* Stand-ins for what Gemini is asked to notice on a checkout. */
function geminiFindings(body) {
  const findings = [];
  for (const line of body.lines || []) {
    const own = control(body, line.control_id);
    if (!own) {
      continue;
    }
    if (line.optional && own.checked === true) {
      findings.push({ type: "basket_sneaking", control_id: own.id, quote: own.text.slice(0, 24), explanation: "Already ticked for you" });
    }
    if (!line.optional && ((own.font_px && own.font_px <= 10) || (own.contrast && own.contrast < 3))) {
      findings.push({ type: "drip_pricing", control_id: own.id, quote: line.label, explanation: "A fee shown in tiny, faint text" });
    }
  }
  for (const own of body.controls || []) {
    if (own.kind === "link" && /no thanks/i.test(own.text)) {
      findings.push({ type: "confirm_shaming", control_id: own.id, quote: own.text, explanation: "The no option is worded to make you feel bad" });
    }
  }
  return findings;
}

function samePrice(a, b) {
  return typeof a === "string" && typeof b === "string" && a.trim().replace(/\s+/g, " ").toLowerCase() === b.trim().replace(/\s+/g, " ").toLowerCase();
}

function durationText(seconds) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins === 0) {
    return `${secs} s`;
  }
  if (secs === 0) {
    return `${mins} min`;
  }
  return `${mins} min ${secs} s`;
}

/* The countdown state machine, aligned with backend/timer.py (has_timer + 15 s grace window). */
function timerOf(body) {
  const prev = body.previous;
  if (!prev || !prev.time_ms) {
    if (body.has_timer === false) {
      return { verdict: "not_enough_yet", reason: "No countdown timer was found on this page." };
    }
    return { verdict: "not_enough_yet", reason: "First scan on this page. Scan again after a reload to check the deadline." };
  }
  if (prev.has_timer === false || !prev.timer_seconds) {
    return { verdict: "not_enough_yet", reason: "No active countdown timer was found on the previous scan." };
  }
  if (body.tab_hidden || prev.tab_hidden) {
    return { verdict: "not_enough_yet", reason: "The tab was hidden during one of the scans, so the countdown could not be verified." };
  }
  if (body.time_ms == null || body.price == null || prev.price == null) {
    return { verdict: "not_enough_yet", reason: "The page time or the price could not be read, so the deadline cannot be checked." };
  }
  if (body.time_ms < prev.time_ms) {
    return { verdict: "not_enough_yet", reason: "The clock went backwards between scans, so the deadline cannot be compared." };
  }

  const graceSeconds = body.grace_seconds == null ? EXPIRY_GRACE_SECONDS : body.grace_seconds;
  const endPrev = prev.time_ms + Math.max(prev.timer_seconds || 0, 0) * 1000;

  if (body.time_ms >= endPrev + graceSeconds * 1000) {
    return samePrice(prev.price, body.price)
      ? { verdict: "contradicted", reason: `The countdown ended but the price is still ${body.price}.` }
      : { verdict: "consistent", reason: `The countdown ended and the price changed from ${prev.price} to ${body.price}.` };
  }

  if (body.time_ms >= endPrev - TOLERANCE_SECONDS * 1000) {
    if (!samePrice(prev.price, body.price)) {
      return { verdict: "consistent", reason: `The countdown ended and the price changed from ${prev.price} to ${body.price}.` };
    }
    const restarted = (body.timer_seconds || 0) > graceSeconds + TOLERANCE_SECONDS;
    if (body.time_ms >= endPrev && !restarted) {
      return { verdict: "not_enough_yet", reason: "The countdown has only just ended. Scan again in a moment to see whether the price changes." };
    }
  }

  if (body.has_timer === false) {
    return { verdict: "not_enough_yet", reason: "No countdown timer was visible on the reloaded page." };
  }

  const endNow = body.time_ms + Math.max(body.timer_seconds || 0, 0) * 1000;
  const movedMs = endNow - endPrev;
  if (Math.abs(movedMs) <= TOLERANCE_SECONDS * 1000) {
    return { verdict: "consistent", reason: "" };
  }
  const direction = movedMs > 0 ? "later" : "earlier";
  return {
    verdict: "suspicious",
    reason: `The end of the sale moved ${durationText(Math.floor(Math.abs(movedMs) / 1000))} ${direction} since the last scan.`,
  };
}

function answer(body, mode) {
  const sale = body.page_type === "sale";
  const gemini = mode === "failed" ? "failed" : body.use_gemini ? "used" : "not_asked";
  return {
    findings: gemini === "used" ? geminiFindings(body) : [],
    timer: sale ? timerOf(body) : null,
    money: sale ? null : moneyOf(body),
    gemini,
    used_screenshot: gemini === "used" && Boolean(body.screenshot),
    model: "stub",
  };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function json(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(value));
}

function startStub() {
  const state = { mode: "ok", requests: [] };
  const server = http.createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "content-type, authorization, x-darklens-token");
    const url = new URL(req.url, "http://127.0.0.1");
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === "GET" && url.pathname === "/healthz") {
      json(res, 200, { status: "ok", gemini: state.mode !== "failed", model: "stub" });
      return;
    }
    if (req.method === "GET" && url.pathname === "/readyz") {
      json(res, 200, {
        status: "ready",
        gemini: state.mode !== "failed",
        model: "stub",
        auth_required: false,
      });
      return;
    }
    if (url.pathname === "/_stub/mode" && req.method === "POST") {
      readBody(req).then((text) => {
        state.mode = JSON.parse(text).mode;
        json(res, 200, { mode: state.mode });
      });
      return;
    }
    if (url.pathname === "/_stub/requests") {
      if (req.method === "DELETE") {
        state.requests = [];
        json(res, 200, { cleared: true });
        return;
      }
      json(res, 200, state.requests);
      return;
    }
    if (url.pathname === "/analyze" && req.method === "POST") {
      if (state.mode === "down") {
        req.socket.destroy();
        return;
      }
      readBody(req).then((text) => {
        const body = JSON.parse(text);
        state.requests.push({ body, at: Date.now() });
        if (!process.env.DARKLENS_BACKEND || state.mode === "failed") {
          json(res, 200, answer(body, state.mode));
          return;
        }
        // The same test against the real backend: still recorded here, answered there.
        const started = Date.now();
        const forwardHeaders = { "content-type": "application/json" };
        if (req.headers.authorization) {
          forwardHeaders.authorization = req.headers.authorization;
        }
        if (req.headers["x-darklens-token"]) {
          forwardHeaders["x-darklens-token"] = req.headers["x-darklens-token"];
        }
        return fetch(process.env.DARKLENS_BACKEND + "/analyze", { method: "POST", headers: forwardHeaders, body: text })
          .then(async (reply) => {
            const real = await reply.json();
            console.log(`real backend: ${reply.status}, gemini ${real.gemini}, ${Date.now() - started} ms, [${(real.findings || []).map((f) => f.type).join(", ")}]`);
            json(res, reply.status, real);
          })
          .catch(() => req.socket.destroy());
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, url: "http://127.0.0.1:" + server.address().port, state });
    });
  });
}

module.exports = { startStub, parseAmount, format, EXPIRY_GRACE_SECONDS };
