const nodemailer = require('nodemailer');
const logger = require('../../shared/utilities/logger');

let cachedTransporter = null;
let cachedConfigSig = '';

function isEmailConfigured() {
  return Boolean(process.env.SMTP_HOST?.trim() && process.env.SMTP_FROM?.trim());
}

function getTransporter() {
  if (!isEmailConfigured()) return null;
  const host = process.env.SMTP_HOST.trim();
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;
  const user = process.env.SMTP_USER?.trim() || '';
  const pass = process.env.SMTP_PASS || '';
  const sig = `${host}:${port}:${secure}:${user}`;

  if (cachedTransporter && cachedConfigSig === sig) {
    return cachedTransporter;
  }

  cachedTransporter = nodemailer.createTransport({
    host,
    port,
    secure,
    ...(user ? { auth: { user, pass } } : {})
  });
  cachedConfigSig = sig;
  return cachedTransporter;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getAppBaseUrl() {
  return (process.env.PUBLIC_CLIENT_URL || process.env.CLIENT_URL || 'http://localhost:5179')
    .split(',')[0]
    .trim()
    .replace(/\/$/, '');
}

async function sendEmail({ to, subject, text, html }) {
  if (!isEmailConfigured()) {
    return {
      delivered: false,
      configured: false,
      reason: 'SMTP_NOT_CONFIGURED'
    };
  }

  try {
    const transporter = getTransporter();
    const info = await transporter.sendMail({
      from: process.env.SMTP_FROM.trim(),
      to,
      subject,
      text,
      html
    });
    logger.info('email_delivered', { messageId: info?.messageId || null });
    return {
      delivered: true,
      configured: true,
      messageId: info?.messageId || null
    };
  } catch (err) {
    logger.error('email_delivery_failed', { message: err.message });
    return {
      delivered: false,
      configured: true,
      reason: 'SMTP_DELIVERY_FAILED',
      error: err.message
    };
  }
}

async function sendVerificationEmail({ to, fullName, token }) {
  const safeName = escapeHtml(fullName || 'Candidate');
  const url = `${getAppBaseUrl()}/login?verifyToken=${encodeURIComponent(token)}`;
  return sendEmail({
    to,
    subject: 'Verify your IntervAI account',
    text: `Hello ${fullName || 'there'},\n\nVerify your IntervAI email using this single-use link (valid for 24 hours):\n${url}\n\nVerification token: ${token}\n`,
    html: `<div style="font-family:sans-serif;max-width:560px;margin:0 auto;color:#172033"><h2>Verify your IntervAI email</h2><p>Hello ${safeName},</p><p>Confirm your email address using this single-use verification link (valid for 24 hours):</p><p><a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 18px;background:#2563eb;color:#fff;text-decoration:none;border-radius:6px">Verify Email</a></p><p style="font-size:12px;color:#596579">If the button fails, use token: <code>${escapeHtml(token)}</code></p></div>`
  });
}

async function sendPasswordResetEmail({ to, fullName, token }) {
  const safeName = escapeHtml(fullName || 'User');
  const url = `${getAppBaseUrl()}/login?mode=reset&resetToken=${encodeURIComponent(token)}`;
  return sendEmail({
    to,
    subject: 'Reset your IntervAI password',
    text: `Hello ${fullName || 'there'},\n\nA password reset was requested for your IntervAI account. Use this single-use link within 30 minutes:\n${url}\n\nIf you did not request this, you can safely ignore this message.\n`,
    html: `<div style="font-family:sans-serif;max-width:560px;margin:0 auto;color:#172033"><h2>Password Reset Request</h2><p>Hello ${safeName},</p><p>Use this single-use link within 30 minutes to reset your password:</p><p><a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 18px;background:#2563eb;color:#fff;text-decoration:none;border-radius:6px">Reset Password</a></p><p style="font-size:12px;color:#596579">If you did not request this reset, ignore this email.</p></div>`
  });
}

async function sendInterviewInvitationEmail({ to, interviewTitle, roomCode, scheduledAt, durationMinutes, isReminder = false }) {
  const safeTitle = escapeHtml(interviewTitle || 'Technical Interview');
  const safeCode = escapeHtml(roomCode);
  const when = scheduledAt ? new Date(scheduledAt).toUTCString() : 'On-demand / Ready when host starts';
  const joinUrl = `${getAppBaseUrl()}/waiting/${encodeURIComponent(roomCode)}`;
  const verb = isReminder ? 'Reminder' : 'Invitation';

  return sendEmail({
    to,
    subject: `IntervAI Interview ${verb}: ${interviewTitle || roomCode}`,
    text: `You have an upcoming IntervAI session: ${interviewTitle || roomCode}\nRoom Code: ${roomCode}\nScheduled: ${when}\nDuration: ${durationMinutes || 60} minutes\nJoin link: ${joinUrl}\n`,
    html: `<div style="font-family:sans-serif;max-width:560px;margin:0 auto;color:#172033"><h2>Interview ${verb}: ${safeTitle}</h2><p><strong>Room Code:</strong> <code>${safeCode}</code></p><p><strong>Schedule:</strong> ${escapeHtml(when)}</p><p><strong>Duration:</strong> ${Number(durationMinutes) || 60} minutes</p><p><a href="${escapeHtml(joinUrl)}" style="display:inline-block;padding:10px 18px;background:#2563eb;color:#fff;text-decoration:none;border-radius:6px">Open Waiting Room</a></p></div>`
  });
}

async function sendInterviewCancellationEmail({ to, interviewTitle, roomCode, reason = '' }) {
  const safeTitle = escapeHtml(interviewTitle || 'Technical Interview');
  const safeCode = escapeHtml(roomCode);
  const reasonLine = reason ? `\nReason: ${reason}` : '';
  return sendEmail({
    to,
    subject: `IntervAI Interview Cancelled: ${interviewTitle || roomCode}`,
    text: `Your scheduled IntervAI session (${interviewTitle || roomCode}, Room: ${roomCode}) has been cancelled.${reasonLine}\n`,
    html: `<div style="font-family:sans-serif;max-width:560px;margin:0 auto;color:#172033"><h2>Interview Cancelled: ${safeTitle}</h2><p><strong>Room Code:</strong> <code>${safeCode}</code></p>${reason ? `<p><strong>Note:</strong> ${escapeHtml(reason)}</p>` : ''}<p>Please contact the organizer if you need to reschedule.</p></div>`
  });
}

async function sendInterviewRescheduleEmail({ to, interviewTitle, roomCode, scheduledAt, durationMinutes, reason = '' }) {
  const safeTitle = escapeHtml(interviewTitle || 'Technical Interview');
  const safeCode = escapeHtml(roomCode);
  const when = scheduledAt ? new Date(scheduledAt).toUTCString() : 'Updated schedule';
  const joinUrl = `${getAppBaseUrl()}/waiting/${encodeURIComponent(roomCode)}`;
  return sendEmail({
    to,
    subject: `IntervAI Interview Rescheduled: ${interviewTitle || roomCode}`,
    text: `Your IntervAI session (${interviewTitle || roomCode}) has been rescheduled.\nRoom Code: ${roomCode}\nNew Time: ${when}\nDuration: ${durationMinutes || 60} minutes\n${reason ? `Reason: ${reason}\n` : ''}Join link: ${joinUrl}\n`,
    html: `<div style="font-family:sans-serif;max-width:560px;margin:0 auto;color:#172033"><h2>Interview Rescheduled: ${safeTitle}</h2><p><strong>Room Code:</strong> <code>${safeCode}</code></p><p><strong>New Schedule:</strong> ${escapeHtml(when)}</p><p><strong>Duration:</strong> ${Number(durationMinutes) || 60} minutes</p>${reason ? `<p><strong>Note:</strong> ${escapeHtml(reason)}</p>` : ''}<p><a href="${escapeHtml(joinUrl)}" style="display:inline-block;padding:10px 18px;background:#2563eb;color:#fff;text-decoration:none;border-radius:6px">Open Waiting Room</a></p></div>`
  });
}

module.exports = {
  isEmailConfigured,
  sendEmail,
  sendVerificationEmail,
  sendPasswordResetEmail,
  sendInterviewInvitationEmail,
  sendInterviewCancellationEmail,
  sendInterviewRescheduleEmail,
  escapeHtml
};
