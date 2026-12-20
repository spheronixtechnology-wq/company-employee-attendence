# Staging

A copy of the portals with made-up data. Every merge to `main` goes there by itself, so testers can check it before production.

## Set up once

1. **Check the cost:** this adds one API service and three static sites on Render. A free API service sleeps when unused, so its first answer is slow and
   its scheduled jobs do not run while it sleeps.
2. **Database:** create a new MongoDB database whose name contains `staging`, for example `attendance_staging`. Never copy real staff data into it.
3. **Render → New → Blueprint:** pick this repo and set the blueprint path to `render.staging.yaml`. Enter `MONGODB_URI` when asked.
   If Render changes an address, correct it in `render.staging.yaml`.
4. **Sample data**, from your computer (Git Bash):
   ```
   MONGODB_URI='<staging address>' OPS_DEMO_PASSWORD='<choose one>' npm run seed:ops-demo
   ```
   Log in as `admin@demo.spheronix.local`, `chandra@demo.spheronix.local` (manager) or `vishwa@demo.spheronix.local` (employee).
5. **GitHub → Settings → Secrets and variables → Actions**
   - Variable `STAGING_API_URL`: `https://spheronix-staging-api.onrender.com`
   - Variable `STAGING_PAGES`: the three portal addresses, separated by commas
   - Secrets `STAGING_SMOKE_EMAIL` and `STAGING_SMOKE_PASSWORD`: the demo admin login

## What protects real people

With `APP_ENV=staging` the API **refuses to start** if the database name does not contain staging, test or demo, if it has a live Razorpay key, a shared
login cookie, or the production file bucket. Jira, GitHub, Slack and the other tools run on sample data even if someone sets them to live.
To try real Slack messages, set `STAGING_LIVE_TOOLS=slack` with a bot that can only reach a test channel.

## What runs by itself

- **After each merge:** the `Staging` workflow waits until the new version is running, checks the API, the three portals and a login, then tells Slack.
- **Every night at 2 AM:** the full browser tests run on a fresh temporary copy, and staging gets a quick check. They do not run *on* staging,
  because they need an empty database each time.

If staging is broken, open the service in Render and choose an earlier deploy → **Rollback**.

The LMS staging site is set up with `templates/ec2-deploy`.
