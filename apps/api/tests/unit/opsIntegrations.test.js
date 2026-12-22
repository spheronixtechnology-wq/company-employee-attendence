const { CONTRACTS, AdapterError, AdapterOffError, assertContract } = require('../../src/integrations/contracts');
const registry = require('../../src/integrations/registry');
const { ADAPTER_NAMES } = require('../../src/config/opsDefaults');
const { createMocks } = require('../../src/integrations/mock/createMocks');

describe('integration contracts', () => {
  test('contracts cover exactly the adapters named in settings', () => {
    expect(Object.keys(CONTRACTS).sort()).toEqual([...ADAPTER_NAMES].sort());
  });

  test.each(ADAPTER_NAMES)('mock and live %s satisfy the contract', (name) => {
    expect(() => assertContract(name, createMocks().adapters[name])).not.toThrow();
    expect(() => assertContract(name, registry.LIVE_BUILDERS[name]())).not.toThrow();
  });

  test('assertContract names the missing methods', () => {
    expect(() => assertContract('jira', { getIssue() {} })).toThrow(/listOpenIssuesFor/);
    expect(() => assertContract('nope', {})).toThrow(/Unknown adapter/);
  });
});

describe('registry', () => {
  const useModes = (modes, fallback = false) => registry.configure({ getMode: async (n) => modes[n] || 'off', fallback });
  afterAll(() => registry.configure());

  test('off adapter throws AdapterOffError', async () => {
    useModes({});
    await expect(registry.getAdapter('jira')).rejects.toBeInstanceOf(AdapterOffError);
  });

  test('mock adapter returns seeded data, null when unknown', async () => {
    useModes({ jira: 'mock' });
    registry.getMockState().jira.issues.push({ key: 'SPX-1', statusCategory: 'done', assigneeAccountId: 'a1' });
    const jira = await registry.getAdapter('jira');
    expect((await jira.getIssue('SPX-1')).key).toBe('SPX-1');
    expect(await jira.getIssue('SPX-2')).toBeNull();
  });

  test('demo fallback is predictable', async () => {
    useModes({ jira: 'mock', github: 'mock', razorpay: 'mock', calls: 'mock' }, true);
    const jira = await registry.getAdapter('jira');
    expect((await jira.getIssue('SPX-12')).statusCategory).toBe('done');
    expect((await jira.getIssue('SPX-17')).statusCategory).toBe('inprogress');
    const gh = await registry.getAdapter('github');
    expect((await gh.findLinkedWork({ issueKey: 'SPX-13', username: 'u' })).commits).toHaveLength(0);
    expect((await gh.findLinkedWork({ issueKey: 'SPX-10', username: 'u' })).commits[0].author).toBe('u');
    const rp = await registry.getAdapter('razorpay');
    expect(await rp.getPayment('pay_mock15000')).toMatchObject({ status: 'captured', amountPaise: 1500000 });
    expect((await rp.getPayment('pay_mockfail1')).status).toBe('failed');
    const calls = await registry.getAdapter('calls');
    const a = await calls.getDailySummary({ agentId: 'A1', day: '2026-12-21' });
    expect(a).toEqual(await calls.getDailySummary({ agentId: 'A1', day: '2026-12-21' }));
    expect(a.calls).toBeGreaterThanOrEqual(45);
  });

  test('a mock told to fail throws AdapterError (source down)', async () => {
    useModes({ razorpay: 'mock' });
    registry.getMockState().razorpay.failWith = 'Razorpay is down';
    const rp = await registry.getAdapter('razorpay');
    await expect(rp.getPayment('pay_1')).rejects.toBeInstanceOf(AdapterError);
  });

  test('live adapter without keys fails with a clear message', async () => {
    useModes({ calls: 'live' });
    delete process.env.CALLS_API_BASE_URL;
    const calls = await registry.getAdapter('calls');
    await expect(calls.getDailySummary({ agentId: 'x', day: '2026-12-21' })).rejects.toThrow(/CALLS_API_BASE_URL/);
  });

  test('slack mock records messages', async () => {
    useModes({ slack: 'mock' });
    const slack = await registry.getAdapter('slack');
    await slack.sendDirectMessage({ email: 'a@x.com', text: 'hi' });
    await slack.postToChannel({ channel: 'ops', text: 'digest' });
    expect(registry.getMockState().slack.dms).toEqual([{ email: 'a@x.com', text: 'hi' }]);
    expect(registry.getMockState().slack.posts).toEqual([{ channel: 'ops', text: 'digest' }]);
  });

  test('default mode lookup reads Settings', async () => {
    registry.configure({ getMode: null });
    const svc = require('../../src/services/opsSettings.service');
    svc.configure({ store: { findAll: async () => [{ key: 'integrations.lms.mode', value: 'mock' }] } });
    expect(await registry.getAdapter('lms')).toBeDefined();
    await expect(registry.getAdapter('jira')).rejects.toBeInstanceOf(AdapterOffError);
    svc.configure();
  });
});

describe('live Jira findAccountByEmail (email only)', () => {
  const { createJira } = require('../../src/integrations/live/jira');
  const realFetch = global.fetch;
  let calls;
  const answer = (users) => {
    global.fetch = async (url) => {
      calls.push(String(url));
      return { status: 200, text: async () => JSON.stringify(users) };
    };
  };
  const person = (o) => ({ accountId: 'a1', accountType: 'atlassian', active: true, displayName: 'P', ...o });

  beforeEach(() => {
    calls = [];
    Object.assign(process.env, { JIRA_BASE_URL: 'https://site.atlassian.net', JIRA_EMAIL: 'bot@x.com', JIRA_API_TOKEN: 't' });
  });
  afterAll(() => {
    global.fetch = realFetch;
    ['JIRA_BASE_URL', 'JIRA_EMAIL', 'JIRA_API_TOKEN'].forEach((k) => delete process.env[k]);
  });

  test('searches Jira with the trimmed, lowercased email', async () => {
    answer([person({})]);
    expect(await createJira().findAccountByEmail(' V@X.com ')).toBe('a1');
    expect(calls[0]).toContain('/rest/api/3/user/search?query=v%40x.com');
  });

  test('accepts a hidden email, but not a shown email that differs', async () => {
    answer([person({ emailAddress: 'other@x.com' })]);
    expect(await createJira().findAccountByEmail('v@x.com')).toBeNull();
    answer([person({ emailAddress: 'V@x.com' })]);
    expect(await createJira().findAccountByEmail('v@x.com')).toBe('a1');
  });

  test('ignores apps and deactivated accounts, and refuses two matches', async () => {
    answer([person({ accountType: 'app', accountId: 'bot' }), person({ active: false, accountId: 'old' })]);
    expect(await createJira().findAccountByEmail('v@x.com')).toBeNull();
    answer([person({ accountId: 'a1' }), person({ accountId: 'a2' })]);
    expect(await createJira().findAccountByEmail('v@x.com')).toBeNull();
  });

  test('listOpenIssuesForMany: one search for everyone, open tickets only, all pages', async () => {
    const bodies = [];
    const pages = [
      { issues: [{ key: 'KAN-1', fields: { summary: 'a', status: { name: 'To Do', statusCategory: { key: 'new' } }, assignee: { accountId: 'a1' }, updated: '2026-12-22T10:00:00.000+0530' } }], nextPageToken: 'p2' },
      { issues: [{ key: 'KAN-2', fields: { summary: 'b', status: { name: 'Testing', statusCategory: { key: 'indeterminate' } }, assignee: { accountId: 'a2' } } }], isLast: true },
    ];
    global.fetch = async (url, opts) => {
      bodies.push(JSON.parse(opts.body));
      return { status: 200, text: async () => JSON.stringify(pages[bodies.length - 1]) };
    };
    process.env.JIRA_PROJECT_KEYS = 'KAN,SC';
    const out = await createJira().listOpenIssuesForMany({ accountIds: ['a1', 'a"2'] });
    delete process.env.JIRA_PROJECT_KEYS;
    expect(bodies[0].jql).toBe('assignee in ("a1","a2") AND statusCategory != Done AND project in ("KAN","SC") ORDER BY updated DESC');
    expect(bodies[0].fields).toContain('updated');
    expect(bodies[1].nextPageToken).toBe('p2');
    expect(out.map((i) => [i.key, i.assigneeAccountId, i.statusCategory])).toEqual([['KAN-1', 'a1', 'todo'], ['KAN-2', 'a2', 'inprogress']]);
    expect(out[0].updatedAt).toBe('2026-12-22T10:00:00.000+0530');
    expect(await createJira().listOpenIssuesForMany({ accountIds: [] })).toEqual([]);
  });

  test('does not call Jira for an empty or malformed email', async () => {
    answer([person({})]);
    expect(await createJira().findAccountByEmail('')).toBeNull();
    expect(await createJira().findAccountByEmail('not-an-email')).toBeNull();
    expect(calls).toHaveLength(0);
  });
});
