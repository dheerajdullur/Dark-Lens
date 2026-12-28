/* DarkLens pure helpers: money, countdowns, the demo clock, sensitive text and colour contrast.
 * No DOM and no Chrome APIs: runs in the panel, in a page's isolated world and under `node --test`. */
(/** @param {any} root */ function (root) {
  "use strict";

  // An amount as printed on a page: ₹1,447, Rs. 999, INR 1,048.50 (tolerates extra spaces / NBSP)
  const AMOUNT_SOURCE = "(?:₹|(?<![A-Za-z])(?:Rs\\.?|INR)(?![A-Za-z]))[ \\t\\u00a0]*[\\d,]+(?:\\.\\d{1,2})?";
  const AMOUNT_RE = new RegExp(AMOUNT_SOURCE, "gi");
  const WHOLE_AMOUNT_RE = new RegExp("^\\s*" + AMOUNT_SOURCE + "\\s*$", "i");

  const COUNTDOWN_RE = /^\s*(\d{1,3}):(\d{2})(?::(\d{2}))?\s*$/;
  const DEMO_TIME_RE = /Demo\s*time\D{0,8}(\d{1,2}):(\d{2})(?::(\d{2}))?/i;

  const MONTHLY_RE = /\b(?:\/?\s?mo(?:nth)?s?|every\s+month|monthly)\b/i;
  const YEARLY_RE = /\b(?:\/?\s?yrs?|\/?\s?years?|every\s+year|yearly|annual(?:ly)?|p\.?a\.?)\b/i;

  const EMAIL_RE = /\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b/g;
  // Handles like name@okhdfcbank, name@upi, name@ybl, name@ptsbi, name@jupiteraxis
  const UPI_RE =
    /\b[A-Za-z0-9._\-]{2,}@(?:ok[a-z]+|upi|ybl|ibl|axl|sbi|hdfcbank|hdfc|icici|axisbank|paytm|apl|fbl|indus|kotak|barodampay|cnrb|pnb|waaxis|wahdfcbank|waicici|wasbi|pthdfc|ptsbi|ptaxis|ptyes|fam|freecharge|jio|airtel|slice|naviaxis|yesbank|pingpay|jupiteraxis|idfcbank|federal|rbl|bandhan|kvb|cub|boi|iob|indianbank|unionbank|canarabank|centralbank)\b(?!\.[A-Za-z])/gi;
  // Card numbers: 13 to 19 digits with optional single spaces or dashes between digits
  const CARD_RE = /(?<!\d)\d(?:[ \-]?\d){12,18}(?!\d)/g;
  const GROUPED_CARD_RE = /^[3456]\d{3}(?:[ \-]\d{4}){2,3}(?:[ \-]\d{1,3})?$/;
  // Indian identifiers that may appear as plain text on checkouts / invoices
  // Negative lookbehind/lookahead prevent partially matching 16-digit card numbers.
  const AADHAAR_RE = /(?<![\d\-])\b[2-9]\d{3}[\s\-]\d{4}[\s\-]\d{4}\b(?![\s\-]?\d)/g;
  const GSTIN_RE = /\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/g;
  const PAN_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/g;
  const ORDER_PREFIX_RE =
    /(?:order|tracking|awb|invoice|txn|transaction|ref|shipment|ticket|booking)\s*(?:(?:id|no\.?|num(?:ber)?)\s*)?(?:[#:\-]\s*)?$/i;
  const EXPLICIT_ADDRESS_LABEL_RE =
    /\b(?:deliver(?:y|ing)?\s+(?:to|address)|shipping\s+address|billing\s+address|pin\s*code|pincode|postal\s*code|landmark\s*:)\b/i;
  const UNIT_NUMBER_RE =
    /\b(?:flat|house|apartment|apt\.?|floor|door\s*no\.?|h\.?\s*no\.?|plot|sector|phase|block)\s*(?:no\.?|#)?\s*(?:[a-z]-?)?\d{1,5}(?!\d*\s*(?:%|off\b|percent\b|items?\b|packs?\b|months?\b|years?\b|days?\b|rs\.?\b|inr\b|₹))/i;
  const ORDINAL_UNIT_RE = /\b\d{1,3}(?:st|nd|rd|th)\s+(?:floor|main|cross)\b/i;
  const STREET_NUM_RE =
    /\b\d{1,5}[a-z]?(?:\/\d{1,4})?\s+(?:[A-Za-z0-9.\-]+\s+){0,3}(?:road|rd\.?|street|st\.?|lane|marg|avenue|nagar|colony|enclave|vihar|layout|chowk|bazaar|towers?|apartments?|society|residency|heights|complex)\b/i;
  const STREET_WORD_RE =
    /\b(?:road|rd\.?|street|st\.?|lane|nagar|colony|sector|phase|block|plot|towers?|apartments?|enclave|vihar|layout|cross|main|marg|chowk|bazaar|society|residency|heights|complex|floor|flat|house|apt\.?)\b/i;
  const INDIAN_PLACE_RE =
    /\b(?:hyderabad|bengaluru|bangalore|mumbai|new\s+delhi|delhi|chennai|kolkata|pune|ahmedabad|jaipur|noida|gurugram|gurgaon|kochi|surat|lucknow|nagpur|indore|bhopal|patna|chandigarh|coimbatore|visakhapatnam|vizag|vadodara|thane|navi\s+mumbai|faridabad|ghaziabad|mysuru|mysore|mangaluru|mangalore|trivandrum|thiruvananthapuram|bhubaneswar|guwahati|dehradun|ranchi|raipur|telangana|karnataka|maharashtra|tamil\s+nadu|kerala|gujarat|rajasthan|uttar\s+pradesh|west\s+bengal|andhra\s+pradesh|madhya\s+pradesh|haryana|punjab|bihar|odisha|assam)\b/i;
  const PIN_RE = /(?<!\d)[1-9]\d{5}(?!\d)/;
  const COMMA_LOCALITY_PIN_RE =
    /,\s*(?!order|sku|item|model|id|ref|edition|pack|qty|rs|inr)[A-Za-z]{3,}(?:\s+[A-Za-z]{2,})?[\s,\-]+[1-9]\d{5}(?!\d)/i;
  // Indian mobile numbers and international numbers written with a plus (never match inside longer digit runs)
  const PHONE_RE = /(?<!\d)(?:\+91[\s\-]?|0)?[6-9]\d{4}[\s\-]?\d{5}\b(?!\d)|\+\d{1,3}[\s\-]?\d{3,4}[\s\-]?\d{3,4}[\s\-]?\d{2,4}\b/g;
  // A one-time code or banking PIN printed next to its name (never swallows Indian postal "PIN code" / "Pincode")
  const OTP_RE = /(\b(?:otp|one[\s\-]time[\s\-]password|verification\s+code|passcode|mpin|atm\s*pin|upi\s*pin|pin(?!\s*code\b)|cvv|cvc)\b[\s:#\-]*)\d{3,8}\b/gi;

  const INTRO_PER_MONTH_RE = /^\s*(?:\/\s*mo(?:nth)?s?|per\s+month|a\s+month|every\s+month|monthly)\b/i;
  const INTRO_FIRST_MONTH_RE = /\b(?:for\s+(?:the\s+)?)?(?:1st|first)\s+month\b/i;
  const INTRO_N_MONTHS_RE = /\b(?:for\s+(?:the\s+)?(?:first\s+)?)?(\d{1,2})\s*(?:months?|mos?\.?)\b/i;
  const INTRO_THEN_RE =
    /\b(?:then|thereafter|afterwards?|after\s+(?:that|\d+\s*(?:months?|mos?\.?)|first\s+month|1st\s+month)|renews?\s+at|regular(?:ly)?(?:\s+at)?|billed\s+at)\b/i;

  /** @param {any} raw @returns {boolean} */
  function passesLuhn(raw) {
    const digits = String(raw || "").replace(/\D/g, "");
    if (digits.length < 13 || digits.length > 19 || /^0+$/.test(digits)) {
      return false;
    }
    let sum = 0;
    let alt = false;
    for (let i = digits.length - 1; i >= 0; i--) {
      let n = digits.charCodeAt(i) - 48;
      if (alt) {
        n *= 2;
        if (n > 9) {
          n -= 9;
        }
      }
      sum += n;
      alt = !alt;
    }
    return sum % 10 === 0;
  }

  /** @param {any} raw @returns {boolean} */
  function isCardLike(raw) {
    const trimmed = String(raw || "").trim();
    const digits = trimmed.replace(/\D/g, "");
    if (digits.length < 13 || digits.length > 19) {
      return false;
    }
    return passesLuhn(digits) || GROUPED_CARD_RE.test(trimmed);
  }

  /** @param {any} text @returns {boolean} */
  function isAddress(text) {
    if (!text || typeof text !== "string") {
      return false;
    }
    AMOUNT_RE.lastIndex = 0;
    const withoutAmounts = text.replace(AMOUNT_RE, " ");
    if (
      PIN_RE.test(withoutAmounts) &&
      (INDIAN_PLACE_RE.test(withoutAmounts) || STREET_WORD_RE.test(withoutAmounts) || COMMA_LOCALITY_PIN_RE.test(withoutAmounts))
    ) {
      return true;
    }
    if (
      EXPLICIT_ADDRESS_LABEL_RE.test(withoutAmounts) &&
      (/\d/.test(withoutAmounts) || INDIAN_PLACE_RE.test(withoutAmounts) || STREET_WORD_RE.test(withoutAmounts))
    ) {
      return true;
    }
    return UNIT_NUMBER_RE.test(text) || ORDINAL_UNIT_RE.test(withoutAmounts) || STREET_NUM_RE.test(withoutAmounts);
  }

  function resetPatterns() {
    EMAIL_RE.lastIndex = 0;
    UPI_RE.lastIndex = 0;
    PHONE_RE.lastIndex = 0;
    OTP_RE.lastIndex = 0;
    CARD_RE.lastIndex = 0;
    AADHAAR_RE.lastIndex = 0;
    GSTIN_RE.lastIndex = 0;
    PAN_RE.lastIndex = 0;
  }

  /** @param {string} text @returns {boolean} */
  function hasCardMatch(text) {
    CARD_RE.lastIndex = 0;
    let m;
    while ((m = CARD_RE.exec(text)) !== null) {
      if (!isCardLike(m[0])) continue;
      const before = text.slice(Math.max(0, m.index - 24), m.index);
      if (ORDER_PREFIX_RE.test(before)) continue;
      return true;
    }
    return false;
  }

  /* Which private-looking thing a piece of text holds: "email", "upi", "code", "phone", "card",
   * "aadhaar", "gstin", "pan", "address", or null. */
  /** @param {any} text @returns {string | null} */
  function sensitiveKind(text) {
    if (!text || typeof text !== "string") {
      return null;
    }
    resetPatterns();
    if (EMAIL_RE.test(text)) {
      return "email";
    }
    if (UPI_RE.test(text)) {
      return "upi";
    }
    if (OTP_RE.test(text)) {
      return "code";
    }
    if (GSTIN_RE.test(text)) {
      return "gstin";
    }
    if (PAN_RE.test(text)) {
      return "pan";
    }
    if (PHONE_RE.test(text)) {
      return "phone";
    }
    if (hasCardMatch(text)) {
      return "card";
    }
    if (AADHAAR_RE.test(text)) {
      return "aadhaar";
    }
    if (isAddress(text)) {
      return "address";
    }
    return null;
  }

  /** @param {any} text @returns {boolean} */
  function containsSensitivePattern(text) {
    return sensitiveKind(text) !== null;
  }

  /* Replaces anything that looks like an email, UPI id, card, phone, OTP/PIN, Aadhaar, PAN, GSTIN, or printed address. */
  /** @param {any} text @returns {string} */
  function maskSensitiveText(text) {
    if (!text || typeof text !== "string") {
      return "";
    }
    resetPatterns();
    if (isAddress(text)) {
      // The street can stand on either side of the words that give it away, so all of it goes; prices stay.
      return ["[hidden address]", ...findAmounts(text).map((found) => found.raw)].join(" ");
    }
    // Phones first (never swallow adjacent cards), then cards, then 12-digit Aadhaar.
    return text
      .replace(EMAIL_RE, "[hidden email]")
      .replace(UPI_RE, "[hidden upi id]")
      .replace(OTP_RE, "$1[hidden code]")
      .replace(GSTIN_RE, "[hidden gstin]")
      .replace(PAN_RE, "[hidden pan]")
      .replace(PHONE_RE, "[hidden phone]")
      .replace(CARD_RE, (match, offset, full) => {
        if (!isCardLike(match)) return match;
        const before = full.slice(Math.max(0, offset - 24), offset);
        return ORDER_PREFIX_RE.test(before) ? match : "[hidden card]";
      })
      .replace(AADHAAR_RE, "[hidden aadhaar]");
  }

  /** @param {string} digits @returns {number | null} */
  function toPaise(digits) {
    const parts = digits.split(".");
    const rupees = parts[0].replace(/,/g, "");
    if (!/^\d+$/.test(rupees)) {
      return null;
    }
    const fraction = (parts[1] || "").padEnd(2, "0").slice(0, 2);
    return Number(rupees) * 100 + Number(fraction);
  }

  /* "₹1,447", "Rs. 999" and "INR 1,048.50" all become the same shape: ₹, then the digits as printed. */
  /** @param {string} raw @returns {string} */
  function normaliseAmount(raw) {
    return "₹" + raw.replace(/^[\s,]+|[\s,]+$/g, "").replace(/\s+/g, "");
  }

  /* Every amount in a piece of text, left to right. */
  /** @param {any} text @returns {Array<{ raw: string, amount: string, paise: number, index: number }>} */
  function findAmounts(text) {
    if (!text) {
      return [];
    }
    AMOUNT_RE.lastIndex = 0;
    const found = [];
    let match;
    while ((match = AMOUNT_RE.exec(text)) !== null) {
      const digits = match[0].match(/[\d,]+(?:\.\d{1,2})?$/);
      const paise = digits ? toPaise(digits[0]) : null;
      if (!digits || paise === null) {
        continue;
      }
      // "-₹51" is a discount; "Plan - ₹999" and "₹100-₹200" are not.
      const minus = /(?:^|\s)[-−–]$/.test(text.slice(0, match.index));
      found.push({ raw: match[0], amount: (minus ? "-" : "") + normaliseAmount(digits[0]), paise: minus ? -paise : paise, index: match.index });
    }
    return found;
  }

  /* Paise from one printed amount, or null when the text is not exactly one amount. */
  /** @param {any} text @returns {number | null} */
  function amountToPaise(text) {
    if (typeof text !== "string") {
      return null;
    }
    const minus = /^\s*[-−–]/.test(text);
    const trimmed = text.replace(/^\s*[-−–]/, "").trim();
    if (!WHOLE_AMOUNT_RE.test(trimmed)) {
      return null;
    }
    const digits = trimmed.match(/[\d,]+(?:\.\d{1,2})?$/);
    const paise = digits ? toPaise(digits[0]) : null;
    return minus && paise !== null ? -paise : paise;
  }

  /* Indian grouping, as a page prints it: 104800 -> "₹1,048", 12345600 -> "₹1,23,456". */
  /** @param {number} paise @returns {string} */
  function formatPaise(paise) {
    const rupees = Math.floor(Math.abs(paise) / 100);
    const fraction = Math.abs(paise) % 100;
    let digits = String(rupees);
    let grouped = "";
    while (digits.length > (grouped ? 2 : 3)) {
      const take = grouped ? 2 : 3;
      grouped = "," + digits.slice(digits.length - take) + grouped;
      digits = digits.slice(0, digits.length - take);
    }
    return (paise < 0 ? "-₹" : "₹") + digits + grouped + (fraction ? "." + String(fraction).padStart(2, "0") : "");
  }

  /* "15:00" -> 900, "1:02:03" -> 3723, anything else -> null */
  /** @param {any} text @returns {number | null} */
  function countdownSeconds(text) {
    const match = typeof text === "string" ? text.match(COUNTDOWN_RE) : null;
    if (!match || Number(match[2]) > 59) {
      return null;
    }
    const first = Number(match[1]);
    const seconds = Number(match[2]);
    if (match[3] === undefined) {
      return first * 60 + seconds;
    }
    return first > 59 || Number(match[3]) > 59 ? null : first * 3600 + seconds * 60 + Number(match[3]);
  }

  /** @param {number} totalSeconds @returns {string} */
  function formatDuration(totalSeconds) {
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return (minutes < 10 ? "0" : "") + minutes + ":" + (seconds < 10 ? "0" : "") + seconds;
  }

  /* The clock shown next to the words "Demo time", in ms on today's date; null when the page shows none. */
  /** @param {any} text @param {number} now @returns {number | null} */
  function demoTimeMs(text, now) {
    const match = typeof text === "string" ? text.match(DEMO_TIME_RE) : null;
    if (!match) {
      return null;
    }
    const date = new Date(now);
    date.setHours(Number(match[1]), Number(match[2]), Number(match[3] || 0), 0);
    return date.getTime();
  }

  /** @param {number} ms @returns {string} */
  function formatClock(ms) {
    const date = new Date(ms);
    /** @param {number} n @returns {string} */
    const pad = (n) => String(n).padStart(2, "0");
    return pad(date.getHours()) + ":" + pad(date.getMinutes()) + ":" + pad(date.getSeconds());
  }

  /* "once", "monthly" or "yearly", from the words around an amount. */
  /** @param {string} text @returns {"once" | "monthly" | "yearly"} */
  function periodOf(text) {
    if (MONTHLY_RE.test(text)) {
      return "monthly";
    }
    return YEARLY_RE.test(text) ? "yearly" : "once";
  }

  /* Parses introductory monthly subscription offers such as:
   *   "₹99 for 1st month, then ₹799/month"     -> { intro_amount: "₹99", intro_months: 1, intro_is_total: true,  regular_amount: "₹799" }
   *   "₹99/mo for 3 months, then ₹499/mo"      -> { intro_amount: "₹99", intro_months: 3, intro_is_total: false, regular_amount: "₹499" }
   *   "₹99 for 3 months, then ₹139/month"      -> { intro_amount: "₹99", intro_months: 3, intro_is_total: true,  regular_amount: "₹139" }
   * Returns null when the text is not a monthly introductory offer. */
  /** @param {any} text @returns {{ intro_amount: string, intro_months: number, intro_is_total: boolean, regular_amount: string } | null} */
  function introRateOf(text) {
    if (!text || typeof text !== "string") {
      return null;
    }
    const amounts = findAmounts(text);
    if (amounts.length < 2) {
      return null;
    }
    for (let i = 0; i < amounts.length - 1; i++) {
      const intro = amounts[i];
      const regular = amounts[i + 1];
      if (intro.paise < 0 || regular.paise <= 0) {
        continue;
      }
      const between = text.slice(intro.index + intro.raw.length, regular.index);
      const afterRegular = text.slice(regular.index + regular.raw.length);
      if (!INTRO_PER_MONTH_RE.test(afterRegular)) {
        continue;
      }
      if (!INTRO_THEN_RE.test(between)) {
        continue;
      }
      const perMonth = INTRO_PER_MONTH_RE.test(between);
      /** @type {number | null} */
      let introMonths = null;
      const nMatch = between.match(INTRO_N_MONTHS_RE);
      if (nMatch) {
        introMonths = Number(nMatch[1]);
      } else if (INTRO_FIRST_MONTH_RE.test(between)) {
        introMonths = 1;
      }
      if (introMonths === null || !Number.isInteger(introMonths) || introMonths < 1 || introMonths > 11) {
        continue;
      }
      return {
        intro_amount: intro.amount,
        intro_months: introMonths,
        intro_is_total: !perMonth,
        regular_amount: regular.amount
      };
    }
    return null;
  }

  /** @param {any} text @returns {string} */
  function cleanText(text) {
    return (text || "").replace(/\s+/g, " ").trim();
  }

  /* The words before an amount, without trailing punctuation: "KoraClub Protect+ cover, ₹399 a year" -> "KoraClub Protect+ cover" */
  /** @param {string} text @param {number} amountIndex @returns {string} */
  function labelBefore(text, amountIndex) {
    return cleanText(text.slice(0, amountIndex)).replace(/[\s:,.\-−–—(]+$/, "");
  }

  /* Colour helpers for css strings like "#9ca3af", "rgb(31, 41, 55)" or "rgba(0, 0, 0, 0.6)". */
  /** @param {any} css @returns {{ r: number, g: number, b: number, a: number } | null} */
  function parseColour(css) {
    if (typeof css !== "string") {
      return null;
    }
    const s = css.trim().toLowerCase();
    const rgb = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([0-9.]+)\s*)?\)$/);
    if (rgb) {
      return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]), a: rgb[4] === undefined ? 1 : Number(rgb[4]) };
    }
    const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
    if (hex) {
      const h = hex[1];
      const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
      return { r: parseInt(full.slice(0, 2), 16), g: parseInt(full.slice(2, 4), 16), b: parseInt(full.slice(4, 6), 16), a: 1 };
    }
    return null;
  }

  /** @param {number} c @returns {number} */
  function channelLuminance(c) {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }

  /** @param {{ r: number, g: number, b: number }} colour @returns {number} */
  function luminance(colour) {
    return 0.2126 * channelLuminance(colour.r) + 0.7152 * channelLuminance(colour.g) + 0.0722 * channelLuminance(colour.b);
  }

  /* WCAG contrast ratio between two css colours, rounded to two decimals, or null when either is unknown. */
  /** @param {string | { r: number, g: number, b: number } | null} foreground @param {string | { r: number, g: number, b: number } | null} background @returns {number | null} */
  function contrastRatio(foreground, background) {
    const fg = typeof foreground === "string" ? parseColour(foreground) : foreground;
    const bg = typeof background === "string" ? parseColour(background) : background;
    if (!fg || !bg) {
      return null;
    }
    const lighter = Math.max(luminance(fg), luminance(bg));
    const darker = Math.min(luminance(fg), luminance(bg));
    return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
  }

  const api = {
    findAmounts,
    amountToPaise,
    normaliseAmount,
    formatPaise,
    countdownSeconds,
    formatDuration,
    demoTimeMs,
    formatClock,
    periodOf,
    introRateOf,
    cleanText,
    labelBefore,
    passesLuhn,
    maskSensitiveText,
    containsSensitivePattern,
    sensitiveKind,
    parseColour,
    contrastRatio
  };

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.DarkLensParse = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
