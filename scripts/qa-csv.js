#!/usr/bin/env node
/** Writes docs/qa/test-cases.csv from test-cases.json, for Google Sheets, AIO Tests or QAlity. Run: npm run qa:csv */
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'docs', 'qa');
const cases = JSON.parse(fs.readFileSync(path.join(dir, 'test-cases.json'), 'utf8'));
const cell = (v) => `"${String(v).replace(/"/g, '""')}"`;
const columns = ['ID', 'Project', 'Module', 'Title', 'Preconditions', 'Steps', 'Expected result', 'Priority', 'Result (Pass/Fail/Blocked)', 'Jira bug', 'Tester', 'Date'];
const rows = cases.map((c) => [c.id, c.project, c.module, c.title, c.preconditions, c.steps.map((s, i) => `${i + 1}. ${s}`).join('\n'), c.expected, c.priority, '', '', '', '']);
fs.writeFileSync(path.join(dir, 'test-cases.csv'), `\uFEFF${[columns, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`);
console.log(`${cases.length} test cases written to docs/qa/test-cases.csv`);
