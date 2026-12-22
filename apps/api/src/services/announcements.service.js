const Team = require('../models/Team');
const User = require('../models/User');
const { Announcement, AnnouncementRead } = require('../models/Announcement');
const { writeAuditLog } = require('./audit.service');
const { createNotification } = require('./notification.service');
const { getManagedTeams } = require('./teamAccess.service');
const { getTodayDateString } = require('../utils/dateUtils');
const { AppError } = require('../utils/appError');

const showsToday = (today) => ({ archivedAt: null, from: { $lte: today }, $or: [{ to: null }, { to: { $gte: today } }] });

/** The people an announcement is for: employees and managers of its teams, or all of them. */
const audienceOf = async (a) => {
  const people = await User.find({ role: { $in: ['employee', 'manager'] }, isActive: true, deletedAt: null }).select('name role teamId').populate('teamId', 'name').sort({ name: 1 }).lean();
  if (!a.teams.length) return people;
  const teams = new Set(a.teams.map((t) => String(t._id || t)));
  const leads = new Set((await Team.find({ _id: { $in: [...teams] } }).select('leadUserId').lean()).map((t) => String(t.leadUserId)));
  return people.filter((p) => teams.has(String(p.teamId?._id)) || leads.has(String(p._id)));
};

const teamsOf = async (user) =>
  user.role === 'manager' ? (await getManagedTeams(user)).map((t) => t._id) : [user.teamId?._id || user.teamId].filter(Boolean);

/** What this person sees now: things to confirm first, then unread, then the newest. */
const forPerson = async (user) => {
  const teams = await teamsOf(user);
  const list = await Announcement.find({ $and: [showsToday(getTodayDateString()), { $or: [{ teams: { $size: 0 } }, { teams: { $in: teams } }] }] })
    .select('title body mustConfirm from to createdAt')
    .sort({ from: -1, createdAt: -1 })
    .limit(100)
    .lean();
  const reads = new Map((await AnnouncementRead.find({ userId: user._id, announcementId: { $in: list.map((a) => a._id) } }).lean()).map((r) => [String(r.announcementId), r]));
  const items = list.map((a) => {
    const r = reads.get(String(a._id));
    return { ...a, readAt: r?.readAt || null, confirmedAt: r?.confirmedAt || null, open: a.mustConfirm ? !r?.confirmedAt : !r?.readAt };
  });
  const rank = (a) => (a.open ? (a.mustConfirm ? 0 : 1) : 2);
  return { items: items.sort((a, b) => rank(a) - rank(b)), open: items.filter((a) => a.open).length };
};

/** Saves the first time only, so the date of a confirmation can never move. */
const mark = async (user, id, field) => {
  const mine = (await forPerson(user)).items.find((a) => String(a._id) === String(id));
  if (!mine) throw new AppError(404, 'This announcement is not here any more.');
  if (field === 'confirmedAt' && !mine.mustConfirm) throw new AppError(400, 'This announcement does not need a confirmation.');
  const now = new Date();
  const missing = [...new Set(['readAt', field])].filter((f) => !mine[f]);
  if (!missing.length) return;
  const write = () => AnnouncementRead.updateOne({ announcementId: id, userId: user._id }, { $set: Object.fromEntries(missing.map((f) => [f, now])) }, { upsert: true });
  await write().catch((err) => (err.code === 11000 ? write() : Promise.reject(err))); // two clicks at once
};

const publish = async ({ title, body, teams = [], mustConfirm = false, from, to = null, by }) => {
  const today = getTodayDateString();
  if (to && to < (from || today)) throw new AppError(400, 'The last day cannot be before the first day.');
  if (teams.length && (await Team.countDocuments({ _id: { $in: teams }, isActive: true })) !== new Set(teams).size) throw new AppError(400, 'One of the teams does not exist any more.');
  const a = await Announcement.create({ title, body, teams: [...new Set(teams)], mustConfirm, from: from || today, to, createdBy: by._id });
  const people = await audienceOf(a);
  await writeAuditLog({ action: 'ANNOUNCEMENT_PUBLISHED', performedBy: by, targetCollection: 'announcements', targetId: a._id, metadata: { title, people: people.length, mustConfirm, from: a.from, to } });
  if (a.from <= today) {
    const message = body.length > 200 ? `${body.slice(0, 197)}…` : body;
    for (const p of people) await createNotification({ userId: p._id, type: 'announcement', title: title.slice(0, 100), message, relatedId: a._id });
  }
  return { announcement: a, people: people.length };
};

const all = async () => {
  const today = getTodayDateString();
  const list = await Announcement.find().populate('teams', 'name').populate('createdBy', 'name').sort({ createdAt: -1 }).limit(200).lean();
  const reads = await AnnouncementRead.find({ announcementId: { $in: list.map((a) => a._id) } }).lean();
  const out = [];
  for (const a of list) {
    const people = new Set((await audienceOf(a)).map((p) => String(p._id)));
    const mine = reads.filter((r) => String(r.announcementId) === String(a._id) && people.has(String(r.userId)));
    out.push({
      ...a,
      state: a.archivedAt ? 'archived' : a.from > today ? 'planned' : a.to && a.to < today ? 'ended' : 'showing',
      people: people.size, read: mine.filter((r) => r.readAt).length, confirmed: mine.filter((r) => r.confirmedAt).length,
    });
  }
  return out;
};

/** Who has read and confirmed it, for the admin. */
const receipts = async (id) => {
  const a = await Announcement.findById(id).lean();
  if (!a) throw new AppError(404, 'Announcement not found.');
  const reads = new Map((await AnnouncementRead.find({ announcementId: id }).lean()).map((r) => [String(r.userId), r]));
  return (await audienceOf(a)).map((p) => ({ id: p._id, name: p.name, team: p.teamId?.name || null, readAt: reads.get(String(p._id))?.readAt || null, confirmedAt: reads.get(String(p._id))?.confirmedAt || null }));
};

const archive = async (id, by) => {
  const a = await Announcement.findOneAndUpdate({ _id: id, archivedAt: null }, { $set: { archivedAt: new Date() } }, { new: true });
  if (!a) throw new AppError(404, 'This announcement is already archived.');
  await writeAuditLog({ action: 'ANNOUNCEMENT_ARCHIVED', performedBy: by, targetCollection: 'announcements', targetId: a._id, metadata: { title: a.title } });
  return a;
};

module.exports = { forPerson, mark, publish, all, receipts, archive };
