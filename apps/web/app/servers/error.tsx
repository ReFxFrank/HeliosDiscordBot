'use client';

import Link from 'next/link';
import { useStalePageReload } from '../../lib/use-stale-page-reload';
import { buttonClass } from '../../components/ui/button';
import { Trouble } from '../../components/discord/trouble';
import { nightFonts } from '../../components/pond/night-fonts';

export default function ServersError({ error, reset }: { error: Error; reset: () => void }) {
  // A page left open across a dashboard update: one reload fixes it.
  const reloading = useStalePageReload(error);
  if (reloading) return null;
  return (
    <div className={`night min-h-screen ${nightFonts}`}>
      <main className="n-page">
        <Trouble
          title="Couldn’t load your servers"
          actions={
            <>
              <button type="button" onClick={reset} className={buttonClass('primary')}>
                Try again
              </button>
              <Link href="/servers" className={buttonClass('secondary')}>
                Your servers
              </Link>
            </>
          }
        >
          We hit a problem talking to Discord or the database. Please try again.
        </Trouble>
      </main>
    </div>
  );
}
