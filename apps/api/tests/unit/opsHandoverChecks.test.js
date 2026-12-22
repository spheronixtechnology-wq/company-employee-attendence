const { runChecks } = require('../../src/services/ops/verification/checks');

/** Hand-over proof in the jira.done and github.linked checks. With no records, nothing changes. */
describe('verification with hand-over proof', () => {
  const issues = {
    'KAN-32': { key: 'KAN-32', status: 'Testing', statusCategory: 'inprogress', assigneeAccountId: 'acc-n' },
    'KAN-40': { key: 'KAN-40', status: 'Done', statusCategory: 'done', assigneeAccountId: 'acc-v' },
  };
  const jira = { getIssue: async (k) => issues[k] || null };
  const github = { findLinkedWork: async () => ({ commits: [], pullRequests: [] }) };
  const getAdapter = async (n) => ({ jira, github })[n];
  const dev = { _id: 'u-v', jiraAccountId: 'acc-v', githubUsername: 'vishwa' };
  const tester = { _id: 'u-n', jiraAccountId: 'acc-n' };
  const at = new Date('2026-12-22T10:00:00Z');
  const proofs = {
    'u-v': { developer: { action: 'toTesting', toName: 'Naveen', createdAt: at }, tester: null },
    'u-n': { developer: null, tester: { action: 'pass', createdAt: at } },
  };
  const lookups = { handovers: async (key, id) => proofs[id] || { developer: null, tester: null } };
  const run = (names, task, user, lk = lookups) => runChecks(names, { task, user, getAdapter, lookups: lk });

  it('a developer who sent the ticket to testing passes jira.done though it sits with the tester', async () => {
    const [c] = await run(['jira.done'], { type: 'dev', jiraKey: 'KAN-32' }, dev);
    expect(c.outcome).toBe('pass');
    expect(c.reason).toMatch(/handed to Naveen for testing/);
  });

  it('without a hand-over the old rule stands: not Done is a fail', async () => {
    const [c] = await run(['jira.done'], { type: 'dev', jiraKey: 'KAN-32' }, dev, {});
    expect(c.outcome).toBe('fail');
    expect(c.reason).toMatch(/not Done/);
  });

  it('a tester who pressed Passed or Failed passes both checks of a test task', async () => {
    const out = await run(['jira.done', 'github.linked'], { type: 'test', jiraKey: 'KAN-32' }, tester);
    expect(out.map((c) => c.outcome)).toEqual(['pass', 'pass']);
  });

  it('a developer gets no commit-free pass on github.linked', async () => {
    const [c] = await run(['github.linked'], { type: 'dev', jiraKey: 'KAN-32' }, dev);
    expect(c.outcome).toBe('fail');
  });

  it('a test task without a Passed/Failed press is not proven by sending to testing', async () => {
    const [c] = await run(['jira.done'], { type: 'test', jiraKey: 'KAN-32' }, dev);
    expect(c.outcome).toBe('fail');
  });

  it('with pipeline rules on, a tester’s Passed press satisfies tests.runRecorded', async () => {
    const lk = { ...lookups, testRuns: async () => [] };
    const [c] = await run(['tests.runRecorded'], { type: 'test', jiraKey: 'KAN-32', day: '2026-12-22' }, tester, lk);
    expect(c.outcome).toBe('pass');
    const [none] = await run(['tests.runRecorded'], { type: 'test', jiraKey: 'KAN-32' }, dev, lk);
    expect(none.outcome).toBe('fail');
  });

  it('passes the task day to the lookup, so older hand-overs can be left out', async () => {
    const seen = [];
    const lk = { handovers: async (key, id, day) => (seen.push(day), { developer: null, tester: null }) };
    await run(['jira.done'], { type: 'dev', jiraKey: 'KAN-32', day: '2026-12-23' }, dev, lk);
    expect(seen).toEqual(['2026-12-23']);
  });

  it('a Done ticket assigned to me still passes the normal way', async () => {
    const [c] = await run(['jira.done'], { type: 'dev', jiraKey: 'KAN-40' }, dev, {});
    expect(c.outcome).toBe('pass');
  });
});
