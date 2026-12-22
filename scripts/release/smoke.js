#!/usr/bin/env node
/**
 * Checks that a site is up, and optionally that a given version is the one running.
 *
 *   node scripts/release/smoke.js --api https://api.example.com --commit <sha> --wait 900 --pages https://a.example.com,https://b.example.com
 *
 * --commit  keep checking until /health reports this commit (needs --wait)
 * --wait    seconds to keep trying (default 60)
 * With SMOKE_EMAIL and SMOKE_PASSWORD set it also logs in as that admin.
 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const get = (url, options = {}) => fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(20000), ...options });

const smoke = async ({ api, commit = null, pages = [], waitSeconds = 60, everySeconds = 10, email = null, password = null, log = console.log }) => {
  const base = api.replace(/\/+$/, '');
  const until = Date.now() + waitSeconds * 1000;
  let last = 'no answer yet';
  for (;;) {
    try {
      const res = await get(`${base}/health`);
      const body = await res.json();
      if (!res.ok || !body.success) last = `/health answered ${res.status}`;
      else if (commit && body.commit !== commit) last = `the running version is ${String(body.commit).slice(0, 7)}, not ${commit.slice(0, 7)}`;
      else {
        const ready = await get(`${base}/health/ready`); // 404 on versions before December 2026
        if (ready.ok || ready.status === 404) break;
        last = 'the database does not answer';
      }
    } catch (err) {
      last = `/health did not answer (${err.message})`;
    }
    if (Date.now() + everySeconds * 1000 > until) throw new Error(`The API check failed: ${last}.`);
    log(`Waiting: ${last}`);
    await sleep(everySeconds * 1000);
  }
  log(`API is up${commit ? ` on ${commit.slice(0, 7)}` : ''}`);

  for (const page of pages) {
    const res = await get(page);
    const html = await res.text();
    if (!res.ok || !html.includes('<div id="root"')) throw new Error(`${page} did not load (HTTP ${res.status}).`);
    log(`${page} loads`);
  }

  if (email && password) {
    const res = await get(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-portal-role': 'admin' }, body: JSON.stringify({ email, password }) });
    if (!res.ok) throw new Error(`The test login was refused (HTTP ${res.status}).`);
    log('Test login works');
  }
};

module.exports = { smoke };

if (require.main === module) {
  const arg = (name) => {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 ? process.argv[i + 1] : null;
  };
  const api = arg('api');
  if (!api) {
    console.error('Give the API address with --api');
    process.exit(2);
  }
  smoke({
    api,
    commit: arg('commit'),
    waitSeconds: Number(arg('wait') || 60),
    pages: (arg('pages') || '').split(',').map((s) => s.trim()).filter(Boolean),
    email: process.env.SMOKE_EMAIL,
    password: process.env.SMOKE_PASSWORD,
  }).catch((err) => {
    console.error(`::error::${err.message}`);
    process.exit(1);
  });
}
