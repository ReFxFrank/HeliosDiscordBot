# syntax=docker/dockerfile:1
#
# Phase 0 image for the bot. Runs behind the `apps` compose profile, so the
# default `docker compose up` (Postgres + Redis only) never builds it. The
# multi-stage / pruned build is hardened in Phase 5.
FROM node:20-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
# Keep corepack's copy of pnpm outside /root, so one-off commands run as the
# unprivileged user below (`docker compose run --rm bot pnpm ...`) find it
# instead of trying to download it again.
ENV COREPACK_HOME=/corepack
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && corepack enable
WORKDIR /app

COPY . .
RUN pnpm install --frozen-lockfile \
  && pnpm --filter @refx/database generate \
  && mkdir -p /corepack && chmod -R a+rX /corepack

ENV NODE_ENV=production

# Run as the image's built-in unprivileged `node` user (uid 1000). /app stays
# owned by root, so the process can read its code but not change it. The bot
# writes nothing to disk at runtime except tsx's compile cache, which goes to
# /tmp (world-writable). Rollback without a rebuild: `user: '0:0'` on the bot
# service in docker-compose.prod.yml (docs/HARDENING.md).
USER node
# Same working directory and command `pnpm --filter @refx/bot start` used, minus
# the pnpm wrapper (tsx reads apps/bot/tsconfig.json from the working directory).
WORKDIR /app/apps/bot
CMD ["node", "--import", "tsx", "src/index.ts"]
