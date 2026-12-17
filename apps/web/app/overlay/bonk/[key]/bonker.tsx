'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  DECK_OBS_RESULTS_MAX,
  DECK_PRESS_ID,
  TWITCH_BONK_BIT_TIERS,
  TWITCH_BONK_MAX_COUNT,
  TWITCH_BONK_MAX_SOUNDS,
  bonkGemTier,
  bonkSoundPath,
  deckObsForReport,
  emptyDeckObsStatus,
  isBonkSoundRef,
  readDeckObsCommand,
  readDeckObsHash,
  readDeckStreamlabsHash,
  deckAppName,
  type DeckApp,
  type DeckObsCommand,
  type DeckObsResult,
  type DeckObsState,
  type DeckObsStatus,
  type TwitchBonkCalibrationStep,
  type TwitchBonkSoundRef,
  type TwitchBonkVtsState,
} from '@refx/shared';
import {
  aimTarget,
  bodyGone,
  bonkInstanceId,
  bounceOff,
  bounceOpacity,
  downwardness,
  flinchValues,
  flinchWeight,
  parseKeptCalibrationPose,
  pathDirection,
  pathPoint,
  planThrow,
  poseLooksCalibrating,
  stepBody,
  type AimTarget,
  type BonkBody,
  type FlinchHit,
  type KeptCalibrationPose,
  type ModelPose,
  type Point,
  type ScreenSize,
  type ThrowPlan,
} from '../../../../lib/bonk-aim';
import {
  BonkHotkeyRunner,
  bonkHotkeyModelStep,
  bonkHotkeysForReport,
  bonkTimedStorageKey,
  planBonkHotkey,
  readBonkHotkeyEvent,
  type BonkTimedStorage,
} from '../../../../lib/bonk-hotkeys';
import { playBonkHit, preloadBonkSounds } from '../../../../lib/bonk-sounds';
import { VtsClient, VtsError } from '../../../../lib/bonk-vts';
import { ObsClient, type ObsClientOptions } from '../../../../lib/obs-ws';
import { StreamlabsClient, type StreamlabsClientOptions } from '../../../../lib/streamlabs-ws';
import type {
  BonkCalibrationData,
  BonkDeckClaimResponse,
  BonkDeliveredEvent,
  BonkDeliveredThrow,
  BonkOverlayItem,
  BonkOverlayReport,
  BonkOverlaySettings,
  BonkOverlaySound,
  BonkPollResponse,
} from '../../../../lib/twitch-bonk-types';

/**
 * The Bonk overlay: an OBS browser source laid over the VTube Studio capture.
 * It polls the dashboard for bonk events, throws the items at the model's head
 * and makes the model flinch through VTube Studio's API on this PC. It also
 * runs calibration when the dashboard asks. Nothing shows on screen but the
 * throws themselves and, while calibrating, the guide (plus a status chip with
 * ?debug=1).
 *
 * With an OBS part in its link (#obs=<password>, see readDeckObsHash) it also
 * carries out the Frog Deck's OBS buttons through OBS's WebSocket server and
 * reports what OBS looks like (scenes, mutes, live) in its heartbeat. With a
 * Streamlabs part instead (#slobs=<API token>, see readDeckStreamlabsHash) it
 * does the same through Streamlabs Desktop's Remote Control API. The fragment
 * never reaches the server, so neither does the password or the token.
 *
 * Plain React and the lib modules only (no Next imports), so it can also run
 * in a standalone preview.
 */

const POLL_MS = 1_000;
const POST_TIMEOUT_MS = 8_000;
/**
 * Before claiming a Frog Deck press, a copy that isn't the heartbeat's holder
 * waits this long, and one without OBS (or Streamlabs) connected longer, so
 * the copy whose answer the deck reads (and that can reach the app) gets it
 * first.
 */
const DECK_CLAIM_WAIT_MS = { other: 1_200, unconnected: 2_500 } as const;
/** Items of a "single" bonk leave this far apart, so they read as one volley. */
const VOLLEY_GAP_MS = 45;
/** Most items waiting their turn; more are dropped. */
const MAX_QUEUED = 300;
/** Raids wait this long for the raider's emotes before throwing what has loaded. */
const RAID_IMAGE_WAIT_MS = 2_500;
/** Flinch updates per second (VTube Studio drops injected values after a second). */
const FLINCH_HZ = 30;
const CALIBRATION_TIMEOUT_MS = 5 * 60_000;
/** A finished calibration stays "done" on the dashboard this long. */
const DONE_SHOWN_MS = 30_000;
/** Used when nothing else can be thrown. */
const FALLBACK_IMAGE = '/bonk/hammer.svg';
const GEM_SCALE: Record<number, number> = { 1: 0.7, 100: 0.8, 1000: 0.92, 5000: 1.02, 10000: 1.15 };
/** Where the model was before calibration moved it, until it's been put back. */
const KEPT_POSE_KEY = 'refx-bonk:calibration-pose';
/** How often the overlay reads the model's hotkey list again. */
const HOTKEYS_REREAD_MS = 60_000;
/** A model put back with a 0.5 s move has finished moving by then. */
const RESTORE_SETTLE_MS = 600;

function readKeptPose(): KeptCalibrationPose | null {
  try {
    return parseKeptCalibrationPose(window.localStorage.getItem(KEPT_POSE_KEY));
  } catch {
    return null;
  }
}

function writeKeptPose(kept: KeptCalibrationPose | null): void {
  try {
    if (kept) window.localStorage.setItem(KEPT_POSE_KEY, JSON.stringify(kept));
    else window.localStorage.removeItem(KEPT_POSE_KEY);
  } catch {
    // Storage is off: the pose is only kept in memory.
  }
}

/**
 * Where the model actions keep their timed expressions (Hair off…) until
 * they've been switched back off, one key per overlay link, so a reload or
 * OBS restarting still puts the hair back.
 */
function timedExpressionStorage(overlayUrl: string): BonkTimedStorage {
  const key = bonkTimedStorageKey(overlayUrl);
  return {
    read: () => {
      try {
        return window.localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    write: (value) => {
      try {
        if (value === null) window.localStorage.removeItem(key);
        else window.localStorage.setItem(key, value);
      } catch {
        // Storage is off: they're only kept in memory.
      }
    },
  };
}

export interface BonkerProps {
  /** The overlay link's key. */
  apiKey: string;
  /** Show a status chip and the aim point. */
  debug?: boolean;
  /** Overrides where the overlay API lives (for a preview harness). */
  apiUrl?: string;
}

interface Shot {
  url: string;
  /** Resolved at the hit ("default" and "random" included), so a sound that loads mid-barrage is used. */
  sound: TwitchBonkSoundRef;
  scale: number;
  /** Extra pitch for a built-in sound (bit gems ring higher). */
  synthPitch?: number;
}

interface Stream {
  shots: Shot[];
  gapMs: number;
  nextAt: number;
}

interface Flyer {
  el: HTMLImageElement;
  shot: Shot;
  plan: ThrowPlan;
  sizePx: number;
  born: number;
  /** Set at the hit. */
  body: BonkBody | null;
  hitAt: number;
  done: boolean;
}

interface Calibration {
  step: TwitchBonkCalibrationStep;
  message: string | null;
  modelId: string | null;
  modelName: string | null;
  /**
   * Where the model (`modelId`) was before calibration moved it, until it's
   * been put back. Also kept in storage, so a reload can still put it back.
   */
  saved: ModelPose | null;
  min: Point | null;
  /** Goes up every time a calibration step from the dashboard has been handled. */
  rev: number;
}

export interface BonkView {
  calibration: {
    step: TwitchBonkCalibrationStep;
    message: string | null;
    modelName: string | null;
  };
  /** Only kept up to date with debug on. */
  debug: {
    vts: TwitchBonkVtsState;
    port: number;
    model: string | null;
    calibrated: boolean;
    on: boolean | null;
    settings: string | null;
    queued: number;
    flying: number;
    lastEvent: string | null;
    problem: string | null;
    aim: (Point & { calibrated: boolean }) | null;
    /** The loaded model's hotkey count (null until read). */
    hotkeys: number | null;
    /** What the last model action did (or why it was skipped). */
    hotkeyNote: string | null;
    /** OBS (or Streamlabs) for the Frog Deck. */
    obs: DeckObsState;
    /** Which app that is; null without either part in the link. */
    deckApp: DeckApp | null;
    obsScene: string | null;
    /** What the last Frog Deck press did. */
    deckNote: string | null;
  };
}

const INITIAL_VIEW: BonkView = {
  calibration: { step: 'idle', message: null, modelName: null },
  debug: {
    vts: 'connecting',
    port: 8001,
    model: null,
    calibrated: false,
    on: null,
    settings: null,
    queued: 0,
    flying: 0,
    lastEvent: null,
    problem: null,
    aim: null,
    hotkeys: null,
    hotkeyNote: null,
    obs: 'off',
    deckApp: null,
    obsScene: null,
    deckNote: null,
  },
};

// ── Settings from the API, read defensively ─────────────────────────────────

const numberIn = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.min(Math.max(value, min), max)
    : fallback;

/** Same-origin paths and https images only (the page's security policy limits the hosts). */
const isImageUrl = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length < 1000 &&
  (/^\/(?!\/)/.test(value) || /^https:\/\//.test(value));

function isCalibration(value: unknown): value is BonkCalibrationData {
  if (!value || typeof value !== 'object') return false;
  const { min, max } = value as Partial<BonkCalibrationData>;
  const ok = (p: unknown) =>
    !!p &&
    typeof p === 'object' &&
    Number.isFinite((p as Point).x) &&
    Number.isFinite((p as Point).y);
  return ok(min) && ok(max);
}

export function readBonkSettings(raw: unknown): BonkOverlaySettings | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Partial<BonkOverlaySettings>;
  if (typeof s.version !== 'string' || !Array.isArray(s.items)) return null;
  const items: BonkOverlayItem[] = [];
  for (const item of s.items) {
    if (!item || typeof item !== 'object' || !isImageUrl(item.url)) continue;
    items.push({
      id: String(item.id ?? ''),
      name: String(item.name ?? ''),
      url: item.url,
      weight: numberIn(item.weight, 0, 10, 1),
      scale: numberIn(item.scale, 0.25, 4, 1),
      sound: isBonkSoundRef(item.sound) ? item.sound : 'bonk',
    });
  }
  const sounds: BonkOverlaySound[] = [];
  for (const sound of Array.isArray(s.sounds) ? s.sounds : []) {
    if (sounds.length >= TWITCH_BONK_MAX_SOUNDS) break;
    if (!sound || typeof sound !== 'object' || typeof sound.id !== 'string') continue;
    // Same-origin uploads only (the page's security policy blocks anything else).
    const url = typeof sound.url === 'string' ? bonkSoundPath(sound.url) : null;
    if (!url || sounds.some((known) => known.id === sound.id)) continue;
    sounds.push({ id: sound.id, url, volume: numberIn(sound.volume, 0, 100, 100) });
  }
  const rawDefault: unknown = s.defaultSound;
  const defaultSound = isBonkSoundRef(rawDefault) && rawDefault !== 'default' ? rawDefault : 'bonk';
  const emotes =
    s.emotes && typeof s.emotes === 'object' && Array.isArray(s.emotes.urls)
      ? {
          urls: s.emotes.urls.filter(isImageUrl).slice(0, 100),
          weight: numberIn(s.emotes.weight, 0, 10, 3),
        }
      : null;
  const calibrations: Record<string, BonkCalibrationData> = {};
  if (s.calibrations && typeof s.calibrations === 'object') {
    for (const [id, data] of Object.entries(s.calibrations)) {
      if (isCalibration(data)) calibrations[id] = data;
    }
  }
  const side = s.side === 'left' || s.side === 'right' ? s.side : 'both';
  return {
    version: s.version,
    on: s.on === true,
    vtsPort: Math.round(numberIn(s.vtsPort, 1, 65535, 8001)),
    volume: numberIn(s.volume, 0, 100, 60),
    itemSize: numberIn(s.itemSize, 10, 600, 110),
    throwMs: numberIn(s.throwMs, 100, 5000, 650),
    arc: numberIn(s.arc, 0, 100, 35),
    side,
    barrageGapMs: numberIn(s.barrageGapMs, 20, 5000, 120),
    maxOnScreen: Math.round(numberIn(s.maxOnScreen, 1, 200, 30)),
    flinch: numberIn(s.flinch, 0, 100, 60),
    recoverMs: numberIn(s.recoverMs, 50, 10_000, 1200),
    closeEyes: s.closeEyes !== false,
    aim: {
      x: numberIn(s.aim?.x, 0, 100, 0.5),
      y: numberIn(s.aim?.y, 0, 100, 0.35),
    },
    items,
    sounds,
    defaultSound,
    varyPitch: s.varyPitch !== false,
    emotes,
    calibrations,
  };
}

/** A sound event's sound and volume, read defensively; null when it can't be played. */
export function readBonkSoundEvent(
  event: unknown,
): { sound: TwitchBonkSoundRef; volume: number } | null {
  if (!event || typeof event !== 'object') return null;
  const { sound, volume } = event as { sound?: unknown; volume?: unknown };
  if (!isBonkSoundRef(sound) || sound === 'none') return null;
  const level = numberIn(volume, 0, 100, 80);
  return level > 0 ? { sound, volume: level } : null;
}

/** One line for the debug chip's "Last event". */
export function describeBonkEvent(event: BonkDeliveredEvent): string {
  const head = `#${event.seq} ${event.type}`;
  switch (event.type) {
    case 'bonk':
      return `${head} ${event.kind}×${event.count} (${event.source})`;
    case 'calibrate':
      return `${head} ${event.step}`;
    case 'sound':
      return `${head} ${String(event.sound)} at ${String(event.volume)}% (${String(event.source)}${event.by ? `, ${String(event.by).slice(0, 40)}` : ''})`;
    case 'hotkey': {
      const request = readBonkHotkeyEvent(event);
      if (!request) return `${head} (unreadable)`;
      const how = request.expression
        ? request.expression.mode === 'timed'
          ? `expression for ${request.expression.seconds}s`
          : `expression ${request.expression.mode}`
        : request.kind;
      return `${head} “${request.hotkey.name || request.hotkey.id}” ${how} (${request.source}${request.by ? `, ${request.by}` : ''})`;
    }
    case 'model-reset':
      return `${head}${event.by ? ` (${String(event.by).slice(0, 40)})` : ''}`;
    case 'deck': {
      const command = readDeckObsCommand(event.obs);
      return `${head} ${command ? command.type : '(unreadable)'}${event.by ? ` (${String(event.by).slice(0, 40)})` : ''}`;
    }
    default:
      return head;
  }
}

// ── Images ──────────────────────────────────────────────────────────────────

type ImageState = 'loading' | 'ok' | 'failed';

/** Loads each image once and remembers whether it worked. */
class ImageCache {
  private readonly states = new Map<string, ImageState>();
  private readonly waits = new Map<string, Promise<boolean>>();
  /** Kept so the browser doesn't drop them before they're thrown. */
  private readonly held = new Map<string, HTMLImageElement>();

  state(url: string): ImageState | undefined {
    return this.states.get(url);
  }

  usable(url: string): boolean {
    return this.states.get(url) !== 'failed';
  }

  load(url: string): Promise<boolean> {
    const known = this.waits.get(url);
    if (known) return known;
    this.states.set(url, 'loading');
    const wait = new Promise<boolean>((resolve) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        this.states.set(url, 'ok');
        resolve(true);
      };
      img.onerror = () => {
        this.states.set(url, 'failed');
        this.held.delete(url);
        resolve(false);
      };
      img.src = url;
      this.held.set(url, img);
    });
    this.waits.set(url, wait);
    // Don't hold on to hundreds of one-off raid emotes forever.
    if (this.held.size > 400) {
      const first = this.held.keys().next().value;
      if (first !== undefined) this.held.delete(first);
    }
    return wait;
  }

  /** Resolves with the urls that loaded, waiting at most `ms`. */
  async loadAll(urls: string[], ms: number): Promise<string[]> {
    await Promise.race([
      Promise.all(urls.map((url) => this.load(url))),
      new Promise((resolve) => setTimeout(resolve, ms)),
    ]);
    return urls.filter((url) => this.states.get(url) === 'ok');
  }
}

// ── The engine ──────────────────────────────────────────────────────────────

const rand = () => Math.random();
/** Bit gems' built-in sound rings this much higher. */
const GEM_PITCH = 1.35;

/** Exported for tests. */
export class BonkEngine {
  private readonly layer: HTMLDivElement;
  private readonly url: string;
  private readonly debug: boolean;
  private readonly onView: (view: BonkView) => void;
  private readonly vts: VtsClient;
  private readonly images = new ImageCache();
  /** This copy of the page, so the dashboard can tell two open copies apart. */
  private readonly instance = bonkInstanceId();

  private stopped = false;
  private settings: BonkSettingsState = { value: null, loading: false, for: null };
  private on: boolean | null = null;
  private after: number | null = null;
  private wake: (() => void) | null = null;
  /** Poll again as soon as the one in flight is back. */
  private soon = false;
  private pollTimer: ReturnType<typeof setTimeout> | undefined;

  private streams: Stream[] = [];
  private flyers: Flyer[] = [];
  private frame: number | null = null;
  private lastFrame = 0;

  private flinch: (FlinchHit & { at: number }) | null = null;
  private flinchTimer: ReturnType<typeof setInterval> | undefined;

  private cal: Calibration = {
    step: 'idle',
    message: null,
    modelId: null,
    modelName: null,
    saved: null,
    min: null,
    rev: 0,
  };
  private calChain: Promise<void> = Promise.resolve();
  /** A move putting the model back, while it's on its way. */
  private restoring: Promise<void> | null = null;
  private calTimer: ReturnType<typeof setTimeout> | undefined;
  private doneTimer: ReturnType<typeof setTimeout> | undefined;

  private lastEvent: string | null = null;
  private problem: string | null = null;

  /** Presses the model's VTube Studio hotkeys for model actions. */
  private readonly hotkeys: BonkHotkeyRunner;
  private hotkeyNote: string | null = null;
  /** The model the runner's timers belong to. */
  private hotkeyModel: string | null = null;
  /** When the hotkey list was last read again (it's read again for an unknown hotkey). */
  private hotkeysReadAt = 0;

  /** OBS, for the Frog Deck; null when the link has no OBS part. */
  private readonly obs: ObsClient | null;
  /** Streamlabs Desktop, for the Frog Deck; null when the link has no Streamlabs part. */
  private readonly slobs: StreamlabsClient | null;
  /** What the last Frog Deck presses did, newest last (reported for the deck's toasts). */
  private deckResults: DeckObsResult[] = [];
  private deckNote: string | null = null;
  /** When an OBS change last asked for an early poll (a busy OBS mustn't poll nonstop). */
  private obsPokeAt = 0;
  /** The last poll said this copy's report is the stored heartbeat (it claims deck presses first). */
  private holder = false;

  constructor(options: {
    layer: HTMLDivElement;
    url: string;
    debug: boolean;
    onView: (view: BonkView) => void;
    /** The page's #fragment, which may turn on OBS control. */
    hash?: string;
    /** Opens the OBS socket (tests pass a fake; the browser's WebSocket otherwise). */
    obsConnect?: ObsClientOptions['connect'];
    /** Opens the Streamlabs socket, likewise. */
    slobsConnect?: StreamlabsClientOptions['connect'];
  }) {
    this.layer = options.layer;
    this.url = options.url;
    this.debug = options.debug;
    this.onView = options.onView;
    this.vts = new VtsClient({
      port: 8001,
      onChange: () => this.vtsChanged(),
      log: this.debug ? (message) => console.info(`[bonk] ${message}`) : undefined,
    });
    this.hotkeys = new BonkHotkeyRunner(
      {
        trigger: (id) => this.vts.triggerHotkey(id),
        setExpression: (file, active) => this.vts.setExpression(file, active),
        activeExpressions: () => this.vts.activeExpressionFiles(),
        expressionStates: () => this.vts.expressionStates(),
        log: (message) => this.noteHotkey(message),
      },
      // Picked up again once VTube Studio is connected with the same model.
      { storage: timedExpressionStorage(this.url) },
    );
    const obs = readDeckObsHash(options.hash ?? '');
    this.obs = obs
      ? new ObsClient({
          password: obs.password,
          port: obs.port,
          onChange: () => this.obsChanged(),
          log: this.debug ? (message) => console.info(`[bonk] ${message}`) : undefined,
          connect: options.obsConnect,
        })
      : null;
    const slobs = readDeckStreamlabsHash(options.hash ?? '');
    this.slobs = slobs
      ? new StreamlabsClient({
          token: slobs.token,
          port: slobs.port,
          onChange: () => this.obsChanged(),
          log: this.debug ? (message) => console.info(`[bonk] ${message}`) : undefined,
          connect: options.slobsConnect,
        })
      : null;
    // A calibration the last page load didn't finish: put that model back once it's connected.
    const kept = readKeptPose();
    if (kept) {
      this.cal.saved = kept.pose;
      this.cal.modelId = kept.modelId;
    }
  }

  start(): void {
    this.vts.start();
    this.obs?.start();
    this.slobs?.start();
    if (this.debug) document.addEventListener('securitypolicyviolation', this.onCsp);
    window.addEventListener('pagehide', this.onPageHide);
    // The first poll's settings version fetches the settings.
    void this.pollLoop();
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.debug) document.removeEventListener('securitypolicyviolation', this.onCsp);
    window.removeEventListener('pagehide', this.onPageHide);
    this.sayGoodbye();
    clearTimeout(this.pollTimer);
    clearTimeout(this.calTimer);
    clearTimeout(this.doneTimer);
    this.wake?.();
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    this.stopFlinch(false);
    this.putBackNow();
    this.hotkeys.switchOffNow();
    for (const flyer of this.flyers) flyer.el.remove();
    this.flyers = [];
    this.streams = [];
    this.obs?.stop();
    this.slobs?.stop();
    // Give a last move request a moment to go out before the socket closes.
    setTimeout(() => this.vts.stop(), 50);
  }

  /**
   * The browser source is closing or reloading (React's cleanup doesn't run
   * then). Tell the dashboard straight away, so the bot stops taking points
   * for throws nobody will see, and put the model back if calibration moved it.
   */
  private readonly onPageHide = (event: PageTransitionEvent) => {
    this.sayGoodbye();
    // A page kept for going back to may carry on calibrating when it comes back.
    if (!event.persisted) {
      this.putBackNow();
      // Don't leave a timed expression (hair off…) on after a refresh.
      this.hotkeys.switchOffNow();
    }
  };

  /** A last heartbeat from this copy of the page: VTube Studio is offline. */
  private sayGoodbye(): void {
    const body = JSON.stringify({
      action: 'poll',
      after: this.after,
      status: {
        ...this.report(),
        vts: 'offline',
        model: null,
        calibrated: false,
        hotkeys: undefined,
        queued: 0,
        obs: undefined,
      },
    });
    try {
      // A string goes as text/plain, which a beacon may send without asking first.
      if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        if (navigator.sendBeacon(this.url, body)) return;
      }
      void fetch(this.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: true,
        cache: 'no-store',
      }).catch(() => {});
    } catch {
      // The page is going anyway; the heartbeat goes stale on its own.
    }
  }

  /**
   * Best effort as the page goes: send the move back to where the model was
   * before calibration, without waiting for the answer. The pose stays kept in
   * storage in case this doesn't get out; the next page load checks the model's
   * size and only moves it if it still looks mid-calibration.
   */
  private putBackNow(): void {
    const saved = this.cal.saved;
    const model = this.vts.connected ? this.vts.model : null;
    if (!saved || !model || model.id !== this.cal.modelId) return;
    if (!this.calibrating() && model.pose && !poseLooksCalibrating(model.pose)) return;
    void this.vts.move(saved, 0).catch(() => {});
  }

  private readonly onCsp = (event: SecurityPolicyViolationEvent) => {
    this.problem = `Blocked by the page’s security policy: ${event.blockedURI || event.violatedDirective}`;
    this.emit();
  };

  // ── Talking to the dashboard ──────────────────────────────────────────────

  private async post<T>(body: Record<string, unknown>): Promise<T | null> {
    const abort = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => abort?.abort(), POST_TIMEOUT_MS);
    try {
      const res = await fetch(this.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        cache: 'no-store',
        signal: abort?.signal,
      });
      if (!res.ok) {
        if (res.status === 404) this.problem = 'This overlay link is no longer valid.';
        return null;
      }
      return (await res.json()) as T;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private report(): BonkOverlayReport {
    const model = this.vts.connected ? this.vts.model : null;
    const listed = model && this.vts.hotkeys ? bonkHotkeysForReport(this.vts.hotkeys) : null;
    return {
      vts: this.vts.state,
      model: model ? { id: model.id.slice(0, 64), name: model.name.slice(0, 100) } : null,
      calibrated: !!(model && this.settings.value?.calibrations[model.id]),
      calibration: { step: this.cal.step, message: this.cal.message, rev: this.cal.rev },
      instance: this.instance,
      // Model actions waiting their turn: the bot refuses new ones at the cap.
      queued: this.hotkeys.waiting,
      obs: this.obsReport(),
      // For the dashboard's Model page; left out until they've been read.
      ...(listed
        ? {
            hotkeys: listed.hotkeys,
            ...(listed.truncated ? { hotkeysTruncated: true as const } : {}),
          }
        : {}),
    };
  }

  /** Poll now instead of waiting out the second (the dashboard is watching). */
  private pollSoon(): void {
    if (this.wake) this.wake();
    else this.soon = true;
  }

  private async pollLoop(): Promise<void> {
    while (!this.stopped) {
      this.soon = false;
      await this.pollOnce();
      if (this.stopped) return;
      if (this.soon) {
        // A short breather, so a burst of changes can't turn into a tight loop.
        await new Promise((resolve) => setTimeout(resolve, 150));
        continue;
      }
      await new Promise<void>((resolve) => {
        this.wake = resolve;
        this.pollTimer = setTimeout(resolve, POLL_MS);
      });
      this.wake = null;
      clearTimeout(this.pollTimer);
    }
  }

  private async pollOnce(): Promise<void> {
    const reply = await this.post<BonkPollResponse>({
      action: 'poll',
      after: this.after,
      status: this.report(),
    });
    if (this.stopped || !reply || typeof reply.seq !== 'number') return;
    this.on = reply.on === true;
    this.holder = reply.holder === true;
    const events = Array.isArray(reply.events) ? reply.events : [];
    if (this.after === null || reply.seq < this.after) {
      // First poll (old events aren't replayed), or the channel's counter was reset.
      this.after = reply.seq;
    } else {
      for (const event of events) {
        if (!event || typeof event.seq !== 'number' || event.seq <= this.after) continue;
        this.after = event.seq;
        this.handle(event);
      }
      this.after = Math.max(this.after, reply.seq);
    }
    // Fetch the settings once per new version (not every poll, should the two ever disagree).
    if (typeof reply.settingsVersion === 'string' && reply.settingsVersion !== this.settings.for) {
      this.settings.for = reply.settingsVersion;
      void this.loadSettings().then((ok) => {
        if (!ok && this.settings.for === reply.settingsVersion) this.settings.for = null;
      });
    }
    // Now and then, read the model's hotkeys again, so ones added in VTube
    // Studio show up on the dashboard without reloading the model.
    if (
      this.vts.connected &&
      this.vts.model &&
      Date.now() - this.hotkeysReadAt > HOTKEYS_REREAD_MS
    ) {
      this.hotkeysReadAt = Date.now();
      void this.vts.refreshHotkeys();
    }
    if (this.debug) this.emit();
  }

  /** Fetch the settings; false when that failed (a fetch already running counts as fine). */
  private async loadSettings(): Promise<boolean> {
    if (this.settings.loading) {
      // One is on its way; fetch again after it so a change mid-fetch isn't missed.
      this.settings.again = true;
      return true;
    }
    this.settings.loading = true;
    try {
      const raw = await this.post<unknown>({ action: 'settings' });
      const settings = readBonkSettings(raw);
      if (this.stopped) return true;
      if (!settings) return false;
      this.settings.value = settings;
      this.vts.setPort(settings.vtsPort);
      for (const item of settings.items) void this.images.load(item.url);
      for (const url of settings.emotes?.urls ?? []) void this.images.load(url);
      void this.images.load(FALLBACK_IMAGE);
      preloadBonkSounds(settings.sounds);
      this.emit();
      return true;
    } finally {
      this.settings.loading = false;
      if (this.settings.again && !this.stopped) {
        this.settings.again = false;
        void this.loadSettings();
      }
    }
  }

  private handle(event: BonkDeliveredEvent): void {
    this.lastEvent = describeBonkEvent(event);
    if (event.type === 'sound') {
      this.playSound(event);
      return;
    }
    if (event.type === 'calibrate') {
      this.calibrate(event.step);
      return;
    }
    if (event.type === 'reload') {
      void this.loadSettings();
      this.vts.retryAuth();
      return;
    }
    if (event.type === 'hotkey') {
      this.playHotkey(event);
      return;
    }
    if (event.type === 'model-reset') {
      this.resetModel();
      return;
    }
    if (event.type === 'deck') {
      this.runDeck(event);
      return;
    }
    if (event.type !== 'bonk') return;
    // Test throws from the dashboard work even while Bonk is switched off.
    if (!this.on && event.source !== 'test') return;
    void this.enqueue(event);
  }

  /**
   * A sound with nothing thrown (a !ribbit check-in, or the dashboard's test).
   * Played whether Bonk is on or not: check-ins are their own feature that
   * only borrows this overlay. Uploaded sounds come from the settings, which
   * load with Bonk off too; before they have, the built-in sounds still play.
   */
  private playSound(event: Extract<BonkDeliveredEvent, { type: 'sound' }>): void {
    const sound = readBonkSoundEvent(event);
    if (!sound) return;
    const settings = this.settings.value;
    playBonkHit(sound.sound, settings ?? { sounds: [], defaultSound: 'bonk' }, {
      volume: sound.volume,
      varyPitch: false,
    });
  }

  // ── Model actions (VTube Studio hotkeys) ──────────────────────────────────

  private noteHotkey(message: string): void {
    this.hotkeyNote = message.slice(0, 200);
    if (this.debug) {
      console.info(`[bonk] model action: ${message}`);
      this.emit();
    }
  }

  /**
   * Press a hotkey on the model (a model action from chat, a channel event or
   * the dashboard). Played whether Bonk throwing is on or not: model actions
   * are their own feature that only borrows this overlay, and the bot only
   * sends them while that feature is on. Skipped mid-calibration (the model
   * is being moved around). Never throws.
   */
  private playHotkey(event: unknown): void {
    try {
      const request = readBonkHotkeyEvent(event);
      if (!request) {
        this.noteHotkey('Skipped a model action that named no hotkey.');
        return;
      }
      if (this.calibrating()) {
        this.noteHotkey(`Skipped “${request.hotkey.name}”: calibration is running.`);
        return;
      }
      if (!this.vts.connected || !this.vts.model) {
        this.noteHotkey(
          `Skipped “${request.hotkey.name}”: VTube Studio isn’t connected with a model loaded.`,
        );
        return;
      }
      const plan = planBonkHotkey(request, this.vts.hotkeys ?? []);
      if (plan.action !== 'skip') {
        this.hotkeys.run(plan);
        return;
      }
      // Not on the list (or the list isn't read yet): the streamer may have
      // added the hotkey since it was read. Read it again, at most every few seconds.
      const now = Date.now();
      if (now - this.hotkeysReadAt < 3_000) {
        this.noteHotkey(plan.reason);
        return;
      }
      this.hotkeysReadAt = now;
      void this.vts
        .refreshHotkeys()
        .then((fresh) => {
          if (this.stopped) return;
          if (this.calibrating()) {
            this.noteHotkey(`Skipped “${request.hotkey.name}”: calibration is running.`);
            return;
          }
          this.hotkeys.run(planBonkHotkey(request, fresh ?? []));
        })
        .catch(() => this.noteHotkey(plan.reason));
    } catch (error) {
      this.noteHotkey(
        `Model action failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * The dashboard's Reset model: clear the model actions waiting, stop the
   * clocks, and switch every expression on the loaded model off (whoever
   * switched it on), for when something's stuck. Works mid-calibration too
   * (it doesn't move the model). Never throws.
   */
  private resetModel(): void {
    if (!this.vts.connected || !this.vts.model) {
      this.noteHotkey('Couldn’t reset the model: VTube Studio isn’t connected with a model loaded.');
      return;
    }
    void this.hotkeys
      .resetModel()
      .then(() => {
        if (!this.stopped) this.pollSoon();
      })
      .catch((error: unknown) =>
        this.noteHotkey(`Reset failed: ${error instanceof Error ? error.message : String(error)}`),
      );
  }

  // ── Frog Deck (OBS or Streamlabs) ─────────────────────────────────────────

  /** The app the deck's presses go to and the heartbeat reports (see pickDeckApp). */
  private deckApp(): DeckAppClient | null {
    return pickDeckApp(this.obs, this.slobs);
  }

  /** The OBS part of the heartbeat ("off" without an OBS or Streamlabs part in the link). */
  private obsReport(): DeckObsStatus {
    const app = this.deckApp();
    if (!app) return emptyDeckObsStatus('off');
    return deckObsForReport({ ...app.status(), results: this.deckResults });
  }

  /** OBS changed (a scene, a mute, going live): let the deck know soon, at most once a second. */
  private obsChanged(): void {
    if (this.stopped) return;
    if (this.debug) this.emit();
    const now = Date.now();
    if (now - this.obsPokeAt < 1_000) return;
    this.obsPokeAt = now;
    this.pollSoon();
  }

  private noteDeck(message: string): void {
    this.deckNote = message.slice(0, 200);
    if (this.debug) {
      console.info(`[bonk] frog deck: ${message}`);
      this.emit();
    }
  }

  /**
   * A Frog Deck press for OBS or Streamlabs. Only a copy with one of them set
   * up acts on it (a copy opened somewhere else, without the password or
   * token, stays out of it), and only one of those: it claims the press
   * first, so a second copy with the same link can't run a toggle again and
   * undo it. The copy holding the heartbeat (whose answers the deck reads)
   * and is connected claims at once; the others wait a moment. The answer goes into the heartbeat,
   * matched to the press by its id. Never throws.
   */
  private runDeck(event: { id?: unknown; obs?: unknown; by?: unknown }): void {
    const first = this.deckApp();
    if (!first) {
      this.noteDeck(
        'Skipped a Frog Deck press: this overlay’s link has no OBS or Streamlabs part.',
      );
      return;
    }
    const id = typeof event.id === 'string' && DECK_PRESS_ID.test(event.id) ? event.id : null;
    if (!id) {
      this.noteDeck('Skipped a Frog Deck press without an id.');
      return;
    }
    const command = readDeckObsCommand(event.obs);
    const wait = !first.connected
      ? DECK_CLAIM_WAIT_MS.unconnected
      : this.holder
        ? 0
        : DECK_CLAIM_WAIT_MS.other;
    void (async () => {
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      if (this.stopped) return;
      const claim = await this.post<BonkDeckClaimResponse>({ action: 'deck-claim', id });
      if (this.stopped) return;
      if (claim?.claimed !== true) {
        this.noteDeck(
          claim
            ? 'Skipped a Frog Deck press: another open copy of the overlay took it.'
            : 'Skipped a Frog Deck press: couldn’t reach the dashboard to claim it.',
        );
        return;
      }
      // Picked again: with both parts in the link, the other app may have connected meanwhile.
      const app = this.deckApp() ?? first;
      const name = deckAppName(app.app);
      if (!command) {
        this.deckResult(id, {
          ok: false,
          message: `That button’s ${name} action couldn’t be read.`,
        });
        return;
      }
      const result = await app
        .run(command)
        .catch(() => ({ ok: false, message: `${name} didn’t answer. Try again in a moment.` }));
      if (this.stopped) return;
      this.noteDeck(`${command.type}: ${result.message}`);
      this.deckResult(id, result);
    })().catch(() => undefined);
  }

  private deckResult(id: string, result: { ok: boolean; message: string }): void {
    this.deckResults = [
      ...this.deckResults.filter((entry) => entry.id !== id),
      { id, ok: result.ok, message: result.message },
    ].slice(-DECK_OBS_RESULTS_MAX);
    // The deck is waiting for this answer.
    this.pollSoon();
  }

  // ── Throwing ──────────────────────────────────────────────────────────────

  private screen(): ScreenSize {
    return {
      width: Math.max(1, this.layer.clientWidth || window.innerWidth),
      height: Math.max(1, this.layer.clientHeight || window.innerHeight),
    };
  }

  private aim(screen: ScreenSize): AimTarget {
    const settings = this.settings.value;
    const model = this.vts.connected ? this.vts.model : null;
    const aim = settings?.aim ?? { x: 0.5, y: 0.35 };
    return aimTarget(
      model?.pose ?? null,
      model ? settings?.calibrations[model.id] : null,
      aim,
      screen,
    );
  }

  /** A random item (or emote) by weight, from the ones whose images work. */
  private pick(): Shot {
    const settings = this.settings.value;
    const items = (settings?.items ?? []).filter(
      (item) => item.weight > 0 && this.images.usable(item.url),
    );
    const emotes = (settings?.emotes?.urls ?? []).filter((url) => this.images.usable(url));
    const emoteWeight = emotes.length > 0 ? (settings?.emotes?.weight ?? 0) : 0;
    const total = items.reduce((sum, item) => sum + item.weight, 0) + emoteWeight;
    if (total > 0) {
      let roll = Math.random() * total;
      for (const item of items) {
        roll -= item.weight;
        if (roll < 0) return { url: item.url, sound: item.sound, scale: item.scale };
      }
      const url = emotes[Math.floor(Math.random() * emotes.length)];
      if (url) return { url, sound: 'default', scale: 1 };
    }
    return { url: FALLBACK_IMAGE, sound: 'default', scale: 1 };
  }

  private async enqueue(event: BonkDeliveredThrow): Promise<void> {
    const settings = this.settings.value;
    if (!settings || this.calibrating()) return;
    const count = Math.min(
      Math.max(Math.floor(Number(event.count) || 1), 1),
      TWITCH_BONK_MAX_COUNT,
    );
    let shots: Shot[];
    if (Array.isArray(event.gems) && event.gems.length > 0) {
      shots = event.gems.slice(0, TWITCH_BONK_MAX_COUNT).map((bits) => {
        const tier = bonkGemTier(Number(bits) || 1);
        const safe = (TWITCH_BONK_BIT_TIERS as readonly number[]).includes(tier) ? tier : 1;
        return {
          url: `/bonk/bits-${safe}.svg`,
          sound: 'default',
          scale: GEM_SCALE[safe] ?? 1,
          synthPitch: GEM_PITCH,
        };
      });
    } else if (Array.isArray(event.images) && event.images.length > 0) {
      const loaded = await this.images.loadAll(
        event.images.filter(isImageUrl).slice(0, 50),
        RAID_IMAGE_WAIT_MS,
      );
      if (this.stopped || this.calibrating()) return;
      shots = Array.from({ length: count }, () => {
        const url = loaded[Math.floor(Math.random() * loaded.length)];
        return url ? { url, sound: 'default' as const, scale: 1 } : this.pick();
      });
    } else {
      shots = Array.from({ length: count }, () => this.pick());
    }
    const room = MAX_QUEUED - this.streams.reduce((sum, stream) => sum + stream.shots.length, 0);
    if (room <= 0) return;
    shots = shots.slice(0, room);
    const gapMs = event.kind === 'barrage' ? settings.barrageGapMs : VOLLEY_GAP_MS;
    this.streams.push({ shots, gapMs, nextAt: performance.now() });
    this.run();
  }

  private calibrating(): boolean {
    return this.cal.step === 'step1' || this.cal.step === 'step2' || this.cal.step === 'saving';
  }

  /** Keep the animation going while anything is queued or in the air. */
  private run(): void {
    if (this.frame !== null || this.stopped) return;
    this.lastFrame = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  private readonly tick = (now: number) => {
    this.frame = null;
    if (this.stopped) return;
    const settings = this.settings.value;
    const screen = this.screen();
    const dt = Math.min((now - this.lastFrame) / 1000, 0.1);
    this.lastFrame = now;
    const aim = this.aim(screen);

    // Launch what's due, one per stream per gap, up to the on-screen limit.
    const limit = settings?.maxOnScreen ?? 30;
    for (const stream of this.streams) {
      if (this.flyers.length >= limit) break;
      if (now < stream.nextAt) continue;
      const shot = stream.shots.shift();
      if (!shot) continue;
      this.launch(shot, aim, screen, now);
      stream.nextAt =
        now + stream.gapMs * (stream.gapMs <= VOLLEY_GAP_MS ? 0.5 + Math.random() : 1);
    }
    this.streams = this.streams.filter((stream) => stream.shots.length > 0);

    for (const flyer of this.flyers) this.move(flyer, aim, screen, now, dt);
    this.flyers = this.flyers.filter((flyer) => {
      if (flyer.done) flyer.el.remove();
      return !flyer.done;
    });

    if (this.flyers.length > 0 || this.streams.length > 0) this.run();
  };

  private launch(shot: Shot, aim: AimTarget, screen: ScreenSize, now: number): void {
    const settings = this.settings.value;
    const base = settings?.itemSize ?? 110;
    const sizePx = Math.max(8, base * (screen.height / 1080) * shot.scale * aim.scale);
    const plan = planThrow({
      target: aim.point,
      screen,
      sizePx,
      side: settings?.side ?? 'both',
      arc: settings?.arc ?? 35,
      throwMs: settings?.throwMs ?? 650,
      rand,
    });
    const el = document.createElement('img');
    el.alt = '';
    el.draggable = false;
    el.decoding = 'async';
    el.style.cssText =
      `position:absolute;left:0;top:0;width:${sizePx}px;height:${sizePx}px;object-fit:contain;` +
      'will-change:transform,opacity;pointer-events:none;user-select:none;' +
      'filter:drop-shadow(0 4px 6px rgba(0,0,0,.35));' +
      `transform:translate3d(${plan.start.x - sizePx / 2}px,${plan.start.y - sizePx / 2}px,0)`;
    const flyer: Flyer = {
      el,
      shot,
      plan,
      sizePx,
      born: now,
      body: null,
      hitAt: 0,
      done: false,
    };
    el.onerror = () => {
      flyer.done = true;
    };
    el.src = shot.url;
    this.layer.appendChild(el);
    this.flyers.push(flyer);
  }

  private place(flyer: Flyer, at: Point, angle: number, squash = 1): void {
    const half = flyer.sizePx / 2;
    flyer.el.style.transform =
      `translate3d(${(at.x - half).toFixed(1)}px,${(at.y - half).toFixed(1)}px,0) ` +
      `rotate(${angle.toFixed(1)}deg)${squash !== 1 ? ` scale(${squash.toFixed(3)})` : ''}`;
  }

  private move(flyer: Flyer, aim: AimTarget, screen: ScreenSize, now: number, dt: number): void {
    if (!flyer.body) {
      const elapsed = now - flyer.born;
      const t = elapsed / flyer.plan.durationMs;
      const angle = flyer.plan.startAngle + (flyer.plan.spin * elapsed) / 1000;
      if (t < 1) {
        const at = pathPoint(flyer.plan, aim.point, t);
        this.place(flyer, at, angle);
        return;
      }
      // The hit.
      const at = pathPoint(flyer.plan, aim.point, 1);
      const direction = pathDirection(flyer.plan, aim.point, 1);
      this.impact(flyer, direction);
      flyer.body = bounceOff(at, direction, angle, screen, rand);
      flyer.hitAt = now;
      this.place(flyer, at, angle, 0.85);
      return;
    }
    const since = now - flyer.hitAt;
    flyer.body = stepBody(flyer.body, dt, screen);
    const opacity = bounceOpacity(since);
    // A quick squash and stretch back as it bounces off.
    const squash = since < 140 ? 0.85 + (since / 140) * 0.15 : 1;
    this.place(flyer, flyer.body, flyer.body.angle, squash);
    flyer.el.style.opacity = opacity.toFixed(3);
    if (opacity <= 0 || bodyGone(flyer.body, flyer.sizePx, screen)) flyer.done = true;
  }

  private impact(flyer: Flyer, direction: Point): void {
    const settings = this.settings.value;
    if (settings) {
      playBonkHit(flyer.shot.sound, settings, {
        volume: settings.volume,
        varyPitch: settings.varyPitch,
        synthPitch: flyer.shot.synthPitch,
      });
    }
    if (!settings || !this.vts.connected || !this.vts.model) return;
    const strength = settings.flinch / 100;
    if (strength <= 0 && !settings.closeEyes) return;
    this.flinch = {
      fromLeft: direction.x === 0 ? flyer.plan.fromLeft : direction.x > 0,
      down: downwardness(direction),
      strength,
      at: performance.now(),
    };
    this.sendFlinch();
    if (this.flinchTimer === undefined) {
      this.flinchTimer = setInterval(() => this.sendFlinch(), 1000 / FLINCH_HZ);
    }
  }

  private sendFlinch(): void {
    const hit = this.flinch;
    const settings = this.settings.value;
    if (!hit || !settings) {
      this.stopFlinch(false);
      return;
    }
    const weight = flinchWeight(performance.now() - hit.at, settings.recoverMs);
    // At weight 0 every value is 0: that last frame puts the model back.
    this.vts.inject(flinchValues(hit, this.vts.ranges, weight, settings.closeEyes));
    if (weight <= 0) this.stopFlinch(false);
  }

  private stopFlinch(sendZero: boolean): void {
    clearInterval(this.flinchTimer);
    this.flinchTimer = undefined;
    const hit = this.flinch;
    this.flinch = null;
    if (sendZero && hit && this.settings.value) {
      this.vts.inject(flinchValues(hit, this.vts.ranges, 0, this.settings.value.closeEyes));
    }
  }

  // ── VTube Studio changes ──────────────────────────────────────────────────

  private vtsChanged(): void {
    if (this.stopped) return;
    if (!this.vts.connected) this.stopFlinch(false);
    const model = this.vts.connected ? this.vts.model : null;
    // A short disconnect only pauses the model actions, so a timed “Hair off”
    // is still switched back once the same model is there again (VTube Studio
    // keeps the expression on across a reconnect). Only another model resets them.
    const step = bonkHotkeyModelStep(
      { modelId: this.hotkeyModel, paused: this.hotkeys.paused },
      { connected: this.vts.connected, modelId: model?.id ?? null },
    );
    if (step === 'pause') {
      this.hotkeys.pause();
    } else if (step === 'resume') {
      this.hotkeys.resume();
    } else if (step === 'reset') {
      // Another model (or it was unloaded): its timed expressions and queued presses go.
      // The first model since the page loaded picks up what an earlier load kept
      // (switching off a Hair off that's overdue). Unloaded, what's kept stays
      // kept, so the same model loaded again still gets its Hair off back.
      this.hotkeyModel = model?.id ?? null;
      this.hotkeys.reset(this.hotkeyModel);
      // The client reads a new model's hotkeys itself.
      this.hotkeysReadAt = Date.now();
    }
    if (
      (this.cal.step === 'step1' || this.cal.step === 'step2') &&
      (!model || model.id !== this.cal.modelId)
    ) {
      // The connection dropped or the model was swapped mid-way. VTube Studio keeps
      // the model where calibration put it, so the pose stays kept (restorePose
      // can't send it now) and goes back once that model is connected again.
      this.failCalibration(
        this.vts.connected
          ? 'The model in VTube Studio changed during calibration. Start again.'
          : 'Lost the connection to VTube Studio during calibration. Start again.',
      );
    } else if (model && this.cal.saved && !this.calibrating() && model.id === this.cal.modelId) {
      // Back after a reload or a lost connection: put the model back.
      void this.restorePose(true);
    }
    this.emit();
    // Let the dashboard (and the bot's !bonk check) know straight away.
    this.pollSoon();
  }

  // ── Calibration ───────────────────────────────────────────────────────────

  private calibrate(step: 'start' | 'next' | 'cancel'): void {
    this.calChain = this.calChain
      .then(() => this.calibrationStep(step))
      .catch((error: unknown) => {
        this.failCalibration(
          error instanceof VtsError && error.errorID === 300
            ? 'Load a model in VTube Studio first.'
            : 'VTube Studio didn’t respond. Check it’s open, then start again.',
        );
      })
      .then(() => {
        // Tell the dashboard this step was handled, even when the answer is the
        // same as last time (or the step had nothing to do).
        this.cal.rev += 1;
        this.emit();
        this.pollSoon();
      });
  }

  private setCalibration(step: TwitchBonkCalibrationStep, message: string | null): void {
    this.cal.step = step;
    this.cal.message = message;
    clearTimeout(this.doneTimer);
    if (step === 'done') {
      this.doneTimer = setTimeout(() => {
        if (this.cal.step === 'done') this.setCalibration('idle', null);
      }, DONE_SHOWN_MS);
    }
    if (step !== 'step1' && step !== 'step2') clearTimeout(this.calTimer);
    this.emit();
    this.pollSoon();
  }

  /**
   * Put the model back where it was before calibration moved it. When that
   * can't be sent (VTube Studio isn't connected, or another model is loaded)
   * the pose stays kept, in memory and storage, for when that model is
   * connected again. `kept`: putting back a pose from before a reload or a lost
   * connection, so only move the model if it still looks mid-calibration.
   */
  private restorePose(kept = false): Promise<void> {
    if (this.restoring) return this.restoring;
    const saved = this.cal.saved;
    const model = this.vts.connected ? this.vts.model : null;
    if (!saved || !model || model.id !== this.cal.modelId) return Promise.resolve();
    if (kept) {
      // Not known yet: wait for it.
      if (!model.pose) return Promise.resolve();
      if (!poseLooksCalibrating(model.pose)) {
        // Already put back (by hand, or by a move sent as the last page closed).
        this.cal.saved = null;
        writeKeptPose(null);
        return Promise.resolve();
      }
    }
    this.cal.saved = null;
    this.restoring = this.vts
      .move(saved, 0.5)
      .then(
        () => {
          // Unless a new calibration has kept a pose of its own meanwhile.
          if (!this.cal.saved) writeKeptPose(null);
        },
        () => {
          // It didn't go out: keep it for the next try.
          if (!this.cal.saved) this.cal.saved = saved;
        },
      )
      .finally(() => {
        this.restoring = null;
      });
    return this.restoring;
  }

  /** `putBack` false: the model in VTube Studio isn't the one calibration moved. */
  private failCalibration(message: string, putBack = true): void {
    if (putBack) void this.restorePose();
    this.cal.min = null;
    this.setCalibration('failed', message);
  }

  private async calibrationStep(step: 'start' | 'next' | 'cancel'): Promise<void> {
    if (this.stopped) return;
    if (step === 'cancel') {
      if (this.calibrating()) await this.restorePose();
      this.cal.min = null;
      this.setCalibration('idle', null);
      return;
    }

    if (step === 'start') {
      if (!this.vts.connected) {
        this.failCalibration(
          'VTube Studio isn’t connected to the overlay. Check it’s running with its API on, and that you clicked Allow.',
        );
        return;
      }
      if (this.restoring) {
        // Let a move putting the model back finish first, so it isn't read mid-way.
        await this.restoring;
        await new Promise((resolve) => setTimeout(resolve, RESTORE_SETTLE_MS));
        if (this.stopped) return;
      }
      const current = await this.vts.currentModel();
      if (!current.loaded || !current.id) {
        this.failCalibration('Load a model in VTube Studio first.');
        return;
      }
      // Starting over mid-way (or with this model still where an unfinished
      // calibration left it) keeps the pose from before the first start.
      const keep =
        !!this.cal.saved &&
        this.cal.modelId === current.id &&
        (this.calibrating() || (!!current.pose && poseLooksCalibrating(current.pose)));
      if (!keep) this.cal.saved = current.pose;
      this.cal.modelId = current.id;
      // Kept before the model moves, so a reload from here on can still put it back.
      writeKeptPose(this.cal.saved ? { modelId: current.id, pose: this.cal.saved } : null);
      this.cal.modelName = current.name;
      this.cal.min = null;
      // Clear the air so nothing flies through the guide.
      this.streams = [];
      await this.vts.move({ positionX: 0, positionY: 0, rotation: 0, size: -100 }, 0.5);
      clearTimeout(this.calTimer);
      this.calTimer = setTimeout(() => {
        if (this.cal.step === 'step1' || this.cal.step === 'step2') {
          this.failCalibration('Calibration was cancelled after 5 minutes without finishing.');
        }
      }, CALIBRATION_TIMEOUT_MS);
      this.setCalibration('step1', null);
      return;
    }

    // "next"
    if (this.cal.step !== 'step1' && this.cal.step !== 'step2') return;
    const current = await this.vts.currentModel();
    if (!current.loaded || current.id !== this.cal.modelId || !current.pose) {
      // A swapped model mustn't be moved to the old one's pose; that one is put
      // back when it's loaded again.
      const same = current.loaded && current.id === this.cal.modelId;
      this.failCalibration(
        'The model in VTube Studio changed during calibration. Start again.',
        same,
      );
      return;
    }
    const pose = current.pose;
    // The cross is in the middle of the screen, which is (0, 0) for VTube Studio,
    // so the offset from the model's position to its head is the position itself.
    if (this.cal.step === 'step1') {
      if (pose.size > -99) {
        await this.vts.move({ size: -100 }, 0.3);
        this.setCalibration(
          'step1',
          'The model was resized, so it’s been shrunk again. Put its face back on the cross, then press Next.',
        );
        return;
      }
      this.cal.min = { x: pose.positionX, y: pose.positionY };
      await this.vts.move({ positionX: 0, positionY: 0, rotation: 0, size: 100 }, 0.5);
      this.setCalibration('step2', null);
      return;
    }

    if (pose.size < 99) {
      await this.vts.move({ size: 100 }, 0.3);
      this.setCalibration(
        'step2',
        'The model was resized, so it’s been made big again. Put its face back on the cross, then press Next.',
      );
      return;
    }
    const min = this.cal.min;
    if (!min) {
      this.failCalibration('Calibration lost its first step. Start again.');
      return;
    }
    const data: BonkCalibrationData = { min, max: { x: pose.positionX, y: pose.positionY } };
    this.setCalibration('saving', null);
    const saved = await this.post<{ ok?: boolean }>({
      action: 'calibration',
      modelId: current.id,
      modelName: (current.name || 'Model').slice(0, 100),
      data,
    });
    await this.restorePose();
    this.cal.min = null;
    if (!saved?.ok) {
      this.setCalibration('failed', 'Couldn’t save the calibration. Try again.');
      return;
    }
    await this.loadSettings();
    this.setCalibration('done', `Calibrated for ‘${current.name || 'your model'}’.`);
  }

  // ── The React side ────────────────────────────────────────────────────────

  private emit(): void {
    if (this.stopped) return;
    const model = this.vts.connected ? this.vts.model : null;
    const settings = this.settings.value;
    let aim: BonkView['debug']['aim'] = null;
    if (this.debug) {
      const target = this.aim(this.screen());
      aim = { ...target.point, calibrated: target.calibrated };
    }
    this.onView({
      calibration: {
        step: this.cal.step,
        message: this.cal.message,
        modelName: this.cal.modelName,
      },
      debug: {
        vts: this.vts.state,
        port: this.vts.currentPort,
        model: model ? model.name || model.id : null,
        calibrated: !!(model && settings?.calibrations[model.id]),
        on: this.on,
        settings: settings ? settings.version : null,
        queued: this.streams.reduce((sum, stream) => sum + stream.shots.length, 0),
        flying: this.flyers.length,
        lastEvent: this.lastEvent,
        problem: this.problem,
        aim,
        hotkeys: model ? (this.vts.hotkeys?.length ?? null) : null,
        hotkeyNote: this.hotkeyNote,
        obs: this.deckApp()?.state ?? 'off',
        deckApp: this.deckApp()?.app ?? null,
        obsScene: this.deckApp()?.status().scene ?? null,
        deckNote: this.deckNote,
      },
    });
  }
}

/** What the overlay needs from either app's client (ObsClient and StreamlabsClient both fit). */
export interface DeckAppClient {
  readonly app: DeckApp;
  readonly state: DeckObsState;
  readonly connected: boolean;
  status(): Omit<DeckObsStatus, 'results'>;
  run(command: DeckObsCommand): Promise<{ ok: boolean; message: string }>;
}

/**
 * Which app an overlay copy's deck uses. A link normally has one part (#obs
 * or #slobs). If someone pasted both, the one that's connected wins, and
 * Streamlabs when neither (or both) is: only one of the two runs on her PC,
 * and Streamlabs is the one whose setup copies a single link with no OBS
 * part. Only that one's presses run and its status is reported.
 */
export function pickDeckApp(
  obs: DeckAppClient | null,
  slobs: DeckAppClient | null,
): DeckAppClient | null {
  if (obs && slobs) return obs.connected && !slobs.connected ? obs : slobs;
  return slobs ?? obs;
}

interface BonkSettingsState {
  value: BonkOverlaySettings | null;
  loading: boolean;
  /** Fetch again when the running fetch finishes. */
  again?: boolean;
  /** The poll's settings version last fetched for. */
  for: string | null;
}

// ── Components ──────────────────────────────────────────────────────────────

export function Bonker({ apiKey, debug = false, apiUrl }: BonkerProps) {
  const layer = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<BonkView>(INITIAL_VIEW);

  useEffect(() => {
    const el = layer.current;
    if (!el) return;
    const engine = new BonkEngine({
      layer: el,
      url: apiUrl ?? `/api/bonk/${encodeURIComponent(apiKey)}`,
      debug,
      onView: setView,
      // Read here, in the browser: the fragment (OBS's password) never goes to the server.
      hash: window.location.hash,
    });
    engine.start();
    return () => engine.stop();
  }, [apiKey, apiUrl, debug]);

  const step = view.calibration.step;
  const guiding = step === 'step1' || step === 'step2' || step === 'saving';

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        overflow: 'hidden',
        background: 'transparent',
        pointerEvents: 'none',
        userSelect: 'none',
        fontFamily: 'system-ui, "Segoe UI", sans-serif',
      }}
    >
      {guiding && <CalibrationGuide step={step} message={view.calibration.message} />}
      <div ref={layer} style={{ position: 'absolute', inset: 0 }} />
      {debug && <DebugChip view={view} />}
    </div>
  );
}

const GUIDE_TEXT: Record<'step1' | 'step2' | 'saving', { title: string; body: string }> = {
  step1: {
    title: 'Bonk calibration · step 1 of 2',
    body: 'Drag your model in VTube Studio so its face is on the cross, then press Next on the dashboard. Don’t resize it.',
  },
  step2: {
    title: 'Bonk calibration · step 2 of 2',
    body: 'Now it’s at its biggest. Drag it again so its face is on the cross, then press Next on the dashboard. Don’t resize it.',
  },
  saving: { title: 'Bonk calibration', body: 'Saving…' },
};

/** A big crosshair in the middle of the screen (VTube Studio's 0, 0) and what to do. */
function CalibrationGuide({
  step,
  message,
}: {
  step: 'step1' | 'step2' | 'saving';
  message: string | null;
}) {
  const text = GUIDE_TEXT[step];
  const line = (style: CSSProperties) => (
    <div
      style={{
        position: 'absolute',
        background: '#ffffff',
        boxShadow: '0 0 0 3px rgba(0,0,0,0.85), 0 0 18px rgba(0,0,0,0.5)',
        borderRadius: 3,
        ...style,
      }}
    />
  );
  return (
    <>
      <div
        style={{
          position: 'absolute',
          left: '50%',
          top: '50%',
          width: '24vh',
          height: '24vh',
          transform: 'translate(-50%, -50%)',
        }}
      >
        {line({ left: '50%', top: 0, bottom: 0, width: 6, marginLeft: -3 })}
        {line({ top: '50%', left: 0, right: 0, height: 6, marginTop: -3 })}
        <div
          style={{
            position: 'absolute',
            inset: '22%',
            borderRadius: '50%',
            border: '6px solid #ff4d6d',
            boxShadow: '0 0 0 3px rgba(0,0,0,0.85), inset 0 0 0 3px rgba(0,0,0,0.85)',
          }}
        />
      </div>
      <div
        style={{
          position: 'absolute',
          left: '50%',
          bottom: '6vh',
          transform: 'translateX(-50%)',
          width: 'min(88vw, 150vh)',
          padding: '2.4vh 3.2vh',
          borderRadius: '2vh',
          background: 'rgba(10, 12, 24, 0.86)',
          border: '0.3vh solid rgba(145, 70, 255, 0.7)',
          color: '#ffffff',
          textAlign: 'center',
          boxShadow: '0 1vh 4vh rgba(0,0,0,0.5)',
        }}
      >
        <div
          style={{
            fontSize: '2.4vh',
            fontWeight: 800,
            letterSpacing: '0.04em',
            color: '#c9a8ff',
            textTransform: 'uppercase',
          }}
        >
          {text.title}
        </div>
        <div style={{ marginTop: '1vh', fontSize: '3.6vh', fontWeight: 700, lineHeight: 1.3 }}>
          {text.body}
        </div>
        {message && (
          <div
            style={{
              marginTop: '1.4vh',
              fontSize: '3vh',
              fontWeight: 700,
              lineHeight: 1.3,
              color: '#ffd166',
            }}
          >
            {message}
          </div>
        )}
      </div>
    </>
  );
}

const VTS_LABEL: Record<TwitchBonkVtsState, string> = {
  connecting: 'connecting…',
  authorizing: 'waiting for Allow in VTube Studio',
  connected: 'connected',
  denied: 'denied in VTube Studio',
  offline: 'not found',
};

const OBS_LABEL: Record<DeckObsState, string> = {
  off: 'off (no #obs or #slobs in the link)',
  connecting: 'connecting…',
  connected: 'connected',
  'auth-failed': 'wrong password',
  unreachable: 'not found (is its WebSocket server on?)',
};
const STREAMLABS_LABEL: Record<DeckObsState, string> = {
  ...OBS_LABEL,
  'auth-failed': 'wrong API token',
  unreachable: 'not found (is Streamlabs Desktop open?)',
};

function DebugChip({ view }: { view: BonkView }) {
  const d = view.debug;
  const rows: [string, string][] = [
    ['VTube Studio', `${VTS_LABEL[d.vts]} (port ${d.port})`],
    ['Model', d.model ? `${d.model}${d.calibrated ? ' · calibrated' : ' · not calibrated'}` : '—'],
    ['Bonk', d.on === null ? 'checking…' : d.on ? 'on' : 'off'],
    ['Settings', d.settings ?? 'loading…'],
    ['Queue', `${d.queued} waiting · ${d.flying} on screen`],
    [
      'Calibration',
      `${view.calibration.step}${view.calibration.message ? ` — ${view.calibration.message}` : ''}`,
    ],
    ['Last event', d.lastEvent ?? '—'],
    [
      'Model actions',
      `${d.hotkeys === null ? 'hotkeys not read' : `${d.hotkeys} hotkeys`}${d.hotkeyNote ? ` · ${d.hotkeyNote}` : ''}`,
    ],
  ];
  rows.push([
    `${d.deckApp ? deckAppName(d.deckApp) : 'OBS'} (Frog Deck)`,
    `${(d.deckApp === 'streamlabs' ? STREAMLABS_LABEL : OBS_LABEL)[d.obs]}${d.obsScene ? ` · scene “${d.obsScene}”` : ''}${d.deckNote ? ` · ${d.deckNote}` : ''}`,
  ]);
  if (d.problem) rows.push(['Problem', d.problem]);
  return (
    <>
      {d.aim && (
        <div
          style={{
            position: 'absolute',
            left: d.aim.x - 14,
            top: d.aim.y - 14,
            width: 28,
            height: 28,
            borderRadius: '50%',
            border: `3px dashed ${d.aim.calibrated ? '#2ee6a6' : '#ffd166'}`,
            boxShadow: '0 0 0 2px rgba(0,0,0,0.7)',
          }}
        />
      )}
      <div
        style={{
          position: 'absolute',
          left: 12,
          top: 12,
          maxWidth: 520,
          padding: '8px 12px',
          borderRadius: 8,
          background: 'rgba(10, 12, 24, 0.82)',
          border: '1px solid rgba(145, 70, 255, 0.5)',
          color: '#e8e8f0',
          font: '13px/1.5 ui-monospace, SFMono-Regular, Consolas, monospace',
        }}
      >
        {rows.map(([label, value]) => (
          <div key={label}>
            <span style={{ color: '#a98bff' }}>{label}:</span> {value}
          </div>
        ))}
      </div>
    </>
  );
}
