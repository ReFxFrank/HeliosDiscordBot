# Operations & uptime

How to keep a production ReFx Assistant deployment healthy. Assumes the Docker Compose
setup (`docker-compose.yml` + `docker-compose.prod.yml`).

## Staying up

- **Auto-restart.** Every service (`bot`, `web`, `postgres`, `redis`) sets
  `restart: unless-stopped`, so a crash or a host reboot brings them back. The
  bot also runs under a `ShardingManager` with `respawn: true`, so a dead shard
  respawns without taking the process down.
- **Healthchecks.** Postgres and Redis have healthchecks and the app waits on
  them (`depends_on: condition: service_healthy`). The `web` service has an HTTP
  healthcheck, so a hung-but-running container shows `unhealthy` in
  `docker compose ps`.
- **Check status quickly:**
  ```bash
  docker compose ps            # per-container state + health
  docker compose logs -f bot   # live bot logs
  docker compose logs -f web   # live web logs
  ```

## Monitoring & alerting

- **Sentry (errors).** Set `SENTRY_DSN` in `.env` (bot + web read the same var).
  The bot logs `Sentry error tracking enabled` at boot when it's on, and its
  default integrations capture uncaught exceptions / unhandled rejections. Add
  **alert rules** in the Sentry project (e.g. notify on any new issue, or on a
  spike) so failures actually page you.
- **External uptime monitor.** Point an uptime service (UptimeRobot, BetterStack,
  Pingdom, …) at your public site and the **status page** (`/status`), which
  reflects real per-shard heartbeats over Redis. This catches a full outage that
  internal monitoring can't report.
- **Metrics (optional).** Set `METRICS_ENABLED=true` to expose Prometheus
  `/metrics` + `/health` per shard on `METRICS_PORT + shardId`, for Grafana/
  Prometheus dashboards.

## Backups

- Nightly Postgres dumps run on the VPS (retained `BACKUP_RETENTION_DAYS`, default
  14). Set the `BACKUP_S3_*` variables to also push each dump to S3-compatible
  storage (Cloudflare R2, Backblaze B2, AWS S3, MinIO). See `.env.example`.
- **Test your restore** — a backup you've never restored isn't a backup. Run
  `scripts/verify-backup.sh` (spins up a throwaway Postgres and restores the
  latest dump into it). Do this after any schema-heavy change.

## Deploying updates

```bash
./scripts/redeploy.sh
```
Pulls `origin/main`, installs, runs `prisma migrate deploy`, rebuilds + restarts
the bot and web, and re-registers slash commands. Environment changes in `.env`
require a redeploy (or at least `docker compose up -d <service>`) because vars are
read at container start.

## Secrets

- All secrets live in `.env` only — never commit it. Rotate a leaked key at its
  source (Discord, Cloudflare, etc.).
- In production the data stores bind to `127.0.0.1` (`docker-compose.prod.yml`),
  Redis requires `REDIS_PASSWORD`, and `ENCRYPTION_KEY` must stay stable (it
  decrypts stored third-party tokens — changing it orphans them).

## Access rules worth knowing

- **Dashboard access needs the bot in the server.** Manage Server on a Discord
  server isn't enough: the bot has to be in it. The dashboard learns that from
  the bot, never by asking Discord. Each shard keeps a Redis set of its guild ids
  (`helios:bot:guilds:<shard>` plus `helios:bot:shards`), rewritten on start,
  on every join and leave, and every 5 minutes, and expiring after 15 minutes
  without a rewrite. A freshly invited server opens within a few seconds. While
  the bot is down long enough for the sets to expire, the dashboard falls back
  to the `Guild` table (rows not marked as left). On every start the bot also
  marks rows for servers it isn't in as left, so that fallback stays accurate.
  Only the bot creates `Guild` rows; dashboard saves never do.
- **The Twitch bot account is owner-only.** The account the bot chats as is one
  row shared by every server on the instance, so only `OWNER_IDS` can connect,
  reconnect or disconnect it. Server managers can still connect their own
  streamer (broadcaster) account. Keep your own id in `OWNER_IDS` on every
  instance.
- **FiveM whitelist.** With `FIVEM_API_KEY` set, the bot refuses to start
  without a valid `REFX_GUILD_ID`. The game-server resource fails closed on a
  missing or non-https URL or key; turn it off on purpose with
  `refx_whitelist_disabled "true"`. See SETUP.md section 4.
- **Overlay links.** Links made with "Reset link" are keyed with
  `OVERLAY_LINK_SECRET` (else `AUTH_SECRET`). Setting or changing either one
  later breaks every link that was already reset, so set it once, early.
- **Uploads** are capped per server, per person (`MEDIA_UPLOADS_PER_USER_PER_HOUR`,
  `MEDIA_UPLOAD_BYTES_PER_USER_PER_DAY`) and for the whole instance
  (`MEDIA_MAX_TOTAL_BYTES`). When the instance cap is hit, uploads are refused
  until you delete media.
- **Public pages** (leaderboards) allow 120 views per visitor per minute, keyed
  by Cloudflare's `CF-Connecting-IP`.
- **Sentry** reports are scrubbed before they leave: cookies, auth headers,
  request bodies and query strings are dropped, and overlay keys are masked in
  URLs, messages and every header value.

## Related docs

- `.env.example` — every configuration variable, annotated.
