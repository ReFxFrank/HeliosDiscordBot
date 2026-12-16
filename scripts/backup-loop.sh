#!/bin/sh
#
# Nightly pg_dump loop for the docker-compose `backup` service (postgres:16-alpine).
# Local dumps land in /backups (the postgres-backups volume) with rolling
# retention. When BACKUP_S3_BUCKET is set, each good dump is also pushed to any
# S3-compatible store (Cloudflare R2, Backblaze B2, AWS S3, MinIO) via rclone,
# with its own retention, and encrypted with age first when
# BACKUP_AGE_RECIPIENTS is set. The BACKUP_S3_* / BACKUP_AGE_* settings belong
# in .env.backup, which only this container reads (docs/BACKUPS.md).
#
# A dump only counts when pg_dump exits 0, the gzip stream is intact and the
# SQL ends with pg_dump's own "dump complete" trailer. Old dumps, local and
# offsite, are pruned only after such a dump, so a database outage or a wrong
# password can never age out the last good backups.
set -u
# busybox ash supports pipefail. Without it `pg_dump | gzip` reports gzip's
# status, and a failed pg_dump leaves a tiny "successful" dump behind.
set -o pipefail

BACKUP_DIR="${BACKUP_DIR:-/backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
INTERVAL_SECONDS="${BACKUP_INTERVAL_SECONDS:-86400}"
# A failed dump is retried sooner than the next nightly run.
RETRY_SECONDS="${BACKUP_RETRY_SECONDS:-3600}"

log() { echo "backup: $*"; }
warn() { echo "backup: WARNING $*" >&2; }

# Older setups put the offsite settings in the shared .env; compose passes
# those as SHARED_ENV_BACKUP_S3_*. .env.backup wins, the old values still work,
# and the operator is told to move them, because bot and web receive .env too.
legacy=0
for v in BUCKET PREFIX RETENTION_DAYS PROVIDER ENDPOINT REGION ACCESS_KEY_ID SECRET_ACCESS_KEY; do
  eval "old=\${SHARED_ENV_BACKUP_S3_$v:-}"
  eval "cur=\${BACKUP_S3_$v:-}"
  if [ -n "$old" ]; then
    legacy=1
    [ -n "$cur" ] || eval "BACKUP_S3_$v=\$old"
  fi
  unset "SHARED_ENV_BACKUP_S3_$v"
done
unset old cur
if [ "$legacy" -eq 1 ]; then
  warn "BACKUP_S3_* is set in the shared .env, which the bot and dashboard containers also receive. Move it to .env.backup (docs/BACKUPS.md)."
fi

BUCKET="${BACKUP_S3_BUCKET:-}"
PREFIX="${BACKUP_S3_PREFIX:-refx-bot}"
OFFSITE_RETENTION_DAYS="${BACKUP_S3_RETENTION_DAYS:-30}"

# rclone reads its S3 settings from RCLONE_S3_*; anything set directly in
# .env.backup (RCLONE_S3_*, RCLONE_*) is left as is.
export RCLONE_S3_PROVIDER="${BACKUP_S3_PROVIDER:-${RCLONE_S3_PROVIDER:-Other}}"
[ -z "${BACKUP_S3_ENDPOINT:-}" ] || export RCLONE_S3_ENDPOINT="$BACKUP_S3_ENDPOINT"
[ -z "${BACKUP_S3_REGION:-}" ] || export RCLONE_S3_REGION="$BACKUP_S3_REGION"
[ -z "${BACKUP_S3_ACCESS_KEY_ID:-}" ] || export RCLONE_S3_ACCESS_KEY_ID="$BACKUP_S3_ACCESS_KEY_ID"
[ -z "${BACKUP_S3_SECRET_ACCESS_KEY:-}" ] || export RCLONE_S3_SECRET_ACCESS_KEY="$BACKUP_S3_SECRET_ACCESS_KEY"

# The postgres image ships neither rclone nor age; install on first use.
need() { command -v "$1" >/dev/null 2>&1 || apk add --no-cache "$1" >/dev/null 2>&1; }

offsite=0
encrypt=0
RECIPIENTS_FILE=/tmp/backup-age-recipients.txt
if [ -n "$BUCKET" ]; then
  if need rclone; then
    offsite=1
  else
    warn "rclone install failed; offsite push disabled, local backups continue"
  fi
  if [ "$offsite" -eq 1 ] && [ -n "${BACKUP_AGE_RECIPIENTS:-}" ]; then
    # Comma-separated age1... (or "ssh-ed25519 AAAA...") public keys. Only the
    # public half lives here; the private key stays off this server.
    printf '%s\n' "$BACKUP_AGE_RECIPIENTS" | tr ',' '\n' |
      sed 's/^[[:space:]]*//; s/[[:space:]]*$//; /^$/d' >"$RECIPIENTS_FILE"
    if need age && age -R "$RECIPIENTS_FILE" -o /dev/null </dev/null 2>/dev/null; then
      encrypt=1
    else
      # Never fall back to pushing plaintext when encryption was asked for.
      offsite=0
      warn "BACKUP_AGE_RECIPIENTS is set but age is missing or a recipient is invalid; offsite push DISABLED so nothing leaves the host unencrypted. Local backups continue."
    fi
  fi
  if [ "$offsite" -eq 1 ]; then
    if [ "$encrypt" -eq 1 ]; then how="age-encrypted"; else how="NOT encrypted (set BACKUP_AGE_RECIPIENTS)"; fi
    if [ "$OFFSITE_RETENTION_DAYS" = 0 ]; then keep="no prune, bucket lifecycle"; else keep="${OFFSITE_RETENTION_DAYS}-day retention"; fi
    log "offsite push enabled -> ${BUCKET}/${PREFIX} (${how}, ${keep})"
  fi
fi

# True when $1 is a complete, readable gzipped pg_dump. pg_dump writes the
# "dump complete" comment as its last step, so a dump cut short lacks it.
# (No `grep -q`: exiting early would SIGPIPE `tail` and trip pipefail.)
dump_ok() {
  gzip -t "$1" 2>/dev/null || return 1
  gunzip -c "$1" | tail -n 20 | grep 'PostgreSQL database dump complete' >/dev/null
}

# Push one finished dump offsite (encrypted when configured). Returns non-zero
# when nothing was uploaded.
push_offsite() {
  name="$1"
  src="${BACKUP_DIR}/${name}"
  if [ "$encrypt" -eq 1 ]; then
    enc="${BACKUP_DIR}/.offsite-${name}.age"
    if ! age -R "$RECIPIENTS_FILE" -o "$enc" "$src"; then
      rm -f "$enc"
      warn "encrypting ${name} failed; not pushed offsite (local copy kept)"
      return 1
    fi
    src="$enc"
    name="${name}.age"
  fi
  rc=0
  rclone copyto "$src" ":s3:${BUCKET}/${PREFIX}/${name}" || rc=$?
  [ "$encrypt" -eq 0 ] || rm -f "$src"
  return "$rc"
}

# Leftovers from a run that was killed mid-dump or mid-upload.
rm -f "${BACKUP_DIR}"/.partial-* "${BACKUP_DIR}"/.offsite-* 2>/dev/null

log "nightly pg_dump, ${RETENTION_DAYS}-day local retention"
while true; do
  ts=$(date +%Y%m%d-%H%M%S)
  file="refx-${ts}.sql.gz"
  partial="${BACKUP_DIR}/.partial-${file}"
  if pg_dump -h postgres -U "$POSTGRES_USER" -d "$POSTGRES_DB" | gzip >"$partial" &&
    dump_ok "$partial" &&
    mv "$partial" "${BACKUP_DIR}/${file}"; then
    log "wrote ${file} ($(du -h "${BACKUP_DIR}/${file}" | cut -f1))"
    if [ "$offsite" -eq 1 ]; then
      if push_offsite "$file"; then
        log "pushed ${file} offsite"
        if [ "$OFFSITE_RETENTION_DAYS" != 0 ]; then
          # Only this loop's files; a prune failure never blocks the loop.
          rclone delete ":s3:${BUCKET}/${PREFIX}" --min-age "${OFFSITE_RETENTION_DAYS}d" \
            --include 'refx-*.sql.gz*' ||
            warn "offsite prune failed"
        fi
      else
        warn "offsite push FAILED for ${file} (local copy kept)"
      fi
    fi
    # Prune old local dumps only now that a verified new one exists.
    find "$BACKUP_DIR" -maxdepth 1 -name 'refx-*.sql.gz' -mtime +"$RETENTION_DAYS" -delete
    status=0
    wait_for="$INTERVAL_SECONDS"
  else
    echo "backup: pg_dump FAILED or the dump is incomplete; older dumps kept, retrying in ${RETRY_SECONDS}s" >&2
    rm -f "$partial"
    status=1
    wait_for="$RETRY_SECONDS"
  fi
  # One pass only (scripts/test-scripts.sh).
  [ "${BACKUP_ONCE:-0}" != 1 ] || exit "$status"
  sleep "$wait_for"
done
