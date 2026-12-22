const http = require('http');
const request = require('supertest');
const app = require('../../src/app');
const User = require('../../src/models/User');
const AuditLog = require('../../src/models/AuditLog');
const { initSocket } = require('../../src/socket');
const { generateTOTP } = require('../../src/utils/mfaUtils');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');
const { PASSWORD, createCompany, tokenFor, as } = require('../helpers/people');

let c;
beforeAll(startReplSet);
afterAll(stopReplSet);
beforeEach(async () => {
  await clearDatabase();
  c = await createCompany();
});

const login = (email, password = PASSWORD) => request(app).post('/api/auth/login').send({ email, password });
const verify = (body) => request(app).post('/api/auth/mfa/verify').send(body);
const me = (token) => request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
const code = (secret, stepsAhead = 0) => generateTOTP(secret, 30, Date.now() + stepsAhead * 30000);

/** Logs in and sets up the authenticator. Uses the previous code, so the current one is still unused. */
const enroll = async (user) => {
  const { secret, tempToken } = (await login(user.email)).body.data;
  const res = await request(app).post('/api/auth/mfa/setup-verify').send({ tempToken, otp: code(secret, -1) });
  return { secret, res, recoveryCodes: res.body.data?.recoveryCodes };
};

describe('Changing the password', () => {
  const change = (user, body) => as(app, user).post('/api/auth/change-password').send(body);

  test('needs the current password', async () => {
    expect((await change(c.employeeA, { newPassword: 'Another1234' })).status).toBe(400);
    expect((await change(c.employeeA, { currentPassword: 'wrong', newPassword: 'Another1234' })).status).toBe(400);
    expect((await login(c.employeeA.email)).status).toBe(200); // the old password still works
    expect(await AuditLog.countDocuments({ action: 'PASSWORD_CHANGE_FAILED' })).toBe(1);
  });

  test.each(['short1', 'onlyletters', '1234567890'])('refuses the weak password %s', async (newPassword) => {
    expect((await change(c.employeeA, { currentPassword: PASSWORD, newPassword })).status).toBe(400);
  });

  test('ends every other session and keeps this one signed in', async () => {
    const res = await change(c.employeeA, { currentPassword: PASSWORD, newPassword: 'Another1234' });
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|mfaSecret/);
    expect((await me(tokenFor(c.employeeA, 0))).status).toBe(401);
    expect((await me(res.body.data.token)).status).toBe(200);
    expect((await login(c.employeeA.email)).status).toBe(401);
    expect((await login(c.employeeA.email, 'Another1234')).status).toBe(200);
  });
});

describe('Two-step login', () => {
  test('an admin password alone does not give a session', async () => {
    const res = await login(c.admin.email);
    expect(res.status).toBe(200);
    expect(res.body.data.mfaRequired).toBe(true);
    expect(res.body.data.token).toBeUndefined();
    expect(res.headers['set-cookie']).toBeUndefined();
    expect((await me(res.body.data.tempToken)).status).toBe(401); // the temporary token is not a session
  });

  test('setup gives ten recovery codes once and stores nothing readable', async () => {
    const { res, secret, recoveryCodes } = await enroll(c.admin);
    expect(res.status).toBe(200);
    expect(new Set(recoveryCodes).size).toBe(10);
    const saved = JSON.stringify(await User.collection.findOne({ _id: c.admin._id }));
    expect(saved).not.toContain(secret);
    expect(saved).not.toContain(recoveryCodes[0]);
    const again = await login(c.admin.email);
    expect(again.body.data.mfaEnrolled).toBe(true);
    expect(again.body.data.secret).toBeUndefined();
  });

  test('the same code cannot be used twice', async () => {
    const { secret } = await enroll(c.managerA);
    const otp = code(secret);
    const first = (await login(c.managerA.email)).body.data.tempToken;
    const second = (await login(c.managerA.email)).body.data.tempToken;
    expect((await verify({ tempToken: first, otp })).status).toBe(200);
    expect((await verify({ tempToken: second, otp })).status).toBe(400);
  });

  test('a recovery code works once, even when sent twice at the same moment', async () => {
    const { recoveryCodes } = await enroll(c.managerA);
    const { tempToken } = (await login(c.managerA.email)).body.data;
    const both = await Promise.all([1, 2].map(() => verify({ tempToken, recoveryCode: recoveryCodes[0] })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(both.find((r) => r.status === 200).body.data.recoveryCodesLeft).toBe(9);
    expect((await verify({ tempToken, recoveryCode: 'AAAA-AAAA-AAAA-AAAA' })).status).toBe(400);
  });

  test('an admin can reset a colleague but not themselves, and the old session ends', async () => {
    const other = await User.create({ name: 'Admin Two', email: 'admin2@x.com', role: 'admin', passwordHash: PASSWORD });
    const session = (await enroll(other)).res.body.data.token;
    expect((await as(app, c.admin).post(`/api/admin/managers/${c.admin._id}/reset-mfa`)).status).toBe(400);
    expect((await as(app, c.admin).post(`/api/admin/managers/${other._id}/reset-mfa`)).status).toBe(200);
    expect((await me(session)).status).toBe(401);
    expect((await login(other.email)).body.data.mfaEnrolled).toBe(false);
  });

  test('guessing codes is limited per account, even from many addresses', async () => {
    const { secret } = await enroll(c.managerA);
    const { tempToken } = (await login(c.managerA.email)).body.data;
    const wrong = code(secret) === '000000' ? '111111' : '000000';
    process.env.RATE_LIMIT_IN_TESTS = 'true';
    try {
      const statuses = [];
      for (let i = 0; i < 12; i += 1) {
        statuses.push((await request(app).post('/api/auth/mfa/verify').set('X-Forwarded-For', `203.0.113.${i}`).send({ tempToken, otp: wrong })).status);
      }
      expect(statuses.at(-1)).toBe(429);
    } finally {
      delete process.env.RATE_LIMIT_IN_TESTS;
    }
  });
});

test('a wrong password gives the same answer for an unknown email and a deactivated account', async () => {
  await User.updateOne({ _id: c.employeeB._id }, { isActive: false });
  const unknown = await login('nobody@x.com', 'x');
  const inactive = await login(c.employeeB.email, 'x');
  expect([inactive.status, inactive.body.message]).toEqual([unknown.status, unknown.body.message]);
});

describe('Live updates', () => {
  let server;
  let url;
  beforeAll(async () => {
    server = http.createServer(app);
    initSocket(server);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${server.address().port}/socket.io/?EIO=4&transport=polling`;
  });
  afterAll(() => {
    server.closeAllConnections();
    return new Promise((r) => server.close(r));
  });

  /** Connects like the websites do and returns what the server says first. */
  const connect = async (token) => {
    const { sid } = JSON.parse((await (await fetch(url)).text()).slice(1));
    await fetch(`${url}&sid=${sid}`, { method: 'POST', body: `40${JSON.stringify({ token })}` });
    const first = await (await fetch(`${url}&sid=${sid}`)).text();
    if (first.includes('socket:ready')) return 'signed in';
    const next = await Promise.race([fetch(`${url}&sid=${sid}`).then((r) => r.text()), new Promise((r) => setTimeout(r, 500, ''))]);
    return next.includes('socket:ready') ? 'signed in' : 'guest';
  };

  test('a session that was ended gets no live data', async () => {
    expect(await connect(tokenFor(c.managerA))).toBe('signed in');
    await User.updateOne({ _id: c.managerA._id }, { $inc: { tokenVersion: 1 } });
    expect(await connect(tokenFor(c.managerA, 0))).toBe('guest');
  });
});
