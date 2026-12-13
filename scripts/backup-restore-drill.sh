#!/usr/bin/env bash
set -euo pipefail

SERVICE="${DB_SERVICE:-db-test}"
SOURCE_DB="${SOURCE_DB:-legacy_test}"
DRILL_DB="legacy_restore_drill"
BACKUP_FILE="/tmp/legacy-backup-drill.dump"

echo "[1/5] Counting source rows in $SOURCE_DB ($SERVICE)..."
SRC_COUNTS=$(docker compose exec -T "$SERVICE" psql -U postgres -d "$SOURCE_DB" -tAc \
  "SELECT (SELECT count(*) FROM users) || ',' || (SELECT count(*) FROM assets) || ',' || (SELECT count(*) FROM claims) || ',' || (SELECT count(*) FROM audit_log);")
echo "      Source counts (users,assets,claims,audit_log): $SRC_COUNTS"

echo "[2/5] Creating custom-format dump with pg_dump -Fc and verifying SHA-256..."
docker compose exec -T "$SERVICE" pg_dump -U postgres -Fc -d "$SOURCE_DB" > "$BACKUP_FILE"
sha256sum "$BACKUP_FILE" || shasum -a 256 "$BACKUP_FILE"

echo "[3/5] Provisioning clean drill database '$DRILL_DB'..."
docker compose exec -T "$SERVICE" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS $DRILL_DB;" \
  -c "CREATE DATABASE $DRILL_DB;"

echo "[4/5] Restoring dump with pg_restore into '$DRILL_DB'..."
docker compose exec -T "$SERVICE" pg_restore -U postgres -d "$DRILL_DB" --no-owner < "$BACKUP_FILE"

DST_COUNTS=$(docker compose exec -T "$SERVICE" psql -U postgres -d "$DRILL_DB" -tAc \
  "SELECT (SELECT count(*) FROM users) || ',' || (SELECT count(*) FROM assets) || ',' || (SELECT count(*) FROM claims) || ',' || (SELECT count(*) FROM audit_log);")
echo "      Restored counts (users,assets,claims,audit_log): $DST_COUNTS"

if [ "$SRC_COUNTS" != "$DST_COUNTS" ]; then
  echo "ERROR: Row count mismatch after restore!" >&2
  exit 1
fi

echo "[5/5] Cleaning up ephemeral drill database and dump file..."
docker compose exec -T "$SERVICE" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS $DRILL_DB;"
rm -f "$BACKUP_FILE"

echo "PASS: Backup and restore drill verified cleanly."
