#!/usr/bin/env bash
#
# Ship this working tree to the Professor Hopps stack on the VPS and redeploy
# it, run from Frank's PC (Git Bash). Hopps only: ReFx Assistant is frozen
# since 2026-12-15 and must never be redeployed (its final code is kept on
# the server as /home/debian/refx-bot-final-20261215.tar.gz).
#
#   bash scripts/ship-hopps.sh            # ship + build + migrate + restart
#   bash scripts/ship-hopps.sh --ship-only
#   bash scripts/ship-hopps.sh --ref=HEAD # ship a commit instead of the working
#                                         # tree (unfinished edits stay home)
#
# Runs on the SPOOLROOM VPS since 2026-12-16 (ssh alias `spoolroom-vps`, user
# ubuntu, sudo). Override with HOPPS_HOST=<alias> for another box.
# /opt/hopps-bot is wiped and re-extracted on every ship, except .env, so
# never keep anything else in it.
set -euo pipefail

HOST="${HOPPS_HOST:-spoolroom-vps}"
DIR=/opt/hopps-bot
PROJECT=hopps-bot
cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"

SHIP_ONLY=0
REF=""
for arg in "$@"; do
  case "$arg" in
    --ship-only) SHIP_ONLY=1 ;;
    --ref=*) REF="${arg#--ref=}" ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

if [ -n "$REF" ]; then
  echo "▸ Packing commit $(git rev-parse --short "$REF")"
  git archive --format=tar.gz -o "$TMP/hopps-bot.tgz" "$REF"
else
  echo "▸ Packing the working tree"
  git ls-files -co --exclude-standard -z |
    xargs -0 -I{} sh -c '[ -f "{}" ] && printf "%s\0" "{}" || true' >"$TMP/files.lst"
  tar --force-local -czf "$TMP/hopps-bot.tgz" --null -T "$TMP/files.lst"
fi
scp -q "$TMP/hopps-bot.tgz" "$HOST:hopps-bot.tgz"

echo "▸ Extracting into $DIR"
ssh "$HOST" "bash -s" <<EOF
set -e
sudo mkdir -p "$DIR"; sudo chown "\$(id -un):\$(id -gn)" "$DIR"; cd "$DIR"
find . -mindepth 1 -maxdepth 1 ! -name .env -exec rm -rf {} +
tar -xzf ~/hopps-bot.tgz
find . -type f \( -name '*.sh' -o -name '*.ts' -o -name '*.tsx' -o -name '*.js' -o -name '*.mjs' \
  -o -name '*.json' -o -name '*.yml' -o -name '*.yaml' -o -name '*.prisma' -o -name '*.sql' \
  -o -name '*.lua' -o -name '*.md' -o -name '*.css' -o -name 'Dockerfile' -o -name '.env.example' \
  -o -name '*.toml' -o -name '.npmrc' -o -name '.dockerignore' \) -exec sed -i 's/\r\$//' {} +
chmod +x scripts/*.sh
echo "extracted (\$(du -sh . | cut -f1))"
EOF

[ "$SHIP_ONLY" = 1 ] && exit 0

echo "▸ Building, migrating and restarting"
ssh "$HOST" "bash -s" <<EOF
# pipefail: without it a failed build looked fine because of the "| tail", and
# the old version was started again and reported as deployed (2026-12-18).
set -eo pipefail
cd "$DIR"
C="sudo docker compose -p $PROJECT -f docker-compose.yml -f docker-compose.prod.yml --profile apps --profile tts"
LOG="\$(mktemp)"
trap 'rm -f "\$LOG"' EXIT
if ! \$C build --progress plain bot web >"\$LOG" 2>&1 </dev/null; then
  tail -n 60 "\$LOG"
  echo "✗ The build failed. Nothing was restarted: the old version is still running."
  exit 1
fi
echo "built"
if ! \$C run --rm --no-deps bot pnpm --filter @refx/database migrate:deploy >"\$LOG" 2>&1 </dev/null; then
  tail -n 40 "\$LOG"
  echo "✗ The database migration failed. Nothing was restarted: the old version is still running."
  exit 1
fi
grep -E "applied|Applying|No pending" "\$LOG" || true
\$C up -d 2>&1 </dev/null | tail -n 3
for i in \$(seq 1 30); do
  s=\$(\$C ps --format '{{.Service}}={{.Status}}' web </dev/null)
  case "\$s" in *"(healthy)"*) break;; esac
  sleep 5
done
echo "web: \$s"
case "\$s" in
  *"(healthy)"*) ;;
  *)
    \$C logs --tail 40 web </dev/null 2>&1 || true
    echo "✗ The new version was started, but the dashboard isn't healthy."
    exit 1
    ;;
esac
sleep 8
\$C exec -T bot pnpm --filter @refx/bot deploy:commands 2>&1 </dev/null | tail -n 1
echo "errors in the last 2 min: \$(\$C logs --since 2m bot web </dev/null 2>&1 | grep -cE '\"level\":(50|60)|EACCES|Unhandled')"
sudo docker builder prune -af --filter until=168h >/dev/null 2>&1 || true
EOF
echo "✅ Hopps deployed."
