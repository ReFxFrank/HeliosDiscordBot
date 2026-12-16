/** Skeleton in the Overview's shape: header, three stat tiles, module cards. */
export default function Loading() {
  return (
    <div className="flex flex-col gap-8" aria-busy="true" aria-label="Loading">
      <div className="flex flex-col gap-2">
        <div className="h-4 w-20 animate-pulse rounded bg-[var(--color-surface-raised)]" />
        <div className="h-8 w-64 animate-pulse rounded-md bg-[var(--color-surface-raised)]" />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="card h-[120px] animate-pulse rounded-2xl" />
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="card h-40 animate-pulse rounded-2xl" />
        ))}
      </div>
    </div>
  );
}
