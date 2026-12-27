'use client';

import { useEffect, useRef, useState, useTransition, type FormEvent } from 'react';
import { Gift, Search, Undo2 } from 'lucide-react';
import {
  FROGS,
  FROG_RARITIES,
  FROG_RARITY_LABELS,
  frogById,
  frogCollection,
  ownsFrog,
  type FrogHolding,
} from '@refx/shared';
import { editViewerFrogs, findFrogViewers, frogViewerHeld } from '../../lib/twitch-frogs-actions';
import {
  FROG_VIEWER_NOTES,
  frogHeldText,
  frogLabel,
  frogRemoveConfirmText,
  type FrogViewerMatch,
} from '../../lib/twitch-frogs';
import { viewerLabel } from '../../lib/twitch-rewards';
import { buttonClass } from '../ui/button';
import { Field, inputClass } from '../ui/form';
import { FrogArt } from './frogs/frog-art';
import { FrogClockProvider } from './frogs/motion';
import { RarityBadge } from './frogs-recent';

type Kind = 'give' | 'remove';

/** Every frog by rarity, for a select. */
export function FrogOptions({
  shown = () => true,
  note = () => '',
}: {
  shown?: (id: number) => boolean;
  note?: (id: number) => string;
}) {
  return FROG_RARITIES.map((rarity) => {
    const frogs = FROGS.filter((frog) => frog.rarity === rarity && shown(frog.id));
    return (
      frogs.length > 0 && (
        <optgroup key={rarity} label={FROG_RARITY_LABELS[rarity]}>
          {frogs.map((frog) => (
            <option key={frog.id} value={frog.id}>
              {frogLabel(frog)}
              {note(frog.id)}
            </option>
          ))}
        </optgroup>
      )
    );
  });
}

/** "5 of 24 frogs, 1 Shiny" */
function ownsText(held: readonly FrogHolding[]): string {
  const { owned, total, shinies } = frogCollection(held);
  if (owned === 0) return 'No frogs yet';
  return `${owned} of ${total} frogs${shinies > 0 ? `, ${shinies} Shiny` : ''}`;
}

const NOTHING = { copies: 0, shinies: 0 };

/** Give a viewer a frog, or take one back: find them, pick the frog, press once. */
export function FrogsGive({ guildId }: { guildId: string }) {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ viewers: FrogViewerMatch[]; hint: string | null } | null>(
    null,
  );
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searching, startSearch] = useTransition();

  const [viewer, setViewer] = useState<FrogViewerMatch | null>(null);
  const [kind, setKind] = useState<Kind>('give');
  const [frogId, setFrogId] = useState<number | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, startSave] = useTransition();
  /**
   * One id for each thing asked for, kept until the server says it's done:
   * pressing again after a lost answer finds the first try instead of giving
   * a second frog.
   */
  const requests = useRef(new Map<string, string>());

  /** Picking removes the button that was pressed: the focus goes along. */
  const moveFocus = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const pickedName = useRef<HTMLParagraphElement>(null);
  const viewerId = viewer?.userId;
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    (viewerId ? pickedName : nameInput).current?.focus();
  }, [viewerId]);

  const pick = (next: FrogViewerMatch | null) => {
    setViewer(next);
    setFrogId(null);
    setMessage(null);
  };

  const find = (event: FormEvent) => {
    event.preventDefault();
    const name = query.trim();
    if (!name || searching) return;
    startSearch(async () => {
      try {
        const result = await findFrogViewers(guildId, name);
        const viewers = result.viewers ?? [];
        setSearchError(result.ok ? null : (result.error ?? 'Couldn’t look that name up.'));
        setFound(
          result.ok
            ? {
                viewers,
                hint:
                  result.twitch === 'no-answer'
                    ? 'Twitch didn’t answer, so these are only viewers the bot already knows.'
                    : result.twitch === 'none' && viewers.length > 0
                      ? 'Nobody on Twitch has exactly this name.'
                      : null,
              }
            : null,
        );
        // Only the account Twitch has under this exact name is picked by itself:
        // it's always first. Anyone else is a guess, shown with its hint.
        pick((result.twitch === 'found' && viewers.length === 1 && viewers[0]) || null);
      } catch {
        setSearchError('Couldn’t look that name up. Try again.');
      }
    });
  };

  /** Read again what they have: they may have opened a box since. */
  const refreshHeld = async (userId: string): Promise<FrogHolding[] | null> => {
    const answer = await frogViewerHeld(guildId, userId).catch(() => null);
    const held = answer?.held;
    if (!held) return null;
    setViewer((was) => (was?.userId === userId ? { ...was, held } : was));
    return held;
  };

  const heldIn = (all: readonly FrogHolding[], id: number) =>
    all.find((entry) => entry.frogId === id) ?? { frogId: id, ...NOTHING };
  const heldOf = (id: number) => heldIn(viewer?.held ?? [], id);
  const frog = frogId === null ? null : frogById(frogId);
  const owned = viewer?.held.filter(ownsFrog) ?? [];

  const save = () => {
    if (!viewer || !frog || saving) return;
    const name = viewer.displayName;
    const asked = `${kind}:${viewer.userId}:${frog.id}`;
    const again = requests.current.get(asked);
    setMessage(null);
    startSave(async () => {
      if (kind === 'remove') {
        // Not when pressing again after a lost answer: the first try may have
        // taken it, and the server is about to say so.
        const all = again ? null : await refreshHeld(viewer.userId);
        const held = all ? heldIn(all, frog.id) : heldOf(frog.id);
        if (all && !ownsFrog(held)) {
          setFrogId(null);
          setMessage({ ok: false, text: `${name} doesn’t have ${frogLabel(frog)} any more.` });
          return;
        }
        if (!window.confirm(frogRemoveConfirmText(name, frog, held))) return;
      }
      const requestId = again ?? crypto.randomUUID();
      requests.current.set(asked, requestId);
      try {
        const result = await editViewerFrogs(guildId, {
          kind,
          userId: viewer.userId,
          frogId: frog.id,
          requestId,
        });
        if (result.ok || result.newRequest) requests.current.delete(asked);
        if (result.held) {
          const now = { frogId: frog.id, ...result.held };
          setViewer((was) =>
            was?.userId === viewer.userId
              ? {
                  ...was,
                  held: [...was.held.filter((entry) => entry.frogId !== frog.id), now],
                }
              : was,
          );
          if (kind === 'remove' && !ownsFrog(now)) setFrogId(null);
        }
        setMessage(
          result.ok
            ? { ok: true, text: result.message ?? 'Saved.' }
            : { ok: false, text: result.error ?? 'That didn’t work.' },
        );
      } catch {
        setMessage({
          ok: false,
          text: 'The dashboard didn’t answer, so it may have been saved. Press the same button again to check: it can’t count twice.',
        });
      }
    });
  };

  return (
    <section className="n-card" aria-label="Give or remove a frog">
      <div className="n-card-h">
        <h2 className="n-h2">Give or remove a frog</h2>
      </div>
      <div className="fr-give">
        <form onSubmit={find} className="fr-find">
          <Field label="Viewer" hint="Their Twitch name. Part of it finds viewers the bot knows.">
            <span className="flex gap-2">
              <input
                ref={nameInput}
                className={inputClass}
                value={query}
                maxLength={40}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="lilypadluna"
                onChange={(event) => setQuery(event.target.value)}
              />
              <button
                type="submit"
                disabled={searching || !query.trim()}
                className={buttonClass('secondary')}
              >
                <Search className="h-4 w-4" aria-hidden />
                {searching ? 'Looking…' : 'Find'}
              </button>
            </span>
          </Field>
          {searchError && (
            <p role="alert" className="text-sm text-[var(--color-danger)]">
              {searchError}
            </p>
          )}
        </form>

        <p role="status" className="sr-only">
          {viewer
            ? `Picked ${viewer.displayName}`
            : found &&
              (found.viewers.length === 0
                ? 'Nobody by that name'
                : `${found.viewers.length} ${found.viewers.length === 1 ? 'viewer' : 'viewers'} found. ${found.hint ?? ''}`)}
        </p>
        {found && !viewer && (
          <div className="flex flex-col gap-2">
            {found.hint && <p className="text-sm text-[var(--color-warning)]">{found.hint}</p>}
            {found.viewers.length === 0 ? (
              <p className="n-hint">Nobody by that name, on Twitch or among viewers so far.</p>
            ) : (
              <ul className="fr-people" aria-label="Viewers found">
                {found.viewers.map((entry) => (
                  <li key={entry.userId}>
                    <button
                      type="button"
                      onClick={() => {
                        moveFocus.current = true;
                        pick(entry);
                      }}
                    >
                      <b>{viewerLabel(entry.displayName, entry.login)}</b>
                      <span className="n-hint">
                        {entry.note && `${FROG_VIEWER_NOTES[entry.note]} · `}
                        {ownsText(entry.held)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {viewer && (
          <>
            <div className="fr-who">
              <div className="min-w-0 flex-1 break-words">
                <p ref={pickedName} tabIndex={-1} className="n-row-t">
                  {viewerLabel(viewer.displayName, viewer.login)}
                </p>
                <p className="n-hint">
                  {viewer.note && `${FROG_VIEWER_NOTES[viewer.note]} · `}
                  {ownsText(viewer.held)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  moveFocus.current = true;
                  // An old list would bring back what they had back then.
                  setFound(null);
                  pick(null);
                }}
                className={buttonClass('ghost', 'sm')}
              >
                Someone else
              </button>
            </div>

            <div className="n-seg self-start" role="group" aria-label="Give or remove">
              {(['give', 'remove'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={kind === option}
                  onClick={() => {
                    setKind(option);
                    setFrogId(null);
                    setMessage(null);
                    if (option === 'remove') void refreshHeld(viewer.userId);
                  }}
                >
                  {option === 'give' ? 'Give' : 'Remove'}
                </button>
              ))}
            </div>

            {kind === 'remove' && owned.length === 0 ? (
              <p className="n-hint">{viewer.displayName} has no frogs to remove.</p>
            ) : (
              <>
                <Field
                  label="Frog"
                  hint={
                    kind === 'give'
                      ? 'One copy, free. A fifth copy becomes a Shiny, like from a box.'
                      : 'Takes one copy away. Points aren’t given back.'
                  }
                >
                  <select
                    className={inputClass}
                    value={frogId ?? ''}
                    onChange={(event) => {
                      setFrogId(event.target.value ? Number(event.target.value) : null);
                      setMessage(null);
                    }}
                  >
                    <option value="">Pick a frog</option>
                    <FrogOptions
                      shown={(id) => kind === 'give' || ownsFrog(heldOf(id))}
                      note={(id) => (ownsFrog(heldOf(id)) ? `: ${frogHeldText(heldOf(id))}` : '')}
                    />
                  </select>
                </Field>
                {frog && (
                  <div className="fr-who">
                    <FrogClockProvider still>
                      <span className="fr-face is-large">
                        <FrogArt id={frog.id} />
                      </span>
                    </FrogClockProvider>
                    <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
                      <p className="n-row-t">{frogLabel(frog)}</p>
                      <RarityBadge rarity={frog.rarity} />
                      <p className="n-hint">Has {frogHeldText(heldOf(frog.id))} now.</p>
                    </div>
                  </div>
                )}
                <button
                  type="button"
                  disabled={!frog || saving}
                  onClick={save}
                  className={buttonClass(
                    kind === 'give' ? 'primary' : 'danger',
                    'md',
                    'self-start',
                  )}
                >
                  {kind === 'give' ? (
                    <Gift className="h-4 w-4" aria-hidden />
                  ) : (
                    <Undo2 className="h-4 w-4" aria-hidden />
                  )}
                  {saving
                    ? 'Saving…'
                    : `${kind === 'give' ? 'Give' : 'Remove'} ${frog ? frogLabel(frog) : 'a frog'}`}
                </button>
              </>
            )}
          </>
        )}
        {/* Outside the form: it stays when the last frog was taken and the form goes. */}
        <p
          role="status"
          className={`text-sm empty:hidden ${message?.ok ? 'text-[var(--color-success)]' : 'text-[var(--color-warning)]'}`}
        >
          {message?.text}
        </p>
      </div>
    </section>
  );
}
