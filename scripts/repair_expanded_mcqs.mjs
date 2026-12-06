import fs from 'fs';
import vm from 'vm';

const ctx = { window: {} };
vm.runInNewContext(fs.readFileSync('public/initial_data.js', 'utf8'), ctx);
const db = ctx.window.INITIAL_DATA;

const GENERIC_KEYS = new Set([
  'गठन', 'तरल पदार्थ', 'परिभाषा', 'विशेषता', 'विशेषताएं', 'विशेषताएँ', 'उदाहरण', 'कार्य', 'उपयोग',
  'लक्षण', 'प्रमुख लक्षण', 'कारण', 'उपचार', 'चिकित्सा', 'नोट', 'अर्थ', 'प्रकार', 'महत्व', 'लाभ', 'हानि',
  'स्थिति', 'स्थान', 'संरचना', 'नाम', 'अन्य नाम', 'संख्या', 'मात्रा', 'समय', 'अवधि', 'समय अवधि',
  'शब्द उत्पत्ति', 'शाब्दिक उत्पत्ति', 'मूल उद्देश्य', 'उद्देश्य', 'गलत/खराब', 'सही', 'प्रमुख', 'अन्य',
  'मुख्य', 'परिचय', 'निष्कर्ष', 'परिणाम', 'स्रोत', 'बनावट', 'खासियत', 'विवरण', 'पहचान', 'नियम',
  'सावधानी', 'सावधानियाँ', 'सावधानियां', 'विधि', 'विधियाँ', 'प्रभाव', 'प्रभावित अंग', 'संक्रमण माध्यम',
  'रोकथाम', 'नियंत्रण', 'रोग की प्रकृति', 'आकार', 'रंग', 'वजन', 'लंबाई', 'लम्बाई', 'इतिहास',
  'घोड़ा', 'कुत्ता', 'सुअर', 'सूअर', 'गाय', 'भैंस', 'भेड़', 'बकरी', 'ऊँट', 'मुर्गी', 'बिल्ली',
  'घोड़ों में सावधानी', 'पेशाब रोकना', 'सुविधाएँ', 'रोग नियंत्रण', 'नियोजित कार्यक्रम', 'समृद्धि बढ़ाना'
]);

const GENERIC_TOPICS_RE = /^(?:परिचय(?:\s*(?:एवं|और)\s*[^'"]+)?|प्रमुख उपयोग|मुख्य उपयोग|मुख्य उद्देश्य(?:\s*\([^)]*\))?|उद्देश्य|मुख्य क्रियाएँ(?:\s*(?:एवं|और)\s*[^'"]+)?|अन्य पशुओं के जनन तन्त्र में अन्तर|अन्तर|अंतर|कारक\s*\(?Etiology\)?|लक्षण|प्रमुख लक्षण|उपचार|चिकित्सा|उदाहरण|विशेषताएँ?|सावधानियाँ?|नोट|विवरण|परिभाषा|महत्वपूर्ण परिभाषाएं|कार्य|प्रकार|स्रोत|महत्व|लाभ|हानि|पहचान|संरचना|वर्गीकरण)$/i;

const ANIMAL_ONLY_KEY_RE = /^(?:गाय|भैंस|भेड़|बकरी|घोड़ा|घोड़ी|कुत्ता|कुतिया|बिल्ली|सूअर|सुअर|ऊँट|ऊंट|मुर्गी|पक्षी|बछड़ा|मेमना)(?:\s*\([^)]*\))?$/;

function cleanText(s) {
  return String(s || '')
    .replace(/[✓✔☑✅❌•★☆►▪▸]/g, ' ')
    .replace(/\?\s*\?+/g, '?')
    .replace(/^\([a-dA-D]\)\s*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function norm(s) {
  return cleanText(s)
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[।?!.,'"\-–—:;\/\[\]{}*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hashStr(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const ORDINAL_SETS = [
  ['पहला', 'दूसरा', 'तीसरा', 'चौथा', 'पाँचवाँ'],
  ['प्रथम', 'द्वितीय', 'तृतीय', 'चतुर्थ', 'पंचम']
];

const UNIT_PATTERNS = [
  { name: 'mg_kg', unit: 'mg/kg', re: /^(\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?)\s*(mg\s*\/\s*kg|मि\.?ग्रा\.?\s*\/\s*किग्रा)\.?$/i },
  { name: 'ml_kg', unit: 'ml/kg', re: /^(\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?)\s*(ml\s*\/\s*kg|मि\.?ली\.?\s*\/\s*किग्रा)\.?$/i },
  { name: 'day', unit: 'दिन', re: /^(\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?)\s*(दिन|दिनों|days?)\.?$/i },
  { name: 'month', unit: 'माह', re: /^(\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?)\s*(माह|महीने|महीना|months?)\.?$/i },
  { name: 'week', unit: 'सप्ताह', re: /^(\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?)\s*(सप्ताह|हफ्ते|weeks?)\.?$/i },
  { name: 'year_dur', unit: 'वर्ष', re: /^(\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?)\s*(वर्ष|साल|years?)\.?$/i },
  { name: 'hour', unit: 'घंटे', re: /^(\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?)\s*(घंटे|घंटा|घण्टे|hours?|hrs?)\.?$/i },
  { name: 'min', unit: 'मिनट', re: /^(\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?)\s*(मिनट|minutes?|mins?)\.?$/i },
  { name: 'temp_c', unit: '°C', re: /^(\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?)\s*(°\s*C|डिग्री\s*सेल्सियस)\.?$/i },
  { name: 'temp_f', unit: '°F', re: /^(\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?)\s*(°\s*F|डिग्री\s*फारेनहाइट)\.?$/i },
  { name: 'pair', unit: 'जोड़ी', re: /^(\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?)\s*(जोड़ी|जोड़ी|pairs?)\.?$/i },
  { name: 'ml', unit: 'ml', re: /^(\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?)\s*(ml|मि\.?ली\.?|मिलीलीटर)\.?$/i },
  { name: 'mg', unit: 'mg', re: /^(\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?)\s*(mg|मि\.?ग्रा\.?)\.?$/i },
  { name: 'gm', unit: 'ग्राम', re: /^(\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?)\s*(ग्राम|gm|g)\.?$/i },
  { name: 'kg', unit: 'किग्रा', re: /^(\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?)\s*(किग्रा|किलोग्राम|kg)\.?$/i },
  { name: 'cm', unit: 'सेमी', re: /^(\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?)\s*(सेमी|cm|सेंटीमीटर)\.?$/i },
  { name: 'pct', unit: '%', re: /^(\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?)\s*(%|प्रतिशत)\.?$/i },
  { name: 'ph', unit: 'pH', re: /^(?:pH\s*)?(\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?)\s*(?:pH)?$/i },
  { name: 'year', unit: '', re: /^(18\d{2}|19\d{2}|20[0-2]\d)(?:\s*ई\.?)?$/ },
  { name: 'plain_num', unit: '', re: /^(\d+(?:\.\d+)?)\.?$/ }
];

const RAJ_DISTRICTS_RE = /(जयपुर|जोधपुर|उदयपुर|कोटा|अजमेर|बीकानेर|भरतपुर|अलवर|बाड़मेर|जैसलमेर|नागौर|पाली|सिरोही|जालोर|डूंगरपुर|बांसवाड़ा|प्रतापगढ़|चित्तौड़गढ़|भीलवाड़ा|राजसमंद|बूंदी|बारां|झालावाड़|सवाई माधोपुर|करौली|धौलपुर|दौसा|टोंक|सीकर|झुंझुनूं|चूरू|हनुमानगढ़|श्रीगंगानगर|गंगानगर|ब्यावर|बालोतरा|डीग|फलोदी|जोधपुर)/;

function isValidNumberToken(rawNum) {
  if (/[-–]/.test(rawNum)) {
    const parts = rawNum.split(/[-–]/).map(x => parseFloat(x.trim()));
    if (parts.length !== 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) return false;
    if (parts[0] <= 0 || parts[1] <= 0 || parts[0] >= parts[1]) return false; // catches "5 - 1.0"
    return true;
  }
  const n = parseFloat(rawNum);
  return Number.isFinite(n) && n > 0; // catches "0mg/kg"
}

function classifyAnswer(ans) {
  const s = cleanText(ans).replace(/[।.]$/, '').trim();
  for (const set of ORDINAL_SETS) {
    if (set.includes(s)) return { cat: 'ordinal', set };
  }
  for (const up of UNIT_PATTERNS) {
    if (up.name === 'ph' && !/pH/i.test(s)) continue;
    const m = s.match(up.re);
    if (m) {
      if (up.name !== 'year' && !isValidNumberToken(m[1])) {
        return { cat: 'malformed_num' };
      }
      return { cat: 'unit_' + up.name, numPart: m[1], unitText: (m[2] || up.unit || '').trim() };
    }
  }
  if (/का अध्ययन/.test(s) && !/:$/.test(s) && !/निम्नलिखित/.test(s)) {
    return { cat: 'study_branch' };
  }
  if (/(आगे का|पीछे का|ऊपर का|नीचे का|मध्य रेखा|बाहर की ओर|अंदर की ओर|सिर की ओर|पूंछ की ओर|निकट का भाग|दूर का भाग|तरफ का भाग|की ओर का भाग|सतह का भाग|दो बराबर भागों में|लम्बवत्|हॉरिजॉन्टल|अनुप्रस्थ|पार्श्व भाग)/.test(s) && s.length <= 95) {
    return { cat: 'direction_pos' };
  }
  if (/(इटिस|itis|ओसिस|osis|एनीमिया|बुखार|ज्वर|रोग|फीवर|पॉक्स|प्लेग|थनैला|अफारा|डिस्टोकिया)\)?$/i.test(s) && s.length <= 50 && s.split(' ').length <= 6) {
    return { cat: 'disease' };
  }
  if (RAJ_DISTRICTS_RE.test(s) && s.length <= 36 && s.split(' ').length <= 4) {
    return { cat: 'place_district' };
  }
  if (/(होता है|होती है|होते हैं|कहते हैं|कहा जाता है|किया जाता है|करता है|करती है|जाती है|जाता है|पाया जाता है|पाई जाती है|मिलता है|बनता है|बनती है|रहता है|रहती है|देता है|देती है|बनाता है|बनाती है|रोकता है|रोकती है)$/.test(s)) {
    return { cat: 'clause_stmt' };
  }
  return { cat: 'other' };
}

function generateUnitDistractors(ans, cls) {
  const s = cleanText(ans).replace(/[।.]$/, '').trim();
  const cat = cls.cat;
  const seed = hashStr(s);

  if (cat === 'unit_year') {
    const y = parseInt(s.match(/\d{4}/)[0], 10);
    const suffix = /ई/.test(s) ? ' ई.' : '';
    const offsets = [-6, -3, 3, 5, -2, 4, -8, 7].filter(d => y + d >= 1800 && y + d <= 2026);
    const picked = [];
    for (let i = 0; i < offsets.length && picked.length < 3; i++) {
      const val = (y + offsets[(seed + i) % offsets.length]) + suffix;
      if (val !== s && !picked.includes(val)) picked.push(val);
    }
    return picked.length === 3 ? picked : null;
  }

  const numPart = cls.numPart;
  if (!numPart) return null;
  const unitSuffix = cls.unitText ? (cat === 'unit_pct' || cat === 'unit_temp_c' || cat === 'unit_temp_f' ? cls.unitText : ' ' + cls.unitText) : '';
  const isRange = /[-–]/.test(numPart);

  if (isRange) {
    const [a, b] = numPart.split(/[-–]/).map(x => parseFloat(x.trim()));
    const span = Math.max(1, b - a);
    const dec = /\./.test(numPart) ? 1 : 0;
    const shifts = [-span, span, span * 2, -span * 2, Math.max(1, Math.round(span * 0.5)), span * 3];
    const picked = [];
    for (const sh of shifts) {
      const na = a + sh;
      const nb = b + sh;
      if (na <= 0 || nb <= na) continue;
      if (cat === 'unit_pct' && nb > 100) continue;
      if (cat === 'unit_ph' && (na < 1 || nb > 14)) continue;
      const fmt = v => (dec ? v.toFixed(1) : String(Math.round(v)));
      const str = `${fmt(na)}-${fmt(nb)}${unitSuffix}`;
      if (norm(str) !== norm(s) && !picked.includes(str)) picked.push(str);
      if (picked.length === 3) break;
    }
    return picked.length === 3 ? picked : null;
  }

  const n = parseFloat(numPart);
  const isInt = !/\./.test(numPart);
  let deltas;
  if (cat === 'unit_temp_c' || cat === 'unit_ph') {
    deltas = [-1.5, 1.5, 3, -3, 2, -2];
  } else if (cat === 'unit_temp_f') {
    deltas = [-2, 2, 4, -4, 3, -3];
  } else if (n <= 5) {
    deltas = isInt ? [1, 2, 3, -1, 4, 5] : [0.5, 1.0, 2.0, -0.5, 1.5];
  } else if (n <= 25) {
    deltas = [-2, 2, 4, -4, 5, 6];
  } else if (n <= 100) {
    deltas = [-5, 5, 10, -10, 15, -15];
  } else {
    deltas = [-20, 20, 40, -40, 30, -30];
  }

  const picked = [];
  for (let i = 0; i < deltas.length && picked.length < 3; i++) {
    const d = deltas[(seed + i) % deltas.length];
    const v = n + d;
    if (v <= 0) continue;
    if (cat === 'unit_pct' && v > 100) continue;
    if (cat === 'unit_ph' && (v < 1 || v > 14)) continue;
    const numStr = isInt ? String(Math.round(v)) : v.toFixed(1);
    const str = `${numStr}${unitSuffix}`;
    if (norm(str) !== norm(s) && !picked.includes(str)) picked.push(str);
  }
  return picked.length === 3 ? picked : null;
}

function isBadAnswerText(rawAns) {
  if (!rawAns || rawAns.length < 2 || rawAns.length > 130) return true;
  if (/[:;]\s*$/.test(rawAns)) return true;
  if (/निम्नलिखित|नीचे दिए|इस प्रकार हैं|आगे दिया/.test(rawAns)) return true;
  if (/^(?:इसमें|इसका|इसकी|इसके|यह भी|वह भी|वह चाहता|भाग\s+)/.test(rawAns)) return true;
  // Unbalanced parentheses
  const openP = (rawAns.match(/\(/g) || []).length;
  const closeP = (rawAns.match(/\)/g) || []).length;
  if (openP !== closeP) return true;
  return false;
}

function isBadQuestionContext(rawQ, rawAns) {
  if (!rawQ || rawQ.length < 18) return true;
  // Check trailing truncated/preposition key like 'सिरा मार्ग (I/v) द्वारा तरल पदार्थ जैसे'
  const qm = rawQ.match(/'([^']+)'/);
  const key = qm ? qm[1].trim() : '';

  if (key) {
    if (/(?:जैसे|अतः|क्योंकि|अर्थात|तथा|एवं|या|की|के|को|में|से)$/.test(key)) return true;
    if (ANIMAL_ONLY_KEY_RE.test(key)) return true;
  }

  // Extract topic before 'में' / 'के संदर्भ में' / 'के संबंध में'
  const tm = rawQ.match(/^(.+?)\s+(?:के संदर्भ में|के संबंध में|में)\s+'([^']+)'/);
  if (tm) {
    const topic = tm[1].trim();
    const term = tm[2].trim();
    if (GENERIC_TOPICS_RE.test(topic)) {
      // Only allow if term itself is a rich, specific scientific/medical term (not generic)
      if (GENERIC_KEYS.has(term) || term.length < 5) return true;
      const hasProperTerm = /\([A-Za-z][A-Za-z\s\-]{3,}\)/.test(term) || /लॉजी|logy|इटिस|itis|ओसिस|osis|हार्मोन|विटामिन|अम्ल|ग्रंथि/i.test(term);
      if (!hasProperTerm) return true;
    }
    if (GENERIC_KEYS.has(term) && GENERIC_TOPICS_RE.test(topic)) return true;
    // Also reject generic key like 'स्थान', 'समय अवधि', 'इतिहास' unless topic is clearly specific
    if (/^(?:स्थान|समय अवधि|इतिहास|सावधानी|घोड़ों में सावधानी|पेशाब रोकना)$/.test(term) && topic.length < 18) return true;
  }

  if (rawQ.startsWith("'") && !rawQ.includes(' में ')) return true;
  if (/^प्रमुख उपयोग की सही परिभाषा/.test(rawQ)) return true;

  // Answer leaked inside question
  const normAns = norm(rawAns);
  if (normAns.length >= 7 && norm(rawQ).includes(normAns)) return true;
  return false;
}

function shareTooManyWords(a, b) {
  const stop = new Set(['का', 'की', 'के', 'को', 'में', 'से', 'पर', 'और', 'या', 'एक', 'यह', 'है', 'हैं', 'अध्ययन', 'होता', 'होती', 'कहा', 'जाता', 'भाग', 'पशु', 'शरीर', 'करता', 'करती', 'लिए']);
  const wa = new Set(norm(a).split(' ').filter(w => w.length >= 3 && !stop.has(w)));
  const wb = new Set(norm(b).split(' ').filter(w => w.length >= 3 && !stop.has(w)));
  if (wa.size === 0 || wb.size === 0) return false;
  let inter = 0;
  for (const w of wa) if (wb.has(w)) inter++;
  return inter / Math.min(wa.size, wb.size) >= 0.6;
}

function rewriteQuestion(qText, ans) {
  const q = cleanText(qText);
  const m = q.match(/^(.+?)\s+(?:के संदर्भ में|के संबंध में|में)\s+'([^']+)'\s+(?:के संबंध में सही तथ्य क्या है|से क्या तात्पर्य(?:\/मान)? है|क्या है)\?$/);
  if (m) {
    const topic = m[1].trim();
    const term = m[2].trim();
    if (/का अध्ययन/.test(ans)) {
      return `${topic} में '${term}' के अंतर्गत किसका अध्ययन किया जाता है?`;
    }
    if (/^(?:लक्षण|प्रमुख लक्षण|मुख्य लक्षण)$/.test(term)) {
      return `'${topic}' का प्रमुख लक्षण निम्नलिखित में से कौन-सा है?`;
    }
    if (/^(?:कारण|रोगकारक|कारक जीवाणु|कारक विषाणु|मुख्य कारण)$/.test(term)) {
      return `'${topic}' का मुख्य कारण / रोगकारक कौन-सा है?`;
    }
    if (/^(?:उपचार|चिकित्सा|प्राथमिक उपचार)$/.test(term)) {
      return `'${topic}' के उपचार के संबंध में सही विकल्प कौन-सा है?`;
    }
    if (/^(?:कार्य|मुख्य कार्य|प्रमुख कार्य|उपयोग|प्रमुख उपयोग)$/.test(term)) {
      return `'${topic}' का मुख्य कार्य / उपयोग क्या है?`;
    }
    if (/^(?:परिभाषा|अर्थ)$/.test(term)) {
      return `'${topic}' की सही परिभाषा / अर्थ क्या है?`;
    }
    if (/^(?:उदाहरण|प्रमुख उदाहरण)$/.test(term)) {
      return `निम्नलिखित में से कौन-सा '${topic}' का सही उदाहरण है?`;
    }
    if (/^(?:अन्य नाम|उपनाम)$/.test(term)) {
      return `'${topic}' को अन्य किस नाम से जाना जाता है?`;
    }
    if (/^(?:प्रभावित अंग|मुख्य अंग)$/.test(term)) {
      return `'${topic}' में मुख्य रूप से कौन-सा अंग प्रभावित होता है?`;
    }
    if (/^(?:रोकथाम|बचाव|नियंत्रण)$/.test(term)) {
      return `'${topic}' की रोकथाम / नियंत्रण हेतु सही उपाय कौन-सा है?`;
    }
    if (/Anatomical Terminology/i.test(topic)) {
      return `एनाटॉमिकल शब्दावली (Anatomical Terminology) में '${term}' किसे दर्शाता है?`;
    }
    return `${topic} के अंतर्गत '${term}' के संबंध में सही विकल्प कौन-सा है?`;
  }
  return q;
}

// Strict semantic categories that are safe to pool within chapter/subject
const STRICT_HOMOGENEOUS_CATS = new Set([
  'study_branch', 'direction_pos', 'disease', 'place_district',
  'unit_mg_kg', 'unit_ml_kg', 'unit_day', 'unit_month', 'unit_week', 'unit_year_dur',
  'unit_hour', 'unit_min', 'unit_temp_c', 'unit_temp_f', 'unit_pair',
  'unit_ml', 'unit_mg', 'unit_gm', 'unit_kg', 'unit_cm', 'unit_pct', 'unit_ph'
]);

const report = [];
for (const [subKey, sub] of Object.entries(db.lsa_subjects || {})) {
  if (subKey === 'physiology') continue;

  // Build strict semantic pools + exact note-section sibling pools
  const subjectStrictPools = new Map();
  const chapterStrictPools = new Map();
  // Map: chapterIndex -> Map(normVal -> array of sibling strings from EXACT SAME note heading section)
  const noteSectionSiblingsByCh = new Map();

  function addStrict(map, cat, text) {
    if (!STRICT_HOMOGENEOUS_CATS.has(cat)) return;
    const clean = cleanText(text).replace(/[।.]$/, '').trim();
    if (isBadAnswerText(clean)) return;
    if (!map.has(cat)) map.set(cat, new Set());
    map.get(cat).add(clean);
  }

  (sub.chapters || []).forEach((ch, ci) => {
    const cMap = new Map();
    chapterStrictPools.set(ci, cMap);
    for (const q of ch.questions || []) {
      for (const opt of q.options || []) {
        const cls = classifyAnswer(opt);
        addStrict(cMap, cls.cat, opt);
        addStrict(subjectStrictPools, cls.cat, opt);
      }
    }
  });

  const notesPath = 'public/notes/' + subKey + '.json';
  if (fs.existsSync(notesPath)) {
    const nData = JSON.parse(fs.readFileSync(notesPath, 'utf8'));
    (nData.chapters || []).forEach((nch, ci) => {
      const cMap = chapterStrictPools.get(ci) || new Map();
      const sibMap = new Map();
      noteSectionSiblingsByCh.set(ci, sibMap);

      let currentSectionVals = [];
      const flushSection = () => {
        if (currentSectionVals.length >= 4) {
          for (const item of currentSectionVals) {
            const nv = norm(item.val);
            if (!nv) continue;
            const siblings = currentSectionVals
              .filter(other => norm(other.val) !== nv && other.cat === item.cat)
              .map(other => other.val);
            if (siblings.length >= 3) {
              const prev = sibMap.get(nv) || [];
              sibMap.set(nv, [...new Set([...prev, ...siblings])]);
            }
          }
        }
        currentSectionVals = [];
      };

      for (const b of nch.blocks || []) {
        if (b.t === 'h') {
          flushSection();
        } else if (b.t === 'kv' && b.v) {
          const val = cleanText(b.v).replace(/[।.]$/, '').trim();
          if (isBadAnswerText(val)) continue;
          const cls = classifyAnswer(val);
          if (cls.cat === 'malformed_num') continue;
          addStrict(cMap, cls.cat, val);
          addStrict(subjectStrictPools, cls.cat, val);
          currentSectionVals.push({ val, cat: cls.cat });
        } else if (b.t === 'tbl' && Array.isArray(b.rows) && b.rows.length >= 4) {
          const colCount = (b.headers || b.rows[0] || []).length;
          for (let col = 1; col < colCount; col++) {
            const colVals = b.rows
              .map(r => cleanText(r[col] || '').replace(/[।.]$/, '').trim())
              .filter(v => !isBadAnswerText(v));
            if (colVals.length >= 4) {
              for (const v of colVals) {
                const nv = norm(v);
                const siblings = colVals.filter(o => norm(o) !== nv);
                if (siblings.length >= 3) {
                  const prev = sibMap.get(nv) || [];
                  sibMap.set(nv, [...new Set([...prev, ...siblings])]);
                }
              }
            }
          }
        }
      }
      flushSection();
    });
  }

  let origCount = 0;
  let nBefore = 0;
  let droppedDup = 0;
  let droppedContext = 0;
  let droppedNoMatch = 0;
  let keptCleanN = 0;

  const subjectSeenNAns = new Set();

  (sub.chapters || []).forEach((ch, ci) => {
    const origQs = [];
    const nQs = [];
    const seenOrigNormQ = new Set();

    for (const q of ch.questions || []) {
      if (/_N\d+$/.test(String(q.id || ''))) {
        nQs.push(q);
      } else {
        const nq = norm(q.question);
        if (!seenOrigNormQ.has(nq)) {
          seenOrigNormQ.add(nq);
          origQs.push(q);
        }
      }
    }
    origCount += origQs.length;
    nBefore += nQs.length;

    const origAnswersNorm = new Set();
    const origFullBlobs = [];
    for (const oq of origQs) {
      const ans = (oq.options || [])[oq.correct_index] || '';
      if (norm(ans).length >= 3) origAnswersNorm.add(norm(ans));
      origFullBlobs.push((oq.question + ' ' + (oq.options || []).join(' ')).toLowerCase());
    }

    const keptN = [];
    const seenNTerms = new Set();
    const seenChNAns = new Set();
    const cStrict = chapterStrictPools.get(ci) || new Map();
    const sibMap = noteSectionSiblingsByCh.get(ci) || new Map();

    for (const q of nQs) {
      const rawQ = cleanText(q.question);
      const rawAns = cleanText((q.options || [])[q.correct_index] || '').replace(/[।.]$/, '').trim();
      const normAns = norm(rawAns);

      if (isBadAnswerText(rawAns) || isBadQuestionContext(rawQ, rawAns)) {
        droppedContext++;
        continue;
      }

      const cls = classifyAnswer(rawAns);
      if (cls.cat === 'malformed_num') {
        droppedContext++;
        continue;
      }

      // Deduplication (chapter orig + chapter N + subject-wide long answer N)
      if (origAnswersNorm.has(normAns) || seenChNAns.has(normAns) || (normAns.length >= 16 && subjectSeenNAns.has(normAns))) {
        droppedDup++;
        continue;
      }

      const qm = rawQ.match(/'([^']+)'/);
      if (qm) {
        const term = qm[1].trim();
        const termHindi = norm(term.replace(/\([^)]*\)/g, ''));
        const termEng = ((term.match(/\(([^)]+)\)/) || [])[1] || '').trim().toLowerCase();
        const termKey = termHindi || termEng;
        if (termKey && !GENERIC_KEYS.has(term) && seenNTerms.has(termKey)) {
          droppedDup++;
          continue;
        }
        const ansPrefix = normAns.slice(0, 14);
        const dupOrig = !GENERIC_KEYS.has(term) && origFullBlobs.some(blob => {
          const hasTerm = (termHindi.length >= 4 && blob.includes(termHindi)) || (termEng.length >= 4 && blob.includes(termEng));
          if (!hasTerm) return false;
          return (ansPrefix.length >= 5 && blob.includes(ansPrefix)) || /लॉजी|logy/i.test(term);
        });
        if (dupOrig) {
          droppedDup++;
          continue;
        }
        if (termKey && !GENERIC_KEYS.has(term)) seenNTerms.add(termKey);
      }

      // Build STRICTLY matched distractors:
      // Priority 1: Ordinal or exact same-unit numeric generator
      let distractors = null;
      if (cls.cat === 'ordinal') {
        distractors = cls.set.filter(x => x !== rawAns).slice(0, 3);
      } else if (cls.cat.startsWith('unit_')) {
        distractors = generateUnitDistractors(rawAns, cls);
      }

      const pickFromList = (list) => {
        if (!list || list.length < 3) return null;
        const minLen = Math.max(2, Math.floor(rawAns.length * 0.5));
        const maxLen = Math.max(rawAns.length + 14, Math.ceil(rawAns.length * 1.8));
        const seed = hashStr(q.id + rawAns);
        const valid = [];
        const seenOpt = new Set([normAns]);
        const qNorm = norm(rawQ);
        for (let i = 0; i < list.length; i++) {
          const cand = list[(seed + i * 7) % list.length];
          const nc = norm(cand);
          if (!nc || seenOpt.has(nc)) continue;
          if (cand.length < minLen || cand.length > maxLen) continue;
          if (nc.includes(normAns) || normAns.includes(nc)) continue;
          if (nc.length >= 6 && qNorm.includes(nc)) continue;
          if (shareTooManyWords(cand, rawAns)) continue;
          if (valid.some(v => shareTooManyWords(v, cand))) continue;
          seenOpt.add(nc);
          valid.push(cand);
          if (valid.length === 3) return valid;
        }
        return null;
      };

      // Priority 2: Exact same-section siblings from public/notes/<subKey>.json
      if (!distractors) {
        const sameSec = sibMap.get(normAns);
        if (sameSec && sameSec.length >= 3) {
          distractors = pickFromList(sameSec);
        }
      }

      // Priority 3: Strict homogeneous semantic category ONLY (NO catch-all mixing!)
      if (!distractors && STRICT_HOMOGENEOUS_CATS.has(cls.cat)) {
        const combined = [...(cStrict.get(cls.cat) || []), ...(subjectStrictPools.get(cls.cat) || [])];
        distractors = pickFromList([...new Set(combined)]);
      }

      if (!distractors || distractors.length !== 3) {
        droppedNoMatch++;
        continue;
      }

      const newQText = rewriteQuestion(rawQ, rawAns);
      const targetPos = hashStr(q.id) % 4;
      const newOpts = [...distractors];
      newOpts.splice(targetPos, 0, rawAns);

      seenChNAns.add(normAns);
      if (normAns.length >= 16) subjectSeenNAns.add(normAns);

      keptN.push({
        ...q,
        question: newQText,
        options: newOpts,
        correct_index: targetPos,
        note: `सही उत्तर: **${rawAns}**। (${ch.title})`
      });
      keptCleanN++;
    }

    ch.questions = [...origQs, ...keptN];
  });

  report.push({
    subject: subKey,
    orig: origCount,
    nBefore,
    keptCleanN,
    droppedDup,
    droppedContext,
    droppedNoMatch,
    finalTotal: origCount + keptCleanN
  });
}

console.table(report);

const lsaTotal = Object.values(db.lsa_subjects || {}).reduce(
  (sum, s) => sum + (s.chapters || []).reduce((cs, c) => cs + (c.questions || []).length, 0),
  0
);
const manifest = JSON.parse(fs.readFileSync('public/bundles/manifest.json', 'utf8'));
const lsaEntry = manifest.subjects.find(s => s.id === 'lsa_subjects');
if (lsaEntry) {
  lsaEntry.questionCount = lsaTotal;
  manifest.updatedAt = new Date().toISOString();
  fs.writeFileSync('public/bundles/manifest.json', JSON.stringify(manifest, null, 2) + '\n');
}

fs.writeFileSync('public/initial_data.js', 'window.INITIAL_DATA = ' + JSON.stringify(db) + ';');
console.log('Saved strictly repaired public/initial_data.js! New LSA total:', lsaTotal);
