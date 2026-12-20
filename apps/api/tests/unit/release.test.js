const http = require('http');
const { createRender, release, rollbackAll, nextTag } = require('../../../../scripts/release/release');

const COMMIT = 'c'.repeat(40);

/** A small stand-in for Render's API: each service has a list of deploys, newest first. */
const fakeRender = ({ failDeploy = null, failRollback = null } = {}) => {
  const services = Object.fromEntries(['api', 'admin', 'employee'].map((s) => [s, [{ id: `${s}-2`, status: 'live', commit: 'new' }, { id: `${s}-x`, status: 'build_failed' }, { id: `${s}-1`, status: 'deactivated', commit: 'old' }]]));
  const events = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const send = (code, data) => res.writeHead(code).end(JSON.stringify(data));
      if (req.headers.authorization !== 'Bearer key') return send(401, {});
      const [, , service, action, id] = req.url.split('?')[0].split('/');
      const all = services[service];
      const put = (d) => {
        if (d.status === 'live') all.filter((x) => x.status === 'live').forEach((x) => (x.status = 'deactivated'));
        all.unshift(d);
        return send(201, { ...d, status: 'build_in_progress' });
      };
      if (req.method === 'GET') return send(200, id ? all.find((d) => d.id === id) : all.map((deploy) => ({ deploy })));
      const data = JSON.parse(body);
      if (action === 'rollback') {
        events.push(`rollback ${service} ${data.deployId}`);
        if (service === failRollback) return send(500, {});
        return put({ id: `${service}-back`, status: 'live', commit: all.find((d) => d.id === data.deployId).commit });
      }
      events.push(`deploy ${service}`);
      return put({ id: `${service}-3`, status: service === failDeploy ? 'build_failed' : 'live', commit: data.commitId });
    });
  });
  return { server, services, events, liveCommit: (s) => services[s].find((d) => d.status === 'live').commit };
};

describe('production release', () => {
  let fake;
  const start = async (options) => {
    fake = fakeRender(options);
    await new Promise((r) => fake.server.listen(0, '127.0.0.1', r));
    const render = createRender({ apiKey: 'key', base: `http://127.0.0.1:${fake.server.address().port}`, everySeconds: 0.01, timeoutSeconds: 2 });
    return { render, commit: COMMIT, apiService: 'api', portalServices: ['admin', 'employee'], apiUrl: 'x', pages: ['p'], log: () => {}, check: async () => {} };
  };
  afterEach(() => new Promise((r) => fake.server.close(r)));

  it('deploys the API first, then the portals', async () => {
    await release(await start());
    expect(fake.events).toEqual(['deploy api', 'deploy admin', 'deploy employee']);
    expect(fake.liveCommit('employee')).toBe(COMMIT);
  });

  it('puts everything back when one portal fails to build', async () => {
    await expect(release(await start({ failDeploy: 'admin' }))).rejects.toThrow(/build_failed.*old version is running again/);
    expect(fake.events).toEqual(['deploy api', 'deploy admin', 'rollback admin admin-2', 'rollback api api-2']);
    expect(fake.liveCommit('api')).toBe('new');
  });

  it('does not touch the portals when the new API does not answer', async () => {
    const options = await start();
    options.check = async () => {
      throw new Error('The API check failed.');
    };
    await expect(release(options)).rejects.toThrow(/old version is running again/);
    expect(fake.events).toEqual(['deploy api', 'rollback api api-2']);
  });

  it('says so loudly when going back also fails', async () => {
    await expect(release(await start({ failDeploy: 'admin', failRollback: 'api' }))).rejects.toThrow(/ROLLBACK ALSO FAILED for api/);
  });

  it('rolls back by hand to the version before, skipping failed builds', async () => {
    await rollbackAll(await start());
    expect(fake.events).toEqual(['rollback employee employee-1', 'rollback admin admin-1', 'rollback api api-1']);
    expect(fake.liveCommit('api')).toBe('old');
  });

  it('never shows the key in an error', async () => {
    const options = await start();
    options.render = createRender({ apiKey: 'wrong-secret', base: `http://127.0.0.1:${fake.server.address().port}` });
    await expect(release(options)).rejects.toThrow(/^(?!.*wrong-secret).*401/);
  });
});

it('numbers releases within the month', () => {
  const jan = new Date('2027-01-15T00:00:00Z');
  expect(nextTag(['v2026.12.4', ''], jan)).toBe('v2027.01.1');
  expect(nextTag(['v2027.01.9', 'v2027.01.10', 'v2027.01.x'], jan)).toBe('v2027.01.11');
});
