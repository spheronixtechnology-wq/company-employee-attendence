const { decide, isRetryable } = require('../../src/services/ops/verification/engine');
const { runChecks } = require('../../src/services/ops/verification/checks');
const { AdapterError, AdapterOffError } = require('../../src/integrations/contracts');

const c = (outcome, reason = outcome) => ({ check: 'x', outcome, reason });

describe('decide', () => {
  test('all pass -> verified', () => expect(decide([c('pass'), c('pass')]).result).toBe('verified'));
  test('any fail -> flagged, even with others passing', () => expect(decide([c('pass'), c('fail', 'no ticket')])).toEqual({ result: 'flagged', reason: 'no ticket' }));
  test('partial, manual or unavailable -> review', () => {
    expect(decide([c('pass'), c('partial')]).result).toBe('review');
    expect(decide([c('manual')]).result).toBe('review');
    expect(decide([c('unavailable')]).result).toBe('review');
  });
  test('source down is never flagged', () => expect(decide([c('unavailable'), c('unavailable')]).result).not.toBe('flagged'));
  test('no rule -> review', () => expect(decide([]).result).toBe('review'));
  test('unknown outcome throws', () => expect(() => decide([c('maybe')])).toThrow());
  test('retryable when a source was down or a person must act', () => {
    expect(isRetryable([c('unavailable')])).toBe(true);
    expect(isRetryable([c('pass'), c('fail')])).toBe(false);
  });
});

/** A getAdapter that serves fakes, throws off for missing ones. */
const adapters = (map) => async (name) => {
  if (map[name] instanceof Error) throw map[name];
  if (!map[name]) throw new AdapterOffError(name);
  return map[name];
};

const user = { email: 'v@x.com', jiraAccountId: 'acc1', githubUsername: 'vishwa', callsAgentId: 'AG1' };
const task = (o = {}) => ({ _id: 't1', day: '2026-12-21', title: 'Fix login', jiraKey: 'SPX-12', claim: {}, leadApproval: { status: 'none' }, attachment: {}, ...o });
const run = (requires, o, map, lookups) => runChecks(requires, { task: task(o), user, getAdapter: adapters(map), lookups });

describe('checks', () => {
  const doneIssue = { key: 'SPX-12', status: 'Done', statusCategory: 'done', assigneeAccountId: 'acc1' };

  test('dev task: Jira Done + own commit -> verified', async () => {
    const out = await run(['jira.done', 'github.linked'], {}, {
      jira: { getIssue: async () => doneIssue },
      github: { findLinkedWork: async () => ({ commits: [{ author: 'Vishwa' }], pullRequests: [] }) },
    });
    expect(decide(out).result).toBe('verified');
    expect(out[0].evidence[0]).toMatchObject({ source: 'jira', refId: 'SPX-12' });
  });

  test('Jira ticket not Done -> flagged with the status in the reason', async () => {
    const out = await run(['jira.done'], {}, { jira: { getIssue: async () => ({ ...doneIssue, status: 'In Review', statusCategory: 'inprogress' }) } });
    expect(decide(out)).toEqual({ result: 'flagged', reason: 'Jira ticket SPX-12 is "In Review", not Done.' });
  });

  test('Jira assigned to someone else -> flagged; unlinked person -> review', async () => {
    const other = { jira: { getIssue: async () => ({ ...doneIssue, assigneeAccountId: 'zzz' }) } };
    expect(decide(await run(['jira.done'], {}, other)).result).toBe('flagged');
    const out = await runChecks(['jira.done'], { task: task(), user: { ...user, jiraAccountId: null }, getAdapter: adapters({ jira: { getIssue: async () => doneIssue } }) });
    expect(decide(out).result).toBe('review');
  });

  test('no Jira key -> flagged', async () => {
    expect(decide(await run(['jira.done'], { jiraKey: null }, {})).result).toBe('flagged');
  });

  test('Jira down -> review, not flagged; Jira off -> review', async () => {
    const down = await run(['jira.done'], {}, { jira: new AdapterError('Jira timed out.', { adapter: 'jira' }) });
    expect(down[0].outcome).toBe('unavailable');
    expect(decide(down).result).toBe('review');
    const off = await run(['jira.done'], {}, {});
    expect(off[0].reason).toMatch(/switched off/);
  });

  test('commit by someone else -> review; none at all -> flagged', async () => {
    const someoneElse = await run(['github.linked'], {}, { github: { findLinkedWork: async () => ({ commits: [{ author: 'bhagya' }], pullRequests: [] }) } });
    expect(decide(someoneElse).result).toBe('review');
    const none = await run(['github.linked'], {}, { github: { findLinkedWork: async () => ({ commits: [], pullRequests: [] }) } });
    expect(decide(none).result).toBe('flagged');
  });

  test('content: lead pending -> review, approved -> pass, rework -> flagged', async () => {
    expect((await run(['lead.approved'], {}, {}))[0].outcome).toBe('manual');
    expect((await run(['lead.approved'], { leadApproval: { status: 'approved' } }, {}))[0].outcome).toBe('pass');
    const r = await run(['lead.approved'], { leadApproval: { status: 'rejected', note: 'fix examples' } }, {});
    expect(r[0]).toMatchObject({ outcome: 'fail', reason: 'Team lead asked for rework: fix examples' });
  });

  test('calls: enough calls -> pass; fewer than claimed -> flagged with both numbers', async () => {
    const calls = { getDailySummary: async () => ({ calls: 50, connectedCalls: 20, followUps: 5, demoBookings: 2 }) };
    expect((await run(['calls.countAtLeastClaim'], { claim: { calls: 50 } }, { calls }))[0].outcome).toBe('pass');
    const bad = await run(['calls.countAtLeastClaim'], { claim: { calls: 60, demoBookings: 3 } }, { calls });
    expect(bad[0].outcome).toBe('fail');
    expect(bad[0].reason).toMatch(/claimed 60 calls, Spheronix Calls shows 50/);
    expect(bad[0].reason).toMatch(/demo bookings/);
  });

  test('calls: agent id not linked -> review, never flagged', async () => {
    const out = await runChecks(['calls.countAtLeastClaim'], { task: task({ claim: { calls: 5 } }), user: { ...user, callsAgentId: null }, getAdapter: adapters({}) });
    expect(decide(out).result).toBe('review');
  });

  test('admission: captured and amount matches -> verified', async () => {
    const rp = { getPayment: async () => ({ id: 'pay_A1b2C3d4', status: 'captured', amountPaise: 1500000 }) };
    const lookups = { storedPayment: async () => null, otherClaimOfPayment: async () => null };
    const out = await run(['razorpay.captured', 'razorpay.amountMatches'], { claim: { paymentId: 'pay_A1b2C3d4', amount: 15000 } }, { razorpay: rp }, lookups);
    expect(decide(out).result).toBe('verified');
  });

  test('admission: amount mismatch, failed payment, unknown payment -> flagged', async () => {
    const lookups = { storedPayment: async () => null, otherClaimOfPayment: async () => null };
    const pay = (p) => ({ razorpay: { getPayment: async () => p } });
    const claim = { paymentId: 'pay_A1b2C3d4', amount: 15000 };
    const mism = await run(['razorpay.amountMatches'], { claim }, pay({ id: 'pay_A1b2C3d4', status: 'captured', amountPaise: 1000000 }), lookups);
    expect(mism[0].reason).toMatch(/claimed Rs 15,000, Razorpay shows Rs 10,000/);
    expect((await run(['razorpay.captured'], { claim }, pay({ id: 'x', status: 'failed' }), lookups))[0].outcome).toBe('fail');
    expect((await run(['razorpay.captured'], { claim }, pay(null), lookups))[0].reason).toMatch(/no payment/);
  });

  test('admission: same payment claimed by two people -> flagged', async () => {
    const lookups = { storedPayment: async () => null, otherClaimOfPayment: async () => ({ name: 'Pavan', day: '2026-12-20' }) };
    const out = await run(['razorpay.captured'], { claim: { paymentId: 'pay_A1b2C3d4', amount: 1 } }, {}, lookups);
    expect(out[0].reason).toBe('Payment pay_A1b2C3d4 is already claimed by Pavan on 2026-12-20.');
  });

  test('admission: webhook evidence works even with Razorpay API off', async () => {
    const lookups = { storedPayment: async () => ({ id: 'pay_A1b2C3d4', status: 'captured', amountPaise: 1500000 }), otherClaimOfPayment: async () => null };
    const out = await run(['razorpay.captured', 'razorpay.amountMatches'], { claim: { paymentId: 'pay_A1b2C3d4', amount: 15000 } }, {}, lookups);
    expect(decide(out).result).toBe('verified');
  });

  test('other: upload -> review, none -> flagged', async () => {
    expect(decide(await run(['manual.upload'], { attachment: { key: 'k', name: 'a.png' } }, {})).result).toBe('review');
    expect(decide(await run(['manual.upload'], {}, {})).result).toBe('flagged');
  });

  test('LMS upload found -> pass, none -> fail', async () => {
    expect((await run(['lms.uploaded'], {}, { lms: { listUploads: async () => [{ id: 1 }] } }))[0].outcome).toBe('pass');
    expect((await run(['lms.uploaded'], {}, { lms: { listUploads: async () => [] } }))[0].outcome).toBe('fail');
  });

  test('unknown check name -> review (configuration problem)', async () => {
    expect(decide(await run(['nope.check'], {}, {})).result).toBe('review');
  });
});
