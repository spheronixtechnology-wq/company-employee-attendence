const express = require('express');
const authenticate = require('../middleware/authenticate');
const authorize = require('../middleware/authorize');
const settingsController = require('../controllers/opsSettings.controller');

const router = express.Router();
const isAdmin = [authenticate, authorize('admin')];

// Mounted at /api/admin/ops — admin only.
router.get('/settings', isAdmin, settingsController.list);
router.patch('/settings', isAdmin, settingsController.update);
router.post('/settings/:key/reset', isAdmin, settingsController.reset);



const opsAdmin = require('../controllers/opsAdmin.controller');
router.get('/integrations', isAdmin, opsAdmin.integrations);
router.post('/integrations/:name/test', isAdmin, opsAdmin.testIntegration);
router.get('/people', isAdmin, opsAdmin.people);
router.get('/reminders', isAdmin, opsAdmin.reminders);
router.post('/reminders/:id/done', isAdmin, opsAdmin.closeReminder);
router.post('/jobs/:job/run', isAdmin, opsAdmin.runJob);
router.get('/pipeline', isAdmin, opsAdmin.pipeline);

module.exports = router;
