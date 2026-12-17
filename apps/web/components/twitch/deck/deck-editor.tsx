'use client';

import { useCallback, useEffect, useMemo, useState, useTransition } from 'react';
import { Check, Maximize2, Pencil, Sparkles } from 'lucide-react';
import {
  TWITCH_DECK_BUTTONS_MAX,
  TWITCH_DECK_COLUMNS_MAX,
  TWITCH_DECK_COLUMNS_MIN,
  deckModsOpen,
  deckObsLinkHash,
  OBS_DEFAULT_PORT,
  type TwitchBonkOverlayStatus,
  type TwitchChatConfig,
  type TwitchDeckAction,
  type TwitchDeckButton,
  type TwitchDeckConfig,
} from '@refx/shared';
import { deckPress, deckStatus, deckTest } from '../../../lib/frog-deck-actions';
import {
  DECK_STATUS_POLL_MS,
  deckLive,
  deckObsCommand,
  type DeckPressResult,
} from '../../../lib/frog-deck';
import type { TtsModCheck } from '../../../lib/tts-queue';
import { saveTwitchSection } from '../../../lib/twitch-chat-actions';
import { buttonClass } from '../../ui/button';
import { GlassCard } from '../../ui/glass-card';
import { Field, inputClass } from '../../ui/form';
import { CardTitle } from '../model-live';
import { CopyField, ToggleRow, newId } from '../ui';
import { DeckButtonDialog } from './deck-button-dialog';
import {
  blankDeckButton,
  deckProblem,
  moveDeckButton,
  prepareDeck,
  starterDeckButtons,
} from './deck-form';
import { DeckPanel } from './deck-panel';

/**
 * The dashboard's Frog Deck page: the deck itself (press a button and it
 * happens on stream), an edit mode to add, change, reorder and remove
 * buttons, the OBS setup and the mods' deck. `demo` (dev preview): presses
 * and saves answer locally and nothing is polled.
 */

/** Polls the overlay's status every two seconds while the tab is visible. */
export function useDeckStatus(
  guildId: string,
  initial: TwitchBonkOverlayStatus | null,
  enabled: boolean,
): TwitchBonkOverlayStatus | null {
  const [status, setStatus] = useState(initial);
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (document.visibilityState === 'visible') {
        try {
          const next = await deckStatus(guildId);
          if (!stopped) setStatus(next.status);
        } catch {
          // Signed out or offline: keep what's shown, try again.
        }
      }
      if (!stopped) timer = setTimeout(tick, DECK_STATUS_POLL_MS);
    };
    timer = setTimeout(tick, DECK_STATUS_POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [guildId, enabled]);
  return status;
}

/** What a preview press answers (no server). */
export function demoPress(button: Pick<TwitchDeckButton, 'action'>): DeckPressResult {
  if (deckObsCommand(button.action)) return { ok: true, message: 'Sent to OBS. (preview)' };
  if (button.action.type === 'say') return { ok: true, message: 'Sent to chat. (preview)' };
  return { ok: true, message: 'Sent to VTube Studio. (preview)' };
}

const deckJson = (deck: TwitchDeckConfig) => JSON.stringify(deck);

export function DeckEditor({
  guildId,
  config,
  initialStatus,
  overlayUrl,
  screenUrl,
  modDeckUrl,
  modCheck,
  demo = false,
  startEditing = false,
}: {
  guildId: string;
  config: TwitchChatConfig;
  initialStatus: TwitchBonkOverlayStatus | null;
  /** The Bonk overlay's link (without the OBS part). */
  overlayUrl: string;
  /** The full-screen deck (a full URL, for an OBS dock). */
  screenUrl: string;
  /** The mods' deck, or null when there's no address for it. */
  modDeckUrl: string | null;
  /** Whether the mods' deck can tell who the mods are. */
  modCheck: TtsModCheck;
  demo?: boolean;
  startEditing?: boolean;
}) {
  const [saved, setSaved] = useState<TwitchDeckConfig>(config.deck);
  const [draft, setDraft] = useState<TwitchDeckConfig>(config.deck);
  const [editing, setEditing] = useState(startEditing);
  const [dialog, setDialog] = useState<{ index: number | null; button: TwitchDeckButton } | null>(
    null,
  );
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState(false);
  const [pending, startTransition] = useTransition();
  const status = useDeckStatus(guildId, initialStatus, !demo);

  const dirty = deckJson(draft) !== deckJson(saved);
  const shown = editing ? draft : saved;
  const live = useMemo(() => deckLive(status, shown.buttons), [status, shown.buttons]);

  const update = (next: TwitchDeckConfig | ((deck: TwitchDeckConfig) => TwitchDeckConfig)) => {
    setDraft(next);
    setSaveError(null);
    setSavedNote(false);
  };
  const setButtons = (buttons: TwitchDeckButton[]) => update((deck) => ({ ...deck, buttons }));

  const save = () => {
    const ready = prepareDeck(draft);
    const problem = deckProblem(ready, config.modelActions);
    if (problem) {
      setSaveError(problem);
      return;
    }
    if (demo) {
      setSaved(ready);
      setDraft(ready);
      setSavedNote(true);
      setEditing(false);
      return;
    }
    startTransition(async () => {
      const result = await saveTwitchSection(guildId, 'deck', ready);
      if (!result.ok) {
        setSaveError(result.error ?? 'Couldn’t save the deck.');
        return;
      }
      setSaved(ready);
      setDraft(ready);
      setSavedNote(true);
      setEditing(false);
    });
  };

  const cancel = () => {
    setDraft(saved);
    setSaveError(null);
    setEditing(false);
  };

  const onPress = useCallback(
    async (button: TwitchDeckButton, confirm: boolean): Promise<DeckPressResult> =>
      demo ? demoPress(button) : deckPress(guildId, button.id, { confirm }),
    [demo, guildId],
  );

  const onTest = async (action: TwitchDeckAction, confirm: boolean): Promise<DeckPressResult> =>
    demo ? demoPress({ action }) : deckTest(guildId, action, { confirm });

  const addStarters = () => {
    const stamp = Date.now().toString(36);
    setButtons(starterDeckButtons(status, (index) => `deck-${stamp}-${index}`));
    setEditing(true);
  };

  const openNew = () => setDialog({ index: null, button: blankDeckButton(newId('deck')) });

  const full = draft.buttons.length >= TWITCH_DECK_BUTTONS_MAX;
  const modsOpen = deckModsOpen({ channel: config.channel, rewards: config.rewards, deck: saved });

  return (
    <div className="flex flex-col gap-5">
      <DeckPanel
        buttons={shown.buttons}
        columns={shown.columns}
        live={live}
        onPress={onPress}
        editing={editing}
        onEdit={(index) => {
          const button = draft.buttons[index];
          if (button) setDialog({ index, button });
        }}
        onMove={(from, to) => setButtons(moveDeckButton(draft.buttons, from, to))}
        onAdd={full ? undefined : openNew}
        markStreamerOnly={draft.modsEnabled}
        subtitle={editing ? 'Editing: tap a button to change it, drag to move it' : undefined}
        tools={
          <>
            {editing ? (
              // Done saves the changes (and leaves edit mode once saved), so
              // the buttons just made never seem to vanish from the deck.
              <button
                type="button"
                className="fd-tool"
                data-primary="true"
                disabled={pending}
                onClick={() => (dirty ? save() : setEditing(false))}
              >
                <Check aria-hidden />
                {pending ? 'Saving…' : dirty ? 'Save & done' : 'Done'}
              </button>
            ) : (
              <button type="button" className="fd-tool" onClick={() => setEditing(true)}>
                <Pencil aria-hidden />
                Edit deck
              </button>
            )}
            {!editing && (
              // A full page load: the full-screen page has no sidebar, and a
              // client-side move would keep this one's.
              <a className="fd-tool" href={screenUrl}>
                <Maximize2 aria-hidden />
                Full screen
              </a>
            )}
          </>
        }
        empty={
          <>
            <h3>Your deck is empty</h3>
            <p>
              Start with a few buttons (scenes, expressions, Mute Mic and End Stream) and change
              them to fit, or add your own one by one.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <button type="button" className="fd-tool" data-primary="true" onClick={addStarters}>
                <Sparkles aria-hidden />
                Add starter buttons
              </button>
              <button
                type="button"
                className="fd-tool"
                onClick={() => {
                  setEditing(true);
                  openNew();
                }}
              >
                Add a button
              </button>
            </div>
          </>
        }
        note={
          !editing && live.overlay && live.obs === 'off'
            ? 'OBS buttons need the overlay link with your OBS password: see Set up OBS below.'
            : !editing && !live.overlay && saved.buttons.length > 0
              ? 'The Bonk overlay isn’t open in OBS, so presses won’t do anything yet.'
              : undefined
        }
      />

      {(editing || dirty) && (
        <GlassCard className="flex flex-col gap-4 p-5">
          {editing && (
            <div className="flex flex-wrap items-end gap-4">
              <Field label="Columns">
                <select
                  className={`${inputClass} w-28`}
                  value={draft.columns}
                  onChange={(event) =>
                    update((deck) => ({ ...deck, columns: Number(event.target.value) }))
                  }
                >
                  {Array.from(
                    { length: TWITCH_DECK_COLUMNS_MAX - TWITCH_DECK_COLUMNS_MIN + 1 },
                    (_, index) => index + TWITCH_DECK_COLUMNS_MIN,
                  ).map((count) => (
                    <option key={count} value={count}>
                      {count}
                    </option>
                  ))}
                </select>
              </Field>
              <p className="pb-2 text-xs text-[var(--color-fg-muted)]">
                {draft.buttons.length} of {TWITCH_DECK_BUTTONS_MAX} buttons. Drag a button to move
                it, or use its arrows.
              </p>
              {draft.buttons.length === 0 && (
                <button
                  type="button"
                  className={buttonClass('secondary', 'md')}
                  onClick={addStarters}
                >
                  Add starter buttons
                </button>
              )}
            </div>
          )}
          {saveError && <p className="text-sm text-[var(--color-danger)]">{saveError}</p>}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className={buttonClass('primary')}
              disabled={pending || !dirty}
              onClick={save}
            >
              {pending ? 'Saving…' : 'Save deck'}
            </button>
            <button
              type="button"
              className={buttonClass('secondary')}
              disabled={pending}
              onClick={cancel}
            >
              {dirty ? 'Cancel changes' : 'Stop editing'}
            </button>
            {dirty && (
              <span className="text-xs text-[var(--color-fg-muted)]">
                Unsaved changes: the deck presses what’s saved.
              </span>
            )}
          </div>
        </GlassCard>
      )}
      {savedNote && !dirty && (
        <p className="text-sm text-[var(--color-success)]">Saved. The deck is ready.</p>
      )}

      <ObsSetupCard overlayUrl={overlayUrl} screenUrl={screenUrl} live={live} />

      <GlassCard className="flex flex-col gap-4 p-5">
        <CardTitle
          title="Mods’ deck"
          hint="Your Twitch mods can press the deck too, from their phone: they sign in with Twitch on your site. Editing stays here."
        />
        <ToggleRow
          title="Let mods use the deck"
          description="Mods see the buttons marked “Mods can press” (every button but Go Live, unless you change it). End Stream still needs the second tap."
          checked={draft.modsEnabled}
          onChange={(modsEnabled) => update((deck) => ({ ...deck, modsEnabled }))}
        />
        {saved.modsEnabled && modsOpen && modDeckUrl ? (
          <CopyField
            label="Mods’ deck link"
            value={modDeckUrl}
            hint={`Share this with your mods. Only you and your Twitch mods can use it, and every press is logged (Logs → Frog Deck).${
              modCheck === 'ok'
                ? ''
                : modCheck === 'reconnect'
                  ? ' Until you reconnect the broadcaster on the Overview page, only you can (mods can’t be checked yet).'
                  : ' Connect the broadcaster on the Overview page first: until then nobody can use it.'
            }`}
          />
        ) : (
          <p className="text-xs text-[var(--color-fg-muted)]">
            {!draft.modsEnabled
              ? 'Off: only you can use the deck, here on the dashboard.'
              : !saved.modsEnabled
                ? 'Save the deck to get the link for your mods.'
                : !config.channel
                  ? 'Set your Twitch channel on the Overview page first.'
                  : 'Switch on the viewer website on the Rewards page to give your mods a deck (it uses the site’s Twitch sign-in).'}
          </p>
        )}
      </GlassCard>

      {dialog && (
        <DeckButtonDialog
          key={dialog.button.id}
          initial={dialog.button}
          isNew={dialog.index === null}
          status={status}
          modelActions={config.modelActions}
          modsEnabled={draft.modsEnabled}
          onCancel={() => setDialog(null)}
          onDelete={() => {
            if (dialog.index !== null)
              setButtons(draft.buttons.filter((_, index) => index !== dialog.index));
            setDialog(null);
          }}
          onDone={(button) => {
            const index = dialog.index;
            setButtons(
              index === null
                ? [...draft.buttons, button]
                : draft.buttons.map((entry, at) => (at === index ? button : entry)),
            );
            setDialog(null);
          }}
          onTest={onTest}
        />
      )}
    </div>
  );
}

/**
 * Turning on OBS control: OBS's WebSocket server, then the Bonk overlay link
 * with the password in its #fragment. The password is only used here, in
 * this tab, to build the link: it's never saved or sent anywhere.
 */
function ObsSetupCard({
  overlayUrl,
  screenUrl,
  live,
}: {
  overlayUrl: string;
  screenUrl: string;
  live: ReturnType<typeof deckLive>;
}) {
  const [password, setPassword] = useState('');
  const [port, setPort] = useState(String(OBS_DEFAULT_PORT));
  const [copied, setCopied] = useState(false);
  const portNumber = Number(port);
  const link = `${overlayUrl}${deckObsLinkHash(password, Number.isInteger(portNumber) ? portNumber : OBS_DEFAULT_PORT)}`;
  // Shown with the password hidden, in case the dashboard is on stream.
  const shownLink = `${overlayUrl}${deckObsLinkHash(password ? '•'.repeat(Math.min(password.length, 8)) : '', Number.isInteger(portNumber) ? portNumber : OBS_DEFAULT_PORT).replace(/%E2%80%A2/g, '•')}`;
  const state =
    live.obs === 'connected'
      ? 'OBS is connected to the overlay.'
      : live.obs === 'auth-failed'
        ? 'OBS turned the password down: copy the link again with the right one.'
        : live.obs === 'unreachable'
          ? 'The overlay can’t find OBS’s WebSocket server. Check step 1 and the port.'
          : live.obs === 'off'
            ? 'The overlay in OBS doesn’t have the OBS part yet (step 3).'
            : !live.overlay
              ? 'The Bonk overlay isn’t open in OBS right now.'
              : 'Refresh the Bonk browser source in OBS to pick up the deck.';

  return (
    <GlassCard className="flex flex-col gap-4 p-5">
      <CardTitle
        title="Set up OBS"
        hint="Scene, mute, stream and media buttons are carried out by the Bonk overlay that’s already in your OBS. Expression buttons only need the overlay connected to VTube Studio, like Bonk and model actions."
      />
      <p
        className={`text-sm ${live.obs === 'connected' ? 'text-[var(--color-success)]' : 'text-[var(--color-warning)]'}`}
      >
        {state}
      </p>
      <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm text-[var(--color-fg-secondary)]">
        <li>
          In OBS, open <strong>Tools → WebSocket Server Settings</strong>, tick{' '}
          <strong>Enable WebSocket server</strong>. Keep <strong>Enable Authentication</strong> on,
          click <strong>Show Connect Info</strong> and copy the Server Password. Click OK.
        </li>
        <li>Paste that password below (the port is 4455 unless you changed it).</li>
        <li>
          Copy the link and paste it as the URL of your existing <strong>Bonk</strong> browser
          source (double-click it in OBS). It’s the same overlay, now allowed to talk to OBS. Keep
          this link in one Bonk source only (a duplicate or a copy open in a browser tab leaves the
          presses to whichever copy gets them first).
        </li>
      </ol>
      <div className="grid gap-3 sm:grid-cols-[1fr_120px]">
        <Field
          label="OBS WebSocket password"
          hint="Only used here to build the link. It’s never saved or sent to the dashboard."
        >
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            className={inputClass}
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              setCopied(false);
            }}
          />
        </Field>
        <Field label="Port">
          <input
            inputMode="numeric"
            className={inputClass}
            value={port}
            onChange={(event) => {
              setPort(event.target.value.replace(/\D/g, '').slice(0, 5));
              setCopied(false);
            }}
          />
        </Field>
      </div>
      <Field
        label="Bonk overlay link with OBS"
        hint="Keep it to yourself and off stream: it holds your overlay key and OBS password."
      >
        <div className="flex gap-2">
          <input
            readOnly
            className={`${inputClass} font-mono text-xs`}
            value={shownLink}
            aria-label="Overlay link (password hidden)"
          />
          <button
            type="button"
            className={buttonClass('secondary', 'md')}
            onClick={() => {
              void navigator.clipboard.writeText(link).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              });
            }}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </Field>
      <p className="text-xs text-[var(--color-fg-muted)]">
        Want the deck inside OBS? <strong>Docks → Custom Browser Docks</strong>, name it Frog Deck
        and paste <span className="font-mono">{screenUrl}</span> (sign in to the dashboard in the
        dock once). It works on a tablet, phone or second screen too.
      </p>
    </GlassCard>
  );
}
