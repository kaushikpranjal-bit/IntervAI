const { sendError } = require('../utils/response.utils');
const logger = require('../utilities/logger');
const { sanitizeErrorMessage } = require('../utils/sanitize-uri.utils');

const errorHandler = (err, req, res, _next) => {
  let statusCode = err?.statusCode || (res.statusCode && res.statusCode !== 200 ? res.statusCode : 500);
  let message = err?.message || 'Internal Server Error';
  let details = err?.details || null;

  if (err?.name === 'CastError') {
    statusCode = 400;
    message = `Invalid identifier format for ${err.path || 'resource'}`;
  } else if (err?.name === 'ValidationError' && err?.errors) {
    statusCode = 400;
    message = Object.values(err.errors)[0]?.message || 'Validation failed';
  } else if (err?.code === 11000) {
    statusCode = 409;
    message = 'A record with this unique value already exists.';
  } else if (err?.name === 'MulterError') {
    statusCode = 400;
    message = err.code === 'LIMIT_FILE_SIZE' ? 'Uploaded file exceeds the maximum allowed size.' : err.message;
  } else if (message === 'Origin not allowed by CORS') {
    statusCode = 403;
  }

  const safeMessage = statusCode >= 500 && process.env.NODE_ENV === 'production'
    ? 'Internal Server Error'
    : sanitizeErrorMessage(message);

  logger.error('request_error', {
    requestId: req?.requestId,
    statusCode,
    errorCode: err?.code || err?.name || 'INTERNAL_ERROR',
    message: sanitizeErrorMessage(err?.message || '')
  });

  return sendError(
    res,
    statusCode,
    safeMessage,
    process.env.NODE_ENV === 'development' && details ? details : (statusCode < 500 ? details : null)
  );
};

module.exports = errorHandler;
