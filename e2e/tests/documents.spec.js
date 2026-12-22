const { test, expect } = require('@playwright/test');
const ExcelJS = require('../../apps/api/node_modules/exceljs');
const JSZip = require('../../apps/api/node_modules/jszip');
const { URLS, login } = require('../helpers');

const excel = async () => {
  const book = new ExcelJS.Workbook();
  book.addWorksheet('Hours').addRows([['Task', 'Done on'], ['Login page', new Date(Date.UTC(2026, 11, 21))]]);
  book.addWorksheet('Notes').addRow(['Second sheet']);
  return Buffer.from(await book.xlsx.writeBuffer());
};

/** A Word file with a link that would run a script in the manager's session. */
const wordWithScript = async () => {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/_rels/document.xml.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="javascript:void(window.top.name=\'stolen\')" TargetMode="External"/></Relationships>');
  zip.file('word/document.xml', '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body><w:p><w:r><w:t>Work done today</w:t></w:r></w:p><w:p><w:hyperlink r:id="r2"><w:r><w:t>Open report</w:t></w:r></w:hyperlink></w:p></w:body></w:document>');
  return zip.generateAsync({ type: 'nodebuffer' });
};

/** The document preview reads files that employees uploaded. The files here come from the test, not from storage. */
const openPreview = async (page, documentName, buffer) => {
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const log = { _id: 'log1', logDate: date, date, submittedAt: new Date().toISOString(), status: 'submitted', taskTitle: 'Report', documentName, userId: { _id: 'u1', name: 'Asha Rao', employeeId: 'E1' } };
  await page.route('**/api/manager/team/daily-logs?*', (r) => r.fulfill({ json: { success: true, data: { logs: [log], totalTeamMembers: 1, teamMembers: [log.userId] } } }));
  await page.route('**/api/manager/team/daily-log/log1/document', (r) => r.fulfill({ json: { success: true, data: { documentUrl: `data:application/octet-stream;base64,${buffer.toString('base64')}` } } }));
  await page.goto(`${URLS.manager}/team/daily-logs`);
  await page.getByRole('button', { name: 'View Report' }).click();
  await page.locator('#preview-document-btn').click();
};

test('a manager reads uploaded Excel, CSV and Word files, and scripts in them cannot run', async ({ page }) => {
  await login(page, 'manager', 'manager@test.local');

  await openPreview(page, 'hours.xlsx', await excel());
  await expect(page.getByRole('cell', { name: 'Login page' })).toBeVisible();
  await expect(page.getByRole('cell', { name: '2026-12-21', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Notes' }).click();
  await expect(page.getByRole('cell', { name: 'Second sheet' })).toBeVisible();

  await openPreview(page, 'hours.csv', Buffer.from('Task,Note\n"Login, page","He said ""ok"""'));
  await expect(page.getByRole('cell', { name: 'He said "ok"' })).toBeVisible();

  await openPreview(page, 'old.xls', Buffer.from('x'));
  await expect(page.getByText('Old Excel files (.xls) cannot be shown here')).toBeVisible();

  await openPreview(page, 'report.docx', await wordWithScript());
  const document = page.frameLocator('iframe[title="Document"]');
  await expect(document.getByText('Work done today')).toBeVisible();
  await document.getByText('Open report').click();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.name)).not.toBe('stolen');
});
