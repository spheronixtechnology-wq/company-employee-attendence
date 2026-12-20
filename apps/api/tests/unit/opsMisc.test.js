const crypto = require('crypto');
const { isValidSignature } = require('../../src/services/ops/opsWebhook.service');
const { formatDigest } = require('../../src/services/ops/opsDigest.service');
const { mapIssue } = require('../../src/integrations/live/jira');
const { mapPayment } = require('../../src/integrations/live/razorpay');
const { mentions } = require('../../src/integrations/live/github');
const { mapSummary } = require('../../src/integrations/live/calls');
const { request } = require('../../src/integrations/live/http');
const { roleFor } = require('../../src/services/ops/opsPeople.service');
const { attendanceState } = require('../../src/services/ops/opsTeam.service');

describe('Razorpay webhook signature', () => {
  const body = Buffer.from('{"event":"payment.captured"}');
  const sig = crypto.createHmac('sha256', 'whsec').update(body).digest('hex');
  test('accepts the right signature', () => expect(isValidSignature(body, sig, 'whsec')).toBe(true));
  test('rejects wrong secret, changed body, missing values', () => {
    expect(isValidSignature(body, sig, 'other')).toBe(false);
    expect(isValidSignature(Buffer.from('{"event":"x"}'), sig, 'whsec')).toBe(false);
    expect(isValidSignature(body, '', 'whsec')).toBe(false);
    expect(isValidSignature(body, sig, '')).toBe(false);
  });
});

test('digest text matches the plan format', () => {
  const text = formatDigest({ day: '2026-12-21', people: 7, present: 6, leave: 1, tasks: { total: 21, verified: 17, review: 2, flagged: 2, blocked: 0 }, marketing: { calls: 118, demos: 6, payments: 2 }, planMissing: [], eodMissing: ['Naveen'] }, 'https://admin.example.com/');
  expect(text).toBe(['*Ops digest 2026-12-21*', '6 of 7 present (1 on leave) · 21 tasks · 17 verified · 2 review · 2 flagged', 'Marketing: 118 calls, 6 demos, 2 payments', 'No EOD: Naveen', 'https://admin.example.com'].join('\n'));
});

describe('live adapter mapping', () => {
  test('Jira issue + reopen count from changelog', () => {
    const raw = {
      key: 'SPX-4',
      fields: { summary: 'Login', status: { name: 'Done', statusCategory: { key: 'done' } }, assignee: { accountId: 'a1' }, resolutiondate: '2026-12-21T10:00:00.000+0530', project: { key: 'SPX' } },
      changelog: { histories: [{ items: [{ field: 'status', fromString: 'Done', toString: 'In Progress' }] }, { items: [{ field: 'status', fromString: 'In Progress', toString: 'Done' }] }] },
    };
    expect(mapIssue(raw)).toMatchObject({ key: 'SPX-4', statusCategory: 'done', assigneeAccountId: 'a1', reopenCount: 1 });
    expect(mapIssue({ key: 'SPX-5', fields: { status: { name: 'To Do', statusCategory: { key: 'new' } }, assignee: null } }).assigneeAccountId).toBeNull();
  });
  test('Razorpay payment keeps no contact details', () => {
    const p = mapPayment({ id: 'pay_X', status: 'captured', amount: 1500000, currency: 'INR', captured_at: 1766300000, email: 'student@x.com', contact: '+919999999999', notes: { leadId: 'L1' } });
    expect(p).toEqual({ id: 'pay_X', status: 'captured', amountPaise: 1500000, currency: 'INR', capturedAt: new Date(1766300000 * 1000).toISOString(), leadRef: 'L1' });
    expect(JSON.stringify(p)).not.toMatch(/student|9999/);
  });
  test('GitHub key matching is exact', () => {
    expect(mentions('SPX-12', 'SPX-12: fix login')).toBe(true);
    expect(mentions('SPX-12', 'feature/spx-12-login')).toBe(true);
    expect(mentions('SPX-12', 'SPX-123 other')).toBe(false);
    expect(mentions('SPX-12', 'XSPX-12')).toBe(false);
  });
  test('Calls summary drops anything but lead ids and counts', () => {
    const s = mapSummary({ calls: '50', statusChanges: [{ leadId: 'L1', from: 'new', to: 'demo', at: 'x', phone: '999' }] });
    expect(s.calls).toBe(50);
    expect(s.statusChanges[0]).toEqual({ leadId: 'L1', from: 'new', to: 'demo', at: 'x' });
  });
});

describe('http helper', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });
  const reply = (status, body) => {
    global.fetch = jest.fn(async () => ({ status, text: async () => JSON.stringify(body) }));
  };
  test('404 -> notFound, 2xx -> body', async () => {
    reply(404, {});
    expect((await request('Jira', 'https://x')).notFound).toBe(true);
    reply(200, { a: 1 });
    expect((await request('Jira', 'https://x')).body).toEqual({ a: 1 });
  });
  test('401, 500 and network errors throw AdapterError without leaking headers', async () => {
    reply(401, {});
    await expect(request('Jira', 'https://x', { headers: { Authorization: 'Basic SECRET' } })).rejects.toThrow(/credentials/);
    reply(503, {});
    await expect(request('Jira', 'https://x')).rejects.toMatchObject({ name: 'AdapterError', retryable: true });
    global.fetch = jest.fn(async () => {
      throw new Error('ECONNREFUSED');
    });
    const err = await request('Jira', 'https://x', { headers: { Authorization: 'Basic SECRET' } }).catch((e) => e);
    expect(err.message).toBe('Jira could not be reached.');
    expect(err.message).not.toMatch(/SECRET/);
  });
});

describe('people', () => {
  const s = { 'scoring.userRoles': { 'chandra@x.com': 'content' }, 'scoring.teamRoles': { Marketing: 'marketing' } };
  test('role: per-person override, then team map, then guess from team name', () => {
    expect(roleFor({ email: 'chandra@x.com', teamId: { name: 'Technical' } }, s)).toBe('content');
    expect(roleFor({ email: 'j@x.com', teamId: { name: 'marketing' } }, s)).toBe('marketing');
    expect(roleFor({ email: 'n@x.com', teamId: { name: 'Content Team' } }, { 'scoring.userRoles': {}, 'scoring.teamRoles': {} })).toBe('content');
    expect(roleFor({ email: 'v@x.com', teamId: { name: 'Technical' } }, s)).toBe('technical');
  });
  test('attendance state: leave, late with grace, not checked in', () => {
    const base = { tz: 'Asia/Kolkata', officeStart: '09:30', graceMinutes: 10 };
    expect(attendanceState({ ...base, onLeave: true }).state).toBe('leave');
    expect(attendanceState({ ...base, attendance: { checkInTime: '2026-12-21T04:10:00Z' } }).state).toBe('present'); // 09:40
    expect(attendanceState({ ...base, attendance: { checkInTime: '2026-12-21T04:11:00Z' } }).state).toBe('late'); // 09:41
    expect(attendanceState({ ...base, officeStart: null, attendance: { checkInTime: '2026-12-21T06:00:00Z' } }).state).toBe('present');
    expect(attendanceState({ ...base, attendance: null }).state).toBe('not_checked_in');
  });
});
