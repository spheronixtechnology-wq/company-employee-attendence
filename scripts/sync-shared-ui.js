#!/usr/bin/env node
/**
 * Copies the shared screens from apps/shared-ui into each website, so a fix is made once.
 * Run: npm run sync:shared-ui   (or npm run sync:ui for this and the Ops screens)
 * With --check it changes nothing and fails if any copy is out of date (used in CI).
 */
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'apps', 'shared-ui');
const EVERYWHERE = ['ForgotPasswordPage.jsx', 'ResetPasswordPage.jsx', 'passwordRule.js', 'ChangePassword.jsx', 'notify.jsx', 'lazyPage.jsx', 'PortalHeader.jsx', 'readableColors.js'];
const TARGETS = {
  employee: [...EVERYWHERE, 'RemoteWorkPage.jsx', 'AnnouncementsPage.jsx', 'PrivacyNotice.jsx', 'PrivacyPage.jsx'],
  manager: [...EVERYWHERE, 'RemoteWorkPage.jsx', 'AnnouncementsPage.jsx', 'AnalyticsPage.jsx', 'PrivacyNotice.jsx', 'PrivacyPage.jsx', 'ApprovalsPage.jsx', 'TeamFilter.jsx', 'TeamCalendarPage.jsx', 'LateReportPage.jsx', 'useApprovalCount.js', 'readSheets.js', 'TwoStepLogin.jsx', 'HolidaysHoursPage.jsx', 'PayrollExportPage.jsx', 'EmployeeCreationModal.jsx'],
  admin: [...EVERYWHERE, 'AnnouncementsAdminPage.jsx', 'AnalyticsPage.jsx', 'PrivacyAdminPage.jsx', 'OnboardingPage.jsx', 'ApprovalsPage.jsx', 'TeamFilter.jsx', 'TeamCalendarPage.jsx', 'LateReportPage.jsx', 'useApprovalCount.js', 'readSheets.js', 'TwoStepLogin.jsx', 'HolidaysHoursPage.jsx', 'PayrollExportPage.jsx', 'EmployeeCreationModal.jsx', 'AuditLogPage.jsx'],
};
const BANNER = '// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui\n';
const check = process.argv.includes('--check');
let stale = 0;

for (const [app, files] of Object.entries(TARGETS)) {
  const dir = path.join(__dirname, '..', 'apps', app, 'src', 'shared');
  if (!check) fs.mkdirSync(dir, { recursive: true });
  for (const f of files) {
    const want = BANNER + fs.readFileSync(path.join(SRC, f), 'utf8');
    const target = path.join(dir, f);
    if (check) {
      const have = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
      if (have !== want) {
        console.error(`Out of date: apps/${app}/src/shared/${f}`);
        stale += 1;
      }
    } else {
      fs.writeFileSync(target, want);
    }
  }
  if (!check) console.log(`${app}: ${files.length} files`);
}
if (check && stale) {
  console.error('Run "npm run sync:shared-ui" and commit the result.');
  process.exit(1);
}
