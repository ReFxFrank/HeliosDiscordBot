'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useStalePageReload } from '../lib/use-stale-page-reload';
import { buttonClass } from '../components/ui/button';
import { Card } from '../components/ui/glass-card';
import { FrogOnPad } from '../components/ui/empty-state';
import { TroubleAlone } from '../components/pond/trouble/trouble-alone';
import { TroubleScene } from '../components/pond/trouble/trouble-scene';
import { TryAgain, useRetry } from '../components/pond/trouble/try-again';

/** The dashboard and the stream overlays keep the plain card; every other page is public. */
const PLAIN_CARD = /^\/(servers|dashboard|admin|account|overlay)(\/|$)/;

export default function AppError({ error, reset }: { error: Error; reset: () => void }) {
  // A page left open across a dashboard update: one reload fixes it.
  const reloading = useStalePageReload(error);
  const path = usePathname();
  if (reloading) return null;
  if (!PLAIN_CARD.test(path ?? '')) return <PublicError reset={reset} />;
  return (
    <main className="mx-auto mt-16 max-w-md px-6">
      <Card className="flex flex-col items-center p-8 text-center">
        <FrogOnPad className="h-20 w-[120px]" />
        <h2 className="mt-4 text-lg font-semibold text-[var(--color-fg)]">Something went wrong</h2>
        <p className="mt-1.5 text-sm text-[var(--color-fg-muted)]">
          An unexpected error occurred. Please try again.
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

function PublicError({ reset }: { reset: () => void }) {
  const { retrying, retry } = useRetry(reset);
  return (
    <TroubleAlone>
      <TroubleScene
        kind="busy"
        title="Something went wrong"
        text="This page couldn’t be loaded just now. Try again in a moment."
        alert
        waiting={retrying}
      >
        <TryAgain retrying={retrying} onRetry={retry} />
        {/* A plain <a>: "/" needs its own Content-Security-Policy (see next.config.ts). */}
        <a className="d-btn d-btn-paper" href="/">
          Back home
        </a>
      </TroubleScene>
    </TroubleAlone>
  );
}
