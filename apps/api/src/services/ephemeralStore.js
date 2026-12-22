const EphemeralToken = require('../models/EphemeralToken');

const live = (key) => ({ _id: String(key), expiresAt: { $gt: new Date() } });

/** Saves a value, replacing any earlier one with the same key. */
const put = async (key, data, ttlMs) => {
  await EphemeralToken.updateOne(
    { _id: String(key) },
    { $set: { data, expiresAt: new Date(Date.now() + ttlMs) } },
    { upsert: true }
  );
};

/** Reads a value without using it up. Returns null when missing or expired. */
const peek = async (key) => (await EphemeralToken.findOne(live(key)).lean())?.data ?? null;

/** Reads and removes a value in one atomic step, so only one of two parallel callers gets it. */
const take = async (key) => (await EphemeralToken.findOneAndDelete(live(key)).lean())?.data ?? null;

const drop = async (key) => {
  await EphemeralToken.deleteOne({ _id: String(key) });
};

/** Marks a one-time code as used. Returns false if it was used before, even by a parallel request. */
const useOnce = async (key, ttlMs) => {
  try {
    await EphemeralToken.create({ _id: String(key), expiresAt: new Date(Date.now() + ttlMs) });
    return true;
  } catch (err) {
    if (err.code === 11000) return false;
    throw err;
  }
};

module.exports = { put, peek, take, drop, useOnce };
