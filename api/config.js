// Публичная конфигурация сайта: включён ли Google-вход и кто текущий пользователь.
const { isAuthConfigured, getSession } = require('../lib/auth');

module.exports = function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const session = getSession(req);
  res.status(200).json({
    authEnabled: isAuthConfigured(),
    user: session
      ? { email: session.email, name: session.name, picture: session.picture }
      : null
  });
};
