const { runChecks } = require('../../src/services/ops/verification/checks');
const { decide } = require('../../src/services/ops/verification/engine');
const { AdapterError } = require('../../src/integrations/contracts');
const { mapPullRequest } = require('../../src/integrations/live/github');
const { jiraKeys, isApproved } = require('../../src/services/ops/opsPipeline.service');
const engine = require('../../src/services/ops/scoring/engine');
const { zonedStart } = require('../../src/services/ops/opsTime');

const RULE = ['github.prMerged', 'github.reviewApproved', 'github.ciPassed'];
const good = { number: 7, author: 'Vishwa', state: 'merged', approved: true, ci: 'passed' };
const check = async (prs, user = { githubUsername: 'vishwa' }, adapter = null) => {
  const out = await runChecks(RULE, { task: { jiraKey: 'SPX-1' }, user, lookups: { pullRequests: async () => prs }, getAdapter: async () => adapter });
  return decide(out);
};

describe('pull request checks', () => {
  it.each([
    ['merged, approved, green', [good], 'verified', /#7 is merged/],
    ['not merged', [{ ...good, state: 'open' }], 'flagged', /not merged/],
    ['merged without approval', [{ ...good, approved: false }], 'review', /without an approval/],
    ['CI failed', [{ ...good, ci: 'failed' }], 'flagged', /CI failed on pull request #7/],
    ['no CI yet', [{ ...good, ci: 'none' }], 'review', /No CI result/],
    ['by someone else', [{ ...good, author: 'bhagya' }], 'review', /none is by vishwa/],
    ['merged, with a new one open', [good, { ...good, number: 8, state: 'open', ci: 'failed' }], 'verified', /#7/],
  ])('%s', async (_name, prs, result, reason) => {
    const out = await check(prs);
    expect(out.result).toBe(result);
    expect(out.reason).toMatch(reason);
  });

  it('asks GitHub when the webhook has seen nothing; GitHub being down never flags', async () => {
    expect((await check([], undefined, { getPullRequests: async () => [good] })).result).toBe('verified');
    expect((await check([], undefined, { getPullRequests: async () => [] })).result).toBe('flagged');
    const down = { getPullRequests: async () => { throw new AdapterError('GitHub timed out.'); } };
    expect((await check([], undefined, down)).result).toBe('review');
  });
});

describe('pipeline helpers', () => {
  it('finds Jira keys in titles and branches, only for our projects when set', () => {
    expect(jiraKeys('SPX-12: fix UTF-8', 'spx-13-quiz')).toEqual(['SPX-12', 'UTF-8', 'SPX-13']);
    process.env.JIRA_PROJECT_KEYS = 'SPX,CNT';
    expect(jiraKeys('SPX-12: fix UTF-8')).toEqual(['SPX-12']);
    delete process.env.JIRA_PROJECT_KEYS;
  });

  it('counts only approvals by other people, and respects a later request for changes', () => {
    const r = (user, state) => ({ user, state });
    expect(isApproved({ author: 'a', reviews: [r('a', 'approved')] })).toBe(false);
    expect(isApproved({ author: 'a', reviews: [r('b', 'approved')] })).toBe(true);
    expect(isApproved({ author: 'a', reviews: [r('b', 'approved'), r('c', 'changes_requested')] })).toBe(false);
    expect(isApproved({ author: 'a', reviews: [r('b', 'dismissed')] })).toBe(false);
  });

  it('maps a pull request from the GitHub API', () => {
    const pr = { number: 3, title: 't', html_url: 'u', user: { login: 'a' }, merged_at: '2027-01-01T00:00:00Z', state: 'closed' };
    const run = (name, conclusion) => ({ name, status: 'completed', conclusion });
    const review = { user: { login: 'b' }, state: 'APPROVED' };
    expect(mapPullRequest(pr, [review], [run('audit', 'failure'), run('ci', 'success')])).toMatchObject({ state: 'merged', approved: true, ci: 'passed' });
    expect(mapPullRequest(pr, [review, { ...review, state: 'DISMISSED' }], [run('test', 'failure')])).toMatchObject({ approved: false, ci: 'failed' });
    expect(mapPullRequest(pr, [], [run('x', 'skipped')]).ci).toBe('none');
  });

  it('CI first-run results replace the Friday demo tick once they exist', () => {
    const quality = (pipeline) => engine.computeParts('technical', { tasks: [{ status: 'done', result: 'verified' }], weekly: { demoPass: [false] }, pipeline }).quality;
    expect(quality(null)).toBe(50);
    expect(quality({ firstPass: [] })).toBe(50);
    expect(quality({ firstPass: [true, true] })).toBe(100);
  });

  it('knows when a day starts in India', () => {
    expect(zonedStart('2027-01-01', 'Asia/Kolkata').toISOString()).toBe('2026-12-31T18:30:00.000Z');
  });
});
