// Adds one sample employee to a test database:
//   SEED_TEST_PASSWORD='...' node src/scripts/seedEmployee.js --confirm-db=<database name>
const { runSeed } = require('./lib/testPeople');

runSeed([{ name: 'Test Employee', email: 'employee@spheronixtechnology.in', role: 'employee' }]);
