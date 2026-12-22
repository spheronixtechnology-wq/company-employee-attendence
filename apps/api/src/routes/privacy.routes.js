const express = require('express');
const router = express.Router();
const c = require('../controllers/privacy.controller');
const authenticate = require('../middleware/authenticate');
const authorize = require('../middleware/authorize');
const { validateBody } = require('../validation/validate');
const body = require('../validation/privacy.schemas');

const isAdmin = [authenticate, authorize('admin')];

// Everyone, about themselves
router.get('/notice', authenticate, c.getNotice);
router.post('/acknowledge', authenticate, validateBody(body.acknowledge), c.acknowledge);
router.get('/my-data', authenticate, c.downloadMyData);
router.get('/requests', authenticate, c.listMyRequests);
router.post('/requests', authenticate, validateBody(body.request), c.createRequest);

// HR
router.get('/admin', isAdmin, c.overview);
router.patch('/admin/requests/:id([a-f0-9]{24})', isAdmin, validateBody(body.answer), c.answerRequest);
router.get('/admin/retention-preview', isAdmin, c.previewRetention);
router.put('/admin/settings', isAdmin, validateBody(body.settings), c.saveSettings);

module.exports = router;
