#!/usr/bin/env node
/** Copies the shared Ops Portal screens from apps/ops-ui into each portal app. Run: npm run sync:ops-ui */
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'apps', 'ops-ui');
const TARGETS = {
  employee: ['opsUi.jsx', 'MyDayPage.jsx', 'MyTicketsBoard.jsx', 'TestingPage.jsx'],
  manager: ['opsUi.jsx', 'MyDayPage.jsx', 'MyTicketsBoard.jsx', 'TeamTodayPage.jsx', 'InboxPage.jsx', 'ScorecardPage.jsx', 'TestingPage.jsx'],
  admin: ['opsUi.jsx', 'TeamTodayPage.jsx', 'InboxPage.jsx', 'ScorecardPage.jsx', 'OpsSettingsPage.jsx', 'ConnectionsPage.jsx', 'DeliveryPage.jsx', 'TestingPage.jsx', 'ReleasesPage.jsx'],
};
const BANNER = '// Generated from apps/ops-ui by scripts/sync-ops-ui.js. Edit the file in apps/ops-ui, then run: npm run sync:ops-ui\n';

for (const [app, files] of Object.entries(TARGETS)) {
  const dir = path.join(__dirname, '..', 'apps', app, 'src', 'ops');
  fs.mkdirSync(dir, { recursive: true });
  for (const f of files) fs.writeFileSync(path.join(dir, f), BANNER + fs.readFileSync(path.join(SRC, f), 'utf8'));
  console.log(`${app}: ${files.length} files`);
}
