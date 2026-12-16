'use client';

import { useRef, useState } from 'react';
import { ListRestart, Loader2, Play, Trash2, Upload } from 'lucide-react';
import {
  MEDIA_AUDIO_ACCEPT,
  MEDIA_AUDIO_MAX_BYTES,
  TWITCH_BONK_MAX_SOUNDS,
  bonkSoundPath,
  formatBytes,
  type TwitchBonkConfig,
  type TwitchBonkSoundFile,
  type TwitchBonkSoundRef,
} from '@refx/shared';
import { playBonkSoundRef } from '../../lib/bonk-sounds';
import { Field, inputClass } from '../ui/form';
import { EmptyState } from '../ui/empty-state';
import { buttonClass } from '../ui/button';
import { ToggleRow, newId } from './ui';
import {
  addBonkSound,
  bonkCustomSoundRef,
  bonkSoundFileProblem,
  bonkSoundGroups,
  bonkSoundLabel,
  bonkSoundDeleteNote,
  bonkSoundName,
  bonkSoundSilent,
  bonkSoundUses,
  bonkSoundUsesText,
  patchBonkSound,
  removeBonkSound,
  setAllItemsToDefaultSound,
  type BonkUpdate,
} from './bonk-form';

/** What a ▶ preview needs to sound like the overlay. */
export interface BonkSoundContext {
  sounds: TwitchBonkSoundFile[];
  defaultSound: TwitchBonkConfig['defaultSound'];
  /** The overlay volume (0–100). */
  volume: number;
  varyPitch: boolean;
}

/**
 * Play a sound choice the way the overlay would. Resolves true when an
 * uploaded sound wouldn't load (something else played instead). Never rejects.
 */
export async function previewBonkSound(
  ref: TwitchBonkSoundRef,
  context: BonkSoundContext,
  varyPitch = context.varyPitch,
): Promise<boolean> {
  try {
    const result = await playBonkSoundRef(ref, {
      sounds: context.sounds.map((sound) => ({
        id: sound.id,
        url: bonkSoundPath(sound.url) ?? sound.url,
        volume: sound.volume,
      })),
      defaultSound: context.defaultSound,
      volume: context.volume,
      varyPitch,
    });
    return result.failed;
  } catch {
    return true;
  }
}

const LOAD_FAILED = 'That sound wouldn’t load. Try uploading it again.';

function PlayButton({
  label,
  disabled,
  volume,
  onPlay,
}: {
  label: string;
  disabled?: boolean;
  volume: number;
  /** Resolves true when the sound wouldn't load. */
  onPlay: () => Promise<boolean>;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => {
        void onPlay().then(setFailed);
      }}
      aria-label={failed ? `${label}. ${LOAD_FAILED}` : label}
      title={failed ? LOAD_FAILED : volume === 0 ? 'Volume is 0%, so this is silent.' : label}
      className={`grid w-9 shrink-0 place-items-center rounded-lg border disabled:opacity-40 ${
        failed
          ? 'border-[var(--color-danger)]/60 text-[var(--color-danger)]'
          : 'border-[var(--color-line)] text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]'
      }`}
    >
      <Play className="h-3.5 w-3.5" />
    </button>
  );
}

/** A grouped sound select with a ▶ preview next to it. */
export function BonkSoundPicker({
  value,
  onChange,
  context,
  forItem,
  label,
  className = inputClass,
}: {
  value: TwitchBonkSoundRef;
  onChange: (next: TwitchBonkSoundRef) => void;
  context: BonkSoundContext;
  /** Item selects offer "Default hit sound"; the default's own select doesn't. */
  forItem: boolean;
  label: string;
  className?: string;
}) {
  const groups = bonkSoundGroups(context.sounds, { forItem, current: value });
  const name = bonkSoundLabel(value, context.sounds);
  return (
    <div className="flex gap-1">
      <select
        className={`${className} min-w-0 flex-1`}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(e.target.value as TwitchBonkSoundRef)}
      >
        {groups.map((group) => (
          <optgroup key={group.label} label={group.label}>
            {group.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <PlayButton
        // A new choice starts with a fresh button (no "wouldn't load" left from the last one).
        key={value}
        label={`Play ${name}`}
        volume={context.volume}
        disabled={bonkSoundSilent(value, context.defaultSound)}
        onPlay={() => previewBonkSound(value, context)}
      />
    </div>
  );
}

function SoundRow({
  sound,
  usedBy,
  context,
  onChange,
  onRemove,
}: {
  sound: TwitchBonkSoundFile;
  /** "Not used yet", "Used by 2 items", … */
  usedBy: string;
  context: BonkSoundContext;
  onChange: (change: Partial<Omit<TwitchBonkSoundFile, 'id'>>) => void;
  onRemove: () => void;
}) {
  const name = sound.name.trim() || 'this sound';
  return (
    <div className="grid items-center gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] px-3 py-2.5 md:grid-cols-[1fr_220px_auto]">
      <div className="flex min-w-0 flex-col gap-1">
        <input
          className={`${inputClass} px-2 py-1.5`}
          value={sound.name}
          maxLength={40}
          aria-label="Sound name"
          placeholder="Sound name"
          onChange={(e) => onChange({ name: e.target.value })}
        />
        <span className="text-2xs text-[var(--color-fg-muted)]">{usedBy}</span>
      </div>
      <div className="flex items-center gap-3">
        <input
          type="range"
          aria-label={`${name} volume`}
          className="min-w-0 flex-1 accent-[var(--color-accent)]"
          min={0}
          max={100}
          step={1}
          value={Number.isFinite(sound.volume) ? sound.volume : 100}
          onChange={(e) => onChange({ volume: Number(e.target.value) })}
        />
        <span className="w-11 shrink-0 text-right text-sm tabular-nums text-[var(--color-fg-secondary)]">
          {Number.isFinite(sound.volume) ? `${sound.volume}%` : '–'}
        </span>
      </div>
      <div className="flex items-center gap-1">
        <PlayButton
          label={`Play ${name}`}
          volume={context.volume}
          onPlay={() => previewBonkSound(bonkCustomSoundRef(sound.id), context, false)}
        />
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Delete ${name}`}
          className="rounded-md p-1.5 text-[var(--color-fg-muted)] hover:text-[var(--color-danger)]"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

/**
 * The Bonk page's hit sounds: uploads, the default hit sound and pitch
 * variation. Item sounds are picked on each item.
 */
export function BonkSoundsEditor({
  guildId,
  bonk,
  update,
  checkInSound,
}: {
  guildId: string;
  bonk: TwitchBonkConfig;
  /** Applies a change to the latest section, so a late upload can't undo edits. */
  update: (change: BonkUpdate) => void;
  /** The saved !ribbit check-in sound (set on the Points page), which may be one of these uploads. */
  checkInSound?: TwitchBonkSoundRef;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const context: BonkSoundContext = {
    sounds: bonk.sounds,
    defaultSound: bonk.defaultSound,
    volume: bonk.volume,
    varyPitch: bonk.varyPitch,
  };
  const full = bonk.sounds.length >= TWITCH_BONK_MAX_SOUNDS;

  const uses = (id: string) => bonkSoundUses(bonk, id);

  async function upload(file: File): Promise<void> {
    setError(null);
    const problem = bonkSoundFileProblem(file);
    if (problem) {
      setError(problem);
      return;
    }
    setUploading(true);
    try {
      const body = new FormData();
      body.append('file', file);
      body.append('kind', 'audio');
      const response = await fetch(`/api/servers/${guildId}/media`, { method: 'POST', body });
      const result = (await response.json().catch(() => null)) as {
        ok?: boolean;
        url?: string;
        error?: string;
      } | null;
      if (!response.ok || !result?.ok || !result.url) {
        setError(result?.error ?? `The upload failed (${response.status}). Try again.`);
        return;
      }
      update(
        addBonkSound({
          id: newId('sound'),
          name: bonkSoundName(file.name),
          url: result.url,
          volume: 100,
        }),
      );
    } catch {
      setError("Couldn't reach the dashboard. Check your connection and try again.");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  const usedByCheckIn = (id: string) => checkInSound === bonkCustomSoundRef(id);
  const usedByText = (id: string) => {
    const text = bonkSoundUsesText(uses(id));
    if (!usedByCheckIn(id)) return text;
    return text === 'Not used yet' ? '!ribbit check-in' : `${text} · !ribbit check-in`;
  };

  const remove = (sound: TwitchBonkSoundFile) => {
    // The check-in is saved on the Points page, so deleting its sound here
    // would leave Bonk unable to save until it's changed there.
    if (usedByCheckIn(sound.id)) {
      window.alert(
        `“${sound.name.trim() || 'This sound'}” is the !ribbit check-in sound. Pick another check-in sound on the Points page first, then delete it.`,
      );
      return;
    }
    const used = uses(sound.id);
    if (
      (used.items > 0 || used.isDefault) &&
      !window.confirm(`Delete “${sound.name.trim() || 'this sound'}”? ${bonkSoundDeleteNote(used)}`)
    ) {
      return;
    }
    update(removeBonkSound(sound.id));
  };

  const allDefault = bonk.items.every((item) => item.sound === 'default');
  const defaultEverywhere = () => {
    if (!window.confirm('Set every item to the default hit sound?')) return;
    update(setAllItemsToDefaultSound);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Default hit sound"
          hint="For items set to “Default hit sound”, emotes and bit gems."
        >
          <BonkSoundPicker
            label="Default hit sound"
            value={bonk.defaultSound}
            forItem={false}
            context={context}
            onChange={(next) =>
              update((prev) => ({ ...prev, defaultSound: next === 'default' ? 'bonk' : next }))
            }
          />
        </Field>
        <ToggleRow
          title="Vary pitch"
          description="Each hit plays a little higher or lower, so barrages sound less robotic."
          checked={bonk.varyPitch}
          onChange={(varyPitch) => update((prev) => ({ ...prev, varyPitch }))}
        />
      </div>

      <div className="flex flex-col gap-2 border-t border-[var(--color-line)] pt-4">
        <p className="text-xs text-[var(--color-fg-muted)]">
          Your sounds (MP3, OGG or WAV, up to {formatBytes(MEDIA_AUDIO_MAX_BYTES)} each). Short
          clips work best.
        </p>
        {bonk.sounds.length === 0 ? (
          <EmptyState compact art="pad" title="No sounds uploaded yet" />
        ) : (
          bonk.sounds.map((sound) => (
            <SoundRow
              key={sound.id}
              sound={sound}
              usedBy={usedByText(sound.id)}
              context={context}
              onChange={(change) => update(patchBonkSound(sound.id, change))}
              onRemove={() => remove(sound)}
            />
          ))
        )}
        {error && <p className="text-xs text-[var(--color-danger)]">{error}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={full || uploading}
            className={buttonClass('secondary', 'sm')}
          >
            {uploading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Upload className="h-4 w-4" />
            )}
            {uploading ? 'Uploading…' : 'Upload a sound'}
          </button>
          <button
            type="button"
            onClick={defaultEverywhere}
            disabled={allDefault}
            className={buttonClass('secondary', 'sm')}
          >
            <ListRestart className="h-4 w-4" /> Use the default sound for every item
          </button>
          <span className="text-xs text-[var(--color-fg-muted)]">
            {bonk.sounds.length} of {TWITCH_BONK_MAX_SOUNDS} sounds
          </span>
          <input
            ref={fileRef}
            type="file"
            accept={MEDIA_AUDIO_ACCEPT}
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void upload(file);
            }}
          />
        </div>
      </div>
    </div>
  );
}
