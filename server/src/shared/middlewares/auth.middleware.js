const { verifyToken } = require('../utils/jwt.utils');
const { sendError } = require('../utils/response.utils');
const User = require('../../modules/auth/auth.model');
const { isSessionRevoked } = require('../../modules/auth/session-revocation.service');

const authMiddleware = async (req, res, next) => {
  try {
    let token;

    if (
      req.headers.authorization &&
      req.headers.authorization.startsWith('Bearer')
    ) {
      token = req.headers.authorization.split(' ')[1];
    }

    if (!token) {
      return sendError(res, 401, 'Access denied. Authorization token missing.');
    }

    const decoded = verifyToken(token);
    if (!decoded?.id) {
      return sendError(res, 401, 'Invalid authentication token.');
    }

    // Reject dual-camera pairing tokens and refresh tokens from accessing REST endpoints
    if (decoded.type === 'DUAL_CAM_PAIRING' || decoded.tokenType === 'REFRESH') {
      return sendError(res, 401, 'Invalid token type for API authorization.');
    }

    // Strict tokenVersion claim enforcement (legacy tv-less tokens are no longer accepted)
    if (typeof decoded.tv !== 'number' || !Number.isInteger(decoded.tv)) {
      return sendError(res, 401, 'Session token is missing version claim. Please sign in again.');
    }

    if (await isSessionRevoked({ jti: decoded.jti, userId: decoded.id, tokenVersion: decoded.tv })) {
      return sendError(res, 401, 'Session has been revoked. Please sign in again.');
    }

    const user = await User.findById(decoded.id).select('-passwordHash');

    if (!user || !user.isActive) {
      return sendError(res, 401, 'Invalid or deactivated user token.');
    }

    if (Number(decoded.tv) !== Number(user.tokenVersion || 0)) {
      return sendError(res, 401, 'Session has been revoked. Please sign in again.');
    }

    req.user = user;
    req.authSession = {
      jti: decoded.jti || null,
      tokenVersion: decoded.tv,
      expiresAt: decoded.exp ? new Date(decoded.exp * 1000) : null
    };
    next();
  } catch (error) {
    return sendError(res, 401, 'Authentication failed. Invalid token.');
  }
};

module.exports = authMiddleware;
