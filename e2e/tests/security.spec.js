const { test, expect } = require('@playwright/test');
const { URLS, PASSWORD, submitLogin, freshCode, login, as } = require('../helpers');

test('a new admin sets up two-step login, chooses a password, and can use a recovery code', async ({ page, browser }) => {
  const email = 'new.admin@test.local';
  const newPassword = 'MyOwnPass2026';
  await submitLogin(page, 'admin', email);

  // The password alone is not enough
  await expect(page.getByRole('heading', { name: 'Set up two-step login' })).toBeVisible();
  await expect(page.getByAltText('QR code for your authenticator app')).toBeVisible();
  await page.getByText('Type this key instead').click();
  const secret = (await page.locator('details p').innerText()).replace(/\s/g, '');
  await page.getByLabel('6-digit code').fill(await freshCode(email, secret));
  await page.getByRole('button', { name: 'Finish setup' }).click();

  // Recovery codes must be confirmed before going on
  await expect(page.getByRole('heading', { name: 'Save your recovery codes' })).toBeVisible();
  const codes = await page.locator('ul li').allInnerTexts();
  expect(codes).toHaveLength(10);
  await expect(page.getByRole('button', { name: 'Continue' })).toBeDisabled();
  await page.getByLabel(/I have saved these codes/).check();
  await page.getByRole('button', { name: 'Continue' }).click();

  // A temporary password has to be replaced
  await expect(page.getByRole('heading', { name: 'Choose your password' })).toBeVisible();
  await page.getByLabel('Current password').fill(PASSWORD);
  await page.getByLabel('New password', { exact: true }).fill('short1');
  await expect(page.getByText('Use at least 8 characters.')).toBeVisible();
  await page.getByLabel('New password', { exact: true }).fill(newPassword);
  await page.getByLabel('New password again').fill(newPassword);
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.locator('#nav-permissions')).toBeAttached();

  // Phone lost: a recovery code works once
  const recover = async (expected) => {
    const context = await browser.newContext();
    const other = await context.newPage();
    await submitLogin(other, 'admin', email, newPassword);
    await other.getByRole('button', { name: 'Lost your phone?' }).click();
    await other.getByLabel('Recovery code').fill(codes[0]);
    await other.getByRole('button', { name: 'Sign in' }).click();
    await expected(other);
    await context.close();
  };
  await recover((p) => expect(p).toHaveURL(/\/dashboard/));
  await recover((p) => expect(p.getByRole('alert')).toContainText('already used recovery code'));
});

test('a manager can change company settings only after an admin allows it', async ({ browser }) => {
  const setPermission = (on) =>
    as(browser, 'admin', 'admin@test.local', async (page) => {
      await page.goto(`${URLS.admin}/manager-permissions`);
      const toggle = page.getByRole('switch', { name: /Edit check-in settings/ }).first();
      await expect(toggle).toHaveAttribute('aria-checked', String(!on));
      const saved = page.waitForResponse((r) => r.request().method() === 'PATCH' && r.url().includes('manager-permissions'));
      await toggle.click();
      expect((await saved).status()).toBe(200);
    });
  const look = (allowed) =>
    as(browser, 'manager', 'manager@test.local', async (page) => {
      await page.goto(`${URLS.manager}/attendance-method`);
      const change = page.locator('#switch-to-wifi_ip');
      await expect(change).toBeVisible();
      if (allowed) await expect(change).toBeEnabled();
      else await expect(change).toBeDisabled();
      await expect(page.getByRole('note')).toHaveCount(allowed ? 0 : 1);
    });
  await look(false);
  await setPermission(true);
  await look(true);
  await setPermission(false);
});

test('an admin chooses which backup check-in methods are allowed', async ({ page }) => {
  await login(page, 'admin', 'admin@test.local');
  await page.goto(`${URLS.admin}/attendance-method`);
  const biometric = page.getByRole('checkbox', { name: /Biometric/ });
  await expect(biometric).toBeChecked();
  for (const on of [false, true]) {
    const saved = page.waitForResponse((r) => r.url().includes('/attendance-method/switch'));
    await biometric.click();
    expect((await saved).status()).toBe(200);
    await expect(biometric).toBeChecked({ checked: on });
  }
});
