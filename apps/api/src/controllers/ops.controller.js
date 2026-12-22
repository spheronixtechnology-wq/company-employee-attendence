'use strict';

const plan = require('../services/ops/opsPlan.service');
const verification = require('../services/ops/opsVerification.service');
const team = require('../services/ops/opsTeam.service');
const scores = require('../services/ops/opsScore.service');
const report = require('../services/ops/opsReport.service');
const notify = require('../services/ops/opsNotify.service');
const digest = require('../services/ops/opsDigest.service');
const storage = require('../services/ops/opsStorage');
const registry = require('../integrations/registry');
const OpsTask = require('../models/OpsTask');
const User = require('../models/User');
const { assertCanSee } = require('../services/ops/opsPeople.service');
const { OpsError } = require('../services/ops/opsErrors');
const { success } = require('../utils/response');

/** Wraps a handler: OpsError/SettingsError -> its status with a plain message; anything else -> 500. */
const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err && (err.name === 'OpsError' || err.name === 'SettingsError')) {
      return res.status(err.status || 400).json({ success: false, message: err.message });
    }
    console.error('[ops] unexpected error:', err);
    return res.status(500).json({ success: false, message: 'Something went wrong. Please try again.' });
  }
};

const ip = (req) => ({ ipAddress: req.ip });

// ── Employee (own data) ──────────────────────────────────────────────────────
const me = {
  today: wrap(async (req, res) => success(res, 'Today', await plan.getToday(req.user))),

  submitPlan: wrap(async (req, res) => success(res, 'Plan saved', await plan.submitPlan(req.user, req.body))),

  updateTask: wrap(async (req, res) => {
    const { task, becameBlocked } = await plan.updateTask(req.user, req.params.id, req.body);
    if (becameBlocked) await notify.blockerRaised(req.user, task);
    return success(res, 'Task updated', { task });
  }),

  uploadProof: wrap(async (req, res) => {
    if (!req.file) throw new OpsError('Attach a file (image or PDF, up to 2 MB).');
    const att = await storage.saveProof(req.user._id, req.params.id, req.file);
    return success(res, 'Proof uploaded', { task: await plan.setAttachment(req.user, req.params.id, att) });
  }),

  submitEod: wrap(async (req, res) => {
    const out = await plan.submitEod(req.user, req.body);
    for (const t of out.blockedNow) await notify.blockerRaised(req.user, t);
    // verify right away so the employee sees results; anything slow is finished by the sync job
    await Promise.race([verification.verifyMany(out.toVerify), new Promise((r) => setTimeout(r, 8000))]);
    const fresh = await plan.loadDay(req.user._id, out.plan.day);
    return success(res, 'EOD report submitted', fresh);
  }),

  history: wrap(async (req, res) => {
    const to = String(req.query.to || '').match(/^\d{4}-\d{2}-\d{2}$/) ? req.query.to : new Date().toISOString().slice(0, 10);
    const from = String(req.query.from || '').match(/^\d{4}-\d{2}-\d{2}$/) ? req.query.from : new Date(Date.now() - 13 * 86400000).toISOString().slice(0, 10);
    return success(res, 'History', { days: await plan.getHistory(req.user._id, { from, to }) });
  }),

  score: wrap(async (req, res) => success(res, 'Score', await scores.myScore(req.user, { period: req.query.period || 'week', key: req.query.key || null }))),

  callsToday: wrap(async (req, res) => success(res, "Today's numbers", await require('../services/ops/opsCallsToday.service').callsToday(req.user))),

  jiraBoard: wrap(async (req, res) => success(res, 'My tickets', await require('../services/ops/opsMyJira.service').getBoard(req.user))),

  /** POST /me/jira/:key/(start|send-to-testing|pass|fail) */
  handover: wrap(async (req, res) => {
    const action = { start: 'start', 'send-to-testing': 'toTesting', pass: 'pass', fail: 'fail' }[req.params.action];
    if (!action) throw new OpsError('Unknown action.', 404);
    const out = await require('../services/ops/opsHandover.service').act(req.user, req.params.key, action, req.body || {});
    success(res, out.message, out);
  }),

  handoverPeople: wrap(async (req, res) => success(res, 'People', await require('../services/ops/opsHandover.service').peopleFor(req.user, req.query.key))),

  jiraIssues: wrap(async (req, res) => {
    if (!req.user.jiraAccountId) {
      const { accountId, why } = await require('../services/ops/opsJiraLink.service').linkOneByEmail(req.user);
      if (!accountId) {
        const note = {
          nomatch: 'Your Jira account is not linked yet: no Jira account uses your email. Ask the admin, or type the ticket key.',
          off: 'Jira is not connected yet; type the ticket key.',
          error: 'Your Jira account is not linked yet and Jira did not respond; type the ticket key.',
        }[why];
        return success(res, 'Jira not linked', { issues: [], note });
      }
      req.user.jiraAccountId = accountId;
    }
    try {
      const jira = await registry.getAdapter('jira');
      return success(res, 'Open tickets', { issues: await jira.listOpenIssuesFor({ accountId: req.user.jiraAccountId }) });
    } catch (err) {
      return success(res, 'Jira unavailable', { issues: [], note: err.name === 'AdapterOffError' ? 'Jira is not connected yet; type the ticket key.' : 'Jira did not respond; type the ticket key.' });
    }
  }),
};

// ── Proof file (owner or a reviewer who can see the owner) ───────────────────
const proofUrl = wrap(async (req, res) => {
  const task = await OpsTask.findById(req.params.id).lean();
  if (!task || !task.attachment || !task.attachment.key) throw new OpsError('No proof file for this task.', 404);
  await assertCanSee(req.user, task.userId);
  return success(res, 'Proof link', { url: await storage.signedUrl(task.attachment.key), name: task.attachment.name });
});

// ── Admin and team leads ─────────────────────────────────────────────────────
const lead = {
  today: wrap(async (req, res) => success(res, 'Team today', await team.getTeamToday(req.user, { day: /^\d{4}-\d{2}-\d{2}$/.test(req.query.day || '') ? req.query.day : null }))),
  inbox: wrap(async (req, res) => success(res, 'Inbox', await team.getInbox(req.user, { kind: req.query.kind || 'all' }))),
  review: wrap(async (req, res) => success(res, 'Saved', { task: await verification.reviewTask(req.user, req.params.id, req.body || {}, ip(req)) })),
  leadApproval: wrap(async (req, res) => success(res, 'Saved', { task: await verification.leadDecision(req.user, req.params.id, req.body || {}, ip(req)) })),
  comment: wrap(async (req, res) => success(res, 'Comment added', { task: await verification.addComment(req.user, req.params.id, req.body && req.body.text) })),
  blocker: wrap(async (req, res) => success(res, 'Blocker updated', { task: await verification.updateBlocker(req.user, req.params.id, req.body || {}, ip(req)) })),
  recheck: wrap(async (req, res) => {
    const task = await OpsTask.findById(req.params.id).lean();
    if (!task) throw new OpsError('Task not found.', 404);
    await assertCanSee(req.user, task.userId);
    return success(res, 'Re-checked', { result: await verification.verifyTask(task._id) });
  }),
  remind: wrap(async (req, res) => {
    const { userId, kind } = req.body || {};
    if (!['plan', 'eod'].includes(kind)) throw new OpsError('kind must be plan or eod.');
    await assertCanSee(req.user, userId);
    return success(res, 'Reminder sent', await digest.sendReminders(kind, { only: userId }));
  }),
  personDay: wrap(async (req, res) => {
    await assertCanSee(req.user, req.params.userId);
    const day = /^\d{4}-\d{2}-\d{2}$/.test(req.query.day || '') ? req.query.day : null;
    const u = await User.findById(req.params.userId).select('name').lean();
    const out = await plan.getHistory(req.params.userId, { from: day || '0000-00-00', to: day || '9999-99-99' });
    return success(res, 'Day', { person: u, days: day ? out : out.slice(0, 14) });
  }),
  jiraWork: wrap(async (req, res) => success(res, 'Team Jira work', await require('../services/ops/opsTeamJira.service').teamJiraWork(req.user))),
  handovers: wrap(async (req, res) => success(res, 'Recent hand-overs', await require('../services/ops/opsHandover.service').teamHandovers(req.user))),
  testingQueue: wrap(async (req, res) => success(res, 'Waiting for a tester', await require('../services/ops/opsHandover.service').testingQueue(req.user))),
  assignTester: wrap(async (req, res) => {
    const out = await require('../services/ops/opsHandover.service').assignTester(req.user, req.params.key, req.body || {});
    success(res, out.message, out);
  }),
  scorecard: wrap(async (req, res) => success(res, 'Scorecard', await scores.scorecard(req.user, { period: req.query.period || 'week', key: req.query.key || null }))),
  weeklyChecks: wrap(async (req, res) => success(res, 'Weekly checks', { rows: await scores.getWeeklyChecks(req.user, req.query.week) })),
  setWeeklyChecks: wrap(async (req, res) => success(res, 'Saved', { row: await scores.setWeeklyChecks(req.user, req.body || {}, ip(req)) })),
  monthlyPdf: wrap(async (req, res) => {
    const month = String(req.query.month || '');
    if (!/^\d{4}-\d{2}$/.test(month)) throw new OpsError('Give the month as YYYY-MM.');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="ops-report-${month}.pdf"`);
    await report.monthlyPdf(req.user, month, res);
  }),
};

module.exports = { me, lead, proofUrl, wrap };
