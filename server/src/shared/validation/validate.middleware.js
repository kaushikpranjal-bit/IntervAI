const { sendError } = require('../utils/response.utils');

function formatZodIssues(zodError) {
  return zodError.issues.map((issue) => ({
    path: issue.path.join('.') || 'root',
    message: issue.message
  }));
}

const validateBody = (schema) => (req, res, next) => {
  const result = schema.safeParse(req.body ?? {});
  if (!result.success) {
    return sendError(
      res,
      400,
      result.error.issues[0]?.message || 'Invalid request body',
      formatZodIssues(result.error)
    );
  }
  req.body = result.data;
  next();
};

const validateQuery = (schema) => (req, res, next) => {
  const result = schema.safeParse(req.query ?? {});
  if (!result.success) {
    return sendError(
      res,
      400,
      result.error.issues[0]?.message || 'Invalid query parameters',
      formatZodIssues(result.error)
    );
  }
  req.query = result.data;
  next();
};

const validateParams = (schema) => (req, res, next) => {
  const result = schema.safeParse(req.params ?? {});
  if (!result.success) {
    return sendError(
      res,
      400,
      result.error.issues[0]?.message || 'Invalid route parameters',
      formatZodIssues(result.error)
    );
  }
  req.params = result.data;
  next();
};

module.exports = {
  validateBody,
  validateQuery,
  validateParams
};
