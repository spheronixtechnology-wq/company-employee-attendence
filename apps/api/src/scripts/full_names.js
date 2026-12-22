/**
 * Gives people their full name. Earlier the Add user window saved "Asha" as the name and "Verma"
 * beside it, so lists, approvals and payroll showed only "Asha".
 *
 * 1. Look only. Changes nothing, and is the default:
 *      node src/scripts/full_names.js
 * 2. Apply, after a backup:
 *      node src/scripts/full_names.js --apply --backup-done --confirm-db=<name>
 * 3. Undo:
 *      node src/scripts/full_names.js --rollback --confirm-db=<name>
 */
const User = require('../models/User');
const { connectToTarget, runScript } = require('./lib/targetDb');
const { joinName, needsFullName } = require('../utils/personName');

const find = async () =>
  (await User.find({ $or: [{ lastName: { $nin: [null, ''] } }, { middleName: { $nin: [null, ''] } }] }).select('name firstName middleName lastName employeeId').lean())
    .filter(needsFullName)
    .map((u) => ({ id: u._id, employeeId: u.employeeId, before: u.name, after: joinName(u.name, u.middleName, u.lastName) }));

// Written past Mongoose on purpose: updatedAt stays, so the HR connector does not send everyone again.
const apply = async () => {
  let changed = 0;
  for (const p of await find()) {
    const r = await User.collection.updateOne({ _id: p.id, name: p.before }, { $set: { name: p.after, firstName: p.before, nameBefore: p.before } });
    changed += r.modifiedCount;
  }
  return changed;
};

/** Puts back the names this script changed, except where someone has changed the name again since. */
const rollback = async () => {
  let restored = 0;
  for (const u of await User.collection.find({ nameBefore: { $exists: true } }).toArray()) {
    if (u.name !== joinName(u.nameBefore, u.middleName, u.lastName)) continue;
    const r = await User.collection.updateOne({ _id: u._id }, { $set: { name: u.nameBefore, firstName: null }, $unset: { nameBefore: '' } });
    restored += r.modifiedCount;
  }
  return restored;
};

module.exports = { find, apply, rollback };

if (require.main === module) {
  runScript(async (args) => {
    await connectToTarget({ args, writes: !!(args.apply || args.rollback) });
    if (args.rollback) return console.log(`${await rollback()} name(s) put back.`);
    const people = await find();
    console.log(`People whose last name is missing from their name: ${people.length}`);
    for (const p of people.slice(0, 200)) console.log(`  ${p.employeeId || p.id}  ${p.before}  ->  ${p.after}`);
    if (!args.apply) return console.log('\nThis was only a look. Nothing was changed.');
    if (!args['backup-done']) throw new Error('Nothing was changed. Take a backup first, check that it can be restored, then add --backup-done.');
    return console.log(`\nDone. ${await apply()} name(s) changed.`);
  });
}
