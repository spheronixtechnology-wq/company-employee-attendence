const { execFile } = require('child_process');
const path = require('path');
const mongoose = require('mongoose');
const Attendance = require('../../src/models/Attendance');
const User = require('../../src/models/User');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');

const SCRIPTS = path.join(__dirname, '..', '..', 'src', 'scripts');
let uri;
let dbName;
beforeAll(async () => {
  uri = await startReplSet();
  dbName = mongoose.connection.name;
});
afterAll(stopReplSet);
beforeEach(clearDatabase);

/** Runs a script the way a person would, against this test's own temporary database. */
const run = (script, args = [], env = {}) =>
  new Promise((resolve) => {
    execFile(
      process.execPath,
      [path.join(SCRIPTS, script), ...args],
      { env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NODE_ENV: 'test', JWT_SECRET: 'x', MONGODB_URI: uri, ...env }, cwd: __dirname },
      (err, stdout, stderr) => resolve({ code: err ? err.code : 0, out: stdout + stderr })
    );
  });

describe('seed.js', () => {
  const env = { SEED_ADMIN_EMAIL: 'Boss@x.com', SEED_ADMIN_PASSWORD: 'Correct-Horse-9' };

  test('refuses without a password, with a weak one, or without the database name', async () => {
    const results = await Promise.all([
      run('seed.js', [`--confirm-db=${dbName}`], { ...env, SEED_ADMIN_PASSWORD: '' }),
      run('seed.js', [`--confirm-db=${dbName}`], { ...env, SEED_ADMIN_PASSWORD: 'weak1' }),
      run('seed.js', [], env),
      run('seed.js', ['--confirm-db=other'], env),
    ]);
    expect(results.map((r) => r.code)).toEqual([1, 1, 1, 1]);
    expect(await User.countDocuments()).toBe(0);
  });

  test('creates the admin once, never shows the password and never changes an existing account', async () => {
    const first = await run('seed.js', [`--confirm-db=${dbName}`], env);
    expect(first).toMatchObject({ code: 0 });
    const read = () => User.findOne({ email: 'boss@x.com' }).select('+passwordHash').lean();
    const admin = await read();
    expect(admin).toMatchObject({ role: 'admin', forcePasswordChange: true });

    const second = await run('seed.js', [`--confirm-db=${dbName}`], { ...env, SEED_ADMIN_PASSWORD: 'Different-Horse-9' });
    expect(second.code).toBe(0);
    expect(await read()).toEqual(admin);
    expect(first.out + second.out).not.toMatch(/Horse-9/);
  });
});

describe('sample accounts', () => {
  const env = { SEED_TEST_PASSWORD: 'Sample-Pass-9' };

  test('never go into a database that could be the live one', async () => {
    const live = { ...env, MONGODB_URI: uri.replace(dbName, 'attendance') };
    const results = await Promise.all(['seedUsers.js', 'seedEmployee.js', 'seedManager.js', 'seedTeam.js'].map((s) => run(s, ['--confirm-db=attendance'], live)));
    expect(results.map((r) => r.code)).toEqual([1, 1, 1, 1]);
    expect(await mongoose.connection.useDb('attendance').collection('users').countDocuments()).toBe(0);
  });

  test('need a password of your own and never change an account that exists', async () => {
    expect((await run('seedEmployee.js', [`--confirm-db=${dbName}`])).code).toBe(1);
    await User.create({ name: 'Real Person', email: 'employee@spheronixtechnology.in', role: 'employee', passwordHash: 'Their-Own-Pass-1', isActive: false });
    const read = () => User.findOne({ email: 'employee@spheronixtechnology.in' }).select('+passwordHash').lean();
    const before = await read();
    expect((await run('seedEmployee.js', [`--confirm-db=${dbName}`], env)).code).toBe(0);
    expect(await read()).toEqual(before);
    const added = await run('seedUsers.js', [`--confirm-db=${dbName}`], env);
    expect(added.code).toBe(0);
    expect(added.out).not.toMatch(/Sample-Pass/);
    expect(await User.countDocuments()).toBe(6);
  });
});

test('reset_admin_mfa.js clears one admin and needs the database name', async () => {
  await User.create({ name: 'Boss', email: 'boss@x.com', role: 'admin', passwordHash: 'Correct-Horse-9', mfaEnabled: true, mfaSecret: 'abc' });
  expect((await run('reset_admin_mfa.js', ['--email=boss@x.com'])).code).toBe(1);
  expect((await User.findOne({ email: 'boss@x.com' })).mfaEnabled).toBe(true);
  expect((await run('reset_admin_mfa.js', ['--email=boss@x.com', `--confirm-db=${dbName}`])).code).toBe(0);
  expect(await User.findOne({ email: 'boss@x.com' }).lean()).toMatchObject({ mfaEnabled: false, tokenVersion: 1 });
});

describe('attendance_unique_index.js', () => {
  const tool = () => require('../../src/scripts/attendance_unique_index');
  const [ravi, sana] = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
  const at = (h) => new Date(`2026-12-01T0${h}:00:00Z`);
  const rows = () => Attendance.collection.find({}).sort({ _id: 1 }).toArray();

  beforeEach(async () => {
    // An older database: a plain index, and duplicates already saved
    await Attendance.collection.dropIndexes();
    await Attendance.collection.createIndex({ userId: 1, date: 1 });
    await mongoose.connection.collection('attendances_set_aside').deleteMany({});
    await Attendance.collection.insertMany([
      { userId: ravi, date: '2026-12-01', status: 'absent', createdAt: at(1) },
      { userId: ravi, date: '2026-12-01', status: 'present', checkInTime: at(4), createdAt: at(4) },
      { userId: sana, date: '2026-12-01', status: 'present', checkInTime: at(4), createdAt: at(4) },
    ]);
  });

  test('only looks unless told otherwise, and needs a backup and the database name to write', async () => {
    const before = await rows();
    const [look, noName, noBackup] = await Promise.all([
      run('attendance_unique_index.js'),
      run('attendance_unique_index.js', ['--apply', '--backup-done']),
      run('attendance_unique_index.js', ['--apply', `--confirm-db=${dbName}`]),
    ]);
    expect([look.code, noName.code, noBackup.code]).toEqual([0, 1, 1]);
    expect(look.out).toContain('Days with more than one record: 1');
    expect(await rows()).toEqual(before);
    expect((await tool().currentIndex()).unique).toBeUndefined();
  });

  test('keeps the real record, sets the empty one aside, adds the rule, and can be undone', async () => {
    const before = await rows();
    const applied = await run('attendance_unique_index.js', ['--apply', '--backup-done', `--confirm-db=${dbName}`]);
    expect(applied).toMatchObject({ code: 0 });
    const kept = await rows();
    expect(kept).toHaveLength(2);
    expect(kept.every((r) => r.checkInTime)).toBe(true);
    await expect(Attendance.collection.insertOne({ userId: sana, date: '2026-12-01' })).rejects.toMatchObject({ code: 11000 });
    expect(await tool().rollback()).toEqual({ restored: 1 });
    expect(await rows()).toEqual(before);
  });

  test('never chooses between two records with real data', async () => {
    const { insertedId } = await Attendance.collection.insertOne({ userId: sana, date: '2026-12-01', status: 'half_day', checkInTime: at(6), createdAt: at(6) });
    const before = await rows();
    await expect(tool().apply()).rejects.toThrow(/Nothing was changed/);
    expect(await rows()).toEqual(before);
    await tool().apply({ keep: [String(insertedId)] });
    expect((await rows()).filter((r) => r.userId.equals(sana)).map((r) => String(r._id))).toEqual([String(insertedId)]);
  });
});
