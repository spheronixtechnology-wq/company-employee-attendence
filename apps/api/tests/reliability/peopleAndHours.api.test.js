/** Full names, the shift of a new person, the late report without a start time, and when overtime may start. */
const app = require('../../src/app');
const Attendance = require('../../src/models/Attendance');
const Overtime = require('../../src/models/Overtime');
const Shift = require('../../src/models/Shift');
const User = require('../../src/models/User');
const { rulesForUser } = require('../../src/services/workCalendar.service');
const { nameFields, renameFields, needsFullName } = require('../../src/utils/personName');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');
const { createCompany, as } = require('../helpers/people');
const { at, realTime } = require('../helpers/clock');

let c;
beforeAll(startReplSet);
afterAll(stopReplSet);
beforeEach(async () => {
  await clearDatabase();
  at('2026-12-22T10:00:00+05:30');
  c = await createCompany();
});
afterEach(realTime);

const NEW = { name: 'Asha', lastName: 'Verma', email: 'asha@example.com', mobileNumber: '9876543210', currentAddress: 'Chennai', emergencyContactName: 'Ravi', emergencyContactNumber: '9876543211', emergencyContactRelation: 'Father', department: 'Sales', designation: 'Executive', jobType: 'Full-Time', dateOfJoining: '2026-12-01', workLocation: 'Office', country: 'India', officeBranch: 'HQ', password: 'Welcome123' };
const add = (who, extra = {}) => (who.role === 'admin' ? as(app, who).post('/api/admin/users') : as(app, who).post('/api/manager/team/members')).send({ ...NEW, ...extra });

describe('Names', () => {
  test('a new person is known by the full name everywhere', async () => {
    expect((await add(c.managerA)).status).toBe(200);
    const asha = await User.findOne({ email: NEW.email }).lean();
    expect(asha).toMatchObject({ name: 'Asha Verma', firstName: 'Asha', lastName: 'Verma' });
    const list = await as(app, c.managerA).get('/api/manager/team/members');
    expect(list.body.data.members.map((m) => m.name)).toContain('Asha Verma');
  });

  test('changing the name keeps its parts in step', async () => {
    await add(c.admin);
    const { _id } = await User.findOne({ email: NEW.email });
    await as(app, c.admin).patch(`/api/admin/users/${_id}`).send({ name: 'Asha K Rao' });
    expect(await User.findById(_id).lean()).toMatchObject({ name: 'Asha K Rao', firstName: 'Asha K', lastName: 'Rao' });
  });

  test('the parts are never added twice, and one full name stays one', () => {
    expect(nameFields({ name: 'Asha Verma', lastName: 'Verma' }).name).toBe('Asha Verma');
    expect(nameFields({ name: 'Priya Nair' })).toEqual({ name: 'Priya Nair', firstName: null, middleName: null, lastName: null });
    expect(renameFields({ name: 'Priya Nair' }, 'Priya N')).toEqual({ name: 'Priya N' });
    expect(needsFullName({ name: 'Asha', lastName: 'Verma' })).toBe(true);
    expect(needsFullName({ name: 'Asha Verma', lastName: 'Verma' })).toBe(false);
  });
});

describe('The script that repairs names saved earlier', () => {
  const tool = require('../../src/scripts/full_names');
  test('it looks first, changes only what is incomplete, and can be undone', async () => {
    await User.collection.updateOne({ _id: c.employeeA._id }, { $set: { name: 'Asha', lastName: 'Verma' } });
    const others = await User.find({ _id: { $ne: c.employeeA._id } }).select('name').sort('_id').lean();
    expect(await tool.find()).toMatchObject([{ before: 'Asha', after: 'Asha Verma' }]);
    expect((await User.findById(c.employeeA._id)).name).toBe('Asha'); // looking changed nothing
    expect(await tool.apply()).toBe(1);
    expect(await User.findById(c.employeeA._id).lean()).toMatchObject({ name: 'Asha Verma', firstName: 'Asha', lastName: 'Verma' });
    expect(await tool.apply()).toBe(0);
    expect(await User.find({ _id: { $ne: c.employeeA._id } }).select('name').sort('_id').lean()).toEqual(others);
    expect(await tool.rollback()).toBe(1);
    expect((await User.findById(c.employeeA._id)).name).toBe('Asha');
  });
});

describe('The shift of a new person', () => {
  const night = () => Shift.create({ name: 'Night', startTime: '22:00', endTime: '06:00', workingDays: [1, 2, 3, 4, 5] });

  test('the chosen shift is really used', async () => {
    const shift = await night();
    expect((await add(c.admin, { shiftId: shift._id })).status).toBe(200);
    const asha = await User.findOne({ email: NEW.email });
    expect((await rulesForUser(asha._id)).startTime).toBe('22:00');
    expect(asha.teamShift).toBe('Night (22:00 - 06:00)');
  });

  test('a shift that is gone, or a manager without the permission, is refused and nobody is added', async () => {
    const shift = await night();
    expect((await add(c.managerA, { shiftId: shift._id })).status).toBe(403);
    expect((await add(c.admin, { shiftId: c.teamA._id })).status).toBe(400);
    expect(await User.countDocuments({ email: NEW.email })).toBe(0);
  });
});

test('the late report says when people could not be checked', async () => {
  await Attendance.create({ userId: c.employeeA._id, date: '2026-12-21', status: 'present', checkInTime: new Date('2026-12-21T12:00:00+05:30') });
  const report = async () => (await as(app, c.managerA).get('/api/reports/late?from=2026-12-01&to=2026-12-22')).body.data;
  const before = await report();
  expect(before.people).toEqual([]);
  expect(before.noStartTime).toBe(before.checked);
  await as(app, c.admin).put('/api/calendar/hours').send({ startTime: '09:30' });
  const after = await report();
  expect(after.noStartTime).toBe(0);
  expect(after.people).toHaveLength(1);
});

describe('Overtime', () => {
  const approved = () => Overtime.create({ userId: c.employeeA._id, date: '2026-12-22', requestedStartTime: new Date('2026-12-22T18:30:00+05:30'), requestedEndTime: new Date('2026-12-22T20:30:00+05:30'), expectedDurationMinutes: 120, reason: 'Release', status: 'permission_approved', permissionStatus: 'approved' });
  const start = (ot) => as(app, c.employeeA).post(`/api/employee/overtime/${ot._id}/start`);

  test.each([
    ['hours too early', '2026-12-22T12:24:00+05:30', 400, /18:30 to 20:30/],
    ['15 minutes before', '2026-12-22T18:15:00+05:30', 200, /started/],
    ['after the approved time', '2026-12-22T20:31:00+05:30', 400, /over/],
    ['a day later', '2026-12-23T18:30:00+05:30', 400, /over/],
  ])('%s', async (_n, time, status, message) => {
    const ot = await approved();
    at(time);
    const res = await start(ot);
    expect(res.status).toBe(status);
    expect(res.body.message).toMatch(message);
  });

  test('a second manager is told plainly that it was decided', async () => {
    const ot = await approved();
    const res = await as(app, c.managerA).post(`/api/manager/team/overtime/${ot._id}/permission-decision`).send({ action: 'approve' });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Someone has already decided this request.');
  });
});
