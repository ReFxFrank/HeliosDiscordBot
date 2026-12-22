'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  STREAM_ALERTS_POLL_MS,
  isStreamAlertVideo,
  streamAlertsOverlaySettings,
  type StreamAlertsOverlaySettings,
} from '@refx/shared';
import {
  StreamAlertView,
  useStreamAlertCycle,
} from '../../../../components/twitch/stream-alerts/alert-view';
import {
  RaidPartyView,
  useRaidPartyCycle,
} from '../../../../components/twitch/stream-alerts/party-view';
import { KeepPlaying } from '../../../../components/twitch/stream-alerts/stickers';
import {
  EMPTY_STREAM_ALERTS_LANES,
  INITIAL_STREAM_ALERTS_POLL,
  defaultStreamAlertsSection,
  finishRaidParty,
  finishStreamAlert,
  nextStreamAlertsPlay,
  nextStreamAlertsPoll,
  receiveStreamAlertEvents,
  refreshStreamAlertsLanes,
  streamAlertsReplyEvents,
  type PlayableRaidParty,
  type PlayableStreamAlert,
  type StreamAlertsLanes,
  type StreamAlertsPollState,
} from '../../../../lib/stream-alerts';

/**
 * The Stream Alerts overlay's player: asks for new events about once a
 * second and plays them from two lanes (lib/stream-alerts.ts holds the queue
 * rules): goal and event alerts one at a time with a short gap, and the Raid
 * Party. While nothing plays it renders nothing but the hidden preloads, and
 * no animation frame runs.
 */

/** How long one poll may take before it's dropped and the next tick tries again. */
const POLL_TIMEOUT_MS = 8000;

/** Plays one alert through in, shown and out, then reports it done. */
function PlayingAlert({
  item,
  masterVolume,
  skipToken,
  onDone,
}: {
  item: PlayableStreamAlert;
  masterVolume: number;
  skipToken: number;
  onDone: (id: string) => void;
}) {
  const done = useCallback(() => onDone(item.id), [onDone, item.id]);
  const { phase, onPhaseEnd, onMediaEnd, skip } = useStreamAlertCycle(item.design, item.id, done);
  const firstSkip = useRef(skipToken);
  useEffect(() => {
    if (skipToken !== firstSkip.current) skip();
  }, [skipToken, skip]);
  return (
    <StreamAlertView
      design={item.design}
      vars={item.vars}
      phase={phase}
      playKey={item.id}
      masterVolume={masterVolume}
      onPhaseEnd={onPhaseEnd}
      onMediaEnd={onMediaEnd}
    />
  );
}

/** Plays one party through intro, main and outro, then reports it done. */
function PlayingParty({
  item,
  masterVolume,
  stopToken,
  onDone,
}: {
  item: PlayableRaidParty;
  masterVolume: number;
  stopToken: number;
  onDone: (id: string) => void;
}) {
  const done = useCallback(() => onDone(item.id), [onDone, item.id]);
  const { phase, onPhaseEnd, stop } = useRaidPartyCycle(item.id, done);
  const firstStop = useRef(stopToken);
  useEffect(() => {
    if (stopToken !== firstStop.current) stop();
  }, [stopToken, stop]);
  return (
    <RaidPartyView
      party={item.party}
      raider={item.raider}
      viewers={item.viewers}
      phase={phase}
      playKey={item.id}
      masterVolume={masterVolume}
      strobeAllowed
      onPhaseEnd={onPhaseEnd}
    />
  );
}

/**
 * Warms the cache for the files alerts and the party use, so they start
 * without a gap: pictures through Image(), alert videos and sounds and the
 * party's first track in full, party videos only their first bytes until the
 * party starts. /media files are immutable, so OBS keeps them.
 */
function Preloads({ settings }: { settings: StreamAlertsOverlaySettings | null }) {
  const media = settings?.media ?? [];
  const pictures = media.filter(
    (path) => !isStreamAlertVideo(path) && /\.(png|jpe?g|gif|webp)$/.test(path),
  );
  useEffect(() => {
    const images = pictures.map((path) => {
      const image = new Image();
      image.decoding = 'async';
      image.src = path;
      return image;
    });
    return () => {
      for (const image of images) image.src = '';
    };
    // The list is rebuilt from settings; compare by content.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pictures.join('|')]);
  if (!settings) return null;
  const partyPaths = new Set<string>([
    ...settings.raidParty.items.map((item) => item.url),
    ...settings.raidParty.music.tracks.map((track) => track.url),
  ]);
  const firstTrack = settings.raidParty.music.tracks[0]?.url ?? null;
  const videos = media.filter(isStreamAlertVideo);
  const sounds = media.filter((path) => /\.(mp3|ogg|wav)$/.test(path));
  return (
    <div aria-hidden style={{ display: 'none' }}>
      {videos.map((path) => (
        <video
          key={path}
          src={path}
          muted
          playsInline
          preload={partyPaths.has(path) && !alertUses(settings, path) ? 'metadata' : 'auto'}
        />
      ))}
      {sounds.map((path) => (
        <audio
          key={path}
          src={path}
          preload={
            path === firstTrack || !partyPaths.has(path) || alertUses(settings, path)
              ? 'auto'
              : 'metadata'
          }
        />
      ))}
    </div>
  );
}

function alertUses(settings: StreamAlertsOverlaySettings, path: string): boolean {
  return settings.alerts.some(
    (alert) => alert.design.media.url === path || alert.design.sound.url === path,
  );
}

export function StreamAlertsPlayer({ apiKey }: { apiKey: string }) {
  const [alert, setAlert] = useState<PlayableStreamAlert | null>(null);
  const [party, setParty] = useState<PlayableRaidParty | null>(null);
  const [settings, setSettings] = useState<StreamAlertsOverlaySettings | null>(null);
  const [skipToken, setSkipToken] = useState(0);
  const [stopToken, setStopToken] = useState(0);

  const lanes = useRef<StreamAlertsLanes>(EMPTY_STREAM_ALERTS_LANES);
  const poll = useRef<StreamAlertsPollState>(INITIAL_STREAM_ALERTS_POLL);
  const seen = useRef(new Set<string>());
  const inGap = useRef(false);
  const stopped = useRef(false);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const fallback = useRef<StreamAlertsOverlaySettings | null>(null);

  const current = useCallback((): StreamAlertsOverlaySettings => {
    if (poll.current.settings) return poll.current.settings;
    fallback.current ??= streamAlertsOverlaySettings(defaultStreamAlertsSection(), false);
    return fallback.current;
  }, []);

  /** Start whatever may start now (the alert lane waits out its gap). */
  const pump = useCallback(() => {
    if (stopped.current) return;
    const before = lanes.current;
    const input = inGap.current ? { ...before, queue: [] } : before;
    const next = nextStreamAlertsPlay(input);
    lanes.current = inGap.current ? { ...next.lanes, queue: before.queue } : next.lanes;
    if (next.party) setParty(next.party);
    if (next.alert) setAlert(next.alert);
  }, []);

  const later = useCallback((ms: number, fn: () => void) => {
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      if (!stopped.current) fn();
    }, ms);
    timers.current.add(timer);
  }, []);

  const onAlertDone = useCallback(
    (id: string) => {
      lanes.current = finishStreamAlert(lanes.current, id);
      setAlert((shown) => (shown?.id === id ? null : shown));
      inGap.current = true;
      later(current().general.gapMs, () => {
        inGap.current = false;
        pump();
      });
      pump();
    },
    [current, later, pump],
  );

  const onPartyDone = useCallback(
    (id: string) => {
      lanes.current = finishRaidParty(lanes.current, id);
      setParty((shown) => (shown?.id === id ? null : shown));
      pump();
    },
    [pump],
  );

  useEffect(() => {
    stopped.current = false;
    let polling = false;
    const pending = timers.current;

    const tick = async () => {
      if (polling || stopped.current) return;
      polling = true;
      try {
        const res = await fetch(`/api/stream-alerts/${apiKey}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ after: poll.current.after, version: poll.current.version }),
          cache: 'no-store',
          // A request that hangs (a half-dropped connection) gives up, so the
          // next tick tries again instead of every later poll waiting on it.
          signal: AbortSignal.timeout(POLL_TIMEOUT_MS),
        });
        // A failed poll keeps `after`, so nothing is skipped.
        if (!res.ok || stopped.current) return;
        const reply: unknown = await res.json();
        if (stopped.current) return;
        const before = poll.current.settings;
        poll.current = nextStreamAlertsPoll(poll.current, reply);
        const now = current();
        if (poll.current.settings && poll.current.settings !== before) {
          lanes.current = refreshStreamAlertsLanes(lanes.current, now);
          setSettings(poll.current.settings);
        }
        const events = streamAlertsReplyEvents(reply);
        if (events.length === 0) return;
        const { lanes: next, signals } = receiveStreamAlertEvents(
          lanes.current,
          events,
          now,
          seen.current,
        );
        lanes.current = next;
        if (signals.replaceParty) setParty(null);
        if (signals.stopParty) setStopToken((n) => n + 1);
        if (signals.skipAlert) setSkipToken((n) => n + 1);
        pump();
      } catch {
        // Offline for a moment: the next poll tries again.
      } finally {
        polling = false;
      }
    };

    const interval = setInterval(() => void tick(), STREAM_ALERTS_POLL_MS);
    void tick();
    return () => {
      stopped.current = true;
      clearInterval(interval);
      for (const timer of pending) clearTimeout(timer);
      pending.clear();
    };
  }, [apiKey, current, pump]);

  const masterVolume = settings?.general.masterVolume ?? 80;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        overflow: 'hidden',
        background: 'transparent',
        pointerEvents: 'none',
      }}
    >
      {party && (
        // One that can't be drawn counts as done, so whatever waits behind it still plays.
        <KeepPlaying key={party.id} onError={() => onPartyDone(party.id)}>
          <PlayingParty
            item={party}
            masterVolume={masterVolume}
            stopToken={stopToken}
            onDone={onPartyDone}
          />
        </KeepPlaying>
      )}
      {alert && (
        <KeepPlaying key={alert.id} onError={() => onAlertDone(alert.id)}>
          <PlayingAlert
            item={alert}
            masterVolume={masterVolume}
            skipToken={skipToken}
            onDone={onAlertDone}
          />
        </KeepPlaying>
      )}
      <Preloads settings={settings} />
    </div>
  );
}
