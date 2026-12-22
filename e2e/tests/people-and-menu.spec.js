const { test, expect } = require('@playwright/test');
const { URLS, as } = require('../helpers');

// From the manual test of 22 December 2026 (H1, H2, H5, H6, M1, M6).

test('adding a person takes three steps, and only the last button adds them', async ({ browser }) => {
  await as(browser, 'admin', 'admin@test.local', async (page) => {
    await page.request.post(`${URLS.admin}/api/calendar/shifts`, { headers: { 'x-portal-role': 'admin' }, data: { name: 'Early', startTime: '07:00', endTime: '15:00', workingDays: [1, 2, 3, 4, 5] } });
    await page.goto(`${URLS.admin}/employees`);
    await page.getByRole('button', { name: 'Add User' }).click();
    const window = page.getByRole('dialog', { name: 'Add a person' });
    await window.getByLabel('First name').fill('Kiran');
    await window.getByLabel('Last name').fill('Rao');
    await window.getByLabel('Date of birth').fill('1997-05-06');
    await window.getByLabel('Gender').selectOption('Other');
    await window.getByRole('button', { name: 'Continue' }).click();
    for (const [label, value] of [['Personal email', 'kiran@test.local'], ['Mobile number', '9876543210'], ['Current address', 'Chennai'], ['Emergency contact: name', 'Mala'], ['Emergency contact: number', '9876543211'], ['Emergency contact: relation', 'Mother']]) await window.getByLabel(label).fill(value);
    await window.getByRole('button', { name: 'Continue' }).click();

    // One click is one step: no error about boxes the person has not seen yet, also after going back.
    await expect(window.getByLabel('Department')).toBeVisible();
    await expect(window.getByRole('alert')).toHaveCount(0);
    for (const [label, value] of [['Department', 'Support'], ['Designation', 'Agent'], ['Date of joining', '2026-12-01'], ['Work location', 'Office'], ['Country', 'India']]) await window.getByLabel(label).fill(value);
    await window.getByLabel('Office branch').selectOption({ index: 1 });
    await window.getByLabel('Working hours').selectOption({ label: 'Early, 07:00 to 15:00' });
    await window.getByText('Email an invitation').click();
    await window.getByLabel('Temporary password').fill('Welcome123');
    await window.getByRole('button', { name: 'Back' }).click();
    await window.getByRole('button', { name: 'Continue' }).click();
    await expect(window.getByLabel('Department')).toBeVisible();

    await window.getByRole('button', { name: 'Add person' }).click();
    await expect(page.getByText('Kiran Rao was added.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Kiran Rao' })).toBeVisible();
    const { data } = await (await page.request.get(`${URLS.admin}/api/admin/employees?search=kiran`, { headers: { 'x-portal-role': 'admin' } })).json();
    expect(data.employees[0]).toMatchObject({ name: 'Kiran Rao', teamShift: 'Early (07:00 - 15:00)' });
    expect(data.employees[0].shiftId).toBeTruthy();
  });
});

test('every page is in the menu on a laptop, and logout is in the menu under the name', async ({ browser }) => {
  await as(browser, 'admin', 'admin@test.local', async (page) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    const bar = page.getByRole('navigation', { name: 'Main' });
    for (const name of ['Dashboard', 'Approvals']) await expect(bar.getByRole('link', { name })).toBeInViewport();
    for (const name of ['People', 'Attendance', 'Leave', 'Daily work', 'Settings']) {
      await bar.getByRole('button', { name }).click();
      const links = bar.locator('[id^="menu-"][id$="-list"]:visible').getByRole('link');
      expect(await links.count()).toBeGreaterThan(2);
      await expect(links.last()).toBeInViewport();
    }
    await page.keyboard.press('Escape');
    await expect(bar.getByRole('link', { name: 'Privacy' })).toBeHidden();
    await page.locator('#profile-menu').click();
    await page.getByRole('button', { name: 'Log out' }).click();
    await expect(page).toHaveURL(/login/);
  });
});

test('an employee reads why leave was rejected, and can take a request back', async ({ browser }) => {
  let days;
  await as(browser, 'employee', 'employee2@test.local', async (page) => {
    const headers = { 'x-portal-role': 'employee' };
    const { data } = await (await page.request.get(`${URLS.employee}/api/employee/leave/types`, { headers })).json();
    const next = async (from) => {
      for (let i = from; ; i += 1) {
        const day = new Date(Date.now() + i * 86400000).toISOString().slice(0, 10);
        const res = await (await page.request.get(`${URLS.employee}/api/employee/leave/days?startDate=${day}&endDate=${day}`, { headers })).json();
        if (res.data.days === 1) return [day, i];
      }
    };
    const [first, i] = await next(1);
    const [second] = await next(i + 1);
    days = [first, second];
    for (const [n, day] of days.entries()) {
      const res = await page.request.post(`${URLS.employee}/api/employee/leave/apply`, { headers, data: { leaveTypeId: data.leaveTypes[0]._id, startDate: day, endDate: day, reason: n ? 'Second trip' : 'First trip' } });
      expect(res.ok()).toBeTruthy();
    }
    await page.goto(`${URLS.employee}/leave`);
    const row = page.locator('div').filter({ hasText: /^Casual Leave.*Second trip/ }).last();
    await row.getByRole('button', { name: 'Cancel request' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel request' }).click();
    await expect(page.getByText('Your leave request was cancelled.')).toBeVisible();
  });
  await as(browser, 'manager', 'manager@test.local', async (page) => {
    await page.goto(`${URLS.manager}/approvals`);
    await expect(page.getByText('Second trip')).toHaveCount(0);
    await page.getByRole('listitem').filter({ hasText: 'First trip' }).getByRole('button', { name: 'Reject' }).click();
    await page.getByLabel(/Why do you reject/).fill('Please take January');
    await page.getByRole('button', { name: 'Reject 1' }).click();
    await expect(page.getByText('1 request rejected.')).toBeVisible();
  });
  await as(browser, 'employee', 'employee2@test.local', async (page) => {
    await page.goto(`${URLS.employee}/leave`);
    await expect(page.getByText('Why it was rejected: Please take January')).toBeVisible();
  });
});
