/**
 * DarkLens Side Panel — UI Localization Strings (EN / HI / TE)
 *
 * Key phrasing aligns with plan.md §2 uncertainty calibration.
 * Hindi and Telugu strings are DRAFT beta translations pending fluent
 * native-speaker review before public release.
 */
(function (global) {
  "use strict";

  const STRINGS = Object.freeze({
    "en-IN": {
      appSub: "Offer & Checkout Check · Beta",
      mockBanner: "Mock / Sample Data — no backend required",
      reviewBtn: "Review this offer",
      verifyLocallyBtn: "Verify locally (offline)",
      sendCountdownBtn: "Send countdown check",
      privacyNote: "Nothing is uploaded automatically. Review what would leave your browser first, or verify totals and countdowns 100% locally.",
      startTitle: "Check before you buy",
      startBody:
        "See what is pressuring you to act, review masked info before any cloud check, and verify checkout changes after you choose.",
      startChecks: [
        "Preselected extras & recurring charges",
        "Countdown shifts vs. real expiry",
        "Faint fees & pressured opt-out wording",
      ],
      startLimits:
        "No auto-clicking. Cannot verify warehouse stock or make legal verdicts.",
      viewSampleEmpty: "Preview clean store state",
      cancelBtn: "Cancel",
      stayLocalBtn: "Stay local only",
      sendRedactedBtn: "Send redacted check",
      showFairPath: "Show Fair Path",
      compareBtn: "Compare Before & After",
      rescanBtn: "Rescan page",
      backToStart: "Back to Start",
      tryAgain: "Try again",
      nothingTitle: "Nothing flagged on this page",
      nothingBody:
        "We found no pressure cues or unexpected charges in the visible page content.",
      footerLocal: "Local mode ready",
      footerCloud: "Redacted preview required",
      footerMock: "Adapter: mock",
      findingMessages: {
        optional_annual_extra_selected:
          "Protection is selected. It renews at ₹399 a year.",
        timer_shifted_reload:
          "The timer moved forward by 6 minutes. The price stayed the same.",
        unknown_stock: "We can't verify how many are left.",
        observed_decrease: "Your total fell by ₹399.",
      },
    },
    "hi-IN": {
      appSub: "ऑफ़र व चेकआउट जांच · बीटा",
      mockBanner: "मॉक / नमूना डेटा — बैकएंड की ज़रूरत नहीं",
      reviewBtn: "इस ऑफ़र की जांच करें",
      verifyLocallyBtn: "केवल स्थानीय जांच (ऑफ़लाइन)",
      sendCountdownBtn: "काउंटडाउन जांच भेजें",
      privacyNote: "पहले स्थानीय जांच। आपकी मंज़ूरी के बिना कुछ भी अपलोड नहीं होगा।",
      startTitle: "खरीदने से पहले जांचें",
      startBody:
        "देखें कि कौन-सा संकेत आपको जल्दी खरीदने के लिए दबाव डाल रहा है। किसी भी क्लाउड जांच से पहले निजी जानकारी छिपी हुई दिखेगी।",
      startChecks: [
        "पहले से चुने गए अतिरिक्त शुल्क व रिन्यूअल",
        "रीलोड पर टाइमर खिसकने की जांच",
        "हल्के अक्षरों वाले शुल्क व दबाव वाले बटन",
      ],
      startLimits:
        "यह खुद क्लिक नहीं करता। स्टॉक की पुष्टि या कानूनी फ़ैसला नहीं करता।",
      viewSampleEmpty: "साफ़ स्टोर स्थिति देखें",
      cancelBtn: "रद्द करें",
      stayLocalBtn: "केवल स्थानीय रखें",
      sendRedactedBtn: "मास्क की गई जांच भेजें",
      showFairPath: "सही विकल्प दिखाएं",
      compareBtn: "पहले और बाद की तुलना",
      rescanBtn: "फिर से जांचें",
      backToStart: "शुरू पर लौटें",
      tryAgain: "फिर प्रयास करें",
      nothingTitle: "इस पेज पर कोई चेतावनी नहीं मिली",
      nothingBody:
        "दिखाई दे रहे कंटेंट में कोई दबाव वाला संकेत या अतिरिक्त शुल्क नहीं मिला।",
      footerLocal: "स्थानीय मोड तैयार",
      footerCloud: "भेजने से पहले प्रीव्यू ज़रूरी",
      footerMock: "एडॉप्टर: मॉक",
      findingMessages: {
        optional_annual_extra_selected:
          "सुरक्षा प्लान चुना हुआ है। इसका नवीनीकरण हर साल ₹399 में होगा।",
        timer_shifted_reload:
          "टाइमर 6 मिनट आगे खिसक गया। कीमत वही रही।",
        unknown_stock: "हम बचे हुए स्टॉक की पुष्टि नहीं कर सकते।",
        observed_decrease: "आपका कुल बिल ₹399 कम हुआ।",
      },
    },
    "te-IN": {
      appSub: "ఆఫర్ & చెకౌట్ తనిఖీ · బీటా",
      mockBanner: "మాక్ / నమూనా డేటా — బ్యాకెండ్ అవసరం లేదు",
      reviewBtn: "ఈ ఆఫర్‌ను తనిఖీ చేయండి",
      verifyLocallyBtn: "లోకల్‌గా తనిఖీ చేయండి (ఆఫ్‌లైన్)",
      sendCountdownBtn: "కౌంట్‌డౌన్ తనిఖీ పంపండి",
      privacyNote: "మొదట లోకల్ తనిఖీ. మీ అనుమతి లేకుండా ఏదీ అప్‌లోడ్ కాదు.",
      startTitle: "కొనే ముందు తనిఖీ చేయండి",
      startBody:
        "మిమ్మల్ని త్వరగా కొనమని ఒత్తిడి చేస్తున్న అంశాలను చూడండి. క్లౌడ్ తనిఖీకి ముందే వ్యక్తిగత వివరాలు దాచిన ప్రివ్యూ కనిపిస్తుంది.",
      startChecks: [
        "ముందే ఎంపికైన అదనపు చార్జీలు & రెన్యూవల్స్",
        "రీలోడ్ తర్వాత టైమర్ మార్పుల తనిఖీ",
        "మసక ఫీజులు & ఒత్తిడితో కూడిన బటన్లు",
      ],
      startLimits:
        "ఇది మీ తరపున క్లిక్ చేయదు. స్టాక్ నిర్ధారణ లేదా చట్టపరమైన తీర్పు ఇవ్వదు.",
      viewSampleEmpty: "క్లీన్ స్టోర్ స్థితిని చూడండి",
      cancelBtn: "రద్దు చేయండి",
      stayLocalBtn: "లోకల్‌గానే ఉంచండి",
      sendRedactedBtn: "మాస్క్ చేసిన తనిఖీ పంపండి",
      showFairPath: "సరైన ఎంపిక చూపించు",
      compareBtn: "ముందు & తర్వాత పోల్చండి",
      rescanBtn: "మళ్లీ తనిఖీ చేయండి",
      backToStart: "మొదటికి వెళ్ళండి",
      tryAgain: "మళ్లీ ప్రయత్నించండి",
      nothingTitle: "ఈ పేజీలో హెచ్చరికలు లేవు",
      nothingBody:
        "కనిపిస్తున్న కంటెంట్‌లో ఎలాంటి ఒత్తిడి సంకేతాలు లేదా అదనపు చార్జీలు కనిపించలేదు.",
      footerLocal: "లోకల్ మోడ్ సిద్ధం",
      footerCloud: "పంపే ముందు ప్రివ్యూ తప్పనిసరి",
      footerMock: "అడాప్టర్: మాక్",
      findingMessages: {
        optional_annual_extra_selected:
          "రక్షణ ప్లాన్ ఎంపికై ఉంది. ప్రతి సంవత్సరం ₹399కి పునరుద్ధరించబడుతుంది.",
        timer_shifted_reload:
          "టైమర్ 6 నిమిషాలు ముందుకు జరిగింది. ధర మారలేదు.",
        unknown_stock: "ఇంకా ఎన్ని మిగిలి ఉన్నాయో మేము నిర్ధారించలేము.",
        observed_decrease: "మీ మొత్తం బిల్లు ₹399 తగ్గింది.",
      },
    },
  });

  function getStrings(locale) {
    return STRINGS[locale] || STRINGS["en-IN"];
  }

  global.DarkLensI18n = Object.freeze({
    STRINGS,
    getStrings,
  });
})(typeof globalThis !== "undefined" ? globalThis : window);
