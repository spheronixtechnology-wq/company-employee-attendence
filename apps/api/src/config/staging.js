/**
 * Keeps the staging site away from real people and real data. Active only when APP_ENV=staging.
 * The API refuses to start if a staging setting points at something live.
 */
const { describeTarget } = require('../migrations/ops_phase0');

const isStaging = (env = process.env) => env.APP_ENV === 'staging';
const TEST_NAME = /staging|test|demo/i;

/** @returns {string[]} problems that must be fixed before staging may start */
const stagingProblems = (env = process.env) => {
  if (!isStaging(env)) return [];
  const problems = [];
  const { db } = describeTarget(env.MONGODB_URI || '');
  if (!TEST_NAME.test(db || '')) problems.push(`MONGODB_URI uses the database "${db || 'unnamed'}". Its name must contain staging, test or demo.`);
  if (env.COOKIE_DOMAIN) problems.push('COOKIE_DOMAIN must be empty, or staging logins would clash with production logins.');
  if (/^rzp_live/.test(env.RAZORPAY_KEY_ID || '')) problems.push('RAZORPAY_KEY_ID is a live key. Use a test key (rzp_test_...).');
  if (env.SUPABASE_URL && !TEST_NAME.test(env.SUPABASE_BUCKET_NAME || '')) problems.push('SUPABASE_BUCKET_NAME must be a separate bucket whose name contains staging, test or demo.');
  const noAddress = ['FRONTEND_ADMIN_URL', 'FRONTEND_MANAGER_URL', 'FRONTEND_EMPLOYEE_URL'].filter((k) => !env[k]);
  if (noAddress.length) problems.push(`${noAddress.join(', ')} must be set, or links in emails would open the live website.`);
  return problems;
};

/** On staging a tool set to "live" runs as "mock", unless it is named in STAGING_LIVE_TOOLS (for example: slack). */
const safeMode = (tool, mode, env = process.env) => {
  if (mode !== 'live' || !isStaging(env)) return mode;
  const allowed = (env.STAGING_LIVE_TOOLS || '').split(',').map((s) => s.trim());
  return allowed.includes(tool) ? mode : 'mock';
};

module.exports = { isStaging, stagingProblems, safeMode };
