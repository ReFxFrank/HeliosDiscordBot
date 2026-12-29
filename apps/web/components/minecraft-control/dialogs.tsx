'use client';

import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  MC_DELAY_MINUTES,
  MC_MUTE_MINUTES,
  MC_REASON_MAX,
  gameTextProblem,
  type McAction,
  type McActionResult,
  type McEventInfo,
  type McServer,
} from '../../lib/minecraft-control';
import { minutesText, namesText } from '../../lib/minecraft-control-text';
import { PlayerHead } from '../pond/home/player-head';
import { buttonClass } from '../ui/button';
import type { Send } from './press';

export interface Player {
  uuid: string;
  name: string;
}

/**
 * What is being asked about. `id` is made when the dialog opens and goes along
 * with every try, so pressing again after a lost answer can't do it twice.
 */
export type Ask = { id: string } & (
  | { kind: 'kick' | 'ban' | 'mute'; player: Player }
  | { kind: 'unban' }
  | { kind: 'fight'; event: McEventInfo; minutes: number }
  /** `stateSince`: how the server was when this opened. */
  | { kind: 'restart' | 'stop'; stateSince: number }
);

interface DialogProps {
  /** There's a fresh report, so there is something to send it to. */
  live: boolean;
  send: Send;
  onClose: () => void;
}

/** The frame: a title, what it does, the fields, and Cancel beside the one button that does it. */
function Dialog({
  title,
  head,
  note,
  go,
  tone,
  live,
  ready,
  extra,
  children,
  onGo,
  onClose,
}: {
  title: string;
  head?: ReactNode;
  note: ReactNode;
  go: string;
  tone: 'primary' | 'danger';
  live: boolean;
  /** Everything needed is filled in. */
  ready: boolean;
  /** Another button, on the left. */
  extra?: (off: boolean, run: (work: () => Promise<McActionResult>) => void) => ReactNode;
  children?: ReactNode;
  onGo: () => Promise<McActionResult>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  /** The press began beside the box: selecting text and letting go out there doesn't close it. */
  const beside = useRef(false);
  const titleId = useId();
  const noteId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The game server has answered this dialog's id: sending it again can't change that. */
  const [over, setOver] = useState(false);

  // A layout effect, because its end still finds the dialog on the page: only
  // then does closing it give the focus back to the button that opened it.
  useLayoutEffect(() => {
    const box = dialog.current;
    if (box && !box.open) {
      box.showModal();
      // Of a row of choices, the chosen one and not the first.
      const chosen = box.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (chosen && !box.querySelector('input:not([type="checkbox"])')) chosen.focus();
    }
    return () => box?.close();
  }, []);

  const run = (work: () => Promise<McActionResult>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    void work().then((result) => {
      setBusy(false);
      if (result.ok) return onClose();
      setError(result.message);
      if (result.reason === 'id_used') setOver(true);
    });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (ready && !off) run(onGo);
  };
  const off = busy || over || !live;

  return (
    <dialog
      ref={dialog}
      className="mc-ask"
      data-in="sheet"
      style={{ '--i': 0 } as CSSProperties}
      aria-labelledby={titleId}
      aria-describedby={noteId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onClose={() => {
        // A second Escape or Back closes it whatever onCancel says. While it's
        // sending it comes back, or nobody would see how that went.
        if (dialog.current?.open) return; // old news: it's open again
        if (busy) dialog.current?.showModal();
        else onClose();
      }}
      onPointerDown={(event) => {
        beside.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (beside.current && event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <form onSubmit={submit}>
        <div className="mc-ask-top">
          {head}
          <h2 id={titleId} className="n-h2">
            {title}
          </h2>
        </div>
        <p id={noteId} className="mc-ask-note">
          {note}
        </p>
        {children}
        {error && (
          <p role="alert" className="err">
            {error}
            {over && ' If you still want it, close this and start again.'}
          </p>
        )}
        {!live && !busy && (
          <p role="status" className="err">
            There’s no fresh news from the game server, so nothing can be sent right now.
          </p>
        )}
        <div className="mc-ask-do">
          {extra?.(off, run)}
          <button type="button" className={buttonClass('ghost')} disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={buttonClass(tone)} disabled={off || !ready}>
            {busy ? 'Sending…' : go}
          </button>
        </div>
      </form>
    </dialog>
  );
}

function Reason({
  value,
  needed,
  onChange,
}: {
  value: string;
  needed: boolean;
  onChange: (next: string) => void;
}) {
  const id = useId();
  const problem = gameTextProblem(value.trim());
  return (
    <div className="n-field">
      <label htmlFor={id}>{needed ? 'Reason' : 'Reason (optional)'}</label>
      <input
        id={id}
        className="n-input"
        value={value}
        maxLength={MC_REASON_MAX}
        autoComplete="off"
        placeholder="They see this in the game"
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${id}-why` : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {problem && (
        <p id={`${id}-why`} className="err">
          {problem}
        </p>
      )}
    </div>
  );
}

function Choice<T extends number>({
  label,
  options,
  value,
  text,
  onChange,
}: {
  label: string;
  options: readonly T[];
  value: T;
  text: (option: T) => string;
  onChange: (next: T) => void;
}) {
  return (
    <div className="n-field">
      <span className="n-label">{label}</span>
      <div className="n-seg" role="group" aria-label={label}>
        {options.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={option === value}
            onClick={() => onChange(option)}
          >
            {text(option)}
          </button>
        ))}
      </div>
    </div>
  );
}

function RemoveDialog({
  ask,
  live,
  send,
  onClose,
}: DialogProps & { ask: Ask & { kind: 'kick' | 'ban'; player: Player } }) {
  const { kind, player, id } = ask;
  const [reason, setReason] = useState('');
  const text = reason.trim();
  const ban = kind === 'ban';
  return (
    <Dialog
      title={`${ban ? 'Ban' : 'Kick'} ${player.name}?`}
      head={<PlayerHead key={player.uuid} uuid={player.uuid} size={36} />}
      note={
        ban
          ? 'They leave the game now and can’t come back until someone unbans them.'
          : 'They leave the game now, and can join again.'
      }
      go={ban ? 'Ban' : 'Kick'}
      tone="danger"
      live={live}
      ready={!gameTextProblem(text) && (!ban || text.length > 0)}
      onGo={() => send({ action: kind, id, uuid: player.uuid, reason: text })}
      onClose={onClose}
    >
      <Reason value={reason} needed={ban} onChange={setReason} />
    </Dialog>
  );
}

function MuteDialog({
  ask,
  canUnmute,
  live,
  send,
  onClose,
}: DialogProps & { ask: Ask & { kind: 'mute'; player: Player }; canUnmute: boolean }) {
  const { player, id } = ask;
  const [minutes, setMinutes] = useState<(typeof MC_MUTE_MINUTES)[number]>(15);
  // Unmuting is another action, so it has an id of its own.
  const [unmuteId] = useState(() => crypto.randomUUID());
  return (
    <Dialog
      title={`Mute ${player.name}?`}
      head={<PlayerHead key={player.uuid} uuid={player.uuid} size={36} />}
      note="They can keep playing, but nobody sees what they write in the game chat."
      go="Mute"
      tone="primary"
      live={live}
      ready
      extra={
        canUnmute
          ? (off, run) => (
              <button
                type="button"
                className={buttonClass('secondary', 'md', 'mc-ask-left')}
                disabled={off}
                onClick={() =>
                  run(() => send({ action: 'unmute', id: unmuteId, uuid: player.uuid }))
                }
              >
                Unmute
              </button>
            )
          : undefined
      }
      onGo={() => send({ action: 'mute', id, uuid: player.uuid, minutes })}
      onClose={onClose}
    >
      <Choice
        label="For how long"
        options={MC_MUTE_MINUTES}
        value={minutes}
        text={minutesText}
        onChange={setMinutes}
      />
    </Dialog>
  );
}

function UnbanDialog({ ask, live, send, onClose }: DialogProps & { ask: Ask & { kind: 'unban' } }) {
  const [name, setName] = useState('');
  const id = useId();
  const wrong = name !== '' && !/^[A-Za-z0-9_]{1,16}$/.test(name);
  return (
    <Dialog
      title="Unban someone"
      note="They can join again right away."
      go="Unban"
      tone="primary"
      live={live}
      ready={name !== '' && !wrong}
      onGo={() => send({ action: 'unban', id: ask.id, name })}
      onClose={onClose}
    >
      <div className="n-field">
        <label htmlFor={id}>Minecraft name</label>
        <input
          id={id}
          className="n-input"
          value={name}
          maxLength={16}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          aria-invalid={wrong ? true : undefined}
          aria-describedby={wrong ? `${id}-why` : undefined}
          onChange={(event) => setName(event.target.value.trim())}
        />
        {wrong && (
          <p id={`${id}-why`} className="err">
            Only letters, numbers and _.
          </p>
        )}
      </div>
    </Dialog>
  );
}

function PowerDialog({
  ask,
  server,
  live,
  send,
  onClose,
}: DialogProps & {
  ask: Ask & { kind: 'restart' | 'stop' };
  /** How it is now, not when this opened. Null when nobody knows. */
  server: McServer | null;
}) {
  const stop = ask.kind === 'stop';
  const [delayMinutes, setDelay] = useState<(typeof MC_DELAY_MINUTES)[number]>(5);
  /** The players the tick was given for: someone new joining takes it away again. */
  const [okFor, setOkFor] = useState<ReadonlySet<string> | null>(null);
  const players = server?.players ?? [];
  const playersOk = okFor !== null && players.every((player) => okFor.has(player.uuid));
  const some = players.length > 0;
  const changed = server !== null && server.stateSince !== ask.stateSince;
  const verb = stop ? 'Stop' : 'Restart';
  return (
    <Dialog
      title={`${verb} the server?`}
      note={
        stop
          ? 'It stays off until someone here starts it again. Starting takes 2 to 7 minutes.'
          : 'Everyone is disconnected. It takes 2 to 7 minutes until people can join again.'
      }
      go={verb}
      tone="danger"
      live={live}
      ready={!changed && (!some || playersOk)}
      onGo={() =>
        send({ action: ask.kind, id: ask.id, delayMinutes, playersOk, stateSince: ask.stateSince })
      }
      onClose={onClose}
    >
      <Choice
        label="When"
        options={MC_DELAY_MINUTES}
        value={delayMinutes}
        text={(option) => (option === 0 ? 'Now' : `${option} min`)}
        onChange={setDelay}
      />
      <div className="mc-online" data-some={some} hidden={!server}>
        <p>
          {some ? (
            <>
              <b>
                {players.length === 1 ? '1 player is' : `${players.length} players are`} online:
              </b>{' '}
              {namesText(players.map((player) => player.name))}
            </>
          ) : (
            <b>Nobody is online.</b>
          )}
        </p>
        <label>
          <input
            type="checkbox"
            checked={playersOk}
            onChange={(event) =>
              setOkFor(event.target.checked ? new Set(players.map((player) => player.uuid)) : null)
            }
          />
          <span>
            {some
              ? `${verb} even though people are playing`
              : `${verb} even if someone joins before then`}
          </span>
        </label>
        {!some && !playersOk && (
          <p className="n-hint">Without the tick it’s called off if someone joins.</p>
        )}
      </div>
      {changed && (
        <p role="alert" className="err">
          The server has changed since you opened this. Close it and look again first.
        </p>
      )}
    </Dialog>
  );
}

/** Only the events players can get hurt in are asked about first. */
function FightDialog({ ask, live, send, onClose }: DialogProps & { ask: Ask & { kind: 'fight' } }) {
  const { event, minutes, id } = ask;
  return (
    <Dialog
      title={`Start ${event.name || event.id}?`}
      note="Players join in themselves with /event join. Nobody else gets hurt."
      go="Start"
      tone="primary"
      live={live}
      ready
      onGo={() => send({ action: 'event_start', id, event: event.id, minutes })}
      onClose={onClose}
    />
  );
}

/** A console command that can do a lot of damage by accident. */
export function ConsoleDialog({
  command,
  notes,
  live,
  onGo,
  onClose,
}: {
  command: string;
  notes: readonly string[];
  live: boolean;
  onGo: () => Promise<McActionResult>;
  onClose: () => void;
}) {
  return (
    <Dialog
      title="Really run this?"
      note={['The game does it right away, and it can’t be taken back here.', ...notes].join(' ')}
      go="Run it"
      tone="danger"
      live={live}
      ready
      onGo={onGo}
      onClose={onClose}
    >
      <p className="mc-ask-command">{command}</p>
    </Dialog>
  );
}

export function AskDialog({
  ask,
  server,
  can,
  send,
  onClose,
}: Omit<DialogProps, 'live'> & {
  ask: Ask;
  /** The server by a fresh report, or null without one. */
  server: McServer | null;
  can: (action: McAction) => boolean;
}) {
  const rest = { live: server !== null, send, onClose };
  switch (ask.kind) {
    case 'kick':
    case 'ban':
      return <RemoveDialog ask={{ ...ask, kind: ask.kind }} {...rest} />;
    case 'mute':
      return <MuteDialog ask={{ ...ask, kind: ask.kind }} canUnmute={can('unmute')} {...rest} />;
    case 'unban':
      return <UnbanDialog ask={ask} {...rest} />;
    case 'fight':
      return <FightDialog ask={ask} {...rest} />;
    case 'restart':
    case 'stop':
      return <PowerDialog ask={ask} server={server} {...rest} />;
  }
}
