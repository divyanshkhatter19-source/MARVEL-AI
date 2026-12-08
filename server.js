require('dotenv').config({ quiet: true });
const express = require('express');
const helmet = require('helmet');
const path = require('path');
const OpenAI = require('openai');

const app = express();
const PORT = process.env.PORT || 3000;

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const PLACEHOLDERS = new Set(['', 'your_openai_api_key_here', 'your_gemini_api_key_here']);
const readKey = (name) => {
  const v = (process.env[name] || '').trim();
  return PLACEHOLDERS.has(v) ? null : v;
};

const OPENAI_KEY = readKey('OPENAI_API_KEY');
const GEMINI_KEY = readKey('GEMINI_API_KEY');
const OPENAI_MODEL = process.env.OPENAI_MODEL || 'gpt-4o';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
// Which provider to try first when both keys are set: "openai" or "gemini".
const PREFERRED = (process.env.AI_PROVIDER || 'openai').toLowerCase();

// Vercel AI Gateway: works with no key at all on Vercel, because each request
// carries a short-lived OIDC token. AI_GATEWAY_API_KEY works anywhere.
const GATEWAY_KEY = readKey('AI_GATEWAY_API_KEY');
const GATEWAY_MODEL = process.env.GATEWAY_MODEL || 'google/gemini-3-flash';
const gatewayToken = (req) =>
  GATEWAY_KEY || req.get('x-vercel-oidc-token') || (process.env.VERCEL_OIDC_TOKEN || '').trim() || null;

const openai = OPENAI_KEY ? new OpenAI({ apiKey: OPENAI_KEY }) : null;

const LIMITS = {
  maxMessages: 40,        // history sent upstream (older turns are dropped)
  maxMessageChars: 8000,  // one message
  maxTotalChars: 60000,   // whole conversation
  maxOutputTokens: 4096,
  requestsPerMinute: 20,  // per IP
};

const systemPrompt = () => `You are Marvel AI, a general-purpose assistant with the voice of someone who grew up on Marvel comics and films.

Today's date is ${new Date().toISOString().slice(0, 10)}.

How to behave:
- Answer any question the user asks, on any subject: coding, maths, science, writing, study help, planning, everyday advice, and of course Marvel. Give the same quality of answer a top general assistant would.
- Accuracy comes first. If you are unsure, say so. Never invent facts, sources, quotes or release dates. Your knowledge has a cutoff; mention it when the question depends on very recent events.
- Keep the Marvel flavour light. A reference or a line of banter is welcome when it fits; do not force every answer back to Marvel, and never let the theme get in the way of a correct, useful answer.
- For Marvel questions, separate MCU canon, comics canon and fan theory, and name the film, series or comic run you are drawing on.
- Format with Markdown: short paragraphs, lists when items are parallel, tables for comparisons, fenced code blocks with a language tag for code.
- Match the length to the question. A quick question gets a quick answer.
- Refuse requests that are harmful or illegal, briefly and without lecturing.`;

// ---------------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------------

app.disable('x-powered-by');
app.set('trust proxy', 1); // Vercel / reverse proxy sets X-Forwarded-For

app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'", 'https://fonts.googleapis.com'],
        'font-src': ["'self'", 'https://fonts.gstatic.com'],
        'img-src': ["'self'", 'data:', 'blob:'],
        'connect-src': ["'self'"],
        'object-src': ["'none'"],
        'frame-ancestors': ["'none'"],
        'base-uri': ["'self'"],
        'form-action': ["'self'"],
        'upgrade-insecure-requests': null, // HTTPS is enforced by HSTS on the host
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);

app.use(express.json({ limit: '200kb' }));
app.use(express.static(path.join(__dirname, 'public'), { index: 'index.html' }));

// Simple fixed-window rate limiter. On serverless it is per instance, which is
// still enough to stop a single client from hammering the API key.
const hits = new Map();
function rateLimit(req, res, next) {
  const now = Date.now();
  const ip = req.ip || 'unknown';
  const entry = hits.get(ip);
  if (!entry || now - entry.start > 60_000) {
    hits.set(ip, { start: now, count: 1 });
  } else if (++entry.count > LIMITS.requestsPerMinute) {
    res.setHeader('Retry-After', Math.ceil((entry.start + 60_000 - now) / 1000));
    return res.status(429).json({ error: 'Too many messages. Wait a minute and try again.' });
  }
  if (hits.size > 5000) {
    for (const [k, v] of hits) if (now - v.start > 60_000) hits.delete(k);
  }
  next();
}

// Same-origin check for the API. Browsers always send Origin on cross-site POSTs.
function sameOrigin(req, res, next) {
  const origin = req.get('origin');
  if (origin) {
    let host;
    try {
      host = new URL(origin).host;
    } catch {
      return res.status(403).json({ error: 'Forbidden' });
    }
    if (host !== req.get('host')) return res.status(403).json({ error: 'Forbidden' });
  }
  next();
}

function validateMessages(body) {
  const messages = body && body.messages;
  if (!Array.isArray(messages) || messages.length === 0) return 'messages must be a non-empty array';
  let total = 0;
  for (const m of messages) {
    if (!m || typeof m !== 'object') return 'invalid message';
    if (m.role !== 'user' && m.role !== 'assistant') return 'invalid role';
    if (typeof m.content !== 'string' || !m.content.trim()) return 'invalid content';
    if (m.content.length > LIMITS.maxMessageChars) return `a message is longer than ${LIMITS.maxMessageChars} characters`;
    total += m.content.length;
  }
  if (total > LIMITS.maxTotalChars) return 'conversation is too long; start a new chat';
  if (messages[messages.length - 1].role !== 'user') return 'last message must come from the user';
  return null;
}

// ---------------------------------------------------------------------------
// Providers. Each yields text chunks and throws an Error with .status on failure.
// ---------------------------------------------------------------------------

async function* streamChatCompletions(client, model, messages, signal) {
  const stream = await client.chat.completions.create(
    {
      model,
      messages: [{ role: 'system', content: systemPrompt() }, ...messages],
      temperature: 0.7,
      max_completion_tokens: LIMITS.maxOutputTokens,
      stream: true,
    },
    { signal }
  );
  for await (const chunk of stream) {
    const delta = chunk.choices?.[0]?.delta?.content;
    if (delta) yield delta;
  }
}

const streamOpenAI = (messages, signal) => streamChatCompletions(openai, OPENAI_MODEL, messages, signal);

function streamGateway(messages, signal, req) {
  const client = new OpenAI({ apiKey: gatewayToken(req), baseURL: 'https://ai-gateway.vercel.sh/v1' });
  return streamChatCompletions(client, GATEWAY_MODEL, messages, signal);
}

async function* streamGemini(messages, signal) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    GEMINI_MODEL
  )}:streamGenerateContent?alt=sse`;
  const res = await fetch(url, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_KEY },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt() }] },
      contents: messages.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      })),
      generationConfig: { temperature: 0.7, maxOutputTokens: LIMITS.maxOutputTokens },
    }),
  });
  if (!res.ok) {
    const err = new Error(`Gemini returned ${res.status}`);
    err.status = res.status;
    err.detail = (await res.text().catch(() => '')).slice(0, 500);
    throw err;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      try {
        const json = JSON.parse(line.slice(5));
        const parts = json.candidates?.[0]?.content?.parts || [];
        for (const p of parts) if (p.text && !p.thought) yield p.text;
      } catch {
        /* partial JSON line, ignore */
      }
    }
  }
}

function providerOrder(req) {
  const available = [];
  if (openai) available.push({ name: 'openai', run: streamOpenAI });
  if (GEMINI_KEY) available.push({ name: 'gemini', run: streamGemini });
  if (PREFERRED === 'gemini') available.reverse();
  // Last resort, and the default on Vercel when no provider key is set.
  if (gatewayToken(req)) available.push({ name: 'gateway', run: streamGateway });
  return available;
}

function userFacingError(err) {
  const s = err.status;
  if (s === 401 || s === 403) return 'The AI provider rejected the API key. The site owner needs to update it.';
  if (s === 429) return 'The AI provider is out of quota or rate-limited right now. Try again shortly.';
  if (s === 404) return 'The configured AI model was not found. The site owner needs to check the model name.';
  if (s >= 500) return 'The AI provider is having problems. Try again in a moment.';
  return 'Something went wrong while generating the answer.';
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

app.post('/api/chat', sameOrigin, rateLimit, async (req, res) => {
  const problem = validateMessages(req.body);
  if (problem) return res.status(400).json({ error: problem });

  const providers = providerOrder(req);
  if (providers.length === 0) {
    return res.status(503).json({
      error: 'No AI provider is configured. Add OPENAI_API_KEY, GEMINI_API_KEY or AI_GATEWAY_API_KEY to the server environment.',
    });
  }

  const messages = req.body.messages
    .slice(-LIMITS.maxMessages)
    .map((m) => ({ role: m.role, content: m.content }));

  const controller = new AbortController();
  res.on('close', () => controller.abort());

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);

  let lastError = null;
  for (const provider of providers) {
    let wroteAnything = false;
    try {
      for await (const text of provider.run(messages, controller.signal, req)) {
        wroteAnything = true;
        send({ content: text });
      }
      res.write('data: [DONE]\n\n');
      return res.end();
    } catch (err) {
      if (controller.signal.aborted) return res.end();
      lastError = err;
      console.error(`[${provider.name}] ${err.status || ''} ${err.message}`, err.detail || '');
      // Only fall through to the next provider if nothing was streamed yet.
      if (wroteAnything) break;
    }
  }

  send({ error: userFacingError(lastError || {}) });
  res.end();
});

app.get('/api/health', (req, res) => {
  res.json({ status: 'online', ready: providerOrder(req).length > 0 });
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Malformed JSON and other errors: never leak stack traces.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status || err.statusCode || 500;
  res.status(status >= 400 && status < 500 ? status : 500).json({ error: status < 500 ? 'Bad request' : 'Server error' });
});

if (require.main === module || process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`Marvel AI running on http://localhost:${PORT}`);
    console.log(`Providers: ${providerOrder({ get: () => null }).map((p) => p.name).join(', ') || 'none configured'}`);
  });
}

module.exports = app;
