'use strict';

/**
 * GitHub REST API. Env: GITHUB_TOKEN, GITHUB_REPOS (comma list, e.g. spheronix-lms/spheroix-lms).
 * A ticket counts as linked when its key (SPX-12) appears in a commit message, or a PR title, body or branch name.
 */
const { request, requireEnv } = require('./http');
const { AdapterError } = require('../contracts');

const headers = (token) => ({ Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'spheronix-ops-portal' });

const mentions = (key, ...texts) => {
  const re = new RegExp(`(^|[^A-Z0-9])${key.replace('-', '-')}([^0-9]|$)`, 'i');
  return texts.some((t) => t && re.test(t));
};

/** Pure: pull request + its reviews + its check runs -> PullRequest. Exported for tests. */
const mapPullRequest = (pr, reviews, checkRuns) => {
  const latest = new Map();
  for (const r of reviews) if (r.user && ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(r.state) && r.user.login !== (pr.user && pr.user.login)) latest.set(r.user.login, r.state);
  const states = [...latest.values()];
  const finished = checkRuns.filter((c) => c.status === 'completed' && !['skipped', 'neutral', 'cancelled'].includes(c.conclusion));
  // The workflow's own summary job is called "ci"; when it exists, only that one decides.
  const deciding = finished.filter((c) => c.name === 'ci').length ? finished.filter((c) => c.name === 'ci').slice(0, 1) : finished;
  return {
    number: pr.number,
    title: pr.title,
    url: pr.html_url,
    author: pr.user ? pr.user.login : null,
    state: pr.merged_at ? 'merged' : pr.state,
    approved: states.includes('APPROVED') && !states.includes('CHANGES_REQUESTED'),
    ci: !deciding.length ? 'none' : deciding.every((c) => c.conclusion === 'success') ? 'passed' : 'failed',
  };
};

/**
 * GitHub answers 404, 422 or even 503 when a token cannot see a repo, which reads like an outage.
 * Check access once (cached for 10 minutes) so the message says what is really wrong.
 */
const seenRepos = new Map();
const assertRepoAccess = async (repo, token) => {
  if ((seenRepos.get(repo) || 0) > Date.now()) return;
  const res = await request('GitHub', `https://api.github.com/repos/${repo}`, { headers: headers(token) });
  if (res.notFound) {
    throw new AdapterError(`The GitHub token cannot see ${repo}. Create it on the account that owns the repo and give it access to that repo.`, { adapter: 'github', retryable: false });
  }
  seenRepos.set(repo, Date.now() + 10 * 60 * 1000);
};

const createGithub = () => ({
  /** Needs its own token with write access to Actions, so the everyday token can stay read-only. */
  async startWorkflow({ repo, workflow, ref, inputs }) {
    const [token] = requireEnv('GitHub', ['GITHUB_RELEASE_TOKEN']);
    await request('GitHub', `https://api.github.com/repos/${repo}/actions/workflows/${workflow}/dispatches`, { method: 'POST', headers: headers(token), body: { ref, inputs }, notFound: [] });
  },

  /** Used when the webhook has not seen a pull request for this ticket. The token needs read access to Pull requests and Checks. */
  async getPullRequests({ issueKey }) {
    const [token, reposRaw] = requireEnv('GitHub', ['GITHUB_TOKEN', 'GITHUB_REPOS']);
    const out = [];
    for (const repo of reposRaw.split(',').map((s) => s.trim()).filter(Boolean)) {
      await assertRepoAccess(repo, token);
      const base = `https://api.github.com/repos/${repo}`;
      const get = async (path) => (await request('GitHub', base + path, { headers: headers(token) })).body;
      const prs = await get('/pulls?state=all&per_page=50&sort=updated&direction=desc');
      for (const pr of (Array.isArray(prs) ? prs : []).filter((p) => mentions(issueKey, p.title, p.head && p.head.ref))) {
        const [reviews, checks] = [await get(`/pulls/${pr.number}/reviews?per_page=100`), await get(`/commits/${pr.head.sha}/check-runs?per_page=100`)];
        out.push(mapPullRequest(pr, Array.isArray(reviews) ? reviews : [], (checks && checks.check_runs) || []));
      }
    }
    return out;
  },

  async findLinkedWork({ issueKey }) {
    const [token, reposRaw] = requireEnv('GitHub', ['GITHUB_TOKEN', 'GITHUB_REPOS']);
    const repos = reposRaw.split(',').map((s) => s.trim()).filter(Boolean);
    const commits = [];
    const pullRequests = [];
    for (const repo of repos) {
      await assertRepoAccess(repo, token);
      const q = encodeURIComponent(`${issueKey} repo:${repo}`);
      const c = await request('GitHub', `https://api.github.com/search/commits?q=${q}&per_page=20`, { headers: headers(token), notFound: [404, 422] });
      for (const item of (c.body && c.body.items) || []) {
        if (!mentions(issueKey, item.commit && item.commit.message)) continue;
        commits.push({
          sha: item.sha,
          author: (item.author && item.author.login) || null,
          message: String((item.commit && item.commit.message) || '').slice(0, 200),
          url: item.html_url,
          at: item.commit && item.commit.author && item.commit.author.date,
        });
      }
      const p = await request('GitHub', `https://api.github.com/repos/${repo}/pulls?state=all&per_page=50&sort=updated&direction=desc`, { headers: headers(token) });
      for (const pr of Array.isArray(p.body) ? p.body : []) {
        if (!mentions(issueKey, pr.title, pr.body, pr.head && pr.head.ref)) continue;
        pullRequests.push({
          number: pr.number,
          title: pr.title,
          url: pr.html_url,
          author: pr.user && pr.user.login,
          state: pr.merged_at ? 'merged' : pr.state,
          mergedAt: pr.merged_at || null,
        });
      }
    }
    return { commits, pullRequests };
  },
});

module.exports = { createGithub, mentions, mapPullRequest };
