#!/usr/bin/env node
/**
 * Automated MCQ Question Bank Audit Script for "Meri Taiyari"
 * Scans public/initial_data.js and all public/bundles/*.json for quality flaws.
 *
 * Usage:
 *   node scripts/audit_mcq_bank.cjs [--dump /path/to/report.json]
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = process.cwd();

function collectAllQuestions() {
  const all = [];
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'public/initial_data.js'), 'utf8'), ctx);
  const db = ctx.window.INITIAL_DATA;

  for (const cat of ['national_ca', 'rajasthan_ca']) {
    const dates = (db[cat] && db[cat].dates) || {};
    for (const dk of Object.keys(dates)) {
      (dates[dk].questions || []).forEach((q, idx) =>
        all.push({ file: 'public/initial_data.js', source: `initial_data:${cat}:${dk}`, idx, q })
      );
    }
  }
  if (db.rajasthan_gk) {
    for (const sk of Object.keys(db.rajasthan_gk)) {
      (db.rajasthan_gk[sk].chapters || []).forEach((ch) => {
        (ch.questions || []).forEach((q, idx) =>
          all.push({ file: 'public/initial_data.js', source: `initial_data:gk_${sk}:${ch.id || ch.title}`, idx, q })
        );
      });
    }
  }
  if (db.lsa_subjects) {
    const lsaList = Array.isArray(db.lsa_subjects) ? db.lsa_subjects : Object.values(db.lsa_subjects);
    lsaList.forEach((s) => {
      if (!s || typeof s !== 'object') return;
      (s.chapters || []).forEach((ch) => {
        (ch.questions || []).forEach((q, idx) =>
          all.push({ file: 'public/initial_data.js', source: `initial_data:lsa_${s.id || s.key}:${ch.id || ch.title}`, idx, q })
        );
      });
    });
  }
  if (db.science && Array.isArray(db.science.chapters)) {
    db.science.chapters.forEach((ch) => {
      (ch.questions || []).forEach((q, idx) =>
        all.push({ file: 'public/initial_data.js', source: `initial_data:science:${ch.id || ch.title}`, idx, q })
      );
    });
  }

  for (const fname of ['art_culture.json', 'geography.json', 'history.json', 'polity.json', 'lsa_subjects.json']) {
    const p = path.join(ROOT, 'public/bundles', fname);
    if (!fs.existsSync(p)) continue;
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (Array.isArray(data)) {
      data.forEach((s) =>
        (s.chapters || []).forEach((ch) =>
          (ch.questions || []).forEach((q, idx) =>
            all.push({ file: `public/bundles/${fname}`, source: `bundle:${fname}:${s.id}:${ch.id}`, idx, q })
          )
        )
      );
    } else if (Array.isArray(data.chapters)) {
      data.chapters.forEach((ch) =>
        (ch.questions || []).forEach((q, idx) =>
          all.push({ file: `public/bundles/${fname}`, source: `bundle:${fname}:${ch.id}`, idx, q })
        )
      );
    } else if (data && data.subjects && typeof data.subjects === 'object') {
      Object.values(data.subjects).forEach((s) => {
        if (!s || !Array.isArray(s.chapters)) return;
        s.chapters.forEach((ch) =>
          (ch.questions || []).forEach((q, idx) =>
            all.push({ file: `public/bundles/${fname}`, source: `bundle:${fname}:${s.id}:${ch.id}`, idx, q })
          )
        );
      });
    } else if (data && typeof data === 'object') {
      Object.values(data).forEach((s) => {
        if (!s || !Array.isArray(s.chapters)) return;
        s.chapters.forEach((ch) =>
          (ch.questions || []).forEach((q, idx) =>
            all.push({ file: `public/bundles/${fname}`, source: `bundle:${fname}:${s.id}:${ch.id}`, idx, q })
          )
        );
      });
    }
  }
  return all;
}

const STOP_LEAK = new Set([
  'भारत', 'राजस्थान', 'प्रथम', 'द्वितीय', 'तृतीय', 'चौथा', 'पहला', 'दूसरा', 'तीसरा',
  'सभी', 'कोई नहीं', 'उपर्युक्त सभी', 'दोनों', 'हाँ', 'नहीं', 'सही', 'गलत', 'अधिक', 'कम',
  'उत्तर', 'दक्षिण', 'पूर्व', 'पश्चिम', 'केवल 1', 'केवल 2', '1 और 2 दोनों', 'केवल कथन 1', 'केवल कथन 2'
]);

const PLACEHOLDER_RE = /^(?:विकल्प\s*[A-Dअ-द1-4]|option\s*[A-D1-4]|choice\s*[A-D1-4]|n\/?a|null|undefined|none|—|-|\.+|\?+)$/i;
const WRONG_HINT_RE = /\((?:पुरानी|पुराने|पुराना|गलत|अन्य|पहले|पूर्व|वर्तमान नहीं|केवल पुराना|old|legacy|deprecated|wrong|incorrect)[^)]*\)/i;
const HONORIFIC_PREFIX_RE = /^(?:सर|श्री|श्रीमती|सुश्री|डॉ\.?|प्रो\.?|न्यायमूर्ति|जस्टिस|पंडित|पं\.?|महाराजा|राजा|राव|ठाकुर|संत|स्वामी|महर्षि|आचार्य|कवि|चौधरी|महारानी|रानी|देवी)\s+/i;
const CA_COLON_LABEL_RE = /^(?:स्थापना|आधार\s*वर्ष|छात्राओं\s*हेतु|छात्रों\s*हेतु|ओपन\s*वर्ग|सीनियर\s*वर्ग|जूनियर\s*वर्ग|अंडर-\d+\s*श्रेणी\s*में|शांति|सेलिंग|संस्करण\s*व\s*स्थल|भारत\s*का\s*स्थान|नया\s*नाम|उद्घाटन\s*समारोह\s*ध्वजवाहक|पहला\s*पदक|पहला\s*स्वर्ण\s*पदक|प्रक्षेपण(?:\s*तिथि)?|पूरा\s*नाम|राष्ट्रीय\s*बाल\s*दिवस|अर्थशास्त्र|कक्षा\s*6\s*से\s*8|मुख्य\s*न्यायाधीश|भारतीय\s*स्क्वैश\s*टीम\s*कोच|ओवरऑल\s*चैंपियन|स्वर्ण\s*पदक|भारतीय\s*महिला\s*कबड्डी\s*टीम\s*कप्तान|अभियान|कुल\s*लंबाई|राजस्थान\s*की\s*समग्र\s*रैंक|महिला\s*पाइप\s*बैंड\s*टीम|सामान्य\s*राज्यों\s*के\s*लिए\s*60|भगवान\s*जगन्नाथ\s*जी\s*का\s*रथ|गोल्डन\s*बूट|नीरज\s*चोपड़ा|महात्मा\s*गांधी|सी\.वी\.\s*रमन)/i;

function norm(s) {
  return String(s || '').replace(/[\s\u200b\u200c\u200d\ufeff]+/g, ' ').trim();
}
function stripPunct(s) {
  return norm(s).replace(/[‘’'"“”()\[\]{}।.,;:!?–—\-]/g, '').toLowerCase().trim();
}
function stripHonorifics(s) {
  const base = stripPunct(s);
  let out = base;
  let prev = '';
  while (out !== prev) {
    prev = out;
    const candidate = out.replace(HONORIFIC_PREFIX_RE, '').trim();
    if (!candidate || /^(?:और|एवं|तथा|व)\b/.test(candidate)) break;
    out = candidate;
  }
  return out;
}

function runAudit() {
  const all = collectAllQuestions();
  console.log('TOTAL QUESTIONS ACROSS ENTIRE APP:', all.length);

  const stats = {
    placeholderOpt: [],
    badIndexOrCount: [],
    idxMismatch: [],
    exactDupOpt: [],
    honorificDupOpt: [],
    overlapOpt: [],
    answerLeakInQ: [],
    colonTruncatedCA: [],
    hintInWrongOpt: [],
    unbalancedParenOpt: [],
    strayChars: [],
    nonsenseTemplate: [],
    noteEmpty: []
  };

  for (const item of all) {
    const q = item.q;
    const qText = norm(q.question);
    const opts = Array.isArray(q.options) ? q.options.map(norm) : [];
    const ci = typeof q.correct_index === 'number'
      ? q.correct_index
      : (typeof q.correctIndex === 'number' ? q.correctIndex : -1);

    if (opts.length !== 4 || ci < 0 || ci > 3 || !opts[ci]) {
      stats.badIndexOrCount.push(item);
      continue;
    }
    if (typeof q.correctIndex === 'number' && typeof q.correct_index === 'number' && q.correctIndex !== q.correct_index) {
      stats.idxMismatch.push(item);
    }

    // 1. Placeholders / blank / corrupted
    if (opts.some((o) => !o || PLACEHOLDER_RE.test(o) || o.length < 1)) {
      stats.placeholderOpt.push(item);
    }

    // 2. Exact duplicates
    const seen = new Set(opts.map(stripPunct));
    if (seen.size < 4) stats.exactDupOpt.push(item);

    // 2b. Honorific duplicates (e.g. "सर एस.के. घोष" vs "एस.के. घोष")
    const honSeen = new Set();
    let hasHonDup = false;
    for (const o of opts) {
      const h = stripHonorifics(o);
      if (h.length >= 4 && honSeen.has(h)) {
        hasHonDup = true;
        break;
      }
      if (h.length >= 4) honSeen.add(h);
    }
    if (hasHonDup && seen.size === 4) stats.honorificDupOpt.push(item);

    // 3. Overlapping / confusingly similar options (whole-word boundaries only)
    let hasOverlap = false;
    for (let i = 0; i < 4 && !hasOverlap; i++) {
      for (let j = 0; j < 4 && !hasOverlap; j++) {
        if (i === j) continue;
        const a = stripPunct(opts[i]);
        const b = stripPunct(opts[j]);
        if (a.length >= 6 && b.length > a.length + 1 && !/^\d/.test(a)) {
          const aWords = a.split(' ').filter(Boolean);
          if (aWords.length >= 2 && (` ${b} `).includes(` ${a} `) && !/एवं|और|तथा|दोनों|सभी|उपर्युक्त|\+/.test(b)) {
            const extraPart = b.replace(a, '').trim();
            if (!/^(?:अतिरिक्त|उप|सहायक|मुख्य|गैर|उत्तर|दक्षिण|पूर्व|पश्चिम|अर्ध|महा|परम)$/.test(extraPart)) {
              hasOverlap = true;
            }
          }
        }
      }
    }
    if (hasOverlap) stats.overlapOpt.push(item);

    // 4. Direct Answer Leak in Question Stem
    const ans = opts[ci];
    const ansClean = ans.replace(/\s*\([^)]*\)\s*/g, '').trim();
    if (ansClean.length >= 3 && !STOP_LEAK.has(ansClean) && !/^\d+(\.\d+)?\s*(%|वर्ष|साल|किमी|मीटर|करोड़|लाख)?$/.test(ansClean)) {
      const esc = ansClean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const leakRe = new RegExp(`(^|[\\s‘’'"“”(\\-])${esc}($|[\\s‘’'"“”)\\-।,?:;])`, 'i');
      if (leakRe.test(qText)) {
        if (!/निम्नलिखित में से कौन|सत्य|असत्य|सुमेलित|असंगत|या\s+/.test(qText)) {
          stats.answerLeakInQ.push(item);
        }
      }
    }

    // 4b. Colon-truncated CA answer where label became answer
    if (item.source.includes('_ca:')) {
      const noteFirst = norm(q.note || q.explanation).replace(/^नोट:\s*/, '').split('\n')[0] || '';
      if ((noteFirst.startsWith(ans + ':') || noteFirst.startsWith(ans + ' :')) && CA_COLON_LABEL_RE.test(ans)) {
        stats.colonTruncatedCA.push(item);
      }
    }

    // 5. Hint inside wrong options or asymmetric parenthetical hints
    const wrongOpts = opts.filter((_, idx) => idx !== ci);
    if (wrongOpts.some((o) => WRONG_HINT_RE.test(o))) {
      stats.hintInWrongOpt.push(item);
    } else {
      const parenCount = opts.filter((o) => /\([^)]{5,}\)/.test(o)).length;
      if (parenCount === 1) {
        stats.unbalancedParenOpt.push(item);
      }
    }

    // 6. Stray chars / encoding / markdown / unbalanced parens
    if ([qText, ...opts].some((t) =>
      /[\uFFFD\u200b\ufeff]|_{3,}|\*\*/.test(t) ||
      ((t.match(/\(/g) || []).length !== (t.match(/\)/g) || []).length)
    )) {
      stats.strayChars.push(item);
    }

    // 7. Nonsense auto-generated template checks
    const vaadyaMatch = qText.match(/लोक वाद्य यंत्र ['‘"]([^'’"]+)['’"]/);
    if (vaadyaMatch) {
      const inner = vaadyaMatch[1].trim();
      if (/^(?:संरचना|कलाकार|धार्मिक जुड़ाव|विशेषता|वादन|बनावट|खासियत|तार|विशेष|आविष्कार|आकृति|क्षेत्र|जादूगर|अवसर|दिखावट|उपनाम|घराना|संगत|शैली|प्रयोग|स्थान|श्रेणी|अन्य नाम|वादन शैली|प्रमुख प्रयोग|प्रसिद्ध वादक|मुख्य जाति|प्रयुक्त जाति|विशेष तथ्य|मुख्य वादक|विशेष प्रयोग|भजन गायन में|लोक संगीत में|विशेष विवरण|प्रसिद्ध घराना|क्षेत्र\/अवसर|प्रमुख अवसर|मुख्य विशेषता|प्रमुख स्थान|प्रमुख क्षेत्र|प्रमुख जनजाति)$/i.test(inner) ||
          /(?:जाति|जनजाति|समुदाय|नृत्य|गीत|त्योहार|मेला|किला|मंदिर|नदी|झील|कवि|लेखक|रचना|कथा|गाथा|द्वारा|बजाया|रामनारायण|लाखा खां|घेवर खां|पेपे खां|कर्णा भील|धोंधे खां|रामनाथ चौधरी|रामकिशन सोलंकी|चतुरलाल|गोगाजी के भोपे)/.test(inner)) {
        stats.nonsenseTemplate.push(item);
      }
    }

    // 8. Note empty
    const noteText = norm(q.note || q.explanation);
    if (!noteText) {
      stats.noteEmpty.push(item);
    }
  }

  for (const [k, arr] of Object.entries(stats)) {
    console.log(`\n${k}: ${arr.length}`);
    const bySrc = {};
    arr.forEach((it) => {
      const s = it.source.split(':').slice(0, 2).join(':');
      bySrc[s] = (bySrc[s] || 0) + 1;
    });
    if (arr.length > 0) console.log('  By source:', bySrc);
    arr.slice(0, 5).forEach((it) => {
      const ci = it.q.correct_index ?? it.q.correctIndex;
      console.log(`  EX [${it.source}] (${it.q.id}): Q="${String(it.q.question).slice(0, 68)}" | A[${ci}]="${(it.q.options || [])[ci]}"`);
    });
  }

  const dumpIdx = process.argv.indexOf('--dump');
  if (dumpIdx !== -1 && process.argv[dumpIdx + 1]) {
    const slim = {};
    for (const [k, arr] of Object.entries(stats)) {
      slim[k] = arr.map((it) => ({
        file: it.file,
        source: it.source,
        id: it.q.id,
        q: it.q.question,
        ci: it.q.correct_index ?? it.q.correctIndex,
        opts: it.q.options,
        note: it.q.note || it.q.explanation
      }));
    }
    fs.writeFileSync(process.argv[dumpIdx + 1], JSON.stringify(slim, null, 2));
    console.log('\nDumped detailed report to', process.argv[dumpIdx + 1]);
  }
}

runAudit();
