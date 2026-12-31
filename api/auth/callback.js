// Callback Google OAuth: обмениваем code на id_token, проверяем и ставим сессионную cookie.
const {
  GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET,
  STATE_COOKIE,
  isAuthConfigured,
  parseCookies,
  createSessionToken,
  sessionCookie,
  clearStateCookie,
  appOrigin,
  redirectUri
} = require('../../lib/auth');

module.exports = async function handler(req, res) {
  const origin = appOrigin(req);
  const fail = function (why) {
    res.writeHead(302, {
      Location: origin + '/?auth_error=' + encodeURIComponent(why),
      'Set-Cookie': clearStateCookie(req),
      'Cache-Control': 'no-store'
    });
    res.end();
  };

  if (!isAuthConfigured()) return fail('not_configured');

  let url;
  try {
    url = new URL(req.url, origin);
  } catch (e) {
    return fail('url');
  }
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const cookies = parseCookies(req);
  if (!code || !state || !cookies[STATE_COOKIE] || cookies[STATE_COOKIE] !== state) {
    return fail('state');
  }

  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: GOOGLE_CLIENT_ID,
        client_secret: GOOGLE_CLIENT_SECRET,
        redirect_uri: redirectUri(req),
        grant_type: 'authorization_code'
      })
    });
    const tokens = await tokenRes.json();
    if (!tokenRes.ok || !tokens.id_token) return fail('token');

    const parts = String(tokens.id_token).split('.');
    if (parts.length < 2) return fail('id_token');
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    const now = Math.floor(Date.now() / 1000);
    const issOk = payload.iss === 'https://accounts.google.com' || payload.iss === 'accounts.google.com';
    if (payload.aud !== GOOGLE_CLIENT_ID || !issOk || !payload.sub || !payload.exp || payload.exp < now) {
      return fail('verify');
    }

    const token = createSessionToken({
      sub: payload.sub,
      email: payload.email,
      name: payload.name,
      picture: payload.picture
    });
    res.writeHead(302, {
      Location: origin + '/',
      'Set-Cookie': [sessionCookie(token, req), clearStateCookie(req)],
      'Cache-Control': 'no-store'
    });
    res.end();
  } catch (e) {
    return fail('exchange');
  }
};
