/**
 * One attendance record per person per day, enforced by the database.
 *
 * 1. Look only. Changes nothing, and is the default:
 *      node src/scripts/attendance_unique_index.js [--report=duplicates.json]
 * 2. Apply, after a backup and after the report has been read and approved:
 *      node src/scripts/attendance_unique_index.js --apply --backup-done --confirm-db=<name> [--keep=<id>,<id>]
 *    Empty duplicates (no times, breaks, leave or decisions) are set aside by themselves. When two
 *    records both hold real data, a person must pick the one to keep with --keep. Otherwise it stops.
 * 3. Undo: puts the records that were set aside back and removes the rule:
 *      node src/scripts/attendance_unique_index.js --rollback --confirm-db=<name>
 *
 * Nothing is ever thrown away: records that are set aside move to "attendances_set_aside".
 */
const fs = require('fs');
const mongoose = require('mongoose');
const Attendance = require('../models/Attendance');
const { connectToTarget, runScript } = require('./lib/targetDb');

const ARCHIVE = 'attendances_set_aside';
const KEYS = { userId: 1, date: 1 };

/** True when a record only marks the day and holds nothing anyone entered or decided. */
const isEmptyRecord = (r) =>
  !r.checkInTime && !r.checkOutTime && !r.breaks?.length && !r.leaveRequestId && !r.outOfBoundsReason && !r.reactivationHistory?.length && ['absent', undefined, null].includes(r.status);

const findDuplicates = async () => {
  const groups = await Attendance.collection
    .aggregate([{ $group: { _id: { userId: '$userId', date: '$date' }, ids: { $push: '$_id' }, count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }], { allowDiskUse: true })
    .toArray();
  const out = [];
  for (const g of groups) {
    const records = await Attendance.collection.find({ _id: { $in: g.ids } }).sort({ createdAt: 1, _id: 1 }).toArray();
    const real = records.filter((r) => !isEmptyRecord(r));
    // One real record: keep it. All empty: keep the oldest. Several real ones: a person decides.
    const keep = real.length > 1 ? null : String((real[0] || records[0])._id);
    out.push({ userId: String(g._id.userId), date: g._id.date, keep, records });
  }
  return out;
};

const setAside = async (group, keepId) => {
  const extra = group.records.filter((r) => String(r._id) !== keepId);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await mongoose.connection.collection(ARCHIVE).insertMany(
        extra.map((record) => ({ _id: record._id, record, keptId: keepId, setAsideAt: new Date() })),
        { session }
      );
      await Attendance.collection.deleteMany({ _id: { $in: extra.map((r) => r._id) } }, { session });
    });
  } finally {
    await session.endSession();
  }
  return extra.length;
};

const currentIndex = async () =>
  (await Attendance.collection.indexes().catch(() => [])).find((i) => JSON.stringify(i.key) === JSON.stringify(KEYS));

const replaceIndex = async (unique) => {
  const index = await currentIndex();
  if (index && !!index.unique === unique) return;
  if (index) await Attendance.collection.dropIndex(index.name);
  try {
    await Attendance.collection.createIndex(KEYS, unique ? { unique: true } : {});
  } catch (err) {
    if (unique) await Attendance.collection.createIndex(KEYS); // lookups must stay fast if the rule could not be added
    throw err;
  }
};

const apply = async ({ keep = [] } = {}) => {
  const groups = await findDuplicates();
  const chosen = groups.map((g) => g.keep || g.records.map((r) => String(r._id)).find((id) => keep.includes(id)) || null);
  const undecided = groups.filter((g, i) => !chosen[i]);
  if (undecided.length) {
    throw new Error(`Nothing was changed. ${undecided.length} day(s) have more than one record with real data. Read the report and choose with --keep=<id>: ${undecided.map((g) => `${g.date} [${g.records.map((r) => r._id).join(' or ')}]`).join('; ')}`);
  }
  let moved = 0;
  for (const [i, g] of groups.entries()) moved += await setAside(g, chosen[i]);
  await replaceIndex(true);
  return { days: groups.length, moved };
};

const rollback = async () => {
  await replaceIndex(false);
  const archive = mongoose.connection.collection(ARCHIVE);
  const rows = await archive.find({}).toArray();
  for (const row of rows) {
    await Attendance.collection.replaceOne({ _id: row._id }, row.record, { upsert: true });
    await archive.deleteOne({ _id: row._id });
  }
  return { restored: rows.length };
};

module.exports = { findDuplicates, apply, rollback, currentIndex, isEmptyRecord, ARCHIVE };

if (require.main === module) {
  runScript(async (args) => {
    const writes = !!(args.apply || args.rollback);
    await connectToTarget({ args, writes });

    if (args.rollback) return console.log(`Rule removed. ${(await rollback()).restored} record(s) put back.`);

    const groups = await findDuplicates();
    const undecided = groups.filter((g) => !g.keep).length;
    console.log(`The rule is ${(await currentIndex())?.unique ? 'already active' : 'not active yet'}. Days with more than one record: ${groups.length} (${undecided} need a person to choose).`);
    for (const g of groups.slice(0, 50)) {
      console.log(`\n${g.date}  employee ${g.userId}`);
      for (const r of g.records) console.log(`  ${r._id}  ${r.status}  in ${r.checkInTime?.toISOString() || '-'}  out ${r.checkOutTime?.toISOString() || '-'}${g.keep === String(r._id) ? '  <- would be kept' : ''}`);
    }
    if (typeof args.report === 'string') {
      fs.writeFileSync(args.report, JSON.stringify(groups, null, 2));
      console.log(`\nFull report: ${args.report}. It holds personal data, so delete it when you are done.`);
    }
    if (!args.apply) return console.log('\nThis was only a look. Nothing was changed.');

    if (!args['backup-done']) throw new Error('Nothing was changed. Take a backup first, check that it can be restored, then add --backup-done.');
    const { days, moved } = await apply({ keep: String(args.keep || '').split(',').filter(Boolean) });
    return console.log(`\nDone. ${moved} record(s) from ${days} day(s) moved to ${ARCHIVE}. The rule is active.`);
  });
}
