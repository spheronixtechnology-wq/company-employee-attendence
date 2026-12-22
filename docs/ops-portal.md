# Spheronix Ops Portal — runbook

The Ops Portal is built into the existing attendance app. It adds daily plans, EOD reports,
automatic proof checks, an exceptions inbox, scores and a daily digest. The existing attendance,
leave, daily log and device features work exactly as before.

**Idea:** the system checks every "Done" claim against proof (Jira, GitHub, Spheronix Calls, Razorpay,
LMS). You only look at what it could not verify: about 15 minutes a day.

---

## 1. Where things are

| Who | Portal | Screens |
|---|---|---|
| Employees | Employee portal (:3002) | **My Day**: plan, work log, EOD, results, weekly score |
| Team leads (role `manager`) | Manager portal (:3001) | **My Day**, **Ops Today**, **Ops Inbox**, **Scorecard** (their team only) |
| Admin (you) | Admin portal (:3000) | **Ops Today**, **Exceptions Inbox**, **Scorecard**, **Ops Settings**, **Ops Connections** |

Team leads see the teams they lead (Teams page: "lead") and can never review their own work.

**Ops Today → Jira work now** lists each linked person's open Jira tickets (KAN and SC), read live from Jira whether or
not they are in a plan. It refreshes every 2 minutes while the page is open; Jira is asked at most once a minute.

**My Day → My tickets** (employees and team leads) shows the person's own Jira tickets in four columns: To Do,
In Progress, Testing and Done (last 7 days, `handover.doneDays`). Stages named in `handover.testingStatuses` get the
Testing column. "Add to plan" fills a plan row with the ticket. The card buttons hand the ticket on:

| Button | Column | What it does in Jira |
|---|---|---|
| Start | To Do | Moves it to the first stage in `handover.inProgressStatuses` |
| Send to testing | In Progress | Moves it to a testing stage, assigns the chosen tester, comments the note (required) |
| Passed | Testing | Moves it to Done |
| Failed | Testing | Moves it back to In Progress, assigns the developer, comments what failed (required) |

Rules: only the assignee, their team lead or the admin can press them; nobody tests their own work; the ticket must be
in the button's column right now; only projects in `JIRA_PROJECT_KEYS`. The portal checks the stage and the new
assignee with Jira before writing. If Jira refuses the move nothing changes; if the move works but the reassign or the
comment fails, the record is kept as "partial" and the message says what to finish in Jira. Jira's own History shows
the portal's account for every change; the comment says who pressed the button. Switch: `modules.handover`.

Scoring: a developer's task counts once they send it to testing (plus the GitHub proof as before); a tester's test task
counts once they press Passed or Failed, with no commit needed. Each Failed counts against the developer's Quality,
like a reopened ticket. **Ops Today → Recent hand-overs** lists the last 7 days.

**Testing team queue.** Send to testing also offers "<team> team (a lead assigns the tester)". The ticket moves to
Testing with nobody assigned in Jira and appears in **Ops Today → Waiting for a tester** for the admin and the
developer's team lead. They pick a tester and press Assign: Jira gets the assignee and a comment, the tester gets a
Slack message and sees it on My Day. The team is `handover.testingTeam`, or else the team whose name contains test or
QA; create it on the Teams page first. While it has no members, any linked person except the developer can be picked.
A ticket someone assigns by hand in Jira leaves the queue on the next refresh.

## 2. Turning it on (first time)

1. Deploy the code (`git pull`, `npm run install:all`, `npm run build:all`, restart PM2).
2. **Run the migration on a copy of the data first**, then on the live database:
   ```
   cd apps/api
   node src/migrations/ops_phase0.js            # dry run: shows host, database and what would change
   node src/migrations/ops_phase0.js --apply    # adds empty ID fields to users + default settings
   ```
   It only adds things. Running it again does nothing new.
3. Admin portal → **Teams**: make sure there are Technical, Content and Marketing teams, with Chandra as the
   Content lead. Put each person in the right team.
4. **Ops Connections → People and their IDs**: fill in GitHub username and Calls agent ID. The Jira account ID fills
   itself by email (section 3); type it only for someone whose Jira email is different from their portal email.
5. **Ops Settings**:
   - `attendance.officeStart` (e.g. 09:30) and `attendance.lateGraceMinutes` (e.g. 10). Empty = nobody marked late.
   - `portal.url` (your admin portal address, used in Slack links).
   - Switch on `modules.dailyPlan`. Tell the team to use **My Day** from tomorrow.
6. After the team plans and reports for 5 days (gate A), connect tools (section 3) and switch on
   `modules.verification`, then `modules.slackReminders` and `modules.digest`, then `modules.scoring`.

Every setting change is versioned and audit-logged. "Reset" puts the default back.

## 3. Connecting each tool

Each tool has a mode in **Ops Settings / Ops Connections**: `off`, `mock` (fake data to try things) or `live`.
Keys go only in `apps/api/.env` on the server; the Connections page shows whether each key is set, never its value.
Use **Test connection** after adding keys.

| Tool | .env keys | Where to get them |
|---|---|---|
| Jira | `JIRA_BASE_URL` (https://yoursite.atlassian.net), `JIRA_EMAIL`, `JIRA_API_TOKEN`, `JIRA_PROJECT_KEYS`, optional `JIRA_WEBHOOK_SECRET` | id.atlassian.com → Security → API tokens. Account IDs fill themselves by email (below) |
| GitHub | `GITHUB_TOKEN`, `GITHUB_REPOS` (spheronix-lms/spheroix-lms) | GitHub → Settings → Developer settings → fine-grained token, read-only Contents + Pull requests |
| Spheronix Calls | `CALLS_API_BASE_URL`, `CALLS_API_KEY` | Add the two read-only endpoints in `docs/spheronix-calls-api.yaml` to Spheronix Calls first |
| Razorpay | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Dashboard → Account & Settings → API keys (test keys first). Webhooks → add `https://<your api>/api/ops/webhooks/razorpay`, events `payment.captured` and `payment.failed` |
| Slack | `SLACK_BOT_TOKEN` (+ optional `SLACK_WEBHOOK_URL`) | api.slack.com/apps → Create app → Bot scopes `chat:write`, `users:read`, `users:read.email` → install. Set `integrations.slack.digestChannel` and invite the bot |
| LMS | `LMS_API_BASE_URL`, `LMS_API_KEY` | Add the endpoint in `docs/ops-lms-api.md` to the LMS first |

### Jira account IDs fill themselves (email only)

With Jira on `live`, a person is linked to the Jira account that has **the same email** as their portal account.
Names are never used. It happens when they open **My Day**, every 15 minutes, and (once the webhook below is set up)
when a ticket is created with an assignee, reassigned, or a Jira user is added or changed.

- An ID that is already saved is never changed, so a typed ID is kept.
- Deactivated people are skipped. A Jira account already linked to someone else is not given to a second person.
- If two Jira accounts have the email, or none do, nobody is linked: type the ID by hand.
- Clearing an ID does not stop it: it is filled again while the emails still match. Change the email instead.

Optional Jira webhook (needs the API at a public address; Jira cannot reach localhost):
1. Jira → Settings → System → WebHooks → Create. URL `https://<your api>/api/ops/webhooks/jira`.
2. Press **Generate secret**, copy it into `JIRA_WEBHOOK_SECRET` in `apps/api/.env`, restart the API.
3. Events: Issue created, Issue updated, User created, User updated. JQL `project in (KAN, SC)`.

The webhook only starts the email lookup; the account ID always comes from Jira's user search, never from the webhook.

### GitHub webhook (pull requests, reviews, CI and releases)

1. Set the API setting `GITHUB_WEBHOOK_SECRET` to a long random text.
2. In each repo: Settings → Webhooks → Add. Address `https://<your api>/api/ops/webhooks/github`, content type `application/json`, the same secret,
   and only these events: Pull requests, Pull request reviews, Workflow runs.
3. Check **Admin → Delivery** after the next pull request. If a delivery failed, press Redeliver on GitHub.
4. When both repos have CI, turn on `modules.pipelineChecks` in Ops Settings. A developer task is then Verified only when the ticket is Done and its pull
   request is merged, approved by someone else, and green. CI results replace the Friday demo tick in the Quality score.

Turn it on too early and every developer task goes to Needs review or Flagged.

### Testing and releases

1. Turn on `modules.testing` in Ops Settings. **Testing** appears for admins, team leads and the technical team. Press **Add the 40 starter cases**.
2. **For a ticket:** Testing → One ticket → enter the key and what to check. A failed check creates a Jira bug linked to the ticket. If Jira is off or down, the
   tester types the bug key. Nobody can test a ticket whose code they wrote (this needs their GitHub username under Ops Connections → People).
3. **For a release:** Admin → Releases → Prepare. It collects everything merged since the last release. A tester then runs the full regression.
4. When every line of the checklist is green, press **Deploy**. GitHub asks you to approve once more. The LMS has no Deploy button: run the script on its
   server, then press Mark as released.
5. The Deploy button needs the API setting `GITHUB_RELEASE_TOKEN`: a fine-grained GitHub token for this repo only, with Actions read and write.
   Without it, start the release from GitHub as described in `docs/releases.md`.
6. Add bugs found in production on the release. They count in Delivery and in the developer's Quality score.

Preparing a release needs the GitHub webhook (above), because the checklist is filled in from what GitHub reports.

If a tool is down or switched off, affected tasks go to **Needs review**, never **Flagged**.

## 4. How a task is checked

| Task type | Verified when | Otherwise |
|---|---|---|
| Development / Testing | Jira ticket Done (assigned to them) **and** a commit or PR mentioning the key, by their GitHub user | Not Done / no commit → Flagged; commit by someone else or IDs not linked → Review |
| Content | Jira ticket Done **and** team lead approved (later: LMS upload + approval) | Lead asks for rework → Flagged; waiting → Review |
| Calls | Spheronix Calls shows at least the claimed calls (and follow-ups/demos if claimed) | Fewer → Flagged with both numbers |
| Admission / fee | Razorpay payment captured, same amount, not claimed by anyone else | Missing, failed, wrong amount, double claim → Flagged |
| Other | Proof file uploaded → Review (a person looks) | No file → Flagged |

Rules live in `verification.rules`. To add a task type: add it to `plan.taskTypes` **and** give it a rule,
in the same save. The sync job re-checks unreviewed tasks every 15 minutes for `verification.retryDays` days,
so proof that arrives later (ticket moved to Done, Razorpay webhook) turns Flagged into Verified by itself.
A human Approve/Reject is final. Reject requires a reason, which goes to the employee on Slack.

## 5. Scores

Total = Attendance 20 + Output 40 + Quality 25 + Results 15 (per role, in `scoring.weights.*`).
Green 80+, yellow 60–79, red below 60 (`scoring.bands`). A part with no data is left out instead of counting as 0.

| | Technical | Content | Marketing |
|---|---|---|---|
| Attendance | Present, on time, full day, EOD on time (approved leave excluded) | same | same |
| Output | Verified planned tasks (Review = half credit, `scoring.reviewCredit`; Flagged = 0) | same | Calls and follow-ups vs daily targets |
| Quality | Not flagged, Jira not reopened, Friday demo tick | Not flagged, no lead rework | Connect rate vs assumed rate, demo bookings vs target |
| Results | Sprint goal tick | Content on schedule tick | Admissions vs share of the 30/month target, demos attended |

Weekly ticks are set on the Scorecard page. Scores are computed nightly (23:40), weekly (Monday 06:30) and
monthly (1st, 06:45), and live whenever the Scorecard is opened. Two red weeks in a row create a 1-on-1 reminder
on Ops Today and in Slack. Monthly PDF: Scorecard → "PDF".

Marketing targets come from `targets.marketing.*`. The rates are assumptions; replace them with real
numbers after the first month.

## 6. Daily routine (about 15 minutes)

- 10:15 Slack reminds anyone without a plan. 18:45 reminds anyone without an EOD.
- 19:00 digest in the manager channel: present, tasks, verified/review/flagged, marketing numbers, who is missing.
- Open **Exceptions Inbox**: approve or reject Flagged and Needs review, resolve blockers. Leads approve content.
- Friday: tick demo pass / sprint goal on the Scorecard.

## 7. People changes

- **New employee**: create on the Employees page, put in a team, add their tool IDs on Ops Connections. No code.
- **Leaver** (e.g. Kiran): Employees → deactivate. Never delete. They drop out of reminders and new scores;
  their plans, tasks and scores stay for reports.

## 8. Try it without touching real data

```
# a separate database whose name contains test, demo or staging (or a local MongoDB)
MONGODB_URI=mongodb://127.0.0.1:27017/ops_demo OPS_DEMO_PASSWORD='Choose@1234' npm run seed:ops-demo
```
Creates 8 demo people (`@demo.spheronix.local`), 10 working days of plans and results, all tools on mock.
Mock rules: Jira tickets ending in 7 are In Progress, others Done; GitHub has no commit for tickets ending in 3;
Razorpay knows `pay_mock15000` (captured, Rs 15,000).

Admin "Ops Connections → Jobs" runs reminders, digest, re-check and scoring on demand.

## 9. Tests

```
cd apps/api
npx jest --runInBand        # unit + API tests (API tests download MongoDB via mongodb-memory-server)
```
`tests/integration/opsFlow.api.test.js` walks the whole flow: plan → EOD → verification → inbox → review →
Razorpay webhook → reminders → digest → scores → PDF → leaver.
Known failure: `tests/unit/holidays.test.js` until the 2027 holiday list is added in `src/config/holidays.js`.

## 10. For developers

| Area | Files |
|---|---|
| Settings (defaults, checks) | `apps/api/src/config/opsDefaults.js` — add a setting = add one entry |
| Plan / EOD / team views | `src/services/ops/opsPlan.service.js`, `opsTeam.service.js`, `opsPeople.service.js` |
| Verification | `src/services/ops/verification/engine.js` (rules), `checks.js` (one function per check), `opsVerification.service.js` |
| Tools | `src/integrations/contracts.js`, `live/*.js` (real), `mock/createMocks.js`, `registry.js` |
| Scores, PDF, digest | `src/services/ops/scoring/engine.js`, `opsScore.service.js`, `opsReport.service.js`, `opsDigest.service.js` |
| Jobs | `src/jobs/opsJobs.js` (one tick per minute; times come from Settings) |
| API | `src/routes/ops.routes.js` (`/api/ops`), `opsAdmin.routes.js` (`/api/admin/ops`), `opsWebhooks.routes.js` |
| Screens | `apps/ops-ui/*.jsx` → `npm run sync:ops-ui` copies them into the three apps |

New collections: `settings`, `dailyplans`, `tasks`, `evidence`, `verifications`, `scores`, `integrationlogs`,
`weeklychecks`, `opsreminders`, `opswebhookevents`. Users gained three optional fields:
`jiraAccountId`, `githubUsername`, `callsAgentId`.

Changes to existing code: `User` model (3 fields), `updateUser` (3 fields), `app.js` (3 mount lines),
`allJobs.js` (1 line), menu/route lines in the three apps, and a bug fix (below).

**Bug fix in existing code:** daily-log submit and two manager attendance edits set `updatedAt` twice
(`$currentDate` plus the Attendance pre-update hook), which MongoDB rejects. The `$currentDate` was removed;
the hook still updates `updatedAt`.

The Expo mobile app is unchanged; employees use My Day in the employee website (it is mobile friendly).

## My Day by team

My Day picks its page from the person's team (`scoring.teamRoles`, or a guess from the team name):

| Role | My Day shows |
|---|---|
| In `plan.boardOnlyRoles` (set to `technical`) | Only the Jira ticket board. No plan, no EOD, no plan or EOD reminders, "Not used" on Ops Today, and the EOD part is left out of the attendance score. |
| `marketing` | **Today's targets**: cards for calls, follow-ups, demos booked and admissions, with today's numbers from Spheronix Calls (`GET /api/ops/me/calls-today`, cached 2 minutes). In the morning the person confirms the targets (a one-task plan of type `calls`); in the evening **Finish my day** sends the numbers, any Razorpay payment IDs (one `admission` task each) and a note as the EOD report. |
| Anyone else | The full daily plan, EOD report and results. |

Marketing numbers are only verified against Spheronix Calls when the person's **Calls agent ID** is set in Ops Connections → People, and when `CALLS_API_BASE_URL` and `CALLS_API_KEY` are set.
