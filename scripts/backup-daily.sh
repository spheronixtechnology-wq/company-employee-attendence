#!/usr/bin/env bash
# Extra daily database backup, on top of Atlas Flex's own automatic daily snapshots.
# Keeps a copy you control (e.g. for a restore after an Atlas account problem).
#
# On the server: crontab -e, then add (2:30 AM IST):
#   30 2 * * * /home/ubuntu/attendance-system/scripts/backup-daily.sh >> /var/log/pm2/backup.log 2>&1
# Needs: mongodump (sudo apt-get install -y mongodb-database-tools, or the MongoDB apt repo on ARM)
# Env (in /home/ubuntu/.backup.env, chmod 600):
#   BACKUP_MONGODB_URI   read-only Atlas user ("backup" role)
#   BACKUP_S3            optional s3://bucket/folder (needs the aws CLI and an instance role); if empty, keeps local copies only
#   KEEP_DAYS            local copies to keep (default 7)
set -Eeuo pipefail
[ -f "$HOME/.backup.env" ] && . "$HOME/.backup.env"
: "${BACKUP_MONGODB_URI:?BACKUP_MONGODB_URI is not set}"
DIR="${BACKUP_DIR:-$HOME/backups}"
KEEP_DAYS="${KEEP_DAYS:-7}"
mkdir -p "$DIR"
FILE="$DIR/attendance-$(date -u +%Y%m%d-%H%M%S).archive.gz"
mongodump --quiet --uri="$BACKUP_MONGODB_URI" --archive="$FILE" --gzip
SIZE=$(wc -c < "$FILE")
[ "$SIZE" -gt 1000 ] || { echo "$(date -Is) backup is empty"; exit 1; }
if [ -n "${BACKUP_S3:-}" ]; then
  aws s3 cp --only-show-errors "$FILE" "$BACKUP_S3/$(basename "$FILE")"
fi
find "$DIR" -name 'attendance-*.archive.gz' -mtime +"$KEEP_DAYS" -delete
echo "$(date -Is) backup ok: $(basename "$FILE") ($((SIZE / 1024)) KB)"
