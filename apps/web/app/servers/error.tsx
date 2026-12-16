'use client';

import Link from 'next/link';
import { useStalePageReload } from '../../lib/use-stale-page-reload';
import { buttonClass } from '../../components/ui/button';
import { Card } from '../../components/ui/glass-card';
import { FrogOnPad } from '../../components/ui/empty-state';

export default function ServersError({ error, reset }: { error: Error; reset: () => void }) {
  // A page left open across a dashboard update: one reload fixes it.
  const reloading = useStalePageReload(error);
  if (reloading) return null;
  return (
    <main className="mx-auto mt-16 max-w-md px-6">
      <Card className="flex flex-col items-center p-8 text-center">
        <FrogOnPad className="h-20 w-[120px]" />
        <h2 className="mt-4 text-lg font-semibold text-[var(--color-fg)]">
          Couldn’t load your servers
        </h2>
        <p className="mt-1.5 text-sm text-[var(--color-fg-muted)]">
          We hit a problem talking to Discord or the database. Please try again.
        </p>
        <div className="mt-6 flex justify-center gap-2">
          <button type="button" onClick={reset} className={buttonClass('primary')}>
            Try again
          </button>
          <Link href="/servers" className={buttonClass('secondary')}>
            Your servers
          </Link>
        </div>
      </Card>
    </main>
  );
}
