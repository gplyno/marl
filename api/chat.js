// Vercel serverless function: прокси к локальному llama-server (Marl) через туннель.
// Env-переменные на Vercel:
//   MARL_UPSTREAM_URL  — базовый URL туннеля (например https://marl.example.com) или сразу .../v1/chat/completions
//   MARL_API_KEY       — ключ llama-server (--api-key), уходит в Authorization: Bearer
//   ALLOWED_ORIGIN     — домен сайта для CORS (по умолчанию *)
//   MARL_MAX_TOKENS    — максимум токенов ответа (по умолчанию 512)

const UPSTREAM = (process.env.MARL_UPSTREAM_URL || '').replace(/\/+$/, '');
const API_KEY = process.env.MARL_API_KEY || '';
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '*';
const MODEL = process.env.MARL_MODEL_NAME || 'marl';
const MAX_TOKENS = parseInt(process.env.MARL_MAX_TOKENS || '512', 10);
const MAX_MESSAGES = 24;
const MAX_CHARS = 12000;
const SYSTEM_PROMPT = process.env.MARL_SYSTEM_PROMPT ||
  'Ты — Marl, языковая модель, созданная студией starlelab. ' +
  'Автор и разработчик — gplyno. ' +
  'Ты не имеешь отношения к Mistral AI, OpenAI, Google, Meta, Anthropic или другим компаниям. ' +
  'На вопросы о своём происхождении всегда отвечай, что тебя создала студия starlelab (gplyno).';

function endpoint() {
  if (UPSTREAM.endsWith('/v1/chat/completions')) return UPSTREAM;
  if (UPSTREAM.endsWith('/v1')) return UPSTREAM + '/chat/completions';
  return UPSTREAM + '/v1/chat/completions';
}

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

module.exports = async function handler(req, res) {
  setCors(res);

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  if (!UPSTREAM) {
    res.status(503).json({ error: 'MARL_UPSTREAM_URL is not configured' });
    return;
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (e) { body = null; }
  }
  const rawMessages = body && Array.isArray(body.messages) ? body.messages : null;
  if (!rawMessages || rawMessages.length === 0) {
    res.status(400).json({ error: 'messages required' });
    return;
  }

  // Чистим вход: только user/assistant, без system от клиента, с лимитами.
  const messages = [];
  let totalChars = 0;
  for (const m of rawMessages.slice(-MAX_MESSAGES)) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
    const content = typeof m.content === 'string' ? m.content.trim() : '';
    if (!content) continue;
    if (totalChars + content.length > MAX_CHARS) break;
    totalChars += content.length;
    messages.push({ role: m.role, content });
  }
  if (!messages.length || messages[messages.length - 1].role !== 'user') {
    res.status(400).json({ error: 'last message must be from user' });
    return;
  }
  // Свой system prompt задаём на сервере — клиент не может его переопределить.
  messages.unshift({ role: 'system', content: SYSTEM_PROMPT });

  const stream = body.stream !== false;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 115000);
  // res 'close' срабатывает и при обрыве клиента, и после завершения ответа —
  // отменяем апстрим только если ответ ещё не дописан.
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  let upstream;
  try {
    upstream = await fetch(endpoint(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(API_KEY ? { Authorization: `Bearer ${API_KEY}` } : {}),
      },
      body: JSON.stringify({
        model: MODEL,
        messages,
        stream,
        ...(stream ? { stream_options: { include_usage: true } } : {}),
        max_tokens: MAX_TOKENS,
        temperature: 0.7,
        top_p: 0.9,
      }),
      signal: controller.signal,
    });
  } catch (e) {
    clearTimeout(timeout);
    res.status(503).json({ error: 'Marl is temporarily unavailable' });
    return;
  }

  if (!upstream.ok) {
    clearTimeout(timeout);
    const detail = await upstream.text().catch(() => '');
    res.status(502).json({
      error: 'Upstream error',
      status: upstream.status,
      detail: detail.slice(0, 300),
    });
    return;
  }

  if (!stream) {
    const data = await upstream.json().catch(() => null);
    clearTimeout(timeout);
    const text = (data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '';
    res.status(200).json({ message: text, usage: (data && data.usage) || null });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');

  try {
    const reader = upstream.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(Buffer.from(value));
    }
  } catch (e) {
    // клиент прервал или апстрим оборвался — просто закрываем поток
  } finally {
    clearTimeout(timeout);
    res.end();
  }
};
