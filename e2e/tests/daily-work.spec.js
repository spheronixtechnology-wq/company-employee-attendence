const { test, expect } = require('@playwright/test');
const { URLS, login, as } = require('../helpers');

test('an employee submits the daily log', async ({ page }) => {
  await login(page, 'employee', 'employee@test.local');
  await page.goto(`${URLS.employee}/daily-log`);
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'work.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') });
  await page.locator('#submit-daily-log-btn').click();
  await expect(page.getByText('Daily log document submitted successfully')).toBeVisible();
});

// One story across two people: plan, EOD, then the team lead approves one task and sends one back.
test('daily plan, EOD report and team lead review', async ({ browser }) => {
  const tasks = [['HTML lesson', 'content', 'CNT-11'], ['CSS lesson', 'content', 'CNT-12'], ['Team meeting', 'other', '']];

  await as(browser, 'employee', 'employee@test.local', async (page) => {
    await page.goto(`${URLS.employee}/my-day`);
    for (const [i, [title, type, key]] of tasks.entries()) {
      await page.getByPlaceholder(`Task ${i + 1}: what will you finish?`).fill(title);
      await page.getByLabel('Type').nth(i).selectOption(type);
      if (key) {
        await page.getByLabel('Source').nth(i).selectOption('jira');
        await page.getByPlaceholder('Ticket, e.g. SPX-12').nth(i).fill(key);
      }
    }
    await page.getByRole('button', { name: 'Submit plan' }).click();
    await expect(page.getByRole('heading', { name: 'Work log' })).toBeVisible();

    for (const [title] of tasks) await page.getByRole('group', { name: `Status of ${title}` }).getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Submit EOD report' }).click();
    await expect(page.getByRole('heading', { name: 'EOD submitted' })).toBeVisible();
  });

  await as(browser, 'manager', 'manager@test.local', async (page) => {
    await page.goto(`${URLS.manager}/ops/inbox`);
    await page.getByRole('tab', { name: /Approvals/ }).click();
    const card = (title) => page.locator('.card', { hasText: title });

    await card('HTML lesson').getByRole('button', { name: 'Approve work' }).click();
    await expect(card('HTML lesson')).toHaveCount(0);

    await card('CSS lesson').getByPlaceholder(/What needs rework/).fill('Add two more examples');
    await card('CSS lesson').getByRole('button', { name: 'Ask for rework' }).click();
    await expect(card('CSS lesson')).toHaveCount(0);
  });

  await as(browser, 'employee', 'employee@test.local', async (page) => {
    await page.goto(`${URLS.employee}/my-day`);
    await expect(page.getByText('Add two more examples').first()).toBeVisible();
  });
});
