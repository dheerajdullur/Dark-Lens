/**
 * DarkLens UI — Pure DOM Helpers & INR Formatter
 *
 * Uses safe DOM node creation (never raw innerHTML with dynamic data).
 * All INR rendering converts integer paise using Math math only — no float guesses.
 */
(function (global) {
  "use strict";

  const { ASSESSMENT } = global.DarkLensTypes;

  /**
   * Minimal safe DOM helper: el("div", { className: "x", onclick: fn }, [child1, "text"])
   */
  function el(tag, props, children) {
    const node = document.createElement(tag);
    if (props) {
      for (const [key, val] of Object.entries(props)) {
        if (val === null || val === undefined || val === false) continue;
        if (key === "className") {
          node.className = String(val);
        } else if (key === "text") {
          node.textContent = String(val);
        } else if (key === "style" && typeof val === "object") {
          Object.assign(node.style, val);
        } else if (key === "dataset" && typeof val === "object") {
          for (const [dk, dv] of Object.entries(val)) {
            node.dataset[dk] = String(dv);
          }
        } else if (key.startsWith("on") && typeof val === "function") {
          node.addEventListener(key.slice(2).toLowerCase(), val);
        } else if (val === true) {
          node.setAttribute(key, "");
        } else {
          node.setAttribute(key, String(val));
        }
      }
    }
    if (children !== undefined && children !== null) {
      const list = Array.isArray(children) ? children : [children];
      for (const child of list) {
        if (child === null || child === undefined || child === false) continue;
        node.appendChild(
          child instanceof Node ? child : document.createTextNode(String(child)),
        );
      }
    }
    return node;
  }

  /**
   * Formats integer INR paise using Indian digit grouping (e.g., 144700 -> "₹1,447").
   * Displays paise decimals only when non-zero (e.g., 399920 -> "₹3,999.20").
   */
  function formatINR(paise) {
    if (paise === null || paise === undefined || Number.isNaN(Number(paise))) {
      return "—";
    }
    const intPaise = Math.round(Number(paise));
    const neg = intPaise < 0;
    const abs = Math.abs(intPaise);
    const rupees = Math.floor(abs / 100);
    const rem = abs % 100;
    const grouped = rupees.toLocaleString("en-IN");
    const suffix = rem > 0 ? `.${String(rem).padStart(2, "0")}` : "";
    return `${neg ? "−" : ""}₹${grouped}${suffix}`;
  }

  /**
   * Maps epistemic Claim Assessment to accessible color + symbol + text badge.
   */
  function assessmentBadge(assessment) {
    switch (assessment) {
      case ASSESSMENT.OBSERVED:
        return { cls: "dl-badge-warn", icon: "●", label: "Observed" };
      case ASSESSMENT.SUSPECTED:
        return { cls: "dl-badge-warn", icon: "▲", label: "Suspected" };
      case ASSESSMENT.CONTRADICTED:
        return { cls: "dl-badge-danger", icon: "✕", label: "Contradicted" };
      case ASSESSMENT.CONSISTENT:
        return { cls: "dl-badge-ok", icon: "✓", label: "Consistent" };
      case ASSESSMENT.INSUFFICIENT:
      default:
        return { cls: "dl-badge-neutral", icon: "?", label: "Insufficient" };
    }
  }

  function createBrandIcon() {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("width", "16");
    svg.setAttribute("height", "16");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("aria-hidden", "true");

    const circle = document.createElementNS(ns, "circle");
    circle.setAttribute("cx", "11");
    circle.setAttribute("cy", "11");
    circle.setAttribute("r", "6.5");
    circle.setAttribute("stroke", "#BFDBFE");
    circle.setAttribute("stroke-width", "2.2");

    const line = document.createElementNS(ns, "path");
    line.setAttribute("d", "M16 16L21 21");
    line.setAttribute("stroke", "#FFFFFF");
    line.setAttribute("stroke-width", "2.4");
    line.setAttribute("stroke-linecap", "round");

    const dot = document.createElementNS(ns, "circle");
    dot.setAttribute("cx", "11");
    dot.setAttribute("cy", "11");
    dot.setAttribute("r", "2");
    dot.setAttribute("fill", "#FFFFFF");

    svg.appendChild(circle);
    svg.appendChild(line);
    svg.appendChild(dot);
    return svg;
  }

  function createSettingsIcon() {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("width", "16");
    svg.setAttribute("height", "16");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");

    const center = document.createElementNS(ns, "circle");
    center.setAttribute("cx", "12");
    center.setAttribute("cy", "12");
    center.setAttribute("r", "3");

    const path = document.createElementNS(ns, "path");
    path.setAttribute(
      "d",
      "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 .99-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51.99H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z",
    );

    svg.appendChild(center);
    svg.appendChild(path);
    return svg;
  }

  function renderFlowBar(activeIndex) {
    const labels = ["Scan", "Mask", "Findings", "Recheck"];
    const nodes = [];
    labels.forEach((label, idx) => {
      if (idx > 0) nodes.push(el("span", { className: "dl-flow-sep", "aria-hidden": "true" }));
      const isDone = idx < activeIndex;
      const isActive = idx === activeIndex;
      nodes.push(
        el("span", {
          className: `dl-flow-step${isDone ? " is-done" : isActive ? " is-active" : ""}`,
          text: isDone ? `✓ ${label}` : `${idx + 1}. ${label}`,
        }),
      );
    });
    return el("nav", { className: "dl-flow-steps", "aria-label": "Review progress" }, nodes);
  }

  global.DarkLensHelpers = Object.freeze({
    el,
    formatINR,
    assessmentBadge,
    createBrandIcon,
    createSettingsIcon,
    renderFlowBar,
  });
})(typeof globalThis !== "undefined" ? globalThis : window);
