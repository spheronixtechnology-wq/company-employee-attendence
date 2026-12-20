#!/usr/bin/env bash
# Deploys a Node + PM2 app (made for the LMS) on its server, with a backup, a check and automatic switch-back.
#
#   deploy.sh staging <commit>       started by GitHub on every merge to main
#   deploy.sh production <tag>       started by hand on the server, with a version that already passed staging
#   deploy.sh production --rollback  goes back to the previous version
#
# Settings are read from <environment>.conf next to this script (see example.conf).
set -Eeuo pipefail

ENVIRONMENT="${1:-}"
VERSION="${2:-${SSH_ORIGINAL_COMMAND:-}}" # GitHub's key may only run "deploy.sh staging"; the commit arrives here
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

say() { echo "[$(date +%H:%M:%S)] $*"; }
fail() { echo "ERROR: $*" >&2; exit 1; }

[[ "$ENVIRONMENT" == staging || "$ENVIRONMENT" == production ]] || fail "Use: deploy.sh staging|production <version>"
[[ "$VERSION" == --rollback || "$VERSION" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$ ]] || fail "Give one commit or tag."
[[ -f "$HERE/$ENVIRONMENT.conf" ]] || fail "$HERE/$ENVIRONMENT.conf is missing. Copy example.conf and fill it in."
# shellcheck disable=SC1090
source "$HERE/$ENVIRONMENT.conf"
for name in APP_ROOT REPO_URL SERVER_DIR CLIENT_DIR PM2_APP PM2_SCRIPT HEALTH_URL PAGE_URL PASSED_DIR; do
  [[ -n "${!name:-}" ]] || fail "$name is empty in $ENVIRONMENT.conf"
done
KEEP_RELEASES="${KEEP_RELEASES:-5}"
BACKUP_DAYS="${BACKUP_DAYS:-14}"
CHECK_TRIES="${CHECK_TRIES:-20}"

mkdir -p "$APP_ROOT/releases" "$APP_ROOT/shared" "$APP_ROOT/backups" "$PASSED_DIR"
ENV_FILE="$APP_ROOT/shared/.env"
[[ -f "$ENV_FILE" ]] || fail "$ENV_FILE is missing. Put the app's settings there."

# Only one deploy at a time.
mkdir "$APP_ROOT/.deploying" 2>/dev/null || fail "Another deploy is running. If it crashed, remove $APP_ROOT/.deploying"
trap 'rmdir "$APP_ROOT/.deploying"' EXIT

current() { [[ -L "$APP_ROOT/current" ]] && readlink "$APP_ROOT/current" || true; }
point_to() { ln -sfn "$1" "$APP_ROOT/current.new" && mv -Tf "$APP_ROOT/current.new" "$APP_ROOT/current"; }
restart() { # delete + start, because "reload" keeps running from the old folder
  pm2 delete "$PM2_APP" >/dev/null 2>&1 || true
  (cd "$APP_ROOT/current/$SERVER_DIR" && pm2 start "$PM2_SCRIPT" --name "$PM2_APP" >/dev/null) && pm2 save >/dev/null
}
healthy() {
  local i
  for ((i = 1; i <= CHECK_TRIES; i++)); do
    if curl -fsS -m 10 "$HEALTH_URL" >/dev/null 2>&1 && curl -fsS -m 10 "$PAGE_URL" >/dev/null 2>&1; then return 0; fi
    sleep "${CHECK_SLEEP:-3}"
  done
  return 1
}

PREVIOUS="$(current)"

if [[ "$VERSION" == --rollback ]]; then
  TARGET="$(cat "$APP_ROOT/previous" 2>/dev/null || true)"
  [[ -n "$TARGET" && -d "$TARGET" ]] || fail "There is no previous version to go back to."
  say "Going back to $(basename "$TARGET")"
  point_to "$TARGET"; restart
  healthy || fail "The previous version does not answer either. Check: pm2 logs $PM2_APP"
  [[ -n "$PREVIOUS" ]] && echo "$PREVIOUS" > "$APP_ROOT/previous"
  say "Done. The database was not changed; restore a backup only if the data is wrong."
  exit 0
fi

say "Getting $VERSION"
[[ -d "$APP_ROOT/repo.git" ]] || git clone -q --mirror "$REPO_URL" "$APP_ROOT/repo.git"
git -C "$APP_ROOT/repo.git" fetch -q --prune --tags origin
SHA="$(git -C "$APP_ROOT/repo.git" rev-parse --verify -q "$VERSION^{commit}")" || fail "$VERSION was not found in the repo."
git -C "$APP_ROOT/repo.git" merge-base --is-ancestor "$SHA" main || fail "$VERSION is not on main."
if [[ "$ENVIRONMENT" == production && ! -f "$PASSED_DIR/$SHA" ]]; then
  fail "$VERSION has not passed staging, so it cannot go to production."
fi

RELEASE="$APP_ROOT/releases/$SHA"
if [[ ! -f "$RELEASE/.built" ]]; then
  say "Building"
  rm -rf "$RELEASE" && mkdir -p "$RELEASE"
  git -C "$APP_ROOT/repo.git" archive "$SHA" | tar -x -C "$RELEASE"
  for dir in $(printf '%s\n' "$SERVER_DIR" "$CLIENT_DIR" | sort -u); do
    (cd "$RELEASE/$dir" && npm ci --include=dev)
  done
  ln -sfn "$ENV_FILE" "$RELEASE/$SERVER_DIR/.env"
  [[ ! -d "$RELEASE/$SERVER_DIR/prisma" ]] || (cd "$RELEASE/$SERVER_DIR" && npx prisma generate)
  (cd "$RELEASE/$CLIENT_DIR" && npm run build)
  touch "$RELEASE/.built"
fi

if [[ "$ENVIRONMENT" == production ]]; then
  DATABASE_URL="$(sed -n 's/^DATABASE_URL=//p' "$ENV_FILE" | tail -1 | tr -d "\"'\r")"
  [[ -n "$DATABASE_URL" ]] || fail "DATABASE_URL is missing in $ENV_FILE, so no backup can be made."
  BACKUP="$APP_ROOT/backups/$(date +%Y%m%d-%H%M%S)-before-${SHA:0:7}.dump"
  say "Backing up the database"
  # Prisma's ?schema=... is not understood by pg_dump
  (umask 077 && pg_dump --format=custom --file="$BACKUP" "${DATABASE_URL%%\?*}") || fail "The backup failed, so nothing was deployed."
  [[ -s "$BACKUP" ]] || fail "The backup is empty, so nothing was deployed."
  if [[ -n "${BACKUP_S3:-}" ]]; then aws s3 cp --only-show-errors "$BACKUP" "$BACKUP_S3/" || fail "The backup could not be copied to S3, so nothing was deployed."; fi
fi

if [[ -d "$RELEASE/$SERVER_DIR/prisma" ]]; then
  say "Updating the database"
  (cd "$RELEASE/$SERVER_DIR" && npx prisma migrate deploy) || fail "The database update failed. The old version is still running."
fi

say "Switching over"
point_to "$RELEASE"
if restart && healthy; then
  [[ -z "$PREVIOUS" || "$PREVIOUS" == "$RELEASE" ]] || echo "$PREVIOUS" > "$APP_ROOT/previous"
  [[ "$ENVIRONMENT" != staging ]] || touch "$PASSED_DIR/$SHA"
else
  if [[ -n "$PREVIOUS" && "$PREVIOUS" != "$RELEASE" ]]; then
    say "The new version does not answer. Switching back."
    point_to "$PREVIOUS"; restart || true
    if healthy; then fail "$VERSION failed its check. The previous version is running again."; fi
    fail "$VERSION failed, and the previous version does not answer either. Check: pm2 logs $PM2_APP"
  fi
  fail "$VERSION does not answer and there is no previous version. Check: pm2 logs $PM2_APP"
fi

# Tidy up: keep the newest releases plus the running and previous ones; drop old backups.
KEEP_A="$(current)"; KEEP_B="$(cat "$APP_ROOT/previous" 2>/dev/null || true)"
ls -1dt "$APP_ROOT"/releases/*/ 2>/dev/null | tail -n "+$((KEEP_RELEASES + 1))" | while read -r old; do
  old="${old%/}"
  [[ "$old" == "$KEEP_A" || "$old" == "$KEEP_B" ]] || rm -rf "$old"
done
find "$APP_ROOT/backups" -name '*-before-*.dump' -mtime "+$BACKUP_DAYS" -delete

say "Done: $ENVIRONMENT is running ${SHA:0:7}"
