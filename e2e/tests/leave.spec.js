const { test, expect } = require('@playwright/test');
const { URLS, as } = require('../helpers');

// Today, because a later date could fall in next year, which has its own leave balance.
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

test('an employee asks for leave and the manager approves it', async ({ browser }) => {
  await as(browser, 'employee', 'employee@test.local', async (page) => {
    await page.goto(`${URLS.employee}/leave`);
    await page.locator('#apply-leave-btn').click();
    await page.locator('select[name="leaveTypeId"]').selectOption({ label: 'Casual Leave (CL)' });
    await page.locator('input[name="startDate"]').fill(today);
    await page.locator('input[name="endDate"]').fill(today);
    await page.locator('textarea[name="reason"]').fill('Family function');
    await page.locator('#submit-leave-request-btn').click();
    await expect(page.getByText('Leave request submitted successfully!')).toBeVisible();
  });

  await as(browser, 'manager', 'manager@test.local', async (page) => {
    await page.goto(`${URLS.manager}/team/leave-requests`);
    await expect(page.getByText('Family function')).toBeVisible();
    await page.locator('[id^="mgr-approve-"]').first().click();
    await expect(page.getByText('Leave request approved')).toBeVisible();
  });

  await as(browser, 'employee', 'employee@test.local', async (page) => {
    await page.goto(`${URLS.employee}/leave`);
    await expect(page.getByText('approved', { exact: true })).toBeVisible();
  });
});
