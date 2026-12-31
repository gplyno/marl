// Общие helpers для Google OAuth и сессионных cookie (HMAC-SHA256).
const crypto = require('crypto');

const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';
const SESSION_SECRET = process.env.MARL_SESSION_SECRET || GOOGLE_CLIENT_SECRET || process.env.MARL_API_KEY || '';

const SESSION_COOKIE = 'marl_session';
const STATE_COOKIE = 'marl_oauth_state';
const SESSION_TTL = 30 * 24 * 60 * 60; // 30 дней
const STATE_TTL = 600; // 10 минут

function isAuthConfigured() {
  return !!(GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET && SESSION_SECRET);
}

function parseCookies(req) {
  const header = (req && req.headers && req.headers.cookie) || '';
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    const k = part.slice(0, i).trim();
    if (!k) continue;
    const v = part.slice(i + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch (e) {
      out[k] = v;
    }
  }
  return out;
}

function sign(payloadB64) {
  return crypto.createHmac('sha256', SESSION_SECRET).update(payloadB64).digest('base64url');
}

function createSessionToken(user) {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    sub: String(user.sub),
    email: String(user.email || ''),
    name: String(user.name || ''),
    picture: String(user.picture || ''),
    iat: now,
    exp: now + SESSION_TTL
  };
  const b64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return b64 + '.' + sign(b64);
}

function verifySessionToken(token) {
  if (!token || typeof token !== 'string' || !SESSION_SECRET) return null;
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;
  const b64 = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = sign(b64);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
    if (!payload || !payload.sub || !payload.exp) return null;
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch (e) {
    return null;
  }
}

function getSession(req) {
  const cookies = parseCookies(req);
  return verifySessionToken(cookies[SESSION_COOKIE]);
}

function isSecureRequest(req) {
  const proto = String((req && req.headers && (req.headers['x-forwarded-proto'] || '')) || '').split(',')[0].trim();
  if (proto) return proto === 'https';
  return true;
}

function buildCookie(name, value, opts) {
  const parts = [name + '=' + encodeURIComponent(value)];
  parts.push('Path=' + (opts.path || '/'));
  if (opts.maxAge !== undefined) parts.push('Max-Age=' + opts.maxAge);
  if (opts.httpOnly !== false) parts.push('HttpOnly');
  parts.push('SameSite=' + (opts.sameSite || 'Lax'));
  if (opts.secure) parts.push('Secure');
  return parts.join('; ');
}

function sessionCookie(token, req) {
  return buildCookie(SESSION_COOKIE, token, {
    maxAge: SESSION_TTL,
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    secure: isSecureRequest(req)
  });
}

function clearSessionCookie(req) {
  return buildCookie(SESSION_COOKIE, '', {
    maxAge: 0,
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    secure: isSecureRequest(req)
  });
}

function randomState() {
  return crypto.randomBytes(16).toString('hex');
}

function stateCookie(state, req) {
  return buildCookie(STATE_COOKIE, state, {
    maxAge: STATE_TTL,
    path: '/api/auth',
    httpOnly: true,
    sameSite: 'Lax',
    secure: isSecureRequest(req)
  });
}

function clearStateCookie(req) {
  return buildCookie(STATE_COOKIE, '', {
    maxAge: 0,
    path: '/api/auth',
    httpOnly: true,
    sameSite: 'Lax',
    secure: isSecureRequest(req)
  });
}

function appOrigin(req) {
  const env = process.env.APP_ORIGIN || process.env.ALLOWED_ORIGIN || '';
  if (/^https?:\/\//.test(env)) return env.replace(/\/+$/, '');
  const proto = String((req.headers['x-forwarded-proto'] || 'https')).split(',')[0].trim();
  const host = req.headers['x-forwarded-host'] || req.headers.host || '';
  return proto + '://' + host;
}

function redirectUri(req) {
  return appOrigin(req) + '/api/auth/callback';
}

module.exports = {
  GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET,
  SESSION_COOKIE,
  STATE_COOKIE,
  isAuthConfigured,
  parseCookies,
  createSessionToken,
  verifySessionToken,
  getSession,
  sessionCookie,
  clearSessionCookie,
  randomState,
  stateCookie,
  clearStateCookie,
  appOrigin,
  redirectUri
};
