const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../../src/app');
const User = require('../../src/models/User');
const PasswordToken = require('../../src/models/PasswordToken');
const AuditLog = require('../../src/models/AuditLog');
const emailService = require('../../src/services/email.service');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');

const linkToken = (mail) => decodeURIComponent(/token=([^&\s"<]+)/.exec(mail.text)[1]);

describe('Forgot password, reset and invitations', () => {
  let admin;
  let emp;

  beforeAll(async () => {
    await startReplSet();
  });
  afterAll(async () => {
    await stopReplSet();
  });
  beforeEach(async () => {
    await clearDatabase();
    emailService._reset();
    admin = await User.create({ name: 'Admin', email: 'admin@x.com', passwordHash: 'Password@123', role: 'admin' });
    emp = await User.create({ name: 'Ravi', email: 'ravi@x.com', passwordHash: 'OldPassword1', role: 'employee' });
  });

  test('unknown email gets the same answer and no email', async () => {
    const res = await request(app).post('/api/auth/forgot-password').send({ email: 'nobody@x.com' });
    expect(res.status).toBe(200);
    expect(emailService.outbox).toHaveLength(0);
  });

  test('full reset: email link sets a new password once and signs out old sessions', async () => {
    const res = await request(app).post('/api/auth/forgot-password').send({ email: 'RAVI@x.com ' });
    expect(res.status).toBe(200);
    expect(emailService.outbox).toHaveLength(1);
    const mail = emailService.outbox[0];
    expect(mail.to).toBe('ravi@x.com');
    expect(mail.text).toContain('/reset-password?token=');
    const token = linkToken(mail);

    // Only the hash is stored
    const stored = await PasswordToken.findOne({ userId: emp._id }).lean();
    expect(stored.tokenHash).not.toBe(token);

    const check = await request(app).get('/api/auth/reset-password/check').query({ token });
    expect(check.body.data).toMatchObject({ valid: true, purpose: 'reset' });

    const weak = await request(app).post('/api/auth/reset-password').send({ token, password: 'short' });
    expect(weak.status).toBe(400);

    const ok = await request(app).post('/api/auth/reset-password').send({ token, password: 'NewPassword9' });
    expect(ok.status).toBe(200);
    const fresh = await User.findById(emp._id).select('+passwordHash');
    expect(await fresh.comparePassword('NewPassword9')).toBe(true);
    expect(fresh.tokenVersion).toBe(1);

    const again = await request(app).post('/api/auth/reset-password').send({ token, password: 'Another1234' });
    expect(again.status).toBe(400);
    expect(await AuditLog.countDocuments({ action: 'PASSWORD_RESET_COMPLETED' })).toBe(1);
  });

  test('expired and made-up links are refused', async () => {
    await request(app).post('/api/auth/forgot-password').send({ email: 'ravi@x.com' });
    const token = linkToken(emailService.outbox[0]);
    await PasswordToken.updateMany({}, { expiresAt: new Date(Date.now() - 1000) });
    expect((await request(app).post('/api/auth/reset-password').send({ token, password: 'NewPassword9' })).status).toBe(400);
    expect((await request(app).post('/api/auth/reset-password').send({ token: 'made-up', password: 'NewPassword9' })).status).toBe(400);
  });

  test('admin creates a person with an invitation instead of a password', async () => {
    const cookie = `token_admin=${jwt.sign({ id: admin._id, tokenVersion: 0 }, process.env.JWT_SECRET)}`;
    const res = await request(app)
      .post('/api/admin/users')
      .set('Cookie', cookie)
      .set('x-portal-role', 'admin')
      .send({ name: 'Meena', email: 'meena@x.com', role: 'employee', sendInvite: true });
    expect(res.status).toBe(200);
    expect(res.body.data.invite.sent).toBe(true);
    const mail = emailService.outbox.find((m) => m.to === 'meena@x.com');
    expect(mail.text).toContain('invite=1');
    const token = linkToken(mail);
    const check = await request(app).get('/api/auth/reset-password/check').query({ token });
    expect(check.body.data.purpose).toBe('invite');
    const set = await request(app).post('/api/auth/reset-password').send({ token, password: 'MyOwnPass1' });
    expect(set.status).toBe(200);
    const meena = await User.findOne({ email: 'meena@x.com' });
    expect(meena.forcePasswordChange).toBe(false);
  });
});

describe('Guessing limits', () => {
  const OLD = process.env.RATE_LIMIT_IN_TESTS;
  afterAll(() => {
    process.env.RATE_LIMIT_IN_TESTS = OLD;
  });

  test('MFA code endpoint is limited even outside production', async () => {
    jest.resetModules();
    process.env.RATE_LIMIT_IN_TESTS = 'true';
    process.env.AUTH_MFA_MAX = '3';
    const freshApp = require('../../src/app');
    let last;
    for (let i = 0; i < 4; i += 1) {
      last = await request(freshApp).post('/api/auth/mfa/verify').send({ tempToken: 'x', otp: '000000' });
    }
    expect(last.status).toBe(429);
    delete process.env.AUTH_MFA_MAX;
  });
});
