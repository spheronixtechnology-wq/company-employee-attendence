// The servers (Render, AWS) run on UTC while the company works in India time. Tests use UTC too,
// so a date that is only right on an Indian computer fails here instead of in production.
process.env.TZ = 'UTC';

module.exports = {
  testEnvironment: 'node',
  globalSetup: '<rootDir>/tests/helpers/globalSetup.js',
  globalTeardown: '<rootDir>/tests/helpers/globalTeardown.js',
  setupFiles: ['<rootDir>/tests/setupEnv.js'],
  testTimeout: 30000,
  verbose: true,
};
