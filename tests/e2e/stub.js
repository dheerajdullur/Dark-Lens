/* A small stand-in for the backend, used only by the end-to-end test. It speaks the same JSON as
 * POST /analyze and GET /healthz, answers CORS the way the real backend must, and records every
 * request so the test can check exactly what left the browser. Its rules are simple stand-ins:
 * the real backend's maths and Gemini prompts are not tested here. */

"use strict";

const http = require("node:http");

function toPaise(text) {
  const match = typeof text === "string" ? text.replace(/,/g, "").match(/₹(\d+)/) : null;
  return match ? Number(match[1]) * 100 : null;
}

/* Paise to the way a page prints it: 144700 -> "₹1,447", 10000000 -> "₹1,00,000". */
function format(paise) {
  let digits = String(Math.round(paise / 100));
  let grouped = "";
  while (digits.length > (grouped ? 2 : 3)) {
    const take = grouped ? 2 : 3;
    grouped = "," + digits.slice(digits.length - take) + grouped;
    digits = digits.slice(0, digits.length - take);
  }
  return "₹" + digits + grouped;
}

function control(body, id) {
  return body.controls.find((c) => c.id === id) || null;
}

function countedLines(body) {
  return body.lines.filter((line) => !line.optional || Boolean(control(body, line.control_id) && control(body, line.control_id).checked === true));
}

function moneyOf(body) {
  const lines = countedLines(body);
  const sum = (chosen) => chosen.reduce((total, line) => total + toPaise(line.amount), 0);
  const today = sum(lines);
  const nextYear = sum(lines.filter((line) => line.period === "yearly"));
  const extras = sum(lines.filter((line) => line.optional));
  const shown = toPaise(body.displayed_total);
  if (shown === null || today !== shown) {
    return { status: "uncertain", today: null, without_extras: null, next_year: null, next_year_without_extras: null, reason: `Lines add up to ${format(today)}, page shows ${body.displayed_total}` };
  }
  return {
    status: "verified",
    today: format(today),
    without_extras: format(today - extras),
    next_year: nextYear ? format(nextYear) : null,
    next_year_without_extras: nextYear ? format(nextYear - extras) : null,
    reason: ""
  };
}

/* Stand-ins for what Gemini is asked to notice on a checkout. */
function geminiFindings(body) {
  const findings = [];
  for (const line of body.lines) {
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
  for (const own of body.controls) {
    if (own.kind === "link" && /no thanks/i.test(own.text)) {
      findings.push({ type: "confirm_shaming", control_id: own.id, quote: own.text, explanation: "The no option is worded to make you feel bad" });
    }
  }
  return findings;
}

/* The plan's timer table, in the backend's own words (backend/timer.py). */
function timerOf(body) {
  const prev = body.previous;
  if (!prev || !prev.timer_seconds) {
    return { verdict: "not_enough_yet", reason: "First scan on this page. Scan again after a reload to check the deadline." };
  }
  const endPrev = prev.time_ms + prev.timer_seconds * 1000;
  const endNow = body.time_ms + (body.timer_seconds || 0) * 1000;
  if (body.timer_seconds === 0 || body.time_ms >= endPrev) {
    return prev.price === body.price
      ? { verdict: "contradicted", reason: `The countdown ended but the price is still ${body.price}.` }
      : { verdict: "consistent", reason: `The countdown ended and the price changed from ${prev.price} to ${body.price}.` };
  }
  if (Math.abs(endNow - endPrev) <= 5000) {
    return { verdict: "consistent", reason: "" };
  }
  const minutes = Math.round(Math.abs(endNow - endPrev) / 60000);
  return { verdict: "suspicious", reason: `The end of the sale moved ${minutes} min ${endNow > endPrev ? "later" : "earlier"} since the last scan.` };
}

function stubClaims(body) {
  if (!Array.isArray(body.controls)) return [];
  const timerCtrl = body.controls.find((c) => /\b(?:ends?|left|remaining|dispatch|delivery|sale|offer)\b/i.test(c.text || ""));
  if (!timerCtrl) return [];
  const claimType = /dispatch|arrives?\s+tomorrow/i.test(timerCtrl.text) ? "same_day_dispatch" :
    /free\s+(?:delivery|shipping)/i.test(timerCtrl.text) ? "free_delivery" : "price_promotion";
  return [{
    control_id: timerCtrl.id,
    quote: timerCtrl.text.slice(0, 80),
    claim_type: claimType,
    target_metric: claimType === "same_day_dispatch" ? "delivery_eta_days" : claimType === "free_delivery" ? "shipping_fee" : "product_price",
    explanation: "Stubbed countdown claim classification."
  }];
}

function answer(body, mode) {
  const sale = body.page_type === "sale";
  const gemini = mode === "failed" ? "failed" : body.use_gemini ? "used" : "not_asked";
  return {
    findings: !sale && gemini === "used" ? geminiFindings(body) : [],
    claims: sale && gemini === "used" ? stubClaims(body) : [],
    timer: sale ? timerOf(body) : null,
    money: sale ? null : moneyOf(body),
    gemini,
    used_screenshot: Boolean(!sale && gemini === "used" && body.screenshot)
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
    res.setHeader("Access-Control-Allow-Headers", "content-type");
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
        return fetch(process.env.DARKLENS_BACKEND + "/analyze", { method: "POST", headers: { "content-type": "application/json" }, body: text })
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

module.exports = { startStub, format };
