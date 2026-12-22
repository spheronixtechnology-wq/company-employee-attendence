'use strict';

/**
 * "Jira work" on Ops Today: the open Jira tickets of everyone the viewer may see, read live from
 * Jira in one search, whether or not the tickets are in anyone's plan. Same team rules as the rest
 * of Ops Today (admin: everyone, team lead: their teams, never themselves).
 *
 * Answers are kept for 60 seconds per set of people, so many open pages do not hammer Jira.
 * Jira off or down never fails the page: it returns available: false with a note.
 */
const registry = require('../../integrations/registry');
const { visibleUsers } = require('./opsPeople.service');

const CACHE_MS = 60 * 1000;
const cache = new Map(); // key -> { at, issues }

const clearJiraWorkCache = () => cache.clear();

const browseUrl = (key) => {
  const base = String(process.env.JIRA_BASE_URL || '').replace(/\/+$/, '');
  return base ? `${base}/browse/${encodeURIComponent(key)}` : null;
};

const fetchIssues = async (accountIds) => {
  const key = [...accountIds].sort().join(',');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return { issues: hit.issues, checkedAt: new Date(hit.at) };
  const jira = await registry.getAdapter('jira');
  const issues = await jira.listOpenIssuesForMany({ accountIds });
  const at = Date.now();
  cache.set(key, { at, issues });
  return { issues, checkedAt: new Date(at) };
};

const teamJiraWork = async (viewer) => {
  const users = await visibleUsers(viewer);
  const linked = users.filter((u) => u.jiraAccountId);
  const unlinked = users.filter((u) => !u.jiraAccountId).map((u) => u.name);
  const person = (u, issues) => ({ _id: u._id, name: u.name, team: (u.teamId && u.teamId.name) || null, role: u.role, issues });
  const base = { available: true, note: null, unlinked, checkedAt: new Date() };

  if (!linked.length) {
    return { ...base, people: [], totals: { todo: 0, inprogress: 0, open: 0 }, note: unlinked.length ? 'Nobody here is linked to Jira yet.' : null };
  }

  let issues;
  let checkedAt;
  try {
    ({ issues, checkedAt } = await fetchIssues(linked.map((u) => u.jiraAccountId)));
  } catch (err) {
    const note = err.name === 'AdapterOffError' ? 'Jira is not connected. The admin can switch it on in Ops Connections.' : 'Jira did not respond. Try again in a minute.';
    return { ...base, available: false, note, people: linked.map((u) => person(u, [])), totals: { todo: 0, inprogress: 0, open: 0 } };
  }

  const byAccount = new Map();
  for (const i of issues) {
    const list = byAccount.get(i.assigneeAccountId) || [];
    list.push({ key: i.key, summary: i.summary, status: i.status, statusCategory: i.statusCategory, project: i.project, updatedAt: i.updatedAt || null, url: browseUrl(i.key) });
    byAccount.set(i.assigneeAccountId, list);
  }
  const people = linked
    .map((u) => person(u, byAccount.get(u.jiraAccountId) || []))
    .sort((a, b) => b.issues.length - a.issues.length || a.name.localeCompare(b.name));
  const all = people.flatMap((p) => p.issues);
  const totals = {
    todo: all.filter((i) => i.statusCategory === 'todo').length,
    inprogress: all.filter((i) => i.statusCategory === 'inprogress').length,
    open: all.length,
  };
  return { ...base, checkedAt, people, totals };
};

module.exports = { teamJiraWork, clearJiraWorkCache };
