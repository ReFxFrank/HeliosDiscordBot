export default function Loading() {
  return (
    <main className="px-6 py-12">
      <div className="mb-8 h-8 w-48 animate-pulse rounded bg-[var(--color-surface-raised)]" />
      <div className="grid gap-3 sm:grid-cols-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="h-16 animate-pulse rounded-2xl border border-[var(--color-line)] bg-[var(--color-surface)]"
          />
        ))}
      </div>
    </main>
  );
}
