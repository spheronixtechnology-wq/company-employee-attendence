const authService = require('../services/auth.service');
const { getClearCookieOptions } = require('../config/cookie');
const User = require('../models/User');
const DeviceRequest = require('../models/DeviceRequest');
const { tellManagersOf, notifyManagersOf } = require('../services/liveNotices.service');
const { writeAuditLog } = require('../services/audit.service');
const { emitToManagers, emitToAdmins, disconnectUser } = require('../socket');
const { success, error, badRequest } = require('../utils/response');
const { getClientIp } = require('../utils/ipUtils');
const passwordService = require('../services/password.service');

/**
 * POST /api/auth/login
 * Authenticates user, enforces mobile device binding for employees, and sets JWT httpOnly cookie.
 */
const login = async (req, res, next) => {
  try {
    const { email, password, deviceFingerprint, deviceLabel, isMobile } = req.body;

    if (!email || !password) {
      return badRequest(res, 'Email and password are required.');
    }

    const clientIp = getClientIp(req);
    const userAgent = req.headers['user-agent'] || '';

    // Robust server-side mobile detection (client flag, User-Agent, or Client Hints)
    const isMobileDevice = !!(
      isMobile ||
      req.headers['sec-ch-ua-mobile'] === '?1' ||
      /Android|iPhone|iPad|iPod|Mobile|webOS|BlackBerry|IEMobile|Opera Mini/i.test(userAgent)
    );

    const result = await authService.login({
      email,
      password,
      deviceFingerprint: deviceFingerprint || req.headers['x-device-fingerprint'] || null,
      deviceLabel,
      isMobile: isMobileDevice,
      ipAddress: clientIp,
      userAgent,
    });

    // If MFA is required for this role (e.g. manager), return the MFA challenge payload
    if (result.mfaRequired) {
      return success(
        res,
        result.mfaEnrolled ? 'MFA authentication code required' : 'MFA enrollment required',
        result
      );
    }

    // Set JWT as httpOnly cookie with portal-specific name
    const portalRole = req.headers['x-portal-role'] || result.user?.role || 'employee';
    res.cookie(`token_${portalRole}`, result.token, authService.getCookieOptions());

    return success(res, 'Login successful', { user: result.user, token: result.token });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({
        success: false,
        message: err.message,
        data: err.data || null,
      });
    }
    next(err);
  }
};

/**
 * POST /api/auth/device-access-request
 * Allows an employee to submit a device replacement / access request directly from the login screen.
 * Requires email + password verification so requests are legitimate.
 */
const requestDeviceAccess = async (req, res, next) => {
  try {
    const { email, password, reason, requestedDeviceLabel, deviceFingerprint } = req.body;

    if (!email || !password || !reason) {
      return badRequest(res, 'Email, password, and reason are required.');
    }

    if (![email, password, reason].every((v) => typeof v === 'string')) {
      return badRequest(res, 'Email, password, and reason are required.');
    }

    const user = await User.findOne({ email: email.toLowerCase() }).select('+passwordHash');
    if (!user) {
      await authService.fakePasswordCheck(password);
      return error(res, 'Invalid credentials.', 401);
    }
    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return error(res, 'Invalid credentials.', 401);
    }
    if (!user.isActive) {
      return error(res, 'Your account has been deactivated. Contact admin.', 403);
    }

    // Check if there is already a pending request for this user
    const existing = await DeviceRequest.findOne({ userId: user._id, status: 'pending' });
    if (existing) {
      return success(res, 'A device request is already pending approval from your manager or admin.', {
        request: existing,
        alreadyPending: true,
      });
    }

    const clientIp = getClientIp(req);
    const userAgent = req.headers['user-agent'] || '';

    const newRequest = new DeviceRequest({
      userId: user._id,
      requestType: 'replacement',
      status: 'pending',
      reason: reason.trim(),
      requestedDeviceLabel: requestedDeviceLabel || 'Unknown Mobile Device',
      deviceFingerprint: deviceFingerprint || null,
      ipAddress: clientIp,
      userAgent,
    });
    await newRequest.save();

    try {
      await notifyManagersOf(user, {
        type: 'device_request_submitted',
        title: 'New Device Replacement Request',
        message: `${user.name} requested device replacement for ${requestedDeviceLabel || 'new device'}: "${reason}"`,
        relatedId: newRequest._id,
      });
      await tellManagersOf(user, 'device:request_created', { requestId: newRequest._id, userId: user._id, userName: user.name });
    } catch (notifErr) {
      console.warn('Failed to tell the managers about a device request:', notifErr.message);
    }

    return success(res, 'Device access request submitted successfully. Awaiting approval.', {
      request: newRequest,
      userId: user._id,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/auth/logout
 * Clears the JWT cookie.
 */
const logout = (req, res) => {
  const portalRole = req.headers['x-portal-role'] || 'employee';
  res.clearCookie(`token_${portalRole}`, getClearCookieOptions());
  return success(res, 'Logged out successfully');
};

/**
 * GET /api/auth/me
 * Returns the currently authenticated user's profile and permissions.
 */
const getMe = async (req, res, next) => {
  try {
    const user = await authService.getMe(req.user._id);
    return success(res, 'User profile retrieved', { user });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/auth/mfa/setup-verify
 * Admin or manager verifies a 6-digit OTP from their authenticator app to complete enrollment or re-enrollment.
 * The answer includes the recovery codes, which are shown only this once.
 */
const mfaSetupVerify = async (req, res, next) => {
  try {
    const { tempToken, otp } = req.body;
    const { token, user, recoveryCodes } = await authService.setupVerifyMfa({ tempToken, otp });

    const portalRole = req.headers['x-portal-role'] || user.role || 'manager';
    res.cookie(`token_${portalRole}`, token, authService.getCookieOptions());

    return success(res, 'MFA setup verified and activated successfully', { user, recoveryCodes });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({
        success: false,
        message: err.message,
      });
    }
    next(err);
  }
};

/**
 * POST /api/auth/mfa/verify
 * Admin or manager verifies a 6-digit OTP (or a recovery code) on subsequent logins.
 */
const mfaVerify = async (req, res, next) => {
  try {
    const { tempToken, otp, recoveryCode } = req.body;
    const { token, user, recoveryCodesLeft } = await authService.verifyMfa({ tempToken, otp, recoveryCode });

    const portalRole = req.headers['x-portal-role'] || user.role || 'manager';
    res.cookie(`token_${portalRole}`, token, authService.getCookieOptions());

    return success(res, 'MFA verified successfully', { user, token, recoveryCodesLeft });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({
        success: false,
        message: err.message,
      });
    }
    next(err);
  }
};

/**
 * POST /api/auth/change-password  { currentPassword, newPassword }
 * Needs the current password, so an unlocked screen or a stolen session can't take over the account.
 * Signs the person out everywhere else and gives this browser or phone a fresh session.
 */
const changePassword = async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (!currentPassword || typeof currentPassword !== 'string') {
      return badRequest(res, 'Please enter your current password.');
    }
    const problem = passwordService.passwordProblem(newPassword);
    if (problem) return badRequest(res, problem);

    const user = await User.findById(req.user._id).select('+passwordHash');
    if (!user) return badRequest(res, 'User not found.');

    const auditBase = { performedBy: user, targetCollection: 'users', targetId: user._id, targetUserId: user._id, ipAddress: getClientIp(req) };
    if (!(await user.comparePassword(currentPassword))) {
      await writeAuditLog({ ...auditBase, action: 'PASSWORD_CHANGE_FAILED', metadata: { reason: 'wrong current password' } });
      // 400, not 401: the websites treat 401 as "signed out" and would send the person to the login page.
      return badRequest(res, 'Your current password is not correct.');
    }
    if (currentPassword === newPassword) return badRequest(res, 'The new password must be different from the current one.');

    user.passwordHash = newPassword;
    user.forcePasswordChange = false;
    user.tokenVersion = (user.tokenVersion || 0) + 1;
    await user.save();
    await passwordService.cancelOpenLinks(user._id);
    disconnectUser(user._id);
    await writeAuditLog({ ...auditBase, action: 'PASSWORD_CHANGED' });

    const token = authService.generateToken(user._id, user.tokenVersion);
    const portalRole = req.headers['x-portal-role'] || user.role;
    res.cookie(`token_${portalRole}`, token, authService.getCookieOptions());

    return success(res, 'Password changed. You have been signed out on all other devices.', { user: user.toSafeObject(), token });
  } catch (err) {
    next(err);
  }
};


/**
 * POST /api/auth/forgot-password  { email }
 * Always answers the same way, so it can't reveal which emails have accounts.
 */
const forgotPassword = async (req, res, next) => {
  try {
    const { email } = req.body || {};
    if (!email || typeof email !== 'string') return badRequest(res, 'Please enter your email address.');
    try {
      await passwordService.requestPasswordReset({ email, ip: getClientIp(req) });
    } catch (err) {
      // Don't reveal mail-server problems to the visitor; log them for the admin.
      console.error('[ForgotPassword] Could not send reset email:', err.message);
    }
    return success(res, 'If an account exists for that email, a reset link is on its way. Check your inbox (and spam folder).');
  } catch (err) {
    next(err);
  }
};

/** GET /api/auth/reset-password/check?token=...  — tells the page whether a link still works. */
const checkResetToken = async (req, res, next) => {
  try {
    const result = await passwordService.checkToken(req.query.token);
    return success(res, result.valid ? 'Link is valid' : 'Link is invalid or expired', result);
  } catch (err) {
    next(err);
  }
};

/** POST /api/auth/reset-password  { token, password } */
const resetPassword = async (req, res, next) => {
  try {
    const { token, password } = req.body || {};
    const result = await passwordService.resetPassword({ token, password, ip: getClientIp(req) });
    if (!result.ok) return error(res, result.message, result.status || 400);
    return success(res, result.message, { role: result.role });
  } catch (err) {
    next(err);
  }
};


/** POST /api/auth/push-token  { token } — the phone app registers itself for push notifications. */
const registerPushToken = async (req, res, next) => {
  try {
    const ok = await require('../services/push.service').registerToken(req.user._id, req.body?.token);
    if (!ok) return badRequest(res, 'Not a valid Expo push token.');
    return success(res, 'Push notifications are on for this phone');
  } catch (err) {
    next(err);
  }
};

/** DELETE /api/auth/push-token  { token } — called on logout. */
const removePushToken = async (req, res, next) => {
  try {
    if (req.body?.token) await require('../services/push.service').removeToken(req.user._id, req.body.token);
    return success(res, 'Push notifications are off for this phone');
  } catch (err) {
    next(err);
  }
};

module.exports = {
  registerPushToken,
  removePushToken,
  forgotPassword,
  checkResetToken,
  resetPassword,
  login,
  logout,
  getMe,
  requestDeviceAccess,
  mfaSetupVerify,
  mfaVerify,
  changePassword,
};
