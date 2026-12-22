'use client';

import Link from 'next/link';
import { useStalePageReload } from '../../../lib/use-stale-page-reload';
import { buttonClass } from '../../../components/ui/button';
import { Trouble } from '../../../components/discord/trouble';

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
      <Trouble title="Updating the dashboard…">
        A new version was released while this page was open. Reloading to pick it up.
      </Trouble>
    );
  }
  return (
    <Trouble
      title="This page needs a reload"
      actions={
        <>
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
        </>
      }
    >
      The dashboard was probably updated while this page was open, or your access to this server
      changed. Reload to carry on. A role panel you were building is kept as a draft.
    </Trouble>
  );
}
