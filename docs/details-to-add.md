# Details to add later

Everything works without these. Fill them in when you have them.

**Where they go:** "GitHub secret" and "GitHub variable" are under repo Settings → Secrets and variables → Actions.
"API setting" means an environment variable of the API service on Render (locally: `apps/api/.env`). Never put a key in the code.

## Must be done before going live

| Done | Detail | Where |
|---|---|---|
| [ ] | Rotate or revoke the two exposed API keys (`05df7a…`, `62a559…`) | Admin portal → Integrations |
| [ ] | Turn auto-deploy off for the production services | Render → each service → Settings |
| [ ] | Change the admin password if the default was ever used | Admin portal |

## Company details

| Done | Detail | Where | Until then |
|---|---|---|---|
| [ ] | Festival holidays | `apps/api/src/config/holidays.js`, or API setting `HOLIDAYS_EXTRA=2027-03-04,2027-11-08` | Staff are marked absent on those days; a warning shows in CI and the server log |
| [ ] | Is Saturday a working day for absence marking? | Needs a code change; ask first | No: absence is marked Monday to Friday |
| [ ] | Office start time and late minutes | Admin portal → Ops Settings | Nobody is marked late |
| [ ] | Addresses of new portals or a staging site | API setting `CORS_ORIGINS` (comma list) | Only the current portals are accepted |
| [ ] | `admin.` and `manager.` addresses | DNS for spheronixtechnology.in, pointing to Render | The `onrender.com` addresses work |

## Pull request checks

| Done | Detail | Where | Until then |
|---|---|---|---|
| [ ] | Jira project keys, e.g. `SPX,CNT` | GitHub variable `JIRA_KEYS` | `SPX` |
| [ ] | Slack alert when CI fails | GitHub secret `SLACK_CI_WEBHOOK_URL` | No message is sent |
| [ ] | SonarQube Cloud | GitHub secret `SONAR_TOKEN`, variables `SONAR_ORGANIZATION` and `SONAR_PROJECT_KEY` | The check is skipped |
| [ ] | Branch protection for `main` | See `docs/ci.md` | Merging is not blocked |
| [ ] | Own GitHub accounts for Vishwa and Bhagya | GitHub | They cannot approve each other's work |
| [ ] | LMS checks | Copy `templates/node-app-ci` into the LMS repo | The LMS has no checks |

## Staging

| Done | Detail | Where | Until then |
|---|---|---|---|
| [ ] | Render staging services, database and sample data | `docs/staging.md` | There is no staging site |
| [ ] | `STAGING_API_URL`, `STAGING_PAGES` and the test login | GitHub variables and secrets | The staging check is skipped |
| [ ] | LMS server: `deploy` user, folders, settings | `templates/ec2-deploy/README.md` | The LMS is deployed by hand |
| [ ] | Who tests and signs off | `docs/qa/README.md` | Vishwa and Bhagya check each other's work |

## Production releases

| Done | Detail | Where | Until then |
|---|---|---|---|
| [ ] | `production` environment with you as reviewer, and its secrets | GitHub → Settings → Environments (`docs/releases.md`) | Releases stop with a clear message |
| [ ] | Render service ids and production addresses | GitHub variables | Same |
| [ ] | Private S3 bucket for backups | AWS, then variable `BACKUP_S3` | Same: nothing is released without a backup |
| [ ] | Rehearse one rollback and one restore | `docs/releases.md` | Unproven |

## Ops Portal switches (Admin → Ops Settings)

All are off at first. Turn them on in this order.

| Done | Switch | Turn on when |
|---|---|---|
| [ ] | `modules.dailyPlan` | You are ready for the team to start |
| [ ] | `modules.verification` | The whole team has sent plans and EOD reports for 5 working days |
| [ ] | `modules.slackReminders`, `modules.digest`, `modules.scoring` | Verification has settled |
| [ ] | `modules.testing` | A tester is named |
| [ ] | `modules.pipelineChecks` | Both repos have CI and the GitHub webhook, or developers are flagged wrongly |

## Ops Portal connections

Add the API settings, then switch each tool from `mock` or `off` to `live` in Admin portal → Ops Connections.
Where to get each key is in `docs/ops-portal.md`, section 3.

| Done | Tool | API settings |
|---|---|---|
| [ ] | Jira | `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN`, `JIRA_PROJECT_KEYS` |
| [ ] | GitHub | `GITHUB_TOKEN`, `GITHUB_REPOS`, and `GITHUB_WEBHOOK_SECRET` with a webhook in each repo |
| [ ] | Deploy button | `GITHUB_RELEASE_TOKEN` |
| [ ] | Slack | `SLACK_BOT_TOKEN` |
| [ ] | Spheronix Calls | `CALLS_API_BASE_URL`, `CALLS_API_KEY` |
| [ ] | Razorpay | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` |
| [ ] | LMS | `LMS_API_BASE_URL`, `LMS_API_KEY` |
