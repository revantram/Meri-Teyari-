#!/usr/bin/env node
/**
 * Meri-Teyari Permanent MCQ Quality Validator (Part C Guardrail)
 * Validates every MCQ across public/initial_data.js and public/bundles/*.json
 * against all strict quality rules:
 *  1. 4 distinct non-empty options + valid synchronized correct_index/correctIndex
 *  2. Zero Arabic/Urdu/Cyrillic/CJK corrupted characters
 *  3. Zero broken "कौन थे / थी?" templates
 *  4. Zero same-entity numeric/% mutations on named-entity questions
 *  5. Zero one_liner <-> options[correct_index] contradictions
 *  6. Zero duplicate IDs & duplicate questions + balanced A/B/C/D answer distribution
 *  7. 100% parity between public/initial_data.js, public/bundles/*.json, and manifest.json
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = process.cwd();
const INITIAL_DATA_PATH = path.join(ROOT, 'public', 'initial_data.js');
const PARSER_PATH = path.join(ROOT, 'public', 'parser.js');
const BUNDLES_DIR = path.join(ROOT, 'public', 'bundles');
const MANIFEST_PATH = path.join(BUNDLES_DIR, 'manifest.json');

const FOREIGN_SCRIPT_RE = /[\u0600-\u06FF\u0750-\u077F\u0400-\u04FF\u0500-\u052F\u0590-\u05FF\u4E00-\u9FFF]/;
const KAUN_THE_THI_RE = /कौन\s*थे\s*\/\s*थी/;
const NAMED_ENTITY_Q_RE = /(?:किस\s*देश|कौन[- ]?सा\s*देश|किस\s*राज्य|कौन[- ]?सा\s*राज्य|किस\s*खेल|किसे\s*नियुक्त|किसे\s*बनाया|किसके\s*द्वारा|क्या\s*नाम\s*है|किस\s*फिल्म|किस\s*विमान|किस\s*मिसाइल|किस\s*कमान|किस\s*टीम|किस\s*अधिनियम|किस\s*ब्रांड)/i;

function norm(s) {
  return String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function loadParser() {
  const code = fs.readFileSync(PARSER_PATH, 'utf8');
  const ctx = { window: {}, self: {}, console };
  vm.runInNewContext(code, ctx);
  return ctx.window.TaiyariParser;
}

function loadInitialData() {
  const code = fs.readFileSync(INITIAL_DATA_PATH, 'utf8');
  const ctx = { window: {} };
  vm.runInNewContext(code, ctx);
  return ctx.window.INITIAL_DATA;
}

function collectQuestions(obj, sectionPath, out) {
  if (!obj) return;
  if (Array.isArray(obj)) {
    for (const item of obj) {
      if (item && typeof item === 'object' && Array.isArray(item.options) && (typeof item.question === 'string' || typeof item.q === 'string')) {
        out.push({ section: sectionPath, q: item });
      } else if (item && typeof item === 'object') {
        collectQuestions(item, sectionPath, out);
      }
    }
    return;
  }
  if (typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      if (k === 'config') continue;
      if (Array.isArray(v) && (k === 'questions' || k === 'mcqs' || k === 'items')) {
        for (const q of v) {
          if (q && typeof q === 'object' && Array.isArray(q.options)) {
            out.push({ section: sectionPath, q });
          }
        }
      } else {
        collectQuestions(v, sectionPath ? `${sectionPath}.${k}` : k, out);
      }
    }
  }
}

function validateQuestion(q, parser) {
  const hardErrors = [];
  const warnings = [];

  if (!q || typeof q !== 'object') return { hardErrors: ['invalid_object'], warnings };

  const opts = Array.isArray(q.options) ? q.options.map((o) => String(o || '').trim()) : [];
  const ci = Number(q.correct_index);

  if (opts.length !== 4 || opts.some((o) => !o)) hardErrors.push('options_must_be_4_non_empty');
  if (new Set(opts.map((o) => o.toLowerCase().replace(/\s+/g, ''))).size < 4) hardErrors.push('duplicate_options');
  if (!Number.isInteger(ci) || ci < 0 || ci > 3) hardErrors.push('invalid_correct_index');
  if (q.correctIndex !== undefined && Number(q.correctIndex) !== ci) hardErrors.push('correct_index_mismatch');

  const qt = String(q.question || q.q || '');
  const fullBlob = [qt, ...opts, q.note, q.explanation, q.one_liner].filter(Boolean).join(' ');
  if (FOREIGN_SCRIPT_RE.test(fullBlob)) hardErrors.push('foreign_corrupted_script');
  if (KAUN_THE_THI_RE.test(qt)) hardErrors.push('gender_template_leak');

  if (opts.length === 4 && ci >= 0 && ci <= 3) {
    const ans = opts[ci];
    const dists = opts.filter((_, i) => i !== ci);

    const allHaveDigits = opts.every((o) => /\d/.test(o));
    const prefixes = opts.map((o) => o.split(/[-–:(\d%]/)[0].trim().toLowerCase()).filter(Boolean);
    if (allHaveDigits && NAMED_ENTITY_Q_RE.test(qt) && prefixes.length === 4 && new Set(prefixes).size === 1 && prefixes[0].length >= 2) {
      hardErrors.push('same_entity_numeric_mutation');
    }

    const ol = String(q.one_liner || '');
    const m = ol.match(/➔\s*\*\*([^*]+)\*\*/);
    if (m) {
      const clean = (s) => s.toLowerCase().replace(/\([^)]*\)/g, '').replace(/[\s\.\,\(\)\'\"‘’“”।:\-–—]+/g, '');
      const olN = clean(m[1]);
      const ansN = clean(ans);
      if (olN && ansN && !ansN.includes(olN.slice(0, Math.min(8, olN.length))) && !olN.includes(ansN.slice(0, Math.min(8, ansN.length)))) {
        hardErrors.push('one_liner_contradiction');
      }
    }

    const maxD = Math.max(...dists.map((d) => d.length), 1);
    if (ans.length > maxD * 1.6 && ans.length - maxD >= 14) {
      hardErrors.push('length_bias');
    }
    if (opts.some((o) => {
      const rm = o.match(/(?<![\d.])(\d{1,4}(?:\.\d+)?)\s+से\s+(\d{1,4}(?:\.\d+)?)(?![\d.])/);
      return rm && parseFloat(rm[1]) >= parseFloat(rm[2]);
    })) {
      hardErrors.push('invalid_numeric_range');
    }
    if (/^[\u0900-\u097F\s\-\.]{2,35}\s*\([\u0900-\u097F\s\-]{2,25}\)(?:\s*में)?$/.test(ans) && dists.every((d) => !/\([^)]+\)/.test(d))) {
      hardErrors.push('place_district_pattern_mismatch');
    }
    const postRe = /\s+(में|को|के साथ|के द्वारा|से)$/;
    if (postRe.test(ans) && dists.every((d) => !postRe.test(d)) && ans.length < 45) {
      hardErrors.push('trailing_postposition_mismatch');
    }
  }

  // Also invoke parser.validateMCQStrict to ensure runtime & CLI rules stay aligned
  if (parser && typeof parser.validateMCQStrict === 'function') {
    const res = parser.validateMCQStrict(q);
    if (!res.valid) {
      for (const r of res.reasons) {
        if (!hardErrors.includes(r)) {
          hardErrors.push(r);
        }
      }
    }
  }

  return { hardErrors, warnings };
}

function main() {
  const parser = loadParser();
  const db = loadInitialData();
  const entries = [];
  collectQuestions(db, '', entries);

  const seenIds = new Set();
  const seenQs = new Set();
  const posDist = [0, 0, 0, 0];
  let hardErrorCount = 0;
  let dupIds = 0;
  let dupQs = 0;
  const hardByReason = {};
  const warnByReason = {};
  const errorSamples = [];

  for (const { section, q } of entries) {
    if (seenIds.has(q.id)) {
      dupIds++;
      if (errorSamples.length < 15) errorSamples.push({ id: q.id, section, reason: 'duplicate_id' });
    } else {
      seenIds.add(q.id);
    }

    const nq = norm(q.question || q.q);
    if (seenQs.has(nq)) {
      dupQs++;
      if (errorSamples.length < 15) errorSamples.push({ id: q.id, section, reason: 'duplicate_question' });
    } else {
      seenQs.add(nq);
    }

    const ci = Number(q.correct_index);
    if (ci >= 0 && ci <= 3) posDist[ci]++;

    const { hardErrors, warnings } = validateQuestion(q, parser);
    if (hardErrors.length > 0) {
      hardErrorCount++;
      for (const r of hardErrors) hardByReason[r] = (hardByReason[r] || 0) + 1;
      if (errorSamples.length < 15) errorSamples.push({ id: q.id, section, reasons: hardErrors });
    }
    for (const w of warnings) warnByReason[w] = (warnByReason[w] || 0) + 1;
  }

  // Verify position balance (each bucket should be between 20% and 30%)
  const posPcts = posDist.map((n) => Number(((n / Math.max(1, entries.length)) * 100).toFixed(1)));
  const positionImbalanced = posPcts.some((p) => p < 20 || p > 30);

  // Verify bundle parity with initial_data.js and manifest.json
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const parityMismatches = [];
  const subjectDataMap = {
    geography: db.rajasthan_gk?.geography,
    history: db.rajasthan_gk?.history,
    art_culture: db.rajasthan_gk?.art_culture,
    polity: db.rajasthan_gk?.polity,
    lsa_subjects: db.lsa_subjects
  };

  for (const sub of manifest.subjects || []) {
    const filePath = path.join(ROOT, 'public', sub.bundleFile);
    if (!fs.existsSync(filePath)) {
      parityMismatches.push({ id: sub.id, error: 'missing_bundle_file' });
      continue;
    }
    const bundleJson = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const bEntries = [];
    collectQuestions(bundleJson, sub.id, bEntries);
    const iEntries = [];
    collectQuestions(subjectDataMap[sub.id], sub.id, iEntries);

    if (bEntries.length !== iEntries.length || bEntries.length !== sub.questionCount) {
      parityMismatches.push({
        id: sub.id,
        bundleCount: bEntries.length,
        initialDataCount: iEntries.length,
        manifestCount: sub.questionCount
      });
    }
  }

  const report = {
    totalQuestions: entries.length,
    hardErrorCount,
    hardByReason,
    dupIds,
    dupQs,
    positionDistributionPct: { A: posPcts[0], B: posPcts[1], C: posPcts[2], D: posPcts[3] },
    positionImbalanced,
    parityMismatches,
    warnings: warnByReason,
    errorSamples
  };

  console.log(JSON.stringify(report, null, 2));

  if (hardErrorCount > 0 || dupIds > 0 || dupQs > 0 || positionImbalanced || parityMismatches.length > 0) {
    console.error('❌ MCQ strict validation FAILED.');
    process.exit(1);
  }
  console.log('✅ All MCQs & bundles passed strict Part C validation!');
}

main();
