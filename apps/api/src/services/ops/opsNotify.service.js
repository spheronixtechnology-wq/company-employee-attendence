'use strict';

/**
 * Slack messages. Every send is best effort: a Slack problem never breaks a plan, EOD or review.
 * Messages carry names and counts only, never student details.
 */
const registry = require('../../integrations/registry');
const settingsService = require('../opsSettings.service');
const opsLog = require('./opsLog.service');

const link = (s, path = '') => (s['portal.url'] ? `\n${String(s['portal.url']).replace(/\/+$/, '')}${path}` : '');

const dm = async (user, text) => {
  try {
    const slack = await registry.getAdapter('slack');
    const res = await slack.sendDirectMessage({ email: user.email, text });
    return { ok: res.ok !== false, reason: res.reason || null };
  } catch (err) {
    if (err.name !== 'AdapterOffError') await opsLog.record('slack', 'dm', { status: 'error', error: err.message });
    return { ok: false, reason: err.message };
  }
};

const channel = async (text) => {
  try {
    const s = await settingsService.getAll();
    const slack = await registry.getAdapter('slack');
    await slack.postToChannel({ channel: s['integrations.slack.digestChannel'], text });
    return { ok: true };
  } catch (err) {
    if (err.name !== 'AdapterOffError') await opsLog.record('slack', 'channel', { status: 'error', error: err.message });
    return { ok: false, reason: err.message };
  }
};

const taskRejected = async (user, task, note) => {
  const s = await settingsService.getAll();
  return dm(user, `Your task "${task.title}" (${task.day}) was not accepted.\nReason: ${note}${link(s)}`);
};

const reworkRequested = async (user, task, note) => {
  const s = await settingsService.getAll();
  return dm(user, `Your team lead asked for rework on "${task.title}" (${task.day}).\n${note ? `Note: ${note}` : ''}${link(s)}`);
};

const blockerRaised = async (user, task) => {
  const s = await settingsService.getAll();
  return channel(`:warning: ${user.name} is blocked on "${task.title}": ${task.blockerReason || 'no reason given'}${link(s)}`);
};

module.exports = { dm, channel, taskRejected, reworkRequested, blockerRaised, link };
