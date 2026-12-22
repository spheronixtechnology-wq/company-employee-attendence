# Shared screens (single source)

Screens used by more than one website live here once, instead of being copied by hand.
`npm run sync:shared-ui` (repo root) copies them into `apps/<site>/src/shared/`; the list of
which site gets which file is in `scripts/sync-shared-ui.js`. Edit here, run the sync, then build.

Each file imports `../lib/api` (that site's own API client) and `../ops/opsUi` (shared helpers),
so the same screen works in every portal with that portal's login.

| File | Used by | What it is |
|---|---|---|
| ForgotPasswordPage.jsx | admin, manager, employee | "Forgot password?" form that emails a reset link |
| ResetPasswordPage.jsx | admin, manager, employee | Page the email link opens; also used for invitations |
| passwordRule.js | admin, manager, employee | The password rule, used by every form that sets one |
| ChangePassword.jsx | admin, manager, employee | Change your own password, and the screen shown while a temporary password is in use |
| TwoStepLogin.jsx | admin, manager | Second login step: authenticator setup, 6-digit code, recovery codes |
| HolidaysHoursPage.jsx | admin, manager | Holidays, office hours and shifts |
| PayrollExportPage.jsx | admin, manager | Monthly attendance / payroll Excel export |
| AuditLogPage.jsx | admin | Who changed what, and when |
| notify.jsx | admin, manager, employee | Messages and yes/no questions. Use these instead of `alert()` and `confirm()` |
| lazyPage.jsx | admin, manager, employee | Loads a page's code when it is opened, and shows a way out when a page breaks |
| ApprovalsPage.jsx | admin, manager | Everything that waits for a decision, in one list |
| useApprovalCount.js | admin, manager | The number next to Approvals in the menu |
| TeamCalendarPage.jsx | admin, manager | Who is away, month by month |
| LateReportPage.jsx | admin, manager | Who came late, and a CSV file |
| OnboardingPage.jsx | admin | What is done and missing for new people |
| TeamFilter.jsx | admin, manager | Choose one team (admins only) |
| readSheets.js | admin, manager | Reads uploaded .xlsx and .csv files for the document preview |
| PrivacyNotice.jsx | manager, employee | The privacy notice, shown once before the site is used |
| PrivacyPage.jsx | manager, employee | The notice, a person's own data, and requests to HR |
| PrivacyAdminPage.jsx | admin | HR's answers, and how long positions are kept |
