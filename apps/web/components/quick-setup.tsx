'use client';

import { BRAND } from '@refx/shared';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  Gamepad2,
  Radio,
  LifeBuoy,
  Loader2,
  Sparkles,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import { SETUP_PRESETS, type SetupPreset } from '../lib/setup-presets';
import { applySetupPreset, dismissSetup } from '../lib/setup-actions';
import { SpotlightCard } from './ui/spotlight-card';
import { Badge } from './ui/badge';
import { LilyPadMotif } from './ui/page-header';
import { cn } from '../lib/utils';

const PRESET_ICONS: Record<SetupPreset['icon'], LucideIcon> = {
  Users,
  Gamepad2,
  Radio,
  LifeBuoy,
  Sparkles,
};

// Discord names can embed Unicode directional-override characters (e.g. U+202E),
// which visually reverse the surrounding text — strip them so the name reads
// correctly and can't flip the rest of the heading. Covers the bidi embeddings/
// overrides (U+202A–U+202E), isolates (U+2066–U+2069), marks (U+200E/200F) and
// the Arabic letter mark (U+061C).
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/g;
function cleanName(name: string): string {
  return name.replace(BIDI_CONTROLS, '').trim() || 'your server';
}

/**
 * First-run quick-setup wizard shown on the server overview until the owner
 * picks a preset or skips (both persist `setupCompletedAt`, so it never nags
 * again). Each card applies a curated bundle of modules with the bot's own
 * defaults; the grid below then reflects the result after revalidation.
 */
export function QuickSetup({ guildId, guildName }: { guildId: string; guildName: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  // Which action is in flight, so we can spin only that card / the skip link.
  const [active, setActive] = useState<string | null>(null);

  function apply(key: string): void {
    if (pending) return;
    setActive(key);
    startTransition(async () => {
      await applySetupPreset(guildId, key).catch(() => undefined);
      setActive(null);
      // Re-fetch the overview so the wizard closes and the grid reflects the
      // newly-enabled modules without a manual refresh.
      router.refresh();
    });
  }

  function skip(): void {
    if (pending) return;
    setActive('__skip');
    startTransition(async () => {
      await dismissSetup(guildId).catch(() => undefined);
      setActive(null);
      router.refresh();
    });
  }

  return (
    <section className="card relative overflow-hidden rounded-2xl border-[var(--color-accent-line)] p-6 sm:p-8">
      <LilyPadMotif className="pointer-events-none absolute -right-6 -top-4 hidden h-32 w-72 md:block" />

      <button
        type="button"
        onClick={skip}
        disabled={pending}
        aria-label="Skip setup"
        className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-md text-[var(--color-fg-subtle)] transition-colors hover:bg-[var(--color-surface-raised)] hover:text-[var(--color-fg)] disabled:opacity-50"
      >
        {active === '__skip' ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <X className="h-4 w-4" />
        )}
      </button>

      <div className="relative">
        <Badge tone="accent">
          <Sparkles className="h-3.5 w-3.5" /> Quick setup
        </Badge>
        <h2 className="mt-3 text-xl font-semibold tracking-tight text-[var(--color-fg)] sm:text-2xl">
          Welcome to {BRAND.name} — let&rsquo;s set up{' '}
          <bdi className="text-[var(--color-accent)]">{cleanName(guildName)}</bdi>
        </h2>
        <p className="mt-2 max-w-2xl text-sm text-pretty text-[var(--color-fg-muted)]">
          Pick a starting point and we&rsquo;ll turn on a sensible bundle of modules with smart
          defaults. You can fine-tune everything below afterward — nothing here is permanent.
        </p>

        <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {SETUP_PRESETS.map((preset) => {
            const Icon = PRESET_ICONS[preset.icon];
            const isActive = active === preset.key;
            return (
              <SpotlightCard
                key={preset.key}
                className={cn(
                  'rounded-xl border border-[var(--color-line)] bg-[var(--color-surface-sunken)]',
                  'hover:border-[var(--color-accent-line)]',
                  pending && !isActive && 'opacity-50',
                )}
              >
                <button
                  type="button"
                  onClick={() => apply(preset.key)}
                  disabled={pending}
                  className="group flex h-full w-full flex-col gap-3 rounded-xl p-4 text-left disabled:cursor-not-allowed"
                >
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[var(--color-accent-soft)] text-[var(--color-accent)] inset-ring inset-ring-[var(--color-accent-line)]">
                    {isActive ? (
                      <Loader2 className="h-[18px] w-[18px] animate-spin" />
                    ) : (
                      <Icon className="h-[18px] w-[18px]" />
                    )}
                  </span>
                  <div>
                    <p className="flex items-center gap-1.5 text-sm font-semibold text-[var(--color-fg)]">
                      {preset.name}
                      <ArrowRight className="h-3.5 w-3.5 -translate-x-1 text-[var(--color-fg-subtle)] opacity-0 transition-all group-hover:translate-x-0 group-hover:opacity-100" />
                    </p>
                    <p className="mt-1 text-xs text-[var(--color-fg-muted)]">{preset.tagline}</p>
                  </div>
                </button>
              </SpotlightCard>
            );
          })}
        </div>

        <button
          type="button"
          onClick={skip}
          disabled={pending}
          className="mt-4 text-sm font-medium text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)] disabled:opacity-50"
        >
          Skip for now — I&rsquo;ll configure modules myself
        </button>
      </div>
    </section>
  );
}
