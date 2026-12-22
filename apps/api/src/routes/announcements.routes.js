const express = require('express');
const { z } = require('zod');
const router = express.Router();
const authenticate = require('../middleware/authenticate');
const authorize = require('../middleware/authorize');
const announcements = require('../services/announcements.service');
const { validateBody, day, id, text } = require('../validation/validate');
const { success } = require('../utils/response');

/** Messages from the company. Admins publish; employees and managers read and confirm. */
router.use(authenticate);
const admin = authorize('admin');
const reader = authorize('employee', 'manager');
const ID = ':id([a-f0-9]{24})';
const body = z.object({
  title: text('Title', 100), body: text('Text', 5000),
  teams: z.array(id('Team')).max(200).optional(),
  mustConfirm: z.boolean().optional(),
  from: day('First day').optional(), to: day('Last day').nullish(),
});
const run = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    next(err);
  }
};

router.get('/', reader, run(async (req, res) => success(res, 'Announcements', await announcements.forPerson(req.user))));
router.post(`/${ID}/read`, reader, run(async (req, res) => {
  await announcements.mark(req.user, req.params.id, 'readAt');
  success(res, 'Saved');
}));
router.post(`/${ID}/confirm`, reader, run(async (req, res) => {
  await announcements.mark(req.user, req.params.id, 'confirmedAt');
  success(res, 'Thank you. Your confirmation is saved.');
}));

router.get('/all', admin, run(async (req, res) => success(res, 'Announcements', { items: await announcements.all() })));
router.post('/', admin, validateBody(body), run(async (req, res) => {
  const { announcement, people } = await announcements.publish({ ...req.body, by: req.user });
  success(res, `Published for ${people} ${people === 1 ? 'person' : 'people'}.`, { announcement });
}));
router.get(`/${ID}/people`, admin, run(async (req, res) => success(res, 'Who has read it', { people: await announcements.receipts(req.params.id) })));
router.post(`/${ID}/archive`, admin, run(async (req, res) => success(res, 'Archived. Nobody sees it any more.', { announcement: await announcements.archive(req.params.id, req.user) })));

module.exports = router;
