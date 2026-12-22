const crypto = require('crypto');
const User = require('../models/User');
const PasswordToken = require('../models/PasswordToken');
const { sendEmail } = require('./email.service');
const { writeAuditLog } = require('./audit.service');
const { disconnectUser } = require('../socket');

const audit = ({ user, actor, action, ip, metadata }) =>
  writeAuditLog({ action, performedBy: actor || user, targetCollection: 'users', targetId: user._id, targetUserId: user._id, metadata, ipAddress: ip || null });

const RESET_MINUTES = Number(process.env.PASSWORD_RESET_MINUTES) || 30;
const INVITE_HOURS = Number(process.env.INVITE_LINK_HOURS) || 72;
const MIN_LENGTH = 8;

const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

/** The website a person uses: admins -> admin site, managers -> manager site, others -> employee site. */
const PORTALS = {
  admin: { url: 'FRONTEND_ADMIN_URL', local: 'FRONTEND_ADMIN_LOCAL_URL', port: 'http://localhost:3000', live: 'https://admin.spheronixtechnology.in' },
  manager: { url: 'FRONTEND_MANAGER_URL', local: 'FRONTEND_MANAGER_LOCAL_URL', port: 'http://localhost:3001', live: 'https://manager.spheronixtechnology.in' },
  employee: { url: 'FRONTEND_EMPLOYEE_URL', local: 'FRONTEND_EMPLOYEE_LOCAL_URL', port: 'https://localhost:3002', live: 'https://employee.spheronixtechnology.in' },
};
const portalUrlFor = (role) => {
  const p = PORTALS[role] || PORTALS.employee;
  // On a developer's computer a link must not open the live website. Staging does not start without
  // its own addresses (config/staging.js).
  const isServer = process.env.NODE_ENV === 'production' || process.env.RENDER === 'true';
  const url = process.env[p.url] || (isServer ? p.live : process.env[p.local] || p.port);
  return url.replace(/\/+$/, '');
};

/** Returns a reason the password is too weak, or null when it's fine. */
const passwordProblem = (password) => {
  if (typeof password !== 'string' || password.length < MIN_LENGTH) return `Password must be at least ${MIN_LENGTH} characters long.`;
  if (password.length > 128) return 'Password must be at most 128 characters long.';
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return 'Password must contain at least one letter and one number.';
  return null;
};

const issueToken = async ({ user, purpose, ip = null }) => {
  // Only the newest link of each kind works.
  await PasswordToken.deleteMany({ userId: user._id, purpose, usedAt: null });
  const token = crypto.randomBytes(32).toString('base64url');
  const ms = purpose === 'invite' ? INVITE_HOURS * 3600 * 1000 : RESET_MINUTES * 60 * 1000;
  await PasswordToken.create({ userId: user._id, tokenHash: hashToken(token), purpose, expiresAt: new Date(Date.now() + ms), requestedIp: ip });
  return token;
};

/**
 * Starts a password reset. Always resolves the same way whether or not the email exists,
 * so the page can't be used to find out who works here.
 */
const requestPasswordReset = async ({ email, ip }) => {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean) return;
  const user = await User.findOne({ email: clean, isActive: true, deletedAt: null });
  if (!user) return;

  const token = await issueToken({ user, purpose: 'reset', ip });
  const url = `${portalUrlFor(user.role)}/reset-password?token=${encodeURIComponent(token)}`;
  await sendEmail({
    to: user.email,
    subject: 'Reset your attendance app password',
    heading: `Hi ${user.name},`,
    paragraphs: [
      'Someone (hopefully you) asked to reset the password for your attendance account.',
      `The link below works once and expires in ${RESET_MINUTES} minutes.`,
      'If you did not ask for this, ignore this email. Your password stays the same.',
    ],
    button: { label: 'Choose a new password', url },
  });
  await audit({ user, action: 'PASSWORD_RESET_REQUESTED', ip });
};

/** Sends a "set your password" invitation to a newly created person. */
const sendInvitation = async ({ user, invitedBy = null }) => {
  const token = await issueToken({ user, purpose: 'invite' });
  const url = `${portalUrlFor(user.role)}/reset-password?token=${encodeURIComponent(token)}&invite=1`;
  const company = process.env.COMPANY_NAME || 'Spheronix Technology';
  const result = await sendEmail({
    to: user.email,
    subject: `You're invited to the ${company} attendance app`,
    heading: `Welcome, ${user.name}!`,
    paragraphs: [
      `An account has been created for you in the ${company} attendance app.`,
      `Use the button below to choose your password. The link expires in ${INVITE_HOURS} hours.`,
      user.role === 'employee'
        ? 'After that, sign in from your phone: your first phone sign-in registers it as your attendance device.'
        : 'After that, sign in from the website and set up your 6-digit code app when asked.',
    ],
    button: { label: 'Set my password', url },
  });
  await audit({ user, actor: invitedBy, action: 'USER_INVITED', metadata: { email: user.email, sent: result.sent } });
  return result;
};

const findValidToken = async (token) => {
  if (!token || typeof token !== 'string' || token.length > 200) return null;
  const record = await PasswordToken.findOne({ tokenHash: hashToken(token), usedAt: null, expiresAt: { $gt: new Date() } });
  return record;
};

/** Checks a link before showing the form. */
const checkToken = async (token) => {
  const record = await findValidToken(token);
  if (!record) return { valid: false };
  const user = await User.findById(record.userId).select('email name role isActive');
  if (!user || !user.isActive) return { valid: false };
  const [local, domain] = user.email.split('@');
  return { valid: true, purpose: record.purpose, name: user.name, emailHint: `${local.slice(0, 2)}***@${domain}` };
};

/** Makes any unused reset or invitation links for this person stop working. */
const cancelOpenLinks = (userId) => PasswordToken.deleteMany({ userId, usedAt: null });

/**
 * Sets the new password, uses up the link, and signs the person out of every other session.
 * @returns {{ ok: boolean, status?: number, message: string, role?: string }}
 */
const resetPassword = async ({ token, password, ip }) => {
  const problem = passwordProblem(password);
  if (problem) return { ok: false, status: 400, message: problem };

  const record = await findValidToken(token);
  if (!record) return { ok: false, status: 400, message: 'This link is invalid or has expired. Please ask for a new one.' };

  // Mark used first (atomically) so a link can't be used twice in parallel.
  const claimed = await PasswordToken.findOneAndUpdate({ _id: record._id, usedAt: null }, { usedAt: new Date() });
  if (!claimed) return { ok: false, status: 400, message: 'This link has already been used.' };

  const user = await User.findById(record.userId).select('+passwordHash');
  if (!user || !user.isActive) return { ok: false, status: 400, message: 'This account is not active. Contact your admin.' };

  user.passwordHash = password;
  user.forcePasswordChange = false;
  user.tokenVersion = (user.tokenVersion || 0) + 1;
  await user.save();
  await cancelOpenLinks(user._id);
  disconnectUser(user._id);

  await audit({ user, action: record.purpose === 'invite' ? 'PASSWORD_SET_FROM_INVITE' : 'PASSWORD_RESET_COMPLETED', ip });
  return { ok: true, message: 'Your password has been changed. You can sign in now.', role: user.role };
};

module.exports = { requestPasswordReset, sendInvitation, checkToken, resetPassword, cancelOpenLinks, passwordProblem, portalUrlFor, hashToken };
