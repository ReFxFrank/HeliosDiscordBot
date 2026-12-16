'use client';

import Link from 'next/link';
import { useStalePageReload } from '../../../lib/use-stale-page-reload';
import { buttonClass } from '../../../components/ui/button';
import { Card } from '../../../components/ui/glass-card';
import { FrogOnPad } from '../../../components/ui/empty-state';

/**
 * Error page for a server's dashboard. The usual cause is a page left open
 * across a dashboard update, which is reloaded automatically (see
 * `useStalePageReload`). If that didn't help, "Reload" does a full page load;
 * `reset()` alone would re-render the same stale code and fail again.
 */
export default function GuildError({ error }: { error: Error; reset: () => void }) {
  const reloading = useStalePageReload(error);
  if (reloading) {
    return (
      <Card className="mx-auto mt-10 max-w-md p-8 text-center">
        <h2 className="text-lg font-semibold text-[var(--color-fg)]">Updating the dashboard…</h2>
        <p className="mt-1.5 text-sm text-[var(--color-fg-muted)]">
          A new version was released while this page was open. Reloading to pick it up.
        </p>
      </Card>
    );
  }
  return (
    <Card className="mx-auto mt-10 flex max-w-md flex-col items-center p-8 text-center">
      <FrogOnPad className="h-20 w-[120px]" />
      <h2 className="mt-4 text-lg font-semibold text-[var(--color-fg)]">This page needs a reload</h2>
      <p className="mt-1.5 text-sm text-[var(--color-fg-muted)]">
        The dashboard was probably updated while this page was open, or your access to this server
        changed. Reload to carry on. A role panel you were building is kept as a draft.
      </p>
      <div className="mt-6 flex justify-center gap-2">
        <button
          type="button"
          onClick={() => window.location.reload()}
          className={buttonClass('primary')}
        >
          Reload
        </button>
        <Link href="/servers" className={buttonClass('secondary')}>
          Back to servers
        </Link>
      </div>
    </Card>
  );
}
