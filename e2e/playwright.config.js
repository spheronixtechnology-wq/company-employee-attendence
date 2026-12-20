const { defineConfig } = require('@playwright/test');
const { PORTS, URLS, MFA_SECRET } = require('./helpers');

// Ports differ from the normal dev ports, so these tests can run beside "npm run dev:*".
// Build the portals first: npm run build:all
const portal = (app, url) => ({
  command: `npx vite preview --port ${PORTS[app]} --strictPort`,
  cwd: `../apps/${app}`,
  env: { VITE_BACKEND_URL: `http://localhost:${PORTS.api}` },
  url,
  ignoreHTTPSErrors: true,
  timeout: 60_000,
});

module.exports = defineConfig({
  testDir: './tests',
  workers: 1, // all tests share one temporary database
  forbidOnly: !!process.env.CI,
  retries: 0, // a flaky test should be seen and fixed, not hidden
  timeout: 120_000, // generous: a small laptop running everything at once is slow
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    browserName: 'chromium',
    channel: process.env.CI ? undefined : 'chrome', // your installed Chrome, so there is nothing to download
    ignoreHTTPSErrors: true,
    timezoneId: 'Asia/Kolkata',
    trace: process.env.CI ? 'retain-on-failure' : 'off',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'node scripts/local_test_server.js',
      cwd: '../apps/api',
      env: {
        PORT: String(PORTS.api),
        TEST_MANAGER_MFA_SECRET: MFA_SECRET,
        FRONTEND_ADMIN_LOCAL_URL: URLS.admin,
        FRONTEND_MANAGER_LOCAL_URL: URLS.manager,
        FRONTEND_EMPLOYEE_LOCAL_URL: URLS.employee,
      },
      url: `http://localhost:${PORTS.api}/health`,
      timeout: 120_000,
    },
    portal('admin', URLS.admin),
    portal('manager', URLS.manager),
    portal('employee', URLS.employee),
  ],
});
