'use strict';

const { AdapterError } = require('../contracts');

/**
 * Small fetch wrapper for adapters. Returns { status, body } for 2xx and 404;
 * throws AdapterError for timeouts, network errors, auth errors and 5xx.
 * Never puts headers (which hold secrets) into error messages.
 */
const request = async (adapter, url, { method = 'GET', headers = {}, body, timeoutMs = 10000, notFound = [404] } = {}) => {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const why = err && err.name === 'TimeoutError' ? `timed out after ${timeoutMs / 1000}s` : 'could not be reached';
    throw new AdapterError(`${adapter} ${why}.`, { adapter, cause: err });
  }
  const textBody = await res.text();
  let parsed = null;
  try {
    parsed = textBody ? JSON.parse(textBody) : null;
  } catch (e) {
    parsed = textBody;
  }
  if (notFound.includes(res.status)) return { status: res.status, body: parsed, notFound: true };
  if (res.status === 401 || res.status === 403) {
    throw new AdapterError(`${adapter} rejected the credentials (HTTP ${res.status}). Check the keys in .env.`, { adapter, retryable: false });
  }
  if (res.status === 429) throw new AdapterError(`${adapter} rate limit reached; will retry later.`, { adapter });
  if (res.status >= 400) {
    throw new AdapterError(`${adapter} returned HTTP ${res.status}.`, { adapter, retryable: res.status >= 500 });
  }
  return { status: res.status, body: parsed, notFound: false };
};

const requireEnv = (adapter, names) => {
  const missing = names.filter((n) => !process.env[n]);
  if (missing.length) {
    throw new AdapterError(`${adapter} is set to live but ${missing.join(', ')} ${missing.length > 1 ? 'are' : 'is'} missing in .env.`, { adapter, retryable: false });
  }
  return names.map((n) => process.env[n]);
};

const basic = (user, pass) => `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
const trimSlash = (u) => String(u).replace(/\/+$/, '');

module.exports = { request, requireEnv, basic, trimSlash };
