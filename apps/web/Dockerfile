# syntax=docker/dockerfile:1
#
# Phase 0 image for the dashboard. Runs behind the `apps` compose profile, so
# the default `docker compose up` (Postgres + Redis only) never builds it. The
# standalone/pruned production build is hardened in Phase 5.
FROM node:20-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
# Keep corepack's copy of pnpm outside /root, so one-off `pnpm` commands run as
# the unprivileged user below still find it.
ENV COREPACK_HOME=/corepack
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && corepack enable
WORKDIR /app

# Per-instance branding (see packages/shared/src/constants.ts). NEXT_PUBLIC_*
# values are inlined into the client bundle at build time, so they are build
# args; compose fills them from the instance's .env.
ARG NEXT_PUBLIC_BRAND_NAME=
ARG NEXT_PUBLIC_BRAND_COMMUNITY=
ARG NEXT_PUBLIC_BRAND_COLOR=
ARG NEXT_PUBLIC_BRAND_FOOTER=
ARG NEXT_PUBLIC_BRAND_LOGO=
ARG NEXT_PUBLIC_FEATURE_FIVEM=
ENV NEXT_PUBLIC_BRAND_NAME=$NEXT_PUBLIC_BRAND_NAME \
    NEXT_PUBLIC_BRAND_COMMUNITY=$NEXT_PUBLIC_BRAND_COMMUNITY \
    NEXT_PUBLIC_BRAND_COLOR=$NEXT_PUBLIC_BRAND_COLOR \
    NEXT_PUBLIC_BRAND_FOOTER=$NEXT_PUBLIC_BRAND_FOOTER \
    NEXT_PUBLIC_BRAND_LOGO=$NEXT_PUBLIC_BRAND_LOGO \
    NEXT_PUBLIC_FEATURE_FIVEM=$NEXT_PUBLIC_FEATURE_FIVEM

# Next salts every Server Action id with this key and invents a new one per
# build when it is unset, which breaks any dashboard page left open across a
# redeploy ("Failed to find Server Action"). A fixed per-instance key keeps
# the ids stable, so open pages keep working after an update.
ARG NEXT_SERVER_ACTIONS_ENCRYPTION_KEY=
ENV NEXT_SERVER_ACTIONS_ENCRYPTION_KEY=$NEXT_SERVER_ACTIONS_ENCRYPTION_KEY

COPY . .
# `next start` writes into .next at runtime (the fetch cache for
# `next: { revalidate }` fetches, the prerender cache), so the runtime user owns
# that one folder, as in Next's own Docker example. Group 0 with the same
# permissions keeps it writable if the container is ever run as root again,
# even with every capability dropped. Everything else stays root-owned.
RUN pnpm install --frozen-lockfile \
  && pnpm --filter @refx/database generate \
  && pnpm --filter @refx/web build \
  && mkdir -p apps/web/.next/cache \
  && chown -R node:0 apps/web/.next \
  && chmod -R g=u apps/web/.next \
  && mkdir -p /corepack && chmod -R a+rX /corepack

# The video editor's files: a new volume here takes over this folder's owner.
RUN mkdir -p /data/editor && chown node:0 /data/editor && chmod 770 /data/editor

ENV NODE_ENV=production
# No anonymous usage pings to Vercel (and no writes to the home directory).
ENV NEXT_TELEMETRY_DISABLED=1
EXPOSE 3000

# Run as the image's built-in unprivileged `node` user (uid 1000). Rollback
# without a rebuild: `user: '0:0'` on the web service in
# docker-compose.prod.yml (docs/HARDENING.md).
USER node
# Same as `pnpm --filter @refx/web start` (`dotenv -e ../../.env -- next start`;
# there is no .env in the image), minus the pnpm and dotenv wrappers.
WORKDIR /app/apps/web
CMD ["node", "node_modules/next/dist/bin/next", "start"]
