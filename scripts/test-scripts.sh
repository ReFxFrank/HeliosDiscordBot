#!/usr/bin/env bash
#
# Offline checks for the ops scripts: no Docker, database or network needed.
# Fake pg_dump / rclone / age / docker binaries on PATH stand in for the real
# ones, so this runs anywhere bash, gzip, awk and GNU touch exist (Linux, Git
# Bash on Windows).
#
#   bash scripts/test-scripts.sh
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
FAILS=0
pass() { printf '  ok   %s\n' "$1"; }
fail() { printf '  FAIL %s\n' "$1"; FAILS=$((FAILS + 1)); }
check() { if eval "$2"; then pass "$1"; else fail "$1"; fi; }

mkdir -p "$T/bin"
# pg_dump stand-in: FAKE_DUMP=ok | fail | cut
cat >"$T/bin/pg_dump" <<'EOF'
#!/bin/sh
case "${FAKE_DUMP:-ok}" in
  ok) printf -- '-- PostgreSQL database dump\nCREATE TABLE t ();\n--\n-- PostgreSQL database dump complete\n--\n' ;;
  cut) printf -- '-- PostgreSQL database dump\nCREATE TABLE t (' ;;
  fail) echo 'pg_dump: error: connection failed' >&2; exit 1 ;;
esac
EOF
# rclone stand-in: logs every call.
cat >"$T/bin/rclone" <<'EOF'
#!/bin/sh
echo "rclone $*" >>"$FAKE_LOG"
EOF
# age stand-in: rejects a recipient containing "bad", else copies input.
cat >"$T/bin/age" <<'EOF'
#!/bin/sh
out=; rfile=
while [ $# -gt 0 ]; do
  case "$1" in -R) rfile="$2"; shift 2 ;; -o) out="$2"; shift 2 ;; *) in="$1"; shift ;; esac
done
grep bad "$rfile" >/dev/null && exit 1
echo "age -R $(tr '\n' ' ' <"$rfile")-> $out" >>"$FAKE_LOG"
if [ -n "${in:-}" ]; then cat "$in" >"$out"; else cat >"$out"; fi
EOF
chmod +x "$T/bin/"*

run_backup() { # dir, then env assignments
  local dir="$1"; shift
  env PATH="$T/bin:$PATH" BACKUP_DIR="$dir" BACKUP_ONCE=1 POSTGRES_USER=refx POSTGRES_DB=refx \
    FAKE_LOG="$T/log" "$@" sh "$ROOT/scripts/backup-loop.sh" >"$T/out" 2>&1
}
old_dump() { printf 'x' | gzip >"$1/refx-20000101-000000.sql.gz"; touch -d '20 days ago' "$1/refx-20000101-000000.sql.gz"; }
count() { find "$1" -maxdepth 1 -name 'refx-*.sql.gz' | wc -l | tr -d ' '; }

echo "backup-loop.sh"
D="$T/b1"; mkdir -p "$D"; old_dump "$D"
run_backup "$D" FAKE_DUMP=fail; rc=$?
check "failed pg_dump exits non-zero (pipefail)" '[ "$rc" -ne 0 ]'
check "failed pg_dump leaves no dump and no partial" '[ "$(count "$D")" = 1 ] && ! ls "$D"/.partial-* >/dev/null 2>&1'
check "failed pg_dump keeps the old dump (no prune)" '[ -f "$D/refx-20000101-000000.sql.gz" ]'

run_backup "$D" FAKE_DUMP=cut; rc=$?
check "dump without the trailer is rejected" '[ "$rc" -ne 0 ] && [ "$(count "$D")" = 1 ]'

run_backup "$D" FAKE_DUMP=ok; rc=$?
check "good dump succeeds" '[ "$rc" -eq 0 ]'
check "good dump is kept and the 20-day-old one pruned" '[ "$(count "$D")" = 1 ] && [ ! -f "$D/refx-20000101-000000.sql.gz" ]'
check "kept dump is complete" 'gunzip -c "$D"/refx-*.sql.gz | grep "dump complete" >/dev/null'

D="$T/b2"; mkdir -p "$D"; : >"$T/log"
run_backup "$D" BACKUP_S3_BUCKET=bkt BACKUP_AGE_RECIPIENTS='age1one, age1two'; rc=$?
check "offsite: encrypted copy uploaded as .age" 'grep -E "rclone copyto .*\.offsite-refx-.*\.sql\.gz\.age :s3:bkt/refx-bot/refx-.*\.sql\.gz\.age" "$T/log" >/dev/null'
check "offsite: both recipients used" 'grep "age1one age1two" "$T/log" >/dev/null'
check "offsite: plaintext never uploaded" '! grep -E "copyto [^ ]*/refx-[0-9-]+\.sql\.gz " "$T/log" >/dev/null'
check "offsite: prune limited to backup files" 'grep -- "--include refx-\*.sql.gz\*" "$T/log" >/dev/null'
check "offsite: temp encrypted file removed" '! ls "$D"/.offsite-* >/dev/null 2>&1'

D="$T/b3"; mkdir -p "$D"; : >"$T/log"
run_backup "$D" BACKUP_S3_BUCKET=bkt BACKUP_AGE_RECIPIENTS='bad-key'; rc=$?
check "offsite: bad recipient disables upload, local dump still written" '[ "$rc" -eq 0 ] && [ "$(count "$D")" = 1 ] && ! grep copyto "$T/log" >/dev/null'
check "offsite: bad recipient is reported" 'grep "offsite push DISABLED" "$T/out" >/dev/null'

D="$T/b4"; mkdir -p "$D"; : >"$T/log"
run_backup "$D" SHARED_ENV_BACKUP_S3_BUCKET=legacy BACKUP_S3_RETENTION_DAYS=0; rc=$?
check "legacy .env bucket still works, with a warning" 'grep "copyto .* :s3:legacy/" "$T/log" >/dev/null && grep "Move it to .env.backup" "$T/out" >/dev/null'
check "retention 0 skips the offsite prune" '! grep "rclone delete" "$T/log" >/dev/null'

echo "restore-db.sh"
cat >"$T/bin/docker" <<'EOF'
#!/bin/sh
echo "docker $*" >>"$FAKE_LOG"
exit 1
EOF
chmod +x "$T/bin/docker"
: >"$T/log"
printf '' | gzip >"$T/empty.sql.gz"
env PATH="$T/bin:$PATH" FAKE_LOG="$T/log" bash "$ROOT/scripts/restore-db.sh" "$T/empty.sql.gz" </dev/null >"$T/out" 2>&1; rc=$?
check "empty dump refused before Docker is touched" '[ "$rc" -ne 0 ] && [ ! -s "$T/log" ] && grep "nothing changed" "$T/out" >/dev/null'
printf 'not gzip' >"$T/bad.sql.gz"
env PATH="$T/bin:$PATH" FAKE_LOG="$T/log" bash "$ROOT/scripts/restore-db.sh" "$T/bad.sql.gz" </dev/null >"$T/out" 2>&1; rc=$?
check "corrupt gzip refused before Docker is touched" '[ "$rc" -ne 0 ] && [ ! -s "$T/log" ]'
printf 'x' >"$T/x.sql.gz.age"
env PATH="$T/bin:$PATH" FAKE_LOG="$T/log" bash "$ROOT/scripts/restore-db.sh" "$T/x.sql.gz.age" </dev/null >"$T/out" 2>&1; rc=$?
check "encrypted copy refused with decrypt instructions" '[ "$rc" -ne 0 ] && grep "age -d" "$T/out" >/dev/null'

echo "set-discord-secrets.sh / set-env-stdin.sh"
VAL='a\b&c/d"e$f'
printf 'DISCORD_TOKEN=old\nOTHER=keep\n' >"$T/env"
printf '\n%s\n\n\n\n' "$VAL" | ENV_FILE="$T/env" bash "$ROOT/scripts/set-discord-secrets.sh" >/dev/null 2>&1
check "secret written byte-for-byte (backslash, &, /, quotes, \$)" '[ "$(sed -n "s/^DISCORD_TOKEN=//p" "$T/env")" = "$VAL" ] && grep -x OTHER=keep "$T/env" >/dev/null'
if grep 'awk ' "$ROOT/scripts/set-discord-secrets.sh" | grep -- '-v v=' >/dev/null; then argv=1; else argv=0; fi
check "no secret passed as an awk argument" '[ "$argv" = 0 ]'
printf '%s' "$VAL" | ENV_FILE="$T/env" bash "$ROOT/scripts/set-env-stdin.sh" NEW_SECRET >/dev/null 2>&1
check "set-env-stdin.sh writes the value byte-for-byte" '[ "$(sed -n "s/^NEW_SECRET=//p" "$T/env")" = "$VAL" ]'

echo "docker-compose.prod.yml redis entrypoint"
# Run the real entrypoint snippet with the redis-specific calls stubbed out.
awk '/^      - \|$/{on=1; next} on && /^      - redis-entrypoint/{on=0} on' "$ROOT/docker-compose.prod.yml" |
  sed -e 's/^        //' -e 's/\$\$/$/g' -e "s#/tmp/redis-auth.conf#$T/redis.conf#g" \
    -e 's/^chown .*/true/' -e 's/^exec docker-entrypoint.sh .*/echo "args:$*"; env | grep -c REDISCLI_AUTH || true/' >"$T/redis-entry.sh"
PW='p"w\x y$z'
REDISCLI_AUTH="$PW" sh "$T/redis-entry.sh" redis-server >"$T/out" 2>&1
check "requirepass line escapes quotes and backslashes" '[ "$(cat "$T/redis.conf")" = "requirepass \"p\\\"w\\\\x y\$z\"" ]'
check "config file is private (umask 077)" '[ -z "$(find "$T/redis.conf" -perm -004)" ] || [ "$(uname -o 2>/dev/null)" = Msys ]'
check "password removed from the server's environment" 'grep -x 0 "$T/out" >/dev/null'
check "no password in the healthcheck argv" '! grep -- "-a" <(sed -n "/healthcheck:/,/test:/p" "$ROOT/docker-compose.prod.yml" | grep test:)'

echo
if [ "$FAILS" -eq 0 ]; then echo "All script checks passed."; else echo "$FAILS check(s) failed." >&2; exit 1; fi
