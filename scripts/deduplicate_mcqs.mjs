#!/usr/bin/env node
import fs from 'fs';
import path from 'path';

const DATA_PATH = path.resolve('public/initial_data.js');
const DRY_RUN = process.argv.includes('--dry-run');

const STOP = new Set([
  'का','के','की','को','में','से','पर','है','हैं','था','थे','थी','होता','होती','होते',
  'कि','जो','यह','वह','एक','और','या','एवं','तथा','क्या','कौन','किस','कहाँ','कब',
  'क्यों','कैसे','कितना','कितनी','कितने','निम्न','निम्नलिखित','सही','कथन','विकल्प',
  'उत्तर','प्रश्न','नहीं','जाता','जाती','जाते','दिया','किया','गया','हुआ','हुई','हुए',
  'द्वारा','लिए','साथ','रूप','कहा','जाने','वाले','वाला','वाली','किसके','किसकी',
  'किसका','किसने','किसमें','किससे','किसको','जिसे','जिसका','जिसकी','जिसके','तहत',
  'अनुसार','संबंध','संबंधित','नाम','प्रमुख','मुख्य','सबसे','लगभग','होने','बना',
  'रहा','रही','रहे','भी','ही','तो','कर','करने','करता','करती','अपना','अपने','अपनी',
  'दृष्टि','मामले','आधार','हो','गई','गए','थीं','इनमें','सा','सी','अंतर्गत','बारे',
  'बीच','बाद','पहले','उल्लेख','मिलता','स्थित','प्रसिद्ध','माना','जाना','संदर्भ',
  'उपनाम','व','तौर','अलावा','स्थान','वर्ष','हाल','चर्चा','भारत','राजस्थान','भारतीय'
]);

function normText(s) {
  return String(s || '')
    .replace(/\*\*|__|`/g, '')
    .replace(/["""'‘’«»?!।.,:;()\[\]{}\-\/\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function getAns(q) {
  if (Array.isArray(q.options) && typeof q.correct_index === 'number' && q.options[q.correct_index] != null) {
    return String(q.options[q.correct_index]);
  }
  return '';
}

function getTokens(s) {
  return normText(s).split(' ').filter(w => w.length > 1 && !STOP.has(w));
}

function getNums(s) {
  return (String(s || '').match(/\d+(?:\.\d+)?/g) || []).sort().join(',');
}

/**
 * Extracts a substantive explanatory note fingerprint.
 * Returns '' if the note is empty, just a generic "सही उत्तर: **X**। (<chapter>)" template,
 * or just the answer string with no explanatory prose.
 */
function getSubstantiveNote(note, ansRaw) {
  let s = String(note || '').trim();
  if (!s) return '';

  // Strip generic "सही उत्तर: **...**।" prefix
  const m = s.match(/^\s*(?:सही\s*)?उत्तर\s*[:：]\s*\*\*[^*]+\*\*[।.]?\s*(.*)$/s);
  if (m) {
    const rest = (m[1] || '').trim();
    if (!rest) return '';
    // Ignore if remaining text is purely a parenthetical chapter name "(अध्याय-X: ... (...))"
    if (rest.startsWith('(') && rest.endsWith(')')) {
      let depth = 0;
      let wrapsAll = true;
      for (let i = 0; i < rest.length; i++) {
        if (rest[i] === '(') depth++;
        else if (rest[i] === ')') {
          depth--;
          if (depth === 0 && i < rest.length - 1) {
            wrapsAll = false;
            break;
          }
        }
      }
      if (wrapsAll && depth === 0) return '';
    }
    s = rest;
  }

  // Strip leading label like "नोट:", "व्याख्या:", etc.
  s = s.replace(/^\s*(?:नोट|व्याख्या|स्पष्टीकरण|तथ्य|विशेष|विवरण|Note)\s*[:：\-]\s*/i, '').trim();
  const n = normText(s);
  if (n.length < 22) return '';

  // Check if note is ONLY the answer name (plus optional location/English in parens)
  const ansNorm = normText(ansRaw);
  const ansToks = new Set(getTokens(ansRaw));
  const noteToks = getTokens(s);
  const extraToks = noteToks.filter(t => !ansToks.has(t));
  // If the note is essentially just the answer (<= 2 extra content words), it's NOT a unique fact note
  if (ansNorm && extraToks.length <= 2) return '';

  return n;
}

/**
 * Checks whether a question genuinely corresponds to its attached note
 * (guards against mis-attached notes like ICC Cricket Chairman having an ICC Criminal Court note).
 */
function noteBelongsToQuestion(q, substantiveNote) {
  const ansToks = getTokens(getAns(q));
  const qToks = getTokens(q.question);
  const noteWords = new Set(substantiveNote.split(' '));
  let ansHits = 0;
  for (const t of ansToks) {
    if (noteWords.has(t) || substantiveNote.includes(t)) ansHits++;
  }
  const ansMatches = ansToks.length > 0 && (ansHits / ansToks.length) >= 0.4;

  let qHits = 0;
  for (const t of qToks) {
    if (noteWords.has(t)) qHits++;
  }
  // Either the answer clearly appears in the note (and at least 1 topic word matches),
  // OR at least 3 distinct topic tokens of the question appear in the note
  return (ansMatches && qHits >= 1) || qHits >= 3;
}

/**
 * Computes quality score of a question so when two duplicates collide,
 * we prefer keeping the richer, clearer, cleaner question.
 */
function qualityScore(q) {
  let score = 0;
  const text = String(q.question || '');
  const note = String(q.note || '');
  // Prefer questions with substantive explanatory notes
  if (note.length > 40) score += 20;
  if (note.length > 100) score += 10;
  // Penalize noisy/placeholder phrasing like "का संदर्भ आया है?"
  if (/संदर्भ आया है/.test(text)) score -= 25;
  if (/निम्नलिखित में से किससे संबंधित है/.test(text)) score -= 5;
  // Prefer complete, clear question length (45–160 chars)
  if (text.length >= 40 && text.length <= 180) score += 10;
  if (Array.isArray(q.options) && q.options.length === 4) score += 5;
  return score;
}

function stripBoilerplate(s) {
  return String(s || '')
    .replace(/[—\-–]\s*यह\s+[^?]*किससे\s+संबंधित\s+है\??\s*$/i, '')
    .trim();
}

function getTokenFreq(s) {
  const map = new Map();
  for (const w of getTokens(s)) {
    map.set(w, (map.get(w) || 0) + 1);
  }
  return map;
}

/**
 * Deduplicates an ordered list of wrapped items [{ q, containerRef, idx }].
 * Returns { keptSet: Set<object>, stats, removedExamples }.
 */
function deduplicateGroup(items) {
  // Each kept entry: { item, nq, sn, ansText, tokFreq, tokTotal, nums, score }
  const kept = [];
  const byExactQ = new Map();
  const byNote = new Map();
  const byAns = new Map();

  const stats = { total: items.length, exactQ: 0, sameNote: 0, nearQ: 0 };
  const removedExamples = [];

  function replaceKept(oldEntry, newEntry, reason) {
    const oldIdx = kept.indexOf(oldEntry);
    if (oldIdx !== -1) kept[oldIdx] = newEntry;
    byExactQ.set(newEntry.nq, newEntry);
    if (newEntry.sn) byNote.set(newEntry.sn, newEntry);
    if (newEntry.ansText) {
      const list = byAns.get(newEntry.ansText) || [];
      const i = list.indexOf(oldEntry);
      if (i !== -1) list[i] = newEntry;
      else list.push(newEntry);
    }
    if (removedExamples.length < 5) {
      removedExamples.push({ reason, kept: newEntry.item.q.question, dropped: oldEntry.item.q.question });
    }
  }

  for (const item of items) {
    const q = item.q;
    const nq = normText(q.question);
    const ansRaw = getAns(q);
    const ansText = normText(ansRaw);
    const sn = getSubstantiveNote(q.note, ansRaw);
    const noteValid = sn ? noteBelongsToQuestion(q, sn) : false;
    const coreQ = stripBoilerplate(q.question);
    const tokFreq = getTokenFreq(coreQ);
    let tokTotal = 0;
    for (const c of tokFreq.values()) tokTotal += c;
    const nums = getNums(coreQ);
    const entry = { item, nq, sn: noteValid ? sn : '', ansText, tokFreq, tokTotal, nums, score: qualityScore(q) };

    // 1. Exact normalized question text match
    if (byExactQ.has(nq)) {
      stats.exactQ++;
      const prev = byExactQ.get(nq);
      if (entry.score > prev.score + 5) {
        replaceKept(prev, entry, 'exactQ');
      } else if (removedExamples.length < 5) {
        removedExamples.push({ reason: 'exactQ', kept: prev.item.q.question, dropped: q.question });
      }
      continue;
    }

    // 2. Exact same substantive explanatory note (both questions belong to this exact note!)
    if (noteValid && byNote.has(sn)) {
      stats.sameNote++;
      const prev = byNote.get(sn);
      if (entry.score > prev.score + 5) {
        replaceKept(prev, entry, 'sameNote');
      } else if (removedExamples.length < 5) {
        removedExamples.push({ reason: 'sameNote', kept: prev.item.q.question, dropped: q.question });
      }
      continue;
    }

    // 3. High-confidence near-duplicate rephrased question
    //    Requires: same normalized answer + identical digits + >= 3 shared content words +
    //    (Jaccard >= 0.72 OR containment >= 0.85 when minLen >= 4) + NO distinct entity swap (bag-aware!)
    let nearMatch = null;
    if (ansText && tokTotal >= 3) {
      const candidates = byAns.get(ansText) || [];
      for (const p of candidates) {
        if (p.nums !== nums) continue;
        let inter = 0;
        const onlyA = [];
        const onlyB = [];
        for (const [w, ca] of tokFreq.entries()) {
          const cb = p.tokFreq.get(w) || 0;
          inter += Math.min(ca, cb);
          if (ca > cb) onlyA.push(w);
        }
        for (const [w, cb] of p.tokFreq.entries()) {
          const ca = tokFreq.get(w) || 0;
          if (cb > ca) onlyB.push(w);
        }
        if (inter < 3) continue;
        const union = tokTotal + p.tokTotal - inter;
        const jaccard = union ? inter / union : 0;
        const minLen = Math.min(tokTotal, p.tokTotal);
        const containment = minLen ? inter / minLen : 0;

        const hasDistinctSwap =
          onlyA.length >= 1 &&
          onlyB.length >= 1 &&
          onlyA.every(a => !onlyB.some(b => a.slice(0, 3) === b.slice(0, 3)));

        if (!hasDistinctSwap && (jaccard >= 0.72 || (minLen >= 4 && containment >= 0.85))) {
          nearMatch = p;
          break;
        }
      }
    }

    if (nearMatch) {
      stats.nearQ++;
      if (entry.score > nearMatch.score + 5) {
        replaceKept(nearMatch, entry, 'nearQ');
      } else if (removedExamples.length < 5) {
        removedExamples.push({ reason: 'nearQ', kept: nearMatch.item.q.question, dropped: q.question });
      }
      continue;
    }

    // Keep this question
    kept.push(entry);
    byExactQ.set(nq, entry);
    if (noteValid && !byNote.has(sn)) byNote.set(sn, entry);
    if (ansText) {
      if (!byAns.has(ansText)) byAns.set(ansText, []);
      byAns.get(ansText).push(entry);
    }
  }

  return {
    keptSet: new Set(kept.map(e => e.item.q)),
    stats,
    removedExamples
  };
}

function dedupDatesContainer(datesObj) {
  if (!datesObj || typeof datesObj !== 'object') return { total: 0, exactQ: 0, sameNote: 0, nearQ: 0 };
  const items = [];
  // Sort dates descending (most recent first) or keep existing order
  const keys = Object.keys(datesObj);
  for (const dk of keys) {
    const entry = datesObj[dk];
    const qs = Array.isArray(entry) ? entry : (entry && Array.isArray(entry.questions) ? entry.questions : null);
    if (!qs) continue;
    for (const q of qs) items.push({ q, dk });
  }
  const { keptSet, stats, removedExamples } = deduplicateGroup(items);
  for (const dk of keys) {
    const entry = datesObj[dk];
    if (Array.isArray(entry)) {
      datesObj[dk] = entry.filter(q => keptSet.has(q));
    } else if (entry && Array.isArray(entry.questions)) {
      entry.questions = entry.questions.filter(q => keptSet.has(q));
    }
  }
  return { ...stats, removedExamples };
}

function dedupSubjectChapters(subjectObj) {
  if (!subjectObj || !Array.isArray(subjectObj.chapters)) {
    return { total: 0, exactQ: 0, sameNote: 0, nearQ: 0 };
  }
  const items = [];
  for (const ch of subjectObj.chapters) {
    if (Array.isArray(ch.questions)) {
      for (const q of ch.questions) items.push({ q, ch });
    }
  }
  const { keptSet, stats, removedExamples } = deduplicateGroup(items);
  let newTotal = 0;
  for (const ch of subjectObj.chapters) {
    if (Array.isArray(ch.questions)) {
      ch.questions = ch.questions.filter(q => keptSet.has(q));
      if (typeof ch.questionCount === 'number') ch.questionCount = ch.questions.length;
      newTotal += ch.questions.length;
    }
  }
  if (typeof subjectObj.questionCount === 'number') {
    subjectObj.questionCount = newTotal;
  }
  return { ...stats, newTotal, removedExamples };
}

// Load INITIAL_DATA safely
const raw = fs.readFileSync(DATA_PATH, 'utf8');
const ctx = { window: {} };
new Function('window', raw)(ctx.window);
const data = ctx.window.INITIAL_DATA;

const report = [];

report.push(['national_ca', dedupDatesContainer(data.national_ca?.dates)]);
report.push(['rajasthan_ca', dedupDatesContainer(data.rajasthan_ca?.dates)]);

for (const [k, v] of Object.entries(data.rajasthan_gk || {})) {
  report.push(['gk_' + k, dedupSubjectChapters(v)]);
}
for (const [k, v] of Object.entries(data.lsa_subjects || {})) {
  report.push(['lsa_' + k, dedupSubjectChapters(v)]);
}
if (data.science) {
  report.push(['top_science', dedupSubjectChapters(data.science)]);
}

let grandTotal = 0, grandExact = 0, grandNote = 0, grandNear = 0;
for (const [name, st] of report) {
  const rem = st.exactQ + st.sameNote + st.nearQ;
  grandTotal += st.total;
  grandExact += st.exactQ;
  grandNote += st.sameNote;
  grandNear += st.nearQ;
  if (rem > 0) {
    console.log(`${name}: ${st.total} -> ${st.total - rem} (removed ${rem}: exact=${st.exactQ}, sameNote=${st.sameNote}, near=${st.nearQ})`);
  }
}
const grandRem = grandExact + grandNote + grandNear;
console.log(`\nGRAND TOTAL: ${grandTotal} -> ${grandTotal - grandRem} (removed ${grandRem}: exact=${grandExact}, sameNote=${grandNote}, near=${grandNear})`);

if (DRY_RUN) {
  console.log('\n--- SAMPLE REMOVALS ---');
  for (const [name, st] of report) {
    for (const ex of (st.removedExamples || []).slice(0, 2)) {
      console.log(`[${name} • ${ex.reason}]\n  KEEP: ${ex.kept}\n  DROP: ${ex.dropped}`);
    }
  }
} else {
  const headerMatch = raw.match(/^([\s\S]*?window\.INITIAL_DATA\s*=\s*)/);
  const tailMatch = raw.match(/(;\s*[\s\S]*)$/);
  const prefix = headerMatch ? headerMatch[1] : '// Auto-generated INITIAL_DATA\nwindow.INITIAL_DATA = ';
  // Preserve any trailing helper lines if present (beyond the final semicolon)
  const lastBrace = raw.lastIndexOf('}');
  const suffix = lastBrace !== -1 ? raw.slice(lastBrace + 1) : ';\n';
  const serialized = prefix + JSON.stringify(data) + suffix;
  fs.writeFileSync(DATA_PATH, serialized, 'utf8');
  console.log(`✅ Wrote deduplicated ${DATA_PATH} (${(serialized.length / 1024 / 1024).toFixed(2)} MB)`);
}
