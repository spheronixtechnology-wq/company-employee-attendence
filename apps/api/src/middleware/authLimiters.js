const rateLimit = require('express-rate-limit');
const jwt = require('jsonwebtoken');
const { getClientIp } = require('../utils/ipUtils');

/**
 * Limits on guessing passwords and codes. They run in every environment
 * (production, staging and local development) so a gap can't hide outside production.
 * Automated tests skip them unless RATE_LIMIT_IN_TESTS=true, because suites log in many times.
 *
 * Every limit can be tuned without a deploy through env values, e.g. AUTH_LOGIN_MAX=30.
 */
const skipInTests = () => process.env.NODE_ENV === 'test' && process.env.RATE_LIMIT_IN_TESTS !== 'true';
const num = (name, fallback) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
const ipKey = (req) => getClientIp(req);
// Everyone in the office shares one public address. A signed-in person therefore gets their own
// allowance, and only visitors without a valid session are counted per address.
const personKey = (req) => {
  const bearer = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
  const token = req.cookies?.[`token_${req.headers['x-portal-role'] || 'employee'}`] || bearer;
  try {
    return `user:${jwt.verify(token, process.env.JWT_SECRET).id}`;
  } catch {
    return `ip:${getClientIp(req)}`;
  }
};
const emailKey = (req) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  return email ? `email:${email}` : `ip:${getClientIp(req)}`;
};

const make = ({ windowMinutes, max, message, keyGenerator = ipKey, onlyFailures = false, except = () => false }) =>
  rateLimit({
    windowMs: windowMinutes * 60 * 1000,
    max,
    keyGenerator,
    skip: (req) => skipInTests() || except(req),
    skipSuccessfulRequests: onlyFailures,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    message: { success: false, message },
  });

// Location pings come from a phone on a timer. Counted together with everything else they used up a
// person's requests, and the app stopped working for them. They have their own allowance instead:
// phones with an older version of the app send about 40 a minute.
const isPing = (req) => req.method === 'POST' && req.path === '/api/employee/presence/ping';
const pingLimiter = make({
  windowMinutes: 15,
  max: num('PRESENCE_PING_MAX', 900),
  keyGenerator: personKey,
  except: (req) => !isPing(req),
  message: 'Too many location updates. Please try again later.',
});

// All other requests. Development gets a much higher ceiling so local work isn't blocked.
const globalLimiter = make({
  windowMinutes: 15,
  max: num('GLOBAL_RATE_LIMIT_MAX', process.env.NODE_ENV === 'production' ? 300 : 5000),
  keyGenerator: personKey,
  except: isPing,
  message: 'Too many requests. Please try again later.',
});

// The sign-in limits count wrong answers only. Counting correct ones would lock out an office
// where more people than the limit sign in during the same quarter of an hour.

// Per network address: stops one machine trying many accounts.
const loginIpLimiter = make({
  onlyFailures: true,
  windowMinutes: 15,
  max: num('AUTH_LOGIN_MAX', 20),
  message: 'Too many login attempts. Please try again in 15 minutes.',
});

// Per email: stops many machines guessing one person's password.
const loginEmailLimiter = make({
  onlyFailures: true,
  windowMinutes: 15,
  max: num('AUTH_LOGIN_PER_EMAIL_MAX', 10),
  keyGenerator: emailKey,
  message: 'Too many login attempts for this account. Please try again in 15 minutes.',
});

// 6-digit MFA codes have only a million values, so they get the strictest limit.
const mfaLimiter = make({
  onlyFailures: true,
  windowMinutes: 15,
  max: num('AUTH_MFA_MAX', 10),
  message: 'Too many code attempts. Please wait 15 minutes and try again.',
});

// Per account: stops many machines guessing one person's code. The key comes from the signed
// temporary token, which only exists after the right password, so a stranger can't use this
// limit to keep someone else out.
const mfaAccountLimiter = make({
  onlyFailures: true,
  windowMinutes: 15,
  max: num('AUTH_MFA_PER_ACCOUNT_MAX', 10),
  keyGenerator: (req) => {
    try {
      return `mfa:${jwt.verify(req.body?.tempToken, process.env.JWT_SECRET).userId}`;
    } catch {
      return `ip:${getClientIp(req)}`;
    }
  },
  message: 'Too many code attempts for this account. Please wait 15 minutes and try again.',
});

// Changing a password checks the current one, so it must not become a way to guess it.
const changePasswordLimiter = make({
  windowMinutes: 15,
  max: num('AUTH_CHANGE_PASSWORD_MAX', 10),
  keyGenerator: (req) => `user:${req.user._id}`, // runs after authenticate
  message: 'Too many attempts to change the password. Please wait 15 minutes and try again.',
});

// Device-change requests from the login screen check a password, so treat them like login.
const deviceRequestLimiter = make({
  windowMinutes: 60,
  max: num('AUTH_DEVICE_REQUEST_MAX', 10),
  message: 'Too many device requests. Please try again in an hour.',
});

// Forgot / reset password: stops mail flooding and token guessing.
const passwordResetLimiter = make({
  windowMinutes: 60,
  max: num('AUTH_RESET_MAX', 10),
  message: 'Too many password reset attempts. Please try again in an hour.',
});

module.exports = {
  globalLimiter,
  pingLimiter,
  loginIpLimiter,
  loginEmailLimiter,
  mfaLimiter,
  mfaAccountLimiter,
  changePasswordLimiter,
  deviceRequestLimiter,
  passwordResetLimiter,
  skipInTests,
};
