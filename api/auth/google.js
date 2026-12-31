// Старт входа через Google OAuth 2.0 (authorization code flow).
const {
  GOOGLE_CLIENT_ID,
  isAuthConfigured,
  randomState,
  stateCookie,
  redirectUri
} = require('../../lib/auth');

module.exports = function handler(req, res) {
  if (!isAuthConfigured()) {
    res.status(503).send('Google sign-in is not configured (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)');
    return;
  }
  const state = randomState();
  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri(req),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
    include_granted_scopes: 'true'
  });
  res.setHeader('Set-Cookie', stateCookie(state, req));
  res.setHeader('Cache-Control', 'no-store');
  res.writeHead(302, { Location: 'https://accounts.google.com/o/oauth2/v2/auth?' + params.toString() });
  res.end();
};
