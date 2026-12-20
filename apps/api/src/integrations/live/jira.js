'use strict';

/** Jira Cloud REST API v3. Env: JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN, JIRA_PROJECT_KEYS (comma list, optional). */
const { request, requireEnv, basic, trimSlash } = require('./http');
const { AdapterError } = require('../contracts');

const DONE_NAMES = ['done', 'closed', 'resolved'];
const CATEGORY = { new: 'todo', indeterminate: 'inprogress', done: 'done' };

/** Pure: Jira issue JSON -> JiraIssue. Exported for tests. */
const mapIssue = (raw) => {
  const f = raw.fields || {};
  const histories = (raw.changelog && raw.changelog.histories) || [];
  let reopenCount = 0;
  for (const h of histories) {
    for (const item of h.items || []) {
      if (item.field === 'status' && DONE_NAMES.includes(String(item.fromString).toLowerCase()) && !DONE_NAMES.includes(String(item.toString).toLowerCase())) {
        reopenCount += 1;
      }
    }
  }
  return {
    key: raw.key,
    summary: f.summary || '',
    status: (f.status && f.status.name) || 'Unknown',
    statusCategory: CATEGORY[f.status && f.status.statusCategory && f.status.statusCategory.key] || 'todo',
    assigneeAccountId: f.assignee ? f.assignee.accountId : null,
    resolvedAt: f.resolutiondate || null,
    project: (f.project && f.project.key) || String(raw.key).split('-')[0],
    reopenCount,
  };
};

const createJira = () => {
  const auth = () => {
    const [base, email, token] = requireEnv('Jira', ['JIRA_BASE_URL', 'JIRA_EMAIL', 'JIRA_API_TOKEN']);
    return { base: trimSlash(base), headers: { Authorization: basic(email, token) } };
  };
  return {
    async getIssue(key) {
      const { base, headers } = auth();
      const url = `${base}/rest/api/3/issue/${encodeURIComponent(key)}?fields=summary,status,assignee,resolutiondate,project&expand=changelog`;
      const res = await request('Jira', url, { headers });
      return res.notFound ? null : mapIssue(res.body);
    },
    async createBug({ projectKey, summary, lines, relatesTo }) {
      const { base, headers } = auth();
      const description = { type: 'doc', version: 1, content: lines.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })) };
      const res = await request('Jira', `${base}/rest/api/3/issue`, { method: 'POST', headers, body: { fields: { project: { key: projectKey }, issuetype: { name: 'Bug' }, summary: summary.slice(0, 250), description } } });
      if (!res.body || !res.body.key) throw new AdapterError('Jira did not create the bug.', { adapter: 'jira' });
      if (relatesTo) {
        // the bug exists either way, so a failed link must not make the tester create it twice
        await request('Jira', `${base}/rest/api/3/issueLink`, { method: 'POST', headers, body: { type: { name: 'Relates' }, inwardIssue: { key: res.body.key }, outwardIssue: { key: relatesTo } } }).catch((err) => console.warn('[ops] Jira link failed:', err.message));
      }
      return { key: res.body.key };
    },
    async listOpenIssuesFor({ accountId }) {
      const { base, headers } = auth();
      const projects = (process.env.JIRA_PROJECT_KEYS || '').split(',').map((s) => s.trim()).filter(Boolean);
      const safeId = String(accountId).replace(/"/g, '');
      const jql = [`assignee = "${safeId}"`, 'statusCategory != Done', projects.length ? `project in (${projects.map((p) => `"${p}"`).join(',')})` : null]
        .filter(Boolean)
        .join(' AND ');
      const res = await request('Jira', `${base}/rest/api/3/search/jql`, {
        method: 'POST',
        headers,
        body: { jql: `${jql} ORDER BY updated DESC`, fields: ['summary', 'status', 'assignee', 'resolutiondate', 'project'], maxResults: 50 },
      });
      return ((res.body && res.body.issues) || []).map(mapIssue);
    },
  };
};

module.exports = { createJira, mapIssue };
