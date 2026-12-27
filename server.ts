import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { GoogleGenAI } from '@google/genai';

const PORT = 3000;
const MAX_RETRIES = 3;

const ALLOWED_MODELS = new Set([
  'gemini-helium',
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 50 * 1024 * 1024, // 50 MB PDF max
    fieldSize: 5 * 1024 * 1024, // 5 MB prompt text max
  },
});

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('MISSING_API_KEY');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      retryOptions: { attempts: 1 },
    },
  });
}

function getErrorStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const e = err as Record<string, unknown>;
  if (typeof e.status === 'number') return e.status;
  if (typeof e.statusCode === 'number') return e.statusCode;
  if (typeof e.code === 'number') return e.code;
  if (e.error && typeof e.error === 'object') {
    const inner = e.error as Record<string, unknown>;
    if (typeof inner.code === 'number') return inner.code;
    if (typeof inner.status === 'number') return inner.status;
  }
  return undefined;
}

function getErrorMessage(err: unknown): string {
  if (!err) return 'خطای ناشناخته';

  const status = getErrorStatus(err);
  let base = '';
  let causeDetail = '';

  if (err instanceof Error) {
    base = err.message || err.name;
    const cause = (err as Error & { cause?: unknown }).cause;
    if (cause && typeof cause === 'object') {
      const c = cause as Record<string, unknown>;
      const parts: string[] = [];
      if (typeof c.code === 'string' && c.code) parts.push(c.code);
      if (typeof c.message === 'string' && c.message && c.message !== base) parts.push(c.message);
      if (parts.length > 0) causeDetail = parts.join(' - ');
    } else if (typeof cause === 'string' && cause) {
      causeDetail = cause;
    }
  } else if (typeof err === 'string') {
    base = err;
  } else {
    try {
      base = JSON.stringify(err);
    } catch {
      base = String(err);
    }
  }

  const parts: string[] = [];
  if (status !== undefined && !base.includes(String(status))) {
    parts.push(`[HTTP ${status}]`);
  }
  parts.push(base);
  if (causeDetail) {
    parts.push(`(علت: ${causeDetail})`);
  }
  return parts.join(' ');
}

function isRetryableError(err: unknown): boolean {
  const status = getErrorStatus(err);
  if (
    status === 429 ||
    status === 408 ||
    (status !== undefined && status >= 500 && status < 600)
  ) {
    return true;
  }
  const msg = getErrorMessage(err).toUpperCase();
  return (
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('RATE_LIMIT') ||
    msg.includes('RATE LIMIT') ||
    msg.includes('QUOTA') ||
    msg.includes('OVERLOADED') ||
    msg.includes('TOO MANY REQUESTS') ||
    msg.includes('TOO_MANY_REQUESTS') ||
    msg.includes('TRY AGAIN') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('INTERNAL') ||
    msg.includes('DEADLINE_EXCEEDED') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('EAI_AGAIN') ||
    msg.includes('FETCH FAILED') ||
    msg.includes('SOCKET') ||
    msg.includes(' 429') ||
    msg.includes(' 500') ||
    msg.includes(' 502') ||
    msg.includes(' 503') ||
    msg.includes(' 504')
  );
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('ABORTED'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('ABORTED'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function extractRetryDelayMs(err: unknown, attempt: number): number {
  if (err && typeof err === 'object') {
    const e = err as Record<string, unknown>;
    const headers = e.headers as Record<string, unknown> | undefined;
    const retryAfter = headers?.['retry-after'] ?? headers?.['Retry-After'];
    if (retryAfter !== undefined) {
      const secs = Number(retryAfter);
      if (Number.isFinite(secs) && secs > 0 && secs <= 90) {
        return Math.ceil(secs * 1000);
      }
    }
  }

  // Parse common Gemini retry hints like "Please retry in 24.5s" or "retryDelay": "30s"
  const msg = getErrorMessage(err);
  const match = msg.match(/retry\s+(?:in|after)\s+(\d+(?:\.\d+)?)\s*s/i) ??
    msg.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
  if (match) {
    const secs = parseFloat(match[1]);
    if (Number.isFinite(secs) && secs > 0 && secs <= 90) {
      return Math.ceil(secs * 1000) + 1000;
    }
  }

  // Smarter exponential backoff for Gemini RPM/TPM limits: 5s, 15s, 30s
  const schedule = [5000, 15000, 30000];
  return schedule[Math.min(attempt, schedule.length - 1)];
}

function extractTextFromSteps(steps: unknown): string {
  if (!Array.isArray(steps)) return '';
  const chunks: string[] = [];
  for (const step of steps) {
    if (!step || typeof step !== 'object') continue;
    const s = step as Record<string, unknown>;
    if (s.type === 'model_output') {
      if (typeof s.text === 'string' && s.text.length > 0) {
        chunks.push(s.text);
      } else if (Array.isArray(s.content)) {
        for (const c of s.content) {
          if (c && typeof c === 'object') {
            const block = c as Record<string, unknown>;
            if (block.type === 'text' && typeof block.text === 'string' && block.text.length > 0) {
              chunks.push(block.text);
            }
          }
        }
      }
    }
  }
  return chunks.join('');
}

function extractUsageSummary(obj: unknown): Record<string, number> | null {
  if (!obj || typeof obj !== 'object') return null;
  const u = obj as Record<string, unknown>;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(u)) {
    if (typeof v === 'number' && Number.isFinite(v)) {
      out[k] = v;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

function extractFinishReason(interaction: unknown): string | undefined {
  if (!interaction || typeof interaction !== 'object') return undefined;
  const obj = interaction as Record<string, unknown>;

  const directCandidates = [
    obj.finish_reason,
    obj.finishReason,
    obj.stop_reason,
    obj.stopReason,
    obj.block_reason,
    obj.blockReason,
  ];
  for (const val of directCandidates) {
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }

  if (obj.incomplete_details && typeof obj.incomplete_details === 'object') {
    const details = obj.incomplete_details as Record<string, unknown>;
    if (typeof details.reason === 'string' && details.reason.trim().length > 0) {
      return details.reason.trim();
    }
  }

  if (obj.error && typeof obj.error === 'object') {
    const errObj = obj.error as Record<string, unknown>;
    if (typeof errObj.code === 'string' && errObj.code.trim().length > 0) {
      return errObj.code.trim();
    }
    if (typeof errObj.status === 'string' && errObj.status.trim().length > 0) {
      return errObj.status.trim();
    }
    if (typeof errObj.message === 'string' && errObj.message.trim().length > 0) {
      return errObj.message.trim();
    }
  }

  if (typeof obj.status === 'string') {
    const s = obj.status.toLowerCase();
    if (s === 'incomplete') return 'MAX_TOKENS';
    if (s === 'budget_exceeded') return 'BUDGET_EXCEEDED';
    if (s === 'requires_action') return 'REQUIRES_ACTION';
    if (s === 'failed' || s === 'cancelled' || s === 'canceled') return s.toUpperCase();
  }

  return undefined;
}

function sendSse(res: express.Response, payload: Record<string, unknown>): void {
  if (res.writableEnded || res.destroyed) return;
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function handlePdfUpload(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  upload.single('pdf')(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'حجم فایل PDF بیشتر از حد مجاز (۵۰ مگابایت) است.' });
        return;
      }
      if (err.code === 'LIMIT_FIELD_VALUE') {
        res.status(413).json({ error: 'حجم فایل پرامپت بیشتر از حد مجاز (۵ مگابایت) است.' });
        return;
      }
      res.status(400).json({ error: `خطا در دریافت فایل: ${err.message}` });
      return;
    }
    res.status(400).json({ error: getErrorMessage(err) });
  });
}

async function startServer() {
  const app = express();

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/generate', handlePdfUpload, async (req, res) => {
    req.setTimeout(0);
    res.setTimeout(0);

    const pdfFile = req.file;
    const rawPrompt = typeof req.body?.promptText === 'string' ? req.body.promptText : '';
    const requestedModel = typeof req.body?.model === 'string' ? req.body.model.trim() : 'gemini-helium';
    const errorFeedback = typeof req.body?.errorFeedback === 'string' ? req.body.errorFeedback : '';

    if (!pdfFile || pdfFile.buffer.length === 0) {
      res.status(400).json({ error: 'فایل PDF ارسال نشده یا خالی است.' });
      return;
    }

    const ext = path.extname(pdfFile.originalname).toLowerCase();
    const isPdf = pdfFile.mimetype === 'application/pdf' || ext === '.pdf';
    if (!isPdf) {
      res.status(400).json({ error: 'فقط فایل‌های PDF مجاز هستند.' });
      return;
    }

    if (rawPrompt.length === 0) {
      res.status(400).json({ error: 'محتوای فایل پرامپت خالی است.' });
      return;
    }

    if (!ALLOWED_MODELS.has(requestedModel)) {
      res.status(400).json({ error: 'مدل انتخاب‌شده معتبر نیست.' });
      return;
    }

    let ai: GoogleGenAI;
    try {
      ai = getAiClient();
    } catch {
      res.status(500).json({
        error: 'کلید Gemini API در تنظیمات برنامه (Settings > Secrets) پیدا نشد.',
      });
      return;
    }

    // Set up SSE headers (omit forbidden HTTP/2 "Connection: keep-alive" header)
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    const onClientClose = () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    };
    res.on('close', onClientClose);

    const heartbeat = setInterval(() => {
      sendSse(res, { type: 'ping' });
    }, 8000);

    const pdfBase64 = pdfFile.buffer.toString('base64');

    // Send the PDF inline and the prompt file content EXACTLY as-is.
    // On "run again with these errors", append the failed checks block after the untouched prompt.
    const inputBlocks: Array<
      | { type: 'document'; mime_type: string; data: string }
      | { type: 'text'; text: string }
    > = [
      {
        type: 'document',
        mime_type: 'application/pdf',
        data: pdfBase64,
      },
      {
        type: 'text',
        text: rawPrompt,
      },
    ];

    if (errorFeedback.length > 0) {
      inputBlocks.push({
        type: 'text',
        text: errorFeedback,
      });
    }

    try {
      for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
        if (abortController.signal.aborted) break;

        let emittedAnyText = false;
        let finishReason: string | undefined;
        let finalStatus: string | undefined;
        let lastUsage: Record<string, number> | null = null;
        let eventCount = 0;
        let totalTextChars = 0;

        try {
          const stream = await ai.interactions.create(
            {
              model: requestedModel,
              input: inputBlocks,
              response_format: {
                type: 'text',
                mime_type: 'application/json',
              },
              generation_config: {
                thinking_level: 'high',
              },
              store: false,
              stream: true,
            },
            {
              signal: abortController.signal,
              retries: { strategy: 'none' },
            }
          );

          for await (const rawEvent of stream) {
            if (abortController.signal.aborted) break;

            eventCount += 1;
            const rawObj = rawEvent as unknown as Record<string, unknown>;
            // Unwrap optional { data: event } envelope defensively
            const ev =
              typeof rawObj.event_type === 'string'
                ? rawObj
                : rawObj.data && typeof rawObj.data === 'object'
                ? (rawObj.data as Record<string, unknown>)
                : rawObj;
            const eventType = typeof ev.event_type === 'string' ? ev.event_type : '';

            if (eventType === 'step.delta') {
              const delta = ev.delta as Record<string, unknown> | undefined;
              const meta = ev.metadata as Record<string, unknown> | undefined;
              const metaUsage = extractUsageSummary(meta?.total_usage);
              if (metaUsage) lastUsage = metaUsage;

              if (delta?.type === 'text' && typeof delta.text === 'string' && delta.text.length > 0) {
                emittedAnyText = true;
                totalTextChars += delta.text.length;
                sendSse(res, { type: 'delta', text: delta.text });
              } else if (delta?.type === 'thought' || delta?.type === 'thought_summary') {
                sendSse(res, { type: 'thinking' });
              }
            } else if (eventType === 'step.start') {
              const step = ev.step as Record<string, unknown> | undefined;
              if (step?.type === 'thought') {
                sendSse(res, { type: 'thinking' });
              } else if (step?.type === 'model_output') {
                const startText = extractTextFromSteps([step]);
                if (startText.length > 0) {
                  emittedAnyText = true;
                  totalTextChars += startText.length;
                  sendSse(res, { type: 'delta', text: startText });
                }
              }
            } else if (eventType === 'step.stop') {
              const usage = extractUsageSummary(ev.usage) ?? extractUsageSummary(ev.step_usage);
              if (usage) lastUsage = usage;
            } else if (eventType === 'interaction.completed') {
              const interaction = ev.interaction as Record<string, unknown> | undefined;
              const statusStr = typeof interaction?.status === 'string' ? interaction.status : undefined;
              const usage = extractUsageSummary(interaction?.usage);
              if (usage) lastUsage = usage;

              // Ignore intermediate continuation hops so automatic_continuation finishes
              if (statusStr === 'requires_continuation') {
                sendSse(res, { type: 'thinking' });
                continue;
              }

              if (statusStr) finalStatus = statusStr;
              const extractedReason = extractFinishReason(interaction);
              if (extractedReason) finishReason = extractedReason;

              // Fallback: if no text deltas arrived, extract any text from completed interaction
              if (!emittedAnyText && interaction) {
                const fallbackText =
                  typeof interaction.output_text === 'string' && interaction.output_text.length > 0
                    ? interaction.output_text
                    : extractTextFromSteps(interaction.steps);
                if (fallbackText.length > 0) {
                  emittedAnyText = true;
                  totalTextChars += fallbackText.length;
                  sendSse(res, { type: 'delta', text: fallbackText });
                }
              }
            } else if (eventType === 'error' || ev.error) {
              const errInfo = ev.error ?? ev;
              const extracted = extractFinishReason({ error: errInfo });
              if (extracted) finishReason = extracted;
              throw new Error(getErrorMessage(errInfo));
            }
          }

          if (abortController.signal.aborted) {
            console.log(
              `[generate] aborted model=${requestedModel} pdfBytes=${pdfFile.buffer.length} events=${eventCount} chars=${totalTextChars}`
            );
            break;
          }

          console.log(
            `[generate] done model=${requestedModel} pdfBytes=${pdfFile.buffer.length} events=${eventCount} chars=${totalTextChars} status=${finalStatus ?? 'unknown'} finishReason=${finishReason ?? 'none'} usage=${lastUsage ? JSON.stringify(lastUsage) : 'none'}`
          );

          sendSse(res, {
            type: 'done',
            status: finalStatus ?? 'completed',
            finishReason: finishReason ?? null,
            usage: lastUsage,
            eventCount,
          });
          return;
        } catch (err) {
          if (abortController.signal.aborted || getErrorMessage(err) === 'ABORTED') {
            break;
          }

          const status = getErrorStatus(err);
          const rawMsg = getErrorMessage(err);
          const canRetry = !emittedAnyText && attempt < MAX_RETRIES && isRetryableError(err);
          if (canRetry) {
            const delayMs = extractRetryDelayMs(err, attempt);
            console.warn(
              `[generate] retry ${attempt + 1}/${MAX_RETRIES} model=${requestedModel} status=${status ?? 'none'} delayMs=${delayMs} err=${rawMsg}`
            );
            sendSse(res, {
              type: 'retry',
              attempt: attempt + 1,
              maxRetries: MAX_RETRIES,
              delayMs,
              status: status ?? null,
              message: rawMsg,
            });
            try {
              await sleepWithAbort(delayMs, abortController.signal);
              continue;
            } catch {
              break;
            }
          }

          console.error(
            `[generate] error model=${requestedModel} attempt=${attempt + 1} status=${status ?? 'none'} finishReason=${finishReason ?? 'none'} partial=${emittedAnyText} msg=${rawMsg}`
          );
          sendSse(res, {
            type: 'error',
            status: status ?? null,
            message: rawMsg,
            finishReason: finishReason ?? null,
            partial: emittedAnyText,
            attempts: attempt + 1,
          });
          return;
        }
      }
    } finally {
      clearInterval(heartbeat);
      res.off('close', onClientClose);
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
  // Disable Node's default request/headers timeouts for long multi-page PDF calls
  server.timeout = 0;
  server.headersTimeout = 0;
  server.keepAliveTimeout = 120000;
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
