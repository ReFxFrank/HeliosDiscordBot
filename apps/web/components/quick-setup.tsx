'use client';

import { BRAND } from '@refx/shared';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Gamepad2, Radio, LifeBuoy, Loader2, Sparkles, Users, type LucideIcon } from 'lucide-react';
import { SETUP_PRESETS, type SetupPreset } from '../lib/setup-presets';
import { applySetupPreset, dismissSetup } from '../lib/setup-actions';
import { Card } from './ui/glass-card';
import { buttonClass } from './ui/button';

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
export function QuickSetup({
  guildId,
  guildName,
  enabled = {},
}: {
  guildId: string;
  guildName: string;
  /** module key -> on, to say how many more each pick would turn on. */
  enabled?: Record<string, boolean>;
}) {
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
    <Card className="overflow-hidden">
      <section aria-labelledby="quick-setup">
        <div className="n-card-h" style={{ border: 0 }}>
          <h2 id="quick-setup" className="n-h2">
            Quick setup
          </h2>
          <button
            type="button"
            onClick={skip}
            disabled={pending}
            aria-label="Skip setup"
            className={buttonClass('ghost', 'sm')}
          >
            {active === '__skip' && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
            Skip for now
          </button>
          <p className="n-hint" style={{ flexBasis: '100%' }}>
            Welcome to {BRAND.name}. Pick a starting point for <bdi>{cleanName(guildName)}</bdi> and
            we&rsquo;ll turn on a sensible set of modules. You can change everything afterwards.
          </p>
        </div>

        <div className="kits">
          {SETUP_PRESETS.map((preset) => {
            const Icon = PRESET_ICONS[preset.icon];
            const more = preset.modules.filter((module) => !enabled[module]).length;
            return (
              <button
                key={preset.key}
                type="button"
                className="kit"
                onClick={() => apply(preset.key)}
                disabled={pending}
              >
                <span className="n-icon n-icon-on" aria-hidden="true">
                  {active === preset.key ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <Icon className="h-5 w-5" />
                  )}
                </span>
                <span>
                  <b>{preset.name}</b>
                  <small>{preset.tagline}</small>
                  <em>{more ? `Turns on ${more} more` : 'All of these are on'}</em>
                </span>
              </button>
            );
          })}
        </div>
      </section>
    </Card>
  );
}
