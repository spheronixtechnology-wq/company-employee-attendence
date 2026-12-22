# Deploying the security update (Milestone 1)

Do this on staging first, then on production. Nothing here has been run on either yet.
General steps are in `docs/staging.md`, `docs/releases.md` (Render) and `docs/aws-launch.md` (AWS).

## Tell people first

- **Admins** set up an authenticator app at their next sign-in and get ten recovery codes to keep safe.
  Have two admins do this, so each can help the other.
- **Managers** can no longer change the check-in method, offices or Wi-Fi, unless an admin turns on
  **Manager Permissions → Edit check-in settings** for them. The same applies to changing attendance times.
- **People with a temporary password** choose their own at the next website sign-in.
- **A double tap** on check-in may show a short "please wait" message. The first tap still counts.

- **Employees and managers** read a privacy notice once at their next sign-in.
- **Phone app:** publish the new version together with the API. The installed version still works, but if the server
  refuses a wrong "left the office" report, it stops following the position until the app is started again.

## 1. Back up

Take a backup of the database and restore it once into staging, so you know it works.

## 2. Look for duplicate attendance records

Run this where `MONGODB_URI` points to the database you want. It changes nothing.

```bash
cd apps/api
node src/scripts/attendance_unique_index.js --report=duplicates.json
```

Check the database name it prints. The report holds attendance data about real people: keep it private and
delete it afterwards.

## 3. Deploy the new version

- Any new server needs the environment values in `apps/api/.env.example`.
- On AWS, copy the new `nginx.conf` to the server and run `sudo nginx -t` before reloading. This version has not
  been tried on a server, so do it on staging first.
- Leave `MFA_ENCRYPTION_KEY` empty for now. See step 6.

## 4. Turn on "one record per person per day"

Until this is done the API logs a warning at start. Double taps are already stopped by the API itself.

```bash
node src/scripts/attendance_unique_index.js --apply --backup-done --confirm-db=<database name>
```

- Empty duplicates move to the collection `attendances_set_aside`. Nothing is deleted.
- If two records for one day both hold real data, it stops. Someone must choose, because this can affect pay:
  add `--keep=<id>,<id>`.
- To undo it: `node src/scripts/attendance_unique_index.js --rollback --confirm-db=<database name>`.

## 4b. Complete the names, and look at old leave

People added before this version show without their last name. Look first, then apply:

```bash
node src/scripts/full_names.js
node src/scripts/full_names.js --apply --backup-done --confirm-db=<database name>
```

Undo with `--rollback --confirm-db=<database name>`.

Leave used to take weekends and holidays from the balance. This lists such leave and changes nothing. HR decides:

```bash
node src/scripts/leave_days_report.js --year=2026
```

## 5. Check

1. `/health` answers and shows the new version. `/health/ready` answers "Ready", which means that the database works too.
2. An admin signs in, sets up the authenticator and reaches the dashboard.
3. A manager without the permission sees the check-in settings as read-only.
4. An employee checks in and out.

### Check the office address

The Wi-Fi check only works if the API sees the visitor's own address.

1. In the office, open the admin website → **WiFi / IP Settings**, and note the address it detects.
2. Open a "what is my IP" website on the same computer. The two must be the same.
3. Repeat with a phone on mobile data. The address must be different.
4. Remove any allowed address that is not the office. Older versions could add the server's own address by mistake.

If both show the same address, the API is seeing a proxy. Do not use Wi-Fi check-in until that is fixed. Behind
Cloudflare or Render, set `TRUST_CLOUDFLARE=true` and check again. Never set it on a server that people
can reach without going through Cloudflare, because then anyone can send a made-up address.

## 6. Encrypt authenticator secrets, once you are sure you will not roll back

```bash
openssl rand -hex 32     # set the result as MFA_ENCRYPTION_KEY and restart the API
```

- Keep a copy of the key in your password manager. If it is lost, everyone has to set up two-step login again.
- Each secret is encrypted the next time that person signs in with a code.
- **The old version cannot read encrypted secrets.** That is why this comes last. If you roll back after this step,
  every manager who has signed in since must set up a new authenticator.

## Rolling back

| Part | How | Note |
|---|---|---|
| API and websites | Roll back both together as described in `docs/releases.md` | Before step 6 nothing else is needed |
| Attendance index | It can stay. To remove it, use `--rollback` from step 4 | |
| Manager permissions | Nothing to do | The old version ignores the new setting, so managers can change company settings again |
| Two-step login for admins | Nothing to do | The old version does not ask admins for a code |

## New system: the first admin

```bash
SEED_ADMIN_EMAIL='you@example.com' SEED_ADMIN_PASSWORD='<12 characters or more>' npm run seed -- --confirm-db=<database name>
```

Put a space before the command so the password does not stay in the shell history. It must be changed at the
first sign-in. Running the command again never changes an existing account.

## If the only admin loses their phone and recovery codes

```bash
cd apps/api
node src/scripts/reset_admin_mfa.js --email=<admin email> --confirm-db=<database name>
```

If there is another admin, they can do this from **Manager Permissions** instead.
