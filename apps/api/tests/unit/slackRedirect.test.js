jest.mock('../../src/integrations/live/http', () => ({ request: jest.fn() }));
const { request } = require('../../src/integrations/live/http');
const { createSlack } = require('../../src/integrations/live/slack');

const lookups = { 'me@test.local': 'U_ME', 'naveen@test.local': 'U_NAVEEN' };
const sent = [];

beforeEach(() => {
  sent.length = 0;
  request.mockReset();
  request.mockImplementation(async (_tool, url, opts = {}) => {
    if (url.includes('users.lookupByEmail')) {
      const email = decodeURIComponent(url.split('email=')[1]);
      return { body: lookups[email] ? { ok: true, user: { id: lookups[email] } } : { ok: false } };
    }
    sent.push(opts.body);
    return { body: { ok: true } };
  });
  process.env.SLACK_BOT_TOKEN = 'xoxb-test';
  delete process.env.SLACK_WEBHOOK_URL;
});

afterAll(() => {
  delete process.env.SLACK_BOT_TOKEN;
  delete process.env.SLACK_REDIRECT_TO_EMAIL;
});

test('without a redirect, a direct message goes to the person', async () => {
  delete process.env.SLACK_REDIRECT_TO_EMAIL;
  await createSlack().sendDirectMessage({ email: 'naveen@test.local', text: 'Plan missing' });
  expect(sent).toEqual([{ channel: 'U_NAVEEN', text: 'Plan missing' }]);
});

test('with a redirect, direct messages and channel posts reach only the tester', async () => {
  process.env.SLACK_REDIRECT_TO_EMAIL = 'me@test.local';
  process.env.SLACK_WEBHOOK_URL = 'https://hooks.slack.invalid/x'; // must not be used while redirecting
  const slack = createSlack();
  await slack.sendDirectMessage({ email: 'naveen@test.local', text: 'Plan missing' });
  await slack.postToChannel({ channel: '#all-technical', text: 'Digest' });
  expect(sent).toEqual([
    { channel: 'U_ME', text: '[Test: meant for naveen@test.local]\nPlan missing' },
    { channel: 'U_ME', text: '[Test: meant for channel #all-technical]\nDigest' },
  ]);
});
