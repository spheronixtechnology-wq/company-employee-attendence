# Implementation status

Updated 21 December 2026. Nothing has been committed, pushed or deployed.

## Milestones

| # | Milestone | Status |
|---|---|---|
| 1 | Security foundation | Built and tested. Waiting for review. The open points are listed below |
| 2 | Privacy and attendance reliability | NOT STARTED |
| 3 | Architecture and major dependency upgrades | NOT STARTED |
| 4 | Core HR features | NOT STARTED |
| 5 | Product experience | NOT STARTED |
| 6 | Production validation | NOT STARTED |

Each milestone is a separate change, so that security, restructuring and new features are never reviewed together.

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
| Dependency check | PARTIALLY COMPLETED | Major upgrades are in Milestone 3 |
| Trusted websites (CORS) | COMPLETED | |
| Location out of the logs | PARTIALLY COMPLETED | Removed for check-ins. A full log review is in Milestone 2 |
| Database operators and search text | COMPLETED | |
| Public uploads folder removed | COMPLETED | |
| Office QR code readable by employees | NEEDS APPROVAL | See R-04 in `SECURITY_REMEDIATION.md` |

## Checks

| Check | Result |
|---|---|
| API tests | 521 of 521 passed, in 50 files. 401 of them existed before and 120 are new |
| Browser tests | 13 of 13 passed. 10 of them existed before and 3 are new |
| Phone app test scripts | Passed. The app was not run on a phone |
| Lint, shared screens in sync, three website builds | Passed |

Not tested: a real phone, real Nginx, Render or AWS, staging, and more than one API process.

## Decisions needed

1. Review Milestone 1 and approve it for staging.
2. Should the office QR display get its own login (R-04)?
3. Which hosting is live today, Render or AWS? The documents describe both.
4. Approve the attendance step on the live database, after a backup.

## Next: Milestone 2

Location notice and consent, how long data is kept, a review of the logs, live notices to the right managers only,
stricter automatic check-out, and more tests for breaks, leave, overtime, absence and Indian time.
