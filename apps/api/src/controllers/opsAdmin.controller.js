'use strict';

const User = require('../models/User');
const registry = require('../integrations/registry');
const opsLog = require('../services/ops/opsLog.service');
const scores = require('../services/ops/opsScore.service');
const settingsService = require('../services/opsSettings.service');
const { runJobNow } = require('../jobs/opsJobs');
const { roleFor, PARTICIPANT_ROLES } = require('../services/ops/opsPeople.service');
const { wrap } = require('./ops.controller');
const { success } = require('../utils/response');
const { OpsError } = require('../services/ops/opsErrors');
const { ADAPTER_NAMES } = require('../config/opsDefaults');

// Which .env keys each live connection needs. Only "is it set" is ever returned, never the value.
const ENV_KEYS = {
  jira: ['JIRA_BASE_URL', 'JIRA_EMAIL', 'JIRA_API_TOKEN', 'JIRA_WEBHOOK_SECRET'],
  github: ['GITHUB_TOKEN', 'GITHUB_REPOS', 'GITHUB_WEBHOOK_SECRET', 'GITHUB_RELEASE_TOKEN'],
  calls: ['CALLS_API_BASE_URL', 'CALLS_API_KEY'],
  razorpay: ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET'],
  lms: ['LMS_API_BASE_URL', 'LMS_API_KEY'],
  slack: ['SLACK_BOT_TOKEN', 'SLACK_WEBHOOK_URL'],
};

const integrations = wrap(async (req, res) => {
  const logs = await opsLog.list();
  const out = [];
  for (const name of ADAPTER_NAMES) {
    out.push({
      name,
      mode: await registry.getMode(name),
      env: ENV_KEYS[name].map((k) => ({ key: k, set: !!process.env[k] })),
      logs: logs.filter((l) => l.source === name),
    });
  }
  return success(res, 'Connections', { integrations: out, jobs: logs.filter((l) => !ADAPTER_NAMES.includes(l.source)) });
});

/** Small live test call per connection, to check keys without waiting for real work. */
const testIntegration = wrap(async (req, res) => {
  const { name } = req.params;
  if (!ADAPTER_NAMES.includes(name)) throw new OpsError('Unknown connection.', 404);
  const started = Date.now();
  try {
    const a = await registry.getAdapter(name);
    const probes = {
      jira: () => a.getIssue('SPX-1'),
      github: () => a.findLinkedWork({ issueKey: 'SPX-1' }),
      calls: () => a.getDailySummary({ agentId: 'connection-test', day: new Date().toISOString().slice(0, 10) }),
      razorpay: () => a.getPayment('pay_connectiontest0'),
      lms: () => a.listUploads({ userRef: req.user.email, from: '2000-01-01', to: '2000-01-01' }),
      slack: () => a.sendDirectMessage({ email: req.user.email, text: 'Spheronix Ops Portal: Slack connection test.' }),
    };
    await probes[name]();
    await opsLog.record(name, 'test', { status: 'ok', stats: { ms: Date.now() - started } });
    return success(res, 'Connection works', { ok: true, ms: Date.now() - started });
  } catch (err) {
    if (err.name !== 'AdapterError' && err.name !== 'AdapterOffError') throw err;
    await opsLog.record(name, 'test', { status: err.name === 'AdapterOffError' ? 'off' : 'error', error: err.message });
    return success(res, 'Connection failed', { ok: false, message: err.message });
  }
});

const people = wrap(async (req, res) => {
  const s = await settingsService.getAll();
  const users = await User.find({ deletedAt: null, role: { $in: PARTICIPANT_ROLES } })
    .select('name email role isActive teamId designation jiraAccountId githubUsername callsAgentId')
    .populate('teamId', 'name')
    .sort({ isActive: -1, name: 1 })
    .lean();
  return success(res, 'People', { people: users.map((u) => ({ ...u, team: u.teamId ? u.teamId.name : null, scoreRole: roleFor(u, s) })) });
});

const reminders = wrap(async (req, res) => success(res, 'Reminders', { reminders: await scores.listReminders(req.query.status || 'open') }));
const closeReminder = wrap(async (req, res) => success(res, 'Done', { reminder: await scores.closeReminder(req.user, req.params.id, req.body && req.body.note) }));

const runJob = wrap(async (req, res) => {
  try {
    return success(res, 'Job finished', { result: await runJobNow(req.params.job) });
  } catch (err) {
    if (err.status === 400) throw new OpsError(err.message);
    throw err;
  }
});

const pipeline = wrap(async (req, res) => {
  const days = Number(req.query.days);
  return success(res, 'Delivery', await require('../services/ops/opsPipeline.service').metrics({ days: [7, 28, 84].includes(days) ? days : 28 }));
});

module.exports = { pipeline, integrations, testIntegration, people, reminders, closeReminder, runJob, ENV_KEYS };
