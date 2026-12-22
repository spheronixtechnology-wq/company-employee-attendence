const request = require('supertest');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');
const { PASSWORD, createCompany, as } = require('../helpers/people');

/*
 * Everyone in the office shares one public address, and most people sign in around the same time.
 * Limits must stop someone guessing without locking the whole office out.
 */
const LIMITS = { RATE_LIMIT_IN_TESTS: 'true', AUTH_LOGIN_MAX: '3', GLOBAL_RATE_LIMIT_MAX: '12' };
let app;
let c;
beforeAll(async () => {
  await startReplSet();
  Object.assign(process.env, LIMITS);
  app = require('../../src/app'); // limits are read when the app loads
});
afterAll(async () => {
  for (const name of Object.keys(LIMITS)) delete process.env[name];
  await stopReplSet();
});
beforeEach(async () => {
  await clearDatabase();
  c = await createCompany();
});

const loginFrom = (address, email, password = PASSWORD) =>
  request(app).post('/api/auth/login').set('X-Forwarded-For', address).send({ email, password });

test('correct sign-ins from one address do not use up the limit', async () => {
  const statuses = [];
  for (let i = 0; i < 6; i += 1) statuses.push((await loginFrom('203.0.113.10', i % 2 ? c.employeeA.email : c.employeeB.email)).status);
  expect(statuses).toEqual([200, 200, 200, 200, 200, 200]);
});

test('wrong passwords from one address are still stopped', async () => {
  const statuses = [];
  for (let i = 0; i < 4; i += 1) statuses.push((await loginFrom('203.0.113.11', `person${i}@x.com`, 'guess')).status);
  expect(statuses.slice(0, 3)).not.toContain(429);
  expect(statuses[3]).toBe(429);
});

test('one busy person does not use up the request limit of a colleague at the same address', async () => {
  const me = (user) => as(app, user, { 'X-Forwarded-For': '203.0.113.12' }).get('/api/auth/me');
  let last;
  for (let i = 0; i < 13; i += 1) last = await me(c.employeeA);
  expect(last.status).toBe(429);
  expect((await me(c.employeeB)).status).toBe(200);
});

test('made-up tokens do not give a visitor extra requests', async () => {
  let last;
  for (let i = 0; i < 13; i += 1) {
    last = await request(app).get('/api/auth/me').set({ 'X-Forwarded-For': '203.0.113.13', Authorization: `Bearer made.up.${i}` });
  }
  expect(last.status).toBe(429);
});
