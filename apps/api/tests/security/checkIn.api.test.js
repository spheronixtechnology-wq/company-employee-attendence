const fs = require('fs');
const http = require('http');
const path = require('path');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const app = require('../../src/app');
const socket = require('../../src/socket');
const Attendance = require('../../src/models/Attendance');
const AttendanceMethodSetting = require('../../src/models/AttendanceMethodSetting');
const DailyLog = require('../../src/models/DailyLog');
const OfficeLocation = require('../../src/models/OfficeLocation');
const RegisteredDevice = require('../../src/models/RegisteredDevice');
const { generateOfficeQrPayload } = require('../../src/utils/qrUtils');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');
const { createCompany, as } = require('../helpers/people');

const HERE = { lat: 12.9716, lng: 77.5946, accuracy: 10 };
const FAR = { lat: 13.2, lng: 77.8, accuracy: 10 };
const OFFICE_IP = '203.0.113.10';
let c;
let office;

beforeAll(startReplSet);
afterAll(stopReplSet);
beforeEach(async () => {
  await clearDatabase();
  c = await createCompany();
  office = await OfficeLocation.create({ officeName: 'HQ', latitude: HERE.lat, longitude: HERE.lng, radiusMeters: 100, wifiSsid: 'HQ', allowedIps: [OFFICE_IP] });
  await RegisteredDevice.create({ userId: c.employeeA._id, deviceLabel: 'Phone', deviceFingerprint: 'fp-a', isActive: true, status: 'ACTIVE' });
});

const phone = () => as(app, c.employeeA, { 'x-device-fingerprint': 'fp-a' });
const checkIn = (body, headers = {}) => phone().post('/api/employee/attendance/check-in').set(headers).send({ ...HERE, ...body });
const policy = (activeMethod, allowedMethods = [activeMethod]) => AttendanceMethodSetting.create({ activeMethod, allowedMethods });
const qr = () => generateOfficeQrPayload({ officeId: office._id }).qrString;
const saved = () => Attendance.find({ userId: c.employeeA._id }).lean();

describe('The company decides how people check in', () => {
  test('a valid QR code is refused when only Wi-Fi is allowed', async () => {
    await policy('wifi_ip');
    expect((await checkIn({ method: 'qr_code', qrCodeValue: qr() })).status).toBe(403);
    expect(await saved()).toHaveLength(0);
  });

  test.each([['device_fingerprint'], ['manual'], ['none'], ['__proto__'], [{ $ne: null }], [['qr_code']]])('made-up or disabled method %p is refused', async (method) => {
    await policy('wifi_ip');
    expect((await checkIn({ method, qrCodeValue: qr() })).status).toBeGreaterThanOrEqual(400);
    expect(await saved()).toHaveLength(0);
  });

  test('an allowed backup method works, and the record shows which one was used', async () => {
    await policy('biometric', ['biometric', 'qr_code']);
    const res = await checkIn({ method: 'qr_code', qrCodeValue: qr(), methodAttempts: [{ method: 'biometric', status: 'success', timestamp: '2001-01-01' }] });
    expect(res.status).toBe(200);
    const [record] = await saved();
    expect(record.checkInMethod).toBe('qr_code');
    // The phone may report a failed try, but can never claim a success or pick the time
    expect(record.attendanceMethodAttempts.map((a) => [a.method, a.status])).toEqual([
      ['biometric', 'failed'],
      ['qr_code', 'success'],
    ]);
    expect(record.attendanceMethodAttempts[0].timestamp.getFullYear()).toBeGreaterThan(2020);
  });

  test('the main method always works, even if it is missing from the backup list', async () => {
    await policy('device_fingerprint', ['qr_code']);
    expect((await checkIn({})).status).toBe(200);
  });

  test('an admin can remove the backup methods', async () => {
    const change = (body) => as(app, c.admin).patch('/api/admin/attendance-method/switch').send({ method: 'wifi_ip', reason: 'Wi-Fi only', ...body });
    expect((await change({ allowedMethods: ['magic'] })).status).toBe(400);
    expect((await change({ allowedMethods: [] })).status).toBe(200);
    expect((await checkIn({ method: 'qr_code', qrCodeValue: qr() })).status).toBe(403);
  });
});

describe('Tampering with location, phone or QR code', () => {
  beforeEach(() => policy('qr_code'));
  test.each([
    ['far away', FAR],
    ['no location', { lat: null, lng: null }],
    ['an impossible location', { lat: 999, lng: 0 }],
    ['a huge accuracy to stretch the fence', { ...FAR, accuracy: 100000 }],
  ])('%s is refused', async (_name, place) => {
    expect((await checkIn({ qrCodeValue: qr(), ...place })).status).toBe(400);
  });
  test('another phone and an altered QR code are refused', async () => {
    expect((await checkIn({ qrCodeValue: qr() }, { 'x-device-fingerprint': 'other' })).status).toBe(400);
    const altered = JSON.stringify({ ...JSON.parse(qr()), expiresAt: Date.now() + 86400000 });
    expect((await checkIn({ qrCodeValue: altered })).status).toBe(400);
    expect(await saved()).toHaveLength(0);
  });
});

describe('Office Wi-Fi', () => {
  beforeEach(() => policy('wifi_ip'));
  test.each([
    [{ 'X-Real-IP': OFFICE_IP }],
    [{ 'CF-Connecting-IP': OFFICE_IP }],
    [{ 'X-Client-IP': OFFICE_IP }],
    [{ 'X-Forwarded-For': `${OFFICE_IP}, 198.51.100.7` }],
  ])('a made-up address header %p does not help', async (headers) => {
    expect((await checkIn({}, headers)).status).toBe(400);
  });
  test('the Wi-Fi screen suggests the address of the person looking, never one of the server itself', async () => {
    const suggest = async (address) => (await as(app, c.admin, { 'X-Forwarded-For': address }).get('/api/admin/current-ip')).body.data;
    expect(await suggest('203.0.113.50')).toMatchObject({ connectionIp: '203.0.113.50', requiredIps: ['203.0.113.50'], publicIpv4: '203.0.113.50', localInterfaces: [], localWifi: null, wifiSsid: null });
    expect(await suggest('2401:4900:1:2:3:4:5:6')).toMatchObject({ requiredIps: ['2401:4900:1:2::/64'], publicIpv4: null, ipv6Subnet: '2401:4900:1:2::/64' });
  });

  test('the address added by our own proxy is used', async () => {
    expect((await checkIn({}, { 'X-Forwarded-For': `6.6.6.6, ${OFFICE_IP}` })).status).toBe(200);
  });
});

describe('Fingerprint proof', () => {
  const proof = (user, jti = 'one') => jwt.sign({ userId: String(user._id), purpose: 'attendance_biometric', jti }, process.env.JWT_SECRET, { expiresIn: '2m' });
  beforeEach(() => policy('biometric'));

  test('cannot be requested without naming the registered phone', async () => {
    const ask = (user) => user.post('/api/employee/biometric/mobile-verify').send({});
    expect((await ask(as(app, c.employeeA))).status).toBe(400);
    expect((await ask(phone())).status).toBe(200);
  });

  test('belongs to one person and works once, also after a restart', async () => {
    expect((await checkIn({ biometricToken: proof(c.employeeB) })).status).toBe(400);
    const token = proof(c.employeeA);
    expect((await checkIn({ biometricToken: token })).status).toBe(200);
    // "Used" is remembered in the database, not in the memory of one API process
    expect(await require('mongoose').connection.collection('ephemeraltokens').countDocuments({ _id: 'biometric:one' })).toBe(1);
    await Attendance.deleteMany({});
    expect((await checkIn({ biometricToken: token })).status).toBe(400);
  });
});

describe('Several taps at the same moment', () => {
  const tap = (send) => Promise.all(Array.from({ length: 6 }, send));
  beforeEach(() => policy('qr_code'));

  test('save one attendance record', async () => {
    await Attendance.collection.dropIndex('userId_1_date_1'); // an older database without the rule
    try {
      const statuses = (await tap(() => checkIn({ qrCodeValue: qr() }))).map((r) => r.status);
      expect(statuses.filter((s) => s === 200)).toHaveLength(1);
      expect(await saved()).toHaveLength(1);
    } finally {
      await Attendance.deleteMany({});
      await Attendance.syncIndexes();
    }
  });
  test('start one break', async () => {
    await checkIn({ qrCodeValue: qr() });
    await tap(() => phone().post('/api/employee/break/start').send({ breakType: 'meal' }));
    expect((await saved())[0].breaks).toHaveLength(1);
  });
  test('the next action works straight away, also after a refused one', async () => {
    expect((await checkIn({ qrCodeValue: 'wrong' })).status).toBe(400);
    expect((await checkIn({ qrCodeValue: qr() })).status).toBe(200);
    expect((await phone().post('/api/employee/break/start').send({})).status).toBe(200);
    expect((await phone().post('/api/employee/break/end').send({})).status).toBe(200);
  });
  test('the database itself refuses a second record for the day', async () => {
    const row = { userId: c.employeeA._id, date: '2026-12-01' };
    await Attendance.create(row);
    await expect(Attendance.create(row)).rejects.toMatchObject({ code: 11000 });
  });
});

test('"autoCheckOut" sent by a phone does not skip the location or the daily log', async () => {
  await policy('qr_code');
  await checkIn({ qrCodeValue: qr() });
  const checkOut = (body) => phone().post('/api/employee/attendance/check-out').send(body);
  expect((await checkOut({ ...HERE, autoCheckOut: true })).status).toBe(400);
  await DailyLog.create({ userId: c.employeeA._id, teamId: c.teamA._id, logDate: (await saved())[0].date, hoursSpent: 8, taskTitle: 'T', projectName: 'P', description: 'D' });
  expect((await checkOut({ ...FAR, autoCheckOut: true })).status).toBe(400);
  expect((await checkOut(HERE)).status).toBe(200);
});

test('a check-in is announced to its own manager, admins and the person only, without location or address, and not logged', async () => {
  await policy('qr_code');
  const io = socket.initSocket(http.createServer());
  const sent = [];
  const to = jest.spyOn(io, 'to').mockImplementation((room) => ({ emit: (event, data) => sent.push({ room, event, data: JSON.stringify(data) }) }));
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  try {
    expect((await checkIn({ qrCodeValue: qr() })).status).toBe(200);
    const updates = sent.filter((s) => s.event === 'attendance:update');
    expect(updates.map((s) => s.room).sort()).toEqual(['admins', `user:${c.managerA._id}`, `user:${c.employeeA._id}`].sort());
    expect(updates[0].data).toContain('checkInTime');
    expect(updates[0].data).not.toMatch(/12\.9716|checkInLocation|checkInIp/);
    expect(JSON.stringify(log.mock.calls)).not.toContain('12.9716');
  } finally {
    log.mockRestore();
    to.mockRestore();
    io.close();
  }
});

describe('Whole API', () => {
  test.each(['?status[$ne]=x', '?teamId[$gt]='])('query operators are refused: %s', async (query) => {
    expect((await as(app, c.admin).get(`/api/admin/attendance${query}`)).status).toBe(400);
  });
  test('search text is treated as text, not as a pattern', async () => {
    const res = await as(app, c.admin).get('/api/admin/employees').query({ search: '.*' });
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain('employee.a@x.com');
  });
  test('the uploads folder is not public', async () => {
    const dir = path.join(__dirname, '..', '..', 'uploads', 'daily-logs');
    const file = path.join(dir, `test-${process.pid}.txt`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, 'private');
    try {
      expect((await request(app).get(`/uploads/daily-logs/${path.basename(file)}`)).status).toBe(404);
    } finally {
      fs.unlinkSync(file);
    }
  });
  test('localhost is only allowed outside production', async () => {
    const ask = () => request(app).get('/health').set('Origin', 'http://localhost:3000');
    expect((await ask()).headers['access-control-allow-origin']).toBe('http://localhost:3000');
    process.env.NODE_ENV = 'production';
    try {
      const res = await ask();
      expect(res.status).toBe(403);
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    } finally {
      process.env.NODE_ENV = 'test';
    }
  });
});
