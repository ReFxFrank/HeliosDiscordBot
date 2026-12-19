'use client';

import { useEffect, useId, useRef, useState, useTransition } from 'react';
import { Link2, Pencil, Plus, RefreshCw, Trash2, Usb } from 'lucide-react';
import {
  TWITCH_DECK_DEVICES_MAX,
  TWITCH_DECK_DEVICE_NAME_MAX,
  type DeckDeviceKind,
} from '@refx/shared';
import {
  addDeckDeviceAction,
  deckDevicesAction,
  newDeckDeviceLinkAction,
  removeDeckDeviceAction,
  renameDeckDeviceAction,
  showDeckDeviceLinkAction,
  type DeckDeviceActionResult,
} from '../../../lib/frog-deck-device-actions';
import type { DeckDeviceRow } from '../../../lib/frog-deck-device-admin';
import { buttonClass } from '../../ui/button';
import { GlassCard } from '../../ui/glass-card';
import { Field, inputClass } from '../../ui/form';
import { CardTitle } from '../model-live';
import { Badge } from '../ui';

/**
 * The Frog Deck page's Devices card: the Frog Deck touchscreens linked to
 * this deck (a "Cheap Yellow Display" on her desk, another for a mod), with
 * when each was last heard from and its firmware, and Add, Rename, New link
 * and Remove. A device's full link only comes from the server when asked
 * for (after Add or New link, or Show link), into a dialog that keeps it
 * hidden until "Show" (the dashboard may be on stream). `demo` (dev
 * preview): every button answers locally.
 */

/** How often the card asks for last seen while it's open. */
const POLL_MS = 20_000;
/** How long New link and Remove wait for their second click. */
const ARM_MS = 4_000;

export const DECK_DEVICE_KIND_LABELS: Record<DeckDeviceKind, { title: string; hint: string }> = {
  streamer: {
    title: 'Streamer deck',
    hint: 'Every button, like this deck. For your own desk.',
  },
  mods: {
    title: 'Mods’ deck',
    hint: 'Only the buttons marked “Mods can press”, and only while the mods’ deck is on.',
  },
};

/** "just now", "3 min ago", "2 h ago", "5 days ago", or "Never". */
export function deckDeviceSeenText(seen: number | null, now: number): string {
  if (seen === null) return 'Never';
  const seconds = Math.max(0, Math.round((now - seen) / 1000));
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

/** Online: heard from within the last half minute (it polls every 2 s while on). */
const online = (seen: number | null, now: number) => seen !== null && now - seen < 30_000;

type Dialog = { name: string; link: string; why: 'added' | 'new' | 'show' };

/**
 * What a preview action answers (no server). Not shaped like a real key on
 * purpose: a device refuses to save it, instead of saying later its link is gone.
 */
function demoLink(id: string) {
  return `https://thesleepyfroggo.com/api/deck-device/123456789012345678-${id}-PREVIEW.NOT.A.REAL.LINK.${id.slice(-4)}`;
}

export function DeckDevicesCard({
  guildId,
  initialDevices,
  renderedAt,
  modsEnabled,
  installerHref,
  demo = false,
}: {
  guildId: string;
  initialDevices: DeckDeviceRow[];
  /** When the page was rendered (epoch ms), so "last seen" renders the same on the server and here. */
  renderedAt: number;
  /** The saved "Let mods use the deck". */
  modsEnabled: boolean;
  /** The "Set up a Frog Deck device" page. */
  installerHref: string;
  demo?: boolean;
}) {
  const [devices, setDevices] = useState(initialDevices);
  const [now, setNow] = useState(renderedAt);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [armed, setArmed] = useState<{ id: string; what: 'link' | 'remove' } | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<DeckDeviceKind>(
    initialDevices.some((device) => device.kind === 'streamer') ? 'mods' : 'streamer',
  );
  const [dialog, setDialog] = useState<Dialog | null>(null);
  // Bumped by every change made here, and how many are still on their way:
  // a poll that started before a change (or while one was out) is dropped,
  // so a slow poll can't bring back a device that was just removed.
  const changes = useRef(0);
  const inFlight = useRef(0);

  // Last seen ticks along, and the list is asked for again now and then
  // (a device that was just set up shows up as online).
  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), 15_000);
    setNow(Date.now());
    if (demo) return () => clearInterval(clock);
    let stopped = false;
    const poll = setInterval(() => {
      if (document.visibilityState !== 'visible' || inFlight.current > 0) return;
      const started = changes.current;
      void deckDevicesAction(guildId)
        .then((next) => {
          const stale = changes.current !== started || inFlight.current > 0;
          if (!stopped && next && !stale) setDevices(next);
        })
        .catch(() => undefined);
    }, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(clock);
      clearInterval(poll);
    };
  }, [demo, guildId]);

  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(null), ARM_MS);
    return () => clearTimeout(timer);
  }, [armed]);

  const run = (
    action: () => Promise<DeckDeviceActionResult>,
    then: (result: DeckDeviceActionResult) => void = () => undefined,
  ) => {
    setError(null);
    setArmed(null);
    changes.current += 1;
    inFlight.current += 1;
    startTransition(async () => {
      let result: DeckDeviceActionResult;
      try {
        result = await action();
      } catch {
        result = { ok: false, error: 'Couldn’t reach the dashboard. Try again in a moment.' };
      } finally {
        inFlight.current -= 1;
        changes.current += 1;
      }
      if (!result.ok) {
        setError(result.error ?? 'That didn’t work. Try again.');
        return;
      }
      if (result.devices) setDevices(result.devices);
      then(result);
    });
  };

  const full = devices.length >= TWITCH_DECK_DEVICES_MAX;

  const add = () => {
    const wanted = name.trim();
    if (!wanted) {
      setError('Give the device a name, like “Desk deck”.');
      return;
    }
    if (demo) {
      const id = Math.random().toString(36).slice(2, 12).padEnd(10, '0');
      const row: DeckDeviceRow = {
        id,
        name: wanted,
        kind,
        createdAt: new Date().toISOString(),
        lastSeen: null,
        firmware: null,
        driver: null,
        masked: `https://thesleepyfroggo.com/api/deck-device/…${id.slice(-4)}`,
      };
      setDevices((list) => [...list, row]);
      setDialog({ name: wanted, link: demoLink(id), why: 'added' });
      setName('');
      return;
    }
    run(
      () => addDeckDeviceAction(guildId, { name: wanted, kind }),
      (result) => {
        setName('');
        if (result.link) setDialog({ name: wanted, link: result.link, why: 'added' });
        if (kind === 'streamer') setKind('mods');
      },
    );
  };

  const showLink = (device: DeckDeviceRow) => {
    if (demo) {
      setDialog({ name: device.name, link: demoLink(device.id), why: 'show' });
      return;
    }
    run(
      () => showDeckDeviceLinkAction(guildId, device.id),
      (result) => {
        if (result.link) setDialog({ name: device.name, link: result.link, why: 'show' });
      },
    );
  };

  const newLink = (device: DeckDeviceRow) => {
    if (armed?.id !== device.id || armed.what !== 'link') {
      setArmed({ id: device.id, what: 'link' });
      return;
    }
    if (demo) {
      setArmed(null);
      setDialog({ name: device.name, link: demoLink(device.id), why: 'new' });
      return;
    }
    run(
      () => newDeckDeviceLinkAction(guildId, device.id),
      (result) => {
        if (result.link) setDialog({ name: device.name, link: result.link, why: 'new' });
      },
    );
  };

  const remove = (device: DeckDeviceRow) => {
    if (armed?.id !== device.id || armed.what !== 'remove') {
      setArmed({ id: device.id, what: 'remove' });
      return;
    }
    if (demo) {
      setArmed(null);
      setDevices((list) => list.filter((entry) => entry.id !== device.id));
      return;
    }
    run(() => removeDeckDeviceAction(guildId, device.id));
  };

  const saveName = () => {
    if (!renaming) return;
    const value = renaming.value.trim();
    if (demo) {
      setDevices((list) =>
        list.map((entry) =>
          entry.id === renaming.id ? { ...entry, name: value || entry.name } : entry,
        ),
      );
      setRenaming(null);
      return;
    }
    run(
      () => renameDeckDeviceAction(guildId, renaming.id, value),
      () => setRenaming(null),
    );
  };

  const modsDevicesOff = !modsEnabled && devices.some((device) => device.kind === 'mods');

  return (
    <GlassCard className="flex flex-col gap-4 p-5">
      <CardTitle
        title="Devices"
        hint="A Frog Deck you can touch: a small Wi-Fi touchscreen that shows this deck and presses its buttons, the same as here (Go Live and End Stream still need the second tap). Every press is logged (Logs → Frog Deck)."
      />

      {devices.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {devices.map((device) => {
            const isOnline = online(device.lastSeen, now);
            return (
              <li
                key={device.id}
                className="flex flex-col gap-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] px-3 py-2.5"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    aria-hidden
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${isOnline ? 'bg-[var(--color-success)]' : 'bg-[var(--color-fg-subtle)]'}`}
                  />
                  {renaming?.id === device.id ? (
                    <form
                      className="flex flex-1 flex-wrap items-center gap-2"
                      onSubmit={(event) => {
                        event.preventDefault();
                        saveName();
                      }}
                    >
                      <input
                        autoFocus
                        aria-label="Device name"
                        maxLength={TWITCH_DECK_DEVICE_NAME_MAX}
                        className={`${inputClass} max-w-xs`}
                        value={renaming.value}
                        onChange={(event) =>
                          setRenaming({ id: device.id, value: event.target.value })
                        }
                      />
                      <button
                        type="submit"
                        className={buttonClass('primary', 'md')}
                        disabled={pending}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        className={buttonClass('secondary', 'md')}
                        onClick={() => setRenaming(null)}
                      >
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <>
                      <span className="text-sm font-medium text-[var(--color-fg)]">
                        {device.name}
                      </span>
                      <Badge tone={device.kind === 'mods' ? 'purple' : 'muted'}>
                        {DECK_DEVICE_KIND_LABELS[device.kind].title}
                      </Badge>
                    </>
                  )}
                </div>
                <p className="text-xs text-[var(--color-fg-muted)]">
                  {isOnline ? 'Online' : `Last seen: ${deckDeviceSeenText(device.lastSeen, now)}`}
                  {device.firmware
                    ? ` · Firmware ${device.firmware}${device.driver ? ` (${device.driver.toUpperCase()})` : ''}`
                    : ''}
                  {' · '}
                  <span className="font-mono">{device.masked}</span>
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={buttonClass('secondary', 'sm')}
                    disabled={pending}
                    onClick={() => showLink(device)}
                  >
                    <Link2 aria-hidden className="h-3.5 w-3.5" />
                    Show link
                  </button>
                  <button
                    type="button"
                    className={buttonClass('secondary', 'sm')}
                    disabled={pending}
                    onClick={() => setRenaming({ id: device.id, value: device.name })}
                  >
                    <Pencil aria-hidden className="h-3.5 w-3.5" />
                    Rename
                  </button>
                  <button
                    type="button"
                    className={buttonClass('secondary', 'sm')}
                    disabled={pending}
                    onClick={() => newLink(device)}
                    title="Makes a new link: the device stops working until it gets the new one."
                  >
                    <RefreshCw aria-hidden className="h-3.5 w-3.5" />
                    {armed?.id === device.id && armed.what === 'link'
                      ? 'Click again: the old link stops working'
                      : 'New link'}
                  </button>
                  <button
                    type="button"
                    className={buttonClass('danger', 'sm')}
                    disabled={pending}
                    onClick={() => remove(device)}
                  >
                    <Trash2 aria-hidden className="h-3.5 w-3.5" />
                    {armed?.id === device.id && armed.what === 'remove'
                      ? 'Click again to remove'
                      : 'Remove'}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-xs text-[var(--color-fg-muted)]">
          No devices yet. Add one below, then set it up with its link.
        </p>
      )}

      {modsDevicesOff && (
        <p className="text-xs text-[var(--color-warning)]">
          The mods’ deck is switched off, so a Mods’ deck device only says so. Switch on “Let mods
          use the deck” above to give it its buttons.
        </p>
      )}

      {full ? (
        <p className="text-xs text-[var(--color-fg-muted)]">
          That’s {TWITCH_DECK_DEVICES_MAX} devices, the most a deck can have. Remove one to add
          another.
        </p>
      ) : (
        <form
          className="flex flex-col gap-3 border-t border-[var(--color-line)] pt-4"
          onSubmit={(event) => {
            event.preventDefault();
            add();
          }}
        >
          <Field label="Add a device" hint="A name you’ll recognise in the logs, like “Desk deck”.">
            <input
              className={`${inputClass} max-w-sm`}
              maxLength={TWITCH_DECK_DEVICE_NAME_MAX}
              placeholder={kind === 'mods' ? 'Mod deck' : 'Desk deck'}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="What it’s for">
            {(['streamer', 'mods'] as const).map((value) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={kind === value}
                onClick={() => setKind(value)}
                className={`rounded-lg border px-3 py-2 text-left ${
                  kind === value
                    ? 'border-[var(--color-accent-line)] bg-[var(--color-accent-soft)]'
                    : 'border-[var(--color-line)] bg-[var(--color-surface-sunken)]'
                }`}
              >
                <span className="block text-sm text-[var(--color-fg)]">
                  {DECK_DEVICE_KIND_LABELS[value].title}
                </span>
                <span className="block text-xs text-[var(--color-fg-muted)]">
                  {DECK_DEVICE_KIND_LABELS[value].hint}
                </span>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className={buttonClass('primary', 'md')} disabled={pending}>
              <Plus aria-hidden className="h-4 w-4" />
              {pending ? 'Working…' : 'Add device'}
            </button>
            <a className={buttonClass('secondary', 'md')} href={installerHref}>
              <Usb aria-hidden className="h-4 w-4" />
              Set up a Frog Deck device
            </a>
          </div>
        </form>
      )}
      {full && (
        <a className={`${buttonClass('secondary', 'md')} self-start`} href={installerHref}>
          <Usb aria-hidden className="h-4 w-4" />
          Set up a Frog Deck device
        </a>
      )}

      {error && <p className="text-sm text-[var(--color-danger)]">{error}</p>}

      {dialog && <DeviceLinkDialog {...dialog} onClose={() => setDialog(null)} />}
    </GlassCard>
  );
}

/**
 * A device's link, to paste into its setup page. Hidden until "Show" (the
 * dashboard may be on stream); Copy works either way. Closing it forgets the
 * link here.
 */
function DeviceLinkDialog({
  name,
  link,
  why,
  onClose,
}: Dialog & {
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const ids = useId();
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
    return () => el?.close();
  }, []);

  const masked = link.replace(/(\/api\/deck-device\/).*(.{4})$/, '$1…$2');

  return (
    <dialog
      ref={ref}
      aria-labelledby={`${ids}-title`}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className="m-auto w-[min(560px,calc(100vw-24px))] rounded-2xl border border-[var(--color-line-strong)] bg-[var(--color-base-elevated)] p-0 text-[var(--color-fg)] backdrop:bg-black/60"
    >
      <div className="flex flex-col gap-4 p-5">
        <h2 id={`${ids}-title`} className="text-base font-semibold">
          {why === 'added'
            ? `“${name}” is added`
            : why === 'new'
              ? `New link for “${name}”`
              : `Link for “${name}”`}
        </h2>
        <p className="text-sm text-[var(--color-fg-secondary)]">
          {why === 'new' ? 'The old link has stopped working. ' : ''}
          Paste this link into the device’s setup page: on your phone, join the Wi-Fi{' '}
          <strong>FrogDeck-…</strong> the device shows, and the page opens by itself.
        </p>
        <Field
          label="Device link"
          hint="Anyone with this link can press the deck’s buttons, so keep it to yourself and off stream. If it gets out, use New link."
        >
          <div className="flex gap-2">
            <input
              readOnly
              className={`${inputClass} font-mono text-xs`}
              value={shown ? link : masked}
              aria-label={shown ? 'Device link' : 'Device link (hidden)'}
              onFocus={(event) => event.target.select()}
            />
            <button
              type="button"
              className={buttonClass('secondary', 'md')}
              onClick={() => setShown((value) => !value)}
            >
              {shown ? 'Hide' : 'Show'}
            </button>
            <button
              type="button"
              className={buttonClass('primary', 'md')}
              onClick={() => {
                void navigator.clipboard.writeText(link).then(
                  () => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  },
                  () => setShown(true),
                );
              }}
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </Field>
        <div className="flex justify-end">
          <button type="button" className={buttonClass('secondary')} onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </dialog>
  );
}
