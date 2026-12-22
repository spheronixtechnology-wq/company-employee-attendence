'use strict';

/**
 * Mock adapters for tests and for trying the portal before real keys exist.
 *
 * Explicit data: push into `state.<tool>` (tests do this).
 * Demo data (when `fallback` is on, the default outside tests), predictable so you can try every outcome:
 *   Jira      ticket number ending in 7 (SPX-17) -> In Progress; any other (SPX-12) -> Done
 *   GitHub    ticket number ending in 3 (SPX-13) -> no commit or PR; otherwise a commit by the task owner
 *             pull requests are merged, approved and green, except: ending in 5 -> not reviewed, 6 -> CI failed, 8 -> still open
 *   Calls     45-70 calls per agent per day, about half connected (same numbers every time for the same agent and day)
 *   Razorpay  pay_mock15000 -> captured, Rs 15000; pay_mockfail1 -> failed; any other id -> not found
 *   LMS       1-3 uploads per person per day
 * Set `failWith` on any tool to simulate it being down.
 */
const { AdapterError } = require('../contracts');

const failable = (name, state) => (fn) => async (...args) => {
  if (state.failWith) throw new AdapterError(state.failWith, { adapter: name });
  return fn(...args);
};

const inRange = (iso, from, to) => !!iso && (!from || iso >= from) && (!to || iso <= to);

const hash = (str) => {
  let h = 2166136261;
  for (const ch of String(str)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return h;
};
const keyNumber = (key) => Number(String(key).split('-')[1] || 0);

const createMocks = ({ fallback = false } = {}) => {
  const state = {
    fallback,
    // users: [{ accountId, email }]. Hand-over: statusCatalog (stage -> category), comments, and
    // refuseMove / refuseAssign / unassignable to try each way Jira can say no.
    jira: {
      issues: [],
      bugs: [],
      users: [],
      comments: [],
      statusCatalog: { 'To Do': 'todo', 'In Progress': 'inprogress', Testing: 'inprogress', Review: 'inprogress', Done: 'done' },
      refuseMove: false,
      refuseAssign: false,
      unassignable: [],
      failWith: null,
    },
    github: { work: {}, pullRequests: {}, started: [], failWith: null }, // work[issueKey] = { commits, pullRequests }; pullRequests[issueKey] = [PullRequest]
    calls: { summaries: [], leadChanges: [], failWith: null }, // summaries: [{ agentId, day, ...CallsSummary }]
    razorpay: { payments: [], failWith: null },
    lms: { uploads: [], failWith: null },
    slack: { dms: [], posts: [], failWith: null },
  };
  const f = (name) => failable(name, state[name]);

  const demoIssue = (key) => {
    const done = keyNumber(key) % 10 !== 7;
    return {
      key,
      summary: `Demo ticket ${key}`,
      status: done ? 'Done' : 'In Progress',
      statusCategory: done ? 'done' : 'inprogress',
      assigneeAccountId: undefined,
      resolvedAt: done ? new Date().toISOString() : null,
      project: key.split('-')[0],
      reopenCount: keyNumber(key) % 10 === 4 ? 1 : 0,
    };
  };

  const demoSummary = (agentId, day) => {
    const h = hash(`${agentId}|${day}`);
    const calls = 45 + (h % 26);
    return {
      calls,
      connectedCalls: Math.round(calls * (0.4 + ((h >> 5) % 20) / 100)),
      talkMinutes: 60 + ((h >> 9) % 90),
      followUps: 8 + ((h >> 13) % 12),
      demoBookings: 1 + ((h >> 17) % 4),
      demoAttended: (h >> 19) % 3,
      statusChanges: [],
      payments: [],
    };
  };

  const adapters = {
    jira: {
      createBug: f('jira')(async (bug) => {
        state.jira.bugs.push(bug);
        return { key: `${bug.projectKey}-${900 + state.jira.bugs.length}` };
      }),
      getIssue: f('jira')(async (key) => state.jira.issues.find((i) => i.key === key) || (state.fallback ? demoIssue(key) : null)),
      findAccountByEmail: f('jira')(async (email) => {
        const clean = String(email || '').trim().toLowerCase();
        const hits = state.jira.users.filter((u) => clean && String(u.email || '').trim().toLowerCase() === clean);
        return hits.length === 1 ? hits[0].accountId : null;
      }),
      listAccountIds: f('jira')(async () => state.jira.users.map((u) => u.accountId)),
      listMoves: f('jira')(async (key) => {
        const i = state.jira.issues.find((x) => x.key === key);
        if (!i) return [];
        return Object.entries(state.jira.statusCatalog)
          .filter(([name]) => name !== i.status)
          .map(([name, category]) => ({ id: `to-${name}`, to: name, category }));
      }),
      moveIssue: f('jira')(async (key, moveId) => {
        if (state.jira.refuseMove) throw new AdapterError('Jira returned HTTP 400.', { adapter: 'jira', retryable: false });
        const i = state.jira.issues.find((x) => x.key === key);
        const name = String(moveId).replace(/^to-/, '');
        Object.assign(i, { status: name, statusCategory: state.jira.statusCatalog[name] });
      }),
      assignIssue: f('jira')(async (key, accountId) => {
        if (state.jira.refuseAssign) throw new AdapterError('Jira returned HTTP 400.', { adapter: 'jira', retryable: false });
        state.jira.issues.find((x) => x.key === key).assigneeAccountId = accountId;
      }),
      addComment: f('jira')(async (key, text) => {
        state.jira.comments.push({ key, text });
      }),
      canAssign: f('jira')(async (key, accountId) => !state.jira.unassignable.includes(accountId)),
      listBoardIssuesFor: f('jira')(async ({ accountId, keys = [], doneDays = 7 }) => {
        const since = Date.now() - doneDays * 86400000;
        return state.jira.issues.filter(
          (i) => (i.assigneeAccountId === accountId || keys.includes(i.key)) && (i.statusCategory !== 'done' || !i.updatedAt || new Date(i.updatedAt).getTime() >= since),
        );
      }),
      listOpenIssuesForMany: f('jira')(async ({ accountIds }) => {
        const ids = new Set(accountIds || []);
        return state.jira.issues.filter((i) => ids.has(i.assigneeAccountId) && i.statusCategory !== 'done');
      }),
      listOpenIssuesFor: f('jira')(async ({ accountId }) => {
        const mine = state.jira.issues.filter((i) => i.assigneeAccountId === accountId && i.statusCategory !== 'done');
        if (mine.length || !state.fallback) return mine;
        return [21, 22, 24, 25].map((n) => demoIssue(`SPX-${n}`)).map((i) => ({ ...i, statusCategory: 'inprogress', status: 'In Progress' }));
      }),
    },
    github: {
      startWorkflow: f('github')(async (request) => {
        state.github.started.push(request);
      }),
      findLinkedWork: f('github')(async ({ issueKey, username }) => {
        if (state.github.work[issueKey]) return state.github.work[issueKey];
        if (!state.fallback || keyNumber(issueKey) % 10 === 3) return { commits: [], pullRequests: [] };
        return {
          commits: [{ sha: `demo${hash(issueKey).toString(16)}`, author: username || 'demo-user', message: `${issueKey}: demo change`, url: null, at: new Date().toISOString() }],
          pullRequests: [],
        };
      }),
      getPullRequests: f('github')(async ({ issueKey, username }) => {
        if (state.github.pullRequests[issueKey]) return state.github.pullRequests[issueKey];
        const last = keyNumber(issueKey) % 10;
        if (!state.fallback || last === 3) return [];
        return [{ number: keyNumber(issueKey), title: `${issueKey}: demo change`, url: null, author: username || 'demo-user', state: last === 8 ? 'open' : 'merged', approved: last !== 5, ci: last === 6 ? 'failed' : 'passed' }];
      }),
    },
    calls: {
      getDailySummary: f('calls')(async ({ agentId, day }) => {
        const hit = state.calls.summaries.find((d) => d.agentId === agentId && d.day === day);
        if (hit) {
          const { agentId: _a, day: _d, ...rest } = hit;
          return { statusChanges: [], payments: [], ...rest };
        }
        return state.fallback ? demoSummary(agentId, day) : null;
      }),
      listLeadChanges: f('calls')(async ({ since }) => state.calls.leadChanges.filter((c) => !since || c.at >= since)),
    },
    razorpay: {
      getPayment: f('razorpay')(async (id) => {
        const hit = state.razorpay.payments.find((p) => p.id === id);
        if (hit || !state.fallback) return hit || null;
        const m = /^pay_mock(\d+)$/.exec(id);
        if (m) return { id, status: 'captured', amountPaise: Number(m[1]) * 100, currency: 'INR', capturedAt: new Date().toISOString(), leadRef: null };
        if (/^pay_mockfail/.test(id)) return { id, status: 'failed', amountPaise: 0, currency: 'INR', capturedAt: null, leadRef: null };
        return null;
      }),
      listCaptured: f('razorpay')(async ({ from, to }) =>
        state.razorpay.payments.filter((p) => p.status === 'captured' && inRange(p.capturedAt, from, to)),
      ),
    },
    lms: {
      listUploads: f('lms')(async ({ userRef, from, to }) => {
        const mine = state.lms.uploads.filter((u) => u.uploadedBy === userRef && inRange(String(u.uploadedAt).slice(0, 10), from, to));
        if (mine.length || !state.fallback) return mine;
        const n = 1 + (hash(`${userRef}|${from}`) % 3);
        return Array.from({ length: n }, (_, i) => ({ id: `demo-${i}`, title: `Demo lesson ${i + 1}`, kind: 'lesson', uploadedBy: userRef, uploadedAt: `${from}T11:00:00.000Z` }));
      }),
    },
    slack: {
      sendDirectMessage: f('slack')(async ({ email, text }) => {
        state.slack.dms.push({ email, text });
        return { ok: true };
      }),
      postToChannel: f('slack')(async ({ channel, text }) => {
        state.slack.posts.push({ channel: channel || null, text });
        return { ok: true };
      }),
    },
  };

  return { adapters, state };
};

module.exports = { createMocks };
