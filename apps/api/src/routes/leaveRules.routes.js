const express = require('express');
const router = express.Router();
const c = require('../controllers/leaveRules.controller');
const authenticate = require('../middleware/authenticate');
const authorize = require('../middleware/authorize');

router.get('/types', authenticate, authorize('admin', 'manager'), c.listTypes);
router.put('/rules', authenticate, authorize('admin'), c.updateRules);
router.post('/types', authenticate, authorize('admin'), c.createType);
router.patch('/types/:id', authenticate, authorize('admin'), c.updateType);
router.get('/comp-off', authenticate, c.listCompOffs);
router.post('/comp-off', authenticate, authorize('admin', 'manager'), require('../middleware/requirePermission')('canManageLeaveQuotas'), c.grantCompOff);

module.exports = router;
