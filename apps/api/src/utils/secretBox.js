const crypto = require('crypto');

/**
 * Encrypts authenticator (TOTP) secrets before they are stored, with AES-256-GCM.
 *
 * MFA_ENCRYPTION_KEY: 32 random bytes as 64 hex characters (openssl rand -hex 32).
 * It is a separate key on purpose: if it were derived from JWT_SECRET, rotating that secret
 * would lock every admin and manager out. Without the key, secrets are stored as before
 * (config/env.js warns in production), and old plain-text values keep working once it is set.
 */
const PREFIX = 'enc:v1:';

const getKey = () => {
  const hex = process.env.MFA_ENCRYPTION_KEY;
  if (!hex) return null;
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error('MFA_ENCRYPTION_KEY must be 64 hex characters (openssl rand -hex 32).');
  return Buffer.from(hex, 'hex');
};

const isSealed = (value) => typeof value === 'string' && value.startsWith(PREFIX);

const seal = (plain) => {
  const key = getKey();
  if (!plain || !key || isSealed(plain)) return plain;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
};

const open = (value) => {
  if (!isSealed(value)) return value;
  const key = getKey();
  if (!key) throw new Error('MFA_ENCRYPTION_KEY is missing, but stored MFA secrets are encrypted.');
  const raw = Buffer.from(value.slice(PREFIX.length), 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
};

module.exports = { seal, open, isSealed, isConfigured: () => !!process.env.MFA_ENCRYPTION_KEY };
