// Adds five sample employees to a test database:
//   SEED_TEST_PASSWORD='...' node src/scripts/seedUsers.js --confirm-db=<database name>
const { runSeed } = require('./lib/testPeople');

runSeed(
  ['Engineering', 'Design', 'Marketing', 'Sales', 'HR'].map((department, i) => ({
    name: `Test Employee ${i + 1}`,
    email: `employee${i + 1}@spheronixtechnology.in`,
    role: 'employee',
    department,
  }))
);
