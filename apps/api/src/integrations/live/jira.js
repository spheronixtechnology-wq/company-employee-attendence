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
    assigneeName: f.assignee ? f.assignee.displayName || null : null,
    resolvedAt: f.resolutiondate || null,
    updatedAt: f.updated || null,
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
    /**
     * The Jira account that owns `email`, or null. Email only, never a name: Jira's user search also
     * matches hidden emails, so a hidden email is accepted; a shown email must be the same address.
     * Exactly one active person must match, so a shared or ambiguous address links nobody.
     */
    async findAccountByEmail(email) {
      const clean = String(email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return null;
      const { base, headers } = auth();
      const res = await request('Jira', `${base}/rest/api/3/user/search?query=${encodeURIComponent(clean)}&maxResults=10`, { headers });
      const people = (Array.isArray(res.body) ? res.body : []).filter(
        (u) => u.accountType === 'atlassian' && u.active !== false && (!u.emailAddress || String(u.emailAddress).trim().toLowerCase() === clean),
      );
      return people.length === 1 ? people[0].accountId : null;
    },
    /** Every active person's Jira account ID (no emails: Jira hides most). One call, up to 1000 people. */
    async listAccountIds() {
      const { base, headers } = auth();
      const res = await request('Jira', `${base}/rest/api/3/users/search?startAt=0&maxResults=1000`, { headers });
      return (Array.isArray(res.body) ? res.body : []).filter((u) => u.accountType === 'atlassian' && u.active !== false).map((u) => u.accountId);
    },
    // ── Hand-over: check first (listMoves, canAssign), then write (moveIssue, assignIssue, addComment) ──
    /** The stages this ticket can move to right now: [{ id, to, category }]. Match on `to`, the stage name. */
    async listMoves(key) {
      const { base, headers } = auth();
      const res = await request('Jira', `${base}/rest/api/3/issue/${encodeURIComponent(key)}/transitions`, { headers });
      if (res.notFound) return [];
      return ((res.body && res.body.transitions) || []).map((t) => ({ id: t.id, to: t.to && t.to.name, category: CATEGORY[t.to && t.to.statusCategory && t.to.statusCategory.key] || 'todo' }));
    },
    async moveIssue(key, moveId) {
      const { base, headers } = auth();
      await request('Jira', `${base}/rest/api/3/issue/${encodeURIComponent(key)}/transitions`, { method: 'POST', headers, body: { transition: { id: String(moveId) } }, notFound: [] });
    },
    async assignIssue(key, accountId) {
      const { base, headers } = auth();
      await request('Jira', `${base}/rest/api/3/issue/${encodeURIComponent(key)}/assignee`, { method: 'PUT', headers, body: { accountId }, notFound: [] });
    },
    async addComment(key, text) {
      const { base, headers } = auth();
      const paragraphs = String(text).split('\n').filter(Boolean).map((line) => ({ type: 'paragraph', content: [{ type: 'text', text: line }] }));
      await request('Jira', `${base}/rest/api/3/issue/${encodeURIComponent(key)}/comment`, { method: 'POST', headers, body: { body: { type: 'doc', version: 1, content: paragraphs } }, notFound: [] });
    },
    /** True when Jira would accept `accountId` as this ticket's assignee. */
    async canAssign(key, accountId) {
      const { base, headers } = auth();
      const res = await request('Jira', `${base}/rest/api/3/user/assignable/search?issueKey=${encodeURIComponent(key)}&accountId=${encodeURIComponent(accountId)}`, { headers });
      return Array.isArray(res.body) && res.body.some((u) => u.accountId === accountId);
    },
    /**
     * My Day board: tickets assigned to `accountId`, plus `keys` (tickets this person handed on),
     * that are open or reached Done in the last `doneDays` days. At most 200.
     */
    async listBoardIssuesFor({ accountId, keys = [], doneDays = 7 }) {
      const { base, headers } = auth();
      const projects = (process.env.JIRA_PROJECT_KEYS || '').split(',').map((s) => s.trim()).filter(Boolean);
      const safeKeys = keys.map((k) => String(k).toUpperCase()).filter((k) => /^[A-Z][A-Z0-9_]+-\d+$/.test(k));
      const who = [`assignee = "${String(accountId).replace(/"/g, '')}"`, safeKeys.length ? `key in (${safeKeys.join(',')})` : null].filter(Boolean).join(' OR ');
      const days = Math.max(1, Math.min(30, Number(doneDays) || 7));
      const jql = [`(${who})`, `(statusCategory != Done OR statusCategoryChangedDate >= -${days}d)`, projects.length ? `project in (${projects.map((p) => `"${p}"`).join(',')})` : null]
        .filter(Boolean)
        .join(' AND ');
      const out = [];
      let nextPageToken;
      for (let page = 0; page < 2; page += 1) {
        const res = await request('Jira', `${base}/rest/api/3/search/jql`, {
          method: 'POST',
          headers,
          body: { jql: `${jql} ORDER BY updated DESC`, fields: ['summary', 'status', 'assignee', 'resolutiondate', 'project', 'updated'], maxResults: 100, ...(nextPageToken ? { nextPageToken } : {}) },
        });
        out.push(...((res.body && res.body.issues) || []).map(mapIssue));
        nextPageToken = res.body && res.body.nextPageToken;
        if (!nextPageToken || (res.body && res.body.isLast)) break;
      }
      return out;
    },
    /** Open tickets of several people in one search (Ops Today). At most 5 pages of 100. */
    async listOpenIssuesForMany({ accountIds }) {
      const ids = [...new Set((accountIds || []).map((id) => String(id).replace(/"/g, '')).filter(Boolean))];
      if (!ids.length) return [];
      const { base, headers } = auth();
      const projects = (process.env.JIRA_PROJECT_KEYS || '').split(',').map((s) => s.trim()).filter(Boolean);
      const jql = [`assignee in (${ids.map((id) => `"${id}"`).join(',')})`, 'statusCategory != Done', projects.length ? `project in (${projects.map((p) => `"${p}"`).join(',')})` : null]
        .filter(Boolean)
        .join(' AND ');
      const out = [];
      let nextPageToken;
      for (let page = 0; page < 5; page += 1) {
        const res = await request('Jira', `${base}/rest/api/3/search/jql`, {
          method: 'POST',
          headers,
          body: { jql: `${jql} ORDER BY updated DESC`, fields: ['summary', 'status', 'assignee', 'resolutiondate', 'project', 'updated'], maxResults: 100, ...(nextPageToken ? { nextPageToken } : {}) },
        });
        out.push(...((res.body && res.body.issues) || []).map(mapIssue));
        nextPageToken = res.body && res.body.nextPageToken;
        if (!nextPageToken || (res.body && res.body.isLast)) break;
      }
      return out;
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
