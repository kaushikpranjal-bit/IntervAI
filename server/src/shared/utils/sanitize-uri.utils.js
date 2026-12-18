/**
 * IntervAI MongoDB URI and Error Credential Sanitization Utility.
 * 
 * Safely redacts credentials, passwords, tokens, API keys, and sensitive auth parameters
 * from MongoDB URIs and error strings to prevent credentials from leaking into operational logs.
 */

/**
 * Mask credentials and secret query parameters from a MongoDB connection string.
 *
 * @param {string} raw - Raw MongoDB URI or string containing a URI
 * @returns {string} Sanitized string with credentials redacted
 */
function sanitizeMongoUri(raw) {
  if (!raw || typeof raw !== 'string') return '';

  return raw
    // 1. Redact user:password@ or user@ in mongodb:// and mongodb+srv://
    .replace(/(mongodb(?:\+srv)?:\/\/)(?:[^:@\s]+)(?::(?:[^@\s]+))?@/gi, '$1****:****@')
    // 2. Redact sensitive query parameters
    .replace(/([?&](?:password|token|secret|key|apiKey|authMechanismProperties)=)[^&]+/gi, '$1****');
}

/**
 * Sanitize error messages to ensure connection strings or secrets inside Error.message are redacted.
 *
 * @param {Error|string} err - Error object or string
 * @returns {string} Sanitized error message
 */
function sanitizeErrorMessage(err) {
  if (!err) return '';
  const message = typeof err === 'string' ? err : err.message || String(err);
  return sanitizeMongoUri(message);
}

module.exports = {
  sanitizeMongoUri,
  sanitizeErrorMessage
};
