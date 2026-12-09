#!/bin/sh
# AdControl backup: PostgreSQL (custom-format dump) + local creative storage, with retention.
#
#   DATABASE_URL=postgres://… ./scripts/backup.sh
#   docker compose --profile backup run --rm backup
#
# Environment:
#   DATABASE_URL            required
#   BACKUP_DIR              default ./backups
#   STORAGE_DIR             local creative storage to archive (skipped when unset/missing; S3 buckets should use
#                           bucket versioning + lifecycle rules instead)
#   BACKUP_RETENTION_DAYS   default 14
#   BACKUP_S3_URI           optional, e.g. s3://my-bucket/adcontrol – copies each backup there with the aws CLI
#
# Provider tokens inside the dump stay encrypted (AES-256-GCM). Keep ENCRYPTION_KEY backed up separately from the
# dumps: without it the stored Meta/Google tokens cannot be decrypted (accounts would need to be reconnected).
set -eu

: "${DATABASE_URL:?DATABASE_URL is required}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION="${BACKUP_RETENTION_DAYS:-14}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"

umask 077
mkdir -p "$BACKUP_DIR"

DB_FILE="$BACKUP_DIR/adcontrol-db-$STAMP.dump"
echo "→ dumping database to $DB_FILE"
pg_dump --format=custom --no-owner --no-privileges --file="$DB_FILE.partial" "$DATABASE_URL"
mv "$DB_FILE.partial" "$DB_FILE"
pg_restore --list "$DB_FILE" > /dev/null   # verifies the archive is readable
echo "✔ database dump verified ($(du -h "$DB_FILE" | cut -f1))"

if [ -n "${STORAGE_DIR:-}" ] && [ -d "$STORAGE_DIR" ]; then
  ST_FILE="$BACKUP_DIR/adcontrol-storage-$STAMP.tar.gz"
  echo "→ archiving $STORAGE_DIR to $ST_FILE"
  tar -czf "$ST_FILE.partial" -C "$STORAGE_DIR" .
  mv "$ST_FILE.partial" "$ST_FILE"
  echo "✔ storage archived ($(du -h "$ST_FILE" | cut -f1))"
fi

if [ -n "${BACKUP_S3_URI:-}" ]; then
  if command -v aws > /dev/null 2>&1; then
    for f in "$BACKUP_DIR"/adcontrol-*-"$STAMP".*; do aws s3 cp --only-show-errors "$f" "$BACKUP_S3_URI/$(basename "$f")"; done
    echo "✔ copied to $BACKUP_S3_URI"
  else
    echo "! BACKUP_S3_URI is set but the aws CLI is not installed; skipped the off-site copy" >&2
  fi
fi

find "$BACKUP_DIR" -maxdepth 1 -name 'adcontrol-*' -type f -mtime +"$RETENTION" -print -delete | sed 's/^/  removed /'
echo "✔ backup $STAMP complete"
