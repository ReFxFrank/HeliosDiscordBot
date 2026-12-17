'use client';

import { useEffect, useState } from 'react';
import type {
  RaidPartyConfig,
  StreamAlertDesign,
  StreamAlertRaider,
  StreamAlertVars,
} from '@refx/shared';
import {
  StreamAlertStyles,
  StreamAlertView,
  useStreamAlertCycle,
} from '../../../components/twitch/stream-alerts/alert-view';
import {
  RaidPartyView,
  useRaidPartyCycle,
} from '../../../components/twitch/stream-alerts/party-view';

/**
 * DEV ONLY: plays the sample alerts and the sample raid party one after
 * another on a 16:9 checkerboard, with the overlay's own timings and
 * renderers, so they can be watched without OBS or Redis. Muted. The
 * stage is sized by its box (preview units), like the dashboard's preview.
 */
export type ReplayItem =
  | { kind: 'alert'; label: string; design: StreamAlertDesign; vars: StreamAlertVars }
  | {
      kind: 'party';
      label: string;
      party: RaidPartyConfig;
      raider: StreamAlertRaider;
      viewers: number;
    };

const GAP_MS = 800;

function AlertPlay({
  item,
  playKey,
  onDone,
}: {
  item: Extract<ReplayItem, { kind: 'alert' }>;
  playKey: string;
  onDone: () => void;
}) {
  const cycle = useStreamAlertCycle(item.design, playKey, onDone);
  return (
    <StreamAlertView
      design={item.design}
      vars={item.vars}
      phase={cycle.phase}
      playKey={playKey}
      muted
      preview
      onPhaseEnd={cycle.onPhaseEnd}
      onMediaEnd={cycle.onMediaEnd}
    />
  );
}

function PartyPlay({
  item,
  playKey,
  strobe,
  onDone,
}: {
  item: Extract<ReplayItem, { kind: 'party' }>;
  playKey: string;
  strobe: boolean;
  onDone: () => void;
}) {
  const cycle = useRaidPartyCycle(playKey, onDone);
  return (
    <RaidPartyView
      party={item.party}
      raider={item.raider}
      viewers={item.viewers}
      phase={cycle.phase}
      playKey={playKey}
      muted
      preview
      strobeAllowed={strobe}
      onPhaseEnd={cycle.onPhaseEnd}
    />
  );
}

export function StreamAlertsReplay({
  items,
  light = false,
  strobe = false,
  full = false,
}: {
  items: readonly ReplayItem[];
  light?: boolean;
  /** ?full=1: the stage fills the window (as the OBS source does), with no controls. */
  full?: boolean;
  /** ?strobe=1: the party's strobe is allowed to run (it has to be switched on in the party too). */
  strobe?: boolean;
}) {
  const [run, setRun] = useState(0);
  const [index, setIndex] = useState(0);
  const [waiting, setWaiting] = useState(false);

  // After an item ends, a short gap, then the next one (looping).
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => {
      setIndex((current) => (current + 1) % items.length);
      setWaiting(false);
    }, GAP_MS);
    return () => clearTimeout(timer);
  }, [waiting, items.length]);

  const item = items[index];
  const playKey = `${run}-${index}-${waiting ? 'gap' : 'on'}`;
  const done = () => setWaiting(true);
  const checker = light ? '#e4e0d4' : '#2a2a31';
  const checker2 = light ? '#d6d1c2' : '#33333b';

  return (
    <div className="flex flex-col gap-3">
      <StreamAlertStyles />
      <div
        className={
          full ? 'fixed inset-0 overflow-hidden' : 'relative w-full overflow-hidden rounded-lg'
        }
        style={{
          ...(full ? {} : { aspectRatio: '16 / 9' }),
          outline: light ? '1px solid rgba(0,0,0,.15)' : '1px solid rgba(255,255,255,.1)',
          backgroundColor: checker,
          backgroundImage: `linear-gradient(45deg,${checker2} 25%,transparent 25%),linear-gradient(-45deg,${checker2} 25%,transparent 25%),linear-gradient(45deg,transparent 75%,${checker2} 75%),linear-gradient(-45deg,transparent 75%,${checker2} 75%)`,
          backgroundSize: '20px 20px',
          backgroundPosition: '0 0,0 10px,10px -10px,-10px 0',
        }}
      >
        {item && !waiting && item.kind === 'alert' && (
          <AlertPlay key={playKey} item={item} playKey={playKey} onDone={done} />
        )}
        {item && !waiting && item.kind === 'party' && (
          <PartyPlay key={playKey} item={item} playKey={playKey} strobe={strobe} onDone={done} />
        )}
      </div>
      <div className={full ? 'hidden' : 'flex flex-wrap items-center gap-3'}>
        <button
          type="button"
          className={`w-fit rounded-md border px-3 py-1.5 text-sm ${
            light
              ? 'border-black/20 text-zinc-900 hover:bg-black/5'
              : 'border-white/20 text-white hover:bg-white/10'
          }`}
          onClick={() => {
            setWaiting(false);
            setIndex(0);
            setRun((n) => n + 1);
          }}
        >
          Replay from the start
        </button>
        <span className="text-sm opacity-70">
          Now playing ({index + 1} of {items.length}): {item?.label}
        </span>
      </div>
    </div>
  );
}
