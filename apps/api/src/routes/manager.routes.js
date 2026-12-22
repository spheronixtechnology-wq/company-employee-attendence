const express = require('express');
const router = express.Router();
const managerController = require('../controllers/manager.controller');
const adminController = require('../controllers/admin.controller');
const employeeController = require('../controllers/employee.controller');
const overtimeController = require('../controllers/overtime.controller');
const authenticate = require('../middleware/authenticate');
const authorize = require('../middleware/authorize');
const { uploadDailyLogDoc } = require('../middleware/upload.middleware');

const requirePermission = require('../middleware/requirePermission');

const isManager = [authenticate, authorize('manager')];
// A manager with one specific permission. Every permission is described in config/managerPermissions.js.
const allowed = (key) => [...isManager, requirePermission(key)];

router.get('/status', managerController.getStatus);

router.get('/dashboard', isManager, managerController.getDashboard);

router.get('/team/attendance', isManager, managerController.getTeamAttendance);
router.get('/team/members', isManager, managerController.getTeamMembers);
router.get('/team/members/:id/profile', isManager, managerController.getMemberProfile);
router.get('/team/members/:id/attendance', isManager, managerController.getMemberAttendanceHistory);
router.get('/team/members/:id/daily-logs', isManager, managerController.getMemberDailyLogs);
router.get('/team/members/:id/overtime', isManager, managerController.getMemberOvertimeHistory);
router.get('/team/daily-logs', isManager, managerController.getTeamDailyLogs);

// Manager Log Management
router.post('/team/daily-log', isManager, uploadDailyLogDoc, managerController.submitTeamMemberDailyLog);
router.patch('/team/daily-log/:logId', isManager, uploadDailyLogDoc, managerController.updateTeamMemberDailyLog);
router.get('/team/daily-log/:logId/document', isManager, managerController.getDailyLogDocument);

// Team Members
router.post('/team/members', allowed('canManageTeamMembers'), managerController.createTeamMember);
router.delete('/team/members/:id', allowed('canManageTeamMembers'), managerController.deleteTeamMember);
router.get('/team/leave-requests', isManager, managerController.getTeamLeaveRequests);
router.post('/team/leave/:id/decision', allowed('canApproveLeaves'), managerController.handleLeaveDecision);

// Team Leave Quotas & Balances
router.get('/team/:teamId/leave-quotas', isManager, managerController.getTeamLeaveQuotas);
router.put('/team/:teamId/leave-quotas', allowed('canManageLeaveQuotas'), managerController.updateTeamLeaveQuotas);
router.get('/team/members/:id/leave-balances', isManager, managerController.getMemberLeaveBalances);

// Overtime (Two-Stage Approvals: Stage 1 Permission & Stage 2 Work Verification)
router.get('/team/overtime', isManager, overtimeController.getTeamOvertime);
router.post('/team/overtime/:id/permission-decision', allowed('canApproveOvertime'), overtimeController.handlePermissionDecision);
router.post('/team/overtime/:id/work-decision', allowed('canApproveOvertime'), overtimeController.handleWorkVerificationDecision);

router.get('/device-requests', allowed('canManageDeviceRequests'), managerController.getDeviceRequests);
router.patch('/device-requests/:id/decision', allowed('canManageDeviceRequests'), managerController.handleDeviceRequestDecision);

router.get('/location-requests', allowed('canManageLocationRequests'), managerController.getLocationRequests);
router.patch('/location-requests/:id/decision', allowed('canManageLocationRequests'), managerController.handleLocationRequestDecision);

// Manual Attendance Decisions
router.post('/team/manual-attendance/:id/decision', allowed('canApproveManualAttendance'), managerController.handleManualAttendanceDecision);

// Session Reactivations (Auto-checkout reviews for manager's teams)
router.get('/session-reactivations', isManager, managerController.getSessionReactivations);
router.post('/session-reactivations/:id/decision', allowed('canReviewReactivations'), managerController.handleSessionReactivationDecision);
router.post('/session-reactivations/:id/approve', allowed('canReviewReactivations'), managerController.handleSessionReactivationDecision);
router.post('/session-reactivations/:id/reject', allowed('canReviewReactivations'), managerController.handleSessionReactivationDecision);

// Company-wide check-in settings: every manager can see them, but changing them affects everyone,
// so that needs an admin or the "Edit check-in settings" permission (off by default).
router.get('/attendance-method/active', isManager, adminController.getActiveAttendanceMethod);
router.patch('/attendance-method/switch', allowed('canManageCompanySettings'), adminController.switchAttendanceMethod);
router.patch('/attendance-method/heartbeat', allowed('canManageCompanySettings'), adminController.toggleHeartbeatMonitoring);

router.get('/office-locations', isManager, adminController.getOfficeLocations);
router.post('/office-locations', allowed('canManageCompanySettings'), adminController.createOfficeLocation);
router.patch('/office-locations/:id', allowed('canManageCompanySettings'), adminController.updateOfficeLocation);
router.delete('/office-locations/:id', allowed('canManageCompanySettings'), adminController.deleteOfficeLocation);
router.get('/current-ip', isManager, adminController.getCurrentIp);

// Notifications badge
router.get('/notifications/unread-count', isManager, managerController.getUnreadNotificationCount);

// Manager Personal Attendance (Punch & Shift tracking)
router.get('/my-attendance', isManager, employeeController.getMyAttendanceHistory);
router.post('/attendance/check-in', isManager, employeeController.checkIn);
router.post('/attendance/initiate-checkout', isManager, employeeController.initiateCheckout);
router.post('/attendance/check-out', isManager, employeeController.checkOut);
router.post('/break/start', isManager, employeeController.startBreak);
router.post('/break/end', isManager, employeeController.endBreak);

module.exports = router;
