# Pull request checks

Every pull request to `main` runs two checks. Both must be green before merging.

| Check | What it does |
|---|---|
| `ci` | API tests, code errors (ESLint), the three web builds, browser tests, mobile app tests, and a scan for leaked keys |
| `pr-rules` | The PR title or branch must contain a Jira key, e.g. `SPX-42: add quiz timer` |

`audit` (known problems in packages) and formatting (Prettier) are warnings only for now.

## Set up once on GitHub

1. **Settings → Branches → Add rule** for `main`: require a pull request with 1 approval, require the status
   checks `ci` and `pr-rules`, block force pushes, and do not allow bypassing. GitHub lists a check only after it has
   run once, so open the first pull request before doing this.
2. **Settings → Secrets and variables → Actions**: add `SLACK_CI_WEBHOOK_URL` (a Slack incoming webhook) to get a
   message when CI fails. Without it, CI works but sends nothing.
3. **SonarQube Cloud** (optional until you want it): import the repo at sonarcloud.io and turn off its Automatic Analysis.
   Then add the secret `SONAR_TOKEN` and the variables `SONAR_ORGANIZATION` and `SONAR_PROJECT_KEY`. The `sonar` check starts by itself.
4. Vishwa and Bhagya each need their own GitHub account. GitHub does not let an account approve its own pull request.

## Run the same checks on your computer

```
npm test --prefix apps/api
npm ci && npm run lint
npm run build:all
npm ci --prefix e2e && npm run test:e2e     # uses your installed Chrome
npm test --prefix apps/mobile/employee
```

## Browser tests

They are in `e2e/tests` and use the sample accounts and temporary database from `apps/api/scripts/local_test_server.js`.
They cover login (and a refused one), check-in at and away from the office, leave request and approval, the daily log,
and the daily plan, EOD report and team lead review. When one fails on GitHub, download `browser-test-report` from the run.
