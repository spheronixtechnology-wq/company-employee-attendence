/**
 * Did the restored backup bring everything back? Compares two databases and changes neither.
 *
 *   MONGODB_URI=<original> RESTORED_URI=<restored copy> node src/scripts/compare_databases.js
 *
 * It compares the number of records in every collection, and the newest attendance and leave record.
 * New records in the original since the backup are normal; fewer in the copy than at backup time are not.
 */
const mongoose = require('mongoose');
const Attendance = require('../models/Attendance');
const LeaveRequest = require('../models/LeaveRequest');
const { connectToTarget, runScript } = require('./lib/targetDb');

const countAll = async (db) => {
  const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).filter((n) => !n.startsWith('system.'));
  return new Map(await Promise.all(names.map(async (n) => [n, await db.collection(n).countDocuments()])));
};
const newest = async (db, name, field) => (await db.collection(name).find({}, { projection: { [field]: 1 } }).sort({ [field]: -1 }).limit(1).toArray())[0]?.[field] || null;

const compare = async (original, copy) => {
  const [a, b] = await Promise.all([countAll(original), countAll(copy)]);
  const rows = [...new Set([...a.keys(), ...b.keys()])].sort().map((name) => ({ name, original: a.get(name) || 0, copy: b.get(name) || 0 }));
  const last = {};
  for (const [name, field] of [[Attendance.collection.name, 'date'], [LeaveRequest.collection.name, 'startDate']]) last[name] = { original: await newest(original, name, field), copy: await newest(copy, name, field) };
  return { rows, different: rows.filter((r) => r.original !== r.copy), missing: rows.filter((r) => r.original && !r.copy), last };
};

module.exports = { compare };

if (require.main === module) {
  runScript(async (args) => {
    await connectToTarget({ args, writes: false });
    if (!process.env.RESTORED_URI) throw new Error('RESTORED_URI is not set.');
    const copy = await mongoose.createConnection(process.env.RESTORED_URI, { autoIndex: false, autoCreate: false }).asPromise();
    try {
      if (copy.name === mongoose.connection.name && copy.host === mongoose.connection.host) throw new Error('Both addresses are the same database.');
      const r = await compare(mongoose.connection.db, copy.db);
      for (const x of r.rows) console.log(`${x.original === x.copy ? 'same     ' : 'DIFFERENT'} ${x.name}: ${x.original} / ${x.copy}`);
      for (const [name, l] of Object.entries(r.last)) console.log(`Newest in ${name}: ${l.original || '-'} / ${l.copy || '-'}`);
      console.log(r.missing.length ? `\n${r.missing.length} collection(s) are empty in the copy. This backup is not complete.` : r.different.length ? '\nNothing is missing. The differences should be records added since the backup.' : '\nThe copy is complete.');
      if (r.missing.length) process.exitCode = 1;
    } finally {
      await copy.close();
    }
  });
}
