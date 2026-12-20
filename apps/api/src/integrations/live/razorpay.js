'use strict';

/** Razorpay Payments API. Env: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET (test-mode keys work the same). */
const { request, requireEnv, basic } = require('./http');

/** Pure: Razorpay payment JSON -> Payment. Keeps no contact details (email/phone stay in Razorpay). */
const mapPayment = (p) => ({
  id: p.id,
  status: p.status,
  amountPaise: Number(p.amount) || 0,
  currency: p.currency || 'INR',
  capturedAt: p.status === 'captured' || p.captured ? new Date(((p.captured_at || p.created_at) || 0) * 1000).toISOString() : null,
  leadRef: (p.notes && (p.notes.leadId || p.notes.lead_id)) || null,
});

const createRazorpay = () => {
  const auth = () => {
    const [id, secret] = requireEnv('Razorpay', ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET']);
    return { Authorization: basic(id, secret) };
  };
  return {
    async getPayment(id) {
      const res = await request('Razorpay', `https://api.razorpay.com/v1/payments/${encodeURIComponent(id)}`, { headers: auth(), notFound: [400, 404] });
      return res.notFound ? null : mapPayment(res.body);
    },
    async listCaptured({ from, to }) {
      const f = Math.floor(Date.parse(from) / 1000);
      const t = Math.floor(Date.parse(to) / 1000);
      const out = [];
      for (let skip = 0; skip < 1000; skip += 100) {
        const res = await request('Razorpay', `https://api.razorpay.com/v1/payments?from=${f}&to=${t}&count=100&skip=${skip}`, { headers: auth() });
        const items = (res.body && res.body.items) || [];
        out.push(...items.filter((p) => p.status === 'captured').map(mapPayment));
        if (items.length < 100) break;
      }
      return out;
    },
  };
};

module.exports = { createRazorpay, mapPayment };
