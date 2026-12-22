const express = require('express');
const router = express.Router();
const c = require('../controllers/report.controller');
const authenticate = require('../middleware/authenticate');
const authorize = require('../middleware/authorize');

router.get('/payroll', authenticate, authorize('admin', 'manager'), require('../middleware/requirePermission')('canViewTeamReports'), c.payrollReport);
router.get('/late', authenticate, authorize('admin', 'manager'), require('../middleware/requirePermission')('canViewTeamReports'), c.lateReport);
router.get('/analytics', authenticate, authorize('admin', 'manager'), require('../middleware/requirePermission')('canViewTeamReports'), c.analytics);
router.get('/audit', authenticate, authorize('admin'), c.auditLog);

module.exports = router;
