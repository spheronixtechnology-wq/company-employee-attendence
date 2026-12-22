# Spheronix Attendance System

Attendance, leave, overtime and daily-work tracking for Spheronix Technology: one API, three websites
and one phone app.

| Part | Folder | Local address | Who uses it |
|---|---|---|---|
| API (Node.js, Express, MongoDB) | `apps/api` | http://localhost:5000 | everything below |
| Admin website (React, Vite) | `apps/admin` | http://localhost:3000 | admins |
| Manager website | `apps/manager` | http://localhost:3001 | managers |
| Employee website | `apps/employee` | http://localhost:3002 | employees, office QR screen |
| Phone app (Expo / React Native) | `apps/mobile/employee` | Expo dev build | employees and managers |
| Shared screens (source) | `apps/shared-ui`, `apps/ops-ui` | — | copied into the websites |

## Start working (about 15 minutes)

You need **Node.js 22**, **Git**, and a MongoDB you may break (a free Atlas M0 or a local `mongod`).
Never point your laptop at the live database.

```bash
git clone <repo> && cd company-employee-attendence
npm install                 # lint and format tools
npm run install:all         # API + three websites
cp apps/api/.env.example apps/api/.env
# In apps/api/.env set at least: MONGODB_URI (a test database), JWT_SECRET, COOKIE_SECRET, OFFICE_QR_SECRET
# Make the first admin. You choose the password (12 characters or more) and change it at the first login.
SEED_ADMIN_EMAIL='you@example.com' SEED_ADMIN_PASSWORD='...' npm run seed -- --confirm-db=<your test database name>
```

Then in four terminals:

```bash
npm run dev:api
npm run dev:admin
npm run dev:manager
npm run dev:employee
```

On Windows, `scripts\start-test-servers.cmd` starts everything with a throw-away database and sample
accounts instead (see `docs/qa/manual-testing.md`).

Email is not needed locally: with `SMTP_HOST` empty, password-reset and invitation emails are printed
in the API's terminal, link included.

## Before you push

```bash
npm run lint                      # must pass
npm test --prefix apps/api        # 380+ tests; needs to download MongoDB once
npm run check:shared-ui           # shared screens copied? (see below)
```

CI runs the same checks on every pull request, and `main` only accepts reviewed pull requests.

## Shared screens: edit once

Screens used by more than one website live once in `apps/shared-ui` (login help, holidays, payroll
export, audit history) and `apps/ops-ui` (Ops Portal). Never edit the copies under
`apps/<site>/src/shared` or `apps/<site>/src/ops`; edit the source, then:

```bash
npm run sync:ui
```

## Where things are

| Topic | Code | Notes |
|---|---|---|
| Login, MFA, device lock | `apps/api/src/services/auth.service.js`, `middleware/authLimiters.js` | guessing limits on every login page |
| Forgot password, invitations | `services/password.service.js`, `services/email.service.js` | SMTP, any provider |
| Check-in methods (QR, Wi-Fi, GPS, biometric) | `controllers/employee.controller.js`, `utils/ipUtils.js` | the Wi-Fi check only trusts the address Nginx saw |
| Holidays, office hours, shifts | `services/workCalendar.service.js`, `config/holidays.js`, `models/Holiday.js`, `models/Shift.js` | managed on **Holidays & Hours** |
| Absence marking | `services/attendanceAbsence.service.js` | per person's shift; skips holidays |
| Leave rules (accrual, carry-forward, comp-off) | `services/leaveRules.service.js`, `services/leave.service.js` | **Holidays & Hours → Leave rules** |
| Payroll export | `services/payroll.service.js` | **Payroll Export** (admin), **Monthly Export** (manager) |
| Audit history | `models/AuditLog.js`, `controllers/report.controller.js` | **Audit History** (admin) |
| Phone push notifications | `services/push.service.js`, `apps/mobile/employee/src/lib/push.js` | every in-app notification also goes to the phone |
| Ops Portal | `services/ops/*`, `apps/ops-ui` | `docs/ops-portal.md` |
| Partner API (Frappe HRMS) | `routes/integration.routes.js` | `docs/integration-keys.md` |
| Scheduled jobs | `jobs/allJobs.js`, `jobs/opsJobs.js` | times are India time |

## Deploying

Production runs on one AWS EC2 server in Mumbai with MongoDB Atlas; see **`docs/aws-launch.md`**.
Staging: `docs/staging.md`. Releases: `docs/releases.md`.

## Rules for keeping code and data safe

- Real data, the live database address and server keys stay with the owner. Use staging or your own test database.
- One GitHub account per person, two-step login on, no forks, every change reviewed.
- Never commit `.env` files or keys (CI scans every pull request with gitleaks).
