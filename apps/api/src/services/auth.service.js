const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const secretBox = require('../utils/secretBox');
const ephemeralStore = require('./ephemeralStore');
const { getEffectivePermissions } = require('./managerPermission.service');
const { writeAuditLog } = require('./audit.service');
const RegisteredDevice = require('../models/RegisteredDevice');
const {
  generateBase32Secret,
  generateOtpauthUri,
  generateQrCodeDataUrl,
  matchTotpStep,
} = require('../utils/mfaUtils');

/**
 * Generates a JWT token for a user, embedding tokenVersion for instant revocation.
 */
const generateToken = (userId, tokenVersion = 0) => {
  return jwt.sign({ id: userId, tokenVersion }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  });
};

const { getCookieOptions } = require('../config/cookie');

/** Roles that must confirm a 6-digit code at every login. */
const MFA_ROLES = ['admin', 'manager'];

// Compared against when no account exists, so a wrong email takes as long as a wrong password.
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 12);

// ── Recovery codes ──────────────────────────────────────────────────────────
const RECOVERY_CODE_COUNT = 10;
const normaliseRecoveryCode = (code) => String(code || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
const hashRecoveryCode = (code) => crypto.createHash('sha256').update(normaliseRecoveryCode(code)).digest('hex');

/** 16 random characters each (80 bits), so a plain hash is safe to store. */
const createRecoveryCodes = () => {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => generateBase32Secret(16).match(/.{4}/g).join('-'));
  return { codes, hashes: codes.map(hashRecoveryCode) };
};

/** Refuses a code that already signed this person in. A code stays valid for up to 90 seconds. */
const markTotpUsed = async (userId, step) => {
  if (!(await ephemeralStore.useOnce(`totp:${userId}:${step}`, 3 * 60 * 1000))) {
    throw { statusCode: 400, message: 'This code was already used. Wait for the next code in your authenticator app.' };
  }
};

/**
 * Builds the user payload to return on login/me.
 * Includes manager permissions if role is manager.
 */
const buildUserPayload = async (user) => {
  const teamObj = user.teamId && typeof user.teamId === 'object' && user.teamId.name ? user.teamId : null;
  const payload = {
    id: user._id,
    name: user.name,
    email: user.email,
    role: user.role,
    teamId: user.teamId,
    teamName: teamObj ? teamObj.name : null,
    isActive: user.isActive,
    phone: user.phone || null,
    designation: user.designation,
    avatarUrl: user.avatarUrl,
    mfaEnabled: !!user.mfaEnabled,
    employeeId: user.employeeId || null,
    forcePasswordChange: !!user.forcePasswordChange,
  };

  if (user.role === 'manager') {
    payload.permissions = await getEffectivePermissions(user._id);
  }

  return payload;
};

/**
 * Login — validates credentials, checks mobile device binding for employees, and enforces MFA for admins and managers.
 */
const login = async ({ email, password, deviceFingerprint, deviceLabel, isMobile, ipAddress, userAgent }) => {
  // Explicitly select passwordHash, mfaEnabled, and populate teamId
  const user = await User.findOne({ email: email.toLowerCase() })
    .select('+passwordHash')
    .populate('teamId', 'name');

  if (!user) {
    await fakePasswordCheck(password);
    throw { statusCode: 401, message: 'Invalid email or password' };
  }

  const isMatch = await user.comparePassword(String(password));
  if (!isMatch) {
    throw { statusCode: 401, message: 'Invalid email or password' };
  }

  // Only after the password is right: otherwise this answer would reveal who has an account.
  if (!user.isActive) {
    throw { statusCode: 403, message: 'Your account has been deactivated. Contact admin.' };
  }

  // ── MFA ENFORCEMENT (ADMINS AND MANAGERS) ─────────────────────────────────
  if (MFA_ROLES.includes(user.role)) {
    if (!user.mfaEnabled) {
      // First-time enrollment OR after Admin MFA reset:
      // Generate a fresh Base32 secret and QR code for Authenticator apps
      const secret = generateBase32Secret(32);
      const otpauthUri = generateOtpauthUri(user.email, secret, 'Spheronix');
      const qrCodeDataUrl = await generateQrCodeDataUrl(otpauthUri);

      // Save pending secret on user
      user.mfaPendingSecret = secretBox.seal(secret);
      user.mfaPendingCreatedAt = new Date();
      await user.save();

      // Sign a short-lived temporary token (10 minutes)
      const tempToken = jwt.sign(
        { userId: user._id.toString(), type: 'mfa_setup' },
        process.env.JWT_SECRET,
        { expiresIn: '10m' }
      );

      return {
        mfaRequired: true,
        mfaEnrolled: false,
        qrCode: qrCodeDataUrl,
        secret,
        tempToken,
      };
    } else {
      // Normal subsequent logins: MFA is already active.
      // Do NOT show QR code! Strictly prompt for 6-digit OTP.
      const tempToken = jwt.sign(
        { userId: user._id.toString(), type: 'mfa_verify' },
        process.env.JWT_SECRET,
        { expiresIn: '10m' }
      );

      return {
        mfaRequired: true,
        mfaEnrolled: true,
        tempToken,
      };
    }
  }

  // ── OPTION D: Device-Bound Login for Employees on Mobile Devices ───────────
  if (user.role === 'employee' && isMobile) {
    const registeredDevice = await RegisteredDevice.findOne({
      userId: user._id,
      isActive: true,
      status: 'ACTIVE',
    });

    if (!registeredDevice) {
      // Self-enroll first mobile device
      const newDevice = new RegisteredDevice({
        userId: user._id,
        status: 'ACTIVE',
        isActive: true,
        deviceFingerprint: deviceFingerprint || null,
        deviceLabel: deviceLabel || 'Registered Mobile Device',
        userAgent: userAgent || null,
        ipAddress: ipAddress || null,
        lastSeenIp: ipAddress || null,
        lastSeenAt: new Date(),
      });
      await newDevice.save();
      console.log(`[Device Binding] Enrolled the first device of ${user._id}`);
    } else {
      // Existing active device found — check fingerprint binding
      if (!registeredDevice.deviceFingerprint) {
        // Rollout: enroll fingerprint if currently unset
        if (deviceFingerprint) {
          registeredDevice.deviceFingerprint = deviceFingerprint;
          if (deviceLabel) registeredDevice.deviceLabel = deviceLabel;
          registeredDevice.lastSeenIp = ipAddress || registeredDevice.lastSeenIp;
          registeredDevice.lastSeenAt = new Date();
          await registeredDevice.save();
        }
      } else if (!deviceFingerprint || deviceFingerprint !== registeredDevice.deviceFingerprint) {
        // Fingerprint mismatch — block login on unauthorized phone!
        const mismatchErr = new Error('This account is registered on another device.');
        mismatchErr.statusCode = 403;
        mismatchErr.data = {
          code: 'DEVICE_MISMATCH',
          registeredDeviceLabel: registeredDevice.deviceLabel || 'Your registered phone',
          currentDeviceLabel: deviceLabel || 'Unregistered device',
          canRequestAccess: true,
        };
        throw mismatchErr;
      } else {
        // Fingerprint matches! Update last seen
        registeredDevice.lastSeenIp = ipAddress || registeredDevice.lastSeenIp;
        registeredDevice.lastSeenAt = new Date();
        await registeredDevice.save();
      }
    }
  }

  const token = generateToken(user._id, user.tokenVersion || 0);
  const userPayload = await buildUserPayload(user);

  return { token, user: userPayload };
};

/**
 * Verifies initial MFA setup OTP.
 * Upon success: activates MFA, saves secret, clears pending secret, issues real JWT session.
 */
const setupVerifyMfa = async ({ tempToken, otp }) => {
  if (!tempToken || !otp) {
    throw { statusCode: 400, message: 'Temporary token and 6-digit OTP are required.' };
  }

  let decoded;
  try {
    decoded = jwt.verify(tempToken, process.env.JWT_SECRET);
  } catch (err) {
    throw { statusCode: 401, message: 'MFA setup session expired or invalid. Please sign in again.' };
  }

  if (decoded.type !== 'mfa_setup') {
    throw { statusCode: 400, message: 'Invalid MFA token type.' };
  }

  const user = await User.findById(decoded.userId)
    .select('+mfaPendingSecret +mfaSecret')
    .populate('teamId', 'name');

  if (!user || !user.isActive) {
    throw { statusCode: 401, message: 'User not found or deactivated.' };
  }

  if (!user.mfaPendingSecret) {
    throw { statusCode: 400, message: 'No pending MFA setup found. Please sign in again.' };
  }

  const step = matchTotpStep(otp, secretBox.open(user.mfaPendingSecret), 1);
  if (step === null) {
    throw { statusCode: 400, message: 'Invalid 6-digit verification code. Please check your authenticator app and try again.' };
  }

  await markTotpUsed(user._id, step);

  // Activate MFA!
  const recovery = createRecoveryCodes();
  user.mfaRecoveryCodes = recovery.hashes;
  user.mfaSecret = secretBox.seal(secretBox.open(user.mfaPendingSecret));
  user.mfaEnabled = true;
  user.mfaPendingSecret = null;
  user.mfaPendingCreatedAt = null;
  await user.save();

  await writeAuditLog({ action: 'MFA_ENABLED', performedBy: user, targetCollection: 'users', targetId: user._id, targetUserId: user._id });

  const token = generateToken(user._id, user.tokenVersion || 0);
  const userPayload = await buildUserPayload(user);

  // The only time the recovery codes can be read.
  return { token, user: userPayload, recoveryCodes: recovery.codes };
};

/**
 * Verifies the second step of a login: a 6-digit code, or a recovery code when the phone is lost.
 * Upon success: issues real JWT session.
 */
const verifyMfa = async ({ tempToken, otp, recoveryCode }) => {
  if (!tempToken || (!otp && !recoveryCode)) {
    throw { statusCode: 400, message: 'Temporary token and 6-digit OTP are required.' };
  }

  let decoded;
  try {
    decoded = jwt.verify(tempToken, process.env.JWT_SECRET);
  } catch (err) {
    throw { statusCode: 401, message: 'MFA verification session expired. Please sign in again.' };
  }

  if (decoded.type !== 'mfa_verify') {
    throw { statusCode: 400, message: 'Invalid MFA token type.' };
  }

  const user = await User.findById(decoded.userId)
    .select('+mfaSecret')
    .populate('teamId', 'name');

  if (!user || !user.isActive) {
    throw { statusCode: 401, message: 'User not found or deactivated.' };
  }

  if (!user.mfaEnabled || !user.mfaSecret) {
    throw { statusCode: 400, message: 'MFA is not configured for this account. Please contact admin or sign in again.' };
  }

  let recoveryCodesLeft;
  if (recoveryCode) {
    // One atomic step, so the same code can't be used twice in parallel.
    const hash = hashRecoveryCode(recoveryCode);
    const before = await User.findOneAndUpdate({ _id: user._id, mfaRecoveryCodes: hash }, { $pull: { mfaRecoveryCodes: hash } }).select('+mfaRecoveryCodes');
    if (!before) {
      await writeAuditLog({ action: 'MFA_FAILED', performedBy: user, targetCollection: 'users', targetId: user._id, targetUserId: user._id, metadata: { method: 'recovery_code' } });
      throw { statusCode: 400, message: 'Invalid or already used recovery code.' };
    }
    recoveryCodesLeft = before.mfaRecoveryCodes.length - 1;
    await writeAuditLog({ action: 'MFA_RECOVERY_CODE_USED', performedBy: user, targetCollection: 'users', targetId: user._id, targetUserId: user._id, metadata: { recoveryCodesLeft } });
  } else {
    const step = matchTotpStep(otp, secretBox.open(user.mfaSecret), 1);
    if (step === null) {
      await writeAuditLog({ action: 'MFA_FAILED', performedBy: user, targetCollection: 'users', targetId: user._id, targetUserId: user._id, metadata: { method: 'totp' } });
      throw { statusCode: 400, message: 'Invalid 6-digit OTP code. Please try again.' };
    }
    await markTotpUsed(user._id, step);

    // Secrets saved before MFA_ENCRYPTION_KEY was set are encrypted at the next successful login.
    if (secretBox.isConfigured() && !secretBox.isSealed(user.mfaSecret)) {
      await User.updateOne({ _id: user._id, mfaSecret: user.mfaSecret }, { $set: { mfaSecret: secretBox.seal(user.mfaSecret) } });
    }
  }

  const token = generateToken(user._id, user.tokenVersion || 0);
  const userPayload = await buildUserPayload(user);

  return { token, user: userPayload, ...(recoveryCodesLeft !== undefined && { recoveryCodesLeft }) };
};

/**
 * Clears a person's MFA so they set it up again at the next login, and signs them out everywhere.
 */
const resetMfa = async (user) => {
  await User.updateOne(
    { _id: user._id },
    {
      $set: { mfaEnabled: false, mfaSecret: null, mfaPendingSecret: null, mfaPendingCreatedAt: null, mfaRecoveryCodes: [] },
      $inc: { tokenVersion: 1 },
    }
  );
};

/** Hashes one throwaway value, so "no such account" takes as long as "wrong password". */
const fakePasswordCheck = (password) => bcrypt.compare(String(password), DUMMY_HASH);

/**
 * Get current logged-in user data (for /me endpoint).
 */
const getMe = async (userId) => {
  const user = await User.findById(userId).populate('teamId', 'name');
  if (!user) {
    throw { statusCode: 404, message: 'User not found' };
  }
  return buildUserPayload(user);
};

module.exports = {
  login,
  setupVerifyMfa,
  verifyMfa,
  getMe,
  generateToken,
  getCookieOptions,
  buildUserPayload,
  resetMfa,
  fakePasswordCheck,
};
