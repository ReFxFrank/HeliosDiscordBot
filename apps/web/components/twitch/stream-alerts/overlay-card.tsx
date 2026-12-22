'use client';

import { useState } from 'react';
import { Check, Link2, Volume2 } from 'lucide-react';
import type { TwitchStreamAlerts } from '@refx/shared';
import { Switch } from '../../ui/switch';
import { PageHeader } from '../../ui/page-header';
import { OverlayLinkField } from '../overlay-link-field';
import { DialField, MoreFields } from './design-fields';
import { ObsSetupHelp } from './obs-setup-help';
import { QueueButtons } from './test-buttons';

/**
 * What belongs to the whole overlay, not to one alert: the page's head (the
 * master switch, whether OBS has it open, its link), the volume and queue
 * buttons beside the tabs, and the setup card under the list.
 */

type Change = (change: Partial<Pick<TwitchStreamAlerts, 'enabled' | 'general'>>) => void;

/** Copies the secret OBS link without showing it, for when she is live. */
function CopyLinkButton({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="n-btn"
      onClick={() => {
        void navigator.clipboard.writeText(url).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1800);
        });
      }}
    >
      {copied ? (
        <Check className="i" size={17} aria-hidden />
      ) : (
        <Link2 className="i" size={17} aria-hidden />
      )}
      <span aria-live="polite">{copied ? 'Copied' : 'Copy OBS link'}</span>
    </button>
  );
}

export function OverlayHead({
  overlayUrl,
  enabled,
  overlayOpen,
  onChange,
}: {
  /** The secret overlay address, or null where there's none (previews). */
  overlayUrl: string | null;
  enabled: boolean;
  overlayOpen: boolean;
  onChange: Change;
}) {
  return (
    <PageHeader
      title="Stream Alerts"
      description="What pops up on stream, and the party when someone raids. Every picture, sound and word is yours to pick."
      actions={
        <div className="head-do">
          <span className="head-on">
            <span>
              <b>Alerts on stream</b>
              {!enabled && <span className="n-hint">Goals keep counting. Tests still work.</span>}
            </span>
            <Switch
              checked={enabled}
              onChange={(next) => onChange({ enabled: next })}
              label="Alerts on stream"
            />
          </span>
          <span className={overlayOpen ? 'n-badge is-good' : 'n-badge is-warn'}>
            <span className={overlayOpen ? 'n-dot n-dot-live' : 'n-dot'} aria-hidden />
            {overlayOpen ? 'Open in OBS' : 'Not open in OBS'}
          </span>
          {overlayUrl && <CopyLinkButton url={overlayUrl} />}
        </div>
      }
    />
  );
}

/** Beside the tabs: the master volume, and what to do with the alerts on stream now. */
export function OverlayTools({
  guildId,
  general,
  onChange,
}: {
  guildId: string;
  general: TwitchStreamAlerts['general'];
  onChange: Change;
}) {
  return (
    <div className="tools" role="group" aria-label="On stream now">
      <div className="tools-vol" title="On top of each sound’s and song’s own volume">
        <Volume2 className="i" size={19} aria-hidden />
        <DialField
          label="Master volume"
          value={general.masterVolume}
          min={0}
          max={100}
          unit="%"
          onChange={(masterVolume) => onChange({ general: { ...general, masterVolume } })}
        />
      </div>
      <QueueButtons guildId={guildId} />
    </div>
  );
}

/** Under the list: the pause between alerts, and setting the overlay up in OBS. */
export function OverlayCard({
  guildId,
  overlayUrl,
  general,
  onChange,
}: {
  guildId: string;
  overlayUrl: string | null;
  general: TwitchStreamAlerts['general'];
  onChange: Change;
}) {
  return (
    <section className="n-card a-more" aria-label="The overlay">
      <div className="n-pad">
        <DialField
          label="Pause between alerts"
          hint="Alerts never overlap."
          value={general.gapMs}
          min={0}
          max={3000}
          step={100}
          unit="ms"
          onChange={(gapMs) => onChange({ general: { ...general, gapMs } })}
        />
      </div>
      <MoreFields title="Set it up in OBS or Streamlabs">
        {overlayUrl && (
          <OverlayLinkField
            guildId={guildId}
            purpose="alerts"
            label="OBS browser source"
            value={overlayUrl}
            hint="One source plays every alert and the raid party. Put it over your whole canvas, and keep the link secret."
          />
        )}
        <ObsSetupHelp />
      </MoreFields>
    </section>
  );
}
