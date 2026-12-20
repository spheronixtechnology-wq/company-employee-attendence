'use strict';

/**
 * Slack. Env: SLACK_BOT_TOKEN (scopes chat:write, users:read, users:read.email) for direct messages,
 * and either SLACK_WEBHOOK_URL (incoming webhook) or the bot token + Settings channel for the digest.
 *
 * SLACK_REDIRECT_TO_EMAIL (testing only): every message, direct or channel, goes to this one person
 * instead, marked with whom it was meant for. Nobody else receives anything.
 */
const { request } = require('./http');
const { AdapterError } = require('../contracts');

const emailToId = new Map();

const api = async (method, token, body) => {
  const res = await request('Slack', `https://slack.com/api/${method}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body });
  if (!res.body || res.body.ok !== true) {
    const err = (res.body && res.body.error) || 'unknown_error';
    throw new AdapterError(`Slack ${method} failed: ${err}.`, { adapter: 'slack', retryable: err === 'ratelimited' });
  }
  return res.body;
};

const redirectTo = () => (process.env.SLACK_REDIRECT_TO_EMAIL || '').trim();

const createSlack = () => {
  const sendDirectMessage = async ({ email, text }) => {
    const token = process.env.SLACK_BOT_TOKEN;
    if (!token) throw new AdapterError('Slack direct messages need SLACK_BOT_TOKEN in .env.', { adapter: 'slack', retryable: false });
    if (redirectTo() && email !== redirectTo()) {
      text = `[Test: meant for ${email}]\n${text}`;
      email = redirectTo();
    }
    let id = emailToId.get(email);
    if (!id) {
      const res = await request('Slack', `https://slack.com/api/users.lookupByEmail?email=${encodeURIComponent(email)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.body || !res.body.ok) return { ok: false, reason: `No Slack user with email ${email}` };
      id = res.body.user.id;
      emailToId.set(email, id);
    }
    await api('chat.postMessage', token, { channel: id, text });
    return { ok: true };
  };
  return {
    sendDirectMessage,
    async postToChannel({ channel, text }) {
      if (redirectTo()) return sendDirectMessage({ email: redirectTo(), text: `[Test: meant for channel ${channel || '(not set)'}]\n${text}` });
      if (process.env.SLACK_WEBHOOK_URL) {
        const res = await fetch(process.env.SLACK_WEBHOOK_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text }),
          signal: AbortSignal.timeout(10000),
        }).catch((e) => {
          throw new AdapterError('Slack webhook could not be reached.', { adapter: 'slack', cause: e });
        });
        if (!res.ok) throw new AdapterError(`Slack webhook returned HTTP ${res.status}.`, { adapter: 'slack' });
        return { ok: true };
      }
      const token = process.env.SLACK_BOT_TOKEN;
      if (!token || !channel)
        throw new AdapterError('Set SLACK_WEBHOOK_URL, or SLACK_BOT_TOKEN plus the digest channel in Settings.', { adapter: 'slack', retryable: false });
      await api('chat.postMessage', token, { channel, text });
      return { ok: true };
    },
  };
};

module.exports = { createSlack };
