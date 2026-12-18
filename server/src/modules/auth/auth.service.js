const crypto = require('crypto');
const User = require('./auth.model');
const RefreshToken = require('./refresh-token.model');
const {
  generateToken,
  generateRefreshToken,
  verifyRefreshToken,
  hashToken
} = require('../../shared/utils/jwt.utils');
const {
  revokeJti,
  revokeUserVersion
} = require('./session-revocation.service');
const { store } = require('../../integrations/redis/redis.client');
const {
  isEmailConfigured,
  sendVerificationEmail,
  sendPasswordResetEmail
} = require('../../integrations/email/email.service');
const { AppError } = require('../../shared/errors/AppError');
const {
  ValidationError,
  UnauthorizedError,
  ForbiddenError,
  ConflictError,
  NotFoundError
} = require('../../shared/errors/AppError');
const { recordAuditLog } = require('../admin/audit-log.model');

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000; // 15 minutes
const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function formatSafeUser(user) {
  return {
    id: user._id,
    fullName: user.fullName,
    email: user.email,
    accountRole: user.accountRole,
    avatarUrl: user.avatarUrl || null,
    isEmailVerified: Boolean(user.isEmailVerified),
    preferences: user.preferences || {},
    createdAt: user.createdAt
  };
}

async function issueSessionTokens(user, { familyId = null, userAgent = '', ipAddress = '' } = {}) {
  const tokenFamily = familyId || crypto.randomUUID();
  const accessToken = generateToken({
    id: user._id,
    role: user.accountRole,
    tv: user.tokenVersion || 0
  });
  const refreshToken = generateRefreshToken({
    id: user._id,
    familyId: tokenFamily
  });

  await RefreshToken.create({
    userId: user._id,
    tokenHash: hashToken(refreshToken),
    familyId: tokenFamily,
    expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
    userAgent: String(userAgent || '').slice(0, 300),
    ipAddress: String(ipAddress || '').slice(0, 100)
  });

  return { token: accessToken, refreshToken, familyId: tokenFamily };
}

async function registerStudent({ fullName, email, password, accountRole, userAgent, ipAddress }) {
  // Reject explicit privilege escalation attempts via public registration
  if (accountRole && String(accountRole).toUpperCase() !== 'STUDENT') {
    await recordAuditLog({
      actorRole: 'GUEST',
      action: 'AUTH_PRIVILEGE_ESCALATION_ATTEMPT',
      targetType: 'USER',
      status: 'DENIED',
      metadata: { requestedRole: String(accountRole), email },
      ipAddress
    });
    throw new ForbiddenError('Public registration only permits STUDENT accounts.');
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  const existingUser = await User.findOne({ email: normalizedEmail });
  if (existingUser) {
    throw new ConflictError('User with this email already exists');
  }

  const requireVerification = process.env.REQUIRE_EMAIL_VERIFICATION === 'true';
  let verificationToken = null;
  let verificationHash = null;
  let verificationExpires = null;

  if (requireVerification) {
    verificationToken = crypto.randomBytes(32).toString('hex');
    verificationHash = hashToken(verificationToken);
    verificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
  }

  const user = await User.create({
    fullName: String(fullName).trim(),
    email: normalizedEmail,
    passwordHash: password,
    accountRole: 'STUDENT',
    isEmailVerified: !requireVerification,
    emailVerificationTokenHash: verificationHash,
    emailVerificationExpiresAt: verificationExpires
  });

  const session = await issueSessionTokens(user, { userAgent, ipAddress });

  await recordAuditLog({
    actorId: user._id,
    actorRole: user.accountRole,
    action: 'AUTH_REGISTER',
    targetType: 'USER',
    targetId: String(user._id),
    status: 'SUCCESS',
    ipAddress
  });

  let verificationEmailResult = { delivered: false, configured: isEmailConfigured() };
  if (requireVerification && verificationToken) {
    verificationEmailResult = await sendVerificationEmail({
      to: user.email,
      fullName: user.fullName,
      token: verificationToken
    });
  }

  return {
    user: formatSafeUser(user),
    token: session.token,
    refreshToken: session.refreshToken,
    emailVerificationRequired: requireVerification,
    emailDelivered: Boolean(verificationEmailResult.delivered),
    ...(process.env.NODE_ENV === 'test' && verificationToken ? { devVerificationToken: verificationToken } : {})
  };
}

async function loginUser({ email, password, userAgent, ipAddress }) {
  const normalizedEmail = String(email).trim().toLowerCase();
  const user = await User.findOne({ email: normalizedEmail });

  if (!user) {
    await recordAuditLog({
      actorRole: 'GUEST',
      action: 'AUTH_LOGIN_FAILED',
      targetType: 'USER',
      status: 'DENIED',
      metadata: { email: normalizedEmail, reason: 'USER_NOT_FOUND' },
      ipAddress
    });
    throw new UnauthorizedError('Invalid credentials');
  }

  if (!user.isActive) {
    await recordAuditLog({
      actorId: user._id,
      actorRole: user.accountRole,
      action: 'AUTH_LOGIN_BLOCKED_INACTIVE',
      targetType: 'USER',
      targetId: String(user._id),
      status: 'DENIED',
      ipAddress
    });
    throw new ForbiddenError('Account is deactivated. Contact admin.');
  }

  if (user.isLocked()) {
    await recordAuditLog({
      actorId: user._id,
      actorRole: user.accountRole,
      action: 'AUTH_LOGIN_LOCKED',
      targetType: 'USER',
      targetId: String(user._id),
      status: 'DENIED',
      ipAddress
    });
    throw new ForbiddenError('Account is temporarily locked due to repeated failed login attempts. Please try again later.');
  }

  const isMatch = await user.matchPassword(password);
  if (!isMatch) {
    user.failedLoginAttempts = (user.failedLoginAttempts || 0) + 1;
    if (user.failedLoginAttempts >= MAX_FAILED_ATTEMPTS) {
      user.lockUntil = new Date(Date.now() + LOCK_DURATION_MS);
    }
    await user.save();

    await recordAuditLog({
      actorId: user._id,
      actorRole: user.accountRole,
      action: 'AUTH_LOGIN_FAILED',
      targetType: 'USER',
      targetId: String(user._id),
      status: 'DENIED',
      metadata: { failedAttempts: user.failedLoginAttempts },
      ipAddress
    });
    throw new UnauthorizedError('Invalid credentials');
  }

  if (process.env.REQUIRE_EMAIL_VERIFICATION === 'true' && !user.isEmailVerified) {
    throw new ForbiddenError('Please verify your email address before signing in.');
  }

  user.failedLoginAttempts = 0;
  user.lockUntil = null;
  user.lastLoginAt = new Date();
  await user.save();

  const session = await issueSessionTokens(user, { userAgent, ipAddress });

  await recordAuditLog({
    actorId: user._id,
    actorRole: user.accountRole,
    action: 'AUTH_LOGIN',
    targetType: 'USER',
    targetId: String(user._id),
    status: 'SUCCESS',
    ipAddress
  });

  return {
    user: formatSafeUser(user),
    token: session.token,
    refreshToken: session.refreshToken
  };
}

async function rotateRefreshSession({ rawRefreshToken, userAgent, ipAddress, io = null }) {
  if (!rawRefreshToken) {
    throw new UnauthorizedError('Refresh token is required.');
  }

  let decoded;
  try {
    decoded = verifyRefreshToken(rawRefreshToken);
  } catch (err) {
    throw new UnauthorizedError('Invalid or expired refresh token.');
  }

  const tokenHash = hashToken(rawRefreshToken);
  const now = new Date();

  // Atomically consume active refresh token so concurrent rotation requests cannot both succeed
  const consumed = await RefreshToken.findOneAndUpdate(
    { tokenHash, revokedAt: null },
    {
      $set: {
        revokedAt: now,
        revokedReason: 'ROTATED'
      }
    },
    { new: false }
  );

  if (!consumed) {
    const existing = await RefreshToken.findOne({ tokenHash });
    if (!existing) {
      throw new UnauthorizedError('Refresh session not found.');
    }

    // Reuse detection: previously rotated/revoked token presented again -> revoke entire family & active sessions!
    if (existing.revokedAt) {
      await RefreshToken.updateMany(
        { familyId: existing.familyId, revokedAt: null },
        { $set: { revokedAt: now, revokedReason: 'TOKEN_REUSE_DETECTED' } }
      );
      const updatedUser = await User.findByIdAndUpdate(
        existing.userId,
        { $inc: { tokenVersion: 1 } },
        { new: true }
      ).select('tokenVersion').lean();
      if (updatedUser) {
        await revokeUserVersion(existing.userId, updatedUser.tokenVersion, io, 'Refresh token reuse detected.');
      }
      await recordAuditLog({
        actorId: existing.userId,
        action: 'AUTH_REFRESH_REUSE_DETECTED',
        targetType: 'REFRESH_TOKEN',
        targetId: existing.familyId,
        status: 'DENIED',
        ipAddress
      });
      throw new UnauthorizedError('Refresh token reuse detected. Session family revoked.');
    }
    throw new UnauthorizedError('Refresh session invalid.');
  }

  if (consumed.expiresAt.getTime() <= Date.now()) {
    await RefreshToken.updateOne({ _id: consumed._id }, { $set: { revokedReason: 'EXPIRED' } });
    throw new UnauthorizedError('Refresh token has expired.');
  }

  const user = await User.findById(decoded.id);
  if (!user || !user.isActive) {
    await RefreshToken.updateOne({ _id: consumed._id }, { $set: { revokedReason: 'USER_INACTIVE' } });
    throw new UnauthorizedError('Account is invalid or deactivated.');
  }

  const nextSession = await issueSessionTokens(user, {
    familyId: consumed.familyId,
    userAgent,
    ipAddress
  });

  await RefreshToken.updateOne(
    { _id: consumed._id },
    { $set: { replacedByTokenHash: hashToken(nextSession.refreshToken) } }
  );

  return {
    user: formatSafeUser(user),
    token: nextSession.token,
    refreshToken: nextSession.refreshToken
  };
}

async function logoutSingleSession({ rawRefreshToken, userId, accessJti = null, io = null, ipAddress }) {
  if (rawRefreshToken) {
    const tokenHash = hashToken(rawRefreshToken);
    await RefreshToken.findOneAndUpdate(
      { tokenHash, revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: 'USER_LOGOUT' } }
    );
  }
  if (accessJti) {
    await revokeJti(accessJti, userId, io, 3600, 'Signed out.');
  }
  if (userId) {
    await recordAuditLog({
      actorId: userId,
      action: 'AUTH_LOGOUT',
      targetType: 'USER',
      targetId: String(userId),
      status: 'SUCCESS',
      ipAddress
    });
  }
}

async function logoutAllSessions({ userId, io = null, ipAddress }) {
  const updatedUser = await User.findByIdAndUpdate(
    userId,
    { $inc: { tokenVersion: 1 } },
    { new: true }
  ).select('tokenVersion').lean();

  await RefreshToken.updateMany(
    { userId, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: 'LOGOUT_ALL_DEVICES' } }
  );
  await revokeUserVersion(userId, updatedUser?.tokenVersion || 1, io, 'Logged out from all devices.');
  await recordAuditLog({
    actorId: userId,
    action: 'AUTH_LOGOUT_ALL',
    targetType: 'USER',
    targetId: String(userId),
    status: 'SUCCESS',
    ipAddress
  });
}

async function requestPasswordReset({ email, ipAddress }) {
  const normalizedEmail = String(email).trim().toLowerCase();
  const configured = isEmailConfigured();

  if (!configured && process.env.NODE_ENV === 'production') {
    throw new AppError('Password reset email delivery is not configured on this server.', 503, 'EMAIL_NOT_CONFIGURED');
  }

  // Per-email resend cooldown (60 seconds)
  const cooldownKey = `auth:reset_cd:${hashToken(normalizedEmail)}`;
  const canSend = await store.setIfNotExists(cooldownKey, '1', 60).catch(() => true);
  if (!canSend) {
    throw new AppError('Please wait 60 seconds before requesting another password reset email.', 429, 'COOLDOWN_ACTIVE');
  }

  const user = await User.findOne({ email: normalizedEmail });
  if (!user || !user.isActive) {
    // Anti-enumeration: identical response shape as valid account when SMTP is configured
    if (!configured) {
      return { requested: true, emailDelivered: false, deliveryStatus: 'SMTP_NOT_CONFIGURED' };
    }
    return { requested: true, emailDelivered: true, deliveryStatus: 'DELIVERED' };
  }

  const rawToken = crypto.randomBytes(32).toString('hex');
  user.passwordResetTokenHash = hashToken(rawToken);
  user.passwordResetExpiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30 minutes
  await user.save();

  let delivery = { delivered: false, configured };
  if (configured) {
    delivery = await sendPasswordResetEmail({
      to: user.email,
      fullName: user.fullName,
      token: rawToken
    });
    if (!delivery.delivered) {
      throw new AppError('Unable to deliver password reset email. Please try again later.', 502, 'EMAIL_DELIVERY_FAILED');
    }
  }

  await recordAuditLog({
    actorId: user._id,
    actorRole: user.accountRole,
    action: 'AUTH_PASSWORD_RESET_REQUESTED',
    targetType: 'USER',
    targetId: String(user._id),
    status: 'SUCCESS',
    ipAddress
  });

  const exposeDevToken =
    !configured && (process.env.NODE_ENV === 'test' || process.env.ALLOW_DEV_AUTH_TOKENS === 'true');

  return {
    requested: true,
    emailDelivered: Boolean(delivery.delivered),
    deliveryStatus: delivery.delivered ? 'DELIVERED' : 'SMTP_NOT_CONFIGURED',
    ...(exposeDevToken ? { devResetToken: rawToken } : {})
  };
}

async function resendVerificationEmail({ email, ipAddress }) {
  const normalizedEmail = String(email).trim().toLowerCase();
  if (!isEmailConfigured()) {
    throw new AppError('Email verification delivery is not configured on this server.', 503, 'EMAIL_NOT_CONFIGURED');
  }

  const cooldownKey = `auth:verify_cd:${hashToken(normalizedEmail)}`;
  const canSend = await store.setIfNotExists(cooldownKey, '1', 60).catch(() => true);
  if (!canSend) {
    throw new AppError('Please wait 60 seconds before requesting another verification email.', 429, 'COOLDOWN_ACTIVE');
  }

  const user = await User.findOne({ email: normalizedEmail });
  if (!user || !user.isActive || user.isEmailVerified) {
    return { sent: true, deliveryStatus: 'DELIVERED' };
  }

  const rawToken = crypto.randomBytes(32).toString('hex');
  user.emailVerificationTokenHash = hashToken(rawToken);
  user.emailVerificationExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await user.save();

  const delivery = await sendVerificationEmail({
    to: user.email,
    fullName: user.fullName,
    token: rawToken
  });
  if (!delivery.delivered) {
    throw new AppError('Unable to deliver verification email.', 502, 'EMAIL_DELIVERY_FAILED');
  }

  await recordAuditLog({
    actorId: user._id,
    actorRole: user.accountRole,
    action: 'AUTH_VERIFICATION_RESENT',
    targetType: 'USER',
    targetId: String(user._id),
    status: 'SUCCESS',
    ipAddress
  });

  return { sent: true, deliveryStatus: 'DELIVERED' };
}

async function resetPassword({ token, password, io = null, ipAddress }) {
  const tokenHash = hashToken(token);
  const user = await User.findOne({
    passwordResetTokenHash: tokenHash,
    passwordResetExpiresAt: { $gt: new Date() }
  });

  if (!user) {
    throw new ValidationError('Invalid or expired password reset token.');
  }

  user.passwordHash = password;
  user.passwordResetTokenHash = null;
  user.passwordResetExpiresAt = null;
  user.failedLoginAttempts = 0;
  user.lockUntil = null;
  user.tokenVersion = (user.tokenVersion || 0) + 1;
  await user.save();

  await RefreshToken.updateMany(
    { userId: user._id, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: 'PASSWORD_RESET' } }
  );
  await revokeUserVersion(user._id, user.tokenVersion, io, 'Password reset completed.');

  await recordAuditLog({
    actorId: user._id,
    actorRole: user.accountRole,
    action: 'AUTH_PASSWORD_RESET_COMPLETED',
    targetType: 'USER',
    targetId: String(user._id),
    status: 'SUCCESS',
    ipAddress
  });

  return { reset: true };
}

async function verifyEmailToken({ token, ipAddress }) {
  const tokenHash = hashToken(token);
  const user = await User.findOne({
    emailVerificationTokenHash: tokenHash,
    emailVerificationExpiresAt: { $gt: new Date() }
  });

  if (!user) {
    throw new ValidationError('Invalid or expired email verification token.');
  }

  user.isEmailVerified = true;
  user.emailVerificationTokenHash = null;
  user.emailVerificationExpiresAt = null;
  await user.save();

  await recordAuditLog({
    actorId: user._id,
    actorRole: user.accountRole,
    action: 'AUTH_EMAIL_VERIFIED',
    targetType: 'USER',
    targetId: String(user._id),
    status: 'SUCCESS',
    ipAddress
  });

  return { user: formatSafeUser(user) };
}

async function updateProfile({ userId, updates }) {
  const user = await User.findById(userId);
  if (!user) throw new NotFoundError('User not found');

  if (updates.fullName !== undefined) user.fullName = updates.fullName;
  if (updates.avatarUrl !== undefined) user.avatarUrl = updates.avatarUrl;
  if (updates.preferences) {
    user.preferences = {
      ...(user.preferences?.toObject ? user.preferences.toObject() : user.preferences || {}),
      ...updates.preferences
    };
  }
  await user.save();
  return formatSafeUser(user);
}

async function changePassword({ userId, currentPassword, newPassword, io = null, ipAddress }) {
  const user = await User.findById(userId);
  if (!user) throw new NotFoundError('User not found');

  const ok = await user.matchPassword(currentPassword);
  if (!ok) {
    throw new UnauthorizedError('Current password is incorrect.');
  }

  user.passwordHash = newPassword;
  user.tokenVersion = (user.tokenVersion || 0) + 1;
  await user.save();

  await RefreshToken.updateMany(
    { userId: user._id, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: 'PASSWORD_CHANGED' } }
  );
  await revokeUserVersion(user._id, user.tokenVersion, io, 'Password updated.');

  const session = await issueSessionTokens(user, { ipAddress });

  await recordAuditLog({
    actorId: user._id,
    actorRole: user.accountRole,
    action: 'AUTH_PASSWORD_CHANGED',
    targetType: 'USER',
    targetId: String(user._id),
    status: 'SUCCESS',
    ipAddress
  });

  return {
    user: formatSafeUser(user),
    token: session.token,
    refreshToken: session.refreshToken
  };
}

module.exports = {
  formatSafeUser,
  registerStudent,
  loginUser,
  rotateRefreshSession,
  logoutSingleSession,
  logoutAllSessions,
  requestPasswordReset,
  resendVerificationEmail,
  resetPassword,
  verifyEmailToken,
  updateProfile,
  changePassword
};
