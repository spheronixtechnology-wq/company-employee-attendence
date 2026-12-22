const fs = require('fs');
const { test, expect } = require('@playwright/test');
const { URLS, as } = require('../helpers');

const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

test('leave that waits for approval shows in the team calendar', async ({ browser }) => {
  await as(browser, 'employee', 'employee2@test.local', async (page) => {
    await page.goto(`${URLS.employee}/leave`);
    await page.locator('#apply-leave-btn').click();
    await page.locator('select[name="leaveTypeId"]').selectOption({ label: 'Casual Leave (CL)' });
    await page.locator('input[name="startDate"]').fill(day);
    await page.locator('input[name="endDate"]').fill(day);
    await page.locator('textarea[name="reason"]').fill('At the dentist');
    await page.locator('#submit-leave-request-btn').click();
    await expect(page.getByText('Leave request submitted successfully!')).toBeVisible();
  });
  await as(browser, 'manager', 'manager@test.local', async (page) => {
    await page.goto(`${URLS.manager}/team-calendar`);
    await expect(page.getByRole('row', { name: /Second Employee/ })).toBeVisible();
    await expect(page.getByText('Nobody is on leave today.')).toBeVisible(); // asked for is not away yet
    await expect(page.getByText('At the dentist')).toHaveCount(0);
  });
});

test('HR ticks a step for a new person, and downloads who came late', async ({ browser }) => {
  await as(browser, 'admin', 'admin@test.local', async (page) => {
    await page.goto(`${URLS.admin}/onboarding`);
    const person = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'New Employee' }) });
    await person.getByLabel('ID card given').check();
    await expect(person.getByText(/ID card given · Test Admin/)).toBeVisible();
    await person.getByRole('button', { name: 'Finish' }).click();
    await expect(person).toHaveCount(0);

    await page.goto(`${URLS.admin}/late-arrivals`);
    await expect(page.getByRole('heading', { name: 'Late arrivals' })).toBeVisible();
    const button = page.getByRole('button', { name: 'Download CSV' });
    await expect(button.or(page.getByText('Nobody came late')).first()).toBeVisible();
    await page.waitForTimeout(500);
    if (await button.isEnabled()) {
      const file = page.waitForEvent('download');
      await button.click();
      expect(fs.readFileSync(await (await file).path(), 'utf8')).toContain('Minutes late');
    }
  });
});
