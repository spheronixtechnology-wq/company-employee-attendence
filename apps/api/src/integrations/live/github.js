'use strict';

/**
 * GitHub REST API. Env: GITHUB_TOKEN, GITHUB_REPOS (comma list, e.g. spheronix-lms/spheroix-lms).
 * A ticket counts as linked when its key (SPX-12) appears in a commit message, or a PR title, body or branch name.
 */
const { request, requireEnv } = require('./http');

const headers = (token) => ({ Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'spheronix-ops-portal' });

const mentions = (key, ...texts) => {
  const re = new RegExp(`(^|[^A-Z0-9])${key.replace('-', '-')}([^0-9]|$)`, 'i');
  return texts.some((t) => t && re.test(t));
};

const createGithub = () => ({
  async findLinkedWork({ issueKey }) {
    const [token, reposRaw] = requireEnv('GitHub', ['GITHUB_TOKEN', 'GITHUB_REPOS']);
    const repos = reposRaw.split(',').map((s) => s.trim()).filter(Boolean);
    const commits = [];
    const pullRequests = [];
    for (const repo of repos) {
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

module.exports = { createGithub, mentions };
