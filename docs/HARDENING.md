# Container and database hardening

What the compose files and Dockerfiles do to limit the damage if a container is
ever compromised, how to check it on the server after a deploy, and how to undo
each part with a one-line change. Backups have their own page:
[BACKUPS.md](BACKUPS.md).

## What is in place

| Service | Runs as | Hardening |
|---|---|---|
| `bot` | `node` (uid 1000) | `no-new-privileges`, `cap_drop: ALL`, `mem_limit` `${BOT_MEM_LIMIT:-1536m}`, `pids_limit: 512` |
| `web` | `node` (uid 1000) | `no-new-privileges`, `cap_drop: ALL`, `mem_limit` `${WEB_MEM_LIMIT:-1g}`, `pids_limit: 512` |
| `tts` | `piper` (uid 10001, unchanged) | `no-new-privileges`, `cap_drop: ALL`, `pids_limit: 256`, `mem_limit: 2g` (unchanged) |
| `postgres`, `redis`, `backup` | image default | `no-new-privileges` |
| all | | json-file logs capped at 3 x 10 MB |

Other changes:

- **Non-root images.** `/app` stays root-owned and read-only to the `node`
  user. The bot writes only tsx's compile cache, under `/tmp`. The dashboard
  writes only into `apps/web/.next` (the fetch and prerender caches), so the
  image hands that one folder to `node`, as Next's own Docker example does.
  Both images now start `node` directly, with the same working directory and
  arguments the `pnpm --filter ... start` scripts used. That leaves no
  pnpm/corepack process at runtime.
- **Redis password not in any argument list.** In production, `requirepass`
  goes into a mode-600 config file written when the container starts. The
  healthcheck and `docker compose exec redis redis-cli` authenticate through
  `REDISCLI_AUTH`. The old `redis-cli -a <password>` healthcheck put the
  password in the host's `ps` every 5 seconds.
- **Data stores on loopback by default.** The base file now publishes Postgres
  and Redis on `127.0.0.1` only, so running it without the prod overlay no
  longer exposes them on every interface.
- **Production refuses a missing `POSTGRES_PASSWORD`**, instead of quietly
  using the base file's `refx` fallback.
- **`.dockerignore`** keeps every `.env*` (at any depth), `*.pem`, database
  dumps, age keys and `.claude/` out of the images.
- **`scripts/redeploy.sh`** prunes build cache unused for a week after each
  deploy, which had grown to over 20 GB.

## Deploying it

`scripts/redeploy.sh` rebuilds and recreates `bot` and `web`, which picks up the
new images and their compose settings. The other services only take their new
settings (log caps, `no-new-privileges`, the Redis config file) when recreated.
Do that once, at a quiet moment. Redis and Postgres restart for a few seconds,
and their data volumes are kept:

```bash
C="docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile apps"
docker stats --no-stream            # first: bot/web memory must sit well under 1.5g / 1g
bash scripts/redeploy.sh
$C up -d                            # Hopps: add --profile tts
```

If `docker stats` shows the bot near its limit, set `BOT_MEM_LIMIT=3g` (or
`WEB_MEM_LIMIT`) in `.env` before deploying.

`env_file` with `required: false` (the backup service's `.env.backup`) needs
Docker Compose 2.24 or newer. The prod overlay's `!override` already needs
2.24.4, so a server that runs today's stack has it.

## Checks on the server

```bash
C="docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile apps"
$C ps                                        # every service healthy
$C exec bot id; $C exec web id               # uid=1000(node)
$C logs --tail 100 bot web | grep -iE 'EACCES|EPERM|permission denied|read-only'   # expect nothing
for s in bot web tts postgres redis backup; do
  id=$($C ps -q $s) && [ -n "$id" ] && docker inspect --format \
    "$s {{.Config.User}} cap_drop={{.HostConfig.CapDrop}} {{.HostConfig.SecurityOpt}} mem={{.HostConfig.Memory}} pids={{.HostConfig.PidsLimit}} log={{.HostConfig.LogConfig.Config}}" "$id"
done
$C exec redis redis-cli ping                 # PONG, without typing the password
docker inspect --format '{{.Config.Cmd}}' $($C ps -q redis)   # no password in it
ps -eo args | grep -c 'redis-cli -a'         # 1 (the grep itself), never 2+
```

Then check that everything still works:

- the dashboard (sign in, open a server, save a setting);
- a slash command in Discord;
- the FiveM whitelist (ReFx): a player joining, or the city's own whitelist
  check against the API;
- Twitch (Hopps): TTS, Bonk and the OBS overlay links already in OBS;
- `$C run --rm bot pnpm --version` (one-off commands now run as `node`; if one
  ever hits a permission error, add `--user root` to that `run`).

## Rolling back (each is one line under the service in `docker-compose.prod.yml`, then `$C up -d <service>`)

| Problem | Line to add |
|---|---|
| bot or web fails as non-root (EACCES in the logs) | `user: '0:0'` (no rebuild needed) |
| something needs a Linux capability | `cap_drop: !reset []` |
| a setuid helper is blocked | `security_opt: !reset []` |
| bot or web OOM-killed (`docker inspect -f '{{.State.OOMKilled}}'`) | raise `BOT_MEM_LIMIT` / `WEB_MEM_LIMIT` in `.env` instead |
| Redis won't start with the config file | restore the previous `redis:` block from git (`command: [redis-server, --appendonly, yes, --requirepass, ...]` plus the `-a` healthcheck) |

## Not done here (on purpose, or needs the host)

- **`read_only: true` root filesystems** for bot and web. The bot would need a
  `/tmp` tmpfs. Next writes into `.next`, so web would need a writable volume
  there as well. Neither could be tested without a Docker build, and as non-root
  the only writable places are already `/tmp` and the `node` home folder. To
  try it on the bot, add `read_only: true` and `tmpfs: ['/tmp:size=128m']` to
  the bot service, then run the checks above.
- **Capabilities on postgres, redis and backup** are left at Docker's defaults.
  Their entrypoints chown data folders and switch users, and the backup
  container may `apk add` rclone or age.
- **Per-service env files.** `web` still receives all of `.env`, including
  `FIVEM_API_KEY`, which it never reads. Giving web an explicit list means
  auditing every variable it reads.
- **Host:** `/proc` with `hidepid=2`; an iptables `DOCKER-USER` rule that drops
  traffic from the compose networks to `169.254.169.254`; a disk-usage alert. A
  global `/etc/docker/daemon.json` log cap is no longer needed for these stacks.
- **Node 20** is end-of-life. Moving both images to `node:22-slim` needs a test
  build.

## Optional: a least-privilege database role

The apps connect as `POSTGRES_USER`, which the postgres image creates as a
**superuser**. Nothing exploitable is known: all raw SQL is parameterised.
Still, a superuser connection turns any future SQL injection into
`COPY ... TO PROGRAM`, a shell in the database container. The apps only need
SELECT/INSERT/UPDATE/DELETE: no code path runs DDL or TRUNCATE at runtime.
Migrations keep using the superuser.

The live stacks have **not** been switched. To switch one (shown for ReFx, with
`POSTGRES_USER=refx` and `POSTGRES_DB=refx`; on Hopps use its values, e.g.
`hopps`):

1. Generate a URL-safe password on the server: `openssl rand -hex 24`.
2. Create the role and grants:
   ```bash
   $C exec postgres psql -U refx -d refx
   ```
   ```sql
   CREATE ROLE refx_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
   \password refx_app
   GRANT CONNECT ON DATABASE refx TO refx_app;
   GRANT USAGE ON SCHEMA public TO refx_app;
   GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO refx_app;
   GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO refx_app;
   -- Tables and sequences that future migrations (run as refx) create:
   ALTER DEFAULT PRIVILEGES FOR ROLE refx IN SCHEMA public
     GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO refx_app;
   ALTER DEFAULT PRIVILEGES FOR ROLE refx IN SCHEMA public
     GRANT USAGE, SELECT ON SEQUENCES TO refx_app;
   ```
   `\password` prompts for the password, so it never lands in shell history or
   in a process list.
3. Add to `.env`:
   ```bash
   APP_DB_USER=refx_app
   APP_DB_PASSWORD=<the hex password>
   ```
   Leave `POSTGRES_USER`, `POSTGRES_PASSWORD` and the host-side `DATABASE_URL`
   as they are. `scripts/redeploy.sh` runs `pnpm db:deploy` on the host with
   that superuser URL. The compose files build the containers' `DATABASE_URL`
   from `APP_DB_*` when they are set.
4. `$C up -d bot web`, then check:
   `$C exec postgres psql -U refx -d refx -c "select usename, count(*) from pg_stat_activity group by 1"`
   shows `refx_app` connections, and the dashboard and bot work.

Things to know once it's on:

- `$C run --rm bot pnpm --filter @refx/database migrate:deploy` would now run
  as `refx_app` and fail. Run migrations from the host (`pnpm db:deploy`, as
  redeploy.sh does), or pass the superuser URL with
  `-e DATABASE_URL=postgresql://refx:...@postgres:5432/refx?schema=public`.
- After `scripts/restore-db.sh`, run the GRANT block from step 2 again (it is
  safe to repeat). `scripts/verify-backup.sh` creates the `APP_DB_USER` role in
  its throwaway database, so dumps that contain the grants still verify.
- **Rollback:** remove the two `APP_DB_*` lines from `.env` and `$C up -d bot web`.
