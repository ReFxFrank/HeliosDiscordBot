'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { DECK_DEVICE_AP_PREFIX } from '@refx/shared';
import { buttonClass } from '../../ui/button';
import { GlassCard } from '../../ui/glass-card';
import { CardTitle } from '../model-live';

/**
 * The Frog Deck firmware installer: ESP Web Tools' install button (Web
 * Serial, so Chrome or Edge on a computer), loaded in the browser only and
 * only once the browser can use it and the firmware is there. Then the steps
 * to link the device to the deck from a phone.
 */

type State =
  | { kind: 'checking' }
  | { kind: 'insecure' }
  | { kind: 'no-serial' }
  | { kind: 'no-manifest' }
  | { kind: 'failed' }
  | { kind: 'ready'; version: string | null };

/** The manifest's version, or null when it isn't a manifest (or isn't there). */
async function readManifest(url: string): Promise<{ version: string | null } | null> {
  try {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) return null;
    const manifest = (await response.json()) as { version?: unknown; builds?: unknown };
    if (!Array.isArray(manifest.builds) || manifest.builds.length === 0) return null;
    return { version: typeof manifest.version === 'string' ? manifest.version.slice(0, 20) : null };
  } catch {
    return null;
  }
}

export function DeckDeviceInstaller({
  manifest,
  deckHref,
}: {
  manifest: string;
  deckHref: string;
}) {
  const [state, setState] = useState<State>({ kind: 'checking' });
  const slot = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!window.isSecureContext) return setState({ kind: 'insecure' });
      if (!('serial' in navigator)) return setState({ kind: 'no-serial' });
      const found = await readManifest(manifest);
      if (cancelled) return;
      if (!found) return setState({ kind: 'no-manifest' });
      try {
        // Defines <esp-web-install-button>; its flasher loads when it's clicked.
        await import('esp-web-tools');
      } catch {
        if (!cancelled) setState({ kind: 'failed' });
        return;
      }
      if (cancelled) return;
      setState({ kind: 'ready', version: found.version });
    })();
    return () => {
      cancelled = true;
    };
  }, [manifest]);

  useEffect(() => {
    const host = slot.current;
    if (state.kind !== 'ready' || !host) return;
    const install = document.createElement('esp-web-install-button');
    install.setAttribute('manifest', manifest);
    const button = document.createElement('button');
    button.type = 'button';
    button.slot = 'activate';
    button.className = buttonClass('primary');
    button.textContent = state.version ? `Install Frog Deck ${state.version}` : 'Install Frog Deck';
    install.append(button);
    host.replaceChildren(install);
    return () => host.replaceChildren();
  }, [state, manifest]);

  return (
    <div className="flex flex-col gap-5">
      <GlassCard className="flex flex-col gap-4 p-5">
        <CardTitle
          title="1. Install the Frog Deck on the board"
          hint="Works in Chrome or Edge on a computer (Windows, Mac, Linux or a Chromebook). Phones, tablets, Safari and Firefox can’t talk to the board over USB."
        />
        <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm text-[var(--color-fg-secondary)]">
          <li>
            Plug the board into this computer with a USB cable that carries <strong>data</strong>{' '}
            (some charging cables don’t). Boards with two USB ports: use one of them, not both.
          </li>
          <li>
            Click <strong>Install</strong>, pick the board’s port in the list (often “USB Serial”,
            “CH340” or “CP210x”), and say yes to erasing the board.
          </li>
          <li>
            If it says <strong>Failed to initialize</strong>, start again, but hold the board’s{' '}
            <strong>BOOT</strong> button (not RST or EN) while you click the last Install, and let
            go once it’s erasing. Some boards can’t switch to their flashing mode by themselves.
          </li>
          <li>
            Wait until it says it’s done (about a minute), then unplug it. Don’t hold BOOT when you
            plug it back in.
          </li>
        </ol>
        <div
          ref={slot}
          className="flex min-h-10 flex-wrap items-center gap-3"
          style={{ '--md-sys-color-primary': '#3f6b36' } as CSSProperties}
        />
        <InstallerNote state={state} />
        <p className="text-xs text-[var(--color-fg-muted)]">
          No port in the list? Try another cable or USB port. On Windows a CH340 board may need its
          driver from the board’s seller. Installing again erases everything saved on the board:
          Wi-Fi, link, touch calibration and screen settings, so set it up again afterwards.
        </p>
      </GlassCard>

      <GlassCard className="flex flex-col gap-4 p-5">
        <CardTitle
          title="2. Link it to the deck"
          hint="Done from a phone next to the device. The device only ever talks to this website, like the dashboard does."
        />
        <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm text-[var(--color-fg-secondary)]">
          <li>
            Power the board from a 5 V USB wall charger (some boards brown out on a weak computer
            port). The first time, tap the corners it shows to calibrate the touch screen.
          </li>
          <li>
            On a phone, join the Wi-Fi <strong>{DECK_DEVICE_AP_PREFIX}XXXX</strong> with the
            password on the device’s screen (or scan its QR code). The setup page opens by itself;
            if it doesn’t, open <span className="font-mono">http://192.168.4.1</span>.
          </li>
          <li>
            Pick your home Wi-Fi and type its password. Paste the <strong>device link</strong>: on
            the{' '}
            <a className="underline" href={deckHref}>
              Frog Deck page
            </a>
            , Devices card, add a device (Streamer deck for you, Mods’ deck for a mod), then Copy
            its link (use Show link on an existing one).
          </li>
          <li>
            Keep the screen type on <strong>ST7789 (most 2-USB boards)</strong>; the other choices
            are ILI9341 and ST7789 other setup. Save: the device restarts and shows the deck.
          </li>
        </ol>
        <p className="text-xs text-[var(--color-fg-muted)]">
          You only need the cable once: later versions install over Wi-Fi. Hold the gear for 5
          seconds, then tap Update twice. It keeps its Wi-Fi, link and touch setup.
        </p>
        <p className="text-xs text-[var(--color-fg-muted)]">
          To change the Wi-Fi or the link later, hold the gear in the top-right corner for 5
          seconds, then tap Set up Wi-Fi & link. Or plug it in and hold the board’s BOOT button
          while the frog splash shows (not while plugging in: that starts its flashing mode). If the
          colours look wrong, hold the gear for 5 seconds and in Settings change Screen (it cycles
          ST7789, ILI9341, ST7789 alt) or use Swap red/blue: the R G B swatches there should look
          red, green and blue. If a device is lost, use New link or Remove on the Devices card: its
          old link stops working at once.
        </p>
      </GlassCard>
    </div>
  );
}

function InstallerNote({ state }: { state: State }) {
  const note =
    state.kind === 'checking'
      ? { tone: 'muted', text: 'Getting the installer ready…' }
      : state.kind === 'insecure'
        ? {
            tone: 'warn',
            text: 'The installer only works over https. Open the dashboard at its https address.',
          }
        : state.kind === 'no-serial'
          ? {
              tone: 'warn',
              text: 'This browser can’t install it: open this page in Chrome or Edge on a computer.',
            }
          : state.kind === 'no-manifest'
            ? {
                tone: 'warn',
                text: 'The Frog Deck firmware isn’t on the site yet, so there’s nothing to install. Try again after the next update.',
              }
            : state.kind === 'failed'
              ? { tone: 'warn', text: 'The installer didn’t load. Reload the page and try again.' }
              : null;
  if (!note) return null;
  return (
    <p
      className={`text-sm ${note.tone === 'warn' ? 'text-[var(--color-warning)]' : 'text-[var(--color-fg-muted)]'}`}
    >
      {note.text}
    </p>
  );
}
