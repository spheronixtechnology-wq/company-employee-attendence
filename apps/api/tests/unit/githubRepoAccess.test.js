jest.mock('../../src/integrations/live/http', () => ({
  request: jest.fn(),
  requireEnv: (_a, names) => names.map((n) => process.env[n]),
}));
const { request } = require('../../src/integrations/live/http');
const { createGithub } = require('../../src/integrations/live/github');

beforeAll(() => {
  process.env.GITHUB_TOKEN = 't';
});
afterAll(() => {
  delete process.env.GITHUB_TOKEN;
  delete process.env.GITHUB_REPOS;
});

test('a repo the token cannot see gives a clear message instead of an HTTP error', async () => {
  process.env.GITHUB_REPOS = 'owner/hidden';
  request.mockImplementation(async (_t, url) => (url.endsWith('/repos/owner/hidden') ? { status: 404, body: null, notFound: true } : { status: 503, body: null }));
  await expect(createGithub().findLinkedWork({ issueKey: 'KAN-1' })).rejects.toThrow('The GitHub token cannot see owner/hidden');
});

test('a visible repo is searched as before', async () => {
  process.env.GITHUB_REPOS = 'owner/visible';
  request.mockImplementation(async (_t, url) => {
    if (url.endsWith('/repos/owner/visible')) return { status: 200, body: {}, notFound: false };
    if (url.includes('/search/commits')) return { status: 200, body: { items: [{ sha: 'a1', author: { login: 'dev' }, commit: { message: 'KAN-1: fix', author: { date: '2026-12-20' } }, html_url: 'u' }] } };
    return { status: 200, body: [] };
  });
  const work = await createGithub().findLinkedWork({ issueKey: 'KAN-1' });
  expect(work.commits.map((c) => c.author)).toEqual(['dev']);
});
