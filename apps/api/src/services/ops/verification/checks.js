'use strict';

/**
 * Check runners. Each takes { task, user, getAdapter, lookups } and returns
 *   { outcome: pass|fail|partial|manual|unavailable, reason, evidence?: [{ source, refId, payload }] }
 * `lookups` gives database helpers (stored webhook payments, other claims) so checks stay testable.
 */
const { AdapterError, AdapterOffError } = require('../../../integrations/contracts');

const NAMES = { jira: 'Jira', github: 'GitHub', calls: 'Spheronix Calls', razorpay: 'Razorpay', lms: 'the LMS' };

const unavailable = (name, err) => ({
  outcome: 'unavailable',
  reason: err instanceof AdapterOffError ? `${NAMES[name]} is switched off in Settings, so this was not checked.` : `${NAMES[name]} could not be checked (${err.message}).`,
});

/** Runs fn with the adapter; converts tool failures into 'unavailable'. */
const withAdapter = async (getAdapter, name, fn) => {
  let adapter;
  try {
    adapter = await getAdapter(name);
    return await fn(adapter);
  } catch (err) {
    if (err instanceof AdapterError) return unavailable(name, err);
    throw err;
  }
};

/** Pull requests for the task's ticket: from the webhook when it has any, else asked from GitHub. `judge` gets the merged ones. */
const onMergedPrs = async ({ task, user, getAdapter, lookups }, judge) => {
  if (!task.jiraKey) return { outcome: 'fail', reason: 'No Jira ticket key, so no pull request can be matched.' };
  const stored = lookups && lookups.pullRequests ? await lookups.pullRequests(task.jiraKey) : [];
  if (stored.length) return judge(stored);
  return withAdapter(getAdapter, 'github', async (gh) => judge(await gh.getPullRequests({ issueKey: task.jiraKey, username: user.githubUsername || null })));
};
const merged = (prs) => prs.filter((p) => p.state === 'merged');
const names = (prs) => prs.map((p) => `#${p.number}`).join(', ');
const NOTHING_MERGED = { outcome: 'partial', reason: 'Nothing is merged yet, so there is nothing to check here.' };

const rupees = (paise) => `Rs ${(paise / 100).toLocaleString('en-IN')}`;

/**
 * My Day hand-over proof (portal buttons). A developer's part ends when they send the ticket to
 * testing, and a tester's when they press Passed or Failed; after that the ticket is assigned to
 * someone else, so Jira alone would call the work "assigned to someone else".
 */
const handoverPass = async ({ task, user, lookups }, issueKey) => {
  if (!lookups || !lookups.handovers || !user._id) return null;
  const proof = await lookups.handovers(issueKey, user._id, task.day);
  const when = (h) => new Date(h.createdAt).toISOString().slice(0, 10);
  if (proof.tester) return { outcome: 'pass', reason: `${issueKey}: testing ${proof.tester.action === 'pass' ? 'passed' : 'failed'} by this person in the portal on ${when(proof.tester)}.` };
  if (proof.developer && task.type !== 'test') return { outcome: 'pass', reason: `${issueKey} was handed to ${proof.developer.toName || 'a tester'} for testing on ${when(proof.developer)}.` };
  return null;
};

const CHECKS = {
  'jira.done': async (args) => {
    const { task, user, getAdapter } = args;
    if (!task.jiraKey) return { outcome: 'fail', reason: 'No Jira ticket is linked to this task.' };
    return withAdapter(getAdapter, 'jira', async (jira) => {
      const issue = await jira.getIssue(task.jiraKey);
      if (!issue) return { outcome: 'fail', reason: `Jira ticket ${task.jiraKey} does not exist.` };
      const evidence = [{ source: 'jira', refId: issue.key, payload: issue }];
      const viaHandover = async (fallback) => {
        const h = await handoverPass(args, issue.key);
        return h ? { ...h, evidence } : fallback;
      };
      if (issue.statusCategory !== 'done') return viaHandover({ outcome: 'fail', reason: `Jira ticket ${issue.key} is "${issue.status}", not Done.`, evidence });
      if (issue.assigneeAccountId !== undefined) {
        if (issue.assigneeAccountId === null) return { outcome: 'partial', reason: `Jira ticket ${issue.key} is Done but has no assignee.`, evidence };
        if (!user.jiraAccountId) return { outcome: 'partial', reason: `Jira ticket ${issue.key} is Done, but this person's Jira account is not linked, so the assignee was not checked.`, evidence };
        if (issue.assigneeAccountId !== user.jiraAccountId) return viaHandover({ outcome: 'fail', reason: `Jira ticket ${issue.key} is assigned to someone else.`, evidence });
      }
      return { outcome: 'pass', reason: `Jira ticket ${issue.key} is Done.`, evidence };
    });
  },

  'github.linked': async ({ task, user, getAdapter, lookups }) => {
    if (!task.jiraKey) return { outcome: 'fail', reason: 'No Jira ticket key, so no commit or PR can be matched.' };
    // Testers write no code: a Passed/Failed press in the portal is their proof for a test task.
    if (task.type === 'test' && lookups && lookups.handovers && user._id) {
      const proof = await lookups.handovers(task.jiraKey, user._id, task.day);
      if (proof.tester) return { outcome: 'pass', reason: `Test task: ${task.jiraKey} was tested in the portal, so no commit is needed.` };
    }
    return withAdapter(getAdapter, 'github', async (gh) => {
      const work = await gh.findLinkedWork({ issueKey: task.jiraKey, username: user.githubUsername || null });
      const all = [...work.commits.map((c) => ({ ...c, kind: 'commit' })), ...work.pullRequests.map((p) => ({ ...p, kind: 'PR' }))];
      const evidence = all.length ? [{ source: 'github', refId: task.jiraKey, payload: work }] : [];
      if (!all.length) return { outcome: 'fail', reason: `No commit or PR mentions ${task.jiraKey}.` };
      if (!user.githubUsername) return { outcome: 'partial', reason: `Found ${all.length} commit/PR for ${task.jiraKey}, but this person's GitHub username is not linked.`, evidence };
      const mine = all.filter((x) => x.author && x.author.toLowerCase() === user.githubUsername.toLowerCase());
      if (!mine.length) return { outcome: 'partial', reason: `Commits/PRs for ${task.jiraKey} exist, but none by ${user.githubUsername}.`, evidence };
      return { outcome: 'pass', reason: `${mine.length} commit/PR by ${user.githubUsername} mentions ${task.jiraKey}.`, evidence };
    });
  },

  'github.prMerged': async (args) =>
    onMergedPrs(args, (prs) => {
      const { task, user } = args;
      const done = merged(prs);
      const evidence = prs.length ? [{ source: 'github', refId: task.jiraKey, payload: { pullRequests: prs } }] : [];
      if (!prs.length) return { outcome: 'fail', reason: `No pull request mentions ${task.jiraKey}.` };
      if (!done.length) return { outcome: 'fail', reason: `Pull request ${names(prs)} for ${task.jiraKey} is not merged.`, evidence };
      if (!user.githubUsername) return { outcome: 'partial', reason: `Pull request ${names(done)} is merged, but this person's GitHub username is not linked.`, evidence };
      if (!done.some((p) => p.author && p.author.toLowerCase() === user.githubUsername.toLowerCase())) return { outcome: 'partial', reason: `Pull request ${names(done)} is merged, but none is by ${user.githubUsername}.`, evidence };
      return { outcome: 'pass', reason: `Pull request ${names(done)} is merged.`, evidence };
    }),

  'github.reviewApproved': async (args) =>
    onMergedPrs(args, (prs) => {
      const done = merged(prs);
      if (!done.length) return NOTHING_MERGED;
      const missing = done.filter((p) => !p.approved);
      return missing.length ? { outcome: 'partial', reason: `Pull request ${names(missing)} was merged without an approval from someone else.` } : { outcome: 'pass', reason: 'Approved by another developer.' };
    }),

  'github.ciPassed': async (args) =>
    onMergedPrs(args, (prs) => {
      const done = merged(prs);
      if (!done.length) return NOTHING_MERGED;
      const failed = done.filter((p) => p.ci === 'failed');
      if (failed.length) return { outcome: 'fail', reason: `CI failed on pull request ${names(failed)}.` };
      const unknown = done.filter((p) => p.ci !== 'passed');
      return unknown.length ? { outcome: 'partial', reason: `No CI result was found for pull request ${names(unknown)}.` } : { outcome: 'pass', reason: 'CI passed.' };
    }),

  'tests.runRecorded': async ({ task, user, lookups }) => {
    if (!task.jiraKey) return { outcome: 'fail', reason: 'No Jira ticket key, so no test run can be matched.' };
    const runs = await lookups.testRuns(task.jiraKey);
    const mine = runs.find((r) => String(r.finishedBy) === String(user._id) || String(r.startedBy) === String(user._id));
    if (!mine) {
      // A Passed/Failed press on the My Day board is a test result too.
      const proof = lookups.handovers && user._id ? await lookups.handovers(task.jiraKey, user._id, task.day) : null;
      if (proof && proof.tester) {
        return { outcome: 'pass', reason: `${task.jiraKey}: testing ${proof.tester.action === 'pass' ? 'passed' : 'failed'} by this person on the My Day board.` };
      }
    }
    if (!runs.length) return { outcome: 'fail', reason: `No finished test run is recorded for ${task.jiraKey}.` };
    if (!mine) return { outcome: 'partial', reason: `${task.jiraKey} was tested, but by someone else.` };
    const bugs = mine.results.map((r) => r.bugKey).filter(Boolean);
    return { outcome: 'pass', reason: `Test run recorded for ${task.jiraKey}${bugs.length ? `, bugs logged: ${bugs.join(', ')}` : ''}.` };
  },

  'lead.approved': async ({ task }) => {
    const s = (task.leadApproval && task.leadApproval.status) || 'none';
    if (s === 'approved') return { outcome: 'pass', reason: 'Team lead approved the work.' };
    if (s === 'rejected') return { outcome: 'fail', reason: `Team lead asked for rework${task.leadApproval.note ? `: ${task.leadApproval.note}` : '.'}` };
    return { outcome: 'manual', reason: 'Waiting for team lead approval.' };
  },

  'lms.uploaded': async ({ task, user, getAdapter }) =>
    withAdapter(getAdapter, 'lms', async (lms) => {
      const uploads = await lms.listUploads({ userRef: user.email, from: task.day, to: task.day });
      if (!uploads.length) return { outcome: 'fail', reason: `No content upload by ${user.email} in the LMS on ${task.day}.` };
      return { outcome: 'pass', reason: `${uploads.length} upload(s) in the LMS on ${task.day}.`, evidence: [{ source: 'lms', refId: `${user.email}|${task.day}`, payload: { uploads } }] };
    }),

  'calls.countAtLeastClaim': async ({ task, user, getAdapter }) => {
    const claimed = task.claim || {};
    if (claimed.calls === null || claimed.calls === undefined) return { outcome: 'fail', reason: 'No call count was entered.' };
    if (!user.callsAgentId) return { outcome: 'unavailable', reason: "This person's Spheronix Calls agent ID is not linked, so calls were not checked." };
    return withAdapter(getAdapter, 'calls', async (calls) => {
      const sum = await calls.getDailySummary({ agentId: user.callsAgentId, day: task.day });
      if (!sum) return { outcome: 'fail', reason: `Spheronix Calls has no activity for this agent on ${task.day}.` };
      const evidence = [{ source: 'calls', refId: `${user.callsAgentId}|${task.day}`, payload: sum }];
      const gaps = [];
      if (sum.calls < claimed.calls) gaps.push(`claimed ${claimed.calls} calls, Spheronix Calls shows ${sum.calls}`);
      if (claimed.followUps != null && sum.followUps < claimed.followUps) gaps.push(`claimed ${claimed.followUps} follow-ups, shows ${sum.followUps}`);
      if (claimed.demoBookings != null && sum.demoBookings < claimed.demoBookings) gaps.push(`claimed ${claimed.demoBookings} demo bookings, shows ${sum.demoBookings}`);
      if (gaps.length) return { outcome: 'fail', reason: `Mismatch: ${gaps.join('; ')}.`, evidence };
      return { outcome: 'pass', reason: `Spheronix Calls shows ${sum.calls} calls (${sum.connectedCalls} connected).`, evidence };
    });
  },

  'razorpay.captured': async ({ task, getAdapter, lookups }) => {
    const id = task.claim && task.claim.paymentId;
    if (!id) return { outcome: 'fail', reason: 'No Razorpay payment ID was entered.' };
    const other = lookups && (await lookups.otherClaimOfPayment(task));
    if (other) return { outcome: 'fail', reason: `Payment ${id} is already claimed by ${other.name} on ${other.day}.` };
    const stored = lookups && (await lookups.storedPayment(id));
    const judge = (p, via) => {
      const evidence = [{ source: 'razorpay', refId: p.id, payload: p }];
      if (p.status !== 'captured') return { outcome: 'fail', reason: `Razorpay payment ${id} is "${p.status}", not captured.`, evidence };
      return { outcome: 'pass', reason: `Razorpay payment ${id} is captured (${via}).`, evidence };
    };
    if (stored && stored.status === 'captured') return judge(stored, 'webhook');
    return withAdapter(getAdapter, 'razorpay', async (rp) => {
      const p = await rp.getPayment(id);
      if (!p) return stored ? judge(stored, 'webhook') : { outcome: 'fail', reason: `Razorpay has no payment ${id}.` };
      return judge(p, 'Razorpay API');
    });
  },

  'razorpay.amountMatches': async ({ task, getAdapter, lookups }) => {
    const id = task.claim && task.claim.paymentId;
    const amount = task.claim && task.claim.amount;
    if (!id || !amount) return { outcome: 'fail', reason: 'Payment ID and amount are both needed.' };
    let p = lookups && (await lookups.storedPayment(id));
    if (!p) {
      const viaApi = await withAdapter(getAdapter, 'razorpay', async (rp) => ({ payment: await rp.getPayment(id) }));
      if (viaApi.outcome) return viaApi; // unavailable
      p = viaApi.payment;
    }
    if (!p) return { outcome: 'fail', reason: `Razorpay has no payment ${id}.` };
    if (Math.round(amount * 100) !== p.amountPaise) return { outcome: 'fail', reason: `Amount mismatch: claimed ${rupees(Math.round(amount * 100))}, Razorpay shows ${rupees(p.amountPaise)}.` };
    return { outcome: 'pass', reason: `Amount ${rupees(p.amountPaise)} matches.` };
  },

  'manual.upload': async ({ task }) => {
    if (task.attachment && task.attachment.key) return { outcome: 'manual', reason: `Proof uploaded (${task.attachment.name}); a person needs to look at it.` };
    return { outcome: 'fail', reason: 'No proof file or screenshot was uploaded.' };
  },
};

/** Runs every check in `requires`, in order. Unknown names are treated as a configuration error -> review. */
const runChecks = async (requires, args) => {
  const out = [];
  for (const name of requires) {
    const fn = CHECKS[name];
    if (!fn) {
      out.push({ check: name, outcome: 'partial', reason: `Check "${name}" is not known; fix the verification rules in Settings.`, evidence: [] });
      continue;
    }
    const r = await fn(args);
    out.push({ check: name, outcome: r.outcome, reason: r.reason, evidence: r.evidence || [] });
  }
  return out;
};

module.exports = { CHECKS, runChecks };
