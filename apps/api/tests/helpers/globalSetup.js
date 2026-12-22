const { MongoMemoryReplSet } = require('mongodb-memory-server');

/**
 * One temporary MongoDB for the whole test run. Each test file uses its own database inside it
 * (see dbMemoryReplSet.js), so files stay independent but don't each wait for a server to start.
 */
module.exports = async () => {
  globalThis.__REPL_SET__ = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    instanceOpts: [{ launchTimeout: 60000 }], // the default 10 s is too short on a busy computer
  });
  process.env.TEST_REPL_SET_URI = globalThis.__REPL_SET__.getUri();
};
