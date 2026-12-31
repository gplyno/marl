// Выход: очищаем сессионную cookie.
const { clearSessionCookie } = require('../../lib/auth');

module.exports = function handler(req, res) {
  if (req.method !== 'POST' && req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  res.setHeader('Set-Cookie', clearSessionCookie(req));
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET') {
    res.writeHead(302, { Location: '/' });
    res.end();
    return;
  }
  res.status(200).json({ ok: true });
};
