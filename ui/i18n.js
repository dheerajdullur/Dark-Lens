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
      privacyNote: "Checkouts show a masked preview before sending. Sale checks send timing and price data without page text or pictures.",
      startTitle: "Check before you buy",
      startBody:
        "Review visible pricing cues and preselected extras, inspect a masked preview before any checkout cloud check, and compare checkout totals after you choose.",
      startChecks: [
        "Preselected extras & recurring charges",
        "Countdown shifts & post-expiry price checks",
        "Small or faint fees & decline wording",
      ],
      startLimits:
        "No auto-clicking. Checks visible page items only — cannot verify seller trustworthiness, stock, order fulfilment, or legal compliance.",
      viewSampleEmpty: "Preview no-flags state",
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
        "No flags were found in the visible page items checked. This cannot verify merchant trustworthiness, stock, or order fulfilment.",
      footerLocal: "Local mode ready",
      footerCloud: "Checkout preview before upload",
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
      privacyNote:
        "चेकआउट भेजने से पहले मास्क किया गया प्रीव्यू दिखता है। सेल जांच में बिना पेज टेक्स्ट या तस्वीर के केवल कीमत और समय डेटा भेजा जाता है।",
      startTitle: "खरीदने से पहले जांचें",
      startBody:
        "दिखाई देने वाले कीमत संकेतों और पहले से चुने विकल्पों की समीक्षा करें, किसी भी चेकआउट क्लाउड जांच से पहले मास्क किया गया प्रीव्यू देखें, और अपने चुनाव के बाद कुल बिल की तुलना करें।",
      startChecks: [
        "पहले से चुने गए अतिरिक्त शुल्क व रिन्यूअल",
        "रीलोड व समय समाप्त होने के बाद टाइमर व कीमत की जांच",
        "छोटे या हल्के अक्षरों वाले शुल्क व अस्वीकार विकल्प की भाषा",
      ],
      startLimits:
        "यह खुद क्लिक नहीं करता। केवल दिखाई देने वाले पेज अंशों की जांच करता है — विक्रेता की विश्वसनीयता, स्टॉक, डिलीवरी या कानूनी स्थिति की पुष्टि नहीं करता।",
      viewSampleEmpty: "बिना चेतावनी वाली स्थिति देखें",
      cancelBtn: "रद्द करें",
      stayLocalBtn: "केवल स्थानीय रखें",
      sendRedactedBtn: "मास्क की गई जांच भेजें",
      showFairPath: "कम शुल्क वाला विकल्प दिखाएं",
      compareBtn: "पहले और बाद की तुलना",
      rescanBtn: "फिर से जांचें",
      backToStart: "शुरू पर लौटें",
      tryAgain: "फिर प्रयास करें",
      nothingTitle: "जांचे गए अंशों में कोई चेतावनी नहीं मिली",
      nothingBody:
        "जांचे गए दिखाई देने वाले अंशों में कोई चेतावनी नहीं मिली। यह विक्रेता की विश्वसनीयता, स्टॉक या ऑर्डर डिलीवरी की पुष्टि नहीं कर सकता।",
      footerLocal: "स्थानीय मोड तैयार",
      footerCloud: "चेकआउट के लिए मास्क प्रीव्यू ज़रूरी",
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
      privacyNote:
        "చెకౌట్ పంపే ముందు మాస్క్ చేసిన ప్రివ్యూ కనిపిస్తుంది. సేల్ తనిఖీలు పేజీ టెక్స్ట్ లేదా చిత్రాలు లేకుండా ధర మరియు సమయ డేటాను మాత్రమే పంపుతాయి.",
      startTitle: "కొనే ముందు తనిఖీ చేయండి",
      startBody:
        "కనిపించే ధర సంకేతాలు మరియు ముందే ఎంపికైన అదనపు అంశాలను పరిశీలించండి, చెకౌట్ క్లౌడ్ తనిఖీకి ముందు మాస్క్ చేసిన ప్రివ్యూ చూడండి, మీ ఎంపిక తర్వాత మొత్తాన్ని పోల్చండి.",
      startChecks: [
        "ముందే ఎంపికైన అదనపు చార్జీలు & రెన్యూవల్స్",
        "రీలోడ్ మరియు గడువు ముగిసిన తర్వాత టైమర్ & ధర తనిఖీ",
        "చిన్న లేదా మసక ఫీజులు & తిరస్కరణ ఎంపిక పదజాలం",
      ],
      startLimits:
        "ఇది మీ తరపున క్లిక్ చేయదు. కనిపించే పేజీ అంశాలను మాత్రమే తనిఖీ చేస్తుంది — విక్రేత విశ్వసనీయత, స్టాక్, ఆర్డర్ డెలివరీ లేదా చట్టపరమైన అంశాలను నిర్ధారించదు.",
      viewSampleEmpty: "హెచ్చరికలు లేని స్థితిని చూడండి",
      cancelBtn: "రద్దు చేయండి",
      stayLocalBtn: "లోకల్‌గానే ఉంచండి",
      sendRedactedBtn: "మాస్క్ చేసిన తనిఖీ పంపండి",
      showFairPath: "తక్కువ చార్జీ ఎంపిక చూపించు",
      compareBtn: "ముందు & తర్వాత పోల్చండి",
      rescanBtn: "మళ్లీ తనిఖీ చేయండి",
      backToStart: "మొదటికి వెళ్ళండి",
      tryAgain: "మళ్లీ ప్రయత్నించండి",
      nothingTitle: "తనిఖీ చేసిన అంశాలలో హెచ్చరికలు లేవు",
      nothingBody:
        "తనిఖీ చేసిన కనిపించే అంశాలలో ఎటువంటి హెచ్చరికలు కనిపించలేదు. ఇది విక్రేత విశ్వసనీయత, స్టాక్ లేదా ఆర్డర్ డెలివరీని నిర్ధారించలేదు.",
      footerLocal: "లోకల్ మోడ్ సిద్ధం",
      footerCloud: "చెకౌట్ కోసం మాస్క్ ప్రివ్యూ తప్పనిసరి",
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
})(window);
