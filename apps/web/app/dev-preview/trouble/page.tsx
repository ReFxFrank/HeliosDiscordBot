import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { SlowDown } from '../../leaderboard/slow-down';

/**
 * DEV ONLY: the "something went wrong" pages. The same gate as /dev-preview.
 * ?what=slow (the default: too many visits), ?what=lost (a notFound()),
 * ?what=error (a page that throws, for app/error.tsx). The viewer site's own
 * error view shows at /rewards, which has no database to read here.
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Trouble preview', robots: { index: false } };
export const viewport: Viewport = { themeColor: '#fbf3e4' };

export default async function TroublePreviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const { what } = await searchParams;
  if (what === 'lost') notFound();
  if (what === 'error') throw new Error('Preview of the error page');
  return <SlowDown />;
}
