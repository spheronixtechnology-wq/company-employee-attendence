const path = require('path');
const mongoose = require('mongoose');

const loadEnv = () => require('dotenv').config({ path: path.resolve(__dirname, '../../../.env'), quiet: true }); // from any folder

const readArgs = (argv = process.argv.slice(2)) =>
  Object.fromEntries(
    argv.map((arg) => {
      const [, key, value] = /^--([^=]+)(?:=(.*))?$/.exec(arg) || [];
      return key ? [key, value === undefined ? true : value] : [arg, true];
    })
  );

/**
 * Connects a maintenance script to MONGODB_URI and says which database that is.
 * A script that writes must also be started with --confirm-db=<database name>, typed by a person,
 * so a forgotten environment variable can never aim it at the live database by accident.
 * testOnly: also refuse unless the database name says it is not the live one.
 */
const connectToTarget = async ({ args, writes, testOnly = false }) => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not set.');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false }); // a look must not change anything
  const { name, host } = mongoose.connection;
  console.log(`Database: "${name}" on ${host}`);
  if (writes && args['confirm-db'] !== name) {
    await mongoose.disconnect();
    throw new Error(`Nothing was changed. This command writes data. If "${name}" is the right database, add --confirm-db=${name}`);
  }
  if (testOnly && !/test|demo|dev|staging|local/i.test(name)) {
    await mongoose.disconnect();
    throw new Error(`Nothing was changed. This command adds sample data, and "${name}" does not look like a test database.`);
  }
  return name;
};

/** Runs a script's main function, prints a failure without connection details and closes the connection. */
const runScript = async (main) => {
  loadEnv();
  try {
    await main(readArgs());
  } catch (err) {
    console.error(`Stopped: ${String(err.message).replace(/mongodb(\+srv)?:\/\/\S+/g, 'mongodb://[hidden]')}`);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect().catch(() => {});
  }
};

module.exports = { loadEnv, readArgs, connectToTarget, runScript };
