const { expect } = require('@playwright/test');
const { generateTOTP } = require('../apps/api/src/utils/mfaUtils');

const PORTS = { api: 5100, admin: 3100, manager: 3101, employee: 3102 };
const URLS = {
  admin: `http://localhost:${PORTS.admin}`,
  manager: `http://localhost:${PORTS.manager}`,
  employee: `https://localhost:${PORTS.employee}`,
};
const PASSWORD = 'Test@1234'; // sample accounts from apps/api/scripts/local_test_server.js
const MFA_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

const submitLogin = async (page, app, email, password = PASSWORD) => {
  await page.goto(`${URLS[app]}/login`);
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
};

const login = async (page, app, email) => {
  await submitLogin(page, app, email);
  if (app === 'manager') {
    await page.getByPlaceholder('000000').fill(generateTOTP(MFA_SECRET));
    await page.locator('button[type="submit"]').click();
  }
  await expect(page).toHaveURL(/\/dashboard/);
};

/** Runs fn in its own browser session, so two people can take turns in one test. */
const as = async (browser, app, email, fn) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await login(page, app, email);
  await fn(page);
  await context.close();
};

module.exports = { PORTS, URLS, MFA_SECRET, submitLogin, login, as };
