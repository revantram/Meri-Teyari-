import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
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
  note: string;
}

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
    const note = String(obj.note ?? '').trim();

    if (
      question.length >= 8 &&
      uniqueOpts.length === 4 &&
      Number.isInteger(correctIndex) &&
      correctIndex >= 0 &&
      correctIndex <= 3 &&
      !seenQuestions.has(question)
    ) {
      seenQuestions.add(question);
      results.push({
        question,
        options: uniqueOpts,
        correct_index: correctIndex,
        note: note || `सही उत्तर: ${uniqueOpts[correctIndex]}`,
      });
    }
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
              'आप राजस्थान लोक सेवा आयोग (RPSC), राजस्थान कर्मचारी चयन बोर्ड (RSSB) तथा पशुधन सहायक (LSA) परीक्षा के वरिष्ठ पेपर सेटर हैं। दी गई हिंदी/अंग्रेजी अध्ययन सामग्री से शुद्ध हिंदी (देवनागरी) में उच्च-स्तरीय, एग्जामिनर-ग्रेड MCQ प्रश्न तैयार करें। नियम: (1) प्रत्येक प्रश्न 1-2 पंक्ति का स्पष्ट, प्रत्यक्ष और तथ्यात्मक हो। (2) प्रत्येक प्रश्न के ठीक 4 सजातीय (Homogeneous), सटीक व भ्रमित करने वाले विकल्प हों—कोई दोहराव या "उपरोक्त सभी" जैसे कमजोर विकल्प न हों। (3) सही विकल्प का 0-आधारित इंडेक्स (0 से 3) सटीक दें। (4) प्रत्येक प्रश्न के लिए 1-2 पंक्ति की सटीक परीक्षा-उपयोगी व्याख्या (note) लिखें। केवल दिए गए JSON स्कीमा के अनुसार उत्तर दें।',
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

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Meri Taiyari server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
