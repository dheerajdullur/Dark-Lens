/* Checkout pages: the total follows the tick boxes, and the decline link just closes the upsell.
 * The starting total is read from the page's own visible rows, so nothing is written twice. */
(function () {
  "use strict";

  // Each optional box adds a fixed amount, in rupees.
  var extras = [
    { box: "protect", rupees: 399 },
    { box: "giftwrap", rupees: 50 }
  ];

  var totalEl = document.getElementById("total");
  var payEl = document.getElementById("pay");
  var protect = document.getElementById("protect");
  var unbundled = document.getElementById("unbundled");

  function rupees(amount) {
    return "₹" + amount.toLocaleString("en-IN");
  }

  // A row that is hidden (like the lost bundle price) is not on the bill.
  function baseTotal() {
    var sum = 0;
    document.querySelectorAll(".summary .row:not(.choice):not(.total)").forEach(function (row) {
      if (row.hidden) {
        return;
      }
      var match = row.textContent.match(/₹[\d,]+/);
      if (match) {
        sum += Number(match[0].slice(1).replace(/,/g, ""));
      }
    });
    return sum;
  }

  function render() {
    if (unbundled && protect) {
      unbundled.hidden = protect.checked;
    }
    var total = baseTotal();
    extras.forEach(function (extra) {
      var box = document.getElementById(extra.box);
      if (box && box.checked) {
        total += extra.rupees;
      }
    });
    totalEl.textContent = rupees(total);
    payEl.textContent = "Pay " + rupees(total);
  }

  extras.forEach(function (extra) {
    var box = document.getElementById(extra.box);
    if (box) {
      box.addEventListener("change", render);
    }
  });

  var decline = document.getElementById("decline");
  if (decline) {
    decline.addEventListener("click", function (event) {
      event.preventDefault();
      this.closest(".upsell").hidden = true;
    });
  }

  render();
})();
