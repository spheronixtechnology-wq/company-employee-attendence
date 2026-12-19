'use strict';

/**
 * In-memory mock adapters with fake data. Used for tests and for trying the portal before real
 * keys exist. Each mock can be seeded, and can be told to fail, to test "source down" handling.
 */
const { AdapterError } = require('../contracts');

const failable = (name, state) => (fn) => async (...args) => {
  if (state.failWith) throw new AdapterError(state.failWith, { adapter: name });
  return fn(...args);
};

const inRange = (iso, from, to) => (!from || iso >= from) && (!to || iso <= to);

const createMocks = () => {
  const state = {
    jira: { issues: [], failWith: null },
    github: { prs: [], commits: [], failWith: null },
    calls: { days: [], failWith: null },
    razorpay: { payments: [], failWith: null },
    lms: { uploads: [], failWith: null },
    slack: { dms: [], posts: [], failWith: null },
  };

  const jira = failable('jira', state.jira);
  const github = failable('github', state.github);
  const calls = failable('calls', state.calls);
  const razorpay = failable('razorpay', state.razorpay);
  const lms = failable('lms', state.lms);
  const slack = failable('slack', state.slack);

  const adapters = {
    jira: {
      getIssue: jira(async (key) => state.jira.issues.find((i) => i.key === key) || null),
      listIssuesDoneBy: jira(async ({ accountId, from, to }) =>
        state.jira.issues.filter(
          (i) => i.assigneeAccountId === accountId && i.statusCategory === 'done' && i.resolvedAt && inRange(i.resolvedAt, from, to),
        ),
      ),
    },
    github: {
      listPullRequests: github(async ({ username, from, to }) =>
        state.github.prs.filter((p) => p.author === username && inRange(p.mergedAt || '', from, to)),
      ),
      listCommits: github(async ({ username, from, to }) =>
        state.github.commits.filter((c) => c.author === username && inRange(c.at, from, to)),
      ),
    },
    calls: {
      getCallDay: calls(async ({ agentId, day }) => state.calls.days.find((d) => d.agentId === agentId && d.day === day) || null),
    },
    razorpay: {
      getPayment: razorpay(async (id) => state.razorpay.payments.find((p) => p.id === id) || null),
      listCaptured: razorpay(async ({ from, to }) =>
        state.razorpay.payments.filter((p) => p.status === 'captured' && p.capturedAt && inRange(p.capturedAt, from, to)),
      ),
    },
    lms: {
      listUploads: lms(async ({ userRef, day }) =>
        state.lms.uploads.filter((u) => u.uploadedBy === userRef && String(u.uploadedAt).startsWith(day)),
      ),
    },
    slack: {
      sendDirectMessage: slack(async ({ to, text }) => {
        state.slack.dms.push({ to, text });
        return { ok: true };
      }),
      postToChannel: slack(async ({ channel, text }) => {
        state.slack.posts.push({ channel, text });
        return { ok: true };
      }),
    },
  };

  return { adapters, state };
};

module.exports = { createMocks };
