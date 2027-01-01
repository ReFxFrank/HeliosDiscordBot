'use client';

import { useEffect, useRef, useState, type DragEvent } from 'react';
import { PanelLeftClose, PanelLeftOpen, Redo2, Undo2, X } from 'lucide-react';
import { httpApi, memoryApi } from '../../lib/editor/api';
import { dropped } from '../../lib/editor/handles';
import { PROJECT_NAME_MAX } from '../../lib/editor/model';
import { Session } from '../../lib/editor/session';
import { useUnsavedGuard, type LeaveWords } from '../ui/unsaved';
import { ControlRow } from './control-row';
import { spotUnder } from './hands';
import { PanelContent, PanelTop } from './panels';
import { Shelves, useShelf } from './shelf';
import { useShortcuts } from './shortcuts';
import { Stage } from './stage';
import { Pages } from './pages';
import { Tools, TopBar } from './tools';
import { EDITOR_TABS, panelOf, pressTab, type EditorTabId } from './tabs';
import { ASSET_DRAG, Timeline } from './timeline';
import { EditorContext, useEditor } from './use-editor';
import './editor.css';

/**
 * The video editor's screen: the tab list, the open tab's panel, and beside
 * them the preview over its controls and the timeline. It fills the window and
 * only the panel's contents and the timeline scroll (editor.css also folds the
 * dashboard's own sidebar and top bar away around it). What is being edited
 * lives in a Session (lib/editor/session.ts).
 *
 * `guildId` null: nothing goes to a server, for the design preview.
 */
export function VideoEditor({
  guildId,
  start = null,
  news = null,
}: {
  guildId: string | null;
  start?: EditorTabId | null;
  /** How connecting Twitch went, when coming back from there. */
  news?: { ok: boolean; text: string } | null;
}) {
  const [session, setSession] = useState<Session | null>(null);
  useEffect(() => {
    const made = new Session(guildId ? httpApi(guildId) : memoryApi(), guildId ?? 'preview');
    setSession(made);
    void made.start();
    if (news) {
      made.say(news.text, !news.ok);
      // Said once: not again after a refresh.
      history.replaceState(history.state, '', location.pathname);
    }
    // Typed or dragged a moment ago: sent off when the tab is put away.
    return () => made.dispose();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `news` is about this one opening.
  }, [guildId]);
  if (!session) return <div className="pg-editor" />;
  return (
    <EditorContext value={session}>
      <Shelves>
        <Screen start={start} />
      </Shelves>
    </EditorContext>
  );
}

function ProjectName() {
  const { session, state } = useEditor();
  return (
    <h1>
      <input
        // Another project, or a name that came from elsewhere: start from that.
        key={`${state.id}:${state.name}`}
        className="ed-name"
        aria-label="Project name"
        title="Click to change the name"
        defaultValue={state.name}
        maxLength={PROJECT_NAME_MAX}
        onBlur={(event) => {
          session.rename(event.target.value);
          event.target.value = session.state.name;
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') event.currentTarget.value = state.name;
          if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur();
        }}
      />
    </h1>
  );
}

function SaveState() {
  const { state } = useEditor();
  const jobs = [...state.jobs.values()].filter((job) => job.state !== 'stopped');
  const words =
    state.phase !== 'ready'
      ? ''
      : state.saving === 'held'
        ? 'Can’t reach the server. Your changes are kept on this computer.'
        : state.saving === 'saving'
          ? 'Saving…'
          : jobs.length
            ? `Saving ${jobs.length === 1 ? 'a file' : `${jobs.length} files`}…`
            : 'All changes saved';
  return (
    <span className="ed-note" role="status" data-bad={state.saving === 'held' ? '' : undefined}>
      {words}
    </span>
  );
}

function Notices() {
  const { session, state } = useEditor();
  const { notice, conflict } = state;
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => session.hush(), notice.bad ? 12_000 : 6000);
    return () => clearTimeout(timer);
  }, [session, notice]);
  return (
    <div className="ed-notices" aria-live="polite">
      {conflict && (
        <div className="ed-notice" data-bad="">
          <p>This project was changed in another tab or on another computer.</p>
          <button
            type="button"
            className="n-btn n-btn-sm n-btn-go"
            onClick={() => session.settleConflict('mine')}
          >
            Keep mine as a copy
          </button>
          <button
            type="button"
            className="n-btn n-btn-sm"
            onClick={() => session.settleConflict('theirs')}
          >
            Use the other one
          </button>
        </div>
      )}
      {notice && (
        <div className="ed-notice" data-bad={notice.bad ? '' : undefined} key={notice.id}>
          <p>{notice.text}</p>
          <button
            type="button"
            className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
            aria-label="Close this message"
            onClick={() => session.hush()}
          >
            <X aria-hidden className="i" size={16} />
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Whether what is being dragged can be dropped here: files anywhere, one of the
 * editor's own not back on the list it came from.
 */
const holds = ({ dataTransfer: { types }, target }: DragEvent): boolean =>
  types.includes('Files') ||
  (types.includes(ASSET_DRAG) && target instanceof Element && target.closest('.ed-work') !== null);

/** Something over the panel is open: Esc is for that. */
const inQuestion = (target: EventTarget): boolean =>
  (target instanceof Element && target.closest('dialog') !== null) ||
  document.querySelector('.ed-pop:popover-open') !== null;

const EXPORTING: LeaveWords = {
  title: 'Stop making the video?',
  text: 'Your video isn’t finished yet, and leaving this page stops it. Your project is safe.',
  stay: 'Stay here',
  leave: 'Leave',
};

const SAVING: LeaveWords = {
  title: 'Stop saving the video?',
  text: 'It isn’t all copied yet, and leaving this page stops it. Your project is safe.',
  stay: 'Stay here',
  leave: 'Leave',
};

function Screen({ start }: { start: EditorTabId | null }) {
  const { session, state } = useEditor();
  useShortcuts(session);
  // Edits are always safe, but a file that is still being saved would stop.
  const sending = session.busySending;
  useEffect(() => {
    if (!sending) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [sending]);
  const exporting = state.exporting?.phase === 'running' ? state.exporting : null;
  useUnsavedGuard(exporting !== null || state.copying !== null, exporting ? EXPORTING : SAVING);
  const [dropping, setDropping] = useState(false);
  const [open, setOpen] = useState<EditorTabId | null>(start);
  const [menu, setMenu] = useState(false);
  const tabs = useRef<HTMLElement>(null);
  const panel = panelOf(open);
  const shelf = useShelf(open === 'audios' ? 'audios' : 'elements');
  /** Dropped on a tab that keeps things, files stay there instead of going into the video. */
  const onShelf = (target: EventTarget) =>
    (open === 'elements' || open === 'audios') &&
    target instanceof Element &&
    target.closest('.ed-panel') !== null;
  const failed = state.exporting?.phase === 'failed';
  const away = useRef(false);
  away.current = open !== 'export';
  useEffect(() => {
    if (failed && away.current) {
      session.say('The video wasn’t made. Open Export to see why.', true);
    }
  }, [failed, session]);

  /** Counts how often the settings of what is selected were asked for: then they scroll into view. */
  const [asked, setAsked] = useState(0);
  const onElement = () => {
    setOpen('elements');
    setAsked((n) => n + 1);
  };
  const onAnimate = () => {
    setOpen('vfx');
    setAsked((n) => n + 1);
  };
  useEffect(() => {
    if (!asked) return;
    const own = document.querySelector('#ed-panel .ed-own');
    // The Animate menu is higher than the panel: then it starts at its top.
    const block = own?.matches('.ed-animate') ? 'start' : 'center';
    own?.scrollIntoView({ block });
  }, [asked]);
  const close = () => {
    if (!open) return;
    setOpen(null);
    tabs.current
      ?.querySelector<HTMLElement>(`[data-tab="${open}"]`)
      ?.focus({ preventScroll: true });
  };

  return (
    <Tools value={setOpen}>
      <div
        className="pg-editor"
        data-menu={menu ? 'open' : 'shut'}
        data-panel={panel ? '' : undefined}
        data-full={open === 'editor' ? '' : undefined}
        data-dropping={dropping ? '' : undefined}
        onDragOver={(event) => {
          if (!holds(event)) {
            setDropping(false);
            return;
          }
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
          setDropping(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false);
        }}
        onDropCapture={() => setDropping(false)}
        onDrop={(event) => {
          if (!holds(event)) return;
          event.preventDefault();
          const spot = spotUnder(event);
          const where = { line: null, at: null, ...(spot && { spot }) };
          const id = event.dataTransfer.getData(ASSET_DRAG);
          if (id) {
            session.add(id, where);
            return;
          }
          const keep = onShelf(event.target);
          void dropped(event.dataTransfer).then(async (files) => {
            await (keep ? shelf.bringIn(files) : session.import(files, where));
          });
        }}
      >
        <header className="ed-top">
          <button
            type="button"
            className="n-btn n-btn-ghost n-btn-sm"
            aria-expanded={menu}
            onClick={() => setMenu(!menu)}
          >
            {menu ? (
              <PanelLeftClose aria-hidden className="i" size={18} />
            ) : (
              <PanelLeftOpen aria-hidden className="i" size={18} />
            )}
            {menu ? 'Hide dashboard menu' : 'Dashboard menu'}
          </button>
          <ProjectName />
          <SaveState />
          <button
            type="button"
            className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
            disabled={!session.steps.past.length}
            aria-label="Undo"
            title="Undo (Ctrl+Z)"
            onClick={() => session.undo()}
          >
            <Undo2 aria-hidden className="i" size={18} />
          </button>
          <button
            type="button"
            className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
            disabled={!session.steps.next.length}
            aria-label="Redo"
            title="Redo (Ctrl+Y)"
            onClick={() => session.redo()}
          >
            <Redo2 aria-hidden className="i" size={18} />
          </button>
        </header>

        <nav className="ed-tabs" aria-label="Editor tabs" ref={tabs}>
          {EDITOR_TABS.map((tab) => {
            const Icon = tab.icon;
            const on = tab.id === open;
            return (
              <button
                key={tab.id}
                type="button"
                className="ed-tab"
                data-tab={tab.id}
                data-on={on ? '' : undefined}
                aria-pressed={tab.full ? on : undefined}
                aria-expanded={tab.full ? undefined : on}
                aria-controls={on && !tab.full ? 'ed-panel' : undefined}
                onClick={() => setOpen(pressTab(open, tab.id))}
              >
                <Icon aria-hidden className="i" size={21} />
                {tab.label}
                {tab.id === 'export' && exporting && (
                  <small className="num">{Math.floor(exporting.done * 100)}%</small>
                )}
                {tab.id === 'export' && failed && <small data-bad="">Failed</small>}
              </button>
            );
          })}
        </nav>

        {panel && (
          <section
            id="ed-panel"
            className="ed-panel"
            aria-labelledby="ed-panel-title"
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || inQuestion(event.target)) return;
              event.stopPropagation();
              close();
            }}
          >
            <header className="ed-panel-top">
              <div className="ed-panel-name">
                <h2 id="ed-panel-title">{panel.label}</h2>
                <button
                  type="button"
                  className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
                  aria-label={`Close ${panel.label}`}
                  title="Close"
                  onClick={close}
                >
                  <X aria-hidden className="i" size={18} />
                </button>
              </div>
              <PanelTop key={panel.id} id={panel.id} />
            </header>
            {/* The only part that scrolls. A new tab starts at its top. */}
            <div
              className="ed-scroll"
              key={panel.id}
              tabIndex={0}
              role="region"
              aria-label={`${panel.label} contents`}
            >
              <PanelContent id={panel.id} />
            </div>
          </section>
        )}

        <div className="ed-work">
          <TopBar open={open} onAnimate={onAnimate} />
          <Stage onElement={onElement} onAnimate={onAnimate} />
          <Pages />
          <ControlRow onEffects={() => setOpen('vfx')} />
          {/* An effect's settings are in its tab. The full view keeps its room. */}
          <Timeline
            onEffect={() => open !== 'editor' && setOpen('vfx')}
            onElement={onElement}
            onAnimate={onAnimate}
          />
          <Notices />
        </div>

        <p className="ed-small">
          The video editor needs a wider window. Open it on a computer, or make this window bigger.
        </p>
      </div>
    </Tools>
  );
}
