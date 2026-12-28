/**
 * Database for integration tests: a temporary in-memory MongoDB replica set (transactions work),
 * started once per run by globalSetup.js. Every test file gets its own database in it.
 */
const crypto = require('crypto');
const mongoose = require('mongoose');

let uri = null;

/** Connects Mongoose to a fresh, empty database. @returns {Promise<string>} connection URI */
const startReplSet = async () => {
  if (!uri) {
    const url = new URL(process.env.TEST_REPL_SET_URI);
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) throw new Error('Tests only run against the temporary local MongoDB.');
    url.pathname = `/test_${crypto.randomBytes(6).toString('hex')}`;
    uri = url.toString();
  }
  // MongoDB driver 7 loads `os` with a dynamic import(), which Jest's sandbox refuses; it then sends an
  // empty hello and the server closes the connection. Handing it `os` directly avoids the import.
  if (mongoose.connection.readyState === 0) await mongoose.connect(uri, { runtimeAdapters: { os: require('os') } });
  // Build the indexes first, so uniqueness rules apply from the first test on.
  await Promise.all(Object.values(mongoose.models).map((m) => m.init().catch(() => {})));
  return uri;
};

/** Deletes this file's database and disconnects. */
const stopReplSet = async () => {
  if (uri) {
    await mongoose.connection.dropDatabase().catch(() => {});
    await mongoose.disconnect();
  }
  uri = null;
};

/**
 * Clears all documents from all collections between test cases. It doesn't ask Mongoose whether it is
 * connected: that answer depends on the clock, which helpers/clock.js moves.
 */
const clearDatabase = async () => {
  if (uri) {
    const collections = mongoose.connection.collections;
    for (const key in collections) {
      await collections[key].deleteMany({});
    }
  }
};

module.exports = { startReplSet, stopReplSet, clearDatabase };
