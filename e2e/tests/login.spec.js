const { test, expect } = require('@playwright/test');
const { URLS, submitLogin, login } = require('../helpers');

for (const app of ['admin', 'manager', 'employee']) {
  test(`${app} can log in`, async ({ page }) => {
    await login(page, app, `${app}@test.local`);
  });
}

test('a wrong password is refused', async ({ page }) => {
  await submitLogin(page, 'employee', 'employee@test.local', 'Wrong@1234');
  await expect(page.getByText('Invalid email or password')).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
});

test('an employee account cannot use the admin portal', async ({ page }) => {
  await submitLogin(page, 'admin', 'employee@test.local');
  await expect(page).toHaveURL(/\/login/);
  await page.goto(`${URLS.admin}/employees`);
  await expect(page).toHaveURL(/\/login/);
});
