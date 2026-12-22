/** Skeleton in the Overview's shape: header, then the pond with its leaves. */
export default function Loading() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading">
      <div className="flex flex-col gap-2">
        <div className="h-9 w-64 animate-pulse rounded-lg bg-[var(--color-surface-raised)] motion-reduce:animate-none" />
        <div className="h-4 w-80 max-w-full animate-pulse rounded bg-[var(--color-surface-raised)] motion-reduce:animate-none" />
      </div>
      <div className="flex flex-wrap gap-6 rounded-[20px] border border-[#20382a] bg-[#101c16] p-6">
        {Array.from({ length: 18 }).map((_, i) => (
          <div
            key={i}
            className="h-[72px] w-[72px] animate-pulse rounded-full bg-[#1b2e23] motion-reduce:animate-none"
          />
        ))}
      </div>
    </div>
  );
}
