/**
 * Error alerts: posts server crashes and 500 errors to a Slack channel so the team hears about
 * a problem before staff do. Free (Slack incoming webhook). Set ALERT_SLACK_WEBHOOK_URL.
 * The same error is sent at most once every 10 minutes, so an outage doesn't flood the channel.
 */
const { cleanText } = require('../utils/logger');

const SEEN = new Map();
const QUIET_MS = 10 * 60 * 1000;

const alertError = async (title, err, extra = {}) => {
  const url = process.env.ALERT_SLACK_WEBHOOK_URL;
  if (!url || process.env.NODE_ENV === 'test') return;
  const key = `${title}|${err?.message || err}`.slice(0, 300);
  const last = SEEN.get(key);
  if (last && Date.now() - last < QUIET_MS) return;
  SEEN.set(key, Date.now());
  if (SEEN.size > 500) SEEN.clear();
  const env = process.env.APP_ENV || process.env.NODE_ENV || 'unknown';
  const where = Object.entries(extra).map(([k, v]) => `${k}: ${v}`).join(' · ');
  const text = `:rotating_light: *${title}* (${env})\n${cleanText(String(err?.message || err)).slice(0, 500)}${where ? `\n${where}` : ''}`;
  try {
    await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
  } catch (e) {
    console.error('[Alert] Could not post to Slack:', e.message);
  }
};

/** Process-wide hooks: unexpected crashes are reported, then the process exits so PM2 restarts it. */
const installProcessHooks = () => {
  process.on('unhandledRejection', (reason) => {
    console.error('[unhandledRejection]', reason);
    alertError('Unhandled promise rejection', reason);
  });
  process.on('uncaughtException', (err) => {
    console.error('[uncaughtException]', err);
    alertError('API crashed and is restarting', err).finally(() => setTimeout(() => process.exit(1), 500));
  });
};

module.exports = { alertError, installProcessHooks };
