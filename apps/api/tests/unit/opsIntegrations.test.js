const { CONTRACTS, AdapterError, AdapterOffError, assertContract } = require('../../src/integrations/contracts');
const registry = require('../../src/integrations/registry');
const { ADAPTER_NAMES } = require('../../src/config/opsDefaults');
const { createMocks } = require('../../src/integrations/mock/createMocks');

describe('integration contracts', () => {
  test('contracts cover exactly the adapters named in settings', () => {
    expect(Object.keys(CONTRACTS).sort()).toEqual([...ADAPTER_NAMES].sort());
  });

  test.each(ADAPTER_NAMES)('mock %s satisfies its contract', (name) => {
    expect(() => assertContract(name, createMocks().adapters[name])).not.toThrow();
  });

  test.each(ADAPTER_NAMES)('live placeholder %s satisfies its contract and fails clearly', async (name) => {
    const impl = assertContract(name, registry.LIVE_BUILDERS[name]());
    const method = CONTRACTS[name][0];
    await expect(impl[method]({})).rejects.toThrow(/not built yet/);
  });

  test('assertContract names the missing methods', () => {
    expect(() => assertContract('jira', { getIssue() {} })).toThrow(/listIssuesDoneBy/);
    expect(() => assertContract('nope', {})).toThrow(/Unknown adapter/);
  });
});

describe('registry', () => {
  const useModes = (modes) => registry.configure({ getMode: async (n) => modes[n] || 'off' });

  test('off adapter throws AdapterOffError', async () => {
    useModes({});
    await expect(registry.getAdapter('jira')).rejects.toBeInstanceOf(AdapterOffError);
  });

  test('mock adapter returns fake data', async () => {
    useModes({ jira: 'mock' });
    registry.getMockState().jira.issues.push({ key: 'LMS-1', statusCategory: 'done', assigneeAccountId: 'a1', resolvedAt: '2026-12-21T10:00:00Z' });
    const jira = await registry.getAdapter('jira');
    expect((await jira.getIssue('LMS-1')).key).toBe('LMS-1');
    expect(await jira.getIssue('LMS-2')).toBeNull();
    expect(await jira.listIssuesDoneBy({ accountId: 'a1', from: '2026-12-21T00:00:00Z', to: '2026-12-21T23:59:59Z' })).toHaveLength(1);
  });

  test('live adapter is a clear not-built error for now', async () => {
    useModes({ calls: 'live' });
    const calls = await registry.getAdapter('calls');
    await expect(calls.getCallDay({ agentId: 'x', day: '2026-12-21' })).rejects.toMatchObject({ name: 'AdapterError', retryable: false });
  });

  test('unknown adapter name is rejected', async () => {
    useModes({});
    await expect(registry.getAdapter('zoom')).rejects.toThrow(/Unknown adapter/);
  });

  test('a mock told to fail throws AdapterError (source down)', async () => {
    useModes({ razorpay: 'mock' });
    registry.getMockState().razorpay.failWith = 'Razorpay is down';
    const rp = await registry.getAdapter('razorpay');
    await expect(rp.getPayment('pay_1')).rejects.toBeInstanceOf(AdapterError);
  });

  test('slack mock records messages', async () => {
    useModes({ slack: 'mock' });
    const slack = await registry.getAdapter('slack');
    await slack.sendDirectMessage({ to: 'U1', text: 'hi' });
    await slack.postToChannel({ channel: 'ops', text: 'digest' });
    expect(registry.getMockState().slack.dms).toEqual([{ to: 'U1', text: 'hi' }]);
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
