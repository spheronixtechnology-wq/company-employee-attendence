// Adds one sample manager to a test database:
//   SEED_TEST_PASSWORD='...' node src/scripts/seedManager.js --confirm-db=<database name>
const { runSeed } = require('./lib/testPeople');

runSeed([{ name: 'Test Manager', email: 'manager@spheronixtechnology.in', role: 'manager' }]);
