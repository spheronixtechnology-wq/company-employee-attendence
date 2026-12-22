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
