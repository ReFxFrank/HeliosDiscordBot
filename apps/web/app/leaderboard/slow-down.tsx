/** Shown instead of a public board when one visitor loads it too often. */
export function SlowDown() {
  return (
    <div className="grid min-h-screen place-items-center px-4">
      <div className="glass max-w-sm rounded-2xl p-6 text-center">
        <h1 className="text-lg font-semibold text-white">Slow down a little</h1>
        <p className="mt-2 text-sm text-white/60">
          This page was loaded a lot from your connection just now. Wait a minute, then refresh.
        </p>
      </div>
    </div>
  );
}
