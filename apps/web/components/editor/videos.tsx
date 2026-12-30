'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  Clapperboard,
  Copy,
  EllipsisVertical,
  ExternalLink,
  FilePlus2,
  Flag,
  FlagTriangleRight,
  Pencil,
  RotateCw,
  Trash2,
  Unplug,
  Upload,
  X,
} from 'lucide-react';
import { ACCEPT, dropped, pickFiles, type Picked } from '../../lib/editor/handles';
import {
  CLIP_MAX,
  CLIP_TITLE_MAX,
  clock,
  PROJECT_NAME_MAX,
  TICKS,
  type ClipImport,
  type ProjectRow,
  type Vod,
} from '../../lib/editor/model';
import { endAt, partProblem, secondsIn, startAt } from '../../lib/editor/streams';
import { BrandIcon } from '../pond/brand-icon';
import { Files, Room } from './files';
import { Confirm, Pop } from './parts';
import { useEditor } from './use-editor';

/** The Videos tab: where to pick what to edit. */

const VIEWS = { streams: 'Twitch VODs', projects: 'Previously edited', files: 'My files' } as const;
type View = keyof typeof VIEWS;
/** The one that was open last, for when the tab is opened again. */
let last: View = 'streams';

const time = (seconds: number): string => clock(seconds * TICKS);
const date = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: new Date(iso).getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
  });

export function Videos() {
  const { state } = useEditor();
  const [view, setView] = useState<View>(last);
  const coming = state.streams.imports.length;
  return (
    <>
      <div className="ed-views" role="group" aria-label="Show">
        {(Object.keys(VIEWS) as View[]).map((each) => (
          <button
            key={each}
            type="button"
            aria-pressed={each === view}
            onClick={() => setView((last = each))}
          >
            {VIEWS[each]}
            {each === 'streams' && coming > 0 && <span className="ed-count num">{coming}</span>}
          </button>
        ))}
      </div>
      {view === 'streams' && <PastStreams />}
      {view === 'projects' && <Projects />}
      {view === 'files' && (
        <section className="ed-sec" aria-label={VIEWS.files}>
          <Files
            kind="video"
            none="Videos you import, and parts you bring in from Twitch, show up here."
          />
          <Room />
        </section>
      )}
    </>
  );
}

// ── My Twitch VODs ──────────────────────────────────────────────────────────

function PastStreams() {
  const { session, state } = useEditor();
  const { twitch, vods, next, looking, problem, imports } = state.streams;
  const [picked, setPicked] = useState<Vod | null>(null);
  useEffect(() => void session.streams.show(), [session]);

  return (
    <section className="ed-sec" aria-label={VIEWS.streams}>
      <Connection />
      {imports.length > 0 && (
        <ul className="ed-list" aria-label="On their way in">
          {imports.map((each) => (
            <Coming key={each.id} one={each} />
          ))}
        </ul>
      )}
      {twitch?.state === 'on' && (
        <>
          {!looking && !problem && !vods.length && (
            <p className="n-hint">
              There are no past streams on Twitch right now. Twitch only keeps them when “Store past
              broadcasts” is on in your channel’s stream settings, and deletes them after a while.
            </p>
          )}
          <ul className="ed-list ed-vods">
            {vods.map((vod) => (
              <li key={vod.id}>
                <button type="button" onClick={() => setPicked(vod)}>
                  <span className="ed-thumb">
                    <Picture src={vod.thumb} />
                    <small className="num">{time(vod.seconds)}</small>
                  </span>
                  <span className="ed-about">
                    <b title={vod.title}>{vod.title}</b>
                    <small>
                      {date(vod.at)}
                      {state.edited.has(vod.id) && <span className="n-badge">Edited</span>}
                    </small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {looking && (
        <p className="n-hint" role="status">
          {vods.length ? 'Loading more…' : 'Asking Twitch…'}
        </p>
      )}
      {problem && (
        <div className="ed-stopped" role="alert">
          {problem}
          <button
            type="button"
            className="n-btn n-btn-sm"
            onClick={() => void session.streams.again()}
          >
            <RotateCw aria-hidden className="i" size={15} />
            Try again
          </button>
        </div>
      )}
      {next && !looking && !problem && (
        <More key={vods.length} onSeen={() => void session.streams.more()} />
      )}
      {picked && <PartDialog vod={picked} onDone={() => setPicked(null)} />}
    </section>
  );
}

/** A small picture, or a sign for a video where there is none. */
function Picture({ src }: { src: string | null }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (!src || src === broken) return <Clapperboard aria-hidden className="i" size={20} />;
  return <img src={src} alt="" loading="lazy" onError={() => setBroken(src)} />;
}

/** At the end of the list: loads the rest when it comes into view. */
function More({ onSeen }: { onSeen: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const seen = useRef(onSeen);
  seen.current = onSeen;
  useEffect(() => {
    if (!ref.current) return;
    const watch = new IntersectionObserver(
      (entries) => entries.some((entry) => entry.isIntersecting) && seen.current(),
      { root: ref.current.closest('.ed-scroll'), rootMargin: '300px' },
    );
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, []);
  return (
    <button type="button" ref={ref} className="n-btn n-btn-sm" onClick={onSeen}>
      Show more
    </button>
  );
}

function ConnectLink({ children }: { children: ReactNode }) {
  const { session } = useEditor();
  return (
    <a className="n-btn n-btn-sm n-btn-go" href={session.connectUrl}>
      <BrandIcon n="twitch" size={15} />
      {children}
    </a>
  );
}

function Connection() {
  const { session, state } = useEditor();
  const { twitch } = state.streams;
  const [asking, setAsking] = useState(false);
  /** The button with the keyboard is gone then: the one that takes its place gets it. */
  const left = useRef(false);
  if (!twitch) return null;

  if (twitch.state === 'setup') {
    return (
      <p className="n-hint">
        Twitch isn’t set up on this dashboard yet. Do that on its Twitch page first, then come back
        here.
      </p>
    );
  }
  if (twitch.state === 'off') {
    return (
      <>
        <p className="n-hint">
          Twitch is disconnected here. Your projects and the videos in them are all still there.
        </p>
        <button
          type="button"
          className="n-btn n-btn-sm n-btn-go"
          autoFocus={left.current}
          onClick={() => void session.streams.use(true)}
        >
          <BrandIcon n="twitch" size={15} />
          Connect Twitch
        </button>
      </>
    );
  }
  if (twitch.state !== 'on') {
    return (
      <>
        <p className="n-hint">
          {twitch.state === 'lost'
            ? 'Twitch doesn’t accept the connection any more. Connect it again to see your past streams.'
            : 'Connect your channel to see your past streams here and bring parts of them in.'}
        </p>
        <ConnectLink>Connect Twitch</ConnectLink>
      </>
    );
  }
  return (
    <>
      <p className="ed-linked">
        <span>
          Connected to <b>{twitch.name}</b>
        </span>
        <button
          type="button"
          className="n-btn n-btn-ghost n-btn-sm"
          onClick={() => setAsking(true)}
        >
          <Unplug aria-hidden className="i" size={15} />
          Disconnect
        </button>
      </p>
      {!twitch.clips && (
        <div className="ed-ask">
          <p>To bring in parts of a stream, Twitch wants you to approve that once.</p>
          <ConnectLink>Approve on Twitch</ConnectLink>
        </div>
      )}
      {asking && (
        <Confirm
          title="Disconnect Twitch here?"
          yes="Disconnect"
          no="Stay connected"
          onYes={() => {
            setAsking(false);
            left.current = true;
            void session.streams.use(false);
          }}
          onNo={() => setAsking(false)}
        >
          <p>
            Your past streams are no longer shown here. Your projects and their videos stay, and so
            do your alerts and rewards: only the editor is disconnected.
          </p>
        </Confirm>
      )}
    </>
  );
}

/** A part of a stream that is still coming in, or didn't. */
function Coming({ one }: { one: ClipImport }) {
  const { session } = useEditor();
  const failed = one.state === 'failed';
  const percent = Math.floor(one.done * 100);
  return (
    <li className="ed-coming">
      <span className="ed-about">
        <b className="cut">{one.title}</b>
        {failed ? (
          <span className="ed-stopped">
            {one.message}
            {one.clip && (
              <button
                type="button"
                className="n-btn n-btn-sm"
                onClick={() => void session.streams.retry(one.id)}
              >
                <RotateCw aria-hidden className="i" size={15} />
                Try again
              </button>
            )}
          </span>
        ) : (
          <span className="ed-sending" role="status">
            <progress
              max={100}
              value={one.state === 'saving' ? percent : undefined}
              aria-label={`Bringing in ${one.title}`}
            />
            {one.state === 'saving' ? `Saving ${percent}%` : 'Twitch is making the clip…'}
          </span>
        )}
      </span>
      {failed && (
        <button
          type="button"
          className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
          title="Take off the list"
          aria-label={`Take ${one.title} off the list`}
          onClick={() => void session.streams.drop(one.id)}
        >
          <X aria-hidden className="i" size={16} />
        </button>
      )}
    </li>
  );
}

const PLAYER = 'https://player.twitch.tv';

/** Follows where Twitch's player is, as it tells the page around it. */
function usePlayerTime(frame: React.RefObject<HTMLIFrameElement | null>): number | null {
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    const hear = (event: MessageEvent) => {
      if (event.origin !== PLAYER || event.source !== frame.current?.contentWindow) return;
      try {
        const said = (typeof event.data === 'string' ? JSON.parse(event.data) : event.data) as {
          params?: { currentTime?: unknown };
        } | null;
        const now = said?.params?.currentTime;
        if (typeof now === 'number' && Number.isFinite(now) && now >= 0) setAt(Math.floor(now));
      } catch {
        // Not about the time.
      }
    };
    window.addEventListener('message', hear);
    return () => window.removeEventListener('message', hear);
  }, [frame]);
  return at;
}

function TimeField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  /** null: what is typed isn't a time. */
  onChange: (seconds: number | null) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const bad = text !== null && secondsIn(text) === null;
  return (
    <label className="ed-field">
      {label}
      <input
        className="n-input num"
        inputMode="numeric"
        placeholder="0:00:00"
        value={text ?? time(value)}
        aria-invalid={bad || undefined}
        onFocus={(event) => event.target.select()}
        onChange={(event) => {
          setText(event.target.value);
          onChange(secondsIn(event.target.value));
        }}
        // Something that isn't a time stays, so it can be put right.
        onBlur={() => bad || setText(null)}
      />
    </label>
  );
}

function PartDialog({ vod, onDone }: { vod: Vod; onDone: () => void }) {
  const { session, state } = useEditor();
  const { twitch } = state.streams;
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const at = usePlayerTime(frame);
  const [part, setPart] = useState(() => startAt(0, 0, vod.seconds));
  const [typo, setTypo] = useState({ from: false, to: false });
  /** Goes up when a button sets the times: the fields start again from those. */
  const [set, setSet] = useState(0);
  const [dropping, setDropping] = useState(false);
  const [title, setTitle] = useState(vod.title.slice(0, CLIP_TITLE_MAX));
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<string | null>(null);
  const [src] = useState(
    () =>
      `${PLAYER}/?${new URLSearchParams({ video: `v${vod.id}`, parent: location.hostname, autoplay: 'false' })}`,
  );
  useEffect(() => {
    const box = dialog.current;
    if (box && !box.open) box.showModal();
  }, []);

  const type = (side: 'from' | 'to') => (seconds: number | null) => {
    setTypo({ ...typo, [side]: seconds === null });
    if (seconds !== null) setPart({ ...part, [side]: seconds });
  };
  const press = (next: { from: number; to: number }) => {
    setPart(next);
    setTypo({ from: false, to: false });
    setSet(set + 1);
  };
  const problem =
    typo.from || typo.to
      ? 'Type a time like 1:02:30.'
      : partProblem(part.from, part.to, vod.seconds);
  const length = part.to - part.from;
  const bring = async () => {
    setBusy(true);
    setWrong(null);
    const said = await session.streams.bring(
      { vod, from: part.from, length, title: title.trim() || vod.title.slice(0, CLIP_TITLE_MAX) },
      state.id,
    );
    setBusy(false);
    if (!said) dialog.current?.close();
    else if (dialog.current?.open) setWrong(said);
    // The box was closed meanwhile: it still has to be known.
    else session.say(said, true);
  };
  const take = (files: Picked[]) => {
    if (!files.length) return;
    dialog.current?.close();
    void session.import(files.slice(0, 1), { line: null, at: null }, vod);
  };

  return (
    <dialog
      ref={dialog}
      className="ed-part"
      data-dropping={dropping ? '' : undefined}
      aria-labelledby={id}
      onClose={onDone}
      // The editor around this takes dropped files as well, but without the stream.
      onDragOver={(event) => {
        event.stopPropagation();
        event.preventDefault();
        const files = event.dataTransfer.types.includes('Files');
        event.dataTransfer.dropEffect = files ? 'copy' : 'none';
        setDropping(files);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false);
      }}
      onDrop={(event) => {
        event.stopPropagation();
        event.preventDefault();
        setDropping(false);
        if (event.dataTransfer.types.includes('Files')) void dropped(event.dataTransfer).then(take);
      }}
    >
      <div data-in="sheet">
        <header>
          <div>
            <h2 id={id} className="n-h2">
              {vod.title}
            </h2>
            <p className="n-hint">
              {date(vod.at)} · {time(vod.seconds)}
            </p>
          </div>
          <button
            type="button"
            className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
            aria-label="Close"
            title="Close"
            onClick={() => dialog.current?.close()}
          >
            <X aria-hidden className="i" size={18} />
          </button>
        </header>

        <div className="ed-part-cols">
          <iframe
            ref={frame}
            src={src}
            title={`${vod.title} on Twitch`}
            allow="autoplay; fullscreen"
            allowFullScreen
          />
          <section aria-label="Bring in a part">
            <h3>Bring in a part</h3>
            <p className="n-hint">
              Play the stream and press the buttons, or type the times. Up to {CLIP_MAX} seconds at
              a time.
            </p>
            <div className="ed-ends">
              <TimeField
                key={`from-${set}`}
                label="Start"
                value={part.from}
                onChange={type('from')}
              />
              <TimeField key={`to-${set}`} label="End" value={part.to} onChange={type('to')} />
              <button
                type="button"
                className="n-btn n-btn-sm"
                disabled={at === null}
                title={at === null ? 'Play the stream first' : undefined}
                onClick={() => at !== null && press(startAt(at, part.to, vod.seconds))}
              >
                <FlagTriangleRight aria-hidden className="i" size={15} />
                Starts here
              </button>
              <button
                type="button"
                className="n-btn n-btn-sm"
                disabled={at === null}
                title={at === null ? 'Play the stream first' : undefined}
                onClick={() => at !== null && press(endAt(at, part.from, vod.seconds))}
              >
                <Flag aria-hidden className="i" size={15} />
                Ends here
              </button>
            </div>
            <div className="ed-length" data-bad={problem ? '' : undefined} role="status">
              <progress
                max={CLIP_MAX}
                value={Math.max(0, Math.min(CLIP_MAX, length))}
                aria-hidden
              />
              {problem ?? `${length} of at most ${CLIP_MAX} seconds`}
            </div>
            <label className="ed-field">
              Name of the clip
              <input
                className="n-input"
                value={title}
                maxLength={CLIP_TITLE_MAX}
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>
            <p className="ed-warn">
              Twitch makes a <b>public clip</b> of this on your channel, with this name. You can
              delete it on Twitch once it’s in the editor.
            </p>
            {wrong && (
              <p className="ed-stopped" role="alert">
                {wrong}
              </p>
            )}
            {twitch?.clips ? (
              <button
                type="button"
                className="n-btn n-btn-go"
                disabled={problem !== null || busy}
                onClick={() => void bring()}
              >
                {busy ? 'Asking Twitch…' : 'Make the clip and bring it in'}
              </button>
            ) : (
              <ConnectLink>Approve on Twitch first</ConnectLink>
            )}
          </section>
        </div>

        <section className="ed-whole" aria-label="Use the whole stream">
          <div>
            <h3>Want the whole stream?</h3>
            <p className="n-hint">
              Twitch only lets you download it yourself. In your Video Producer, press the three
              dots next to this stream and choose Download. Then drop the file here. It stays on
              this computer, and only the parts you use are saved.
            </p>
          </div>
          <a
            className="n-btn n-btn-sm"
            href={
              twitch?.login
                ? `https://dashboard.twitch.tv/u/${twitch.login}/content/video-producer`
                : `https://www.twitch.tv/videos/${vod.id}`
            }
            target="_blank"
            rel="noreferrer"
          >
            <ExternalLink aria-hidden className="i" size={15} />
            Open Twitch to download it
          </a>
          <button
            type="button"
            className="n-btn n-btn-sm"
            onClick={() => void pickFiles(ACCEPT.video, false).then(take)}
          >
            <Upload aria-hidden className="i" size={15} />
            Choose the downloaded file
          </button>
        </section>
      </div>
    </dialog>
  );
}

// ── Previously edited ───────────────────────────────────────────────────────

const edited = (iso: string): string => {
  const days = Math.round(
    (new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86_400_000,
  );
  if (days <= 0) return 'Edited today';
  if (days === 1) return 'Edited yesterday';
  return `Edited ${date(iso)}`;
};

function Projects() {
  const { session, state } = useEditor();
  const [asking, setAsking] = useState<ProjectRow | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  /** The row or button with the keyboard went away: on to one that is there. */
  const focusOn = (id: string | null) =>
    setTimeout(() => {
      const row = [...(list.current?.children ?? [])].find(
        (each) => (each as HTMLElement).dataset.id === id,
      );
      const next = row ?? list.current?.parentElement;
      next?.querySelector<HTMLElement>('button')?.focus();
    });
  return (
    <section className="ed-sec" aria-label={VIEWS.projects}>
      <button type="button" className="n-btn n-btn-sm" onClick={() => void session.fresh()}>
        <FilePlus2 aria-hidden className="i" size={16} />
        New project
      </button>
      {!state.projects.length && (
        <p className="n-hint">Everything you edit shows up here by itself.</p>
      )}
      <ul className="ed-list ed-files ed-projects" ref={list}>
        {state.projects.map((project) => {
          const open = project.id === state.id;
          const name = open ? state.name : project.name;
          return (
            <li key={project.id} data-id={project.id} data-on={open ? '' : undefined}>
              {naming === project.id ? (
                <NameField
                  name={name}
                  onDone={(now, byKey) => {
                    setNaming(null);
                    if (byKey) focusOn(project.id);
                    if (now !== null) void session.renameProject(project.id, now);
                  }}
                />
              ) : (
                <button
                  type="button"
                  className="ed-open"
                  aria-current={open ? 'true' : undefined}
                  onClick={() => void session.open(project.id)}
                >
                  <span className="ed-thumb">
                    <Picture src={project.picture} />
                  </span>
                  <span className="ed-about">
                    <b className="cut" title={name}>
                      {name}
                    </b>
                    <small>
                      {open ? 'Open now' : edited(project.updatedAt)}
                      {project.exportedAt && (
                        <span className="n-badge" title={`Exported ${date(project.exportedAt)}`}>
                          Exported
                        </span>
                      )}
                    </small>
                  </span>
                </button>
              )}
              <Pop
                label={`More for ${name}`}
                className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
                title="More"
                button={
                  <>
                    <EllipsisVertical aria-hidden className="i" size={17} />
                    <span className="sr">More for {name}</span>
                  </>
                }
              >
                {(close) => {
                  const then = (act: () => void) => () => {
                    close();
                    act();
                  };
                  return (
                    <div className="ed-menu">
                      <button type="button" onClick={then(() => setNaming(project.id))}>
                        <Pencil aria-hidden className="i" size={16} />
                        Rename
                      </button>
                      <button
                        type="button"
                        onClick={then(() => void session.duplicate(project.id))}
                      >
                        <Copy aria-hidden className="i" size={16} />
                        Duplicate
                      </button>
                      <button type="button" onClick={then(() => setAsking(project))}>
                        <Trash2 aria-hidden className="i" size={16} />
                        Delete
                      </button>
                    </div>
                  );
                }}
              </Pop>
            </li>
          );
        })}
      </ul>
      {asking && (
        <Confirm
          title="Delete this project?"
          yes="Delete"
          onYes={() => {
            void session.deleteProject(asking.id);
            setAsking(null);
            focusOn(null);
          }}
          onNo={() => setAsking(null)}
        >
          <p>
            “{asking.id === state.id ? state.name : asking.name}” is gone for good. The videos and
            sounds in it stay in the editor.
          </p>
        </Confirm>
      )}
    </section>
  );
}

/** The name, being changed. Enter or a press elsewhere keeps it, Esc doesn't. */
function NameField({
  name,
  onDone,
}: {
  name: string;
  onDone: (name: string | null, byKey: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const finish = (now: string | null, byKey: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(now, byKey);
  };
  useEffect(() => input.current?.select(), []);
  return (
    <input
      ref={input}
      autoFocus
      className="n-input"
      aria-label="Project name"
      defaultValue={name}
      maxLength={PROJECT_NAME_MAX}
      onBlur={(event) => finish(event.target.value, false)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') finish(event.currentTarget.value, true);
        if (event.key !== 'Escape') return;
        // Only this, not the whole tab.
        event.stopPropagation();
        finish(null, true);
      }}
    />
  );
}
