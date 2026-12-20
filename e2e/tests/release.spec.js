const { test, expect } = require('@playwright/test');
const { URLS, as } = require('../helpers');

// The test server starts with one merged pull request (SPX-40) that has an approval, green CI and a staging deploy.
test('prepare a release, test it, and start the deploy', async ({ browser }) => {
  await as(browser, 'admin', 'admin@test.local', async (page) => {
    await page.goto(`${URLS.admin}/ops/releases`);
    await page.getByRole('button', { name: 'Prepare Ops Portal release' }).click();
    const release = page.getByRole('group', { name: 'Ops Portal release' });
    await expect(release.getByText('SPX-40 has no finished test run.')).toBeVisible();
    await expect(release.getByRole('button', { name: 'Deploy' })).toBeDisabled();
  });

  await as(browser, 'employee', 'employee2@test.local', async (page) => {
    await page.goto(`${URLS.employee}/testing`);
    await page.getByRole('tab', { name: /Test cases/ }).click();
    await page.getByRole('button', { name: 'Add the 40 starter cases' }).click();
    await expect(page.getByRole('tab', { name: 'Test cases (40)' })).toBeVisible();

    const passAll = async () => {
      const checks = page.getByRole('group');
      const total = await checks.count();
      for (let i = 0; i < total; i += 1) {
        await checks.nth(i).getByRole('button', { name: 'Pass' }).click();
        await expect(checks.nth(i).getByText('pass', { exact: true })).toBeVisible();
      }
      await page.getByRole('button', { name: 'Finish run' }).click();
      await expect(page.getByText('Passed', { exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'All runs' }).click();
      return total;
    };

    await page.getByRole('tab', { name: 'Test runs' }).click();
    await page.getByPlaceholder('Ticket, e.g. SPX-12').fill('SPX-40');
    await page.getByPlaceholder(/What to check/).fill('The page opens\nThe button works');
    await page.getByRole('button', { name: 'Start run' }).click();
    await expect(page.getByRole('heading', { name: 'SPX-40' })).toBeVisible();
    expect(await passAll()).toBe(2);

    await page.getByLabel('Kind').selectOption('regression');
    await page.getByRole('button', { name: 'Start run' }).click();
    await expect(page.getByRole('heading', { name: 'Ops Portal regression' })).toBeVisible();
    expect(await passAll()).toBe(28);
  });

  await as(browser, 'admin', 'admin@test.local', async (page) => {
    await page.goto(`${URLS.admin}/ops/releases`);
    const release = page.getByRole('group', { name: 'Ops Portal release' });
    await release.getByRole('button', { name: 'Deploy' }).click();
    await release.getByRole('button', { name: 'Start the release' }).click();
    await expect(release.getByText('Waiting for GitHub')).toBeVisible();

    await page.goto(`${URLS.admin}/ops/delivery`);
    await expect(page.getByRole('row', { name: /CI passes on the first run 100%/ })).toBeVisible();
  });
});
