const crypto = require('crypto');
const Attendance = require('../models/Attendance');
const { Onboarding, OnboardingList } = require('../models/Onboarding');
const PrivacyAcknowledgement = require('../models/PrivacyAcknowledgement');
const RegisteredDevice = require('../models/RegisteredDevice');
const User = require('../models/User');
const { NOTICE_VERSION } = require('../config/privacyNotice');
const { writeAuditLog } = require('./audit.service');
const { AppError } = require('../utils/appError');

const NEW_FOR_DAYS = 90;
const DEFAULT_ITEMS = [
  { key: 'documents', label: 'Offer letter and ID documents collected' },
  { key: 'id-card', label: 'ID card given' },
  { key: 'computer', label: 'Computer and accounts ready' },
  { key: 'introduction', label: 'Introduced to the team' },
];

/** Steps the app sees by itself, so nobody has to tick them. */
const SEEN_BY_APP = [
  { key: 'password', label: 'Signed in and chose a password', done: (p) => !p.user.forcePasswordChange },
  { key: 'team', label: 'In a team', done: (p) => !!p.user.teamId },
  { key: 'emergency', label: 'Emergency contact saved', done: (p) => !!p.user.emergencyContactNumber },
  { key: 'privacy', label: 'Read the privacy notice', done: (p) => p.readNotice },
  { key: 'two-step', label: 'Two-step login set up', only: 'manager', done: (p) => !!p.user.mfaEnabled },
  { key: 'phone', label: 'Phone registered', only: 'employee', done: (p) => p.hasPhone },
  { key: 'check-in', label: 'First check-in', done: (p) => p.checkedIn },
];

const getItems = async () => (await OnboardingList.findById('company').lean())?.items || DEFAULT_ITEMS;

/** Everybody who joined in the last 90 days and is still active. */
const newPeople = async ({ finished = false } = {}) => {
  const since = new Date(Date.now() - NEW_FOR_DAYS * 86400000);
  const [items, users] = await Promise.all([
    getItems(),
    User.find({ role: { $in: ['employee', 'manager'] }, isActive: true, deletedAt: null, joinedDate: { $gte: since } })
      .select('name role designation teamId joinedDate forcePasswordChange emergencyContactNumber mfaEnabled')
      .populate('teamId', 'name')
      .sort({ joinedDate: -1 })
      .lean(),
  ]);
  const ids = users.map((u) => u._id);
  const [records, notices, phones, checkedIn] = await Promise.all([
    Onboarding.find({ userId: { $in: ids } }).lean(),
    PrivacyAcknowledgement.distinct('userId', { userId: { $in: ids }, version: NOTICE_VERSION }),
    RegisteredDevice.distinct('userId', { userId: { $in: ids }, isActive: true, status: 'ACTIVE' }),
    Attendance.distinct('userId', { userId: { $in: ids }, checkInTime: { $ne: null } }),
  ]);
  const has = (list) => new Set(list.map(String));
  const [readNotice, hasPhone, hasCheckedIn] = [has(notices), has(phones), has(checkedIn)];
  const recordOf = new Map(records.map((r) => [String(r.userId), r]));
  const helpers = await User.find({ _id: { $in: records.flatMap((r) => Object.values(r.done || {}).map((d) => d.by)) } }).select('name').lean();
  const nameOf = new Map(helpers.map((h) => [String(h._id), h.name]));

  const people = users.map((user) => {
    const id = String(user._id);
    const record = recordOf.get(id);
    const seen = { user, readNotice: readNotice.has(id), hasPhone: hasPhone.has(id), checkedIn: hasCheckedIn.has(id) };
    const steps = [
      ...SEEN_BY_APP.filter((s) => !s.only || s.only === user.role).map((s) => ({ key: s.key, label: s.label, done: !!s.done(seen), byHand: false })),
      ...items.map((i) => {
        const tick = record?.done?.[i.key];
        return { ...i, done: !!tick, byHand: true, by: nameOf.get(String(tick?.by)) || null, at: tick?.at || null };
      }),
    ];
    return {
      id: user._id, name: user.name, role: user.role, designation: user.designation || null, team: user.teamId?.name || null, joinedDate: user.joinedDate,
      finishedAt: record?.finishedAt || null, doneCount: steps.filter((s) => s.done).length, steps,
    };
  });
  return { items, people: people.filter((p) => !!p.finishedAt === finished) };
};

const personOrStop = async (userId) => {
  const user = await User.findOne({ _id: userId, role: { $in: ['employee', 'manager'] }, deletedAt: null }).select('_id').lean();
  if (!user) throw new AppError(404, 'This person was not found.');
  return user;
};

/** Ticks one of the company's own steps, or takes the tick away. */
const setStep = async ({ userId, key, done, by }) => {
  await personOrStop(userId);
  if (!(await getItems()).some((i) => i.key === key)) throw new AppError(400, 'This step is not on the list any more. Please refresh.');
  const field = `done.${key}`;
  await Onboarding.updateOne({ userId }, done ? { $set: { [field]: { by: by._id, at: new Date() } } } : { $unset: { [field]: 1 } }, { upsert: true });
  await writeAuditLog({ action: done ? 'ONBOARDING_STEP_DONE' : 'ONBOARDING_STEP_UNDONE', performedBy: by, targetCollection: 'Onboarding', targetUserId: userId, metadata: { key } });
};

const setFinished = async ({ userId, finished, by }) => {
  await personOrStop(userId);
  await Onboarding.updateOne({ userId }, { $set: { finishedAt: finished ? new Date() : null, finishedBy: finished ? by._id : null } }, { upsert: true });
  await writeAuditLog({ action: finished ? 'ONBOARDING_FINISHED' : 'ONBOARDING_REOPENED', performedBy: by, targetCollection: 'Onboarding', targetUserId: userId });
};

/** Saves the company's list. A step keeps its key when it is renamed, so ticks stay with it. */
const saveItems = async (items) => {
  const known = new Set((await getItems()).map((i) => i.key));
  const used = new Set();
  const saved = items.map(({ key, label }) => {
    const keep = key && known.has(key) && !used.has(key) ? key : crypto.randomUUID();
    used.add(keep);
    return { key: keep, label };
  });
  await OnboardingList.updateOne({ _id: 'company' }, { $set: { items: saved } }, { upsert: true });
  return saved;
};

module.exports = { newPeople, setStep, setFinished, saveItems };
