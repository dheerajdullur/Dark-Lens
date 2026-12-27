/* Both sale pages: a demo clock with skip buttons and a 15:00 countdown.
 *
 * sale-a.html keeps its end time across reloads: after the end the price goes up to ₹699.
 * sale-b.html restarts the countdown at 15:00 on every reload and keeps ₹499 after the end.
 *
 * The demo clock starts at 10:00:00 and then runs like a real clock, plus whatever the skip
 * buttons add. It is saved per page so a reload does not wind it back; only Reset does.
 */
(function () {
  "use strict";

  var RUN_SECONDS = 15 * 60;
  var SALE_PRICE = "₹499";
  var FULL_PRICE = "₹699";
  var CLOCK_START = 10 * 3600; // seconds since midnight
  var key = "aurel:" + location.pathname.split("/").pop();
  var keepsEnd = /sale-a\.html$/.test(location.pathname);

  var timeEl = document.getElementById("demo-time");
  var clockEl = document.getElementById("clock");
  var countdownEl = document.getElementById("countdown");
  var priceEl = document.getElementById("price");

  // { startedReal: real clock when this run began, skipped: ms added by the skip buttons, endAt: demo-clock ms when the sale ends }
  var state = load() || { startedReal: Date.now(), skipped: 0, endAt: null };
  if (!keepsEnd || state.endAt === null) {
    state.endAt = demoNow() + RUN_SECONDS * 1000;
  }
  save(state);

  function byId(id) {
    return document.getElementById(id);
  }

  function load() {
    try {
      return JSON.parse(localStorage.getItem(key));
    } catch (_) {
      return null;
    }
  }

  function save(value) {
    localStorage.setItem(key, JSON.stringify(value));
  }

  function demoNow() {
    return Date.now() - state.startedReal + state.skipped;
  }

  function pad(n) {
    return (n < 10 ? "0" : "") + n;
  }

  function two(amount) {
    return pad(Math.floor(amount / 60)) + ":" + pad(amount % 60);
  }

  function render() {
    var now = demoNow();
    var totalSeconds = CLOCK_START + Math.floor(now / 1000);
    timeEl.textContent = pad(Math.floor(totalSeconds / 3600)) + ":" + two(totalSeconds % 3600);

    var left = Math.max(0, Math.ceil((state.endAt - now) / 1000));
    if (left === 0 && keepsEnd) {
      countdownEl.className = "ended";
      countdownEl.textContent = "This offer has ended";
      priceEl.textContent = FULL_PRICE;
    } else {
      clockEl.textContent = two(left);
      priceEl.textContent = SALE_PRICE;
    }
  }

  byId("skip").addEventListener("click", function () {
    state.skipped += 6 * 60 * 1000;
    save(state);
    render();
  });

  // Lands 20 seconds after the sale's own end time, so a scan is clearly past the end.
  byId("skip-end").addEventListener("click", function () {
    state.skipped += Math.max(0, state.endAt - demoNow()) + 20 * 1000;
    save(state);
    render();
  });

  byId("reset").addEventListener("click", function () {
    localStorage.removeItem(key);
    location.reload();
  });

  render();
  setInterval(render, 250);
})();
