# Before real people use it (Milestone 6)

Tick each line with a name and a date. Stop at the first one that fails. Nothing here has been done on a real server yet.

## 1. On your computer, with real MongoDB

- [ ] `npm install`, then `npm test` in `apps/api`: all pass
- [ ] `npm test` in `e2e`: all pass

## 2. Staging

Set it up with `docs/staging.md`. It refuses to start with the live database, a live payment key or without its own addresses.

- [ ] The three websites open, and an admin, a manager and an employee can log in
- [ ] `node scripts/release/smoke.js --api <address> --pages <addresses>` passes
- [ ] Check-in on a real Android phone at the office: accepted. From 500 m away: refused
- [ ] The phone app closes the day after you really leave the office, and not while you are inside
- [ ] The office Wi-Fi check sees the office address, and mobile data shows another one (deployment guide, step 5)
- [ ] An invitation and a password link arrive by email and open the staging site
- [ ] One person stays checked in overnight: closed at 6:30 pm, absent people marked, no errors in the log
- [ ] The employee website can be installed on an Android phone and an iPhone

## 3. Backup and restore

- [ ] Take a backup of the live database: `scripts/backup-daily.sh`
- [ ] Restore it into a new, private database that only you can reach: `mongorestore --uri='<new database>' --archive=<file> --gzip`
- [ ] Compare them: `MONGODB_URI=<live, read-only user> RESTORED_URI=<copy> node src/scripts/compare_databases.js`
- [ ] Write down how long the restore took. Delete the copy afterwards, because it holds real people's data

## 4. The live system, before the update

- [ ] `node src/scripts/production_check.js` on the live server. Everything under "FIX FIRST" is solved
- [ ] Two admins have an authenticator and their recovery codes
- [ ] A lawyer has read the privacy notice (`PRIVACY_AND_DPDP_READINESS.md`)
- [ ] People know what changes (deployment guide, "Tell people first")

## 5. The day itself

- [ ] After 7 pm, when everyone is checked out: backup, then the steps of the deployment guide
- [ ] `/health/ready` and the smoke check pass
- [ ] Next morning: the first ten check-ins look right on Attendance Records

## If something goes wrong

Go back with `docs/releases.md`. The version on `main` was started on data written by this version, on a test database, and
its pages answered. What the old version does with new data:

| Data | In the old version |
|---|---|
| Cancelled leave | Shown as "cancelled". The days are free again |
| Work-from-home days | Count as present. The request itself is not shown |
| Personal shifts, announcements, new settings | Not used, but kept |
| Names | Full names are shown |

Do not go back after `MFA_ENCRYPTION_KEY` was set: the old version cannot read those authenticator secrets.

## Known faults in packages

`npm audit --omit=dev` on 22 December:

| Package | Level | What to do |
|---|---|---|
| `mongodb` and `mongoose` 8 | Critical | Fixed by Mongoose 9. It is ready on the branch `engineering/mongoose-9` and waits for a test with real MongoDB. Until then, never build `MONGODB_URI` from text that someone else can write |
| `unzipper` and `uuid`, used by `exceljs` | High | The API only writes Excel files with it and never opens a file from outside, so the fault cannot be reached. Watch for a new `exceljs` |
| `@simplewebauthn/server` 13 | Low | About certificates of the fingerprint device, which this app does not ask for. Upgrade to 14 later |
| Websites | None | |
