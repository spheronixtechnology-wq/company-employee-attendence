# Implementation status

Updated 22 December 2026. Milestones 1, 2 and parts of 3, 4 and 5 are committed on the branch
`engineering/spheronix-complete-improvement`. Nothing has been pushed or deployed.

## Milestones

| # | Milestone | Status | Still open |
|---|---|---|---|
| 1 | Security foundation | Built and tested. Waiting for your review | See the list below |
| 2 | Privacy and attendance reliability | PARTIALLY COMPLETED | Everything planned is built. A lawyer must still review it |
| 3 | Architecture and major upgrades | PARTIALLY COMPLETED | Mongoose 9 is ready on its own branch and waits for a test with real MongoDB. `@simplewebauthn` 14, large screens in the websites and the phone app |
| 4 | Core HR features | COMPLETED | Waiting for your review |
| 5 | Product experience | PARTIALLY COMPLETED | One design for all portals, dark mode, Hindi and other languages, a full accessibility check |
| 6 | Production validation | NOT STARTED | Needs a staging server and your approval |

## Built on 22 December

| Item | Milestone | Tested by |
|---|---|---|
| Four gaps closed: managers changing their own hours, comp-off for yourself, check-out from an unregistered phone, old reset links | 1 | 10 API tests |
| Privacy notice, own data, requests to HR, removal of old positions | 2 | 18 API tests, 2 browser tests |
| One approvals page for leave, manual attendance, overtime, reopened days and phones | 4 | 7 API tests, 1 browser test |
| Own messages and questions instead of the browser's pop-ups | 5 | Used by the browser tests |
| Pages load when they are opened | 5 | Every admin and manager page was opened once |
| Uploaded Word files are shown in a closed frame. Before, a link in an employee's file could run a script as the manager who clicked it | 1 | 1 browser test, which fails without the fix |
| Upgrades: Vite 6, React Router 7, Zod 4, Nodemailer 10, node-cron 4, MongoDB driver 6.22. `xlsx` and `uuid` removed | 3 | All tests |
| A report that someone left the office is checked before the day is closed. Refused: at any office, on a break, sent late from an earlier session, a countdown that is not over, a warning of someone else. Managers and the person are told when the daily log is missing | 2 | 15 API tests, 1 phone app test |
| One filter behind the server log and the Slack alerts takes out emails, passwords, keys, positions and addresses. Each request has an id, shown in the log and in the answer | 2, 3 | 7 tests |
| Team calendar, late arrivals with a CSV file, checklist for new people | 4 | 20 API tests, 2 browser tests |
| The admin, manager and employee controllers (1,600 lines each) are split by subject. A script moved the code and compared every function with the original: 91 of 91 are the same | 3 | All tests |
| Phone app packages: from 2 critical faults to none, by compatible updates | 3 | Test scripts, Android bundle |

JavaScript that a browser loads before the sign-in page (compressed): admin 556 to 112 KB, manager 539 to 150 KB, employee 406 to 127 KB.

The preview no longer opens old `.xls` files. It says so and offers the download.

## Milestone 1, item by item

| Item | Status | What is still open |
|---|---|---|
| 1.1 Password change | COMPLETED | The phone app has no screen for it yet |
| 1.2 Two-step login for admins | PARTIALLY COMPLETED | Admin sessions from before the update last up to 7 days |
| 1.3 Permissions checked by the API | COMPLETED | |
| 1.4 Company settings are for admins | COMPLETED | |
| 1.5 The server decides the check-in method | COMPLETED | |
| 1.6 The real office address | PARTIALLY COMPLETED | Must be checked on the real hosting |
| 1.7 Seed scripts | COMPLETED | Check the old test accounts on the live system |
| 1.8 One attendance record per day | NEEDS APPROVAL | The code is ready. A person must run the step on the live database after a backup |
| Limits on guessing | COMPLETED | |
| Security events recorded | PARTIALLY COMPLETED | Wrong codes, wrong current passwords and resets are recorded. Wrong passwords at sign-in are limited but not recorded, and alerts are not set up |
| Session reopening protected | COMPLETED | |
| One-time tokens kept in the database | PARTIALLY COMPLETED | Limits stay in memory, which is right for one API process |
| Dependency check | PARTIALLY COMPLETED | Mongoose 9 and the phone app are left |
| Trusted websites (CORS) | COMPLETED | |
| Location out of the logs | COMPLETED | |
| Database operators and search text | COMPLETED | |
| Public uploads folder removed | COMPLETED | |
| Office QR code readable by employees | NEEDS APPROVAL | See R-04 in `SECURITY_REMEDIATION.md` |

## Checks on 22 December

MongoDB could not be downloaded where this was tested, so the tests ran against FerretDB, a stand-in that lacks some MongoDB
features. **Run `npm test` in `apps/api` and `npm test` in `e2e` on a computer with MongoDB before merging.**

| Check | Result |
|---|---|
| API tests | 616 of 646 passed. The other 30 also failed before today's features. 28 need MongoDB features that the stand-in lacks, 1 is a double-click test it cannot pass, and 1 (absence engine) fails there on the original code too |
| Tests of two people acting at the same moment | Not proven: the stand-in does not guarantee it. Two of them pass in some runs and fail in others |
| Browser tests | 17 of 19 passed, one of them only when run by itself. The release test and the recovery-code test need real MongoDB |
| Phone app | Test scripts passed and the Android code bundle builds. The app was not run on a phone |
| Lint, shared screens in sync, three website builds | Passed |
| Known faults in website packages | None (`npm audit`) |

Not tested: a real phone, real Nginx, Render or AWS, staging, and more than one API process.

## Decisions needed

1. Review the branch and approve it for staging.
2. Should the office QR display get its own login (R-04)?
3. Which hosting is live today, Render or AWS? The documents describe both.
4. Approve the attendance step on the live database, after a backup.

5. Ask a lawyer the questions in `PRIVACY_AND_DPDP_READINESS.md`, then set the period for positions.

## Next

1. Run all tests with real MongoDB, then review and merge this branch to staging.
2. Then the branch `engineering/mongoose-9`. It is this branch plus one commit. The API tests give the same result with it.
3. Milestone 5: one design for all portals, languages, accessibility.
