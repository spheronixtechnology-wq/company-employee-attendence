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

module.exports = router;
