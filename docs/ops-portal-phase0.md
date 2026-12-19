# Ops Portal — Phase 0 (foundation)

Nothing here changes how attendance works. Everything is off by default.

## What was added
| Area | Files |
|---|---|
| Editable settings (defaults, checks, versioning) | `apps/api/src/config/opsDefaults.js`, `models/Setting.js`, `services/opsSettings.service.js`, `services/opsSettings.store.js` |
| Admin-only API | `routes/opsAdmin.routes.js`, `controllers/opsSettings.controller.js`, mounted at `/api/admin/ops` |
| New employee fields (optional, default empty) | `models/User.js`: `jiraAccountId`, `githubUsername`, `callsAgentId`; saved through the existing `PATCH /api/admin/users/:id` |
| Outside-tool adapters (mock, not-yet-live, on/off) | `integrations/contracts.js`, `registry.js`, `mock/createMocks.js`, `live/notYetLive.js` |
| Migration | `migrations/ops_phase0.js` |
| Secrets placeholders | `.env.example` (Ops Portal block) |

## How settings work
- Every setting has a default in `opsDefaults.js`. The database value wins once it exists.
- Add a setting: add one `def(...)` entry. Nothing else.
- Every change is checked, versioned and written to the audit log (`OPS_SETTINGS_CHANGED`, with old and new value). A bad value in the database is ignored and the default is used.
- Settings that depend on each other (a new task type and its verification rule) must be changed together in one request.
- Starts as Monday to Friday. Saturday is added by changing `schedule.workingDays` to `[1,2,3,4,5,6]`, but absence marking in the existing app uses its own calendar, so ask before turning Saturday on.

### API (admin only)
```
GET   /api/admin/ops/settings?group=schedule
PATCH /api/admin/ops/settings        { "changes": { "plan.minTasks": 2 }, "reason": "why" }
POST  /api/admin/ops/settings/:key/reset
```

## Migration
Run on a COPY of the data first.
```
cd apps/api
node src/migrations/ops_phase0.js           # dry run: prints target host/db and what would change
node src/migrations/ops_phase0.js --apply   # writes
```
It only adds empty fields and missing settings. Re-running does nothing new. It prints the host and database name, never the password.

## Tests
```
cd apps/api
npx jest tests/unit --runInBand                  # no database needed
npx jest tests/integration/opsSettings.api.test.js --runInBand   # needs mongodb-memory-server
```
Known failure that was there before: `tests/unit/holidays.test.js` needs the 2027 holiday list.

## Check that attendance is untouched
Changes to existing files are three small ones: the `User` schema (3 optional fields), `updateUser` (3 optional fields), `app.js` (one mount line). Run the full suite before and after.
