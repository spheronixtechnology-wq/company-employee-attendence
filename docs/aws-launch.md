# Launch on AWS (Step 1 of the architecture plan)

The code changes for Step 1 are done. What is left needs your AWS, Atlas, GitHub and admin accounts,
so it is listed here in order. Tick each line; the last one is the gate before Step 2.

| | Task | Where |
|---|---|---|
| [ ] | Rotate or revoke the two exposed partner API keys (`05df7a…`, `62a559…`) | Admin website → Integrations |
| [ ] | Set `MFA_ENCRYPTION_KEY` (`openssl rand -hex 32`) and keep a copy in a safe place. Without it, authenticator secrets are stored unencrypted | Server |
| [ ] | Make the first admin with `npm run seed` (see `docs/engineering/DEPLOYMENT_GUIDE.md`). You choose the password; it is never printed and must be changed at the first login | Server |
| [ ] | Create the Atlas Flex database (Mumbai) and a staging database on Atlas Free | MongoDB Atlas |
| [ ] | Create the EC2 server and run `deploy.sh` | AWS |
| [ ] | Set up email (SMTP) and send a test from the admin website | AWS SES or your mail provider |
| [ ] | Fill in the 2027 holidays (the national list is added automatically; add your state's days) | Admin website → Holidays & Hours |
| [ ] | Set office hours, and shifts for any team with different hours | Admin website → Holidays & Hours |
| [ ] | Turn on uptime and error alerts | UptimeRobot + Slack |
| [ ] | Two weeks of daily use by our staff, then review | — |

## 1. Database: MongoDB Atlas Flex (Mumbai)

1. Atlas → **Create cluster → Flex**, provider AWS, region **Mumbai (ap-south-1)**. Name it `attendance-prod`.
2. **Database Access**: create user `api` (role *readWrite* on `attendance`) and user `backup` (role *backup*).
3. **Network Access**: add the EC2 server's Elastic IP only. Do not allow `0.0.0.0/0`.
4. Copy the connection string into `MONGODB_URI` in `apps/api/.env` on the server, database name `attendance`.
5. Billing → **Alerts**: add an alert at **$15/month** (the plan says Flex can climb to $30 under heavy use).
6. Backups: Flex keeps daily snapshots automatically. For a copy you control, see *Extra backup* below.
7. Staging: a separate **Free (M0)** cluster, database name must contain `staging` (the API refuses to start otherwise).

Moving existing data: `mongodump --uri "<old>" --archive=old.gz --gzip` then `mongorestore --uri "<atlas>" --archive=old.gz --gzip --nsInclude 'attendance.*'`.

## 2. Server: EC2 t4g.medium (Mumbai)

1. EC2 → Launch instance: **Ubuntu 24.04 LTS (64-bit Arm)**, type **t4g.medium**, 30 GB **gp3** disk, region **ap-south-1**.
2. Security group: inbound 22 (your office IP only), 80 and 443 (anywhere).
3. Allocate an **Elastic IP** and attach it. Point these DNS A records at it:
   `api`, `admin`, `manager`, `employee` `.spheronixtechnology.in`.
4. SSH in as `ubuntu` and run:
   ```bash
   curl -fsSLO https://raw.githubusercontent.com/spheronixtechnology-wq/company-employee-attendence/main/deploy.sh
   bash deploy.sh          # first run creates apps/api/.env and stops
   nano /home/ubuntu/attendance-system/apps/api/.env   # NODE_ENV=production, MONGODB_URI, secrets, SMTP_*, ALERT_SLACK_WEBHOOK_URL
   bash deploy.sh          # second run gets SSL and starts the API
   ```
   (A private repo needs a read-only deploy key on the server, or clone it once by hand into `/home/ubuntu/attendance-system`.)
5. Save money: after the trial weeks, buy a **1-year Compute Savings Plan** for the instance (about a third cheaper).

### Websites and updates

The websites are built on GitHub, not on the server (they need ~4 GB of memory to build).

1. Make a deploy key pair: `ssh-keygen -t ed25519 -f deploy_ec2 -N ""`. Add `deploy_ec2.pub` to `/home/ubuntu/.ssh/authorized_keys` on the server.
2. GitHub → repo → Settings → Secrets → Actions: `EC2_HOST` (Elastic IP) and `EC2_SSH_KEY` (contents of `deploy_ec2`). Delete the local private key afterwards.
3. Settings → Environments → **production** → add yourself as a required reviewer.
4. Actions → **Deploy to EC2** → Run workflow. It builds the three websites, copies them, updates the API, reloads PM2 and checks `/health`.

The existing **Release to production** workflow still targets Render. Once the EC2 server is live, use **Deploy to EC2** and switch off the Render service.

### Staging on the same server (optional)

```bash
git clone <repo> /home/ubuntu/attendance-staging
cd /home/ubuntu/attendance-staging/apps/api && npm ci --omit=dev
cp .env.example .env   # APP_ENV=staging, the Atlas *Free* staging database, PORT=5100
cd /home/ubuntu/attendance-system && pm2 start ecosystem.config.json --only attendance-api-staging && pm2 save
```
Add an Nginx server block for `staging-api.…` that proxies to port 5100.

## 3. Email

Any SMTP service works (see `apps/api/.env.example`). With **Amazon SES** in Mumbai:

1. SES → **Verified identities** → add the domain `spheronixtechnology.in` and add the DKIM records it shows to DNS.
2. **Request production access** (new accounts can only email verified addresses until then).
3. SES → **SMTP settings** → create SMTP credentials. Put them in `SMTP_USER` / `SMTP_PASS`, with `SMTP_HOST=email-smtp.ap-south-1.amazonaws.com`.
4. Admin website → **My Profile** → *Email sending* → **Send me a test email**.

## 4. Monitoring (free)

- **Uptime**: [UptimeRobot](https://uptimerobot.com) free plan → HTTP monitor on `https://api.spheronixtechnology.in/health` every 5 minutes, alert by email/Slack.
- **Errors**: create a Slack incoming webhook for an `#attendance-alerts` channel and set `ALERT_SLACK_WEBHOOK_URL`. Server errors and crashes are posted there (the same error at most once every 10 minutes). PM2 restarts the API after a crash.
- **Logs**: `pm2 logs attendance-api`; rotated at 20 MB, 14 files kept.

## 5. Extra backup (optional)

Atlas Flex already keeps daily snapshots. For your own copy:

```bash
sudo apt-get install -y mongodb-database-tools     # or the MongoDB apt repo on ARM
cat > ~/.backup.env <<'X'
BACKUP_MONGODB_URI=mongodb+srv://backup:...@.../attendance
KEEP_DAYS=7
X
chmod 600 ~/.backup.env
crontab -e   # 30 2 * * * /home/ubuntu/attendance-system/scripts/backup-daily.sh >> /var/log/pm2/backup.log 2>&1
```

Restore: `mongorestore --uri "<atlas>" --archive=<file> --gzip --drop`.

## 6. Phone app push notifications

The phone app now registers for push notifications after login. Rebuild it with EAS
(`cd apps/mobile/employee && npx expo install --check && eas build -p android`) and install the new build.
Android 13+ asks each person to allow notifications once.
