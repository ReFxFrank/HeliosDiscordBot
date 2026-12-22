#!/usr/bin/env node
/**
 * Start the dashboard's DEV-ONLY design preview (/dev-preview) without
 * Discord sign-in, a database or Redis:
 *
 *   node apps/web/scripts/dev-preview.mjs        (from anywhere)
 *   → http://localhost:3107/dev-preview
 *
 * It runs `next dev` for apps/web with a few dummy env vars. Nothing here is
 * a real secret: the database and Redis URLs point at a closed port and are
 * never contacted by the preview page. The real .env is not loaded. PORT in
 * the environment overrides 3107.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const webDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(resolve(webDir, 'package.json'));
const nextBin = require.resolve('next/dist/bin/next');
const port = process.env.PORT || '3107';

const env = {
  ...process.env,
  NODE_ENV: 'development',
  DASHBOARD_PREVIEW: '1',
  // Branding as on the Professor Hopps instance.
  NEXT_PUBLIC_BRAND_NAME: 'Professor Hopps',
  NEXT_PUBLIC_BRAND_COMMUNITY: 'Ribbit Retreat',
  NEXT_PUBLIC_BRAND_COLOR: '#3fae6a',
  NEXT_PUBLIC_BRAND_FOOTER: 'Ribbit Retreat',
  NEXT_PUBLIC_BRAND_LOGO: '/hopps-icon.png',
  NEXT_PUBLIC_FEATURE_FIVEM: 'false',
  // Her channel's pages as on thesleepyfroggo.com: Home, Minecraft and Mods in the top bar.
  HOMEPAGE_CHANNEL: 'thesleepyfroggo',
  VIEWER_SITE_ENABLED: '1',
  // Dummies so anything that reads them at import time is satisfied.
  AUTH_SECRET: 'dev-preview-not-a-secret',
  AUTH_URL: `http://localhost:${port}`,
  DISCORD_CLIENT_ID: 'dev-preview',
  DISCORD_CLIENT_SECRET: 'dev-preview',
  DATABASE_URL: 'postgresql://preview:preview@127.0.0.1:1/preview',
  REDIS_URL: 'redis://127.0.0.1:1',
  NEXT_TELEMETRY_DISABLED: '1',
};

const child = spawn(process.execPath, [nextBin, 'dev', '--port', port], {
  cwd: webDir,
  env,
  stdio: 'inherit',
});

const stop = (signal) => {
  if (!child.killed) child.kill(signal);
};
process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop('SIGTERM'));
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
