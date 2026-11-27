import fs from 'fs';
import path from 'path';
import vm from 'vm';

const ROOT = process.cwd();
const INITIAL_DATA_PATH = path.join(ROOT, 'public/initial_data.js');
const BUNDLES_DIR = path.join(ROOT, 'public/bundles');
const AUDIT_ENDPOINT = 'http://127.0.0.1:3000/api/gemini/audit-mcqs';

function cleanOptionString(raw) {
  let s = String(raw ?? '').replace(/\s+/g, ' ').trim();
  s = s.replace(/^(?:\([A-Da-d1-4]\)|[A-Da-d][\).:\-]\s+)/, '').trim();
  let prev;
  do {
    prev = s;
    s = s.replace(/[\s।\.\,;:–—\-_\|\!\?]+$/g, '').trim();
  } while (s !== prev);
  return s;
}

function getRichestNote(q) {
  const n = String(q.note || '').trim();
  const e = String(q.explanation || '').trim();
  const d = String(q.detailed_solution || q.details || '').trim();
  let best = e.length >= n.length ? e : n;
  if (d.length > best.length) best = d;
  return best;
}

function appendExtraToNote(existingNote, extra) {
  const cleanExtra = String(extra || '').trim();
  if (!cleanExtra || cleanExtra.length < 3) return existingNote;
  if (!existingNote) return cleanExtra;
  if (existingNote.includes(cleanExtra)) return existingNote;
  const sep = /[।\.!\?]$/.test(existingNote) ? ' ' : '। ';
  return `${existingNote}${sep}${cleanExtra}`;
}

function standardizeQuestionOptions(q) {
  if (!q || !Array.isArray(q.options) || q.options.length === 0) return false;
  let changed = false;

  const origOpts = q.options.map((o) => String(o ?? ''));
  const cleaned = origOpts.map((o) => cleanOptionString(o));

  let cIdx =
    typeof q.correct_index === 'number'
      ? q.correct_index
      : typeof q.correctIndex === 'number'
        ? q.correctIndex
        : 0;
  if (cIdx < 0 || cIdx >= cleaned.length) cIdx = 0;

  // Strip trailing explanatory parenthetical if ONLY the correct option has parentheses
  const parenRegex = /\s*\(([^()]{4,})\)\s*$/;
  const parenFlags = cleaned.map((o) => /\([^()]{3,}\)/.test(o));
  if (parenFlags[cIdx] && parenFlags.filter(Boolean).length === 1) {
    const m = cleaned[cIdx].match(parenRegex);
    if (m) {
      const base = cleanOptionString(cleaned[cIdx].replace(parenRegex, ''));
      const extra = m[1].trim();
      const otherNorms = cleaned
        .filter((_, idx) => idx !== cIdx)
        .map((x) => x.toLowerCase());
      if (base.length >= 2 && !otherNorms.includes(base.toLowerCase())) {
        cleaned[cIdx] = base;
        const richest = getRichestNote(q);
        const updatedNote = appendExtraToNote(richest, extra);
        if (updatedNote !== richest) {
          q.note = updatedNote;
          q.explanation = updatedNote;
        }
        changed = true;
      }
    }
  }

  for (let i = 0; i < cleaned.length; i++) {
    if (cleaned[i] !== origOpts[i]) changed = true;
  }

  if (changed) {
    q.options = cleaned;
  }

  const richest = getRichestNote(q);
  if (richest) {
    if (!q.note || String(q.note).trim().length < richest.length) q.note = richest;
    if (!q.explanation || String(q.explanation).trim().length < richest.length) q.explanation = richest;
  }

  q.correct_index = cIdx;
  if ('correctIndex' in q) q.correctIndex = cIdx;
  return changed;
}

async function repairBatchViaServer(batchItems, batchNum, totalBatches) {
  const payload = batchItems.map((item, idx) => ({
    idx,
    category: item.cat,
    question: item.q.question,
    options: item.q.options,
    correct_index: item.q.correct_index,
    note: getRichestNote(item.q).slice(0, 280),
  }));

  let lastErr = null;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const resp = await fetch(AUDIT_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: payload }),
      });
      const json = await resp.json();
      if (!resp.ok) {
        throw new Error(json?.error || `HTTP ${resp.status}`);
      }
      if (!Array.isArray(json.results)) {
        throw new Error('Missing results array');
      }
      return json.results;
    } catch (err) {
      lastErr = err;
      const waitMs = Math.min(15000, 1200 * Math.pow(2, attempt - 1));
      console.warn(
        `[Batch ${batchNum}/${totalBatches}] Attempt ${attempt} failed: ${err.message}. Retrying in ${waitMs}ms...`
      );
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  console.error(`[Batch ${batchNum}/${totalBatches}] FAILED permanently: ${lastErr?.message}`);
  return [];
}

async function runPool(items, concurrency, worker) {
  let cursor = 0;
  const results = new Array(items.length);
  const runners = Array.from({ length: concurrency }, async () => {
    while (true) {
      const i = cursor++;
      if (i >= items.length) break;
      results[i] = await worker(items[i], i);
    }
  });
  await Promise.all(runners);
  return results;
}

async function main() {
  // Verify server health first
  const health = await fetch('http://127.0.0.1:3000/api/health').then((r) => r.json());
  if (!health?.ok || !health?.geminiConfigured) {
    throw new Error('Server /api/health reports Gemini not configured: ' + JSON.stringify(health));
  }
  console.log(`Server healthy: model=${health.model}, geminiConfigured=${health.geminiConfigured}`);

  console.log('1) Loading public/initial_data.js...');
  const code = fs.readFileSync(INITIAL_DATA_PATH, 'utf8');
  const sandbox = { window: {} };
  vm.runInNewContext(code, sandbox);
  const db = sandbox.window.INITIAL_DATA;

  const caItems = [];
  for (const cat of ['national_ca', 'rajasthan_ca']) {
    const dates = db[cat]?.dates || {};
    for (const dateKey of Object.keys(dates)) {
      const qs = dates[dateKey]?.questions || [];
      for (const q of qs) {
        caItems.push({ cat, dateKey, q });
      }
    }
  }
  console.log(`Collected ${caItems.length} Current Affairs questions (national_ca + rajasthan_ca).`);

  const bundleFiles = ['geography.json', 'history.json', 'art_culture.json', 'polity.json', 'lsa_subjects.json'];
  const bundleData = {};
  const defectiveBundleItems = [];

  for (const fname of bundleFiles) {
    const fpath = path.join(BUNDLES_DIR, fname);
    if (!fs.existsSync(fpath)) continue;
    const json = JSON.parse(fs.readFileSync(fpath, 'utf8'));
    bundleData[fname] = json;

    const visitChapters = (chapters, label) => {
      for (const ch of chapters || []) {
        for (const q of ch.questions || []) {
          const opts = Array.isArray(q.options) ? q.options.map(cleanOptionString) : [];
          const norm = opts.map((o) => o.toLowerCase());
          const hasDup = new Set(norm).size < 4;
          const badLen = opts.length !== 4 || opts.some((o) => !o);
          const hasPlaceholder = opts.some((o) => /विकल्प\s*[A-D1-4]|option\s*[A-D1-4]|^N\/A$/i.test(o));
          if (hasDup || badLen || hasPlaceholder) {
            defectiveBundleItems.push({ cat: label, q });
          }
        }
      }
    };

    if (Array.isArray(json.chapters)) visitChapters(json.chapters, fname);
    if (json.subjects && typeof json.subjects === 'object') {
      for (const sk of Object.keys(json.subjects)) {
        visitChapters(json.subjects[sk]?.chapters, `${fname}:${sk}`);
      }
    }
  }
  console.log(`Collected ${defectiveBundleItems.length} defective bundle questions for Gemini repair.`);

  const allTargets = [...caItems, ...defectiveBundleItems];
  const BATCH_SIZE = 25;
  const batches = [];
  for (let i = 0; i < allTargets.length; i += BATCH_SIZE) {
    batches.push(allTargets.slice(i, i + BATCH_SIZE));
  }

  console.log(`2) Running Gemini full audit across ${allTargets.length} questions in ${batches.length} batches (concurrency=8)...`);

  let repairedCount = 0;
  let verifiedCleanCount = 0;
  let rejectedCount = 0;
  let completedBatches = 0;
  const cIdxDist = [0, 0, 0, 0];

  await runPool(batches, 8, async (batch, bIndex) => {
    const fixes = await repairBatchViaServer(batch, bIndex + 1, batches.length);
    const fixByIdx = new Map();
    for (const f of fixes) {
      if (f && typeof f.idx === 'number') fixByIdx.set(f.idx, f);
    }

    for (let i = 0; i < batch.length; i++) {
      const item = batch[i];
      const f = fixByIdx.get(i);
      if (!f) continue;

      if (!f.needs_fix) {
        verifiedCleanCount++;
        continue;
      }

      const newOpts = Array.isArray(f.options) ? f.options.map(cleanOptionString) : [];
      const newIdx = Number.isInteger(f.correct_index) ? f.correct_index : -1;
      const uniqueNorms = new Set(newOpts.map((o) => o.toLowerCase()));
      const hasPlaceholder = newOpts.some(
        (o) => !o || /विकल्प\s*[A-D1-4]|option\s*[A-D1-4]|^N\/A$/i.test(o)
      );

      if (newOpts.length === 4 && uniqueNorms.size === 4 && !hasPlaceholder && newIdx >= 0 && newIdx <= 3) {
        const finalOpts = [...newOpts];
        let finalIdx = newIdx;
        if (finalIdx === 0 && repairedCount % 4 !== 0) {
          const targetSlot = repairedCount % 4;
          const tmp = finalOpts[targetSlot];
          finalOpts[targetSlot] = finalOpts[0];
          finalOpts[0] = tmp;
          finalIdx = targetSlot;
        }

        item.q.options = finalOpts;
        item.q.correct_index = finalIdx;
        if ('correctIndex' in item.q) item.q.correctIndex = finalIdx;
        if (item.q.one_liner) {
          item.q.one_liner = `${item.q.question} ➔ **${finalOpts[finalIdx]}**`;
        }
        if (f.extra_note && String(f.extra_note).trim()) {
          const richest = getRichestNote(item.q);
          const merged = appendExtraToNote(richest, f.extra_note);
          item.q.note = merged;
          item.q.explanation = merged;
        }
        cIdxDist[finalIdx]++;
        repairedCount++;
      } else {
        rejectedCount++;
      }
    }

    completedBatches++;
    if (completedBatches % 10 === 0 || completedBatches === batches.length) {
      console.log(
        `   Progress: ${completedBatches}/${batches.length} batches | Repaired: ${repairedCount} | Clean: ${verifiedCleanCount} | Rejected: ${rejectedCount}`
      );
    }
  });

  console.log(`Gemini pass complete! Repaired=${repairedCount}, Clean=${verifiedCleanCount}, Rejected=${rejectedCount}, Dist=${JSON.stringify(cIdxDist)}`);

  console.log('3) Standardizing ALL MCQ options across public/initial_data.js...');
  let totalInitQ = 0;
  let cleanedInitQ = 0;

  for (const cat of ['national_ca', 'rajasthan_ca']) {
    const dates = db[cat]?.dates || {};
    for (const dk of Object.keys(dates)) {
      for (const q of dates[dk]?.questions || []) {
        totalInitQ++;
        if (standardizeQuestionOptions(q)) cleanedInitQ++;
      }
    }
  }
  if (db.rajasthan_gk) {
    for (const sub of Object.values(db.rajasthan_gk)) {
      for (const ch of sub?.chapters || []) {
        for (const q of ch?.questions || []) {
          totalInitQ++;
          if (standardizeQuestionOptions(q)) cleanedInitQ++;
        }
      }
    }
  }
  if (db.science?.chapters) {
    for (const ch of db.science.chapters) {
      for (const q of ch?.questions || []) {
        totalInitQ++;
        if (standardizeQuestionOptions(q)) cleanedInitQ++;
      }
    }
  }
  if (db.lsa_subjects) {
    for (const sub of Object.values(db.lsa_subjects)) {
      for (const ch of sub?.chapters || []) {
        for (const q of ch?.questions || []) {
          totalInitQ++;
          if (standardizeQuestionOptions(q)) cleanedInitQ++;
        }
      }
    }
  }

  if (db.config) {
    db.config.version = '6.0.1';
    db.config.build_number = 610;
  }

  console.log(`   initial_data.js: ${cleanedInitQ} / ${totalInitQ} questions standardized.`);
  fs.writeFileSync(INITIAL_DATA_PATH, `window.INITIAL_DATA = ${JSON.stringify(db)};\n`, 'utf8');

  console.log('4) Standardizing ALL MCQ options across public/bundles/*.json...');
  for (const fname of bundleFiles) {
    const json = bundleData[fname];
    if (!json) continue;
    let totalB = 0;
    let cleanedB = 0;

    const cleanChapters = (chapters) => {
      for (const ch of chapters || []) {
        for (const q of ch?.questions || []) {
          totalB++;
          if (standardizeQuestionOptions(q)) cleanedB++;
        }
      }
    };

    if (Array.isArray(json.chapters)) cleanChapters(json.chapters);
    if (json.subjects && typeof json.subjects === 'object') {
      for (const sub of Object.values(json.subjects)) {
        cleanChapters(sub?.chapters);
      }
    }

    fs.writeFileSync(path.join(BUNDLES_DIR, fname), JSON.stringify(json), 'utf8');
    console.log(`   bundles/${fname}: ${cleanedB} / ${totalB} questions standardized.`);
  }

  console.log('ALL DONE!');
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
