'use strict';

/**
 * Marketing My Day: today's numbers so far from Spheronix Calls (calls, follow-ups, demos and
 * payments the Calls app recorded), for the progress bars and to pre-fill the EOD numbers.
 * Never throws: when Calls cannot answer, the page shows why and the person types the numbers.
 */
const registry = require('../../integrations/registry');
const settingsService = require('../opsSettings.service');
const { nowIn } = require('./opsTime');

const CACHE_MS = 2 * 60 * 1000;
const cache = new Map(); // userId|day -> { at, data }
const clearCallsTodayCache = () => cache.clear();

const callsToday = async (user, { now = new Date() } = {}) => {
  const s = await settingsService.getAll();
  const { day } = nowIn(s['schedule.timezone'], now);
  const base = { day, available: false, summary: null, note: null };
  if (!user.callsAgentId) {
    return { ...base, note: 'Your Spheronix Calls ID is not set yet, so today\'s numbers cannot be read. The admin can add it in Ops Connections → People. You can still type your numbers.' };
  }
  const key = `${user._id}|${day}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;

  let data;
  try {
    const calls = await registry.getAdapter('calls');
    const sum = await calls.getDailySummary({ agentId: user.callsAgentId, day });
    data = sum
      ? {
          ...base,
          available: true,
          summary: {
            calls: sum.calls,
            connectedCalls: sum.connectedCalls,
            followUps: sum.followUps,
            demoBookings: sum.demoBookings,
            demoAttended: sum.demoAttended,
            payments: (sum.payments || []).map((p) => ({ paymentId: p.paymentId, amount: p.amount, at: p.at })),
          },
        }
      : { ...base, available: true, summary: { calls: 0, connectedCalls: 0, followUps: 0, demoBookings: 0, demoAttended: 0, payments: [] } };
  } catch (err) {
    const note =
      err.name === 'AdapterOffError'
        ? 'Spheronix Calls is not connected yet, so type your numbers. The admin can connect it in Ops Connections.'
        : `Spheronix Calls could not be read (${err.message}). Type your numbers; they are checked later.`;
    return { ...base, note };
  }
  cache.set(key, { at: Date.now(), data });
  return data;
};

module.exports = { callsToday, clearCallsTodayCache };
