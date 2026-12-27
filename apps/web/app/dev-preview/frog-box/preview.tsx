'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  FROGS,
  FROG_POSITIONS,
  FROG_SIZE_DEFAULT,
  type FrogEventBody,
  type FrogOverlaySettings,
  type FrogPosition,
} from '@refx/shared';
import { FrogEventView } from '../../../components/twitch/frogs/event-view';
import { FrogArt, FrogSilhouette } from '../../../components/twitch/frogs/frog-art';
import { FrogBoxStyles, FrogClockProvider } from '../../../components/twitch/frogs/motion';
import type { FrogCell } from '../../../components/twitch/frogs/scenes';
import { StreamAlertStage } from '../../../components/twitch/stream-alerts/alert-view';
import { FROG_QUICK_ABOVE, frogBoxTiming, frogCardMs } from '../../../lib/frog-box';
import { playFrogBox, unlockFrogBoxSound } from '../../../lib/frog-box-sound';

type Kind = 'new' | 'copy' | 'shiny';

export interface FrameQuery {
  shot: 'box' | 'collection' | 'show';
  frog: number;
  kind: Kind;
  quick: boolean;
  at: number | null;
  bg: string;
  viewer: string;
  place: Pick<FrogOverlaySettings, 'position' | 'size'>;
}

const VIEWERS = ['LilyPadLuna', 'TadpoleTim', 'FrogFan', 'AVeryLongTwitchName123456', 'ModFroggo'];

const sample = (id: number) => FROGS.find((f) => f.id === id) ?? FROGS[0]!;

function boxEvent(id: number, kind: Kind, viewer = VIEWERS[0]!): FrogEventBody {
  return {
    type: 'box',
    id: 'preview',
    source: 'test',
    viewer,
    frog: sample(id),
    isNew: kind === 'new',
    copies: kind === 'new' ? 1 : kind === 'copy' ? 3 : 0,
    shinies: kind === 'shiny' ? 1 : 0,
    merged: kind === 'shiny',
    owned: 12,
    total: FROGS.length,
  };
}

const showEvent = (id: number, kind: Kind, viewer = VIEWERS[0]!): FrogEventBody => ({
  type: 'show',
  id: 'preview',
  viewer,
  frog: sample(id),
  copies: 2,
  shinies: kind === 'shiny' ? 1 : 0,
});

/** The card with every third frog still missing. */
const CELLS: FrogCell[] = FROGS.map(({ id, rarity }) => ({
  id,
  rarity,
  copies: id % 3 === 2 || id === 18 ? 0 : (id % 4) + 1,
  shinies: id === 18 ? 1 : id === 1 ? 2 : 0,
}));
/** The other way round: the silhouettes of the rest. */
const CELLS_MISSING: FrogCell[] = CELLS.map((cell) => {
  const has = cell.copies > 0 || cell.shinies > 0;
  return { ...cell, copies: has ? 0 : 1, shinies: 0 };
});
const collectionEvent = (frogs: FrogCell[], viewer = VIEWERS[0]!): FrogEventBody => ({
  type: 'collection',
  id: 'preview',
  viewer,
  frogs,
});

// ── Backdrops ───────────────────────────────────────────────────────────────

const BACKDROPS: Record<string, { label: string; style: CSSProperties }> = {
  busy: {
    label: 'Busy pattern',
    style: {
      backgroundColor: '#3c5a49',
      backgroundImage:
        'repeating-linear-gradient(115deg,#2d4437 0 60px,#56775f 60px 95px,#7a5b3b 95px 130px,#253a4d 130px 190px),repeating-linear-gradient(25deg,transparent 0 90px,rgba(255,220,140,.35) 90px 110px)',
      backgroundBlendMode: 'overlay',
    },
  },
  dark: { label: 'Dark', style: { backgroundColor: '#17171b' } },
  light: { label: 'Light', style: { backgroundColor: '#e9e6dc' } },
  clear: { label: 'See-through', style: {} },
};

const CHECKER: CSSProperties = {
  backgroundColor: '#2a2a31',
  backgroundImage:
    'linear-gradient(45deg,#33333b 25%,transparent 25%),linear-gradient(-45deg,#33333b 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#33333b 75%),linear-gradient(-45deg,transparent 75%,#33333b 75%)',
  backgroundSize: '20px 20px',
  backgroundPosition: '0 0,0 10px,10px -10px,-10px 0',
};

const backdrop = (key: string): CSSProperties =>
  key === 'clear' ? CHECKER : (BACKDROPS[key] ?? BACKDROPS.dark!).style;

// ── One scene in the whole window ───────────────────────────────────────────

export function FrogBoxFrame({ shot, frog, kind, quick, at, bg, viewer, place }: FrameQuery) {
  const event =
    shot === 'box'
      ? boxEvent(frog, kind, viewer)
      : shot === 'show'
        ? showEvent(frog, kind, viewer)
        : collectionEvent(kind === 'new' ? CELLS : CELLS_MISSING, viewer);
  return (
    <main style={{ position: 'fixed', inset: 0, ...backdrop(bg) }}>
      <FrogBoxStyles />
      <FrogClockProvider frozenAt={at}>
        <StreamAlertStage>
          <FrogEventView event={event} quick={quick} settings={place} />
        </StreamAlertStage>
      </FrogClockProvider>
    </main>
  );
}

// ── The page ────────────────────────────────────────────────────────────────

interface Player {
  now: { item: FrogEventBody; quick: boolean; key: number } | null;
  queue: readonly FrogEventBody[];
  /** Counts scenes, so the same frog twice still plays twice. */
  key: number;
}

/** Take the first scene off the queue. */
function start([item, ...queue]: readonly FrogEventBody[], lastKey: number): Player {
  const key = lastKey + 1;
  return { now: item ? { item, quick: queue.length > FROG_QUICK_ABOVE, key } : null, queue, key };
}

export function FrogBoxPreview() {
  const [frog, setFrog] = useState(1);
  const [kind, setKind] = useState<Kind>('new');
  const [bg, setBg] = useState('busy');
  const [small, setSmall] = useState(false);
  const [position, setPosition] = useState<FrogPosition>('right');
  const [size, setSize] = useState(FROG_SIZE_DEFAULT);
  const [sound, setSound] = useState(true);
  const [{ now, queue }, setPlayer] = useState<Player>(() => start([boxEvent(1, 'new')], 0));
  const stopSound = useRef<() => void>(() => {});

  const play = useCallback((items: readonly FrogEventBody[]) => {
    unlockFrogBoxSound();
    stopSound.current();
    setPlayer((was) => start(items, was.key));
  }, []);

  // One at a time, on the overlay's own timing.
  useEffect(() => {
    if (!now) return;
    let ms: number;
    if (now.item.type !== 'box') ms = frogCardMs(now.item.type, now.quick);
    else {
      const { merged, frog: pulled } = now.item;
      const t = frogBoxTiming({ quick: now.quick, merged, rarity: pulled.rarity });
      ms = t.endAt;
      if (sound) {
        stopSound.current = playFrogBox(t, { rarity: pulled.rarity, merged, volume: 60 });
      }
    }
    const timer = setTimeout(() => setPlayer((was) => start(was.queue, was.key)), ms + 150);
    return () => {
      clearTimeout(timer);
      stopSound.current();
    };
    // `sound` only matters when a scene starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now]);

  const rush = () =>
    play(
      Array.from({ length: 12 }, (_, i) => {
        const pick = [1, 12, 1, 18, 1, 12, 23, 1, 12, 1, 18, 1][i] ?? 1;
        const how: Kind = i === 4 ? 'shiny' : i % 3 === 0 ? 'new' : 'copy';
        return boxEvent(pick, how, VIEWERS[i % VIEWERS.length]);
      }),
    );

  return (
    <main className="min-h-screen p-6 md:p-8" style={{ background: '#0e0e10', color: '#efeff1' }}>
      <FrogBoxStyles />
      <div className="mx-auto flex max-w-6xl flex-col gap-8">
        <header className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold">Frog box: look and feel</h1>
          <p className="max-w-3xl text-sm opacity-70">
            Nothing here is live: made-up viewers, no points, no database. Boxes and !showfrog play
            where you put them; the !frogs card always plays large in the middle.
          </p>
        </header>

        <section className="flex flex-col gap-4">
          <div
            className="relative overflow-hidden rounded-lg"
            style={{
              width: small ? 960 : '100%',
              maxWidth: '100%',
              aspectRatio: '16 / 9',
              outline: '1px solid rgba(255,255,255,.12)',
              ...backdrop(bg),
            }}
          >
            {now && (
              <StreamAlertStage preview key={now.key}>
                <FrogEventView event={now.item} quick={now.quick} settings={{ position, size }} />
              </StreamAlertStage>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <Choice
              label="Frog"
              value={frog}
              onChange={setFrog}
              options={FROGS.map((f) => [f.id, f.name] as const)}
            />
            <Choice
              label="It is"
              value={kind}
              onChange={setKind}
              options={[
                ['new', 'New'],
                ['copy', 'Another copy'],
                ['shiny', 'Fifth copy: Shiny'],
              ]}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button strong onClick={() => play([boxEvent(frog, kind)])}>
              Open a box
            </Button>
            <Button onClick={rush}>12 boxes at once</Button>
            <Button onClick={() => play([collectionEvent(CELLS)])}>!frogs card</Button>
            <Button onClick={() => play([showEvent(frog, kind)])}>!showfrog card</Button>
            <Button onClick={() => play([])}>Clear screen</Button>
            <span className="self-center text-sm opacity-70" role="status">
              {queue.length > 0 ? `${queue.length} waiting` : ''}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <Choice
              label="Plays"
              value={position}
              onChange={setPosition}
              options={FROG_POSITIONS.map(
                (at) => [at, { left: 'Left', center: 'Middle', right: 'Right' }[at]] as const,
              )}
            />
            <Choice
              label="How large"
              value={size}
              onChange={setSize}
              options={[50, 60, 70, 80, 90, 100].map((n) => [n, `${n}%`] as const)}
            />
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <Choice
              label="Behind it"
              value={bg}
              onChange={setBg}
              options={Object.entries(BACKDROPS).map(([key, b]) => [key, b.label] as const)}
            />
            <Choice
              label="Screen"
              value={small ? 'half' : 'fit'}
              onChange={(v) => setSmall(v === 'half')}
              options={[
                ['fit', 'Fit the page'],
                ['half', '960 × 540'],
              ]}
            />
            <Choice
              label="Sound"
              value={sound ? 'on' : 'off'}
              onChange={(v) => {
                setSound(v === 'on');
                if (v === 'off') stopSound.current();
              }}
              options={[
                ['on', 'On'],
                ['off', 'Off'],
              ]}
            />
          </div>
        </section>

        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">All the frogs</h2>
          <p className="text-sm opacity-70">
            Each one normal, as a Shiny, and as the outline shown before it’s found.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            {FROGS.map((f) => (
              <div
                key={f.id}
                className="rounded-xl p-4"
                style={{ background: '#fbf3e4', color: '#2b1a15' }}
              >
                <div className="mb-2 text-sm font-semibold">
                  {f.name} #{f.id} · <span className="capitalize">{f.rarity}</span>
                </div>
                <div className="grid grid-cols-3 items-end gap-3">
                  <FrogArt id={f.id} />
                  <FrogArt id={f.id} shiny />
                  <FrogSilhouette id={f.id} colour="#dcc7a3" />
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}

function Choice<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={label}>
      <span className="text-sm opacity-70">{label}</span>
      {options.map(([key, text]) => (
        <button
          key={key}
          type="button"
          aria-pressed={key === value}
          onClick={() => onChange(key)}
          className="rounded-md border px-3 py-1.5 text-sm"
          style={
            key === value
              ? { background: '#1d7a4b', borderColor: '#5fcf86', color: '#fff' }
              : { borderColor: 'rgba(255,255,255,.2)' }
          }
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function Button({
  children,
  onClick,
  strong = false,
}: {
  children: ReactNode;
  onClick: () => void;
  strong?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-md border px-4 py-2 text-sm font-medium"
      style={
        strong
          ? { background: '#5fcf86', borderColor: '#5fcf86', color: '#0c0d0f' }
          : { borderColor: 'rgba(255,255,255,.25)' }
      }
    >
      {children}
    </button>
  );
}
