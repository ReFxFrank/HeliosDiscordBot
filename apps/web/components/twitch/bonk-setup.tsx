import type { ReactNode } from 'react';
import { GlassCard } from '../ui/glass-card';
import { OverlayLinkField } from './overlay-link-field';

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-[var(--color-line-strong)] text-xs font-semibold text-[var(--color-fg-secondary)]">
        {n}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p className="text-sm font-medium text-[var(--color-fg)]">{title}</p>
        <div className="flex flex-col gap-1.5 text-sm text-[var(--color-fg-muted)]">{children}</div>
      </div>
    </li>
  );
}

const em = (text: string) => <span className="text-[var(--color-fg)]">{text}</span>;

/** How to connect VTube Studio and OBS to the Bonk overlay, with its link. */
export function BonkSetup({
  guildId,
  overlayUrl,
  vtsPort,
}: {
  guildId: string;
  overlayUrl: string;
  vtsPort: number;
}) {
  return (
    <GlassCard className="flex flex-col gap-4 p-5">
      <div>
        <h3 className="text-sm font-semibold text-[var(--color-fg)]">Setup</h3>
        <p className="text-xs text-[var(--color-fg-muted)]">
          Once, on the PC you stream from. OBS and VTube Studio must run on the same computer: the
          overlay talks to VTube Studio there, not through this server.
        </p>
      </div>
      <ol className="flex flex-col gap-4">
        <Step n={1} title="Turn on VTube Studio’s plugin API">
          <p>
            In VTube Studio open {em('Settings')} (the gear), scroll to {em('VTube Studio Plugins')}{' '}
            and turn on {em('Start API')}. Its port must be {em(String(vtsPort))}
            {vtsPort === 8001
              ? ', VTube Studio’s default'
              : ', as set under Look & feel below (VTube Studio’s default is 8001)'}
            .
          </p>
        </Step>
        <Step n={2} title="Add the overlay to OBS">
          <OverlayLinkField
            guildId={guildId}
            purpose="bonk"
            label="OBS overlay"
            value={overlayUrl}
            hint="Add a Browser Source with this address. Keep it secret: anyone with it can see your channel’s throws."
          />
          <p>
            Set the width and height to your canvas, e.g. {em('1920')} × {em('1080')}, and make it
            cover the same area as your VTube Studio capture, on top of it. That’s how the overlay
            knows where your model is on screen.
          </p>
          <p>
            Leave {em('Shutdown source when not visible')} off. Tick {em('Control audio via OBS')}{' '}
            if you want the bonk sounds on their own mixer fader.
          </p>
        </Step>
        <Step n={3} title="Allow the plugin in VTube Studio">
          <p>
            A popup asks whether {em('Bonk Overlay')} may control VTube Studio: click {em('Allow')}.
            It only asks once; the status above turns green when it’s connected.
          </p>
        </Step>
        <Step n={4} title="Calibrate and test">
          <p>
            Run the calibration above for each model you use, then try the test buttons. Until a
            model is calibrated, throws aim at the fallback spot under Look &amp; feel.
          </p>
        </Step>
      </ol>
    </GlassCard>
  );
}
