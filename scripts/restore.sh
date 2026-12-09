#!/bin/sh
# Restores an AdControl database dump (and optionally a storage archive) produced by scripts/backup.sh.
#
#   DATABASE_URL=postgres://… ./scripts/restore.sh backups/adcontrol-db-20260101T000000Z.dump [backups/adcontrol-storage-….tar.gz STORAGE_DIR]
#
# Stop the API and workers first. The target database is overwritten (objects in the dump are dropped and recreated).
# Restore with the same ENCRYPTION_KEY (or keep it in ENCRYPTION_PREVIOUS_KEYS) so stored provider tokens can be read.
set -eu

: "${DATABASE_URL:?DATABASE_URL is required}"
DUMP="${1:?usage: restore.sh <db.dump> [storage.tar.gz storage_dir]}"
[ -f "$DUMP" ] || { echo "No such file: $DUMP" >&2; exit 1; }

if [ "${RESTORE_CONFIRM:-}" != "yes" ]; then
  printf 'This overwrites the database at %s. Type "restore" to continue: ' "$(echo "$DATABASE_URL" | sed 's#//[^@]*@#//***@#')"
  read -r answer
  [ "$answer" = "restore" ] || { echo "Aborted."; exit 1; }
fi

pg_restore --clean --if-exists --no-owner --no-privileges --single-transaction --dbname="$DATABASE_URL" "$DUMP"
echo "✔ database restored from $DUMP"

if [ $# -ge 3 ]; then
  mkdir -p "$3"
  tar -xzf "$2" -C "$3"
  echo "✔ storage restored into $3"
fi
echo "Run the migrations next (node apps/api/dist/cli/migrate.js) in case the dump predates the current schema."
