# Deploying the LMS on its own server

GitHub can only deploy **staging**. Production is deployed by you on the server, so no production key is ever on GitHub.

## Set up once (Vishwa)

1. Check there is room for a second copy: `free -m` and `df -h`.
2. Create a user: `sudo adduser --disabled-password deploy`. Create `/srv/lms-staging` and `/srv/lms-passed-staging`, owned by `deploy`.
3. Copy `deploy.sh` and `example.conf` to `/srv/deploy/`. Make `staging.conf` and `production.conf` from the example.
   `deploy` must not be able to edit these files or read `/srv/lms`: `sudo chown -R root /srv/deploy && sudo chmod 755 /srv/deploy/deploy.sh`.
4. Create a separate staging database with made-up data. Put the settings in `/srv/lms-staging/shared/.env`
   (and the live ones in `/srv/lms/shared/.env`, `chmod 600`). Use a different login cookie name on staging.
5. Make a key for GitHub with `ssh-keygen -t ed25519 -f lms-staging`. Add the public key to `/home/deploy/.ssh/authorized_keys` **with this in front**,
   so the key can do nothing except deploy staging:

   ```
   command="/srv/deploy/deploy.sh staging",restrict ssh-ed25519 AAAA...
   ```
6. Run production deploys as the Linux user that already runs the live LMS in PM2 (check with `pm2 ls`); replace `sudo` below with `sudo -iu thatuser` if needed.
7. In Nginx, serve the website from `/srv/lms-staging/current/client/dist` and pass the API to its port.
8. In the LMS repo, copy `.github/workflows/deploy-staging.yml`. Add the variable `STAGING_HOST`, and the secrets `STAGING_SSH_KEY`
   (private key) and `STAGING_KNOWN_HOSTS` (output of `ssh-keyscan your-server`).

## Release to production

After the tester signs off on staging:

```
git tag v2027.01.1 <commit> && git push origin v2027.01.1     # on your computer
sudo /srv/deploy/deploy.sh production v2027.01.1              # on the server
```

It refuses a version that has not passed staging, backs up the database first, and switches back by itself if the new version does not answer.

Go back by hand: `sudo /srv/deploy/deploy.sh production --rollback`. This changes the code only.
To restore data: `pg_restore --clean --if-exists -d "<database address>" /srv/lms/backups/<file>.dump`. Anything saved after the backup is lost, so decide that together.

Database changes must work with the previous version too: add columns in one release and remove old ones in a later release.
