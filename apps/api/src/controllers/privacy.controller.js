const PrivacyAcknowledgement = require('../models/PrivacyAcknowledgement');
const PrivacyRequest = require('../models/PrivacyRequest');
const User = require('../models/User');
const { NOTICE_VERSION } = require('../config/privacyNotice');
const privacy = require('../services/privacy.service');
const { writeAuditLog } = require('../services/audit.service');
const { createNotification } = require('../services/notification.service');
const { getClientIp } = require('../utils/ipUtils');
const { success, created, badRequest } = require('../utils/response');

/** Runs a handler and hands anything unexpected to the error handler. */
const handle = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    next(err);
  }
};

const MAX_OPEN = 5;

// ── For everyone, about themselves ───────────────────────────────────────────

const getNotice = handle(async (req, res) => success(res, 'Privacy notice', await privacy.noticeFor(req.user._id)));

const acknowledge = handle(async (req, res) => {
  // Someone who had an older notice open has not read the current one.
  if (req.body.version !== NOTICE_VERSION) return badRequest(res, 'This notice has changed. Please read the new version.');
  await privacy.acknowledge(req.user._id);
  return success(res, 'Thank you. You can read this again on the Privacy page.');
});

const downloadMyData = handle(async (req, res) => {
  const data = await privacy.exportFor(req.user._id);
  await writeAuditLog({ action: 'OWN_DATA_DOWNLOADED', performedBy: req.user, targetCollection: 'users', targetId: req.user._id, targetUserId: req.user._id, ipAddress: getClientIp(req) });
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="my-attendance-data.json"');
  res.setHeader('Cache-Control', 'no-store');
  return res.send(JSON.stringify(data, null, 2));
});

const listMyRequests = handle(async (req, res) =>
  success(res, 'Your requests', { requests: await PrivacyRequest.find({ userId: req.user._id }).select('-userId -answeredBy -__v').sort({ createdAt: -1 }).limit(50).lean() })
);

const createRequest = handle(async (req, res) => {
  if ((await PrivacyRequest.countDocuments({ userId: req.user._id, status: 'open' })) >= MAX_OPEN) {
    return badRequest(res, `You already have ${MAX_OPEN} open requests. Please wait for an answer first.`);
  }
  const { kind, message } = req.body;
  const request = await PrivacyRequest.create({ userId: req.user._id, kind, message });
  const admins = await User.find({ role: 'admin', isActive: true, deletedAt: null }).select('_id').lean();
  // The text stays on the Privacy page; the bell only says that something is waiting.
  await Promise.all(
    admins.map((a) => createNotification({ userId: a._id, type: 'general', title: 'New privacy request', message: `${req.user.name} sent a privacy request.`, relatedId: request._id }))
  );
  return created(res, 'Your request was sent to HR.', { request: { _id: request._id, kind, message, status: request.status, createdAt: request.createdAt } });
});

// ── For admins ───────────────────────────────────────────────────────────────

const overview = handle(async (req, res) => {
  const [settings, requests, people, read] = await Promise.all([
    privacy.getSettings(),
    PrivacyRequest.find().populate('userId', 'name email employeeId').populate('answeredBy', 'name').sort({ createdAt: -1 }).limit(200).lean(),
    User.find({ role: { $ne: 'admin' }, isActive: true, deletedAt: null }).select('_id').lean(),
    PrivacyAcknowledgement.find({ version: NOTICE_VERSION }).select('userId').lean(),
  ]);
  const readers = new Set(read.map((r) => String(r.userId)));
  return success(res, 'Privacy', {
    settings,
    requests,
    notice: { version: NOTICE_VERSION, people: people.length, read: people.filter((p) => readers.has(String(p._id))).length },
  });
});

const answerRequest = handle(async (req, res) => {
  const { status, answer } = req.body;
  const request = await PrivacyRequest.findOneAndUpdate(
    { _id: req.params.id, status: 'open' },
    { $set: { status, answer, answeredBy: req.user._id, answeredAt: new Date() } },
    { new: true }
  );
  if (!request) return badRequest(res, 'This request was already answered, or does not exist.');
  await writeAuditLog({ action: 'PRIVACY_REQUEST_ANSWERED', performedBy: req.user, targetCollection: 'privacy_requests', targetId: request._id, targetUserId: request.userId, metadata: { kind: request.kind, status }, ipAddress: getClientIp(req) });
  await createNotification({ userId: request.userId, type: 'general', title: 'HR answered your privacy request', message: 'Open the Privacy page to read the answer.', relatedId: request._id });
  return success(res, 'Answer sent.', { request });
});

const previewRetention = handle(async (req, res) => {
  const days = Number(req.query.days);
  if (!Number.isInteger(days) || days < 30 || days > 3650) return badRequest(res, 'Days must be a whole number from 30 to 3650.');
  return success(res, 'Preview', await privacy.previewRetention(days));
});

const saveSettings = handle(async (req, res) =>
  success(res, 'Privacy settings saved.', { settings: await privacy.saveSettings({ ...req.body, by: req.user, ip: getClientIp(req) }) })
);

module.exports = { getNotice, acknowledge, downloadMyData, listMyRequests, createRequest, overview, answerRequest, previewRetention, saveSettings };
