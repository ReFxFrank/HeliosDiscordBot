import { Card } from '../../components/ui/glass-card';

/** Shown instead of a public board when one visitor loads it too often. */
export function SlowDown() {
  return (
    <div className="grid min-h-screen place-items-center px-4">
      <Card className="max-w-sm p-6 text-center">
        <h1 className="text-lg font-semibold text-[var(--color-fg)]">Slow down a little</h1>
        <p className="mt-2 text-sm text-[var(--color-fg-muted)]">
          This page was loaded a lot from your connection just now. Wait a minute, then refresh.
        </p>
      </Card>
    </div>
  );
}
