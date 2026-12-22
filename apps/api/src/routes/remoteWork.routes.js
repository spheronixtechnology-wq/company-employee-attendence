const express = require('express');
const { z } = require('zod');
const router = express.Router();
const authenticate = require('../middleware/authenticate');
const authorize = require('../middleware/authorize');
const oneAtATime = require('../middleware/oneAtATime');
const requirePermission = require('../middleware/requirePermission');
const remote = require('../services/remoteWork.service');
const { validateBody, day, text } = require('../validation/validate');
const { getClientIp } = require('../utils/ipUtils');
const { success } = require('../utils/response');

/** Working from home, or on duty somewhere else. */
router.use(authenticate);
const worker = authorize('employee', 'manager');
const ID = ':id([a-f0-9]{24})';
const request = z.object({
  kind: z.enum(['home', 'duty'], 'Choose work from home or on duty.'),
  startDate: day('First day'), endDate: day('Last day'),
  place: z.string().trim().max(120, 'The place can be at most 120 characters.').optional(),
  reason: text('Reason', 500),
});
const decision = z.object({ action: z.enum(['approve', 'reject'], 'Say approve or reject.'), note: z.string().trim().max(300, 'The note can be at most 300 characters.').optional() });
const run = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    next(err);
  }
};

router.get('/mine', worker, run(async (req, res) => success(res, 'Your requests', await remote.mine(req.user))));
router.post('/', worker, validateBody(request), oneAtATime(run(async (req, res) => success(res, 'Your request was sent to your manager.', { request: await remote.ask(req.user, req.body) })), 'remote work'));
router.post(`/${ID}/cancel`, worker, run(async (req, res) => success(res, 'Your request was cancelled.', { request: await remote.cancel(req.user, req.params.id) })));
router.post('/check-in', worker, oneAtATime(run(async (req, res) => {
  await remote.checkIn(req.user, { ip: getClientIp(req) });
  success(res, 'Checked in. Have a good day!');
})));
router.post(`/${ID}/decision`, authorize('admin', 'manager'), requirePermission('canApproveLeaves'), validateBody(decision), run(async (req, res) => {
  const request = await remote.decide({ id: req.params.id, by: req.user, approve: req.body.action === 'approve', note: req.body.note });
  success(res, `Request ${request.status}.`, { request });
}));

module.exports = router;
