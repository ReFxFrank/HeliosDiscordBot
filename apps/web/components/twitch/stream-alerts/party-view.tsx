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
  isStreamAlertVideo,
  type RaidPartyItem,
  type RaidPartyPhase,
  type RaidPartyViewProps,
  type StreamAlertVars,
} from '@refx/shared';
import {
  pickPartyTrack,
  startPartyMusic,
  type PartyMusicHandle,
} from '../../../lib/stream-alert-audio';
import {
  rainAgain,
  rainDrops,
  canvasBoxStyle,
  idleAnimation,
  itemPeriodMs,
  phaseAnimation,
  raidPartyTiming,
  seeded,
  u,
} from '../../../lib/stream-alert-motion';
import { AlertText, StreamAlertStage, StreamAlertStyles, alertTextStyle } from './alert-view';
import { RaidPartyLights } from './lights';
import { Motion } from './motion-layer';
import {
  Bunting,
  DancingFrogs,
  KeepPlaying,
  STICKER,
  StickerLetters,
  StickerPortrait,
  StickerRibbon,
  partyFrogs,
  partyWearsStickers,
} from './stickers';

/**
 * The Raid Party as it shows on stream: music, pictures and GIFs (behind or
 * in front of the lights), on-screen lights and the "raiding with N viewers"
 * text with the raider's picture. The OBS overlay and the dashboard preview
 * both render this, props only.
 *
 * It times its own phases and reports each end through onPhaseEnd: intro
 * (lights and music fade in), main (durationSeconds, or until the track
 * ends with endWithTrack) and outro (music fades out, everything leaves).
 * The caller moves `phase` on; a "Stop party" just sets phase to "outro".
 *
 * Text still in its first colours is drawn as the pond's stickers, and a
 * party without pictures of its own gets flags and dancing frogs.
 */

/** A party picture, placed and moving as set. */
function PartyItem({
  item,
  phase,
  reduceMotion,
  introMs,
  outroMs,
}: {
  item: RaidPartyItem;
  phase: RaidPartyPhase;
  reduceMotion: boolean;
  introMs: number;
  outroMs: number;
}) {
  const period = itemPeriodMs(item.animation, item.speed);
  const motion = reduceMotion ? 'none' : item.animation;
  const opacity = Math.min(100, Math.max(0, item.opacity)) / 100;
  const leaving = phase === 'outro';
  const entrance = leaving
    ? `sa-out-fade ${Math.min(outroMs, 1200)}ms ease both`
    : `sa-in-zoom ${Math.min(Math.max(introMs, 400), 1200)}ms cubic-bezier(.2,.9,.3,1.2) ${item.delayMs}ms both`;
  const picture = (style?: CSSProperties) =>
    isStreamAlertVideo(item.url) ? (
      <video
        src={item.url}
        autoPlay
        loop
        muted
        playsInline
        preload="auto"
        style={{ display: 'block', width: '100%', height: 'auto', ...style }}
      />
    ) : (
      <img
        src={item.url}
        alt=""
        draggable={false}
        style={{ display: 'block', width: '100%', height: 'auto', ...style }}
      />
    );
  const widthPx = (Math.min(100, Math.max(2, item.width)) / 100) * 1920;

  if (motion === 'rain') {
    // Copies fall across the whole screen, out of step.
    const fade = leaving
      ? `sa-out-fade ${Math.min(outroMs, 1200)}ms ease both`
      : `sa-in-fade 600ms ease ${item.delayMs}ms both`;
    return (
      <Motion animation={fade} style={{ position: 'absolute', inset: 0, opacity }}>
        <Rain key={item.id} id={item.id} period={period} widthPx={widthPx} picture={picture} />
      </Motion>
    );
  }

  if (motion === 'dvd') {
    // Two nested moves with different periods bounce it round the screen.
    return (
      <Motion animation={entrance} style={{ position: 'absolute', left: 0, top: 0, opacity }}>
        <Motion
          animation={`sa-item-dvd-x ${period}ms linear ${-Math.round(seeded(item.id, 1) * period)}ms infinite alternate`}
          style={{ '--sa-dvd-x': u(1920 - widthPx) } as CSSProperties}
        >
          <Motion
            animation={`sa-item-dvd-y ${Math.round(period * 0.71)}ms linear ${-Math.round(seeded(item.id, 2) * period)}ms infinite alternate`}
            style={{ '--sa-dvd-y': u(1080 - widthPx * 0.75), width: u(widthPx) } as CSSProperties}
          >
            {picture()}
          </Motion>
        </Motion>
      </Motion>
    );
  }

  const loop =
    motion === 'none'
      ? null
      : `sa-item-${motion} ${period}ms ${motion === 'spin' || motion === 'orbit' ? 'linear' : 'ease-in-out'} ${item.delayMs}ms infinite`;
  return (
    <div style={{ ...canvasBoxStyle({ x: item.x, y: item.y, width: item.width }), opacity }}>
      <Motion animation={entrance}>
        <Motion animation={loop}>{picture()}</Motion>
      </Motion>
    </div>
  );
}

/**
 * Copies of a picture falling like rain: scattered, each at its own pace, and
 * somewhere new every time one starts over at the top.
 */
function Rain({
  id,
  period,
  widthPx,
  picture,
}: {
  id: string;
  period: number;
  widthPx: number;
  picture: () => ReactNode;
}) {
  const [drops, setDrops] = useState(() => rainDrops(id));
  /** Where the last few copies started over. */
  const recent = useRef<number[]>([]);

  const again = (index: number) => {
    const drop = drops[index];
    if (!drop) return;
    const next = rainAgain(drop, recent.current);
    recent.current = [...recent.current, next.x].slice(-3);
    setDrops((prev) => prev.map((old, i) => (i === index ? next : old)));
  };

  return drops.map((drop, i) => {
    const ms = Math.round(period * drop.pace);
    const width = widthPx * drop.size;
    return (
      <Motion
        key={i}
        animation={`sa-item-rain ${ms}ms linear ${-Math.round(drop.start * ms)}ms infinite`}
        onAnimationIteration={() => again(i)}
        style={
          {
            position: 'absolute',
            left: `${drop.x * 100}%`,
            top: 0,
            width: u(width),
            marginLeft: u(-width / 2),
            '--sa-rain-from': `${drop.from}deg`,
            '--sa-rain-to': `${drop.to}deg`,
          } as CSSProperties
        }
      >
        {picture()}
      </Motion>
    );
  });
}

/** The raider's picture in a glowing ring, or their first letter when there's none. */
function Avatar({
  url,
  name,
  ring,
  size,
  reduceMotion,
}: {
  url: string | null;
  name: string;
  ring: string;
  size: number;
  reduceMotion: boolean;
}) {
  return (
    <Motion
      animation={reduceMotion ? null : 'sa-avatar-ring 1800ms ease-in-out infinite'}
      style={
        {
          width: u(size),
          height: u(size),
          margin: `0 auto ${u(18)}`,
          borderRadius: '50%',
          overflow: 'hidden',
          display: 'grid',
          placeItems: 'center',
          background: '#18181B',
          color: '#FFFFFF',
          fontSize: u(size * 0.45),
          fontWeight: 800,
          '--sa-ring': ring,
          boxShadow: `0 0 0 ${u(6)} ${ring}, 0 0 ${u(24)} ${ring}`,
        } as CSSProperties
      }
    >
      {url ? (
        <img
          src={url}
          alt=""
          draggable={false}
          referrerPolicy="no-referrer"
          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
        />
      ) : (
        <span>{(name.trim()[0] ?? '?').toUpperCase()}</span>
      )}
    </Motion>
  );
}

export function RaidPartyView({
  party,
  raider,
  viewers,
  phase,
  playKey,
  muted = false,
  reduceMotion = false,
  preview = false,
  strobeAllowed = false,
  masterVolume = 80,
  onPhaseEnd,
}: RaidPartyViewProps) {
  const timing = raidPartyTiming(party, reduceMotion);
  const latest = useRef({ party, onPhaseEnd, muted, masterVolume, timing });
  latest.current = { party, onPhaseEnd, muted, masterVolume, timing };

  // ── Phase ends, once each per play ──
  const endedRef = useRef<string | null>(null);
  const endPhase = useCallback(
    (which: RaidPartyPhase) => {
      const mark = `${String(playKey)}:${which}`;
      if (endedRef.current === mark) return;
      endedRef.current = mark;
      latest.current.onPhaseEnd?.(which);
    },
    [playKey],
  );
  /** The track failed: "end with the track" falls back to the set seconds. */
  const [trackFailed, setTrackFailed] = useState(false);
  /** A short track can end before the main part starts; the main part then ends at once. */
  const trackEnded = useRef(false);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const mainMs =
    trackFailed && party.endWithTrack
      ? Math.max(5000, party.durationSeconds * 1000)
      : timing.mainMs;
  const ms = phase === 'intro' ? timing.introMs : phase === 'main' ? mainMs : timing.outroMs;
  useEffect(() => {
    if (phase === 'main' && trackEnded.current && latest.current.party.endWithTrack) {
      endPhase('main');
      return;
    }
    const timer = setTimeout(() => endPhase(phase), ms);
    return () => clearTimeout(timer);
  }, [phase, ms, playKey, endPhase]);

  // ── Music: starts with the party, fades out with the outro ──
  const music = useRef<PartyMusicHandle | null>(null);
  useEffect(() => {
    const { party: p, muted: m, masterVolume: volume } = latest.current;
    setTrackFailed(false);
    trackEnded.current = false;
    const picked = pickPartyTrack(p.music.tracks, p.music.pick);
    // "End with the track" plays it once through.
    const track = picked && p.endWithTrack ? { ...picked, loop: false } : picked;
    const handle = startPartyMusic(track, {
      fadeInMs: p.music.fadeInMs,
      fadeOutMs: p.music.fadeOutMs,
      masterVolume: volume,
      muted: m,
      duck: p.duckMusic,
      onEnded: () => {
        trackEnded.current = true;
        if (latest.current.party.endWithTrack && phaseRef.current === 'main') endPhase('main');
      },
      onError: () => setTrackFailed(true),
    });
    music.current = handle;
    return () => {
      handle.stop();
      if (music.current === handle) music.current = null;
    };
  }, [playKey, endPhase]);
  useEffect(() => {
    music.current?.setLevel(masterVolume, muted);
  }, [masterVolume, muted]);
  useEffect(() => {
    if (phase === 'outro') void music.current?.fadeOut(latest.current.party.music.fadeOutMs);
  }, [phase, playKey]);

  // ── Text ──
  const text = party.text;
  const vars: StreamAlertVars = { raider: raider.name, name: raider.name, viewers };
  const title = text.title.trim();
  const subtitle = text.subtitle.trim();
  const textAnimation =
    phase === 'intro'
      ? phaseAnimation(text.animation.in, 'in', text.animation.inMs, reduceMotion)
      : phase === 'outro'
        ? phaseAnimation(text.animation.out, 'out', text.animation.outMs, reduceMotion)
        : idleAnimation(text.animation.idle, reduceMotion);
  const hidden = phase === 'outro' && text.animation.out === 'none';

  // ── Look ──
  const stickers = partyWearsStickers(party);
  const dressed = stickers && party.items.length === 0;
  const frogs = partyFrogs(party, viewers);
  const portrait = Math.round(Math.min(260, Math.max(90, text.size * (stickers ? 2.6 : 2))));
  const words = stickers
    ? {
        ...text,
        color: STICKER.cream,
        highlight: '#F7D98C',
        outline: 'none' as const,
        shadow: false,
      }
    : text;
  const ribbonText = { ...words, color: STICKER.text, highlight: '#6F2F25' };

  const back = party.items.filter((item) => item.layer === 'back');
  const front = party.items.filter((item) => item.layer !== 'back');
  const itemProps = { phase, reduceMotion, introMs: timing.introMs, outroMs: timing.outroMs };

  return (
    <StreamAlertStage preview={preview}>
      <StreamAlertStyles />
      {back.map((item) => (
        <PartyItem key={`${String(playKey)}-${item.id}`} item={item} {...itemProps} />
      ))}
      <RaidPartyLights
        lights={party.lights}
        phase={phase}
        introMs={timing.introMs}
        outroMs={timing.outroMs}
        strobeAllowed={strobeAllowed}
        reduceMotion={reduceMotion}
        playKey={playKey}
        pondConfetti={stickers}
      />
      {dressed && (
        <KeepPlaying key={`dressing-${String(playKey)}`}>
          <Bunting leaving={phase === 'outro'} outMs={timing.outroMs} still={reduceMotion} />
          {frogs > 0 && (
            <DancingFrogs
              count={frogs}
              leaving={phase === 'outro'}
              outMs={timing.outroMs}
              still={reduceMotion}
            />
          )}
        </KeepPlaying>
      )}
      {front.map((item) => (
        <PartyItem key={`${String(playKey)}-${item.id}`} item={item} {...itemProps} />
      ))}
      {(title || subtitle || text.showAvatar) && (
        <div style={canvasBoxStyle(text.position)} role={preview ? undefined : 'status'}>
          <Motion
            key={`text-${String(playKey)}`}
            animation={textAnimation}
            style={{ opacity: hidden ? 0 : undefined }}
          >
            {text.showAvatar && stickers && (
              <KeepPlaying>
                <StickerPortrait url={raider.avatar} size={portrait} still={reduceMotion} />
              </KeepPlaying>
            )}
            {text.showAvatar && !stickers && (
              <Avatar
                url={raider.avatar}
                name={raider.name}
                ring={text.avatarRing}
                size={portrait}
                reduceMotion={reduceMotion}
              />
            )}
            {title && stickers && (
              <p style={{ ...alertTextStyle(words), lineHeight: 1.22 }}>
                <StickerLetters size={text.size} sizeUnit={u}>
                  <AlertText template={title} vars={vars} highlight={words.highlight} />
                </StickerLetters>
              </p>
            )}
            {subtitle && stickers && (
              <p style={{ ...alertTextStyle(ribbonText, 0.55), marginTop: title ? u(26) : 0 }}>
                <StickerRibbon>
                  <AlertText template={subtitle} vars={vars} highlight={ribbonText.highlight} />
                </StickerRibbon>
              </p>
            )}
            {title && !stickers && (
              <p style={alertTextStyle(text)}>
                <AlertText template={title} vars={vars} highlight={text.highlight} />
              </p>
            )}
            {subtitle && !stickers && (
              <p style={{ ...alertTextStyle(text, 0.55), marginTop: title ? u(12) : 0 }}>
                <AlertText template={subtitle} vars={vars} highlight={text.highlight} />
              </p>
            )}
          </Motion>
        </div>
      )}
    </StreamAlertStage>
  );
}

/**
 * Plays a party through intro, main and outro, then `onDone`. A new
 * `playKey` starts it again; `stop()` jumps to the outro ("Stop party").
 */
export function useRaidPartyCycle(
  playKey: string | number | undefined,
  onDone?: () => void,
): {
  phase: RaidPartyPhase;
  onPhaseEnd: (phase: RaidPartyPhase) => void;
  stop: () => void;
} {
  const [state, setState] = useState<{ key: typeof playKey; phase: RaidPartyPhase }>({
    key: playKey,
    phase: 'intro',
  });
  if (state.key !== playKey) setState({ key: playKey, phase: 'intro' });
  const phase = state.key === playKey ? state.phase : 'intro';
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  const onPhaseEnd = useCallback(
    (ended: RaidPartyPhase) => {
      if (ended === 'outro') {
        doneRef.current?.();
        return;
      }
      const next: RaidPartyPhase = ended === 'intro' ? 'main' : 'outro';
      setState((s) => (s.key === playKey && s.phase === ended ? { key: playKey, phase: next } : s));
    },
    [playKey],
  );
  const stop = useCallback(() => {
    setState((s) =>
      s.key === playKey && s.phase !== 'outro' ? { key: playKey, phase: 'outro' } : s,
    );
  }, [playKey]);

  return { phase, onPhaseEnd, stop };
}
