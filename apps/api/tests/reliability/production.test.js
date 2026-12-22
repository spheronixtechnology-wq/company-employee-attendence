/** The look-only checks before going live, and the check that the server can really work. */
const mongoose = require('mongoose');
const app = require('../../src/app');
const request = require('supertest');
const OfficeLocation = require('../../src/models/OfficeLocation');
const User = require('../../src/models/User');
const { checkEnv, checkData, MUST } = require('../../src/scripts/production_check');
const { compare } = require('../../src/scripts/compare_databases');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');
const { createCompany } = require('../helpers/people');

beforeAll(startReplSet);
afterAll(stopReplSet);
beforeEach(clearDatabase);
const must = (rows) => rows.filter(([level]) => level === MUST).map(([, text]) => text);

describe('GET /health/ready', () => {
  test('says yes while the database answers', async () => {
    expect((await request(app).get('/health/ready')).status).toBe(200);
  });

  test('says no when it does not, without details, although /health still says the program runs', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 60000); // past the kept answer
    jest.spyOn(mongoose.connection.db, 'admin').mockReturnValue({ ping: () => Promise.reject(new Error('connect ECONNREFUSED 10.1.2.3')) });
    const res = await request(app).get('/health/ready');
    jest.restoreAllMocks();
    expect(res.status).toBe(503);
    expect(JSON.stringify(res.body)).not.toContain('10.1.2.3');
    expect((await request(app).get('/health')).status).toBe(200);
  });
});

describe('production_check.js', () => {
  const good = { NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40), MFA_ENCRYPTION_KEY: 'k', INTEGRATION_KEY_PEPPERS: 'v1:a', FRONTEND_ADMIN_URL: 'https://a', FRONTEND_MANAGER_URL: 'https://m', FRONTEND_EMPLOYEE_URL: 'https://e', SMTP_HOST: 's', ALERT_SLACK_WEBHOOK_URL: 'w' };

  test('good settings pass; dangerous ones stop it, and no value is ever shown', () => {
    expect(checkEnv(good).every(([level]) => level === 'ok')).toBe(true);
    const bad = checkEnv({ ...good, NODE_ENV: 'development', JWT_SECRET: 'my-short-secret', APP_ENV: 'staging' });
    expect(must(bad)).toHaveLength(3);
    expect(JSON.stringify(bad)).not.toContain('my-short-secret');
  });

  test('it finds sample accounts, a lonely admin, a missing office and unfinished names', async () => {
    await createCompany(); // example addresses, one admin
    await User.collection.updateOne({ role: 'employee' }, { $set: { lastName: 'Verma' } });
    const before = await User.find().sort('_id').lean();
    const rows = await checkData({ year: 2026 });
    expect(must(rows).join(' ')).toMatch(/at least two/);
    expect(must(rows).join(' ')).toMatch(/No office location/);
    expect(rows.map(([, t]) => t).join(' ')).toMatch(/1 person\(s\) show without their last name/);
    expect(await User.find().sort('_id').lean()).toEqual(before); // looking changed nothing

    await OfficeLocation.create({ officeName: 'HQ', latitude: 13, longitude: 80, radiusMeters: 100 });
    expect(must(await checkData({ year: 2026 })).join(' ')).not.toMatch(/No office location/);
  });
});

test('compare_databases.js finds what a restored backup lacks', async () => {
  await createCompany();
  const copy = mongoose.connection.useDb(`${mongoose.connection.name}_copy`);
  await copy.db.collection('users').insertMany(await mongoose.connection.db.collection('users').find().toArray());
  const r = await compare(mongoose.connection.db, copy.db);
  expect(r.rows.find((x) => x.name === 'users')).toMatchObject({ original: r.rows.find((x) => x.name === 'users').copy });
  expect(r.missing.map((x) => x.name)).toContain('teams');
  await copy.db.dropDatabase();
});
