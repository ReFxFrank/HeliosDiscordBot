import type { NextConfig } from 'next';
import { PrismaPlugin } from '@prisma/nextjs-monorepo-workaround-plugin';

// Content-Security-Policy tuned to what the app actually loads: same-origin
// assets, Discord CDN avatars, Twitch CDN avatars (the public Twitch
// leaderboard), and inline styles (the dashboard uses many
// style={{}} props + Tailwind). 'unsafe-inline' on script is a pragmatic
// concession — Next injects inline hydration scripts and we have no nonce
// pipeline yet; tightening to nonce-based CSP is tracked as a follow-up. The
// hardened directives (frame-ancestors/object-src/base-uri/form-action) carry
// the real clickjacking/injection protection and cost nothing in function.
function contentSecurityPolicy({
  connect = ["'self'"],
  upgradeInsecure = true,
  scripts = [],
  frames = [],
  images = [],
}: {
  connect?: string[];
  upgradeInsecure?: boolean;
  /** Extra script sources, for one route only (never the whole dashboard). */
  scripts?: string[];
  /** Pages this route may embed; without any, frames fall back to default-src 'self'. */
  frames?: string[];
  images?: string[];
} = {}): string {
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "form-action 'self'",
    // Emote CDNs for the public /emotes page (7TV, BTTV, FFZ).
    [
      "img-src 'self' data: https://cdn.discordapp.com https://*.discordapp.com https://static-cdn.jtvnw.net https://cdn.7tv.app https://cdn.betterttv.net https://cdn.frankerfacez.com",
      ...images,
    ].join(' '),
    "style-src 'self' 'unsafe-inline'",
    ["script-src 'self' 'unsafe-inline'", ...DEV_SCRIPTS, ...scripts].join(' '),
    ...(frames.length ? [`frame-src ${frames.join(' ')}`] : []),
    `connect-src ${connect.join(' ')}`,
    "font-src 'self'",
    // The TTS voice preview downloads its clip first (to read whether the
    // built-in voice stood in) and plays it from a blob: URL.
    "media-src 'self' blob:",
    ...(upgradeInsecure ? ['upgrade-insecure-requests'] : []),
  ].join('; ');
}

// `next dev` runs its React Refresh runtime through eval(); without this the
// pages never hydrate locally. Never added to a production build.
const DEV_SCRIPTS = process.env.NODE_ENV === 'development' ? ["'unsafe-eval'"] : [];

const CSP = contentSecurityPolicy();

// The Bonk overlay (an OBS browser source) talks to VTube Studio's API on the
// streamer's own PC over a plain WebSocket (ws://localhost:8001 by default,
// the port is a setting). Browsers allow ws:// to loopback from an https
// page, but upgrade-insecure-requests would turn it into wss://, which
// VTube Studio doesn't serve, so this page goes without it (it loads nothing
// over http anyway).
const BONK_OVERLAY_CSP = contentSecurityPolicy({
  connect: ["'self'", 'ws://localhost:*', 'ws://127.0.0.1:*'],
  upgradeInsecure: false,
});

// The song request player (an OBS browser source) plays through YouTube's
// iframe API: its script comes from www.youtube.com (which pulls more from
// s.ytimg.com) and the video is an embedded YouTube frame. Allowed on this
// route only, so YouTube's scripts never run on the dashboard's pages.
const SONG_PLAYER_CSP = contentSecurityPolicy({
  scripts: ['https://www.youtube.com', 'https://s.ytimg.com'],
  frames: ['https://www.youtube.com', 'https://www.youtube-nocookie.com'],
  images: ['https://i.ytimg.com'],
});

// The streamer homepage ("/") shows the channel's top clips, and older clips'
// thumbnails are still served from Twitch's clips bucket rather than its CDN.
// Its Minecraft Mondays card shows the heads of players online (mc-heads.net).
const MINECRAFT_HEADS = 'https://mc-heads.net';
const HOMEPAGE_CSP = contentSecurityPolicy({
  images: ['https://clips-media-assets2.twitch.tv', MINECRAFT_HEADS],
});

// The dashboard shows players' heads too, on its Minecraft server page, and
// Twitch's player in the video editor, to pick a part of a past stream.
const TWITCH_PLAYER = 'https://player.twitch.tv';
const DASHBOARD_CSP = contentSecurityPolicy({
  images: [MINECRAFT_HEADS],
  frames: ["'self'", TWITCH_PLAYER],
});

// A linked player's head on /rewards/me. Every page of the site that can lead
// there by clicking has it too, because clicking through keeps the policy of the
// page that was opened first.
const VIEWER_SITE_CSP = contentSecurityPolicy({ images: [MINECRAFT_HEADS] });

// The public Minecraft page (/minecraft): player heads, and the server's live
// BlueMap web map embedded in a frame (this route only).
const MINECRAFT_MAP = 'https://map.thesleepyfroggo.com';
// Neither this policy nor the homepage's covers the other, and a next/link
// navigation keeps the first page's policy (the map or older clip thumbnails
// would be blocked). So links between "/" and "/minecraft" must be plain <a>s, and
// so must the froggo pages' links to "/" (pond-shell.tsx).
const MINECRAFT_CSP = contentSecurityPolicy({ images: [MINECRAFT_HEADS], frames: [MINECRAFT_MAP] });

// DEV ONLY: the fixture previews of those pages (/dev-preview/home,
// /dev-preview/minecraft…) need the same sources to look right. The union
// only adds to the default policy, and is never part of a production build.
const DEV_PREVIEW_CSP = contentSecurityPolicy({
  images: ['https://clips-media-assets2.twitch.tv', MINECRAFT_HEADS],
  frames: [MINECRAFT_MAP, TWITCH_PLAYER],
});
const DEV_PREVIEW_HEADERS =
  process.env.NODE_ENV === 'development'
    ? [
        {
          source: '/dev-preview/:path*',
          headers: [{ key: 'Content-Security-Policy', value: DEV_PREVIEW_CSP }],
        },
      ]
    : [];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Nothing uses next/image, so switch its optimizer (/_next/image) off: it
  // decodes untrusted images with sharp and has had serious advisories.
  images: { unoptimized: true },
  // Workspace packages are shipped as TypeScript source, so Next must transpile them.
  transpilePackages: ['@refx/shared', '@refx/database', '@refx/jobs'],
  // We lint the repo with our own flat ESLint config (`pnpm lint`), so skip
  // Next's separate build-time lint pass.
  eslint: { ignoreDuringBuilds: true },
  // Next copies every body that passes through middleware up to this size (10
  // MB by default), cutting off anything bigger. Uploads skip the middleware
  // (see its matcher), so this only matters if they ever pass through it again. Music, alert sounds and WebM
  // videos (16 MiB) need more: at least MAX_BODY_BYTES in
  // lib/media-upload-limits.ts (16 MiB + 64 KiB). The proxy in front must
  // accept as much.
  experimental: { middlewareClientMaxBodySize: '17mb' },
  // Security headers set at the app layer so they apply behind any edge proxy
  // (the production nginx doesn't add them; browsers ignore HSTS over plain
  // http, so local dev is unaffected).
  headers: async () => [
    {
      source: '/(.*)',
      headers: [
        { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Content-Security-Policy', value: CSP },
        // Redundant with frame-ancestors but covers older browsers.
        { key: 'X-Frame-Options', value: 'DENY' },
        {
          key: 'Permissions-Policy',
          value: 'camera=(), microphone=(), geolocation=(), browsing-topics=()',
        },
        { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
      ],
    },
    // Later entries win for the same header, so this replaces the CSP above
    // on the Bonk overlay only (every other header stays).
    {
      source: '/overlay/bonk/:path*',
      headers: [{ key: 'Content-Security-Policy', value: BONK_OVERLAY_CSP }],
    },
    // Likewise for the song player overlay only (not the public queue page).
    {
      source: '/overlay/songs/:path*',
      headers: [{ key: 'Content-Security-Policy', value: SONG_PLAYER_CSP }],
    },
    // The whole dashboard, not just its Minecraft page: clicking through from
    // another page keeps the policy of the page that was opened first.
    ...['/dashboard/:path*', '/servers/:path*'].map((source) => ({
      source,
      headers: [{ key: 'Content-Security-Policy', value: DASHBOARD_CSP }],
    })),
    // The homepage channel's public pages (SHORT_PUBLIC_PATHS in @refx/shared).
    {
      source: '/:page(commands|emotes|leaderboard|rewards|tts|deck|mods|frogs)/:path*',
      headers: [{ key: 'Content-Security-Policy', value: VIEWER_SITE_CSP }],
    },
    // And for the homepage only.
    {
      source: '/',
      headers: [{ key: 'Content-Security-Policy', value: HOMEPAGE_CSP }],
    },
    // And for the Minecraft page only (exactly /minecraft; it has no subpages).
    {
      source: '/minecraft',
      headers: [{ key: 'Content-Security-Policy', value: MINECRAFT_CSP }],
    },
    ...DEV_PREVIEW_HEADERS,
  ],
  webpack: (config, { isServer }) => {
    // In a pnpm monorepo, Next bundles Prisma (it's re-exported by a transpiled
    // workspace package); this plugin copies the native query engine next to the
    // server bundle so it's found at runtime.
    if (isServer) {
      config.plugins = config.plugins ?? [];
      config.plugins.push(new PrismaPlugin());
    }
    return config;
  },
};

export default nextConfig;
