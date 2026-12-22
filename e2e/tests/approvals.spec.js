const { test, expect } = require('@playwright/test');
const { URLS, submitLogin, as } = require('../helpers');

const day = (offset) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + offset * 86400000));

test('a manager decides several requests from one list', async ({ browser }) => {
  // Yesterday and the day before: requests for a day that was missed.
  await as(browser, 'employee', 'employee@test.local', async (page) => {
    await page.goto(`${URLS.employee}/manual-attendance`);
    for (const [date, reason] of [[day(-1), 'Phone was broken'], [day(-2), 'Client visit']]) {
      await page.locator('input[type="date"]').fill(date);
      await page.locator('textarea').fill(reason);
      await page.locator('button[type="submit"]').click();
      await expect(page.getByText('submitted successfully')).toBeVisible();
    }
  });

  await as(browser, 'manager', 'manager@test.local', async (page) => {
    await page.goto(`${URLS.manager}/approvals`);
    const row = (text) => page.getByRole('listitem').filter({ hasText: text });
    await row('Client visit').getByRole('button', { name: /^Reject/ }).click();
    await page.getByLabel(/Why do you reject/).fill('No client visit was planned');
    await page.getByRole('button', { name: 'Reject 1' }).click();
    await expect(page.getByText('1 request rejected.')).toBeVisible();
    await expect(row('Client visit')).toHaveCount(0);

    await row('Phone was broken').getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(page.getByText('1 request approved.')).toBeVisible();
    await expect(row('Phone was broken')).toHaveCount(0);
  });
});

test('an employee reads the notice, asks HR something and gets an answer', async ({ browser }) => {
  await as(browser, 'employee', 'employee2@test.local', async (page) => {
    await page.reload();
    await expect(page.getByRole('button', { name: 'I have read this' })).toHaveCount(0); // asked once only
    await page.goto(`${URLS.employee}/privacy`);
    await page.getByLabel('Details').fill('My phone number is wrong');
    await page.getByRole('button', { name: 'Send to HR' }).click();
    await expect(page.getByText('Your request was sent to HR.')).toBeVisible();
    const file = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download my data' }).click();
    expect((await file).suggestedFilename()).toBe('my-attendance-data.json');
  });

  await as(browser, 'admin', 'admin@test.local', async (page) => {
    await page.goto(`${URLS.admin}/privacy`);
    await expect(page.getByText('My phone number is wrong')).toBeVisible();
    await page.getByLabel(/Remove positions/).fill('90');
    await page.getByLabel('Your answer').fill('Corrected');
    await page.getByRole('button', { name: 'Mark as done' }).click();
    await expect(page.getByText('Answer sent.')).toBeVisible();
    await expect(page.getByText('None right now.')).toBeVisible();
    await expect(page.getByLabel(/Remove positions/)).toHaveValue('90'); // answering keeps what is not saved yet

    // Removing positions asks first, and nothing is saved when the answer is no.
    await page.getByRole('button', { name: 'Save' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    await page.reload();
    await expect(page.getByLabel(/Remove positions/)).toHaveValue('');
  });
});

test('the notice comes before the page that asks for a location', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await submitLogin(page, 'employee', 'new.employee@test.local');
  await expect(page.getByRole('button', { name: 'I have read this' })).toBeVisible();
  await expect(page.locator('#check-in-btn')).toHaveCount(0);
  await context.close();
});
