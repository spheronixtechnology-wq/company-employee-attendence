# Production releases

Production changes only when you approve it, after a backup, and goes back by itself if the new version does not work.

## Set up once

1. **Render:** on each production service, Settings → **Auto-Deploy: No**. Note each service id (`srv-...` in its address).
   Account Settings → API Keys → create a key.
2. **Backup storage:** a private S3 bucket. Add a lifecycle rule that deletes files after 14 days. Create an AWS key that can only write to this bucket.
3. **MongoDB:** create a user with the `backup` role only. GitHub's machines must be able to reach the database. In Atlas that means allowing access from
   anywhere, which makes the password the only protection, so use a long random one.
4. **GitHub → Settings → Environments → New: `production`.** Do this **before** the first release:
   - Required reviewers: you
   - Deployment branches: `main` only
   - Environment secrets: `RENDER_API_KEY`, `BACKUP_MONGODB_URI`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`
   - Put these **only** here, never under "Repository secrets", where any branch could use them.
5. **GitHub variables:** `RENDER_API_SERVICE`, `RENDER_PORTAL_SERVICES` (comma list), `PRODUCTION_API_URL`, `PRODUCTION_PAGES` (comma list),
   `BACKUP_S3` (like `s3://spheronix-backups/ops-portal`), `AWS_REGION`.

Required reviewers are free on a public repo. If this repo becomes private, they need a paid GitHub plan; check this before switching.

## Release

1. Staging is green and the tester finished the run in `docs/qa`.
2. Actions → **Release to production** → Run workflow. Enter who tested it.
3. You get a request to approve. Check the version, then approve.
4. It backs up, deploys the API and then the portals, checks them, tags the release (like `v2027.01.1`) and writes the release notes.

It stops before changing anything if the version is not on `main`, has not passed staging, or the backup fails.

## Something is wrong after a release

Actions → **Roll back production**. This brings back the version before. It does not change data.

To restore data, which loses everything saved since the backup, so decide it together:
`mongorestore --uri="<database address>" --archive=<file> --gzip --drop`. Try it on the staging database first.

## Rehearse once

On a quiet evening: release a tiny change, roll it back, then restore a backup into the staging database. A backup nobody has restored is only a hope.

## Rules

- Database changes must also work with the previous version: add in one release, remove in a later one.
- `deploy.sh`, `nginx.conf` and `ecosystem.config.json` are for the AWS launch in `docs/aws-launch.md`, not for Render.
- The LMS has its own steps in `templates/ec2-deploy/README.md`.
