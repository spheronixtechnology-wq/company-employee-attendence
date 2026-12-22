const mongoose = require('mongoose');
const app = require('../../src/app');
const Attendance = require('../../src/models/Attendance');
const AuditLog = require('../../src/models/AuditLog');
const DailyLog = require('../../src/models/DailyLog');
const DeviceRequest = require('../../src/models/DeviceRequest');
const LeaveRequest = require('../../src/models/LeaveRequest');
const LeaveType = require('../../src/models/LeaveType');
const ManagerPermission = require('../../src/models/ManagerPermission');
const ManualAttendanceRequest = require('../../src/models/ManualAttendanceRequest');
const Overtime = require('../../src/models/Overtime');
const Team = require('../../src/models/Team');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');
const { createCompany, as } = require('../helpers/people');

const ID = new mongoose.Types.ObjectId().toString();
let c;
beforeAll(startReplSet);
afterAll(stopReplSet);
beforeEach(async () => {
  await clearDatabase();
  c = await createCompany();
});

const setPermission = (user, permissions) => ManagerPermission.create({ userId: user._id, permissions });
const makeOvertime = (user) =>
  Overtime.create({
    userId: user._id,
    teamId: user.teamId,
    date: '2026-12-01',
    requestedStartTime: new Date('2026-12-01T13:00:00Z'),
    requestedEndTime: new Date('2026-12-01T15:00:00Z'),
    expectedDurationMinutes: 120,
    reason: 'Release work',
  });

// Every manager action, and the switch that controls it
const ACTIONS = [
  ['canApproveLeaves', 'post', `/api/manager/team/leave/${ID}/decision`],
  ['canApproveOvertime', 'post', `/api/manager/team/overtime/${ID}/permission-decision`],
  ['canApproveOvertime', 'post', `/api/manager/team/overtime/${ID}/work-decision`],
  ['canApproveManualAttendance', 'post', `/api/manager/team/manual-attendance/${ID}/decision`],
  ['canReviewReactivations', 'post', `/api/manager/session-reactivations/${ID}/decision`],
  ['canReviewReactivations', 'post', `/api/manager/session-reactivations/${ID}/approve`],
  ['canReviewReactivations', 'post', `/api/manager/session-reactivations/${ID}/reject`],
  ['canManageDeviceRequests', 'patch', `/api/manager/device-requests/${ID}/decision`],
  ['canManageLocationRequests', 'patch', `/api/manager/location-requests/${ID}/decision`],
  ['canManageTeamMembers', 'post', '/api/manager/team/members'],
  ['canManageTeamMembers', 'delete', `/api/manager/team/members/${ID}`],
  ['canManageLeaveQuotas', 'put', `/api/manager/team/TEAM_A/leave-quotas`],
  ['canManageCompanySettings', 'patch', '/api/manager/attendance-method/switch'],
  ['canManageCompanySettings', 'patch', '/api/manager/attendance-method/heartbeat'],
  ['canManageCompanySettings', 'post', '/api/manager/office-locations'],
  ['canManageCompanySettings', 'patch', `/api/manager/office-locations/${ID}`],
  ['canManageCompanySettings', 'delete', `/api/manager/office-locations/${ID}`],
  ['canManageCompanySettings', 'patch', '/api/admin/attendance-method/switch'],
  ['canManageCompanySettings', 'patch', '/api/admin/attendance-method/heartbeat'],
  ['canManageCompanySettings', 'post', '/api/admin/office-locations'],
  ['canManageCompanySettings', 'patch', `/api/admin/office-locations/${ID}`],
  ['canManageCompanySettings', 'delete', `/api/admin/office-locations/${ID}`],
];

test.each(ACTIONS)('%s controls %s %s', async (key, method, path) => {
  const url = path.replace('TEAM_A', c.teamA._id);
  const send = (user) => as(app, user)[method](url).send({});
  const record = await setPermission(c.managerA, { [key]: false });
  expect((await send(c.managerA)).status).toBe(403);
  expect((await send(c.employeeA)).status).toBe(403);
  await ManagerPermission.updateOne({ _id: record._id }, { [`permissions.${key}`]: true });
  expect((await send(c.managerA)).status).not.toBe(403);
});

test('a manager with no saved permissions cannot change company settings', async () => {
  expect(await ManagerPermission.countDocuments()).toBe(0);
  const change = { method: 'wifi_ip', reason: 'test' };
  expect((await as(app, c.managerA).patch('/api/manager/attendance-method/switch').send(change)).status).toBe(403);
  expect((await as(app, c.admin).patch('/api/admin/attendance-method/switch').send(change)).status).toBe(200);
});

test.each([
  ['get', '/api/admin/employees'],
  ['get', '/api/admin/dashboard'],
  ['get', '/api/admin/attendance'],
  ['post', '/api/admin/users'],
  ['patch', `/api/admin/users/${ID}`],
  ['delete', `/api/admin/users/${ID}`],
  ['get', '/api/admin/manager-permissions'],
  ['patch', `/api/admin/manager-permissions/${ID}`],
  ['post', `/api/admin/managers/${ID}/reset-mfa`],
  ['post', `/api/admin/leave/${ID}/decision`],
  ['get', '/api/admin/overtime'],
  ['get', '/api/admin/integrations/frappe-hrms/keys'],
])('admin only: %s %s', async (method, url) => {
  expect((await as(app, c.managerA)[method](url)).status).toBe(403);
  expect((await as(app, c.employeeA)[method](url)).status).toBe(403);
});

describe('A manager only acts on their own team', () => {
  test('overtime: cannot see or decide another team, and cannot approve twice', async () => {
    const other = await makeOvertime(c.employeeB);
    const own = await makeOvertime(c.employeeA);
    const decide = (o) => as(app, c.managerA).post(`/api/manager/team/overtime/${o._id}/permission-decision`).send({ action: 'approve' });
    expect((await decide(other)).status).toBeGreaterThanOrEqual(403);
    expect((await Overtime.findById(other._id)).status).toBe('permission_pending');
    const list = JSON.stringify((await as(app, c.managerA).get('/api/manager/team/overtime')).body);
    expect(list).toContain(String(own._id));
    expect(list).not.toContain(String(other._id));
    expect((await decide(own)).status).toBe(200);
    expect((await decide(own)).status).toBe(400);
  });

  test('a manager without a team sees nobody', async () => {
    await makeOvertime(c.employeeB);
    await Team.updateOne({ _id: c.teamA._id }, { leadUserId: null });
    const res = await as(app, c.managerA).get('/api/manager/team/overtime');
    expect(JSON.stringify(res.body)).not.toContain('Release work');
  });

  test('devices: cannot decide for another team, even with the right id', async () => {
    const request = await DeviceRequest.create({ userId: c.employeeB._id, requestedDeviceLabel: 'Phone', deviceFingerprint: 'fp-b' });
    const res = await as(app, c.managerA).patch(`/api/manager/device-requests/${request._id}/decision`).send({ action: 'approve' });
    expect(res.status).toBeGreaterThanOrEqual(403);
    expect((await DeviceRequest.findById(request._id)).status).toBe('pending');
  });

  test.each(['profile', 'attendance', 'daily-logs', 'overtime', 'leave-balances'])('cannot open the %s of someone in another team', async (page) => {
    const open = (user) => as(app, c.managerA).get(`/api/manager/team/members/${user._id}/${page}`);
    expect((await open(c.employeeB)).status).toBeGreaterThanOrEqual(400);
    expect((await open(c.employeeA)).status).toBe(200);
  });

  test('"See all departments" opens the other teams', async () => {
    await setPermission(c.managerA, { canViewAllDepartments: true });
    expect((await as(app, c.managerA).get(`/api/manager/team/members/${c.employeeB._id}/profile`)).status).toBe(200);
  });
});

describe('Decisions', () => {
  test('several approvals of one leave request at the same moment count once', async () => {
    const type = await LeaveType.create({ name: 'Casual Leave', code: 'CL', annualQuota: 12 });
    const leave = await LeaveRequest.create({ userId: c.employeeA._id, teamId: c.teamA._id, leaveTypeId: type._id, startDate: '2026-12-28', endDate: '2026-12-28', totalDays: 1, reason: 'Family' });
    const send = () => as(app, c.managerA).post(`/api/manager/team/leave/${leave._id}/decision`).send({ decision: 'approved' });
    const statuses = (await Promise.all([send(), send(), send()])).map((r) => r.status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
  });

  test('a manual approval for a past day is recorded as 09:30 Indian time', async () => {
    const request = await ManualAttendanceRequest.create({ userId: c.employeeA._id, teamId: c.teamA._id, requestDate: '2026-12-01', reason: 'Phone broken' });
    expect((await as(app, c.managerA).post(`/api/manager/team/manual-attendance/${request._id}/decision`).send({ action: 'approve' })).status).toBe(200);
    const saved = await Attendance.findOne({ userId: c.employeeA._id, date: '2026-12-01' });
    expect(saved.checkInTime.toISOString()).toBe('2026-12-01T04:00:00.000Z');
  });

  test('editing a work log only changes attendance times with "Edit attendance times"', async () => {
    const checkInTime = new Date('2026-12-01T04:00:00Z');
    await Attendance.create({ userId: c.employeeA._id, date: '2026-12-01', checkInTime, checkOutTime: new Date('2026-12-01T12:00:00Z') });
    const log = await DailyLog.create({ userId: c.employeeA._id, teamId: c.teamA._id, logDate: '2026-12-01', hoursSpent: 8, taskTitle: 'Work', projectName: 'LMS', description: 'Did the work' });
    const edit = () => as(app, c.managerA).patch(`/api/manager/team/daily-log/${log._id}`).send({ checkInTime: '06:00', taskTitle: 'Work' });
    const savedTime = async () => (await Attendance.findOne({ userId: c.employeeA._id })).checkInTime.toISOString();
    await edit();
    expect(await savedTime()).toBe(checkInTime.toISOString());
    await setPermission(c.managerA, { canEditAttendance: true });
    expect((await edit()).status).toBe(200);
    expect(await savedTime()).toBe('2026-12-01T00:30:00.000Z');
  });
});

test('saving permissions changes only what was sent, ignores unknown names and writes history', async () => {
  const res = await as(app, c.admin)
    .patch(`/api/admin/manager-permissions/${c.managerA._id}`)
    .send({ permissions: { canApproveOvertime: false, isAdmin: true, canEditAttendance: 'yes' } });
  expect(res.status).toBe(200);
  expect(res.body.data.permissions).toMatchObject({ canApproveOvertime: false, canApproveLeaves: true, canEditAttendance: false });
  expect(res.body.data.permissions.isAdmin).toBeUndefined();
  const entry = await AuditLog.findOne({ action: 'MANAGER_PERMISSIONS_UPDATED' }).lean();
  expect(entry.metadata.changed).toEqual({ canApproveOvertime: { from: true, to: false } });
});
