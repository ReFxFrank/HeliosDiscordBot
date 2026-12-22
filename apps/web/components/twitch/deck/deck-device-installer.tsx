'use client';

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { DECK_DEVICE_AP_PREFIX } from '@refx/shared';
import { buttonClass } from '../../ui/button';
import './deck-setup.css';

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
  const [step, setStep] = useState(0);

  /** Opens a step and keeps the keyboard on its heading (the button pressed is gone). */
  const go = (to: number) => {
    setStep(to);
    document.getElementById(`deck-step-${to}`)?.focus();
  };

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

  /** The next step's button, under the words of this one. */
  const next = (to: number, label: string) => (
    <button type="button" className={buttonClass('secondary', 'md')} onClick={() => go(to)}>
      {label}
    </button>
  );

  const steps: { title: string; body: ReactNode }[] = [
    {
      title: 'Plug the board in',
      body: (
        <>
          <p>
            Plug the board into this computer with a USB cable that carries <strong>data</strong>{' '}
            (some charging cables don’t). Boards with two USB ports: use one of them, not both.
          </p>
          <p className="n-hint">
            Works in Chrome or Edge on a computer (Windows, Mac, Linux or a Chromebook). Phones,
            tablets, Safari and Firefox can’t talk to the board over USB.
          </p>
          {next(1, 'It’s plugged in')}
        </>
      ),
    },
    {
      title: 'Install the Frog Deck on the board',
      body: (
        <>
          <p>
            Click <strong>Install</strong>, pick the board’s port in the list (often “USB Serial”,
            “CH340” or “CP210x”), and say yes to erasing the board.
          </p>
          <p>
            Wait until it says it’s done (about a minute), then unplug it. Don’t hold BOOT when you
            plug it back in.
          </p>
          <div
            ref={slot}
            className="flex min-h-10 flex-wrap items-center gap-3"
            style={{ '--md-sys-color-primary': '#3f6b36' } as CSSProperties}
          />
          <InstallerNote state={state} />
          <p className="n-hint">
            Installing again erases everything saved on the board: Wi-Fi, link, touch calibration
            and screen settings.
          </p>
          {next(2, 'It’s installed')}
        </>
      ),
    },
    {
      title: 'Power it, then tap the corners',
      body: (
        <>
          <p>
            Power the board from a 5 V USB wall charger (some boards brown out on a weak computer
            port). The first time, tap the corners it shows to calibrate the touch screen.
          </p>
          {next(3, 'It’s calibrated')}
        </>
      ),
    },
    {
      title: 'Join its Wi-Fi from your phone',
      body: (
        <>
          <p>
            On a phone next to the device, join the Wi-Fi{' '}
            <strong>{DECK_DEVICE_AP_PREFIX}XXXX</strong> with the password on the device’s screen
            (or scan its QR code). The setup page opens by itself; if it doesn’t, open{' '}
            <span className="font-mono">http://192.168.4.1</span>.
          </p>
          <p className="n-hint">
            The device only ever talks to this website, like the dashboard does.
          </p>
          {next(4, 'I’m on the setup page')}
        </>
      ),
    },
    {
      title: 'Give it your Wi-Fi and its link',
      body: (
        <>
          <p>
            Pick your home Wi-Fi and type its password. Paste the <strong>device link</strong>: on
            the{' '}
            <a className="underline" href={deckHref}>
              Frog Deck page
            </a>
            , Devices card, add a device (Streamer deck for you, Mods’ deck for a mod), then Copy
            its link (use Show link on an existing one).
          </p>
          {next(5, 'Both are in')}
        </>
      ),
    },
    {
      title: 'Save',
      body: (
        <p>
          Keep the screen type on <strong>ST7789 (most 2-USB boards)</strong>; the other choices are
          ILI9341 and ST7789 other setup. Save: the device restarts and shows the deck.
        </p>
      ),
    },
  ];

  return (
    <div className="pg-deck-setup">
      <div className="walk">
        <ol>
          {steps.map((item, index) => (
            <li key={item.title} className="step" data-open={step === index}>
              <h2>
                <button
                  id={`deck-step-${index}`}
                  type="button"
                  aria-expanded={step === index}
                  aria-controls={`deck-step-body-${index}`}
                  onClick={() => setStep(index)}
                >
                  <span className="n">{index + 1}</span>
                  {item.title}
                </button>
              </h2>
              {/* Hidden, not unmounted: the install button stays where it was put. */}
              <div id={`deck-step-body-${index}`} className="body" hidden={step !== index}>
                {item.body}
              </div>
            </li>
          ))}
        </ol>
        <div className="show" aria-hidden="true">
          <DeviceArt step={step} />
        </div>
      </div>

      <section className="off">
        <h2>If something’s off</h2>
        <div>
          <details>
            <summary>There’s no port in the list</summary>
            <p>
              Try another cable or USB port. On Windows a CH340 board may need its driver from the
              board’s seller.
            </p>
          </details>
          <details>
            <summary>It says “Failed to initialize”</summary>
            <p>
              Start again, but hold the board’s <strong>BOOT</strong> button (not RST or EN) while
              you click the last Install, and let go once it’s erasing. Some boards can’t switch to
              their flashing mode by themselves.
            </p>
          </details>
          <details>
            <summary>The colours look wrong</summary>
            <p>
              Tap the gear and in Settings tap Screen twice (it cycles ST7789, ILI9341, ST7789 alt)
              or use Swap red/blue: the R G B swatches there should look red, green and blue.
            </p>
          </details>
          <details>
            <summary>I want to change its Wi-Fi or its link</summary>
            <p>
              Tap the gear in the top-right corner, then tap Set up Wi-Fi & link. Or plug it in and
              hold the board’s BOOT button while the frog splash shows (not while plugging in: that
              starts its flashing mode).
            </p>
          </details>
        </div>
        <div>
          <details>
            <summary>How do I update it later?</summary>
            <p>
              You only need the cable once: later versions install over Wi-Fi. Tap the gear, then
              tap Update twice. It keeps its Wi-Fi, link and touch setup.
            </p>
          </details>
          <details>
            <summary>What does installing again erase?</summary>
            <p>
              Everything saved on the board: Wi-Fi, link, touch calibration and screen settings, so
              set it up again afterwards.
            </p>
          </details>
          <details>
            <summary>I lost one</summary>
            <p>Use New link or Remove on the Devices card: its old link stops working at once.</p>
          </details>
        </div>
      </section>
    </div>
  );
}

/** The device, showing what it shows at each step. */
function DeviceArt({ step }: { step: number }) {
  return (
    <svg viewBox="0 0 320 300">
      {[84, 236].map((x) => (
        <g key={x}>
          <circle cx={x} cy="52" r="34" fill="#5cb878" stroke="#4a2c24" strokeWidth="5" />
          <circle cx={x} cy="50" r="21" fill="#fffaf0" />
          <circle cx={x} cy="52" r="10" fill="#171212" />
        </g>
      ))}
      <rect x="30" y="68" width="260" height="190" rx="22" fill="#4a2c24" />
      <rect
        x="30"
        y="60"
        width="260"
        height="190"
        rx="22"
        fill="#fbf3e2"
        stroke="#4a2c24"
        strokeWidth="5"
      />
      <rect x="48" y="78" width="224" height="154" rx="6" fill="#1d1614" />
      {step === 1 && (
        <g>
          <rect x="90" y="146" width="140" height="16" rx="8" fill="#fbf3e2" />
          <rect x="93" y="149" width="86" height="10" rx="5" fill="#5cb878" />
        </g>
      )}
      {step === 2 &&
        [
          [68, 98],
          [252, 98],
          [68, 212],
          [252, 212],
        ].map(([x, y]) => (
          <path
            key={`${x}-${y}`}
            d={`M${(x ?? 0) - 9} ${y}h18M${x} ${(y ?? 0) - 9}v18`}
            stroke="#f3c969"
            strokeWidth="4"
            strokeLinecap="round"
          />
        ))}
      {(step === 3 || step === 4) && (
        <g fill="none" stroke="#a9cf8f" strokeWidth="9" strokeLinecap="round">
          <path d="M118 142a60 60 0 0 1 84 0M136 164a34 34 0 0 1 48 0" />
          <path d="M160 188h0.1" strokeWidth="14" />
        </g>
      )}
      {step === 5 &&
        [0, 1, 2, 3, 4, 5, 6, 7].map((n) => (
          <rect
            key={n}
            x={60 + (n % 4) * 52}
            y={94 + Math.floor(n / 4) * 64}
            width="44"
            height="56"
            rx="9"
            fill={n % 3 === 0 ? '#f7b9c4' : '#a9cf8f'}
          />
        ))}
      <path
        d={step < 2 ? 'M160 250v46' : 'M160 250v14'}
        stroke="#8a8f98"
        strokeWidth="8"
        strokeLinecap="round"
      />
    </svg>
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
