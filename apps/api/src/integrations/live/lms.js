'use strict';

/** Spheronix Learning Portal read-only API (see docs/ops-lms-api.md). Env: LMS_API_BASE_URL, LMS_API_KEY. */
const { request, requireEnv, trimSlash } = require('./http');

const createLms = () => ({
  async listUploads({ userRef, from, to }) {
    const [base, key] = requireEnv('LMS', ['LMS_API_BASE_URL', 'LMS_API_KEY']);
    const url = `${trimSlash(base)}/api/ops/uploads?userEmail=${encodeURIComponent(userRef)}&from=${from}&to=${to}`;
    const res = await request('LMS', url, { headers: { 'x-api-key': key } });
    const list = (res.body && (res.body.uploads || res.body)) || [];
    return Array.isArray(list)
      ? list.map((u) => ({ id: String(u.id), title: u.title || '', kind: u.kind || 'content', uploadedBy: userRef, uploadedAt: u.uploadedAt }))
      : [];
  },
});

module.exports = { createLms };
