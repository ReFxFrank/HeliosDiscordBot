import { Card } from '../../components/ui/glass-card';
import { PublicShell } from '../../components/pond/public-shell';
import { TroubleScene } from '../../components/pond/trouble/trouble-scene';
import { homepageChannel } from '../../lib/homepage-env';

const TITLE = 'Slow down a little';
const TEXT =
  'This page was loaded a lot from your connection just now. Wait a minute, then refresh.';

/**
 * Shown instead of a public board when one visitor loads it too often. It
 * looks nothing up (that is what is being spared): an instance with a homepage
 * channel frames it with that name, any other keeps the plain card.
 */
export function SlowDown() {
  const channel = homepageChannel();
  if (channel) {
    return (
      <PublicShell className="pg-trouble" site={{ channel, homeHref: '/', tabs: [] }}>
        <TroubleScene kind="slow" title={TITLE} text={TEXT} />
      </PublicShell>
    );
  }
  return (
    <div className="grid min-h-screen place-items-center px-4">
      <Card className="max-w-sm p-6 text-center">
        <h1 className="text-lg font-semibold text-[var(--color-fg)]">{TITLE}</h1>
        <p className="mt-2 text-sm text-[var(--color-fg-muted)]">{TEXT}</p>
      </Card>
    </div>
  );
}
