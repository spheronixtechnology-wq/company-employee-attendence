const mongoose = require('mongoose');
const EmployeeLocation = require('../../src/models/EmployeeLocation');
const AuditLog = require('../../src/models/AuditLog');
const { cleanupExpiredTemporaryAccess } = require('../../src/services/cleanup.service');
const { getTeamLeaveQuotas } = require('../../src/controllers/manager.controller');
const { startReplSet, stopReplSet } = require('../helpers/dbMemoryReplSet');

beforeAll(startReplSet);
afterAll(stopReplSet);

it('expires temporary locations and records it in the audit log', async () => {
  const loc = await EmployeeLocation.create({ userId: new mongoose.Types.ObjectId(), assignmentType: 'temporary', validUntil: new Date(Date.now() - 1000) });
  await cleanupExpiredTemporaryAccess();
  expect((await EmployeeLocation.findById(loc._id)).status).toBe('expired');
  const entry = await AuditLog.findOne({ action: 'TEMPORARY_LOCATION_EXPIRED', targetId: loc._id });
  expect(entry).toMatchObject({ performedBy: null, performedByRole: 'system' });
});

it('still requires a user for audit entries made by people', async () => {
  await expect(AuditLog.create({ action: 'X', performedByRole: 'admin' })).rejects.toThrow(/performedBy/);
});

it('answers 500 when a manager leave request fails, instead of crashing', async () => {
  const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  await getTeamLeaveQuotas({}, res); // no user and no params, so it fails inside
  quiet.mockRestore();
  expect(res.status).toHaveBeenCalledWith(500);
});
