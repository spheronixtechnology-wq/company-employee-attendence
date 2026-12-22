'use strict';

/**
 * My Day ticket board: the person's Jira tickets in four columns (To Do, In Progress, Testing,
 * Done in the last few days), plus tickets they sent to testing that now sit with someone else.
 *
 * Columns follow the stage name, not only Jira's category: Testing is "in progress" to Jira, so
 * stages listed in handover.testingStatuses get their own column. Unknown stages fall back to
 * their category, so no ticket disappears.
 */
const registry = require('../../integrations/registry');
const settingsService = require('../opsSettings.service');
const OpsHandover = require('../../models/OpsHandover');

const CACHE_MS = 60 * 1000;
const cache = new Map(); // userId -> { at, data }
const clearBoardCache = (userId) => (userId ? cache.delete(String(userId)) : cache.clear());

const COLUMNS = [
  ['todo', 'To Do'],
  ['inprogress', 'In Progress'],
  ['testing', 'Testing'],
  ['done', 'Done'],
];

const browseUrl = (key) => {
  const base = String(process.env.JIRA_BASE_URL || '').replace(/\/+$/, '');
  return base ? `${base}/browse/${encodeURIComponent(key)}` : null;
};

const lower = (list) => (list || []).map((s) => String(s).trim().toLowerCase());

/** Pure: which column a ticket belongs in. */
const columnOf = (issue, testingNames) => {
  if (issue.statusCategory === 'done') return 'done';
  if (lower(testingNames).includes(String(issue.status || '').trim().toLowerCase())) return 'testing';
  return issue.statusCategory === 'inprogress' ? 'inprogress' : 'todo';
};

const emptyColumns = () => COLUMNS.map(([key, name]) => ({ key, name, issues: [] }));

const getBoard = async (user) => {
  if (!user.jiraAccountId) {
    const { accountId } = await require('./opsJiraLink.service').linkOneByEmail(user);
    if (accountId) user.jiraAccountId = accountId;
  }
  if (!user.jiraAccountId) {
    return { linked: false, available: false, note: 'Your Jira account is not linked yet. It links by itself when your portal email is the same as your Jira email.', columns: emptyColumns(), checkedAt: new Date() };
  }
  const hit = cache.get(String(user._id));
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;

  const s = await settingsService.getAll();
  const since = new Date(Date.now() - 30 * 86400000);
  const handedOn = await OpsHandover.find({ byUserId: user._id, action: 'toTesting', createdAt: { $gte: since } }).select('jiraKey').lean();
  const keys = [...new Set(handedOn.map((h) => h.jiraKey))];

  let issues;
  try {
    const jira = await registry.getAdapter('jira');
    issues = await jira.listBoardIssuesFor({ accountId: user.jiraAccountId, keys, doneDays: s['handover.doneDays'] });
  } catch (err) {
    const note = err.name === 'AdapterOffError' ? 'Jira is not connected yet. Ask the admin.' : 'Jira did not respond. Try again in a minute.';
    return { linked: true, available: false, note, columns: emptyColumns(), checkedAt: new Date() };
  }

  const columns = emptyColumns();
  const byKey = Object.fromEntries(columns.map((c) => [c.key, c]));
  for (const i of issues) {
    const mine = i.assigneeAccountId === user.jiraAccountId;
    const column = columnOf(i, s['handover.testingStatuses']);
    byKey[column].issues.push({
      key: i.key,
      summary: i.summary,
      status: i.status,
      statusCategory: i.statusCategory,
      project: i.project,
      mine,
      assigneeName: mine ? null : i.assigneeName || (i.assigneeAccountId ? 'someone else' : 'nobody'),
      // sent to the Testing team and no tester assigned yet
      waitingForTester: column === 'testing' && !i.assigneeAccountId,
      updatedAt: i.updatedAt || null,
      url: browseUrl(i.key),
    });
  }
  const data = { linked: true, available: true, note: null, columns, checkedAt: new Date(), handover: !!s['modules.handover'] };
  cache.set(String(user._id), { at: Date.now(), data });
  return data;
};

module.exports = { getBoard, clearBoardCache, columnOf, COLUMNS };
