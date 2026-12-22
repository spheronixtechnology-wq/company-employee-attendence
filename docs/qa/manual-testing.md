# Testing the Ops Portal on your own computer

Everything here runs on a temporary database with sample accounts. Nothing real is touched, and all data is gone when you close the windows.

## 1. Start it

Double-click `scripts\start-test-servers.cmd`. Six windows open:

| Window | Address |
|---|---|
| API (port 5050) | wait until it shows "Sample accounts" |
| Admin portal | http://localhost:3000 |
| Manager portal | http://localhost:3001 |
| Employee portal | https://localhost:3002 (Chrome warns about the certificate: Advanced → Proceed) |
| Employee portal, http | http://localhost:3012 (same portal, no certificate warning) |

The first page load takes 10 to 20 seconds while Vite prepares. To stop everything, close the windows.

**Logins** (password `Test@1234` for all, from `apps/api/scripts/local_test_server.js`):

| Account | Portal | Notes |
|---|---|---|
| admin@test.local | Admin | Asks for a 6-digit code. Use the same key as the manager below |
| new.admin@test.local | Admin | First login: sets up two-step login, then chooses a new password |
| manager@test.local | Manager | Asks for a 6-digit code. In Google Authenticator add a key by hand: `JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP` (time based) |
| employee@test.local | Employee | Already checked in |
| employee2@test.local | Employee | Not checked in |

Use a normal Chrome window for one person and an Incognito window for another, so two logins don't overwrite each other.

The tools (Jira, GitHub, Calls, Razorpay, LMS, Slack) run on **mock** data:
- Jira tickets ending in 7 are "In Progress", all others "Done".
- GitHub has no commit for tickets ending in 3.
- Razorpay knows payment `pay_mock15000` (Rs 15,000, captured).

## 2. Walk through one full day (about 15 minutes)

**Employee: plan** (employee@test.local → My Day)
1. Task 1: "Add quiz timer", Development, ticket `SPX-41`, 3 hours.
2. Task 2: "Fix login bug", Development, ticket `SPX-43`, 2 hours.
3. Task 3: "Team meeting", Other, 1 hour.
4. Submit plan. Expected: the plan is saved. After 10:00 it says "marked late".

**Employee: EOD**
5. Mark all three Done → Submit EOD report. Expected:
   - SPX-41 → **Needs review** ("GitHub username is not linked")
   - SPX-43 → **Flagged** ("No commit or PR mentions SPX-43")
   - Team meeting → **Flagged** ("No proof file")

**Admin: inbox** (admin@test.local → Inbox)
6. The three tasks are listed. Press Reject on SPX-43 with no reason. Expected: it asks for a reason.
7. Type a reason, Reject. Approve the meeting.

**Admin: link the person's tools**
8. Ops → Connections → People and their IDs: type any GitHub username for Test Employee, press the save icon.
9. Jobs → **Re-check proof**. Expected: `"verified": 1`.
10. Employee My Day (refresh): SPX-41 is **Verified**, SPX-43 shows your reject reason.

**Admin: settings**
11. Ops → Settings: set `attendance.officeStart` to 09:30, type a reason, **Save**. Expected: "Saved", and Ops Today now shows Test Employee as **Late**.

**Admin: score**
12. Ops → Scorecard: Test Employee has a score; parts with no data show "–". Press **PDF** for the monthly report.

**Manager** (manager@test.local)
13. Ops Today shows only their team, not themselves. Inbox shows only their team's items.

**Testing and releases** (Admin)
14. Ops → Testing → Test cases → **Add the 40 starter cases**.
15. Test runs → One ticket, `SPX-40`, two checks (one per line) → Start run. Pass the first. Fail the second: it needs a note, then shows a bug key.
16. Finish run → it shows **Failed**.
17. Ops → Releases → **Prepare Ops Portal release**. Expected: SPX-40 listed, "SPX-40 failed its last test run", Deploy is greyed out.

**Old features still work**
18. Employee: Leave → apply for a Casual Leave. Admin: Leaves → approve it.
19. Employee: Daily Log → upload a small .txt or .pdf and submit.
20. employee2@test.local: try to check in. Expected: refused away from the office (needs location and a registered device).

Write down anything that looks wrong: the page, what you did, what you expected, what happened, and a screenshot.

## 3. The automatic checks

Double-click `scripts\run-all-tests.cmd`. It runs the API tests, lint, the three builds and the browser tests (about 10 minutes) and prints one line at the end, for example `API 0 Lint 0 Build 0 Browser 0` (0 = passed). Full output is in the `logs` folder.

## 4. With real Jira, GitHub and Slack

The database stays temporary, but the tools are real.

1. Copy `apps/api/local-test.env.example` to `apps/api/local-test.env` and fill in the three keys (Jira API token, GitHub read-only token, Slack bot token). `SLACK_REDIRECT_TO_EMAIL` must be your own Slack email: every Slack message then comes only to you, marked with whom it was meant for.
2. Optional: `apps/api/scripts/local-test-team.json` adds the real team with their Jira account IDs and GitHub usernames (logins like `vishwa@test.local`, same password). Both files stay on your computer; git ignores them.
3. Start `scripts\start-test-servers.cmd`. The API window ends with "Tools on real data: jira, github, slack".
4. Admin → Ops → Connections → **Test connection** for Jira, GitHub and Slack. Slack sends you a test message.
5. Log in as a real person (for example vishwa@test.local): My Day lists their open Jira tickets. Plan one, mark it Done in the EOD and see what the check finds in Jira and GitHub.
6. Jobs → Send plan reminders / Post digest: the messages arrive in your Slack only.

Careful: failing a check on the Testing page creates a **real** Jira bug.
