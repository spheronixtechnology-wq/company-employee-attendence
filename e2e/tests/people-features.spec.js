const { test, expect } = require('@playwright/test');
const { URLS, as } = require('../helpers');

// Announcements, work from home and HR analytics (phase 5 of the master plan).

test('an announcement reaches the employee, who confirms it, and the admin sees who did', async ({ browser }) => {
  await as(browser, 'admin', 'admin@test.local', async (page) => {
    await page.goto(`${URLS.admin}/announcements`);
    await page.getByLabel('Title').fill('Travel policy');
    await page.getByLabel('Text').fill('Please book trips a week ahead.');
    await page.getByText('People must press').click();
    await page.getByRole('button', { name: 'Publish' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Publish' }).click();
    await expect(page.getByText(/Published for \d+ people/)).toBeVisible();
  });
  await as(browser, 'employee', 'employee2@test.local', async (page) => {
    await page.getByRole('link', { name: 'Please read and confirm: Travel policy' }).click();
    await page.getByRole('button', { name: /Travel policy/ }).click();
    await expect(page.getByText('Please book trips a week ahead.')).toBeVisible();
    await page.getByRole('button', { name: 'I have read this and agree' }).click();
    await expect(page.getByText(/You confirmed it on/)).toBeVisible();
    await page.goto(`${URLS.employee}/dashboard`);
    await expect(page.getByRole('link', { name: /Travel policy/ })).toHaveCount(0);
  });
  await as(browser, 'admin', 'admin@test.local', async (page) => {
    await page.goto(`${URLS.admin}/announcements`);
    await page.getByRole('button', { name: /^1 of \d+ confirmed/ }).click();
    await expect(page.getByRole('listitem').filter({ hasText: 'Second Employee' }).getByText(/^Confirmed/).first()).toBeVisible();
    await page.goto(`${URLS.admin}/analytics`);
    await expect(page.getByRole('heading', { name: 'HR analytics' })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Second Employee' })).toBeVisible();
  });
});

// New Employee, because the check-in test has checked Second Employee in at the office already.
test('work from home: ask, approve, check in without the office, daily log, check out', async ({ browser }) => {
  test.skip([0, 6].includes(new Date(Date.now() + 330 * 60000).getUTCDay()), 'On a weekend there is nothing to ask for');
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  await as(browser, 'employee', 'new.employee@test.local', async (page) => {
    await page.goto(`${URLS.employee}/remote-work`);
    await page.getByLabel('First day').fill(today);
    await page.getByLabel('Reason').fill('Plumber at home');
    await page.getByRole('button', { name: 'Send to my manager' }).click();
    await expect(page.getByText('Your request was sent to your manager.')).toBeVisible();
    await page.goto(`${URLS.employee}/dashboard`);
    await expect(page.getByText('You work from home today')).toHaveCount(0); // not approved yet
  });
  await as(browser, 'manager', 'manager@test.local', async (page) => {
    await page.goto(`${URLS.manager}/approvals`);
    await page.getByRole('listitem').filter({ hasText: 'Plumber at home' }).getByRole('button', { name: 'Approve' }).click();
    await expect(page.getByText('1 request approved.')).toBeVisible();
  });
  await as(browser, 'employee', 'new.employee@test.local', async (page) => {
    const box = page.getByRole('region', { name: 'Working elsewhere today' });
    await box.getByRole('button', { name: 'Check in' }).click();
    await expect(box.getByText('You are checked in.')).toBeVisible();
    await box.getByRole('button', { name: 'Check out' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Check out' }).click();
    await expect(page.getByText(/Log sheet is mandatory/)).toBeVisible();

    await page.goto(`${URLS.employee}/daily-log`);
    await page.locator('input[type="file"]').first().setInputFiles({ name: 'work.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') });
    await page.locator('#submit-daily-log-btn').click();
    await expect(page.getByText('Daily log document submitted successfully')).toBeVisible();
    await page.goto(`${URLS.employee}/dashboard`);
    await box.getByRole('button', { name: 'Check out' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Check out' }).click();
    await expect(box.getByText('You are checked out.')).toBeVisible();
  });
});
