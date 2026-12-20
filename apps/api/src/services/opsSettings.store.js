const Setting = require('../models/Setting');

/**
 * MongoDB-backed store for the Ops settings service.
 * Interface (kept tiny so tests can swap in an in-memory store):
 *   findAll()                       -> [{ key, value, version, updatedBy, updatedAt }]
 *   upsertMany([{ key, value }], userId) -> [{ key, value, version }]   (version incremented)
 *   insertMissing([{ key, value }]) -> [key]   (keys that were newly inserted)
 */
const mongoStore = {
  async findAll() {
    return Setting.find().lean();
  },

  async upsertMany(entries, userId) {
    const rows = [];
    for (const { key, value } of entries) {
      const row = await Setting.findOneAndUpdate(
        { key },
        { $set: { value, updatedBy: userId || null }, $inc: { version: 1 } },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      ).lean();
      rows.push({ key: row.key, value: row.value, version: row.version });
    }
    return rows;
  },

  async insertMissing(entries) {
    const inserted = [];
    for (const { key, value } of entries) {
      const res = await Setting.updateOne({ key }, { $setOnInsert: { key, value, version: 0 } }, { upsert: true });
      if (res.upsertedCount > 0) inserted.push(key);
    }
    return inserted;
  },
};

module.exports = { mongoStore };
