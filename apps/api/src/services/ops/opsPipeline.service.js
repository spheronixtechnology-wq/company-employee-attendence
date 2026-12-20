'use strict';

/**
 * Delivery data from GitHub: pull requests, reviews, CI runs, releases and rollbacks.
 * Arrives by webhook. Feeds the verification checks, the developer Quality score and the Delivery page.
 */
const OpsWebhookEvent = require('../../models/OpsWebhookEvent');
const OpsPullRequest = require('../../models/OpsPullRequest');
const OpsPipelineRun = require('../../models/OpsPipelineRun');
const OpsTask = require('../../models/OpsTask');
const OpsRelease = require('../../models/OpsRelease');
const { isValidSignature } = require('./opsWebhook.service');
const { OpsError } = require('./opsErrors');
const opsLog = require('./opsLog.service');

// Names of the workflows in .github/workflows. Both repos use the same names.
const KINDS = { CI: 'ci', Staging: 'staging', 'Deploy staging': 'staging', 'Release to production': 'release', 'Roll back production': 'rollback' };

const list = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);

/** Jira keys in a title or branch name, limited to JIRA_PROJECT_KEYS when that is set. */
const jiraKeys = (...texts) => {
  const projects = list(process.env.JIRA_PROJECT_KEYS).map((p) => p.toUpperCase());
  const found = texts.flatMap((t) => String(t || '').toUpperCase().match(/\b[A-Z][A-Z0-9]{0,9}-\d{1,7}\b/g) || []);
  return [...new Set(found)].filter((k) => !projects.length || projects.includes(k.split('-')[0]));
};

const sameUser = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/** Approved = someone other than the author approved, and nobody's latest review asks for changes. */
const isApproved = (pr) => {
  const others = (pr.reviews || []).filter((r) => !sameUser(r.user, pr.author));
  return others.some((r) => r.state === 'approved') && !others.some((r) => r.state === 'changes_requested');
};

const savePullRequest = async (repo, pr) => {
  const changedAt = new Date(pr.updated_at);
  await OpsPullRequest.updateOne({ repo, number: pr.number }, { $setOnInsert: { openedAt: new Date(pr.created_at) } }, { upsert: true });
  await OpsPullRequest.updateOne(
    { repo, number: pr.number, $or: [{ changedAt: null }, { changedAt: { $lte: changedAt } }] },
    {
      $set: {
        title: pr.title,
        url: pr.html_url,
        author: pr.user ? pr.user.login : null,
        branch: pr.head.ref,
        headSha: pr.head.sha,
        keys: jiraKeys(pr.title, pr.head.ref),
        changedAt,
        state: pr.merged_at ? 'merged' : pr.state,
        mergedAt: pr.merged_at ? new Date(pr.merged_at) : null,
        mergeSha: pr.merged_at ? pr.merge_commit_sha || null : null,
      },
    },
  );
  return OpsPullRequest.findOne({ repo, number: pr.number });
};

const saveReview = async (doc, review) => {
  const state = String(review.state).toLowerCase();
  if (!['approved', 'changes_requested', 'dismissed'].includes(state) || !review.user) return; // a plain comment decides nothing
  const at = new Date(review.submitted_at);
  const mine = doc.reviews.find((r) => r.user === review.user.login);
  if (mine && mine.at > at) return;
  doc.reviews = [...doc.reviews.filter((r) => r.user !== review.user.login), { user: review.user.login, state, at }];
  await doc.save();
};

const handlers = {
  pull_request: async (repo, body) => (await savePullRequest(repo, body.pull_request)).keys,

  pull_request_review: async (repo, body) => {
    const doc = await savePullRequest(repo, body.pull_request);
    await saveReview(doc, body.review);
    return doc.keys;
  },

  workflow_run: async (repo, body) => {
    const run = body.workflow_run;
    const kind = KINDS[run.name] || KINDS[body.workflow && body.workflow.name];
    if (body.action !== 'completed' || !kind) return null;
    await OpsPipelineRun.updateOne(
      { repo, runId: run.id, attempt: run.run_attempt || 1 },
      { $set: { kind, branch: run.head_branch, sha: run.head_sha, conclusion: run.conclusion || 'unknown', startedAt: new Date(run.run_started_at || run.created_at), finishedAt: new Date(run.updated_at), url: run.html_url } },
      { upsert: true },
    );
    await require('./opsRelease.service').onWorkflowFinished({ repo, kind, conclusion: run.conclusion, url: run.html_url });
    const prs = await OpsPullRequest.find({ repo, headSha: run.head_sha }).select('keys').lean();
    return prs.flatMap((p) => p.keys);
  },
};

/**
 * @param {Buffer} rawBody
 * @param {{ signature, event, deliveryId }} headers
 * @param {{ verifyMany }} deps  (injected to avoid a require cycle)
 */
const handleGithub = async (rawBody, { signature, event, deliveryId }, { verifyMany }) => {
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  if (!secret) throw new OpsError('GitHub webhook secret is not configured.', 503);
  if (!isValidSignature(rawBody, String(signature || '').replace(/^sha256=/, ''), secret)) {
    await opsLog.record('github', 'webhook', { status: 'error', error: 'Bad signature (rejected)' });
    throw new OpsError('Invalid signature.', 400);
  }
  let body;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch (e) {
    throw new OpsError('Body is not JSON.', 400);
  }
  const repo = body.repository && body.repository.full_name;
  const allowed = list(process.env.GITHUB_REPOS).map((r) => r.toLowerCase());
  if (!handlers[event] || !repo || (allowed.length && !allowed.includes(repo.toLowerCase()))) return { ignored: event || 'unknown' };
  if (!deliveryId) throw new OpsError('The delivery id is missing.', 400);

  try {
    await OpsWebhookEvent.create({ source: 'github', eventId: deliveryId, type: event, refId: repo });
  } catch (err) {
    if (err.code === 11000) return { duplicate: true };
    throw err;
  }
  try {
    const keys = await handlers[event](repo, body);
    if (keys === null) return { ignored: event };
    const tasks = keys.length ? await OpsTask.find({ jiraKey: { $in: keys }, status: 'done', 'verification.final': false }).select('_id').lean() : [];
    if (tasks.length) await verifyMany(tasks.map((t) => t._id));
    await opsLog.record('github', 'webhook', { status: 'ok', stats: { event, rechecked: tasks.length } });
    return { stored: event, rechecked: tasks.length };
  } catch (err) {
    await OpsWebhookEvent.deleteOne({ source: 'github', eventId: deliveryId }); // so "Redeliver" on GitHub works
    throw err;
  }
};

/** Pull requests for a ticket in the shape the checks use. Empty when the webhook has not seen any. */
const pullRequestsFor = async (issueKey) => {
  const prs = await OpsPullRequest.find({ keys: issueKey }).lean();
  const runs = await OpsPipelineRun.find({ kind: 'ci', sha: { $in: prs.map((p) => p.headSha) }, conclusion: { $ne: 'cancelled' } }).sort({ finishedAt: -1 }).lean();
  return prs.map((p) => {
    const run = runs.find((r) => r.repo === p.repo && r.sha === p.headSha);
    return { number: p.number, title: p.title, url: p.url, author: p.author, state: p.state, approved: isApproved(p), ci: !run ? 'none' : run.conclusion === 'success' ? 'passed' : 'failed' };
  });
};

/** For each pull request: did its very first finished CI run pass? null = no run seen. */
const firstRunResults = async (prs) => {
  if (!prs.length) return [];
  const runs = await OpsPipelineRun.find({ kind: 'ci', conclusion: { $ne: 'cancelled' }, branch: { $in: prs.map((p) => p.branch) } }).sort({ startedAt: 1, attempt: 1 }).lean();
  return prs.map((p) => {
    const first = runs.find((r) => r.repo === p.repo && r.branch === p.branch && r.startedAt >= new Date(+p.openedAt - 5 * 60000) && (!p.mergedAt || r.startedAt <= p.mergedAt));
    return first ? first.conclusion === 'success' : null;
  });
};

/** A developer's merged pull requests between two instants: first-run results and bugs that reached production. */
const qualityInput = async (githubUsername, from, to) => {
  if (!githubUsername) return { firstPass: [], merged: 0, escaped: 0 };
  const name = githubUsername.replace(/[^A-Za-z0-9-]/g, '');
  const prs = await OpsPullRequest.find({ author: new RegExp(`^${name}$`, 'i'), state: 'merged', mergedAt: { $gte: from, $lt: to } }).lean();
  const bugs = (await OpsRelease.find({ 'escapedBugs.at': { $gte: from, $lt: to } }).select('escapedBugs').lean()).flatMap((r) => r.escapedBugs).filter((b) => b.at >= from && b.at < to);
  const mine = bugs.length ? await OpsPullRequest.find({ author: new RegExp(`^${name}$`, 'i'), state: 'merged', keys: { $in: bugs.map((b) => b.ticketKey) } }).select('keys').lean() : [];
  const myKeys = new Set(mine.flatMap((p) => p.keys));
  return { firstPass: (await firstRunResults(prs)).filter((x) => x !== null), merged: prs.length, escaped: bugs.filter((b) => myKeys.has(b.ticketKey)).length };
};

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const round = (x, digits = 1) => (x === null ? null : Number(x.toFixed(digits)));

/** The delivery numbers for the last `days` days, each with its target from the plan. */
const metrics = async ({ days = 28, now = new Date() } = {}) => {
  const from = new Date(+now - days * 86400000);
  const [merged, runs, live] = await Promise.all([
    OpsPullRequest.find({ state: 'merged', mergedAt: { $gte: from, $lte: now } }).sort({ mergedAt: -1 }).lean(),
    OpsPipelineRun.find({ startedAt: { $gte: from, $lte: now } }).lean(),
    OpsRelease.find({ releasedAt: { $gte: from, $lte: now } }).select('escapedBugs').lean(),
  ]);
  const ci = runs.filter((r) => r.kind === 'ci' && r.conclusion !== 'cancelled');
  const minutes = ci.map((r) => (r.finishedAt - r.startedAt) / 60000);
  const firstPass = (await firstRunResults(merged)).filter((x) => x !== null);
  // the LMS is released from its own server, so it shows up on the release board and not as a workflow run
  const releases = Math.max(live.length, runs.filter((r) => r.kind === 'release' && r.conclusion === 'success').length);
  const failed = runs.filter((r) => (r.kind === 'release' && !['success', 'cancelled'].includes(r.conclusion)) || (r.kind === 'rollback' && r.conclusion === 'success')).length;

  const row = (key, label, value, unit, target, good) => ({ key, label, value, unit, target, ok: value === null ? null : good(value) });
  return {
    days,
    from,
    pullRequests: merged.length,
    rows: [
      row('firstPass', 'CI passes on the first run', firstPass.length ? Math.round(mean(firstPass.map(Number)) * 100) : null, '%', '70% or more', (v) => v >= 70),
      row('leadTime', 'Pull request opened to merged', round(mean(merged.map((p) => (p.mergedAt - p.openedAt) / 86400000))), 'days', 'Under 2 days', (v) => v < 2),
      row('releases', 'Production releases per week', round(releases / (days / 7)), '', '1 to 2', (v) => v >= 1 && v <= 2),
      row('escapedBugs', 'Bugs found in production per release', round(mean(live.map((r) => r.escapedBugs.length))), '', '2 or fewer', (v) => v <= 2),
      row('failedDeploys', 'Rollbacks and failed releases per month', round(failed / (days / 28)), '', '0 to 1', (v) => v <= 1),
      row('ciTime', 'Average CI time', round(mean(minutes)), 'min', 'Under 10 minutes', (v) => v < 10),
      row('ciTotal', 'CI minutes used', Math.round(minutes.reduce((a, b) => a + b, 0)), 'min', 'Compare with GitHub → Settings → Billing', () => null),
    ],
    unreviewed: merged.filter((p) => !isApproved(p)).map((p) => ({ repo: p.repo, number: p.number, title: p.title, url: p.url, author: p.author, mergedAt: p.mergedAt })),
  };
};

module.exports = { handleGithub, pullRequestsFor, qualityInput, metrics, jiraKeys, isApproved };
