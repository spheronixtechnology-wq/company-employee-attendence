const http = require('http');
const { smoke } = require('../../../../scripts/release/smoke');

describe('release smoke check', () => {
  let server;
  let url;
  let calls;
  let commit;
  let database;
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      calls += 1;
      if (req.url === '/health') return res.end(JSON.stringify({ success: true, commit: calls > 2 ? commit : 'old0000' }));
      if (req.url === '/health/ready') {
        res.statusCode = database;
        return res.end('{}');
      }
      if (req.url === '/page') return res.end('<div id="root"></div>');
      if (req.url === '/api/auth/login') {
        res.statusCode = 401;
        return res.end('{}');
      }
      res.statusCode = 500;
      return res.end('broken');
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${server.address().port}`;
  });
  beforeEach(() => {
    calls = 0;
    commit = 'new1111';
    database = 200;
  });
  afterAll(() => new Promise((r) => server.close(r)));
  const run = (o) => smoke({ api: url, log: () => {}, waitSeconds: 0.5, everySeconds: 0.02, ...o });

  it('waits until the new version is the one running', async () => {
    await expect(run({ commit: 'new1111', pages: [`${url}/page`] })).resolves.toBeUndefined();
    expect(calls).toBe(5);
  });
  it('fails while the old version is still running', () => expect(run({ commit: 'never22' })).rejects.toThrow(/running version is new1111/));
  it('fails when the database does not answer, and accepts an older version that has no such check', async () => {
    database = 503;
    await expect(run({})).rejects.toThrow(/database does not answer/);
    database = 404;
    await expect(run({})).resolves.toBeUndefined();
  });
  it('fails when a page is broken', () => expect(run({ pages: [`${url}/broken`] })).rejects.toThrow(/did not load \(HTTP 500\)/));
  it('fails when the login is refused', () => expect(run({ email: 'a', password: 'b' })).rejects.toThrow(/login was refused/));
  it('fails when nothing answers', () => expect(run({ api: 'http://127.0.0.1:1' })).rejects.toThrow(/did not answer/));
});
