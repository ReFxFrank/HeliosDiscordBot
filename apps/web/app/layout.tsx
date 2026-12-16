import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { BRAND, FEATURES } from '@refx/shared';
import './globals.css';

// Shown in link previews (Discord embeds) and the browser tab.
const TITLE = `${BRAND.name} — ${BRAND.community} Dashboard`;
const DESCRIPTION = `Configure ${BRAND.name}, the Discord bot for the ${BRAND.community}${FEATURES.fivem ? ' FiveM' : ''} community.`;
// Icon slots use the instance logo; without one the browser falls back to none.
const ICONS = BRAND.logo ? [BRAND.logo] : [];

/** Page background (globals.css --color-base), for the mobile browser chrome. */
const THEME_COLOR = '#0c0d0f';

/** Absolute base for OG/Twitter image URLs; only set when the deploy URL is known. */
function metadataBase(): URL | undefined {
  const raw = process.env.AUTH_URL;
  if (!raw) return undefined;
  try {
    return new URL(raw);
  } catch {
    return undefined;
  }
}

export const metadata: Metadata = {
  metadataBase: metadataBase(),
  title: {
    default: TITLE,
    template: `%s · ${BRAND.name}`,
  },
  description: DESCRIPTION,
  applicationName: BRAND.name,
  icons: BRAND.logo ? { icon: BRAND.logo, shortcut: BRAND.logo, apple: BRAND.logo } : undefined,
  // Dashboard pages sit behind Discord sign-in; keep them out of search results.
  robots: { index: false, follow: false },
  openGraph: {
    type: 'website',
    siteName: BRAND.name,
    title: TITLE,
    description: DESCRIPTION,
    images: ICONS.map((url) => ({ url, alt: BRAND.community })),
  },
  twitter: {
    card: 'summary',
    title: TITLE,
    description: DESCRIPTION,
    images: ICONS,
  },
};

export const viewport: Viewport = {
  themeColor: THEME_COLOR,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
