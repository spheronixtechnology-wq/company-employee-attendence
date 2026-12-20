const { test, expect } = require('@playwright/test');
const { login } = require('../helpers');

const OFFICE = { latitude: 12.9716, longitude: 77.5946, accuracy: 10 };
const FAR_AWAY = { latitude: 13.2, longitude: 77.9, accuracy: 10 };

test('check-in is refused away from the office and accepted at the office', async ({ browser }) => {
  const context = await browser.newContext({ geolocation: FAR_AWAY, permissions: ['geolocation'] });
  const page = await context.newPage();
  await login(page, 'employee', 'employee2@test.local');

  const tryCheckIn = async () => {
    await page.locator('#switch-wifi-btn').click();
    const response = page.waitForResponse((r) => r.url().includes('/employee/attendance/check-in'));
    await page.locator('#check-in-btn').click();
    return response;
  };

  const refused = await tryCheckIn();
  expect(refused.status()).toBe(400);
  expect((await refused.json()).message).toContain('Outside Office Location');

  await context.setGeolocation(OFFICE);
  await page.reload();
  expect((await tryCheckIn()).status()).toBe(200);
  await expect(page.getByText('Attendance Marked Successfully')).toBeVisible();
  await context.close();
});
