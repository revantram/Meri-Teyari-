import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveServerBind(): { port: number; host: string } {
  const args = process.argv.slice(2);
  let port = Number(process.env.PORT) || 3000;
  let host = process.env.HOST || '0.0.0.0';
  for (let i = 0; i < args.length; i++) {
    if ((args[i] === '--port' || args[i] === '-p') && args[i + 1]) {
      const parsed = Number(args[i + 1]);
      if (Number.isInteger(parsed) && parsed > 0) port = parsed;
      i++;
    } else if (args[i].startsWith('--port=')) {
      const parsed = Number(args[i].slice('--port='.length));
      if (Number.isInteger(parsed) && parsed > 0) port = parsed;
    } else if (args[i] === '--host' && args[i + 1]) {
      host = args[i + 1];
      i++;
    } else if (args[i].startsWith('--host=')) {
      host = args[i].slice('--host='.length);
    }
  }
  return { port, host };
}

const { port: PORT, host: HOST } = resolveServerBind();
const MODEL_NAME = 'gemini-4-hydrogen';

function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isRetryable =
        msg.includes('503') ||
        msg.includes('500') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('DEADLINE_EXCEEDED');
      if (!isRetryable || attempt === maxRetries) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 600 * Math.pow(2, attempt)));
    }
  }
  throw lastError;
}

interface GeneratedMCQ {
  question: string;
  options: string[];
  correct_index: number;
  correctIndex?: number;
  note: string;
}

const FOREIGN_SCRIPT_RE = /[\u0600-\u06FF\u0750-\u077F\u0400-\u04FF\u0500-\u052F\u0590-\u05FF\u4E00-\u9FFF]/;
const KAUN_THE_THI_RE = /कौन\s*थे\s*\/\s*थी/;
const NAMED_ENTITY_Q_RE = /(?:किस\s*देश|कौन[- ]?सा\s*देश|किस\s*राज्य|कौन[- ]?सा\s*राज्य|किस\s*खेल|किसे\s*नियुक्त|किसे\s*बनाया|किसके\s*द्वारा|क्या\s*नाम\s*है|किस\s*फिल्म|किस\s*विमान|किस\s*मिसाइल|किस\s*कमान|किस\s*टीम|किस\s*अधिनियम|किस\s*ब्रांड)/i;

function sanitizeGeneratedMCQs(raw: unknown): GeneratedMCQ[] {
  if (!Array.isArray(raw)) return [];
  const results: GeneratedMCQ[] = [];
  const seenQuestions = new Set<string>();

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const question = String(obj.question ?? '').trim();
    const rawOpts = Array.isArray(obj.options) ? obj.options : [];
    const options = rawOpts
      .map((o) => String(o ?? '').replace(/[\s।\.\,;:–—\-_\|\!\?]+$/g, '').replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const uniqueOpts = Array.from(new Set(options));
    const correctIndex = Number(obj.correct_index);
    let note = String(obj.note ?? '').trim();

    if (
      question.length < 8 ||
      uniqueOpts.length !== 4 ||
      !Number.isInteger(correctIndex) ||
      correctIndex < 0 ||
      correctIndex > 3 ||
      seenQuestions.has(question)
    ) {
      continue;
    }

    // Part C Guardrail: Reject corrupted foreign scripts & broken gender templates
    const blob = [question, ...uniqueOpts, note].join(' ');
    if (FOREIGN_SCRIPT_RE.test(blob) || KAUN_THE_THI_RE.test(question)) {
      continue;
    }

    // Part C Guardrail: Reject same-entity numeric/% mutation on named-entity questions
    const allHaveDigits = uniqueOpts.every((o) => /\d/.test(o));
    const prefixes = uniqueOpts.map((o) => o.split(/[-–:(\d%]/)[0].trim().toLowerCase()).filter(Boolean);
    if (
      allHaveDigits &&
      NAMED_ENTITY_Q_RE.test(question) &&
      prefixes.length === 4 &&
      new Set(prefixes).size === 1 &&
      prefixes[0].length >= 2
    ) {
      continue;
    }

    // Part C Guardrail: Strip lone explanatory (details) hint on correct option into note
    const finalOpts = [...uniqueOpts];
    const ans = finalOpts[correctIndex];
    const dists = finalOpts.filter((_, i) => i !== correctIndex);
    if (/\([^)]{3,}\)/.test(ans) && !dists.some((d) => /\([^)]{3,}\)/.test(d))) {
      const stripped = ans.replace(/\s*\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
      const distNorms = new Set(dists.map((d) => d.toLowerCase().replace(/\s+/g, '')));
      if (stripped.length >= 3 && !distNorms.has(stripped.toLowerCase().replace(/\s+/g, ''))) {
        if (!note.includes(ans)) note = note ? `${note} (${ans})` : `सही उत्तर: ${ans}`;
        finalOpts[correctIndex] = stripped;
      }
    }

    // Balance option positions evenly across A/B/C/D unless relative-position phrasing is present
    let balancedOpts = finalOpts;
    let balancedIdx = correctIndex;
    const hasPosRef = finalOpts.some((o) => /(उपरोक्त सभी|इनमें से कोई नहीं|दोनों|A और B|1 और 2)/i.test(o));
    if (!hasPosRef) {
      const targetIdx = results.length % 4;
      if (targetIdx !== correctIndex) {
        const tmp = balancedOpts[targetIdx];
        balancedOpts[targetIdx] = balancedOpts[correctIndex];
        balancedOpts[correctIndex] = tmp;
        balancedIdx = targetIdx;
      }
    }

    seenQuestions.add(question);
    results.push({
      question,
      options: balancedOpts,
      correct_index: balancedIdx,
      correctIndex: balancedIdx,
      note: note || `सही उत्तर: ${balancedOpts[balancedIdx]}`,
    });
  }
  return results;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      model: MODEL_NAME,
    });
  });

  app.post('/api/gemini/generate-mcqs', async (req: Request, res: Response) => {
    try {
      const text = String(req.body?.text ?? '').trim();
      const topicTitle = String(req.body?.topicTitle ?? 'सामान्य अध्ययन').trim().slice(0, 140);
      const requestedCount = Math.min(Math.max(Number(req.body?.count) || 12, 3), 25);
      const examPattern = String(req.body?.examPattern ?? 'RPSC / RSSB / पशुधन सहायक (LSA)')
        .trim()
        .slice(0, 100);

      if (text.length < 30) {
        res.status(400).json({
          error: 'कृपया कम से कम 30 अक्षरों का अध्ययन नोट्स या Google Doc टेक्स्ट प्रदान करें।',
        });
        return;
      }

      const ai = createGeminiClient();
      const clippedText = text.slice(0, 28000);

      const response = await withRetry(() =>
        ai.models.generateContent({
          model: MODEL_NAME,
          contents: `विषय/अध्याय: ${topicTitle}
परीक्षा पैटर्न: ${examPattern}
लक्ष्य प्रश्न संख्या: लगभग ${requestedCount} उच्च स्तरीय एग्जामिनर-ग्रेड MCQ

स्रोत सामग्री:
${clippedText}`,
          config: {
            systemInstruction:
              'आप राजस्थान लोक सेवा आयोग (RPSC), राजस्थान कर्मचारी चयन बोर्ड (RSSB) तथा पशुधन सहायक (LSA) परीक्षा के वरिष्ठ पेपर सेटर हैं। दी गई अध्ययन सामग्री से शुद्ध हिंदी (देवनागरी) में उच्च-स्तरीय, एग्जामिनर-ग्रेड MCQ प्रश्न तैयार करें। अनिवार्य गुणवत्ता नियम: (1) प्रत्येक प्रश्न 1-2 पंक्ति का स्पष्ट, प्रत्यक्ष और तथ्यात्मक हो—कभी "कौन थे / थी?" न लिखें और कोई अरबी/उर्दू/सिरिलिक अक्षर न हो। (2) ठीक 4 सजातीय (Homogeneous), समान लंबाई और समान पैटर्न के विकल्प दें—यदि सही उत्तर बड़ा या विस्तृत है तो बाकी तीनों गलत विकल्प भी उतने ही विस्तृत और उसी श्रेणी के बनाएं (कभी 1 लंबा उत्तर और 3 छोटे शब्द न दें)। (3) यदि किसी विकल्प में गाँव/कस्बे के साथ जिले का नाम है—जैसे "हँसियावास (चूरू)"—तो चारों विकल्पों में यही "गाँव/कस्बा (जिला)" पैटर्न रखें ताकि उत्तर अलग से पहचान में न आए। (4) "किस देश/राज्य/खेल/व्यक्ति" प्रश्नों में कभी एक ही नाम के साथ केवल % या संख्या बदलकर 4 विकल्प न बनाएं और न ही प्रश्न में दिए गए राज्य/विषय को गलत विकल्प में दोहराएं। (5) गलत विकल्पों में "केवल/सिर्फ/मात्र" या अकेले सही उत्तर के अंत में "में/को" न जोड़ें। (6) सही उत्तर का 0-आधारित इंडेक्स (0 से 3) सभी प्रश्नों में संतुलित (~25% प्रत्येक) रखें और प्रत्येक प्रश्न के लिए तथ्यात्मक note लिखें। केवल JSON स्कीमा के अनुसार उत्तर दें।',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  question: {
                    type: Type.STRING,
                    description: 'Crisp RPSC/RSSB/LSA examiner-grade MCQ question in Hindi.',
                  },
                  options: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                    description: 'Exactly 4 distinct, homogeneous Hindi answer options.',
                  },
                  correct_index: {
                    type: Type.INTEGER,
                    description: '0-based index (0, 1, 2, or 3) of the correct option.',
                  },
                  note: {
                    type: Type.STRING,
                    description: 'Concise factual exam explanation in Hindi.',
                  },
                },
                required: ['question', 'options', 'correct_index', 'note'],
              },
            },
          },
        })
      );

      const rawText = (response.text ?? '[]').trim();
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        res.status(502).json({
          error: 'Gemini से प्राप्त उत्तर JSON प्रारूप में नहीं था। कृपया पुनः प्रयास करें।',
        });
        return;
      }

      const mcqs = sanitizeGeneratedMCQs(parsed);
      if (mcqs.length === 0) {
        res.status(422).json({
          error: 'दी गई सामग्री से मान्य MCQ तैयार नहीं हो सके। कृपया अधिक स्पष्ट नोट्स दें।',
        });
        return;
      }

      res.json({
        model: MODEL_NAME,
        count: mcqs.length,
        questions: mcqs,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gemini MCQ generation failed.';
      console.error('[API /api/gemini/generate-mcqs] Error:', message);
      const status = message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
        ? 429
        : message.includes('403') || message.includes('API_KEY')
          ? 403
          : 500;
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/gemini/explain-mcq', async (req: Request, res: Response) => {
    try {
      const question = String(req.body?.question ?? '').trim();
      const options = Array.isArray(req.body?.options)
        ? req.body.options.map((o: unknown) => String(o ?? '').trim())
        : [];
      const correctIndex = Number(req.body?.correctIndex ?? 0);
      const existingNote = String(req.body?.existingNote ?? '').trim();

      if (!question || options.length < 2) {
        res.status(400).json({ error: 'प्रश्न और विकल्प आवश्यक हैं।' });
        return;
      }

      const ai = createGeminiClient();
      const correctAnswer = options[correctIndex] ?? options[0] ?? '';

      const response = await withRetry(() =>
        ai.models.generateContent({
          model: MODEL_NAME,
          contents: `प्रश्न: ${question}
विकल्प: ${options.map((o: string, i: number) => `${String.fromCharCode(65 + i)}) ${o}`).join(' | ')}
सही उत्तर: ${correctAnswer}
${existingNote ? `मौजूदा नोट: ${existingNote}` : ''}`,
          config: {
            systemInstruction:
              'आप राजस्थान प्रतियोगी परीक्षा (RPSC/RSSB/LSA) के विशेषज्ञ शिक्षक हैं। इस MCQ की संक्षिप्त, अत्यंत सटीक हिंदी व्याख्या दें: (1) सही उत्तर क्यों सही है (2-3 बिंदु), (2) परीक्षा में पूछे जाने वाला एक महत्वपूर्ण संबंधित तथ्य, और (3) याद रखने की 1-लाइन स्मार्ट ट्रिक। कुल उत्तर 120 शब्दों से कम और सरल हिंदी में रखें।',
          },
        })
      );

      res.json({
        model: MODEL_NAME,
        explanation: (response.text ?? '').trim(),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gemini explanation failed.';
      console.error('[API /api/gemini/explain-mcq] Error:', message);
      const status = message.includes('429') || message.includes('RESOURCE_EXHAUSTED') ? 429 : 500;
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/gemini/audit-mcqs', async (req: Request, res: Response) => {
    try {
      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      if (items.length === 0 || items.length > 40) {
        res.status(400).json({ error: 'items array must contain between 1 and 40 MCQs.' });
        return;
      }

      const auditModel = 'gemini-3.1-flash-lite';
      const ai = createGeminiClient();
      const response = await withRetry(() =>
        ai.models.generateContent({
          model: auditModel,
          contents: `Audit and repair these ${items.length} Hindi Current Affairs / Competitive Exam MCQs. Return a JSON array of exactly ${items.length} objects matching idx 0..${items.length - 1}.\n\n${JSON.stringify(items)}`,
          config: {
            systemInstruction:
              'You are a senior RPSC / RSSB Rajasthan Competitive Exam Hindi MCQ Quality Auditor & Editor. Inspect EVERY question, its 4 options, correct_index, and note. Mark needs_fix = true if ANY option has: (a) boilerplate or semantically mismatched distractors (e.g. Jaipur/Jodhpur/Udaipur or Jammu & Kashmir/Ladakh/Puducherry or Mumbai/Delhi/Bengaluru used for a person, award, scheme, book, date, number, organization, etc.), (b) answer-leaking length asymmetry or explanatory parentheses (...) on only the correct option, (c) duplicates, placeholders, empty values, or trailing "।" / "." / punctuation, or (d) wrong correct_index vs the note. When needs_fix = true: preserve the exact factually correct answer in clean concise Hindi, generate 3 realistic plausible RPSC/RSSB exam-grade distractors of the EXACT same semantic type and similar length, NEVER end any option with "।", ".", ",", ":", or extra spaces, move any stripped parenthetical details into extra_note, and vary correct_index evenly across 0, 1, 2, 3. When all 4 options are already factually accurate, semantically homogeneous, concise, balanced, and clean, set needs_fix = false and echo them.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  idx: { type: Type.INTEGER, description: '0-based index matching input item.' },
                  needs_fix: { type: Type.BOOLEAN },
                  options: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                    description: 'Exactly 4 clean, homogeneous Hindi options without trailing punctuation.',
                  },
                  correct_index: { type: Type.INTEGER },
                  extra_note: { type: Type.STRING },
                },
                required: ['idx', 'needs_fix', 'options', 'correct_index', 'extra_note'],
              },
            },
            thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          },
        })
      );

      const rawText = (response.text ?? '[]').trim();
      const parsed = JSON.parse(rawText);
      if (!Array.isArray(parsed)) {
        res.status(502).json({ error: 'Gemini returned non-array audit output.' });
        return;
      }
      res.json({ model: auditModel, results: parsed });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gemini MCQ audit failed.';
      const isQuota = message.includes('429') || message.includes('RESOURCE_EXHAUSTED');
      if (isQuota) {
        console.warn('[API /api/gemini/audit-mcqs] Quota limit reached (429).');
        res.status(429).json({
          error: 'Gemini API की दैनिक सीमा पूरी हो गई है। कृपया Settings > Secrets में बिलिंग-सक्रिय API कुंजी चुनें या बाद में पुनः प्रयास करें।',
        });
        return;
      }
      console.error('[API /api/gemini/audit-mcqs] Error:', message);
      res.status(500).json({ error: message });
    }
  });

  // Fast, SSRF-safe, zero-cache proxy for public Google Docs export (txt or html, optional tab)
  app.get('/api/fetch-google-doc', async (req: Request, res: Response) => {
    try {
      const rawDocId = String(req.query.docId ?? '').trim();
      if (!/^[a-zA-Z0-9_-]{25,120}$/.test(rawDocId)) {
        res.status(400).json({ error: 'Invalid Google Doc ID.' });
        return;
      }
      const rawFormat = String(req.query.format ?? 'txt').trim().toLowerCase();
      if (rawFormat !== 'txt' && rawFormat !== 'html') {
        res.status(400).json({ error: 'Invalid export format. Allowed: txt, html.' });
        return;
      }
      const rawTab = String(req.query.tab ?? '').trim();
      if (rawTab && !/^[a-zA-Z0-9._-]{1,40}$/.test(rawTab)) {
        res.status(400).json({ error: 'Invalid Google Doc tab parameter.' });
        return;
      }
      const tabParam = rawTab ? `&tab=${encodeURIComponent(rawTab)}` : '';
      const exportUrl = `https://docs.google.com/document/d/${encodeURIComponent(rawDocId)}/export?format=${rawFormat}${tabParam}&_mt_ts=${Date.now()}`;
      const upstream = await fetch(exportUrl, {
        method: 'GET',
        redirect: 'follow',
        headers: {
          'Cache-Control': 'no-cache',
          'Pragma': 'no-cache',
          'User-Agent': 'MeriTaiyari-AutoSync/6.1',
        },
      });
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: `Google Docs fetch failed (${upstream.status}).` });
        return;
      }
      const text = await upstream.text();
      res.setHeader(
        'Content-Type',
        rawFormat === 'html' ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8'
      );
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.send(text);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Google Doc proxy error';
      res.status(502).json({ error: message });
    }
  });

  // Helper: Detect accurate audio MIME type from Content-Disposition filename or magic bytes (fixes Google Drive serving .m4a as audio/mpeg)
  function detectAudioMimeType(
    upstreamType: string | null,
    contentDisposition: string | null,
    firstBytes?: Uint8Array
  ): string {
    if (firstBytes && firstBytes.length >= 12) {
      // ISO BMFF / MP4 / M4A container ('ftyp' at offset 4)
      if (
        firstBytes[4] === 0x66 &&
        firstBytes[5] === 0x74 &&
        firstBytes[6] === 0x79 &&
        firstBytes[7] === 0x70
      ) {
        return 'audio/mp4';
      }
      // OggS
      if (
        firstBytes[0] === 0x4f &&
        firstBytes[1] === 0x67 &&
        firstBytes[2] === 0x67 &&
        firstBytes[3] === 0x53
      ) {
        return 'audio/ogg';
      }
      // RIFF WAVE
      if (
        firstBytes[0] === 0x52 &&
        firstBytes[1] === 0x49 &&
        firstBytes[2] === 0x46 &&
        firstBytes[3] === 0x46
      ) {
        return 'audio/wav';
      }
      // ID3 or MP3 frame sync
      if (
        (firstBytes[0] === 0x49 && firstBytes[1] === 0x44 && firstBytes[2] === 0x33) ||
        (firstBytes[0] === 0xff && (firstBytes[1] & 0xe0) === 0xe0)
      ) {
        return 'audio/mpeg';
      }
    }

    const disp = (contentDisposition || '').toLowerCase();
    if (/filename[^;=\n]*=[^;=\n]*\.(m4a|mp4|aac)\b/.test(disp)) return 'audio/mp4';
    if (/filename[^;=\n]*=[^;=\n]*\.ogg\b/.test(disp)) return 'audio/ogg';
    if (/filename[^;=\n]*=[^;=\n]*\.wav\b/.test(disp)) return 'audio/wav';
    if (/filename[^;=\n]*=[^;=\n]*\.webm\b/.test(disp)) return 'audio/webm';
    if (/filename[^;=\n]*=[^;=\n]*\.mp3\b/.test(disp)) return 'audio/mpeg';

    if (upstreamType && upstreamType.startsWith('audio/')) {
      return upstreamType.split(';')[0].trim();
    }
    return 'audio/mp4';
  }

  function parseMp4MvhdDuration(buf: Buffer): number | null {
    const idx = buf.indexOf(Buffer.from('mvhd'));
    if (idx === -1 || idx + 28 > buf.length) return null;
    const version = buf[idx + 4];
    if (version === 0) {
      const timescale = buf.readUInt32BE(idx + 16);
      const duration = buf.readUInt32BE(idx + 20);
      return timescale > 0 ? duration / timescale : null;
    }
    if (version === 1 && idx + 40 <= buf.length) {
      const timescale = buf.readUInt32BE(idx + 24);
      const durHi = buf.readUInt32BE(idx + 28);
      const durLo = buf.readUInt32BE(idx + 32);
      const duration = durHi * 4294967296 + durLo;
      return timescale > 0 ? duration / timescale : null;
    }
    return null;
  }

  interface CachedAudioMeta {
    id: string;
    filename: string;
    mimeType: string;
    format: string;
    sizeBytes: number;
    sizeLabel: string;
    durationSec: number | null;
    cachedAt: number;
  }
  const audioMetaCache = new Map<string, CachedAudioMeta>();

  // SSRF-safe Google Drive Audio Metadata endpoint (probes first 64KB for M4A/MP4 duration & size)
  app.get('/api/audio-meta', async (req: Request, res: Response) => {
    try {
      const rawId = String(req.query.id ?? '').trim();
      if (!/^[a-zA-Z0-9_-]{15,120}$/.test(rawId)) {
        res.status(400).json({ error: 'Invalid Google Drive file ID.' });
        return;
      }

      const cached = audioMetaCache.get(rawId);
      if (cached && Date.now() - cached.cachedAt < 3600_000) {
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.json(cached);
        return;
      }

      const targetUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(rawId)}&export=download&confirm=t`;
      const probeRes = await fetch(targetUrl, {
        method: 'GET',
        redirect: 'follow',
        headers: {
          Range: 'bytes=0-65535',
          'User-Agent': 'MeriTaiyari-Audio/6.3',
        },
      });
      if (!probeRes.ok && probeRes.status !== 206) {
        res.status(probeRes.status).json({ error: `Audio probe failed (${probeRes.status}).` });
        return;
      }

      const disp = probeRes.headers.get('content-disposition') || '';
      const contentRange = probeRes.headers.get('content-range') || '';
      const totalFromRange = contentRange.includes('/')
        ? Number(contentRange.split('/')[1])
        : Number(probeRes.headers.get('content-length') || 0);
      const sizeBytes = Number.isFinite(totalFromRange) && totalFromRange > 0 ? totalFromRange : 0;

      const buf = Buffer.from(await probeRes.arrayBuffer());
      const mimeType = detectAudioMimeType(probeRes.headers.get('content-type'), disp, buf);
      let durationSec = mimeType === 'audio/mp4' ? parseMp4MvhdDuration(buf) : null;

      // If MP4 moov atom is placed at the tail of the file, probe last 256KB
      if (mimeType === 'audio/mp4' && durationSec === null && sizeBytes > 65536) {
        const tailStart = Math.max(0, sizeBytes - 262144);
        const tailRes = await fetch(targetUrl, {
          method: 'GET',
          redirect: 'follow',
          headers: {
            Range: `bytes=${tailStart}-${sizeBytes - 1}`,
            'User-Agent': 'MeriTaiyari-Audio/6.3',
          },
        });
        if (tailRes.ok || tailRes.status === 206) {
          const tailBuf = Buffer.from(await tailRes.arrayBuffer());
          durationSec = parseMp4MvhdDuration(tailBuf);
        }
      }

      const fileMatch = disp.match(/filename\*?=(?:UTF-8'')?["']?([^"';\n]+)["']?/i);
      const filename = fileMatch?.[1] ? decodeURIComponent(fileMatch[1]) : `${rawId}.m4a`;
      const extMatch = filename.match(/\.([a-z0-9]+)$/i);
      const format = extMatch ? extMatch[1].toUpperCase() : mimeType === 'audio/mp4' ? 'M4A' : 'MP3';
      const sizeLabel =
        sizeBytes >= 1024 * 1024
          ? `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`
          : sizeBytes >= 1024
            ? `${Math.round(sizeBytes / 1024)} KB`
            : '';

      const meta: CachedAudioMeta = {
        id: rawId,
        filename,
        mimeType,
        format,
        sizeBytes,
        sizeLabel,
        durationSec: durationSec ? Math.round(durationSec) : null,
        cachedAt: Date.now(),
      };
      audioMetaCache.set(rawId, meta);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.json(meta);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Audio metadata probe failed';
      res.status(502).json({ error: message });
    }
  });

  // SSRF-safe Google Drive Audio Stream Proxy with Direct-URL Cache + Single-Connection Disk LRU Cache
  // Eliminates repeated Drive redirects & mid-track buffering on web/PWA while never opening competing upstream downloads.
  const AUDIO_DISK_CACHE_DIR = path.join(os.tmpdir(), 'mt_audio_cache_v1');
  const AUDIO_DISK_CACHE_MAX_BYTES = 85 * 1024 * 1024; // 85 MB bounded LRU cache
  const DRIVE_DIRECT_URL_TTL_MS = 10 * 60 * 1000; // 10 minutes
  const driveDirectUrlCache = new Map<
    string,
    { url: string; contentType: string; totalSize: number; expiresAt: number }
  >();
  const activeDiskCacheWrites = new Set<string>();

  function ensureAudioCacheDir() {
    try {
      fs.mkdirSync(AUDIO_DISK_CACHE_DIR, { recursive: true });
    } catch {
      // Ignore directory creation errors
    }
  }

  function pruneAudioDiskCache() {
    try {
      ensureAudioCacheDir();
      const entries = fs
        .readdirSync(AUDIO_DISK_CACHE_DIR)
        .filter((name) => name.endsWith('.bin'))
        .map((name) => {
          const full = path.join(AUDIO_DISK_CACHE_DIR, name);
          const st = fs.statSync(full);
          return { full, meta: full.replace(/\.bin$/, '.json'), size: st.size, mtimeMs: st.mtimeMs };
        });
      let total = entries.reduce((sum, e) => sum + e.size, 0);
      if (total <= AUDIO_DISK_CACHE_MAX_BYTES) return;
      entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
      for (const item of entries) {
        if (total <= AUDIO_DISK_CACHE_MAX_BYTES * 0.8) break;
        try {
          fs.unlinkSync(item.full);
          if (fs.existsSync(item.meta)) fs.unlinkSync(item.meta);
          total -= item.size;
        } catch {
          // Ignore individual unlink failures
        }
      }
    } catch {
      // Non-fatal cache prune failure
    }
  }

  function parseByteRangeHeader(
    rawRange: string,
    totalSize: number
  ): { start: number; end: number } | null {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rawRange);
    if (!match || totalSize <= 0) return null;
    const [, startStr, endStr] = match;
    if (!startStr && !endStr) return null;
    if (!startStr && endStr) {
      const suffix = Number(endStr);
      if (!Number.isFinite(suffix) || suffix <= 0) return null;
      return { start: Math.max(0, totalSize - suffix), end: totalSize - 1 };
    }
    const start = Number(startStr);
    const end = endStr ? Math.min(Number(endStr), totalSize - 1) : totalSize - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= totalSize) {
      return null;
    }
    return { start, end };
  }

  function serveAudioFromDiskCache(
    rawId: string,
    req: Request,
    res: Response,
    isHead: boolean
  ): boolean {
    const binPath = path.join(AUDIO_DISK_CACHE_DIR, `${rawId}.bin`);
    const metaPath = path.join(AUDIO_DISK_CACHE_DIR, `${rawId}.json`);
    if (!fs.existsSync(binPath)) return false;

    let stat: fs.Stats;
    try {
      stat = fs.statSync(binPath);
      if (!stat.isFile() || stat.size < 4096) return false;
    } catch {
      return false;
    }

    let mimeType = 'audio/mp4';
    try {
      if (fs.existsSync(metaPath)) {
        const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as { mimeType?: string };
        if (parsed.mimeType) mimeType = parsed.mimeType;
      }
    } catch {
      // Fallback to default MIME
    }

    // Touch mtime for LRU freshness (non-blocking)
    const now = new Date();
    fs.utimes(binPath, now, now, () => {});

    const totalSize = stat.size;
    const rawRange = typeof req.headers.range === 'string' ? req.headers.range.trim() : '';

    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges, Content-Type');
    res.setHeader('Cache-Control', 'public, max-age=86400');

    if (isHead) {
      res.status(200);
      res.setHeader('Content-Length', String(totalSize));
      res.end();
      return true;
    }

    if (rawRange) {
      const parsedRange = parseByteRangeHeader(rawRange, totalSize);
      if (!parsedRange) {
        res.status(416);
        res.setHeader('Content-Range', `bytes */${totalSize}`);
        res.end();
        return true;
      }
      const { start, end } = parsedRange;
      const chunkLen = end - start + 1;
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
      res.setHeader('Content-Length', String(chunkLen));
      const stream = fs.createReadStream(binPath, { start, end, highWaterMark: 64 * 1024 });
      stream.on('error', () => {
        if (!res.writableEnded) res.end();
      });
      req.on('close', () => stream.destroy());
      stream.pipe(res);
      return true;
    }

    res.status(200);
    res.setHeader('Content-Length', String(totalSize));
    const stream = fs.createReadStream(binPath, { highWaterMark: 64 * 1024 });
    stream.on('error', () => {
      if (!res.writableEnded) res.end();
    });
    req.on('close', () => stream.destroy());
    stream.pipe(res);
    return true;
  }

  async function handleAudioProxy(req: Request, res: Response) {
    const abortController = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    try {
      const rawId = String(req.query.id ?? '').trim();
      if (!/^[a-zA-Z0-9_-]{15,120}$/.test(rawId)) {
        res.status(400).json({ error: 'Invalid Google Drive file ID.' });
        return;
      }

      const isHead = req.method === 'HEAD';

      // Fast Path: Serve directly from local disk LRU cache (<5ms latency, zero buffering!)
      if (serveAudioFromDiskCache(rawId, req, res, isHead)) {
        return;
      }

      const canonicalUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(rawId)}&export=download&confirm=t`;
      const cachedDirect = driveDirectUrlCache.get(rawId);
      const useCachedDirect =
        cachedDirect && cachedDirect.expiresAt > Date.now() && cachedDirect.url.startsWith('https://');
      let targetUrl = useCachedDirect ? cachedDirect.url : canonicalUrl;

      const forwardHeaders: Record<string, string> = {
        'User-Agent': 'MeriTaiyari-Audio/6.9',
      };

      const rawRange = typeof req.headers.range === 'string' ? req.headers.range.trim() : '';
      const isOpenFullStream = !isHead && (!rawRange || rawRange === 'bytes=0-');
      if (/^bytes=\d*-\d*$/.test(rawRange)) {
        forwardHeaders.Range = rawRange;
      } else if (isHead) {
        forwardHeaders.Range = 'bytes=0-15';
      }

      let upstream = await fetch(targetUrl, {
        method: 'GET',
        redirect: 'follow',
        headers: forwardHeaders,
        signal: abortController.signal,
      });

      // If cached Google CDN URL expired (403/404/410), evict and retry canonical URL once
      if (useCachedDirect && !upstream.ok && upstream.status !== 206) {
        driveDirectUrlCache.delete(rawId);
        targetUrl = canonicalUrl;
        upstream = await fetch(targetUrl, {
          method: 'GET',
          redirect: 'follow',
          headers: forwardHeaders,
          signal: abortController.signal,
        });
      }

      if (!upstream.ok && upstream.status !== 206) {
        res.status(upstream.status).json({ error: `Audio fetch failed (${upstream.status}).` });
        return;
      }

      const upstreamType = upstream.headers.get('content-type');
      const upstreamDisp = upstream.headers.get('content-disposition');
      if (upstreamType && upstreamType.toLowerCase().includes('text/html')) {
        driveDirectUrlCache.delete(rawId);
        res.status(502).json({
          error: 'Google Drive returned an HTML page instead of audio. Make sure the file is shared as "Anyone with the link".',
        });
        return;
      }

      const contentLength = upstream.headers.get('content-length');
      const contentRange = upstream.headers.get('content-range');
      const totalSizeFromHeader = contentRange?.includes('/')
        ? Number(contentRange.split('/')[1])
        : contentLength
          ? Number(contentLength)
          : 0;

      // Remember resolved Google CDN URL so subsequent Range requests skip Google Drive redirects
      if (
        upstream.url &&
        upstream.url.startsWith('https://') &&
        /(?:googleusercontent\.com|google\.com)$/i.test(new URL(upstream.url).hostname)
      ) {
        driveDirectUrlCache.set(rawId, {
          url: upstream.url,
          contentType: upstreamType || 'audio/mp4',
          totalSize: Number.isFinite(totalSizeFromHeader) ? totalSizeFromHeader : 0,
          expiresAt: Date.now() + DRIVE_DIRECT_URL_TTL_MS,
        });
      }

      if (isHead) {
        const probeChunk = Buffer.from(await upstream.arrayBuffer());
        const mimeType = detectAudioMimeType(upstreamType, upstreamDisp, probeChunk);
        const totalSize = contentRange?.includes('/')
          ? contentRange.split('/')[1]
          : contentLength || '';
        res.status(200);
        res.setHeader('Content-Type', mimeType);
        res.setHeader('Content-Disposition', 'inline');
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges, Content-Type');
        if (totalSize) res.setHeader('Content-Length', totalSize);
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.end();
        return;
      }

      if (!upstream.body) {
        res.status(upstream.status).end();
        return;
      }

      // Single-Connection Tee-to-Disk: when streaming from byte 0 to EOF, cache to local disk
      // on the exact same connection (zero extra Drive bandwidth!) for instant future seeks/replays.
      const shouldTeeToDisk =
        isOpenFullStream &&
        !activeDiskCacheWrites.has(rawId) &&
        (!Number.isFinite(totalSizeFromHeader) || totalSizeFromHeader <= 30 * 1024 * 1024);

      let partPath = '';
      let diskStream: fs.WriteStream | null = null;
      let bytesWrittenToDisk = 0;
      let detectedMimeType = 'audio/mp4';

      if (shouldTeeToDisk) {
        ensureAudioCacheDir();
        activeDiskCacheWrites.add(rawId);
        partPath = path.join(AUDIO_DISK_CACHE_DIR, `${rawId}.${Date.now()}.part`);
        try {
          diskStream = fs.createWriteStream(partPath);
          diskStream.on('error', () => {
            diskStream = null;
          });
        } catch {
          diskStream = null;
          activeDiskCacheWrites.delete(rawId);
        }
      }

      const reader = upstream.body.getReader();
      let headersSent = false;
      let streamCompletedCleanly = false;

      const writeResponseHeaders = (firstChunk?: Uint8Array) => {
        if (headersSent) return;
        headersSent = true;
        detectedMimeType = detectAudioMimeType(upstreamType, upstreamDisp, firstChunk);
        res.status(upstream.status);
        res.setHeader('Content-Type', detectedMimeType);
        res.setHeader('Content-Disposition', 'inline');
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges, Content-Type');
        if (contentLength) res.setHeader('Content-Length', contentLength);
        if (contentRange) res.setHeader('Content-Range', contentRange);
        res.setHeader('Cache-Control', 'public, max-age=3600');
      };

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            if (!headersSent) writeResponseHeaders();
            streamCompletedCleanly = true;
            break;
          }
          if (!headersSent) {
            writeResponseHeaders(value);
          }
          if (value && value.byteLength > 0) {
            const buf = Buffer.from(value);
            if (diskStream) {
              diskStream.write(buf);
              bytesWrittenToDisk += buf.byteLength;
            }
            if (!res.writableEnded) {
              const ok = res.write(buf);
              if (!ok) {
                await new Promise<void>((resolve) => res.once('drain', resolve));
              }
            }
          }
        }
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // Ignore lock release errors on abort
        }
        if (shouldTeeToDisk) {
          const expectedTotal = Number.isFinite(totalSizeFromHeader) ? totalSizeFromHeader : 0;
          const isExactSize =
            streamCompletedCleanly &&
            bytesWrittenToDisk >= 4096 &&
            (expectedTotal === 0 || bytesWrittenToDisk === expectedTotal);
          if (diskStream) {
            const ds = diskStream;
            diskStream = null;
            ds.end(() => {
              try {
                if (isExactSize && fs.existsSync(partPath)) {
                  const finalBin = path.join(AUDIO_DISK_CACHE_DIR, `${rawId}.bin`);
                  const finalMeta = path.join(AUDIO_DISK_CACHE_DIR, `${rawId}.json`);
                  fs.renameSync(partPath, finalBin);
                  fs.writeFileSync(
                    finalMeta,
                    JSON.stringify({ mimeType: detectedMimeType, size: bytesWrittenToDisk })
                  );
                  pruneAudioDiskCache();
                } else if (partPath && fs.existsSync(partPath)) {
                  fs.unlinkSync(partPath);
                }
              } catch {
                try {
                  if (partPath && fs.existsSync(partPath)) fs.unlinkSync(partPath);
                } catch {
                  // Ignore cleanup failure
                }
              } finally {
                activeDiskCacheWrites.delete(rawId);
              }
            });
          } else {
            try {
              if (partPath && fs.existsSync(partPath)) fs.unlinkSync(partPath);
            } catch {
              // Ignore cleanup failure
            }
            activeDiskCacheWrites.delete(rawId);
          }
        }
        if (!res.writableEnded) res.end();
      }
    } catch (err) {
      if (abortController.signal.aborted) {
        if (!res.writableEnded) res.end();
        return;
      }
      const message = err instanceof Error ? err.message : 'Audio stream proxy error';
      if (!res.headersSent) {
        res.status(502).json({ error: message });
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  }

  app.get('/api/audio-proxy', handleAudioProxy);
  app.head('/api/audio-proxy', handleAudioProxy);

  // SSRF-safe Automatic Google Drive Audio Folder Sync (crawls Subject -> Chapter -> Episode hierarchy)
  const DEFAULT_AUDIO_DRIVE_ROOT_ID = '1vPvHbwwbPgroEpYYQLuwyVAor8aCW_jb';
  const DRIVE_ID_RE = /^[a-zA-Z0-9_-]{15,120}$/;

  const KNOWN_SUBJECT_DISPLAY_NAMES: Record<string, string> = {
    'rajasthan bhogol': 'राजस्थान भूगोल',
    'rajasthan bhugol': 'राजस्थान भूगोल',
    'rajasthan geography': 'राजस्थान भूगोल',
  };

  const KNOWN_EPISODE_TITLES: Record<string, string> = {
    '1CAIiq8aBznRHl-YKTn0NlrL3Ut29uBrw': 'धौलपुर से जैसलमेर 36 मिनट का अंतर',
    '1L68mWs9q5b0aYFq2cuadIr8zjsueS80U': 'जर्मनी जितना बड़ा पतंगाकार राजस्थान',
    '1NrZp6yJ6dhz9DBUXR83kbLL2bqQLwhtA': 'राजस्थान के नक्शे की अनोखी पहेलियां',
  };

  const KNOWN_EPISODE_IDS: Record<string, string> = {
    '1CAIiq8aBznRHl-YKTn0NlrL3Ut29uBrw': 'raj-geo-ch1-ep1',
    '1L68mWs9q5b0aYFq2cuadIr8zjsueS80U': 'raj-geo-ch1-ep2',
    '1NrZp6yJ6dhz9DBUXR83kbLL2bqQLwhtA': 'raj-geo-ch1-ep3',
  };

  interface DriveParsedEntry {
    id: string;
    name: string;
    isFolder: boolean;
    isAudio: boolean;
  }

  interface SyncedAudioEpisode {
    id: string;
    episodeNumber: number;
    title: string;
    audioUrl: string;
  }

  interface SyncedAudioChapter {
    id: string;
    chapterNumber: number;
    title: string;
    episodes: SyncedAudioEpisode[];
  }

  interface SyncedAudioSubject {
    id: string;
    name: string;
    sortOrder: number;
    isPublic: boolean;
    chapters: SyncedAudioChapter[];
  }

  function decodeBasicHtmlEntities(input: string): string {
    return input
      .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
      .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(parseInt(dec, 10)))
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&nbsp;/g, ' ')
      .trim();
  }

  function parseLeadingOrderAndCleanName(rawName: string): {
    explicitOrder: number | null;
    cleanName: string;
  } {
    const trimmed = rawName.trim().replace(/\.(m4a|mp3|mp4|aac|wav|ogg|webm|opus)$/i, '').trim();
    const match = trimmed.match(
      /^(?:(?:ep(?:isode)?|chapter|ch|अध्याय|भाग)[\s.\-–—:_]*)?(\d{1,4})(?:\s*[.\-–—)_:]+\s*(.*))?$/i
    );
    if (match) {
      const orderNum = parseInt(match[1], 10);
      const remainder = (match[2] || '').trim();
      return {
        explicitOrder: Number.isFinite(orderNum) ? orderNum : null,
        cleanName: remainder || trimmed,
      };
    }
    return { explicitOrder: null, cleanName: trimmed };
  }

  const naturalHindiCollator = new Intl.Collator(['hi', 'en'], {
    numeric: true,
    sensitivity: 'base',
  });

  function sortDriveEntries(entries: DriveParsedEntry[]): DriveParsedEntry[] {
    return [...entries].sort((a, b) => {
      const pa = parseLeadingOrderAndCleanName(a.name);
      const pb = parseLeadingOrderAndCleanName(b.name);
      if (pa.explicitOrder !== null && pb.explicitOrder !== null && pa.explicitOrder !== pb.explicitOrder) {
        return pa.explicitOrder - pb.explicitOrder;
      }
      if (pa.explicitOrder !== null && pb.explicitOrder === null) return -1;
      if (pa.explicitOrder === null && pb.explicitOrder !== null) return 1;
      return naturalHindiCollator.compare(a.name, b.name);
    });
  }

  function parseEmbeddedDriveFolderHtml(html: string): DriveParsedEntry[] {
    const entries: DriveParsedEntry[] = [];
    const seen = new Set<string>();
    const entryChunks = html.split('<div class="flip-entry"');

    for (let i = 1; i < entryChunks.length; i++) {
      const chunk = entryChunks[i];
      const idMatch = chunk.match(/id="entry-([a-zA-Z0-9_-]{15,120})"/);
      const titleMatch = chunk.match(/<div class="flip-entry-title">([\s\S]*?)<\/div>/);
      if (!idMatch?.[1] || !titleMatch?.[1]) continue;

      const id = idMatch[1];
      if (seen.has(id)) continue;
      seen.add(id);

      const rawName = decodeBasicHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, ''));
      if (!rawName) continue;

      const isFolder =
        chunk.includes(`/drive/folders/${id}`) ||
        chunk.includes('aria-label="Folder"') ||
        chunk.includes('drive-sprite-folder');

      const hasAudioIcon =
        /\/type\/audio\//i.test(chunk) ||
        /alt="Audio"/i.test(chunk) ||
        /\.(m4a|mp3|wav|ogg|aac|webm|opus)$/i.test(rawName);

      // Inside leaf chapter folders, Drive occasionally marks audio files without extension; treat non-folder audio or numeric-named files as audio
      const isLikelyAudioFile =
        !isFolder &&
        (hasAudioIcon ||
          (!chunk.includes('/document/d/') &&
            !chunk.includes('/spreadsheets/d/') &&
            !chunk.includes('/presentation/d/') &&
            !/\.(pdf|jpg|jpeg|png|gif|webp|txt|doc|docx|xls|xlsx|zip)$/i.test(rawName)));

      entries.push({
        id,
        name: rawName,
        isFolder,
        isAudio: isLikelyAudioFile,
      });
    }

    return sortDriveEntries(entries);
  }

  async function fetchPublicDriveFolderEntries(
    folderId: string,
    budget: { remaining: number }
  ): Promise<DriveParsedEntry[]> {
    if (!DRIVE_ID_RE.test(folderId) || budget.remaining <= 0) return [];
    budget.remaining -= 1;

    for (let attempt = 0; attempt < 2; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 14000);
      try {
        const url = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}&_mt_ts=${Date.now()}`;
        const upstream = await fetch(url, {
          method: 'GET',
          redirect: 'follow',
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            'Accept-Language': 'hi-IN,hi;q=0.9,en;q=0.8',
            'Cache-Control': 'no-cache, no-store',
          },
          signal: controller.signal,
        });
        if (!upstream.ok) {
          if (attempt === 0) continue;
          return [];
        }
        const html = await upstream.text();
        const parsed = parseEmbeddedDriveFolderHtml(html);
        if (parsed.length > 0 || attempt === 1) return parsed;
      } catch {
        if (attempt === 1) return [];
      } finally {
        clearTimeout(timer);
      }
    }
    return [];
  }

  function buildEpisodeFromDriveFile(
    file: DriveParsedEntry,
    index: number,
    chapterTitle: string
  ): SyncedAudioEpisode {
    const parsed = parseLeadingOrderAndCleanName(file.name);
    const epNum = parsed.explicitOrder ?? index + 1;
    const knownTitle = KNOWN_EPISODE_TITLES[file.id];
    const isBareNumber = /^\d+$/.test(parsed.cleanName);
    const title = knownTitle
      ? knownTitle
      : isBareNumber
        ? `${chapterTitle} · भाग ${epNum}`
        : parsed.cleanName;

    return {
      id: KNOWN_EPISODE_IDS[file.id] || `drv-ep-${file.id}`,
      episodeNumber: epNum,
      title,
      audioUrl: `https://drive.google.com/uc?export=download&id=${file.id}`,
    };
  }

  const driveSyncCache = new Map<string, { syncedAt: number; subjects: SyncedAudioSubject[] }>();

  app.get('/api/audio-drive-sync', async (req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    try {
      const requestedId = String(req.query.folderId ?? DEFAULT_AUDIO_DRIVE_ROOT_ID).trim();
      if (!DRIVE_ID_RE.test(requestedId)) {
        res.status(400).json({ error: 'Invalid Google Drive folder ID.' });
        return;
      }

      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const cached = driveSyncCache.get(requestedId);
      if (!forceRefresh && cached && Date.now() - cached.syncedAt < 5_000) {
        res.json({
          rootFolderId: requestedId,
          syncedAt: cached.syncedAt,
          subjects: cached.subjects,
        });
        return;
      }

      const budget = { remaining: 60 };
      const rootEntries = await fetchPublicDriveFolderEntries(requestedId, budget);
      const subjectFolders = rootEntries.filter((e) => e.isFolder);
      const rootDirectAudio = rootEntries.filter((e) => !e.isFolder && e.isAudio);

      const subjects: SyncedAudioSubject[] = [];

      for (let sIdx = 0; sIdx < subjectFolders.length; sIdx++) {
        const subjEntry = subjectFolders[sIdx];
        const parsedSubj = parseLeadingOrderAndCleanName(subjEntry.name);
        const normalizedKey = parsedSubj.cleanName.toLowerCase().replace(/\s+/g, ' ').trim();
        const displaySubjName = KNOWN_SUBJECT_DISPLAY_NAMES[normalizedKey] || parsedSubj.cleanName;

        const level2Entries = await fetchPublicDriveFolderEntries(subjEntry.id, budget);
        const chapterFolders = level2Entries.filter((e) => e.isFolder);
        const directAudioFiles = level2Entries.filter((e) => !e.isFolder && e.isAudio);

        const chapters: SyncedAudioChapter[] = [];

        if (chapterFolders.length > 0) {
          const chapterResults = await Promise.all(
            chapterFolders.map(async (chapEntry, cIdx) => {
              const parsedChap = parseLeadingOrderAndCleanName(chapEntry.name);
              const chapNum = parsedChap.explicitOrder ?? cIdx + 1;
              const chapTitle = parsedChap.cleanName;
              const leafEntries = await fetchPublicDriveFolderEntries(chapEntry.id, budget);
              const audioFiles = leafEntries.filter((e) => !e.isFolder && e.isAudio);
              const episodes = audioFiles.map((file, epIdx) =>
                buildEpisodeFromDriveFile(file, epIdx, chapTitle)
              );

              return {
                id: `drv-ch-${chapEntry.id}`,
                chapterNumber: chapNum,
                title: chapTitle,
                episodes,
              };
            })
          );
          chapters.push(...chapterResults);
        }

        if (directAudioFiles.length > 0) {
          const nextNum = chapters.length + 1;
          chapters.push({
            id: `drv-ch-direct-${subjEntry.id}`,
            chapterNumber: nextNum,
            title: displaySubjName,
            episodes: directAudioFiles.map((file, epIdx) =>
              buildEpisodeFromDriveFile(file, epIdx, displaySubjName)
            ),
          });
        }

        chapters.sort((a, b) => a.chapterNumber - b.chapterNumber);

        subjects.push({
          id: `drv-subj-${subjEntry.id}`,
          name: displaySubjName,
          sortOrder: parsedSubj.explicitOrder ?? sIdx + 1,
          isPublic: true,
          chapters,
        });
      }

      if (rootDirectAudio.length > 0) {
        subjects.push({
          id: `drv-subj-root-${requestedId}`,
          name: 'ऑडियो संग्रह',
          sortOrder: subjects.length + 1,
          isPublic: true,
          chapters: [
            {
              id: `drv-ch-root-${requestedId}`,
              chapterNumber: 1,
              title: 'सामान्य ऑडियो',
              episodes: rootDirectAudio.map((file, epIdx) =>
                buildEpisodeFromDriveFile(file, epIdx, 'सामान्य ऑडियो')
              ),
            },
          ],
        });
      }

      subjects.sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));

      const syncedAt = Date.now();
      if (subjects.length > 0) {
        driveSyncCache.set(requestedId, { syncedAt, subjects });
      }

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        rootFolderId: requestedId,
        syncedAt,
        subjects,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Google Drive audio sync failed';
      res.status(502).json({ error: message });
    }
  });

  // Never fall through unmatched /api/* routes to HTML SPA fallback (prevents JSON/script SyntaxError: Unexpected token '<')
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  const STATIC_ASSET_EXT_RE =
    /\.(?:js|mjs|cjs|css|json|map|wasm|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|eot|mp3|m4a|wav|ogg|pdf|apk)$/i;

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const publicDir = path.resolve(__dirname, 'public');
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });

    // Serve a WebSocket-free /@vite/client shim in dev middleware mode so
    // preview proxies without HMR WebSockets never throw "WebSocket closed without opened."
    app.get('/@vite/client', (_req: Request, res: Response) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.send(`
const sheetsMap = new Map();
let lastInsertedStyle;

export function updateStyle(id, content) {
  if (typeof document === 'undefined') return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement('afterend', style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}

export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}

export function createHotContext() {
  const noop = () => {};
  return {
    data: {},
    accept: noop,
    acceptExports: noop,
    dispose: noop,
    prune: noop,
    decline: noop,
    invalidate: noop,
    on: noop,
    off: noop,
    send: noop,
  };
}

export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return \`\${pathname}?\${queryToInject}\${search ? '&' + search.slice(1) : ''}\${hash || ''}\`;
}

export class ErrorOverlay extends HTMLElement {}
`);
    });

    // Block Vite SPA HTML fallback for missing static assets (e.g., stale /assets/*.js,
    // /sw.js, missing /bundles/*.json, or subpath asset misses) so browsers never receive
    // <!DOCTYPE html> for a JS/CSS/JSON request and throw "Unexpected token '<'".
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      const reqPath = req.path || '/';
      if (
        reqPath.startsWith('/@') ||
        reqPath.startsWith('/src/') ||
        reqPath.startsWith('/node_modules/') ||
        reqPath === '/firebase-applet-config.json'
      ) {
        next();
        return;
      }
      if (reqPath.startsWith('/assets/') || STATIC_ASSET_EXT_RE.test(reqPath)) {
        const relPath = reqPath.replace(/^\/+/, '');
        const publicCandidate = path.resolve(publicDir, relPath);
        const rootCandidate = path.resolve(__dirname, relPath);
        const inPublic =
          publicCandidate.startsWith(publicDir + path.sep) &&
          fs.existsSync(publicCandidate) &&
          fs.statSync(publicCandidate).isFile();
        const inRoot =
          rootCandidate.startsWith(__dirname + path.sep) &&
          fs.existsSync(rootCandidate) &&
          fs.statSync(rootCandidate).isFile();
        if (!inPublic && !inRoot) {
          res.status(404).type('text/plain').send('Not Found');
          return;
        }
      }
      next();
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (base === 'index.html' || base === 'sw.js' || base === 'manifest.json') {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('*', (req: Request, res: Response) => {
      const reqPath = req.path || '/';
      // Never serve index.html for missing JS/CSS/JSON/image/asset files
      if (reqPath.startsWith('/assets/') || STATIC_ASSET_EXT_RE.test(reqPath)) {
        res.status(404).type('text/plain').send('Not Found');
        return;
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`Meri Taiyari server running on http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
