import { nightFonts } from '../../components/pond/night-fonts';

export default function Loading() {
  return (
    <div className={`night min-h-screen ${nightFonts}`}>
      <main className="n-page" aria-busy="true" aria-label="Loading">
        <div className="mb-8 h-9 w-56 animate-pulse rounded-lg bg-[var(--color-surface-raised)] motion-reduce:animate-none" />
        <div className="grid gap-3 sm:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="card h-16 animate-pulse rounded-2xl motion-reduce:animate-none"
            />
          ))}
        </div>
      </main>
    </div>
  );
}
