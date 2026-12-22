const express = require('express');
const router = express.Router();

const {
  login,
  logout,
  getMe,
  requestDeviceAccess,
  mfaSetupVerify,
  mfaVerify,
  changePassword,
  forgotPassword,
  checkResetToken,
  resetPassword,
  registerPushToken,
  removePushToken,
} = require('../controllers/auth.controller');
const authenticate = require('../middleware/authenticate');
const {
  loginIpLimiter,
  loginEmailLimiter,
  mfaLimiter,
  mfaAccountLimiter,
  changePasswordLimiter,
  deviceRequestLimiter,
  passwordResetLimiter,
} = require('../middleware/authLimiters');
const { body, validationResult } = require('express-validator');
const { badRequest } = require('../utils/response');

// Validation middleware
const validateLogin = [
  body('email').isEmail().withMessage('Invalid email format').normalizeEmail(),
  body('password').notEmpty().withMessage('Password is required'),
  (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return badRequest(res, errors.array()[0].msg);
    }
    next();
  },
];

/**
 * @route   POST /api/auth/login
 * @desc    Login and receive JWT cookie (or MFA challenge if manager)
 * @access  Public
 */
router.post('/login', loginIpLimiter, loginEmailLimiter, validateLogin, login);

/**
 * @route   POST /api/auth/mfa/setup-verify
 * @desc    Verify initial Authenticator setup code and activate MFA
 * @access  Public (tempToken verified)
 */
router.post('/mfa/setup-verify', mfaLimiter, mfaAccountLimiter, mfaSetupVerify);

/**
 * @route   POST /api/auth/mfa/verify
 * @desc    Verify Authenticator OTP code on subsequent manager logins
 * @access  Public (tempToken verified)
 */
router.post('/mfa/verify', mfaLimiter, mfaAccountLimiter, mfaVerify);

/**
 * @route   POST /api/auth/device-access-request
 * @desc    Submit device replacement/access request from login screen
 * @access  Public (credential-verified)
 */
router.post('/device-access-request', deviceRequestLimiter, requestDeviceAccess);

/**
 * @route   POST /api/auth/logout
 * @desc    Clear JWT cookie and logout
 * @access  Private
 */
router.post('/logout', authenticate, logout);

/**
 * @route   GET /api/auth/me
 * @desc    Get current logged-in user profile + permissions
 * @access  Private
 */
router.get('/me', authenticate, getMe);

// Phone push notifications
router.post('/push-token', authenticate, registerPushToken);
router.delete('/push-token', authenticate, removePushToken);

// Change Password (requires valid token)
router.post('/change-password', authenticate, changePasswordLimiter, changePassword);

/**
 * Forgot / reset password (public, rate limited).
 * The same routes complete a "set your password" invitation.
 */
router.post('/forgot-password', passwordResetLimiter, forgotPassword);
router.get('/reset-password/check', passwordResetLimiter, checkResetToken);
router.post('/reset-password', passwordResetLimiter, resetPassword);

module.exports = router;
