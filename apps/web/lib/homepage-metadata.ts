import type { Metadata } from 'next';
import type { HomepageView } from './homepage';

/** Search/share description: the tagline, else the start of the about text, ≤160 chars. */
export function homepageDescription(view: Pick<HomepageView, 'homepage' | 'displayName'>): string {
  const source =
    view.homepage.tagline ||
    view.homepage.about ||
    `${view.displayName} streams on Twitch. Schedule, community and links.`;
  const text = source.replace(/\s+/g, ' ').trim();
  if (text.length <= 160) return text;
  const cut = text.slice(0, 157);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 120)).trimEnd()}…`;
}

/** "@name" from the homepage's X (Twitter) link, for twitter:site / twitter:creator. */
export function twitterHandle(url: string): string | null {
  try {
    const { hostname, pathname } = new URL(url);
    if (!/^(www\.)?(x|twitter)\.com$/i.test(hostname)) return null;
    const name = pathname.split('/')[1]?.replace(/^@/, '') ?? '';
    return /^\w{1,15}$/.test(name) ? `@${name}` : null;
  } catch {
    return null;
  }
}

/** Where the homepage's own icons and share card are served (public/home, app/home-assets). */
export const HOMEPAGE_FAVICON = '/home/frog.svg';
export const HOMEPAGE_APPLE_ICON = '/home-assets/apple-icon';
export const HOMEPAGE_CARD = '/home-assets/card';

/**
 * Title, description, canonical URL, icons and link previews for the
 * homepage. The share image is a 1200x630 card drawn for the channel
 * (lib/homepage-images.tsx), which Discord and X show whole, unlike a 16:9
 * banner. The favicon and home-screen icon are the frog, not the bot's logo.
 * Unlike the dashboard, it may be indexed.
 */
export function homepageMetadata(view: HomepageView): Metadata {
  const title = view.homepage.eyebrow
    ? `${view.displayName} | ${view.homepage.eyebrow} on Twitch`
    : `${view.displayName} | Twitch streamer`;
  const description = homepageDescription(view);
  const url = view.origin ? `${view.origin}/` : undefined;
  const image = {
    url: view.origin ? `${view.origin}${HOMEPAGE_CARD}` : HOMEPAGE_CARD,
    width: 1200,
    height: 630,
    alt: `${view.displayName} on Twitch`,
  };
  const handle = view.homepage.socials.twitter ? twitterHandle(view.homepage.socials.twitter) : null;
  return {
    title: { absolute: title },
    description,
    applicationName: view.displayName,
    robots: { index: true, follow: true },
    icons: {
      icon: [{ url: HOMEPAGE_FAVICON, type: 'image/svg+xml' }],
      shortcut: HOMEPAGE_FAVICON,
      apple: [{ url: HOMEPAGE_APPLE_ICON, sizes: '180x180', type: 'image/png' }],
    },
    ...(url ? { alternates: { canonical: url } } : {}),
    openGraph: {
      type: 'website',
      siteName: view.displayName,
      title,
      description,
      ...(url ? { url } : {}),
      images: [image],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [image.url],
      ...(handle ? { site: handle, creator: handle } : {}),
    },
  };
}
