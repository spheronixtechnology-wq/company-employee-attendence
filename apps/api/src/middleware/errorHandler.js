/**
 * The one place that turns an error into an answer. Controllers pass errors on with next(err).
 * A problem the person can fix (utils/appError.js, or a service's { statusCode, message }) keeps
 * its message. Anything else is logged here and answered with a general message.
 */
const { currentRequestId } = require('../utils/logger');

// eslint-disable-next-line no-unused-vars
const errorHandler = (err, req, res, next) => {
  const known = Number(err?.statusCode) >= 400 && Number(err?.statusCode) < 500;
  if (!known) console.error(`[${req.method} ${req.baseUrl || ''}${req.route?.path || req.path}]`, err?.stack || err?.message || err);

  // A value of the wrong kind, such as a made-up id
  if (err.name === 'CastError') {
    return res.status(400).json({ success: false, message: 'Something in this request is not valid. Please check it and try again.' });
  }

  // Mongoose validation error
  if (err.name === 'ValidationError') {
    const messages = Object.values(err.errors).map((val) => val.message);
    return res.status(400).json({
      success: false,
      message: 'Validation Error',
      errors: messages,
    });
  }

  // Mongoose duplicate key
  if (err.code === 11000) {
    return res.status(409).json({
      success: false,
      message: 'This already exists. Please refresh and check.',
    });
  }

  // JWT errors
  if (err.name === 'JsonWebTokenError') {
    return res.status(401).json({
      success: false,
      message: 'Invalid token, please log in again',
    });
  }

  if (err.name === 'TokenExpiredError') {
    return res.status(401).json({
      success: false,
      message: 'Token expired, please log in again',
    });
  }

  // Multer errors
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({
      success: false,
      message: 'File size exceeds 1MB limit. Please upload a document 1MB or smaller.',
    });
  }

  // Integration key compromise partial failure error
  if (err.code === 'KEY_REVOKED_REPLACEMENT_FAILED') {
    return res.status(500).json({
      success: false,
      code: 'KEY_REVOKED_REPLACEMENT_FAILED',
      message: err.message,
      data: err.data,
    });
  }

  // Default error. Unexpected 500s are sent to the alert channel (services/alert.service.js).
  if (!err.statusCode || err.statusCode >= 500) {
    require('../services/alert.service').alertError('Server error', err, { route: `${req.method} ${req.baseUrl || ''}${req.route?.path || ''}`, request: currentRequestId() });
  }
  // Details of an unexpected error stay in the log: they can name tables, hosts or file paths.
  const status = err.statusCode || 500;
  res.status(status).json({
    success: false,
    message: status < 500 && err.message ? err.message : 'Something went wrong on our side. Please try again.',
    ...(status >= 500 && { requestId: currentRequestId() }), // to find this in the log
    ...(process.env.NODE_ENV === 'development' && { stack: err.stack }),
  });
};

module.exports = errorHandler;
