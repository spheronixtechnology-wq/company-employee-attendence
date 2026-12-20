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
