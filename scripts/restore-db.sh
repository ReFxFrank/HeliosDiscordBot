#!/usr/bin/env bash
#
# Restore a gzipped pg_dump (made by the `backup` compose service) into the
# running Postgres container, replacing the current `public` schema.
#
#   # 1. List available backups
#   docker compose --profile apps exec backup ls -lh /backups
#
#   # 2. Copy one out of the volume
#   docker compose --profile apps cp backup:/backups/refx-YYYYMMDD-HHMMSS.sql.gz .
#
#   # 3. Stop the apps so nothing writes mid-restore, then restore
#   docker compose --profile apps stop bot web
#   bash scripts/restore-db.sh refx-YYYYMMDD-HHMMSS.sql.gz
#   docker compose --profile apps start bot web
#
# Safety, in order (docs/BACKUPS.md):
#   1. The file must be an intact gzip ending in pg_dump's "dump complete"
#      trailer, so an empty or cut-short dump is refused before anything runs.
#   2. scripts/verify-backup.sh replays it into a throwaway container first
#      (skip with SKIP_VERIFY=1 if Docker can't start one).
#   3. The drop, the replay and a final sanity check run in ONE transaction
#      with ON_ERROR_STOP: any error rolls everything back and the current
#      database is left exactly as it was.
set -euo pipefail

FILE="${1:?usage: scripts/restore-db.sh <backup.sql.gz>}"
[ -f "$FILE" ] || { echo "No such file: $FILE" >&2; exit 1; }
FILE="$(cd "$(dirname "$FILE")" && pwd)/$(basename "$FILE")"

cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"

# Same names compose uses: the shell's value, else .env, else the default.
from_env_file() {
  local v
  v="$(sed -n "s/^$1=//p" .env 2>/dev/null | tail -1 | tr -d '\r')"
  v="${v%\"}"; v="${v#\"}"
  printf '%s' "$v"
}
DB_USER="${POSTGRES_USER:-$(from_env_file POSTGRES_USER)}"
DB_USER="${DB_USER:-refx}"
DB_NAME="${POSTGRES_DB:-$(from_env_file POSTGRES_DB)}"
DB_NAME="${DB_NAME:-refx}"
COMPOSE=(docker compose -f docker-compose.yml -f docker-compose.prod.yml)

# ── 1. Is this a complete dump? ──────────────────────────────────────────────
case "$FILE" in
  *.age)
    echo "This is an age-encrypted offsite copy. Decrypt it first, on a machine" >&2
    echo "that has the private key (docs/BACKUPS.md):" >&2
    echo "  age -d -i age-key.txt -o refx-....sql.gz $(basename "$FILE")" >&2
    exit 1
    ;;
esac
gzip -t "$FILE" 2>/dev/null || { echo "FAIL: $FILE is not an intact gzip file; nothing changed." >&2; exit 1; }
if ! gunzip -c "$FILE" | tail -n 20 | grep 'PostgreSQL database dump complete' >/dev/null; then
  echo "FAIL: $FILE does not end with pg_dump's 'dump complete' trailer (empty or cut short); nothing changed." >&2
  exit 1
fi

# ── 2. Restore drill in a throwaway container ────────────────────────────────
if [ "${SKIP_VERIFY:-0}" != 1 ]; then
  echo "▸ Test-restoring into a throwaway container first (SKIP_VERIFY=1 skips this)"
  bash scripts/verify-backup.sh "$FILE" || {
    echo "FAIL: the dump does not restore cleanly; the live database was not touched." >&2
    exit 1
  }
fi

echo
echo "About to REPLACE database '$DB_NAME' (role '$DB_USER') with: $FILE"
echo "If anything fails, the whole restore rolls back and nothing changes."
read -r -p "Type the database name to confirm: " CONFIRM
[ "$CONFIRM" = "$DB_NAME" ] || { echo "Aborted."; exit 1; }

# ── 3. Drop + replay + check in one transaction ──────────────────────────────
# The check runs before COMMIT, so a dump that replays but is missing the core
# tables is rolled back too. The dump sets search_path to '', hence the fully
# qualified names.
{
  echo 'BEGIN;'
  echo 'DROP SCHEMA public CASCADE;'
  echo 'CREATE SCHEMA public;'
  gunzip -c "$FILE"
  cat <<'SQL'
DO $restore_check$
BEGIN
  IF to_regclass('public."Guild"') IS NULL THEN
    RAISE EXCEPTION 'restore check failed: table "Guild" is missing; rolling back';
  END IF;
  IF to_regclass('public._prisma_migrations') IS NULL THEN
    RAISE EXCEPTION 'restore check failed: _prisma_migrations is missing; rolling back';
  END IF;
  IF (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public') < 10 THEN
    RAISE EXCEPTION 'restore check failed: fewer than 10 tables restored; rolling back';
  END IF;
END
$restore_check$;
COMMIT;
SQL
} | "${COMPOSE[@]}" exec -T postgres psql -U "$DB_USER" -d "$DB_NAME" \
  --set ON_ERROR_STOP=1 -q >/dev/null || {
  echo "FAIL: restore aborted and rolled back; the database is unchanged." >&2
  exit 1
}

q() { "${COMPOSE[@]}" exec -T postgres psql -U "$DB_USER" -d "$DB_NAME" -tA -c "$1" | tr -d '\r'; }
echo
echo "  Tables restored:        $(q "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'")"
echo "  Applied migrations:     $(q 'SELECT count(*) FROM public._prisma_migrations WHERE finished_at IS NOT NULL')"
echo "  Guild rows:             $(q 'SELECT count(*) FROM public."Guild"')"
echo
echo "✅ Restore complete. If the app uses a least-privilege role (APP_DB_USER),"
echo "   re-run its GRANT block from docs/HARDENING.md. Then start the apps again:"
echo "   ${COMPOSE[*]} --profile apps start bot web"
