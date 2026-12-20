#!/usr/bin/env node
/**
 * Releases one version to production on Render, checks it, and puts the old version back if anything fails.
 *
 *   node scripts/release/release.js --commit <full sha>
 *   node scripts/release/release.js --rollback
 *
 * Env: RENDER_API_KEY, API_SERVICE (Render service id), PORTAL_SERVICES (comma list of ids), API_URL, PAGES (comma list).
 */
const { smoke } = require('./smoke');

const FAILED = ['build_failed', 'update_failed', 'pre_deploy_failed', 'canceled', 'deactivated'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const list = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);

const createRender = ({ apiKey, base = 'https://api.render.com/v1', everySeconds = 10, timeoutSeconds = 1200 }) => {
  const call = async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw new Error(`Render answered HTTP ${res.status} to ${method} ${path}`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  };
  const deploys = async (service) => (await call('GET', `/services/${service}/deploys?limit=50`)).map((d) => d.deploy || d);
  const waitLive = async (service, id) => {
    const until = Date.now() + timeoutSeconds * 1000;
    for (;;) {
      const { status } = await call('GET', `/services/${service}/deploys/${id}`);
      if (status === 'live') return;
      if (FAILED.includes(status)) throw new Error(`The deploy of ${service} ended as ${status}.`);
      if (Date.now() > until) throw new Error(`The deploy of ${service} took too long (last status: ${status}).`);
      await sleep(everySeconds * 1000);
    }
  };
  return {
    live: async (service) => (await deploys(service)).find((d) => d.status === 'live') || null,
    /** The version that was live before the current one ("deactivated" means it was live once). */
    before: async (service) => {
      const all = await deploys(service);
      const now = all.findIndex((d) => d.status === 'live');
      return all.slice(now + 1).find((d) => d.status === 'deactivated') || null;
    },
    deploy: async (service, commitId) => {
      const d = await call('POST', `/services/${service}/deploys`, { commitId, clearCache: 'do_not_clear' });
      await waitLive(service, d.id);
    },
    rollback: async (service, deployId) => {
      const d = await call('POST', `/services/${service}/rollback`, { deployId });
      await waitLive(service, d.id);
    },
  };
};

/** Puts each service back to the given deploy. Tries all of them even if one fails. */
const putBack = async (render, changed, log) => {
  const stuck = [];
  for (const { service, previous } of [...changed].reverse()) {
    try {
      await render.rollback(service, previous.id);
      log(`${service} is back on the old version`);
    } catch (err) {
      stuck.push(`${service} (${err.message})`);
    }
  }
  return stuck;
};

const release = async ({ render, commit, apiService, portalServices, apiUrl, pages, check = smoke, log = console.log }) => {
  const services = [apiService, ...portalServices];
  const previous = new Map();
  for (const s of services) {
    const live = await render.live(s);
    if (!live) throw new Error(`${s} has no live version to go back to, so nothing was released. Deploy it once in Render first.`);
    previous.set(s, live);
  }

  const changed = [];
  try {
    // The API goes first: portals must never call an API older than themselves.
    for (const s of services) {
      changed.push({ service: s, previous: previous.get(s) });
      log(`Deploying ${s}`);
      await render.deploy(s, commit);
      if (s === apiService) await check({ api: apiUrl, commit, waitSeconds: 180, log });
    }
    await check({ api: apiUrl, commit, pages, waitSeconds: 60, log });
  } catch (err) {
    log(`Failed: ${err.message} Putting the old version back.`);
    const stuck = await putBack(render, changed, log);
    if (stuck.length) throw new Error(`${err.message} ROLLBACK ALSO FAILED for ${stuck.join(', ')}. Fix it in Render now.`);
    throw new Error(`${err.message} The old version is running again.`);
  }
  log('Released');
};

const rollbackAll = async ({ render, apiService, portalServices, apiUrl, pages, check = smoke, log = console.log }) => {
  const targets = [];
  for (const service of [apiService, ...portalServices]) {
    const previous = await render.before(service);
    if (!previous) throw new Error(`${service} has no earlier version, so nothing was changed.`);
    targets.push({ service, previous });
  }
  const stuck = await putBack(render, targets, log); // portals first, then the API
  if (stuck.length) throw new Error(`Rollback failed for ${stuck.join(', ')}. Fix it in Render now.`);
  await check({ api: apiUrl, pages, waitSeconds: 180, log });
  log('The previous version is running');
};

/** v<year>.<month>.<number>, counting releases within the month. */
const nextTag = (tags, now = new Date()) => {
  const prefix = `v${now.getUTCFullYear()}.${String(now.getUTCMonth() + 1).padStart(2, '0')}.`;
  const numbers = tags.filter((t) => t.startsWith(prefix)).map((t) => Number(t.slice(prefix.length))).filter(Number.isInteger);
  return prefix + (Math.max(0, ...numbers) + 1);
};

module.exports = { createRender, release, rollbackAll, nextTag };

if (require.main === module) {
  const { RENDER_API_KEY, API_SERVICE, PORTAL_SERVICES, API_URL, PAGES } = process.env;
  const missing = Object.entries({ RENDER_API_KEY, API_SERVICE, PORTAL_SERVICES, API_URL, PAGES }).filter(([, v]) => !v).map(([k]) => k);
  const commit = process.argv[process.argv.indexOf('--commit') + 1];
  const back = process.argv.includes('--rollback');
  const run = async () => {
    if (missing.length) throw new Error(`Not set up yet: ${missing.join(', ')}. See docs/releases.md.`);
    if (!back && !/^[0-9a-f]{40}$/.test(commit || '')) throw new Error('Give the full commit with --commit.');
    const options = { render: createRender({ apiKey: RENDER_API_KEY }), commit, apiService: API_SERVICE, portalServices: list(PORTAL_SERVICES), apiUrl: API_URL, pages: list(PAGES) };
    await (back ? rollbackAll(options) : release(options));
  };
  run().catch((err) => {
    console.error(`::error::${err.message}`);
    process.exit(1);
  });
}
