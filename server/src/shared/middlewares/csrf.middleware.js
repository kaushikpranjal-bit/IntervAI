const crypto = require('crypto');
const { sendError } = require('../utils/response.utils');

const CSRF_COOKIE_NAME = 'intervai_csrf';

function issueCsrfCookie(res) {
  const token = crypto.randomBytes(24).toString('hex');
  const isProd = process.env.NODE_ENV === 'production';
  const secure = process.env.COOKIE_SECURE === 'true' || isProd;
  res.cookie(CSRF_COOKIE_NAME, token, {
    httpOnly: false,
    secure,
    sameSite: process.env.COOKIE_SAME_SITE || 'lax',
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000
  });
  return token;
}

function timingSafeCompare(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Enforces double-submit CSRF validation whenever cookie authentication is used
 * (or when the refresh/logout cookie is present on browser requests).
 */
function requireCsrfForCookieAuth(req, res, next) {
  const hasRefreshCookie = Boolean(req.cookies?.intervai_refresh);
  const hasCsrfCookie = Boolean(req.cookies?.[CSRF_COOKIE_NAME]);
  const hasBodyToken = Boolean(req.body?.refreshToken);

  if (hasRefreshCookie || (!hasBodyToken && hasCsrfCookie)) {
    const cookieCsrf = req.cookies?.[CSRF_COOKIE_NAME];
    const headerCsrf = req.headers['x-csrf-token'];
    if (!timingSafeCompare(cookieCsrf, headerCsrf)) {
      return sendError(res, 403, 'CSRF validation failed. Please refresh and try again.');
    }
  }
  return next();
}

module.exports = {
  CSRF_COOKIE_NAME,
  issueCsrfCookie,
  requireCsrfForCookieAuth
};
