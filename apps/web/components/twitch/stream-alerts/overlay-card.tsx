'use client';

import type { TwitchStreamAlerts } from '@refx/shared';
import { Card } from '../../ui/glass-card';
import { Field } from '../../ui/form';
import { Badge } from '../../ui/badge';
import { ToggleRow } from '../ui';
import { OverlayLinkField } from '../overlay-link-field';
import { NumberBox } from './design-fields';
import { ObsSetupHelp } from './obs-setup-help';
import { QueueButtons } from './test-buttons';

/**
 * The card at the top of the Stream Alerts page: the master switch, the
 * secret OBS link, whether the overlay is open, the master volume and the
 * queue buttons, with the setup steps folded under them.
 */
export function OverlayCard({
  guildId,
  overlayUrl,
  value,
  overlayOpen,
  onChange,
}: {
  guildId: string;
  /** The secret overlay address, or null where there's none (previews). */
  overlayUrl: string | null;
  value: TwitchStreamAlerts;
  overlayOpen: boolean;
  onChange: (change: Partial<Pick<TwitchStreamAlerts, 'enabled' | 'general'>>) => void;
}) {
  return (
    <Card className="flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-[var(--color-fg)]">Stream Alerts overlay</h3>
          <p className="text-xs text-[var(--color-fg-muted)]">
            One browser source plays every goal alert, event alert and the raid party.
          </p>
        </div>
        {overlayOpen ? (
          <Badge tone="success" dot>
            Open in OBS
          </Badge>
        ) : (
          <Badge tone="warning" dot>
            Not open
          </Badge>
        )}
      </div>

      <ToggleRow
        title="Stream alerts"
        description="Off: nothing plays on stream, but goals keep counting. Tests still work."
        checked={value.enabled}
        onChange={(enabled) => onChange({ enabled })}
      />

      {overlayUrl && (
        <OverlayLinkField
          guildId={guildId}
          purpose="alerts"
          label="OBS browser source"
          value={overlayUrl}
          hint="Add a Browser Source with this address over your whole canvas. Keep the link secret."
        />
      )}
      <ObsSetupHelp />

      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Master volume (%)"
          hint="Applied on top of each sound’s and song’s own volume."
        >
          <NumberBox
            value={value.general.masterVolume}
            min={0}
            max={100}
            onChange={(masterVolume) => onChange({ general: { ...value.general, masterVolume } })}
          />
        </Field>
        <Field label="Pause between alerts (ms)" hint="0 to 3,000. Alerts never overlap.">
          <NumberBox
            value={value.general.gapMs}
            min={0}
            max={3000}
            step={100}
            onChange={(gapMs) => onChange({ general: { ...value.general, gapMs } })}
          />
        </Field>
      </div>

      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium text-[var(--color-fg)]">On stream now</p>
        <QueueButtons guildId={guildId} />
      </div>
    </Card>
  );
}
