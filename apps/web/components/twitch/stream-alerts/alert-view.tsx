'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type AnimationEvent,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  STREAM_ALERTS_SOURCE_SIZE,
  isStreamAlertVideo,
  renderStreamAlertTemplate,
  type StreamAlertDesign,
  type StreamAlertPhase,
  type StreamAlertVars,
  type StreamAlertViewProps,
} from '@refx/shared';
import {
  holdStreamAlertDuck,
  playStreamAlertSound,
  type StreamAlertSoundHandle,
} from '../../../lib/stream-alert-audio';
import {
  streamAlertFontFamily,
  streamAlertFontScale,
  streamAlertFontWeight,
} from '../../../lib/stream-alert-fonts';
import {
  STREAM_ALERT_KEYFRAMES,
  backdropStyle,
  canvasBoxStyle,
  idleAnimation,
  phaseAnimation,
  phaseMs,
  seeded,
  streamAlertTiming,
  textShadow,
  u,
} from '../../../lib/stream-alert-motion';
import { ConfettiCanvas } from './confetti-canvas';
import { ForceMotion, Motion } from './motion-layer';
import {
  KeepPlaying,
  POND_CONFETTI,
  STICKER_KEYFRAMES,
  StickerTopper,
  occasionOf,
  stickerCardStyle,
  stickerText,
  stillAsMade,
  wearsStickers,
} from './stickers';

/**
 * One Stream Alert as it shows on stream. The OBS overlay, the dashboard's
 * designer preview and the dev preview all render this same component, so
 * what the streamer sees while editing is what plays. Props only: it never
 * fetches anything. Text is rendered by renderStreamAlertTemplate in one
 * pass and escaped by React, so viewer names can't become markup or expand
 * other variables.
 *
 * An alert that still has the colours it was made with wears the pond's day
 * stickers (stickers.tsx). One with its own colours or picture never does.
 */

export { Motion };

const { width: CANVAS_W, height: CANVAS_H } = STREAM_ALERTS_SOURCE_SIZE;

/** The keyframes every alert, party and light layer uses (render once per page; repeats are harmless). */
export function StreamAlertStyles() {
  return <style>{STREAM_ALERT_KEYFRAMES + STICKER_KEYFRAMES}</style>;
}

/**
 * The 1920 × 1080 canvas alerts and parties are laid out on. `--u` is one
 * 1080p pixel: in OBS it fits the browser source (any 16:9 size matches);
 * in a preview it fits the parent box, which needs a size of its own (for
 * example `aspect-ratio: 16 / 9`). `animation` moves the whole canvas (the
 * "Shake screen" extra).
 */
export function StreamAlertStage({
  preview = false,
  children,
  animation,
}: {
  preview?: boolean;
  children: ReactNode;
  animation?: string | null;
}) {
  const unit = preview
    ? `min(calc(100cqw / ${CANVAS_W}), calc(100cqh / ${CANVAS_H}))`
    : `min(calc(100vw / ${CANVAS_W}), calc(100vh / ${CANVAS_H}))`;
  return (
    <ForceMotion.Provider value={!preview}>
      <div
        aria-hidden={preview || undefined}
        style={{
          position: 'absolute',
          inset: 0,
          overflow: 'hidden',
          pointerEvents: 'none',
          ...(preview ? { containerType: 'size' } : {}),
        }}
      >
        <div
          style={
            {
              '--u': unit,
              position: 'absolute',
              left: '50%',
              top: '50%',
              width: `calc(var(--u) * ${CANVAS_W})`,
              height: `calc(var(--u) * ${CANVAS_H})`,
              transform: 'translate(-50%, -50%)',
            } as CSSProperties
          }
        >
          <Motion animation={animation} style={{ position: 'absolute', inset: 0 }}>
            {children}
          </Motion>
        </div>
      </div>
    </ForceMotion.Provider>
  );
}

/** Text with its variables filled in; the values in the highlight colour. */
export function AlertText({
  template,
  vars,
  highlight,
}: {
  template: string;
  vars: StreamAlertVars;
  highlight: string;
}) {
  const segments = renderStreamAlertTemplate(template, vars);
  return (
    <>
      {segments.map((segment, index) =>
        segment.highlight ? (
          <span key={index} style={{ color: highlight }}>
            {segment.text}
          </span>
        ) : (
          <span key={index}>{segment.text}</span>
        ),
      )}
    </>
  );
}

type TextStyle = Pick<
  StreamAlertDesign['text'],
  | 'font'
  | 'size'
  | 'color'
  | 'weight'
  | 'outline'
  | 'outlineColor'
  | 'shadow'
  | 'align'
  | 'uppercase'
>;

/** The CSS for alert or party text at `scale` × its size (the message line is smaller). */
export function alertTextStyle(text: TextStyle, scale = 1): CSSProperties {
  const size = text.size * scale * streamAlertFontScale(text.font);
  return {
    fontFamily: streamAlertFontFamily(text.font),
    fontSize: u(size),
    fontWeight: streamAlertFontWeight(text.font, text.weight),
    lineHeight: text.font === 'press-start-2p' ? 1.35 : 1.12,
    color: text.color,
    textAlign: text.align,
    textTransform: text.uppercase ? 'uppercase' : undefined,
    textShadow: textShadow(text.outline, text.outlineColor, text.shadow),
    overflowWrap: 'anywhere',
    whiteSpace: 'pre-wrap',
    margin: 0,
  };
}

/** Sparkles around an alert (its "Sparkles" extra): fixed spots per alert, twinkling out of step. */
function Sparkles({ colors, seed }: { colors: readonly string[]; seed: string }) {
  const stars = Array.from({ length: 14 }, (_, i) => {
    const angle = seeded(seed, i) * Math.PI * 2;
    const reach = 0.52 + seeded(seed, i + 40) * 0.2;
    return {
      left: 50 + Math.cos(angle) * reach * 100,
      top: 50 + Math.sin(angle) * reach * 100,
      size: 14 + seeded(seed, i + 80) * 22,
      delay: Math.round(seeded(seed, i + 120) * 1600),
      color: colors[i % colors.length] ?? '#FFFFFF',
    };
  });
  return (
    <>
      {stars.map((star, i) => (
        <Motion
          key={i}
          animation={`sa-sparkle 1600ms ease-in-out ${star.delay}ms infinite both`}
          style={{
            position: 'absolute',
            left: `${star.left}%`,
            top: `${star.top}%`,
            width: u(star.size),
            height: u(star.size),
            marginLeft: u(-star.size / 2),
            marginTop: u(-star.size / 2),
            background: star.color,
            clipPath:
              'polygon(50% 0, 62% 38%, 100% 50%, 62% 62%, 50% 100%, 38% 62%, 0 50%, 38% 38%)',
          }}
        />
      ))}
    </>
  );
}

/** The alert's picture or video (a video can play its own sound in OBS). */
function AlertMedia({
  url,
  loop,
  sound,
  volume,
  onEnded,
}: {
  url: string;
  loop: boolean;
  sound: boolean;
  volume: number;
  onEnded: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const video = videoRef.current;
    if (video) video.volume = Math.min(1, Math.max(0, volume));
  }, [volume]);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    // A browser that blocks autoplay with sound (the dashboard before a click)
    // gets the video muted rather than not at all; OBS never blocks it.
    void video.play().catch(() => {
      video.muted = true;
      void video.play().catch(onEnded);
    });
    // Only on a new file; the element is remounted on every replay.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);
  // A video with its own sound ducks the party music like an alert sound
  // does: held while it plays out loud, let go exactly once.
  const releaseDuck = useRef<(() => void) | null>(null);
  const letGo = useCallback(() => {
    releaseDuck.current?.();
    releaseDuck.current = null;
  }, []);
  useEffect(() => letGo, [letGo]);
  const onPlaying = () => {
    const video = videoRef.current;
    if (!video || video.muted || video.volume === 0 || releaseDuck.current) return;
    releaseDuck.current = holdStreamAlertDuck();
  };
  const style: CSSProperties = { display: 'block', width: '100%', height: 'auto' };
  if (isStreamAlertVideo(url)) {
    return (
      <video
        ref={videoRef}
        src={url}
        autoPlay
        playsInline
        preload="auto"
        muted={!sound}
        loop={loop}
        onPlaying={onPlaying}
        onPause={letGo}
        onEnded={() => {
          letGo();
          onEnded();
        }}
        onError={() => {
          letGo();
          onEnded();
        }}
        style={style}
      />
    );
  }
  return <img src={url} alt="" draggable={false} style={style} onError={onEnded} />;
}

export function StreamAlertView({
  design,
  vars,
  phase,
  playKey,
  muted = false,
  reduceMotion = false,
  preview = false,
  masterVolume = 80,
  onMediaEnd,
  onPhaseEnd,
}: StreamAlertViewProps) {
  // Latest props for callbacks and effects that shouldn't restart on every edit.
  const latest = useRef({ design, phase, muted, masterVolume, onMediaEnd, onPhaseEnd });
  latest.current = { design, phase, muted, masterVolume, onMediaEnd, onPhaseEnd };

  // ── Phase ends: on animationend, or by timer when there's no animation ──
  const endedRef = useRef<string | null>(null);
  const endPhase = useCallback(
    (which: StreamAlertPhase) => {
      const mark = `${String(playKey)}:${which}`;
      if (endedRef.current === mark) return;
      endedRef.current = mark;
      latest.current.onPhaseEnd?.(which);
    },
    [playKey],
  );
  const animation = design.animation;
  const inMs = phaseMs(animation.in, 'in', animation.inMs, reduceMotion);
  const outMs = phaseMs(animation.out, 'out', animation.outMs, reduceMotion);
  useEffect(() => {
    if (phase === 'shown') return;
    const ms = phase === 'in' ? inMs : outMs;
    // A fallback in case animationend never comes (hidden tab, "none").
    const timer = setTimeout(() => endPhase(phase), ms + (ms > 0 ? 150 : 0));
    return () => clearTimeout(timer);
  }, [phase, playKey, inMs, outMs, endPhase]);

  const onAnimationEnd = (event: AnimationEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    if (phase === 'in' && event.animationName.startsWith('sa-in-')) endPhase('in');
    if (phase === 'out' && event.animationName.startsWith('sa-out-')) endPhase('out');
  };

  // ── Media end: the sound and a non-looping video both done ──
  const waits = useRef({ sound: false, video: false, fired: false });
  const checkMediaEnd = useCallback(() => {
    const w = waits.current;
    if (w.fired || w.sound || w.video) return;
    w.fired = true;
    latest.current.onMediaEnd?.();
  }, []);
  const onVideoEnded = useCallback(() => {
    waits.current.video = false;
    checkMediaEnd();
  }, [checkMediaEnd]);

  const soundUrl = design.sound.url;
  const mediaUrl = design.media.url;
  const videoWaits = isStreamAlertVideo(mediaUrl) && !design.media.loop;
  useEffect(() => {
    const current = latest.current;
    const entering = current.phase === 'in';
    waits.current = {
      // A still preview (not entering) plays no sound, so it has none to wait for.
      sound: entering && Boolean(soundUrl),
      video: videoWaits,
      fired: false,
    };
    let handle: StreamAlertSoundHandle | null = null;
    // Sound starts with the entrance, after its delay.
    if (entering) {
      handle = playStreamAlertSound(current.design.sound, {
        masterVolume: current.masterVolume,
        muted: current.muted,
        onEnded: () => {
          waits.current.sound = false;
          checkMediaEnd();
        },
      });
    }
    // Nothing to wait for: say so straight away (the cycle then uses the set seconds).
    const soon = setTimeout(checkMediaEnd, 0);
    return () => {
      clearTimeout(soon);
      handle?.stop();
    };
    // Only a replay (or a different file) restarts the sound.
  }, [playKey, soundUrl, videoWaits, checkMediaEnd]);

  // ── Layout ──
  const layout = design.layout;
  const showMedia = Boolean(mediaUrl) && layout !== 'text-only';
  const title = design.text.title.trim();
  const message = design.text.message.trim();
  const showText = layout !== 'image-only' && Boolean(title || message);
  const scale = Math.min(200, Math.max(10, design.media.scale));
  const stickers = showText && wearsStickers(design);
  const occasion = occasionOf(vars);
  const text = stickers ? stickerText(design.text, occasion) : design.text;
  const backdrop: CSSProperties = stickers
    ? stickerCardStyle(design.backdrop.radius)
    : showText || showMedia
      ? backdropStyle(design.backdrop)
      : {};
  const side = layout === 'side-image-left' || layout === 'side-image-right';
  // Without a picture there's nothing to lie over: the card has to grow with its words.
  const over = layout === 'text-over-image' && !stickers;

  const effect = design.extras.effect;
  const effectColors =
    design.extras.effectColors.length > 0
      ? design.extras.effectColors
      : stickers
        ? POND_CONFETTI
        : [design.text.highlight, design.backdrop.color, '#FFFFFF'];

  // Someone sits on the card, if there's room for them above it.
  const frogSize = Math.min(190, Math.max(84, design.text.size * 2.5));
  const cardHalf =
    50 + design.text.size * ((title ? 0.6 : 0) + (message ? 0.4 : 0)) * (stickers ? 1 : 0);
  const roomAbove = (design.position.y / 100) * CANVAS_H - cardHalf;
  const topper = stickers && roomAbove > frogSize * 0.95;
  const landsAt = Math.round(inMs * 0.55);

  const mediaNode =
    showMedia && mediaUrl ? (
      <div
        key={`media-${String(playKey)}`}
        style={
          side
            ? { flex: `0 0 ${Math.round(0.4 * scale)}%`, minWidth: 0 }
            : { width: `${scale}%`, maxWidth: over ? undefined : 'none', margin: '0 auto' }
        }
      >
        <AlertMedia
          url={mediaUrl}
          loop={design.media.loop}
          sound={!muted && design.media.videoSound}
          volume={masterVolume / 100}
          onEnded={onVideoEnded}
        />
      </div>
    ) : null;

  const textNode = showText ? (
    <div
      style={
        over
          ? {
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              padding: u(24),
            }
          : { flex: side ? '1 1 0' : undefined, minWidth: 0 }
      }
    >
      {title && (
        <p style={alertTextStyle(text)}>
          <AlertText template={title} vars={vars} highlight={text.highlight} />
        </p>
      )}
      {message && (
        <p
          style={{
            ...alertTextStyle(text, 0.6),
            // On the card the second line is quieter than the first.
            ...(stickers && text.weight === 800
              ? { fontWeight: streamAlertFontWeight(text.font, 600) }
              : {}),
            marginTop: title ? u(10) : 0,
          }}
        >
          <AlertText template={message} vars={vars} highlight={text.highlight} />
        </p>
      )}
    </div>
  ) : null;

  const phaseCss =
    phase === 'shown'
      ? undefined
      : (phaseAnimation(
          phase === 'in' ? animation.in : animation.out,
          phase,
          phase === 'in' ? animation.inMs : animation.outMs,
          reduceMotion,
        ) ?? undefined);
  const idleCss = phase === 'shown' ? idleAnimation(animation.idle, reduceMotion) : null;
  const glowCss =
    effect === 'glow' && !reduceMotion ? 'sa-glow 1800ms ease-in-out infinite' : undefined;
  const shake = effect === 'shake-screen' && phase === 'in' && !reduceMotion;

  return (
    <StreamAlertStage
      preview={preview}
      animation={shake ? 'sa-shake-screen 600ms ease-in-out both' : null}
    >
      <StreamAlertStyles />
      {effect === 'confetti' && !reduceMotion && phase !== 'out' && (
        <ConfettiCanvas
          colors={effectColors}
          particles={160}
          mode="burst"
          playKey={playKey}
          shapes={stickers ? 'pond' : 'paper'}
        />
      )}
      {/* A few leaves as the frog lands, only while the alert is still as it was made. */}
      {topper && stillAsMade(design) && !reduceMotion && phase !== 'out' && (
        <KeepPlaying>
          <ConfettiCanvas
            colors={POND_CONFETTI}
            particles={10}
            mode="burst"
            playKey={playKey}
            shapes="pond"
            origin={{ x: design.position.x / 100, y: roomAbove / CANVAS_H }}
            delayMs={landsAt + 640}
          />
        </KeepPlaying>
      )}
      <div style={canvasBoxStyle(design.position)}>
        <Motion
          key={`play-${String(playKey)}`}
          onAnimationEnd={onAnimationEnd}
          animation={phaseCss}
          style={{ opacity: phase === 'out' && !phaseCss ? 0 : undefined }}
        >
          <Motion
            animation={[idleCss, glowCss].filter(Boolean).join(', ') || null}
            style={{ position: 'relative', '--sa-glow': effectColors[0] } as CSSProperties}
          >
            <div
              role={preview ? undefined : 'status'}
              style={{
                position: 'relative',
                display: 'flex',
                flexDirection:
                  layout === 'stack-image-bottom'
                    ? 'column-reverse'
                    : layout === 'side-image-left'
                      ? 'row'
                      : layout === 'side-image-right'
                        ? 'row-reverse'
                        : 'column',
                alignItems: side ? 'center' : 'stretch',
                gap: showText && showMedia && !over ? u(18) : 0,
                boxSizing: 'border-box',
                overflow: over ? 'hidden' : undefined,
                ...backdrop,
              }}
            >
              {mediaNode}
              {textNode}
            </div>
            {topper && (
              <KeepPlaying>
                <StickerTopper
                  occasion={occasion}
                  vars={vars}
                  size={frogSize}
                  delay={landsAt}
                  align={design.text.align}
                  still={reduceMotion}
                />
              </KeepPlaying>
            )}
            {effect === 'sparkles' && !reduceMotion && (
              <Sparkles colors={effectColors} seed={String(playKey ?? 'alert')} />
            )}
          </Motion>
        </Motion>
      </div>
    </StreamAlertStage>
  );
}

/**
 * Plays one alert through its phases: in, shown (for its seconds, or until
 * its media ends in "media" mode), out, then `onDone`. Used by the overlay
 * player and the dashboard's ▶ Replay. A new `playKey` starts it again;
 * `skip()` sends it out at once.
 */
export function useStreamAlertCycle(
  design: StreamAlertDesign,
  playKey: string | number | undefined,
  onDone?: () => void,
): {
  phase: StreamAlertPhase;
  onPhaseEnd: (phase: StreamAlertPhase) => void;
  onMediaEnd: () => void;
  skip: () => void;
} {
  const [state, setState] = useState<{ key: typeof playKey; phase: StreamAlertPhase }>({
    key: playKey,
    phase: 'in',
  });
  // A new play starts from the entrance (set during render so the old phase never shows).
  if (state.key !== playKey) setState({ key: playKey, phase: 'in' });
  const phase = state.key === playKey ? state.phase : 'in';

  const timing = useRef(streamAlertTiming(design));
  timing.current = streamAlertTiming(design);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const shownAt = useRef(0);
  const mediaEnded = useRef(false);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

  const clearTimers = () => {
    for (const timer of timers.current) clearTimeout(timer);
    timers.current.clear();
  };
  const later = (ms: number, fn: () => void) => {
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      fn();
    }, ms);
    timers.current.add(timer);
  };

  const goOut = useCallback(() => {
    clearTimers();
    setState((s) => (s.key === playKey && s.phase !== 'out' ? { key: playKey, phase: 'out' } : s));
  }, [playKey]);

  useEffect(() => {
    mediaEnded.current = false;
    shownAt.current = 0;
    const pending = timers.current;
    return () => {
      for (const timer of pending) clearTimeout(timer);
      pending.clear();
    };
  }, [playKey]);

  const onPhaseEnd = useCallback(
    (ended: StreamAlertPhase) => {
      if (ended === 'in') {
        setState((s) =>
          s.key === playKey && s.phase === 'in' ? { key: playKey, phase: 'shown' } : s,
        );
        shownAt.current = Date.now();
        const t = timing.current;
        if (!t.waitForMedia) {
          later(t.shownMs, goOut);
        } else if (mediaEnded.current) {
          later(t.minShownMs, goOut);
        } else {
          later(t.maxShownMs, goOut);
        }
      } else if (ended === 'out') {
        clearTimers();
        doneRef.current?.();
      }
    },
    [playKey, goOut],
  );

  const onMediaEnd = useCallback(() => {
    mediaEnded.current = true;
    const t = timing.current;
    if (!t.waitForMedia || shownAt.current === 0) return;
    // Up for at least the minimum, then out.
    const left = Math.max(0, t.minShownMs - (Date.now() - shownAt.current));
    clearTimers();
    later(left, goOut);
  }, [goOut]);

  return { phase, onPhaseEnd, onMediaEnd, skip: goOut };
}
