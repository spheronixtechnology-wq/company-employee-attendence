const fs = require('fs');
const os = require('os');
const path = require('path');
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
// Used codes are kept in a file, because Playwright starts a new process after a failed test.
const USED_CODES = path.join(os.tmpdir(), 'attendance-e2e-used-codes');
const HALF_MINUTE = 30000;
const freshCode = async (email, secret = MFA_SECRET) => {
  for (;;) {
    const now = Date.now();
    const used = fs.existsSync(USED_CODES) ? fs.readFileSync(USED_CODES, 'utf8').split('\n') : [];
    // The previous code stops working at the next half minute, so leave it when that is close.
    const previous = HALF_MINUTE - (now % HALF_MINUTE) > 5000 ? [now - HALF_MINUTE] : [];
    for (const at of [...previous, now, now + HALF_MINUTE]) {
      const key = `${email}:${Math.floor(at / HALF_MINUTE)}`;
      if (!used.includes(key)) {
        fs.appendFileSync(USED_CODES, `${key}\n`);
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
