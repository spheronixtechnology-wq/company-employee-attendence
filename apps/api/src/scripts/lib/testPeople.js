const User = require('../../models/User');
const { connectToTarget, runScript } = require('./targetDb');

/**
 * Adds sample accounts to a test database. The password comes from SEED_TEST_PASSWORD, because one
 * written here would be known to everyone who can read the code. Existing accounts are left alone.
 */
const addTestPeople = async (people, password) => {
  if (!password || password.length < 8) throw new Error('Set SEED_TEST_PASSWORD (8 characters or more) for the sample accounts.');
  for (const person of people) {
    if (await User.exists({ email: person.email })) {
      console.log(`Already there, not changed: ${person.email}`);
      continue;
    }
    await User.create({ ...person, passwordHash: password, isActive: true });
    console.log(`Added: ${person.email}`);
  }
};

const runSeed = (people) =>
  runScript(async (args) => {
    await connectToTarget({ args, writes: true, testOnly: true });
    await addTestPeople(people, process.env.SEED_TEST_PASSWORD);
  });

module.exports = { addTestPeople, runSeed };
