#!/usr/bin/env bash
# Backs up the production MongoDB to private S3 storage. Stops the release if anything goes wrong.
# Env: MONGODB_URI (a read-only "backup" user is enough), BACKUP_S3 (s3://bucket/folder), AWS_* keys, COMMIT.
set -Eeuo pipefail
for name in MONGODB_URI BACKUP_S3 AWS_ACCESS_KEY_ID; do
  [[ -n "${!name:-}" ]] || { echo "::error::$name is not set, so no backup can be made and nothing was released. See docs/releases.md."; exit 1; }
done
FILE="ops-portal-$(date -u +%Y%m%d-%H%M%S)-before-${COMMIT:0:7}.archive.gz"
trap 'rm -f "$FILE"' EXIT
docker run --rm -e MONGODB_URI mongo:7 sh -c 'mongodump --quiet --uri="$MONGODB_URI" --archive --gzip' > "$FILE"
SIZE=$(wc -c < "$FILE")
[[ "$SIZE" -gt 1000 ]] || { echo "::error::The backup is empty, so nothing was released."; exit 1; }
aws s3 cp --only-show-errors "$FILE" "$BACKUP_S3/$FILE"
echo "Backup saved: $FILE ($((SIZE / 1024)) KB)"
