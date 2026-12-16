import { ImageResponse } from 'next/og';
import type { HomepageView } from './homepage';
import { FROG_SVG } from './homepage-frog';
import { homepageDescription } from './homepage-metadata';

/**
 * The streamer homepage's generated images: the 180x180 Apple touch icon and
 * the 1200x630 link-preview card (Discord, X, iMessage crop a 16:9 banner;
 * 1.91:1 is what they all show whole). Drawn with next/og, in the page's
 * palette, from original art only. Server only.
 */

const FROG_URI = `data:image/svg+xml;base64,${Buffer.from(FROG_SVG).toString('base64')}`;

const CREAM = '#fbf3e4';
const SURFACE = '#fffaf0';
const COCOA = '#4a2c24';
const TEXT = '#2b1a15';
const TEXT_2 = '#5a3b31';
const SAGE = '#8dbb73';
const SAGE_DEEP = '#2f5a2b';
const SAGE_BG = '#e4efd6';
const PLAID = 'rgba(233, 165, 149, 0.22)';

/** Generated images change only when the settings do; let browsers and Discord reuse them. */
const CACHE = 'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400';

export const AVATAR_FETCH_MS = 1_500;
const AVATAR_MAX_BYTES = 2 * 1024 * 1024;

/**
 * The Twitch avatar as a data: URI for the card, or null. Fetched here (not
 * by the image renderer) so a slow or broken CDN only drops the picture.
 * The URL was already checked to be on Twitch's CDN (twitch-channel-info.ts).
 */
export async function avatarDataUri(url: string | null): Promise<string | null> {
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(AVATAR_FETCH_MS) });
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || !/^image\/(png|jpeg)$/.test(type.split(';')[0]!.trim())) return null;
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength > AVATAR_MAX_BYTES) return null;
    return `data:${type.split(';')[0]!.trim()};base64,${Buffer.from(bytes).toString('base64')}`;
  } catch {
    return null;
  }
}

/** 180x180 home-screen icon: the frog on a cream tile (iOS rounds the corners). */
export function homepageAppleIcon(): ImageResponse {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: SAGE_BG,
        }}
      >
        <img src={FROG_URI} width={140} height={133} alt="" />
      </div>
    ),
    { width: 180, height: 180, headers: { 'Cache-Control': CACHE } },
  );
}

function clamp(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}

/** 1200x630 share card: gingham, a cream card with the avatar, name, line above it and tagline. */
export function homepageCard(
  view: Pick<HomepageView, 'displayName' | 'channel' | 'homepage'>,
  avatar: string | null,
): ImageResponse {
  const eyebrow = clamp(view.homepage.eyebrow, 48);
  const tagline = clamp(homepageDescription(view), 120);
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: '#fdf0e7',
          backgroundImage: `linear-gradient(90deg, ${PLAID} 50%, transparent 50%), linear-gradient(0deg, ${PLAID} 50%, transparent 50%)`,
          backgroundSize: '64px 64px',
        }}
      >
        <div
          style={{
            width: 1060,
            height: 470,
            display: 'flex',
            alignItems: 'center',
            gap: 56,
            padding: '0 64px',
            border: `6px solid ${COCOA}`,
            borderRadius: 48,
            background: SURFACE,
            boxShadow: `0 12px 0 ${COCOA}`,
          }}
        >
          <div
            style={{
              width: 280,
              height: 280,
              flexShrink: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: `7px solid ${COCOA}`,
              borderRadius: 999,
              background: avatar ? CREAM : SAGE_BG,
              boxShadow: `14px 14px 0 ${SAGE}`,
              overflow: 'hidden',
            }}
          >
            <img
              src={avatar ?? FROG_URI}
              alt=""
              width={avatar ? 266 : 200}
              height={avatar ? 266 : 190}
              style={{ borderRadius: avatar ? 999 : 0 }}
            />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
            {eyebrow && (
              <div
                style={{
                  display: 'flex',
                  alignSelf: 'flex-start',
                  padding: '8px 22px',
                  borderRadius: 999,
                  background: SAGE_BG,
                  color: SAGE_DEEP,
                  fontSize: 28,
                }}
              >
                {eyebrow}
              </div>
            )}
            <div
              style={{
                display: 'flex',
                marginTop: 18,
                color: TEXT,
                fontSize: view.displayName.length > 16 ? 64 : 78,
                letterSpacing: -1,
                lineHeight: 1.05,
              }}
            >
              {clamp(view.displayName, 25)}
            </div>
            <div style={{ display: 'flex', marginTop: 18, color: TEXT_2, fontSize: 30, lineHeight: 1.4 }}>
              {tagline}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 28, color: SAGE_DEEP, fontSize: 28 }}>
              <img src={FROG_URI} width={44} height={42} alt="" />
              twitch.tv/{view.channel}
            </div>
          </div>
        </div>
      </div>
    ),
    { width: 1200, height: 630, headers: { 'Cache-Control': CACHE } },
  );
}
