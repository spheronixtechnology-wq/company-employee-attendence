const express = require('express');
const { z } = require('zod');
const router = express.Router();
const authenticate = require('../middleware/authenticate');
const authorize = require('../middleware/authorize');
const onboarding = require('../services/onboarding.service');
const { validateBody, text, says } = require('../validation/validate');
const { success } = require('../utils/response');

/** The first weeks of a new person. For HR admins. */
router.use(authenticate, authorize('admin'));

const yesNo = z.boolean(says('Say yes or no.'));
const step = z.object({ key: text('Step', 60), done: yesNo });
const finished = z.object({ finished: yesNo });
const list = z.object({ items: z.array(z.object({ key: z.string().max(60).optional(), label: text('Step', 100) })).max(30, 'The list can have at most 30 steps.') });

const run = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    next(err);
  }
};

router.get('/', run(async (req, res) => success(res, 'New people', await onboarding.newPeople({ finished: req.query.finished === 'true' }))));
router.put('/items', validateBody(list), run(async (req, res) => success(res, 'List saved', { items: await onboarding.saveItems(req.body.items) })));
router.patch('/:userId([a-f0-9]{24})/step', validateBody(step), run(async (req, res) => {
  await onboarding.setStep({ userId: req.params.userId, ...req.body, by: req.user });
  success(res, 'Saved');
}));
router.patch('/:userId([a-f0-9]{24})/finished', validateBody(finished), run(async (req, res) => {
  await onboarding.setFinished({ userId: req.params.userId, ...req.body, by: req.user });
  success(res, 'Saved');
}));

module.exports = router;
