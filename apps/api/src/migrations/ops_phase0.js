/**
 * Migration: ops_phase0.js — Ops Portal, Phase 0.
 *
 * What it does (all additive, safe to run again and again):
 *   1. Adds the optional fields jiraAccountId, githubUsername, callsAgentId (null) to users that lack them.
 *   2. Seeds every Ops setting that is not in the database yet, using the defaults in config/opsDefaults.js.
 *      Existing settings are never overwritten.
 *   3. Makes sure the settings collection has its unique index on `key`.
 * It never deletes, renames or edits existing attendance data.
 *
 * DRY RUN is the default: it connects, counts and prints what WOULD change, and writes nothing.
 *
 *   node src/migrations/ops_phase0.js            # dry run
 *   node src/migrations/ops_phase0.js --apply    # really do it
 *
 * Always point MONGODB_URI at a copy of the data the first time, not the live database.
 */
require('dotenv').config();

const NEW_USER_FIELDS = ['jiraAccountId', 'githubUsername', 'callsAgentId'];

/** Host and database name only. Never prints the username or password. */
const describeTarget = (uri) => {
  try {
    const m = String(uri).match(/^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)\/?([^?]*)/);
    if (!m) return { host: 'unknown', db: 'unknown' };
    return { host: m[1].split(',')[0], db: m[2] || '(default)' };
  } catch (e) {
    return { host: 'unknown', db: 'unknown' };
  }
};

/**
 * Core logic with injected dependencies, so it can be tested without a database.
 * @param {{ apply: boolean, users: object, settings: object, log: Function }} deps
 *   users:    { countMissing(field) -> number, backfill(field) -> number }
 *   settings: { missingKeys() -> string[], seed() -> string[], ensureIndexes() -> Promise }
 */
const runPhase0 = async ({ apply, users, settings, log = () => {} }) => {
  const report = { applied: !!apply, userFields: {}, settingsToAdd: [], settingsAdded: [] };

  for (const field of NEW_USER_FIELDS) {
    const missing = await users.countMissing(field);
    report.userFields[field] = missing;
    log(`users missing ${field}: ${missing}`);
    if (apply && missing > 0) await users.backfill(field);
  }

  report.settingsToAdd = await settings.missingKeys();
  log(`settings to add: ${report.settingsToAdd.length}`);
  if (apply) {
    report.settingsAdded = await settings.seed();
    await settings.ensureIndexes();
  }
  return report;
};

const buildMongoDeps = () => {
  const User = require('../models/User');
  const Setting = require('../models/Setting');
  const { DEFINITIONS } = require('../config/opsDefaults');
  const settingsService = require('../services/opsSettings.service');
  const missingFilter = (field) => ({ $or: [{ [field]: { $exists: false } }] });

  return {
    users: {
      countMissing: (field) => User.countDocuments(missingFilter(field)),
      backfill: async (field) => (await User.updateMany(missingFilter(field), { $set: { [field]: null } })).modifiedCount,
    },
    settings: {
      missingKeys: async () => {
        const have = new Set((await Setting.find({}, { key: 1 }).lean()).map((r) => r.key));
        return DEFINITIONS.map((d) => d.key).filter((k) => !have.has(k));
      },
      seed: () => settingsService.seedDefaults(),
      ensureIndexes: () => Setting.createIndexes(),
    },
  };
};

const main = async () => {
  const apply = process.argv.includes('--apply');
  const mongoose = require('mongoose');

  if (!process.env.MONGODB_URI) {
    console.error('MONGODB_URI is not set.');
    process.exit(1);
  }
  const target = describeTarget(process.env.MONGODB_URI);
  console.log(`Target: host=${target.host} database=${target.db}`);
  console.log(apply ? 'Mode: APPLY (writes changes)' : 'Mode: DRY RUN (no changes written). Add --apply to write.');

  await mongoose.connect(process.env.MONGODB_URI);
  try {
    const report = await runPhase0({ apply, ...buildMongoDeps(), log: (m) => console.log(' -', m) });
    console.log(JSON.stringify(report, null, 2));
    if (!apply) console.log('\nDry run finished. Nothing was changed.');
  } finally {
    await mongoose.disconnect();
  }
};

if (require.main === module) {
  main().catch((err) => {
    console.error('Migration failed:', err.message);
    process.exit(1);
  });
}

module.exports = { runPhase0, describeTarget, NEW_USER_FIELDS };
