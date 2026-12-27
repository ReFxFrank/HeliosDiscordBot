'use client';

import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import Link from 'next/link';
import { Loader2, Play, RefreshCw, Square, X } from 'lucide-react';
import {
  TTS_FALLBACK_VOICE,
  TTS_POLLY_USD_PER_MILLION_CHARS,
  TWITCH_POINTS_MAX,
  TWITCH_TTS_LANGUAGE_NAMES,
  TWITCH_TTS_MAX_CHARS,
  TWITCH_TTS_PET_MAX_CHARS,
  TWITCH_TTS_VOICES,
  ttsVoiceInfo,
  twitchChatConfigProblems,
  type TwitchChatConfig,
  type TwitchTtsVoice,
} from '@refx/shared';
import { syncTtsReward } from '../../lib/twitch-tts-actions';
import {
  TTS_FALLBACK_HEADER,
  TTS_FALLBACK_REASON_HEADER,
  cleanPetCommand,
  ttsFallbackNote,
  ttsPollyUsageText,
  ttsPreviewUrl,
  type TtsPollyInfo,
} from '../../lib/twitch-tts';
import { GlassCard } from '../ui/glass-card';
import { Field, inputClass, SaveDock } from '../ui/form';
import { Switch } from '../ui/switch';
import { OverlayLinkField } from './overlay-link-field';
import type { ViewerSiteAccess } from '../../lib/viewer-site';
import { ttsQueueOpen, type TtsModCheck } from '../../lib/tts-queue';
import { TtsPetCard } from './tts-pet-card';
import { TtsWebCard } from './tts-web-card';
import { Badge, CopyField, NumberInput, ToggleRow, useSection } from './ui';
import { buttonClass } from '../ui/button';
import { useDashboardPath } from '../dashboard-links';
import { PageHeader } from '../ui/page-header';
import './tts.css';

type Tts = TwitchChatConfig['tts'];

/** Whether the bot can create the channel point reward and refund it. */
export type TtsRewardAccess = 'ok' | 'reconnect' | 'missing';

const LOGIN = /^[a-z0-9_]{1,25}$/;

/** "Joe": the built-in voice that reads Polly messages when Polly can't. */
const FALLBACK_NAME =
  ttsVoiceInfo(TTS_FALLBACK_VOICE)?.label.split(' (')[0] ?? 'the built-in voice';
const POLLY_VOICES = TWITCH_TTS_VOICES.filter((voice) => voice.provider === 'polly');
const PIPER_VOICES = TWITCH_TTS_VOICES.filter((voice) => voice.provider === 'piper');

const TABS = [
  ['waiting', 'Waiting'],
  ['voices', 'Voices'],
  ['who', 'Who can use it'],
  ['limits', 'Limits and filters'],
  ['setup', 'Setup'],
] as const;
type TabId = (typeof TABS)[number][0];

/** The tab holding the field a save problem names, so the save bar never points at a hidden one. */
function tabOfProblem(problem: string): TabId {
  if (/^(Speed|Volume)\b/.test(problem)) return 'voices';
  if (/^(Longest|Queue size|Expire|Per-viewer|Up to \d|Blocked word)/.test(problem))
    return 'limits';
  // The pet's name can also clash with a command switched on elsewhere ("!say is both the stream pet's …").
  if (/^Stream pet\b/.test(problem)) return 'setup';
  return 'who';
}

/** A preview the server refused, with its readable reason. */
class PreviewError extends Error {}

/** The fallback reason header, decoded; '' when it's missing or broken. */
function fallbackReason(res: Response): string {
  try {
    return decodeURIComponent(res.headers.get(TTS_FALLBACK_REASON_HEADER) ?? '');
  } catch {
    return '';
  }
}

/**
 * Plays a short fixed sample of the chosen voice at the chosen speed and the
 * overlay volume, so the streamer can hear it before saving. Clicking again
 * stops it. When an Amazon Polly voice can't be used, the server reads the
 * sample with the built-in voice (like the bot does on stream) and this says so.
 */
function VoicePreview({
  guildId,
  voice,
  speed,
  volume,
  announceName,
}: {
  guildId: string;
  voice: string;
  speed: number;
  volume: number;
  announceName: boolean;
}) {
  const [state, setState] = useState<'idle' | 'loading' | 'playing'>('idle');
  const [error, setError] = useState<string | null>(null);
  /** Set when the sample was read by the built-in voice instead of the chosen one. */
  const [note, setNote] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const downloadRef = useRef<AbortController | null>(null);
  const blobUrlRef = useRef<string | null>(null);
  /** Bumped on every play and stop, so late callbacks from an old attempt do nothing. */
  const attemptRef = useRef(0);

  /** Stop the sample and its download, and forget the attempt. */
  const release = () => {
    attemptRef.current++;
    downloadRef.current?.abort();
    downloadRef.current = null;
    const audio = audioRef.current;
    audioRef.current = null;
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
    blobUrlRef.current = null;
  };

  // Stop the sample when the page goes away.
  useEffect(() => release, []);

  // A playing sample is of the old voice, speed or name: stop it.
  useEffect(() => {
    release();
    setState('idle');
    setNote(null);
  }, [voice, speed, announceName]);

  // Volume changes apply to a sample that is playing.
  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = Math.min(1, Math.max(0, volume / 100));
  }, [volume]);

  const stop = () => {
    release();
    setState('idle');
  };

  const play = () => {
    if (state !== 'idle') return stop();
    release();
    const attempt = attemptRef.current;
    const current = () => attemptRef.current === attempt;
    setError(null);
    setNote(null);
    setState('loading');
    // Made during the click, so browsers that only play sound after one
    // (Safari) still play it once the download is done.
    const audio = new Audio();
    audio.load();
    audio.volume = Math.min(1, Math.max(0, volume / 100));
    audioRef.current = audio;
    const download = new AbortController();
    downloadRef.current = download;
    const failed = (message: string) => {
      if (!current()) return;
      release();
      setState('idle');
      setError(message);
    };
    // Downloaded first (not streamed by the audio element) to read whether
    // the built-in voice stood in for the chosen one.
    void fetch(ttsPreviewUrl(guildId, voice, speed, announceName), { signal: download.signal })
      .then(async (res) => {
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new PreviewError(body?.error ?? 'The preview couldn’t be played.');
        }
        const fallback = res.headers.get(TTS_FALLBACK_HEADER) === '1' ? fallbackReason(res) : null;
        return { blob: await res.blob(), fallback };
      })
      .then(({ blob, fallback }) => {
        if (!current()) return;
        downloadRef.current = null;
        if (fallback !== null) setNote(ttsFallbackNote(voice, fallback || null));
        const src = URL.createObjectURL(blob);
        blobUrlRef.current = src;
        audio.onplaying = () => current() && setState('playing');
        audio.onended = () => {
          if (!current()) return;
          release();
          setState('idle');
        };
        audio.onerror = () => failed('The preview couldn’t be played.');
        audio.src = src;
        audio.play().catch((err: unknown) => {
          if (err instanceof Error && err.name !== 'NotAllowedError') return;
          failed('Your browser blocked the sound. Click Preview again.');
        });
      })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === 'AbortError') return;
        failed(err instanceof PreviewError ? err.message : 'The preview couldn’t be played.');
      });
  };

  const Icon = state === 'loading' ? Loader2 : state === 'playing' ? Square : Play;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={play}
          aria-label={state === 'idle' ? 'Preview this voice' : 'Stop the preview'}
          className={buttonClass('secondary', 'sm')}
        >
          <Icon className={`h-4 w-4 ${state === 'loading' ? 'animate-spin' : ''}`} aria-hidden />
          {state === 'idle' ? 'Preview' : 'Stop'}
        </button>
        <span className="text-xs text-[var(--color-fg-muted)]">
          {volume === 0
            ? 'Overlay volume is 0%, so the preview is silent.'
            : 'A short sample at this speed and volume.'}
        </span>
      </div>
      {error && (
        <p className="text-xs text-[var(--color-danger)]" role="alert">
          {error}
        </p>
      )}
      {note && (
        <p className="text-xs text-[var(--color-warning)]" role="status">
          {note}
        </p>
      )}
    </div>
  );
}

/**
 * Under the voice picker: whether the Amazon Polly voices work on this server,
 * what happens when they don't, and this month's usage.
 */
function PollyNote({ polly, pollyChosen }: { polly: TtsPollyInfo; pollyChosen: boolean }) {
  const tone = pollyChosen ? 'text-[var(--color-warning)]' : 'text-[var(--color-fg-muted)]';
  if (!polly.configured && polly.error) {
    // Turned off on purpose (the monthly limit is 0), not missing a key.
    return (
      <p className={`text-xs ${tone}`}>
        Amazon Polly voices are off on this server: {polly.error}. They’re read by {FALLBACK_NAME},
        the free built-in voice, instead.
      </p>
    );
  }
  if (!polly.configured) {
    return (
      <p className={`text-xs ${tone}`}>
        Amazon Polly voices need an AWS key on this server. Until one is added, they’re read by{' '}
        {FALLBACK_NAME}, the free built-in voice. Whoever runs the bot can add one
        (services/tts/README.md explains how).
      </p>
    );
  }
  const usage = (
    <span className="text-[var(--color-fg-muted)]">
      {ttsPollyUsageText(polly.monthChars, polly.limit)}. Amazon charges $
      {TTS_POLLY_USD_PER_MILLION_CHARS} per million characters.
    </span>
  );
  if (polly.ok === false) {
    return (
      <div className="flex flex-col gap-1 text-xs">
        <p className={tone}>
          Amazon Polly isn’t working right now{polly.error ? ` (${polly.error})` : ''}, so its
          voices are read by {FALLBACK_NAME} until it is.
        </p>
        {usage}
      </div>
    );
  }
  if (polly.limit > 0 && polly.monthChars >= polly.limit) {
    return (
      <div className="flex flex-col gap-1 text-xs">
        <p className={tone}>
          This month’s Amazon Polly limit is used up, so its voices are read by {FALLBACK_NAME}{' '}
          until next month (UTC).
        </p>
        {usage}
      </div>
    );
  }
  return <p className="text-xs">{usage}</p>;
}

function CardTitle({ title, hint }: { title: string; hint?: ReactNode }) {
  return (
    <div>
      <h3 className="text-sm font-semibold text-[var(--color-fg)]">{title}</h3>
      {hint && <p className="text-xs text-[var(--color-fg-muted)]">{hint}</p>}
    </div>
  );
}

function Usage({ items }: { items: string[] }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((item) => (
        <code
          key={item}
          className="rounded-md border border-[var(--color-line)] bg-[var(--color-surface-raised)] px-1.5 py-0.5 font-mono text-2xs text-[var(--color-fg-secondary)]"
        >
          {item}
        </code>
      ))}
    </div>
  );
}

/** One trigger (command, reward, bits, resub) with its own switch. */
function TriggerCard({
  title,
  enabled,
  onEnabled,
  children,
}: {
  title: string;
  enabled: boolean;
  onEnabled: (next: boolean) => void;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] p-4">
      <div className="flex items-center justify-between gap-3">
        <p
          className={`text-sm font-medium ${enabled ? 'text-[var(--color-fg)]' : 'text-[var(--color-fg-muted)]'}`}
        >
          {title}
        </p>
        <Switch checked={enabled} onChange={onEnabled} label={`Enable ${title}`} />
      </div>
      {children}
    </div>
  );
}

function Slider({
  value,
  onChange,
  min,
  max,
  step,
  format,
  label,
}: {
  value: number;
  onChange: (next: number) => void;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
  label: string;
}) {
  return (
    <div className="flex items-center gap-3">
      <input
        type="range"
        aria-label={label}
        className="min-w-0 flex-1 accent-[var(--color-accent)]"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="w-12 shrink-0 text-right text-sm tabular-nums text-[var(--color-fg-secondary)]">
        {format(value)}
      </span>
    </div>
  );
}

/** Blocked words from the text box: one per line or comma separated, no repeats. */
const parseWords = (text: string) => {
  const seen = new Set<string>();
  const words: string[] = [];
  for (const raw of text.split(/[\n,]+/)) {
    const word = raw.trim();
    if (!word || seen.has(word.toLowerCase())) continue;
    seen.add(word.toLowerCase());
    words.push(word);
  }
  return words;
};

/** A readable problem before the schema's generic ones. */
function ttsProblem(t: Tts): string | null {
  const checks: [label: string, value: number, min: number, max: number, decimal?: boolean][] = [
    ['Speed', t.speed, 0.7, 1.5, true],
    ['Volume', t.volume, 0, 100],
    ['Longest message', t.maxChars, 20, TWITCH_TTS_MAX_CHARS],
    ['Queue size', t.maxQueue, 1, 50],
    ['Expire after', t.maxAgeMinutes, 1, 120],
    ['Longest clip', t.maxSeconds, 5, 120],
    ['Per-viewer cooldown', t.userCooldown, 0, 3600],
    ['!tts cost', t.command.cost, 0, TWITCH_POINTS_MAX],
    ['Reward cost', t.reward.cost, 1, 1_000_000],
    ['Reward cooldown', t.reward.cooldown, 0, 3600],
    ['Minimum bits', t.bits.min, 1, 1_000_000],
    ['Stream pet text', t.pet.maxChars, 10, TWITCH_TTS_PET_MAX_CHARS],
  ];
  for (const [label, value, min, top, decimal] of checks) {
    if (!Number.isFinite(value) || (!decimal && !Number.isInteger(value))) {
      return `${label}: enter a ${decimal ? 'number' : 'whole number'}.`;
    }
    if (value < min || value > top) {
      return `${label}: use ${min.toLocaleString('en-US')} to ${top.toLocaleString('en-US')}.`;
    }
  }
  const title = t.reward.title.trim();
  if (!title) return 'Give the channel point reward a name.';
  if (title.length > 45) return 'Reward name: up to 45 characters.';
  if (t.blockedWords.length > 200) return 'Up to 200 blocked words.';
  const long = t.blockedWords.find((word) => word.length > 50);
  if (long) return `Blocked word “${long.slice(0, 20)}…” is too long (50 characters at most).`;
  if (t.blockedUsers.length > 500) return 'Up to 500 blocked users.';
  return null;
}

export function TtsEditor({
  guildId,
  config,
  overlayUrl,
  rewardAccess,
  polly,
  siteUrl,
  queueUrl = null,
  siteAccess,
  queueModCheck,
  status,
  waiting,
  waitingCount = 0,
  footer,
}: {
  guildId: string;
  config: TwitchChatConfig;
  overlayUrl: string;
  rewardAccess: TtsRewardAccess;
  /** Whether the Amazon Polly voices work here, and this month's usage. */
  polly: TtsPollyInfo;
  /** The viewer site's TTS page (https://…/c/<channel>/tts), or null without a channel. */
  siteUrl: string | null;
  /** The mods' approval page (https://…/c/<channel>/tts/queue), or null without a channel. */
  queueUrl?: string | null;
  /** What the broadcaster's token lets the bot check for website TTS (bans, AutoMod, roles). */
  siteAccess: ViewerSiteAccess;
  /** Whether the mods' approval page can tell who the mods are (the broadcaster token's mod scope). */
  queueModCheck: TtsModCheck;
  /** What's connected, over the tabs. */
  status?: ReactNode;
  /** The Waiting tab: the queue as it is right now. */
  waiting?: ReactNode;
  waitingCount?: number;
  footer?: ReactNode;
}) {
  const [tab, setTab] = useState<TabId>('waiting');
  // Hidden, not unmounted: what was typed and a playing preview stay as they are.
  const panel = (id: TabId) => ({
    id: `tts-panel-${id}`,
    role: 'tabpanel',
    'aria-labelledby': `tts-tab-${id}`,
    hidden: tab !== id,
    className: 'tab-panel',
  });
  const dash = useDashboardPath();
  const {
    value: tts,
    update,
    bar,
  } = useSection(
    guildId,
    'tts',
    config.tts,
    (next) => {
      const problem =
        ttsProblem(next) ?? twitchChatConfigProblems({ ...config, tts: next })[0] ?? null;
      if (problem) setTab(tabOfProblem(problem));
      return problem;
    },
    (next) => ({
      ...next,
      reward: { ...next.reward, title: next.reward.title.trim() },
      pet: { ...next.pet, command: cleanPetCommand(next.pet.command) },
      blockedWords: parseWords(next.blockedWords.join('\n')),
    }),
  );
  const [wordsText, setWordsText] = useState(tts.blockedWords.join('\n'));
  const [login, setLogin] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [syncing, startSync] = useTransition();
  const [syncResult, setSyncResult] = useState<{ ok: boolean; message: string } | null>(null);

  const set = <K extends keyof Tts>(key: K, next: Tts[K]) =>
    update((prev) => ({ ...prev, [key]: next }));
  const patch = <K extends 'command' | 'reward' | 'bits' | 'resub' | 'web' | 'pet'>(
    key: K,
    change: Partial<Tts[K]>,
  ) => update((prev) => ({ ...prev, [key]: { ...prev[key], ...change } }));

  const currency = config.points.name.trim() || 'points';
  const pointsOff = !config.points.enabled;

  const addBlockedUsers = () => {
    const names = login
      .toLowerCase()
      .split(/[\s,]+/)
      .map((n) => n.replace(/^@/, ''))
      .filter(Boolean);
    if (names.length === 0) return;
    const bad = names.find((n) => !LOGIN.test(n));
    if (bad) {
      setLoginError(`“${bad}” isn’t a Twitch username.`);
      return;
    }
    const merged = [...new Set([...tts.blockedUsers, ...names])];
    if (merged.length > 500) {
      setLoginError('Up to 500 blocked users.');
      return;
    }
    set('blockedUsers', merged);
    setLogin('');
    setLoginError(null);
  };

  const syncReward = () =>
    startSync(async () => {
      const result = await syncTtsReward(guildId);
      setSyncResult({ ok: result.ok, message: result.message });
      // Keep the id in this form too, so the next save doesn't wipe it.
      if (result.ok && result.rewardId) patch('reward', { rewardId: result.rewardId });
    });

  return (
    <div className="pg-voice">
      <PageHeader
        title="Text to speech"
        description="Viewers’ messages are read aloud on your stream."
        actions={
          <label className="onoff">
            {tts.enabled ? 'On' : 'Off'}
            <Switch
              checked={tts.enabled}
              onChange={(enabled) => set('enabled', enabled)}
              label="Text to speech"
            />
          </label>
        }
      />
      {status}

      <div
        className="n-tabs"
        role="tablist"
        aria-label="Text to speech"
        onKeyDown={(e) => {
          const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
          // The page's motion layer also moves tabs with the arrows: don't step a second time.
          if (!step || e.defaultPrevented) return;
          e.preventDefault();
          const index = TABS.findIndex(([id]) => id === tab);
          const [id] = TABS[(index + step + TABS.length) % TABS.length] ?? TABS[0];
          setTab(id);
          document.getElementById(`tts-tab-${id}`)?.focus();
        }}
      >
        <span className="marker" data-marker="on" aria-hidden />
        {TABS.map(([id, name]) => (
          <button
            key={id}
            id={`tts-tab-${id}`}
            type="button"
            className="n-tab"
            role="tab"
            aria-selected={tab === id}
            aria-controls={`tts-panel-${id}`}
            tabIndex={tab === id ? 0 : -1}
            onClick={() => setTab(id)}
          >
            {name}
            {id === 'waiting' && waitingCount > 0 && (
              <span className="n-badge num">{waitingCount}</span>
            )}
          </button>
        ))}
      </div>

      <div {...panel('waiting')}>{waiting}</div>

      <div {...panel('voices')}>
        <GlassCard className="flex flex-col gap-4 p-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="flex flex-col gap-2">
              <Field label="Voice">
                <select
                  className={inputClass}
                  value={tts.voice}
                  onChange={(e) => set('voice', e.target.value as TwitchTtsVoice)}
                >
                  <optgroup label="Classic stream voices (Amazon Polly)">
                    {POLLY_VOICES.map((voice) => (
                      <option key={voice.id} value={voice.id}>
                        {polly.configured
                          ? voice.label
                          : `${voice.label} (${polly.error ? 'turned off' : 'needs AWS key'})`}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Free built-in voices">
                    {PIPER_VOICES.map((voice) => (
                      <option key={voice.id} value={voice.id}>
                        {voice.label}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </Field>
              <PollyNote
                polly={polly}
                pollyChosen={ttsVoiceInfo(tts.voice)?.provider === 'polly'}
              />
              <VoicePreview
                guildId={guildId}
                voice={tts.voice}
                speed={tts.speed}
                volume={tts.volume}
                announceName={tts.announceName}
              />
            </div>
            <Field label="Speed">
              <Slider
                label="Speed"
                value={tts.speed}
                min={0.7}
                max={1.5}
                step={0.05}
                format={(v) => `${v.toFixed(2)}×`}
                onChange={(speed) => set('speed', Math.round(speed * 100) / 100)}
              />
            </Field>
            <Field label="Overlay volume">
              <Slider
                label="Overlay volume"
                value={tts.volume}
                min={0}
                max={100}
                step={1}
                format={(v) => `${v}%`}
                onChange={(volume) => set('volume', volume)}
              />
            </Field>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <ToggleRow
              title="Say who sent it"
              description="Reads “name says:” first, so nobody can pretend to be someone else."
              checked={tts.announceName}
              onChange={(announceName) => set('announceName', announceName)}
            />
            <ToggleRow
              title="Read other languages"
              description={`Messages in ${TWITCH_TTS_LANGUAGE_NAMES} are read by an Amazon Polly voice that speaks them, after your voice says the name (they count toward the Polly limit). ${
                polly.configured
                  ? 'Off: your voice reads them, and English voices can’t, so they come out silent or garbled.'
                  : polly.error
                    ? `Amazon Polly is off on this server: ${polly.error}. Until then your voice reads them, silent or garbled.`
                    : 'This needs an AWS key on this server; until then your voice reads them, silent or garbled.'
              }`}
              checked={tts.otherLanguages}
              onChange={(otherLanguages) => set('otherLanguages', otherLanguages)}
            />
          </div>
        </GlassCard>
      </div>

      <div {...panel('who')}>
        <p className="n-hint about">
          With !tts (paid with points), the viewer website, a channel point reward, bits cheers or
          resub messages, in a free voice that runs on this server or a classic Amazon Polly voice
          like Brian. Mods can type !tts skip, pause, resume or clear in chat.
        </p>
        <GlassCard className="flex flex-col gap-4 p-5">
          <CardTitle
            title="What triggers it"
            hint="Turn on any mix. Every trigger shares the limits and filters below."
          />
          <div className="grid gap-3 lg:grid-cols-2">
            <TriggerCard
              title="!tts command"
              enabled={tts.command.enabled}
              onEnabled={(enabled) => patch('command', { enabled })}
            >
              <Usage
                items={['!tts hello chat', '!tts skip', '!tts pause', '!tts resume', '!tts clear']}
              />
              <p className="text-xs text-[var(--color-fg-muted)]">
                Viewers pay with loyalty points; mods can skip, pause, resume or clear. Permission
                and cooldown are on{' '}
                <Link
                  href={dash(guildId, '/twitch/defaults')}
                  className="text-[var(--color-fg-secondary)] hover:underline"
                >
                  Default Commands
                </Link>
                .
              </p>
              <Field label={`Cost (${currency})`} hint="0 = free. Refunded if it’s never read.">
                <NumberInput
                  value={tts.command.cost}
                  min={0}
                  max={TWITCH_POINTS_MAX}
                  onChange={(cost) => patch('command', { cost })}
                />
              </Field>
              {pointsOff && tts.command.cost > 0 && (
                <p className="text-xs text-[var(--color-warning)]">
                  Loyalty points are off. Turn them on on the{' '}
                  <Link href={dash(guildId, '/twitch/points')} className="underline">
                    Points page
                  </Link>{' '}
                  or set the cost to 0.
                </p>
              )}
            </TriggerCard>

            <TriggerCard
              title="Channel point reward"
              enabled={tts.reward.enabled}
              onEnabled={(enabled) => patch('reward', { enabled })}
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <Field label="Reward name" hint="Up to 45 characters.">
                    <input
                      className={inputClass}
                      value={tts.reward.title}
                      maxLength={45}
                      onChange={(e) => patch('reward', { title: e.target.value })}
                    />
                  </Field>
                </div>
                <Field label="Cost (channel points)">
                  <NumberInput
                    value={tts.reward.cost}
                    min={1}
                    max={1_000_000}
                    onChange={(cost) => patch('reward', { cost })}
                  />
                </Field>
                <Field label="Cooldown (seconds)" hint="Channel-wide; 0 = none.">
                  <NumberInput
                    value={tts.reward.cooldown}
                    min={0}
                    max={3600}
                    onChange={(cooldown) => patch('reward', { cooldown })}
                  />
                </Field>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-fg-muted)]">
                {tts.reward.rewardId ? (
                  <>
                    <Badge tone="purple">made by the bot</Badge>
                    <span className="min-w-0 break-all font-mono">{tts.reward.rewardId}</span>
                    <button
                      type="button"
                      onClick={() => patch('reward', { rewardId: null })}
                      className="text-[var(--color-fg-muted)] hover:text-[var(--color-danger)]"
                    >
                      Forget it
                    </button>
                  </>
                ) : (
                  <span>
                    Not made by the bot yet. Until it is, any reward with this exact name is read
                    out.
                  </span>
                )}
              </div>
              {rewardAccess !== 'ok' && (
                <p className="text-xs text-[var(--color-warning)]">
                  {rewardAccess === 'missing'
                    ? 'Connect the broadcaster on the Overview page so the bot can make the reward.'
                    : 'Reconnect the broadcaster on the Overview page to let the bot manage rewards.'}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={syncing || rewardAccess !== 'ok'}
                  onClick={syncReward}
                  className={buttonClass('secondary', 'sm')}
                >
                  <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
                  {tts.reward.rewardId ? 'Update reward on Twitch' : 'Create reward on Twitch'}
                </button>
                <span className="text-xs text-[var(--color-fg-muted)]">
                  Save your changes first.
                </span>
              </div>
              {syncResult && (
                <p
                  className={`text-xs ${syncResult.ok ? 'text-[var(--color-success)]' : 'text-[var(--color-danger)]'}`}
                >
                  {syncResult.message}
                </p>
              )}
              <p className="text-xs text-[var(--color-fg-muted)]">
                A reward the bot makes is refunded automatically when a message is refused, skipped
                or expires, and marked done once it’s read. A reward you made yourself on Twitch
                also works (matched by name), but Twitch only lets the app that made a reward refund
                it, so mods must refund those by hand. Channel points need Twitch Affiliate or
                Partner.
              </p>
            </TriggerCard>

            <TriggerCard
              title="Bits cheers"
              enabled={tts.bits.enabled}
              onEnabled={(enabled) => patch('bits', { enabled })}
            >
              <Field label="Minimum bits" hint="Cheers with fewer bits aren’t read out.">
                <NumberInput
                  value={tts.bits.min}
                  min={1}
                  max={1_000_000}
                  onChange={(min) => patch('bits', { min })}
                />
              </Field>
            </TriggerCard>

            <TriggerCard
              title="Resub messages"
              enabled={tts.resub.enabled}
              onEnabled={(enabled) => patch('resub', { enabled })}
            >
              <p className="text-xs text-[var(--color-fg-muted)]">
                Reads the message viewers share when they resubscribe (only if they wrote one).
              </p>
            </TriggerCard>
          </div>
        </GlassCard>

        <TtsWebCard
          guildId={guildId}
          config={config}
          tts={tts}
          onChange={(web) => set('web', web)}
          siteUrl={siteUrl}
          siteAccess={siteAccess}
          pollyReady={polly.configured && polly.ok !== false}
        />
      </div>

      <div {...panel('limits')}>
        <GlassCard className="flex flex-col gap-4 p-5">
          <div className="grid gap-2 sm:grid-cols-2">
            <ToggleRow
              title="Only while live"
              description="Messages are refused (and refunded) while offline. Tests always work."
              checked={tts.liveOnly}
              onChange={(liveOnly) => set('liveOnly', liveOnly)}
            />
            <ToggleRow
              title="Mods approve each message"
              description="New messages wait on the Waiting tab, and on the mod approval page, until someone approves them."
              checked={tts.requireApproval}
              onChange={(requireApproval) => set('requireApproval', requireApproval)}
            />
          </div>
          {tts.requireApproval &&
            queueUrl &&
            // The page itself only opens with TTS on and the viewer website switched on.
            (ttsQueueOpen({ channel: config.channel, rewards: config.rewards, tts }) ? (
              <CopyField
                label="Mod approval page"
                value={queueUrl}
                hint={`Share this with your mods. They sign in with Twitch there to listen to, approve or reject messages before they play. Only you and your Twitch mods can use it.${
                  queueModCheck === 'ok'
                    ? ''
                    : queueModCheck === 'reconnect'
                      ? ' Until you reconnect the broadcaster on the Overview page, only you can (mods can’t be checked yet).'
                      : ' Connect the broadcaster on the Overview page first: until then nobody can use it.'
                }`}
              />
            ) : (
              <p className="text-xs text-[var(--color-fg-muted)]">
                {!config.rewards.viewerSite
                  ? 'Switch on the viewer website on the Rewards page to give your mods an approval page. Until then, messages wait on the Waiting tab.'
                  : 'Switch on TTS (and save) to give your mods an approval page.'}
              </p>
            ))}
          <div className="max-w-xs">
            <Field label="Longest message (characters)" hint="Longer ones are cut at a word.">
              <NumberInput
                value={tts.maxChars}
                min={20}
                max={TWITCH_TTS_MAX_CHARS}
                onChange={(maxChars) => set('maxChars', maxChars)}
              />
            </Field>
          </div>
        </GlassCard>
        <GlassCard className="flex flex-col gap-4 p-5">
          <CardTitle
            title="Limits"
            hint="Anything refused, skipped or expired is refunded (points, and channel points for a reward the bot made)."
          />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Queue size" hint="Waiting plus playing.">
              <NumberInput
                value={tts.maxQueue}
                min={1}
                max={50}
                onChange={(maxQueue) => set('maxQueue', maxQueue)}
              />
            </Field>
            <Field label="Expire after (minutes)" hint="Unplayed messages are dropped.">
              <NumberInput
                value={tts.maxAgeMinutes}
                min={1}
                max={120}
                onChange={(maxAgeMinutes) => set('maxAgeMinutes', maxAgeMinutes)}
              />
            </Field>
            <Field label="Longest clip (seconds)" hint="Longer clips are refused.">
              <NumberInput
                value={tts.maxSeconds}
                min={5}
                max={120}
                onChange={(maxSeconds) => set('maxSeconds', maxSeconds)}
              />
            </Field>
            <Field label="Per-viewer cooldown (s)" hint="Across all triggers.">
              <NumberInput
                value={tts.userCooldown}
                min={0}
                max={3600}
                onChange={(userCooldown) => set('userCooldown', userCooldown)}
              />
            </Field>
          </div>
        </GlassCard>

        <GlassCard className="flex flex-col gap-4 p-5">
          <CardTitle
            title="Filters"
            hint={
              <>
                Links, emotes, symbol spam and long numbers are cleaned up automatically, and the
                channel’s{' '}
                <Link
                  href={dash(guildId, '/twitch/blocked-terms')}
                  className="text-[var(--color-fg-secondary)] hover:underline"
                >
                  Blocked Terms
                </Link>{' '}
                apply too.
              </>
            }
          />
          <Field
            label="Blocked words"
            hint="One per line. Matched loosely (inside other words, ignoring accents, spaces and look-alike numbers), so a message with one is refused."
          >
            <textarea
              className={`${inputClass} resize-y font-mono`}
              rows={4}
              value={wordsText}
              onChange={(e) => {
                setWordsText(e.target.value);
                set('blockedWords', parseWords(e.target.value));
              }}
            />
          </Field>
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium text-[var(--color-fg-secondary)]">Blocked users</p>
            <div className="flex flex-wrap gap-1.5">
              {tts.blockedUsers.length === 0 && (
                <span className="text-sm text-[var(--color-fg-muted)]">Nobody is blocked.</span>
              )}
              {tts.blockedUsers.map((name) => (
                <span
                  key={name}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--color-line)] bg-[var(--color-surface-raised)] py-0.5 pl-2 pr-1 font-mono text-xs text-[var(--color-fg-secondary)]"
                >
                  {name}
                  <button
                    type="button"
                    aria-label={`Unblock ${name}`}
                    onClick={() =>
                      set(
                        'blockedUsers',
                        tts.blockedUsers.filter((n) => n !== name),
                      )
                    }
                    className="rounded p-0.5 text-[var(--color-fg-muted)] hover:text-[var(--color-danger)]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                className={`${inputClass} max-w-xs font-mono`}
                value={login}
                placeholder="username"
                onChange={(e) => {
                  setLogin(e.target.value);
                  setLoginError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addBlockedUsers();
                  }
                }}
              />
              <button
                type="button"
                onClick={addBlockedUsers}
                className={buttonClass('secondary', 'md')}
              >
                Block
              </button>
            </div>
            {loginError && <p className="text-sm text-[var(--color-danger)]">{loginError}</p>}
            <p className="text-xs text-[var(--color-fg-muted)]">
              Accounts ignored on the Points page can’t use TTS either.
            </p>
          </div>
        </GlassCard>
      </div>

      <div {...panel('setup')}>
        <TtsPetCard
          guildId={guildId}
          pet={tts.pet}
          saved={config.tts.pet}
          onChange={(change) => patch('pet', change)}
        />
        <GlassCard className="flex flex-col gap-4 p-5">
          <CardTitle title="OBS setup" />
          <OverlayLinkField
            guildId={guildId}
            purpose="tts"
            label="OBS overlay"
            value={overlayUrl}
            hint="Add a Browser Source in OBS with this address. Keep it secret: anyone with it can play the queue."
          />
          <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm text-[var(--color-fg-secondary)]">
            <li>Set the size to fit the caption, e.g. width 1920 and height 300.</li>
            <li>
              Tick <span className="text-[var(--color-fg)]">Control audio via OBS</span>, so TTS
              gets its own mixer fader.
            </li>
            <li>
              In Advanced Audio Properties set the source to{' '}
              <span className="text-[var(--color-fg)]">Monitor and Output</span> so you hear it too
              (and pick a monitoring device in Settings → Audio).
            </li>
            <li>
              Leave <span className="text-[var(--color-fg)]">Shutdown source when not visible</span>{' '}
              and{' '}
              <span className="text-[var(--color-fg)]">
                Refresh browser when scene becomes active
              </span>{' '}
              off.
            </li>
            <li>
              Add it to every scene where TTS should be heard (a nested “Alerts” scene makes that
              easy).
            </li>
          </ol>
          <div className="flex flex-col gap-1.5">
            <p className="text-xs text-[var(--color-fg-muted)]">
              Add these to the end of the link to style it:
            </p>
            <Usage
              items={[
                '&size=32',
                '&color=ffffff',
                '&position=top',
                '&align=left',
                '&caption=0 (sound only)',
              ]}
            />
            <p className="text-xs text-[var(--color-fg-muted)]">
              Start the first one with ? instead of &amp;, e.g. …?size=40&amp;align=left. The
              overlay is invisible while nothing is playing.
            </p>
          </div>
        </GlassCard>
      </div>

      <SaveDock>{bar}</SaveDock>
      {footer}
    </div>
  );
}
