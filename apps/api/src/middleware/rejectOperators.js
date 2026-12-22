const { badRequest } = require('../utils/response');

/**
 * Refuses requests that try to smuggle MongoDB operators in, such as ?status[$ne]=x or
 * {"email": {"$gt": ""}}. Mongoose's own sanitizeFilter can't be switched on for the whole app:
 * it would also neutralise the operators our own queries use.
 */
const hasOperator = (value, depth = 0) => {
  if (!value || typeof value !== 'object') return false;
  if (depth > 20) return true; // nothing legitimate is nested this deep
  return Object.entries(value).some(([key, inner]) => key.startsWith('$') || hasOperator(inner, depth + 1));
};

const rejectOperators = (req, res, next) => {
  if (hasOperator(req.query) || hasOperator(req.body)) return badRequest(res, 'The request contains characters that are not allowed.');
  return next();
};

module.exports = { rejectOperators, hasOperator };
