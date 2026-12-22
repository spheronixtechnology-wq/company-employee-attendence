const crypto = require('crypto');
const { stagingProblems } = require('./staging');

const validateEnv = () => {
  const requiredEnv = [
    'MONGODB_URI',
    'JWT_SECRET',
  ];

  requiredEnv.forEach((envVar) => {
    if (!process.env[envVar]) {
      console.error(`Error: Missing required environment variable: ${envVar}`);
      process.exit(1);
    }
  });

  // Throws on a badly formed key, so a typo is found at start-up and not at someone's login.
  require('../utils/secretBox').seal('check');
  if (process.env.NODE_ENV === 'production' && !process.env.MFA_ENCRYPTION_KEY) {
    console.warn('[WARN] MFA_ENCRYPTION_KEY is not set, so authenticator secrets are stored unencrypted. Create one with: openssl rand -hex 32');
  }

  const problems = stagingProblems();
  if (problems.length) {
    console.error(`Staging will not start:\n- ${problems.join('\n- ')}`);
    process.exit(1);
  }

  // Frappe HRMS Integration Keys - Provide graceful fallback with warning if not set
  if (!process.env.INTEGRATION_KEY_PEPPER_CURRENT) {
    process.env.INTEGRATION_KEY_PEPPER_CURRENT = 'v1';
  }

  if (!process.env.INTEGRATION_KEY_PEPPERS) {
    const fallbackPepper = crypto
      .createHash('sha256')
      .update(`${process.env.JWT_SECRET || 'spheronix_secret'}_integration_pepper_seed`)
      .digest('hex');
    process.env.INTEGRATION_KEY_PEPPERS = `v1:${fallbackPepper}`;
    console.warn(
      '⚠️ [WARN] INTEGRATION_KEY_PEPPERS is not set. Generated fallback pepper from JWT_SECRET to prevent server startup crash. Please configure INTEGRATION_KEY_PEPPERS in Render / environment settings.'
    );
  }
};

module.exports = validateEnv;
