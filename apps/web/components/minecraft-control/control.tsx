'use client';

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Archive, Megaphone, Play, Power, RotateCw, UserCheck } from 'lucide-react';
import { minecraftAction } from '../../lib/minecraft-control-actions';
import {
  MC_ANNOUNCE_MAX,
  MC_OPEN_STATUSES,
  cancellable,
  gameTextProblem,
  isAdminAction,
  isLongAction,
  type McAction,
  type McActionResult,
  type McHistoryItem,
  type McRequestInput,
  type McSnapshot,
  type McView,
} from '../../lib/minecraft-control';
import {
  DASH,
  STATE_LABEL,
  STATE_TONE,
  STATUS_LABEL,
  clockText,
  commandNote,
  describeCommand,
  gb,
  jobText,
  mb,
  sentText,
  tpsText,
} from '../../lib/minecraft-control-text';
import { formatAgo } from '../../lib/minecraft-format';
import { PlayerHead } from '../pond/home/player-head';
import { Badge } from '../ui/badge';
import { buttonClass } from '../ui/button';
import { EmptyState } from '../ui/empty-state';
import { useUnsavedGuard } from '../ui/unsaved';
import { AskDialog, type Ask, type Send } from './dialogs';
import { useLiveView, type Contact } from './use-live-view';
import './control.css';

const ADMINS_ONLY = 'Only the owner and the people they chose can do this.';
const TOAST_MS = 5_000;
/**
 * How long a button without a dialog repeats its last try after a lost answer.
 * By then that try has ended one way or another, so a press is a new one.
 */
const SAME_TRY_MS = 2 * 60_000;

const ago = (at: number, now: number) => formatAgo((now - at) / 1000);

/** The same, to the second at first: "just now" would be odd for a lost connection. */
const since = (at: number, now: number) => {
  const seconds = Math.max(0, Math.floor((now - at) / 1000));
  return seconds < 60 ? `${seconds} seconds ago` : ago(at, now);
};

/** One long action is under way: by the agent's word, or still in our queue. */
function busyWith(snapshot: McSnapshot | null, history: McHistoryItem[] | null): boolean {
  return (
    Boolean(snapshot?.job) ||
    (history ?? []).some(
      (item) =>
        isLongAction(item.action) && (MC_OPEN_STATUSES as readonly string[]).includes(item.status),
    )
  );
}

/**
 * The Minecraft server page. Everything it shows comes in as `view`; the
 * browser only ever sends the name of an action with its values, and the
 * server checks all of it again. `demo` turns asking and acting off (previews).
 */
export function MinecraftControl({
  guildId,
  admin,
  view: first,
  demo = false,
}: {
  guildId: string;
  /** May ban, restart, stop and start. */
  admin: boolean;
  view: McView;
  demo?: boolean;
}) {
  const { view, known: last, contact, now, refresh } = useLiveView(guildId, first, demo);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  const live = view.link === 'live' && contact === 'ok';
  /** `last` is the last report there was, and only `live` makes it say anything about now. */
  const snapshot = live ? view.snapshot : null;
  const busy = busyWith(snapshot, view.history);

  const can = (action: McAction) => last?.capabilities.includes(action) ?? false;
  const allowed = (action: McAction) => admin || !isAdminAction(action);

  const send: Send = async (request) => {
    if (demo) {
      setToast({ ok: true, text: 'This is a preview, so nothing was sent.' });
      return { ok: true, id: request.id, status: 'queued' };
    }
    let result: McActionResult;
    try {
      result = await minecraftAction(request);
    } catch {
      // The same id goes along on the next try, so trying again is safe.
      result = {
        ok: false,
        reason: 'error',
        message: 'The dashboard didn’t answer. Try again: it won’t happen twice.',
      };
    }
    refresh();
    if (!result.ok) return result;
    const said = sentText(result.status);
    if (!said.ok) return { ok: false, reason: 'id_used', message: said.text };
    setToast(said);
    return result;
  };

  return (
    <div className="pg-mc-control">
      <Notice view={view} contact={contact} now={now} />

      {last && (
        <>
          <StatusCard snapshot={snapshot} now={now}>
            {snapshot?.job && (
              <JobStrip
                snapshot={snapshot}
                now={now}
                mayCancel={allowed('cancel')}
                canCancel={can('cancel')}
                send={send}
                onError={(text) => setToast({ ok: false, text })}
              />
            )}
          </StatusCard>

          <div className="mc-cols">
            <Players
              snapshot={snapshot}
              can={can}
              allowed={allowed}
              onAsk={(kind, player) => setAsk({ id: crypto.randomUUID(), kind, player })}
            />
            <div className="mc-side">
              {can('announce') && <Announce live={live} send={send} />}
              <ServerActions
                snapshot={snapshot}
                busy={busy}
                admin={admin}
                can={can}
                send={send}
                onAsk={setAsk}
                onError={(text) => setToast({ ok: false, text })}
              />
            </div>
          </div>
        </>
      )}

      <History items={view.history} now={now} />

      {ask && (
        <AskDialog
          key={ask.id}
          ask={ask}
          server={snapshot?.server ?? null}
          can={can}
          send={send}
          onClose={() => setAsk(null)}
        />
      )}
      {toast && (
        <p
          className="n-toast"
          data-in="pop"
          data-ok={toast.ok}
          role={toast.ok ? 'status' : 'alert'}
        >
          {toast.text}
        </p>
      )}
    </div>
  );
}

/** Why there's nothing live to see, or nothing at all when there is. */
function Notice({ view, contact, now }: { view: McView; contact: Contact; now: number }) {
  if (contact === 'signedout') {
    return (
      <Banner title="You’re signed out">
        Reload the page to sign in again. Nothing can be sent.
      </Banner>
    );
  }
  if (contact === 'gone') {
    return (
      <Banner title="You can’t manage this server any more">
        Your access changed while this page was open. Nothing can be sent.
      </Banner>
    );
  }
  if (contact === 'lost') {
    return (
      <Banner title="The dashboard isn’t answering">
        This page keeps trying. Nothing can be sent until it’s back.
      </Banner>
    );
  }
  if (contact === 'checking') return null;
  switch (contact === 'unreadable' ? contact : view.link) {
    case 'live':
      return null;
    case 'never':
      return (
        <div className="n-card">
          <EmptyState
            title="Not connected yet"
            description="The game server hasn’t called the dashboard so far. Once it does, its players, backups and restarts show up here by themselves."
          />
        </div>
      );
    case 'unreadable':
      return (
        <Banner title="The status can’t be read right now">
          This page keeps trying. Nothing can be sent until it’s back.
        </Banner>
      );
    case 'garbled':
      return (
        <Banner title="The server’s last report couldn’t be read">
          The game server is connected, but what it said about itself didn’t make sense. Nothing can
          be sent until that’s fixed.
        </Banner>
      );
    case 'offline':
      return (
        <Banner title="No connection to the game server">
          {view.lastSeenAt !== null && (
            <>
              Last contact <When at={view.lastSeenAt} now={now} />.{' '}
            </>
          )}
          That doesn’t have to mean the game is down.
          {view.publicStatus && <> The public status page says it was {view.publicStatus}.</>}
        </Banner>
      );
  }
}

function Banner({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mc-banner" role="status">
      <span className="n-dot" aria-hidden />
      <div>
        <b>{title}</b>
        <p>{children}</p>
      </div>
    </div>
  );
}

/** "4 min ago", and the time itself once the browser (which knows the visitor's clock) is there. */
function When({ at, now }: { at: number; now: number }) {
  const [exact, setExact] = useState<string | null>(null);
  useEffect(
    () =>
      setExact(
        new Date(at).toLocaleString('en-US', {
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        }),
      ),
    [at],
  );
  return (
    <time dateTime={new Date(at).toISOString()}>
      {since(at, now)}
      {exact && ` (${exact})`}
    </time>
  );
}

function Figure({
  label,
  value,
  note,
  bad = false,
}: {
  label: string;
  value: string;
  note?: string | null;
  bad?: boolean;
}) {
  return (
    <div>
      <dt>{label}</dt>
      <dd data-bad={bad || undefined}>
        {value}
        {note && <small>{note}</small>}
      </dd>
    </div>
  );
}

function StatusCard({
  snapshot,
  now,
  children,
}: {
  snapshot: McSnapshot | null;
  now: number;
  children?: ReactNode;
}) {
  const server = snapshot?.server ?? null;
  const backup = server?.lastBackup ?? null;
  return (
    <section className="n-card" aria-label="How the server is doing">
      <div className="mc-top">
        <p className="mc-state" data-tone={server ? STATE_TONE[server.state] : 'neutral'}>
          <span className="n-dot" aria-hidden />
          {server ? STATE_LABEL[server.state] : DASH}
        </p>
        <dl className="mc-figures">
          <Figure
            label="Players"
            value={server ? String(server.players.length) : DASH}
            note={server ? `of ${server.maxPlayers}` : null}
          />
          <Figure
            label="TPS"
            value={tpsText(server?.tps ?? null)}
            note={server?.mspt != null ? `${server.mspt.toFixed(1)} ms` : null}
          />
          <Figure label="Memory" value={gb(server?.memoryGb ?? null)} />
          <Figure
            label="Last backup"
            value={backup ? (backup.ok ? ago(backup.at, now) : 'Failed') : DASH}
            note={
              backup
                ? backup.ok
                  ? backup.sizeMb !== null
                    ? mb(backup.sizeMb)
                    : null
                  : ago(backup.at, now)
                : null
            }
            bad={backup?.ok === false}
          />
          <Figure
            label="Disk space"
            value={gb(server?.diskFreeGb ?? null)}
            note={server?.diskFreeGb != null ? 'free' : null}
          />
        </dl>
      </div>
      {children}
    </section>
  );
}

/** The restart, stop, start or backup under way, with Cancel while it still counts down. */
function JobStrip({
  snapshot,
  now,
  mayCancel,
  canCancel,
  send,
  onError,
}: {
  snapshot: McSnapshot;
  now: number;
  mayCancel: boolean;
  canCancel: boolean;
  send: Send;
  onError: (text: string) => void;
}) {
  const press = usePress(send, onError);
  const { job } = snapshot;
  if (!job) return null;
  const { title, note } = jobText(job);
  const left =
    job.step === 'countdown' && job.endsInMs !== null
      ? Math.max(0, snapshot.at + job.endsInMs - now)
      : null;
  const target = cancellable(snapshot);
  return (
    <div className="mc-job">
      {left !== null && (
        <span className="mc-clock num" role="timer" aria-label="Time left">
          {clockText(left)}
        </span>
      )}
      <div className="mc-job-say">
        <b>{title}</b>
        <p className="n-hint">
          {note}
          {job.step === 'countdown' &&
            canCancel &&
            !target &&
            ' It wasn’t started from here, so it can’t be cancelled here.'}
        </p>
      </div>
      {canCancel && target && (
        <button
          type="button"
          className={buttonClass('secondary')}
          disabled={press.busy || !mayCancel}
          title={mayCancel ? undefined : ADMINS_ONLY}
          onClick={() =>
            press.run(`cancel ${target}`, (id) => ({ action: 'cancel', id, commandId: target }))
          }
        >
          {press.busy ? 'Sending…' : 'Cancel it'}
        </button>
      )}
    </div>
  );
}

/**
 * Whether the website looked this press up. The other answers come before
 * that, so an earlier try with the same id may still have got through.
 */
const isSettled = (result: McActionResult) =>
  result.ok || !['error', 'rate_limited', 'signin', 'forbidden'].includes(result.reason);

/**
 * A button without a dialog. Its id stays the same until there's an answer
 * from the server, so a second press after a lost answer can't do it twice.
 */
function usePress(send: Send, onError: (text: string) => void) {
  const [busy, setBusy] = useState<string | null>(null);
  const tries = useRef(new Map<string, { id: string; at: number }>());
  const run = (name: string, request: (id: string) => McRequestInput) => {
    if (busy) return;
    const last = tries.current.get(name);
    const id = last && Date.now() - last.at < SAME_TRY_MS ? last.id : crypto.randomUUID();
    tries.current.set(name, { id, at: Date.now() });
    setBusy(name);
    void send(request(id)).then((result) => {
      setBusy(null);
      if (isSettled(result)) tries.current.delete(name);
      if (!result.ok) onError(result.message);
    });
  };
  return { busy: busy !== null, doing: busy, run };
}

function Players({
  snapshot,
  can,
  allowed,
  onAsk,
}: {
  snapshot: McSnapshot | null;
  can: (action: McAction) => boolean;
  allowed: (action: McAction) => boolean;
  onAsk: (kind: 'kick' | 'mute' | 'ban', player: { uuid: string; name: string }) => void;
}) {
  const players = snapshot?.server.players ?? [];
  const buttons = (
    [
      ['kick', 'Kick', 'secondary'],
      ['mute', 'Mute', 'secondary'],
      ['ban', 'Ban', 'danger'],
    ] as const
  ).filter(([action]) => can(action));
  return (
    <section className="n-card" aria-labelledby="mc-players">
      <div className="n-card-h">
        <h2 id="mc-players" className="n-h2">
          Players
        </h2>
        {can('ban') && !allowed('ban') && <span className="n-hint">Only admins can ban</span>}
      </div>
      {players.length === 0 ? (
        <EmptyState
          compact
          art={snapshot ? 'frog' : 'none'}
          title={snapshot ? 'Nobody is online' : 'Players can’t be seen right now'}
        />
      ) : (
        <ul className="n-list">
          {players.map((player) => (
            <li key={player.uuid} className="n-row mc-player">
              <PlayerHead key={player.uuid} uuid={player.uuid} size={36} />
              <span className="n-row-t">{player.name}</span>
              <span className="mc-player-do">
                {buttons.map(([action, text, variant]) => (
                  <button
                    key={action}
                    type="button"
                    className={buttonClass(variant, 'sm')}
                    disabled={!allowed(action)}
                    title={allowed(action) ? undefined : ADMINS_ONLY}
                    aria-label={`${text} ${player.name}`}
                    onClick={() => onAsk(action, player)}
                  >
                    {text}
                  </button>
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Announce({ live, send }: { live: boolean; send: Send }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** One id per wording: the same words again after a lost answer are the same announcement. */
  const press = useRef<{ id: string; text: string } | null>(null);
  const words = text.trim();
  const problem = gameTextProblem(words);
  useUnsavedGuard(words !== '');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy || !words || problem) return;
    const id = press.current?.text === words ? press.current.id : crypto.randomUUID();
    press.current = { id, text: words };
    setBusy(true);
    setError(null);
    void send({ action: 'announce', id, text: words }).then((result) => {
      setBusy(false);
      if (isSettled(result)) press.current = null;
      // Whatever was typed while it was on its way stays.
      if (result.ok) setText((typed) => (typed.trim() === words ? '' : typed));
      else setError(result.message);
    });
  };

  return (
    <form className="n-card n-pad mc-say" onSubmit={submit}>
      <label htmlFor="mc-say" className="n-h3">
        Announcement
      </label>
      <textarea
        id="mc-say"
        className="n-input"
        rows={2}
        value={text}
        maxLength={MC_ANNOUNCE_MAX}
        placeholder="Everyone in the game sees this in the chat"
        aria-invalid={problem ? true : undefined}
        aria-describedby="mc-say-hint"
        onChange={(event) => {
          setText(event.target.value.replace(/\s*[\r\n]+\s*/g, ' '));
          setError(null);
        }}
      />
      <div className="mc-say-do">
        <p id="mc-say-hint" className={problem || error ? 'err' : 'n-hint'} aria-live="polite">
          {problem ?? error ?? `${words.length} of ${MC_ANNOUNCE_MAX}`}
        </p>
        <button
          type="submit"
          className={buttonClass('primary')}
          disabled={!live || busy || !words || Boolean(problem)}
        >
          <Megaphone size={17} aria-hidden />
          {busy ? 'Sending…' : 'Announce'}
        </button>
      </div>
    </form>
  );
}

function ServerActions({
  snapshot,
  busy,
  admin,
  can,
  send,
  onAsk,
  onError,
}: {
  snapshot: McSnapshot | null;
  busy: boolean;
  admin: boolean;
  can: (action: McAction) => boolean;
  send: Send;
  onAsk: (ask: Ask) => void;
  onError: (text: string) => void;
}) {
  const press = usePress(send, onError);
  const live = snapshot !== null;
  const off = snapshot?.server.state === 'stopped';
  const since = snapshot?.server.stateSince ?? 0;
  const adminButtons = (['restart', 'stop', 'start', 'unban'] as const).some(can);
  if (!can('backup') && !adminButtons) return null;

  const title = admin ? undefined : ADMINS_ONLY;
  return (
    <section className="n-card n-pad mc-do" aria-labelledby="mc-do">
      <h2 id="mc-do" className="n-h3">
        Server
      </h2>
      {can('backup') && (
        <button
          type="button"
          className={buttonClass('secondary')}
          disabled={!live || busy || press.busy}
          onClick={() => press.run('backup', (id) => ({ action: 'backup', id }))}
        >
          <Archive size={17} aria-hidden />
          {press.doing === 'backup' ? 'Sending…' : 'Back up now'}
        </button>
      )}
      {adminButtons && (
        <div className="mc-power">
          {can('restart') && (
            <button
              type="button"
              className={buttonClass('danger')}
              disabled={!admin || !live || busy || off}
              title={title}
              onClick={() => onAsk({ id: crypto.randomUUID(), kind: 'restart', stateSince: since })}
            >
              <RotateCw size={17} aria-hidden />
              Restart
            </button>
          )}
          {can('stop') && (
            <button
              type="button"
              className={buttonClass('danger')}
              disabled={!admin || !live || busy || off}
              title={title}
              onClick={() => onAsk({ id: crypto.randomUUID(), kind: 'stop', stateSince: since })}
            >
              <Power size={17} aria-hidden />
              Stop
            </button>
          )}
          {can('start') && (
            <button
              type="button"
              className={buttonClass(off ? 'primary' : 'secondary')}
              disabled={!admin || !live || busy || press.busy || !off}
              title={title}
              onClick={() => press.run('start', (id) => ({ action: 'start', id }))}
            >
              <Play size={17} aria-hidden />
              {press.doing === 'start' ? 'Sending…' : 'Start'}
            </button>
          )}
          {can('unban') && (
            <button
              type="button"
              className={buttonClass('secondary')}
              disabled={!admin || !live}
              title={title}
              onClick={() => onAsk({ id: crypto.randomUUID(), kind: 'unban' })}
            >
              <UserCheck size={17} aria-hidden />
              Unban
            </button>
          )}
        </div>
      )}
      <p className="n-hint">
        {!admin && adminButtons && <>{ADMINS_ONLY} </>}
        {live && busy && 'One thing at a time: wait until the server is done.'}
        {live &&
          !busy &&
          !off &&
          can('backup') &&
          'A backup takes about 5 minutes. Players can stay.'}
        {live && !busy && off && 'The server is off. Starting takes 2 to 7 minutes.'}
      </p>
    </section>
  );
}

function History({ items, now }: { items: McHistoryItem[] | null; now: number }) {
  return (
    <section className="n-card" aria-labelledby="mc-history">
      <div className="n-card-h">
        <h2 id="mc-history" className="n-h2">
          History
        </h2>
        <span className="n-hint">The last 20 actions</span>
      </div>
      {items === null ? (
        <EmptyState compact art="none" title="The history can’t be read right now" />
      ) : items.length === 0 ? (
        <EmptyState compact art="none" title="Nothing done from here yet" />
      ) : (
        <ul className="n-list">
          {items.map((item) => {
            const status = STATUS_LABEL[item.status];
            const note = commandNote(item);
            return (
              <li key={item.id} className="n-row mc-past">
                <div>
                  <p className="n-row-t">{describeCommand(item.action, item.args)}</p>
                  {note && <p className="mc-past-note">{note}</p>}
                  <p className="n-hint">
                    {item.by}, {ago(item.at, now)}
                  </p>
                </div>
                <Badge tone={status.tone}>{status.text}</Badge>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
