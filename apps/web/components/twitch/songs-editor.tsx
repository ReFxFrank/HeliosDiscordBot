'use client';

import { useEffect, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { SkipForward, Trash2 } from 'lucide-react';
import type { TwitchChatConfig } from '@refx/shared';
import { songQueueAction } from '../../lib/twitch-chat-actions';
import { GlassCard } from '../ui/glass-card';
import { Field } from '../ui/form';
import { Art } from '../pond/art';
import { OverlayLinkField } from './overlay-link-field';
import { CopyField, NumberInput, PermissionSelect, ToggleRow, useSection } from './ui';
import { buttonClass } from '../ui/button';
import { noRepeat, useSwapGuard } from './use-swap-guard';
import './songs.css';

/** How often an open page asks what is playing. */
const SONGS_REFRESH_MS = 5000;

export interface SongItem {
  id: string;
  title: string;
  videoId: string;
  durationSeconds: number;
  requestedBy: string;
}

function clock(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = String(seconds % 60).padStart(2, '0');
  return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** A record player: the sleeve's facts beside a record that turns while it plays. */
function Turntable({
  song,
  tag,
  live = false,
  children,
}: {
  song: SongItem | null;
  tag: string;
  live?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={live ? 'deck live' : 'deck'}>
      <svg viewBox="0 0 280 240" aria-hidden="true">
        {song && (
          <g className="record">
            <circle cx="118" cy="120" r="108" fill="#3a2620" stroke="#2b1a15" strokeWidth="4" />
            <circle cx="118" cy="120" r="86" fill="none" stroke="#5a4038" strokeWidth="2" />
            <circle cx="118" cy="120" r="66" fill="none" stroke="#5a4038" strokeWidth="2" />
            <path d="M118 120 54 40a104 104 0 0 1 34-20Z" fill="#fffaf0" opacity="0.13" />
            <circle
              cx="118"
              cy="120"
              r="40"
              fill={live ? '#b9a0d8' : '#9cc7d6'}
              stroke="#2b1a15"
              strokeWidth="3"
            />
            <circle cx="118" cy="98" r="7" fill="#fffaf0" />
            <circle cx="118" cy="120" r="5" fill="#fffaf0" stroke="#2b1a15" strokeWidth="2" />
          </g>
        )}
        {!song && (
          <circle cx="118" cy="120" r="100" fill="#e9a595" stroke="#4a2c24" strokeWidth="4" />
        )}
        <g className="arm" data-on={live && song !== null}>
          <path d="M254 36V150l-6 24" fill="none" stroke="#4a2c24" strokeWidth="12" />
          <path d="M254 36V150l-6 24" fill="none" stroke="#fffaf0" strokeWidth="4" />
          <rect x="238" y="166" width="20" height="30" rx="6" fill="#9b4a3c" />
        </g>
        <circle cx="254" cy="36" r="20" fill="#f3c969" stroke="#4a2c24" strokeWidth="4" />
      </svg>
      <div className="tune">
        <span className="tag">{tag}</span>
        {song ? (
          <>
            <a href={`https://youtu.be/${song.videoId}`} target="_blank" rel="noreferrer">
              {song.title}
            </a>
            <small>
              {clock(song.durationSeconds)} · requested by {song.requestedBy}
            </small>
          </>
        ) : (
          <p>{children}</p>
        )}
      </div>
    </div>
  );
}

export function SongsEditor({
  guildId,
  config,
  playing,
  queue,
  volume,
  playerUrl,
  queueUrl,
}: {
  guildId: string;
  config: TwitchChatConfig;
  playing: SongItem | null;
  queue: SongItem[];
  volume: number;
  playerUrl: string;
  queueUrl: string;
}) {
  const router = useRouter();
  const { value: songs, update, bar } = useSection(guildId, 'songs', config.songs);
  const [vol, setVol] = useState(volume);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const act = (action: 'remove' | 'skip' | 'clear' | 'volume', value?: string | number) =>
    startTransition(async () => {
      try {
        const result = await songQueueAction(guildId, action, value);
        setError(result.ok ? null : (result.error ?? 'Something went wrong.'));
      } catch {
        setError('Couldn’t reach the dashboard. Try again in a moment.');
      }
      router.refresh();
    });
  const nowMoved = useSwapGuard(playing ? [playing] : []);
  const queueMoved = useSwapGuard(queue);

  // Songs start and end by themselves: keep the desk current while it is open.
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') router.refresh();
    }, SONGS_REFRESH_MS);
    return () => clearInterval(timer);
  }, [router]);

  const next = queue[0] ?? null;
  const total = queue.reduce((sum, song) => sum + song.durationSeconds, 0);
  const sendVolume = () => act('volume', vol);

  return (
    <div className="pg-songs" onKeyDown={noRepeat}>
      {error && (
        <p className="text-sm text-[var(--color-danger)]" role="alert">
          {error}
        </p>
      )}
      <section className="booth" data-in="rise" aria-label="Now playing">
        <span className="dj" aria-hidden="true">
          <Art n="frog" wear="headphones" />
        </span>
        <div className="desk">
          <Turntable song={playing} tag="Playing" live>
            {!playing && 'Nothing is playing. The OBS player starts the next song on its own.'}
          </Turntable>
          <div className="mix">
            <label>
              <b className="num">{vol}</b>
              <span>Volume</span>
              <input
                type="range"
                min={0}
                max={100}
                value={vol}
                onChange={(e) => setVol(Number(e.target.value))}
                onMouseUp={sendVolume}
                onTouchEnd={sendVolume}
                onKeyUp={(e) => /^(Arrow|Page|Home|End)/.test(e.key) && sendVolume()}
              />
            </label>
            <button
              type="button"
              className="skip"
              disabled={pending || !playing}
              onClick={(e) => playing && !nowMoved(e.detail) && act('skip', playing.id)}
            >
              <SkipForward className="h-5 w-5" aria-hidden /> Skip
            </button>
          </div>
          <Turntable song={next} tag="Up next">
            {!next && 'The queue is empty.'}
          </Turntable>
        </div>
      </section>

      <div className="duo">
        <section className="n-card">
          <div className="n-card-h">
            <div>
              <h2 className="n-h3">Queue ({queue.length})</h2>
              {queue.length > 0 && (
                <p className="n-hint">About {Math.max(1, Math.round(total / 60))} minutes</p>
              )}
            </div>
            {queue.length > 0 && (
              <button
                type="button"
                disabled={pending}
                onClick={() => window.confirm('Clear the whole queue?') && act('clear')}
                className={buttonClass('ghost', 'sm')}
              >
                Clear queue
              </button>
            )}
          </div>
          {queue.length === 0 && <p className="none">Songs asked for with !sr line up here.</p>}
          <ol>
            {queue.map((song, index) => (
              <li key={song.id}>
                <span className="num">{index + 1}</span>
                <div className="min-w-0">
                  <a href={`https://youtu.be/${song.videoId}`} target="_blank" rel="noreferrer">
                    {song.title}
                  </a>
                  <small>{song.requestedBy}</small>
                </div>
                <span className="num">{clock(song.durationSeconds)}</span>
                <button
                  type="button"
                  aria-label="Remove"
                  disabled={pending}
                  onClick={(e) => !queueMoved(e.detail) && act('remove', song.id)}
                  className="bin"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ol>
        </section>

        <GlassCard className="flex flex-col gap-4 self-start p-5">
          <ToggleRow
            title="Song requests"
            description="Viewers add YouTube songs with !sr; the OBS player below plays them."
            checked={songs.enabled}
            onChange={(enabled) => update((prev) => ({ ...prev, enabled }))}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Who can request">
              <PermissionSelect
                value={songs.permission}
                onChange={(permission) => update((p) => ({ ...p, permission }))}
              />
            </Field>
            <Field label="Longest song (seconds)">
              <NumberInput
                value={songs.maxDurationSeconds}
                min={30}
                max={10_800}
                onChange={(maxDurationSeconds) => update((p) => ({ ...p, maxDurationSeconds }))}
              />
            </Field>
            <Field label="Songs per person in the queue">
              <NumberInput
                value={songs.maxPerUser}
                min={1}
                max={50}
                onChange={(maxPerUser) => update((p) => ({ ...p, maxPerUser }))}
              />
            </Field>
            <Field label="Queue size">
              <NumberInput
                value={songs.maxQueue}
                min={1}
                max={500}
                onChange={(maxQueue) => update((p) => ({ ...p, maxQueue }))}
              />
            </Field>
            <Field label="Votes to skip (!voteskip)">
              <NumberInput
                value={songs.voteSkipVotes}
                min={1}
                max={100}
                onChange={(voteSkipVotes) => update((p) => ({ ...p, voteSkipVotes }))}
              />
            </Field>
            <Field label="Starting volume">
              <NumberInput
                value={songs.volume}
                min={0}
                max={100}
                onChange={(volume) => update((p) => ({ ...p, volume }))}
              />
            </Field>
          </div>
          <div className="grid gap-2">
            <ToggleRow
              title="Allow search"
              description="!sr song name finds the first YouTube result."
              checked={songs.allowSearch}
              onChange={(allowSearch) => update((p) => ({ ...p, allowSearch }))}
            />
            <ToggleRow
              title="Only while live"
              checked={songs.liveOnly}
              onChange={(liveOnly) => update((p) => ({ ...p, liveOnly }))}
            />
          </div>
          {bar}
        </GlassCard>
      </div>

      <GlassCard className="grid items-start gap-5 p-5 md:grid-cols-2">
        <OverlayLinkField
          guildId={guildId}
          purpose="player"
          label="OBS player"
          value={playerUrl}
          hint="Add a Browser Source in OBS with this address (any size; it can sit off-screen). Keep it secret: anyone with it controls the player."
        />
        <CopyField
          label="Public queue page"
          value={queueUrl}
          hint="What !queue links to. Safe to share."
        />
      </GlassCard>
    </div>
  );
}
