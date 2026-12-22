const { test, expect } = require('@playwright/test');
const { URLS, as } = require('../helpers');

// The last working day up to today: a later date could fall in next year, which has its own leave
// balance, and a weekend or holiday needs no leave.
const lastWorkingDay = async (page) => {
  for (let back = 0; back < 7; back += 1) {
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() - back * 86400000));
    const res = await page.request.get(`${URLS.employee}/api/employee/leave/days?startDate=${day}&endDate=${day}`, { headers: { 'x-portal-role': 'employee' } });
    if ((await res.json()).data.days === 1) return day;
  }
  throw new Error('No working day in the last week');
};

test('an employee asks for leave and the manager approves it', async ({ browser }) => {
  await as(browser, 'employee', 'employee@test.local', async (page) => {
    await page.goto(`${URLS.employee}/leave`);
    const day = await lastWorkingDay(page);
    await page.locator('#apply-leave-btn').click();
    await page.locator('select[name="leaveTypeId"]').selectOption({ label: 'Casual Leave (CL)' });
    await page.locator('input[name="startDate"]').fill(day);
    await page.locator('input[name="endDate"]').fill(day);
    await page.locator('textarea[name="reason"]').fill('Family function');
    await expect(page.getByText('This takes 1 day from your balance.')).toBeVisible();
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
