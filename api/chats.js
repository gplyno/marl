// Хранилище чатов пользователя в приватном Vercel Blob.
// Авторизация — сессионная cookie, выставленная после входа через Google.
const { put, get } = require('@vercel/blob');
const { getSession } = require('../lib/auth');

const MAX_CHATS = 200;
const MAX_MESSAGES_PER_CHAT = 300;
const MAX_MESSAGE_CHARS = 20000;
const MAX_TOTAL_BYTES = 1800000; // ~1.8 МБ JSON на пользователя

function clampInt(v, def, min, max) {
  const n = Number(v);
  if (!isFinite(n)) return def;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function sanitizeChats(input) {
  const out = [];
  if (!Array.isArray(input)) return out;
  for (const c of input.slice(0, MAX_CHATS)) {
    if (!c || typeof c !== 'object') continue;
    const id = String(c.id || '').slice(0, 64);
    if (!id) continue;
    const messages = [];
    const rawMsgs = Array.isArray(c.messages) ? c.messages : [];
    for (const m of rawMsgs.slice(-MAX_MESSAGES_PER_CHAT)) {
      if (!m || (m.role !== 'user' && m.role !== 'ai')) continue;
      const text = typeof m.text === 'string' ? m.text.slice(0, MAX_MESSAGE_CHARS) : '';
      const files = Array.isArray(m.files)
        ? m.files.slice(0, 20).map(function (f) { return String(f).slice(0, 160); })
        : [];
      if (!text && files.length === 0) continue;
      const msg = {
        role: m.role,
        text,
        files,
        time: clampInt(m.time, 0, 0, Number.MAX_SAFE_INTEGER)
      };
      if (m.error) msg.error = String(m.error).slice(0, 32);
      messages.push(msg);
    }
    const createdAt = clampInt(c.createdAt, Date.now(), 0, Number.MAX_SAFE_INTEGER);
    out.push({
      id,
      title: String(c.title || '').slice(0, 120),
      messages,
      contextUsed: typeof c.contextUsed === 'number' && isFinite(c.contextUsed)
        ? Math.max(0, Math.min(1000000, Math.round(c.contextUsed)))
        : null,
      createdAt,
      updatedAt: clampInt(c.updatedAt, createdAt, 0, Number.MAX_SAFE_INTEGER)
    });
  }
  return out;
}

function blobPath(sub) {
  return 'chats/' + String(sub).replace(/[^a-zA-Z0-9_-]/g, '') + '.json';
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const session = getSession(req);
  if (!session) {
    res.status(401).json({ error: 'unauthorized' });
    return;
  }
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    res.status(503).json({ error: 'storage_not_configured' });
    return;
  }

  const pathname = blobPath(session.sub);

  if (req.method === 'GET') {
    try {
      const result = await get(pathname, { access: 'private', useCache: false });
      if (!result || !result.stream) {
        res.status(200).json({ chats: [] });
        return;
      }
      const text = await new Response(result.stream).text();
      let data = null;
      try { data = JSON.parse(text); } catch (e) {}
      const chats = data && Array.isArray(data.chats) ? sanitizeChats(data.chats) : [];
      res.status(200).json({ chats });
    } catch (e) {
      const status = e && (e.statusCode || e.status);
      if (status === 404) {
        res.status(200).json({ chats: [] });
        return;
      }
      res.status(500).json({ error: 'storage_error' });
    }
    return;
  }

  // POST — сохранить чаты пользователя.
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (e) { body = null; }
  }
  if (!body || !Array.isArray(body.chats)) {
    res.status(400).json({ error: 'chats required' });
    return;
  }
  const chats = sanitizeChats(body.chats);
  const json = JSON.stringify({ chats, updatedAt: Date.now() });
  if (Buffer.byteLength(json, 'utf8') > MAX_TOTAL_BYTES) {
    res.status(413).json({ error: 'too_large' });
    return;
  }
  try {
    await put(pathname, json, {
      access: 'private',
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: 'application/json'
    });
    res.status(200).json({ ok: true, count: chats.length });
  } catch (e) {
    res.status(500).json({ error: 'storage_error' });
  }
};
