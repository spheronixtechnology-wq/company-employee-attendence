'use strict';

/** Spheronix Calls read-only API (see docs/spheronix-calls-api.yaml). Env: CALLS_API_BASE_URL, CALLS_API_KEY. */
const { request, requireEnv, trimSlash } = require('./http');

const num = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);

const mapSummary = (b) => ({
  calls: num(b.calls),
  connectedCalls: num(b.connectedCalls),
  talkMinutes: num(b.talkMinutes),
  followUps: num(b.followUps),
  demoBookings: num(b.demoBookings),
  demoAttended: num(b.demoAttended),
  // lead ids and stages only; the Calls API must never send phone numbers
  statusChanges: (b.statusChanges || []).map((c) => ({ leadId: c.leadId, from: c.from, to: c.to, at: c.at })),
  payments: (b.payments || []).map((p) => ({ leadId: p.leadId, paymentId: p.paymentId, amount: num(p.amount), at: p.at })),
});

const createCalls = () => {
  const cfg = () => {
    const [base, key] = requireEnv('Spheronix Calls', ['CALLS_API_BASE_URL', 'CALLS_API_KEY']);
    return { base: trimSlash(base), headers: { 'x-api-key': key } };
  };
  return {
    async getDailySummary({ agentId, day }) {
      const { base, headers } = cfg();
      const url = `${base}/api/ops/daily-summary?date=${encodeURIComponent(day)}&agentId=${encodeURIComponent(agentId)}`;
      const res = await request('Spheronix Calls', url, { headers });
      return res.notFound || !res.body ? null : mapSummary(res.body);
    },
    async listLeadChanges({ since }) {
      const { base, headers } = cfg();
      const res = await request('Spheronix Calls', `${base}/api/ops/leads/changes?since=${encodeURIComponent(since)}`, { headers });
      const list = res.body && (res.body.changes || res.body);
      return Array.isArray(list) ? list.map((c) => ({ leadId: c.leadId, agentId: c.agentId, from: c.from, to: c.to, at: c.at })) : [];
    },
  };
};

module.exports = { createCalls, mapSummary };
