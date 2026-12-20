# Pull request checks

Every pull request to `main` runs two checks. Both must be green before merging.

| Check | What it does |
|---|---|
| `ci` | API tests, the three web builds, mobile app tests, and a scan for leaked keys |
| `pr-rules` | The PR title or branch must contain a Jira key, e.g. `SPX-42: add quiz timer` |

`audit` (known problems in packages) is a warning only for now.

## Set up once on GitHub

1. **Settings → Branches → Add rule** for `main`: require a pull request with 1 approval, require the status
   checks `ci` and `pr-rules`, block force pushes, and do not allow bypassing. GitHub lists a check only after it has
   run once, so open the first pull request before doing this.
2. **Settings → Secrets and variables → Actions**: add `SLACK_CI_WEBHOOK_URL` (a Slack incoming webhook) to get a
   message when CI fails. Without it, CI works but sends nothing.
3. Vishwa and Bhagya each need their own GitHub account. GitHub does not let an account approve its own pull request.

## Run the same checks on your computer

```
npm test --prefix apps/api
npm run build:all
npm test --prefix apps/mobile/employee
```
