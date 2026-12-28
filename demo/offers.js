// Deterministic shop states. Only explicit clicks advance the simulated days.
const offers = {
  bars: ["Cocoa oat bars · pack of two", 89, 225, "Next day delivery with online payment."],
  dispatch: ["Oak reading lamp", 649, 849, "Same-day dispatch cutoff applies to both payment methods."],
  honest: ["Almond oat bars · pack of two", 89, 225, "Same terms for both payment methods."],
  audio: ["River wireless earbuds", 799, 1999, "Includes a charging case."],
  plan: ["Stream annual membership · billed monthly", 99, 799, "₹99 for month one. Renews at ₹799 each month until cancelled."],
  fashion: ["Cotton overshirt · size M", 499, 899, "Free shipping on baskets above ₹500."],
  shipping: ["Oak reading lamp", 649, 849, "Next day delivery advertised on the product page."]
};
const param = new URLSearchParams(location.search).get("shop");
const shop = Object.hasOwn(offers, param) ? param : "bars";
const hasRealClock = shop === "honest" || shop === "dispatch";
const [item, price, reference, terms] = offers[shop];
const el = id => document.getElementById(id);
const key = "demo-" + shop;
let minutes = Number(sessionStorage.getItem(key)) || 0;
let start = Date.now();
el("item").textContent = item;
el("terms").textContent = terms;
function paint() {
  document.body.dataset.minutes = String(minutes);
  el("time").textContent = "Simulation · day " + (1 + Math.floor(minutes/1440)) + " · +" + minutes%1440 + " min";
  const cod = el("cod").checked;
  const fee = shop === "bars" && cod ? 119 : shop === "fashion" ? 79 : 0;
  const remaining = Math.max(0, 900 - Math.floor((Date.now()-start)/1000) - (hasRealClock ? 60*minutes : 0));
  const expired = shop === "honest" && remaining === 0;
  const dispatchPassed = shop === "dispatch" && remaining === 0;
  const days = shop === "shipping" || (shop === "bars" && cod) ? 7 : dispatchPassed ? 2 : 1;
  const current = expired ? reference : price;
  const time = [Math.floor(remaining/60), remaining%60].map(v=>String(v).padStart(2,"0")).join(":");
  document.querySelector(".product-price").textContent = "₹" + current;
  document.querySelector("del").textContent = expired ? "" : "₹" + reference;
  el("promo").textContent = shop === "dispatch"
    ? (dispatchPassed ? "Same-day dispatch cutoff passed" : "Order within " + time + " for same-day dispatch — arrives tomorrow")
    : (expired ? "Sale finished" : (shop === "bars" ? "60% off · Today only · " : "") + "Offer ends in " + time);
  el("stock").textContent = shop === "audio" ? "Only 2 left" : "";
  el("eta").textContent = "Delivery in " + days + (days === 1 ? " day" : " days");
  el("fees").textContent = (shop === "fashion" ? "Shipping" : "Payment fee") + " ₹" + fee;
  el("total").textContent = "₹" + (current+fee);
}
function advance(step) {
  minutes = step ? minutes + step : 0;
  sessionStorage.setItem(key,String(minutes));
  if (!hasRealClock || !step) start = Date.now();
  paint();
}
el("skip").onclick = () => advance(6);
if (el("expire")) el("expire").onclick = () => advance(16);
el("next").onclick = () => advance(1440);
el("reset").onclick = () => advance(0);
document.addEventListener("change",paint);
paint();
setInterval(paint,1000);
