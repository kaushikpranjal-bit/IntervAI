const jwt = require('jsonwebtoken');
const crypto = require('crypto');

// Ephemeral fallback ONLY when JWT_SECRET is omitted in development/test.
// Never accept a hardcoded secret if JWT_SECRET is configured.
const EPHEMERAL_DEV_ACCESS_SECRET = crypto.randomBytes(32).toString('hex');
const EPHEMERAL_DEV_REFRESH_SECRET = crypto.randomBytes(32).toString('hex');

const getJwtSecret = () => {
  const secret = process.env.JWT_SECRET;
  if (secret && secret.trim()) return secret.trim();
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET must be configured in production.');
  }
  return EPHEMERAL_DEV_ACCESS_SECRET;
};

const getRefreshSecret = () => {
  const secret = process.env.JWT_REFRESH_SECRET;
  if (secret && secret.trim()) return secret.trim();
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_REFRESH_SECRET must be configured in production.');
  }
  const accessSecret = process.env.JWT_SECRET;
  if (accessSecret && accessSecret.trim()) {
    return crypto.createHmac('sha256', accessSecret.trim()).update('refresh-key').digest('hex');
  }
  return EPHEMERAL_DEV_REFRESH_SECRET;
};

const generateToken = (payload, options = {}) => {
  const expiresIn = options.expiresIn || process.env.JWT_ACCESS_EXPIRES_IN || process.env.JWT_EXPIRES_IN || '15m';
  const signOpts = { expiresIn };
  if (!payload || typeof payload !== 'object' || !payload.jti) {
    signOpts.jwtid = options.jwtid || crypto.randomUUID();
  }
  return jwt.sign(payload, getJwtSecret(), signOpts);
};

const generateRefreshToken = (payload, options = {}) => {
  const expiresIn = options.expiresIn || process.env.JWT_REFRESH_EXPIRES_IN || '7d';
  const signOpts = { expiresIn };
  if (!payload || typeof payload !== 'object' || !payload.jti) {
    signOpts.jwtid = options.jwtid || crypto.randomUUID();
  }
  return jwt.sign(
    { ...payload, tokenType: 'REFRESH' },
    getRefreshSecret(),
    signOpts
  );
};

const verifyToken = (token) => {
  return jwt.verify(token, getJwtSecret());
};

const verifyRefreshToken = (token) => {
  const decoded = jwt.verify(token, getRefreshSecret());
  if (decoded?.tokenType !== 'REFRESH') {
    throw new Error('Invalid refresh token type');
  }
  return decoded;
};

const hashToken = (rawToken) => {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
};

module.exports = {
  generateToken,
  generateRefreshToken,
  verifyToken,
  verifyRefreshToken,
  hashToken
};
