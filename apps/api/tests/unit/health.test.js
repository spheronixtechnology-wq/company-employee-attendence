const request = require('supertest');
const app = require('../../src/app');

describe('GET /health', () => {
  const before = process.env.RENDER_GIT_COMMIT;
  afterEach(() => {
    if (before === undefined) delete process.env.RENDER_GIT_COMMIT;
    else process.env.RENDER_GIT_COMMIT = before;
  });

  it('reports the deployed commit', async () => {
    process.env.RENDER_GIT_COMMIT = 'abc123';
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.commit).toBe('abc123');
  });

  it('reports null outside Render', async () => {
    delete process.env.RENDER_GIT_COMMIT;
    const res = await request(app).get('/health');
    expect(res.body.commit).toBeNull();
  });
});
