/** The approvals inbox: one list of everything that waits, with the same limits as the separate screens. */
const app = require('../../src/app');
const Attendance = require('../../src/models/Attendance');
const DeviceRequest = require('../../src/models/DeviceRequest');
const LeaveRequest = require('../../src/models/LeaveRequest');
const LeaveType = require('../../src/models/LeaveType');
const ManagerPermission = require('../../src/models/ManagerPermission');
const ManualAttendanceRequest = require('../../src/models/ManualAttendanceRequest');
const Overtime = require('../../src/models/Overtime');
const RemoteWorkRequest = require('../../src/models/RemoteWorkRequest');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');
const { createCompany, as, add } = require('../helpers/people');
const { getTodayDateString } = require('../../src/utils/dateUtils');

let c;
let type;
beforeAll(startReplSet);
afterAll(stopReplSet);
beforeEach(async () => {
  await clearDatabase();
  c = await createCompany();
  type = await LeaveType.create({ name: 'Casual Leave', code: 'CL', annualQuota: 12, isPaid: true });
});

const leave = (person, startDate, endDate, status = 'pending') =>
  LeaveRequest.create({ userId: person._id, teamId: person.teamId, leaveTypeId: type._id, startDate, endDate, totalDays: 1, reason: 'Family', status });

const oneOfEach = async (person) => {
  await leave(person, '2027-03-01', '2027-03-02');
  await RemoteWorkRequest.create({ userId: person._id, kind: 'home', startDate: '2027-03-08', endDate: '2027-03-08', reason: 'Plumber' });
  await ManualAttendanceRequest.create({ userId: person._id, requestDate: '2026-12-01', reason: 'Scanner broken' });
  const ot = { userId: person._id, date: '2026-12-01', requestedStartTime: new Date(), requestedEndTime: new Date(), expectedDurationMinutes: 60, reason: 'Release' };
  await Overtime.create({ ...ot, status: 'permission_pending' });
  await Overtime.create({ ...ot, status: 'work_verification_pending', recordedMinutes: 45, workDetails: 'Fixed the release' });
  await Attendance.create({ userId: person._id, date: getTodayDateString(), checkInTime: new Date(), reactivationStatus: 'pending', outOfBoundsReason: 'Client visit' });
  await DeviceRequest.create({ userId: person._id, reason: 'New phone', deviceFingerprint: 'secret-id', ipAddress: '1.2.3.4' });
};
const inbox = async (who) => (await as(app, who).get('/api/approvals')).body.data;

test('a manager sees every kind of request from their own team, and nothing from other teams', async () => {
  await oneOfEach(c.employeeA);
  await oneOfEach(c.employeeB);
  const data = await inbox(c.managerA);
  expect(data.total).toBe(7);
  expect(data.counts).toEqual({ leave: 1, remote: 1, manual: 1, overtime: 1, overtime_work: 1, reactivation: 1, device: 1 });
  expect(new Set(data.items.map((i) => i.person.name))).toEqual(new Set(['Employee A']));
});

test('kinds the manager has no permission for are left out', async () => {
  await oneOfEach(c.employeeA);
  await ManagerPermission.create({ userId: c.managerA._id, permissions: { canApproveLeaves: false, canApproveOvertime: false } });
  const data = await inbox(c.managerA);
  expect(Object.keys(data.counts).sort()).toEqual(['device', 'manual', 'reactivation']);
  expect(data.items.some((i) => /leave|overtime/.test(i.kind))).toBe(false);
});

test('an admin sees all teams, and is told that overtime is for the manager to decide', async () => {
  await oneOfEach(c.employeeA);
  await oneOfEach(c.employeeB);
  const data = await inbox(c.admin);
  expect(data.total).toBe(14);
  expect(data.items.filter((i) => !i.canDecide).every((i) => i.kind.startsWith('overtime'))).toBe(true);
});

test('employees cannot open it', async () => {
  expect((await as(app, c.employeeA).get('/api/approvals')).status).toBe(403);
});

test('a leave request names colleagues of the same team who are already away then', async () => {
  const mate = await add('Ravi', 'employee', { teamId: c.teamA._id });
  const later = await add('Sita', 'employee', { teamId: c.teamA._id });
  await leave(mate, '2027-03-02', '2027-03-04', 'approved');
  await leave(later, '2027-03-10', '2027-03-11', 'approved');
  await leave(c.employeeB, '2027-03-01', '2027-03-05', 'approved'); // other team
  await leave(c.employeeA, '2027-03-01', '2027-03-02');
  expect((await inbox(c.managerA)).items[0].alsoAway).toEqual(['Ravi']);
});

test('addresses and phone ids stay out of the list', async () => {
  await oneOfEach(c.employeeA);
  expect(JSON.stringify(await inbox(c.managerA))).not.toMatch(/secret-id|1\.2\.3\.4|@x\.com/);
});

test('a decided request leaves the list', async () => {
  const request = await ManualAttendanceRequest.create({ userId: c.employeeA._id, teamId: c.teamA._id, requestDate: '2026-12-01', reason: 'Scanner broken' });
  expect((await inbox(c.managerA)).total).toBe(1);
  expect((await as(app, c.managerA).post(`/api/manager/team/manual-attendance/${request._id}/decision`).send({ action: 'approve' })).status).toBe(200);
  expect((await inbox(c.managerA)).total).toBe(0);
});
