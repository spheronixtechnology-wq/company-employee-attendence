# Project baseline

What the project looked like on 21 December 2026, before the engineering improvement work started.

## Where the work happens

| | |
|---|---|
| Branch | `engineering/spheronix-complete-improvement`, made from `main` at `d982301` |
| Work already in progress | About 100 changed or new files that were not committed yet. A copy is kept in the local git reference `refs/backup/wip-2026-12-21` |
| Commits made by this work | None. Everything is in the working folder, waiting for review |

To see only what Milestone 1 changed, compared with the developer's own unfinished work:

```bash
git diff refs/backup/wip-2026-12-21 refs/backup/milestone-1
```

Both are local copies on this computer. They are not on any branch and are not pushed.

## Parts

| Part | Folder | Size |
|---|---|---|
| API: Express 4, Mongoose 8 | `apps/api` | 28,000 lines, 225 routes in 12 route files |
| Admin website: React 18, Vite 5 | `apps/admin` | 16,000 lines |
| Manager website | `apps/manager` | 15,000 lines |
| Employee website | `apps/employee` | 11,000 lines |
| Phone app: Expo | `apps/mobile/employee` | 27,000 lines |
| Shared screens | `apps/shared-ui`, `apps/ops-ui` | copied into the websites by `npm run sync:ui` |

Sizes were counted after Milestone 1 and are rounded.

The largest files are the employee, admin and manager controllers, with about 1,600 lines each. Splitting them
is part of Milestone 3.

## Tests before the work

| Check | Result |
|---|---|
| API tests | 401 tests in 44 files. The first run had 55 failures. Most were the temporary databases starting too slowly on a busy laptop, not product faults |
| Browser tests | 10 tests. Not run before the work |
| Real faults found by those tests | The Ops team view and score returned an error when a team was loaded (`rulesForUsers`). Fixed |

The tests now share one temporary MongoDB, and each file gets its own database in it. They refuse to run
against any database that is not on this computer, and live service keys are blanked.

## Known limits

- Python is not installed on the laptop used, so the Python scanners that come with some skills were not run.
- No production or staging system was opened. Statements about production come from the code and the documents.
- `docs/aws-launch.md` describes AWS and `docs/releases.md` describes Render. Which one is live must be confirmed
  before a deployment.
