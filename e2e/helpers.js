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

// A code signs a person in only once, so each login here needs a code nobody used yet. The server accepts
// the previous, current and next one; when all three are used, wait for the next half minute.
const usedCodes = new Set();
const freshCode = async (email, secret = MFA_SECRET) => {
  for (;;) {
    const now = Date.now();
    for (const at of [now - 30000, now, now + 30000]) {
      const key = `${email}:${Math.floor(at / 30000)}`;
      if (!usedCodes.has(key)) {
        usedCodes.add(key);
        return generateTOTP(secret, 30, at);
      }
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
};

const login = async (page, app, email) => {
  await submitLogin(page, app, email);
  if (app !== 'employee') {
    await page.getByPlaceholder('000000').fill(await freshCode(email));
    await page.locator('button[type="submit"]').click();
  }
  await expect(page).toHaveURL(/\/dashboard/);
  // The first time, employees and managers see the privacy notice before anything else.
  const read = page.getByRole('button', { name: 'I have read this' });
  await expect(read.or(page.locator('header, nav').filter({ visible: true }).first()).first()).toBeVisible();
  if (await read.isVisible()) await read.click();
};

/** Runs fn in its own browser session, so two people can take turns in one test. */
const as = async (browser, app, email, fn) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await login(page, app, email);
  await fn(page);
  await context.close();
};

module.exports = { PORTS, URLS, PASSWORD, MFA_SECRET, submitLogin, freshCode, login, as };
