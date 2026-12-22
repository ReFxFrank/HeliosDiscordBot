import {
  TWITCH_BONK_BUILTIN_ITEMS,
  TWITCH_BONK_MAX_COUNT,
  TWITCH_BONK_MAX_ITEMS,
  TWITCH_BONK_MAX_REWARDS,
  TWITCH_BONK_DEFAULT_ITEMS,
  TWITCH_BONK_MAX_SOUNDS,
  TWITCH_BONK_SOUNDS,
  TWITCH_BONK_SOUND_LABELS,
  TWITCH_POINTS_MAX,
  MEDIA_AUDIO_MAX_BYTES,
  bonkCustomSoundId,
  bonkImagePath,
  bonkSoundPath,
  formatBytes,
  formatBytesOver,
  isBonkSoundRef,
  type TwitchBonkCalibrationStep,
  type TwitchBonkConfig,
  type TwitchBonkItem,
  type TwitchBonkKind,
  type TwitchBonkOverlayStatus,
  type TwitchBonkSound,
  type TwitchBonkSoundFile,
  type TwitchBonkSoundRef,
  type TwitchBonkVtsState,
} from '@refx/shared';

/**
 * Pure helpers for the Bonk dashboard page: what the overlay's VTube Studio
 * state means, readable form problems, and the built-in item list. (Reading
 * the overlay's heartbeat lives in lib/twitch-bonk.ts, shared with the API.)
 */

export type BonkTone = 'good' | 'warn' | 'bad';

/** What the VTube Studio connection state means for the streamer. */
export function bonkVtsInfo(
  vts: TwitchBonkVtsState,
  port: number,
): { tone: BonkTone; title: string; hint: string } {
  switch (vts) {
    case 'connected':
      return {
        tone: 'good',
        title: 'VTube Studio connected',
        hint: 'The overlay can move your model.',
      };
    case 'authorizing':
      return {
        tone: 'warn',
        title: 'Waiting for you to click Allow',
        hint: 'Click Allow on the “Bonk Overlay” popup in VTube Studio.',
      };
    case 'denied':
      return {
        tone: 'bad',
        title: 'VTube Studio said no',
        hint: 'Deny was clicked on the popup. Refresh the browser source in OBS to ask again.',
      };
    case 'connecting':
      return {
        tone: 'warn',
        title: 'Looking for VTube Studio…',
        hint: `Trying port ${port} on this PC.`,
      };
    default:
      return {
        tone: 'bad',
        title: 'Can’t reach VTube Studio',
        hint: `Open VTube Studio and turn on Start API (port ${port}) in its settings.`,
      };
  }
}

/** Calibration is waiting on the streamer or the overlay. */
export const bonkCalibrating = (step: TwitchBonkCalibrationStep | undefined) =>
  step === 'step1' || step === 'step2' || step === 'saving';

/** How often the dashboard asks for the overlay's status. */
export const bonkStatusRefreshMs = (calibrating: boolean) => (calibrating ? 1000 : 3000);

/** "just now", "12s ago", "3m ago" for the overlay's last check-in. */
export function bonkAgo(at: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 3) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}h ago` : `${Math.round(hours / 24)}d ago`;
}

const BUILTIN_IDS = new Set<string>(TWITCH_BONK_BUILTIN_ITEMS.map((item) => item.id));

/** One of the items drawn for the overlay (they can be turned off, not deleted). */
export const isBuiltinBonkItem = (item: Pick<TwitchBonkItem, 'id' | 'image'>) =>
  BUILTIN_IDS.has(item.id) && item.image.trim() === `builtin:${item.id}`;

/**
 * Put every built-in item back the way it ships (on, weight 1, its own sound),
 * in the usual order, and keep the channel's custom items after them.
 */
export function restoreBuiltinBonkItems(items: readonly TwitchBonkItem[]): TwitchBonkItem[] {
  // Custom items get generated ids ("item-…"), so a built-in id is always the built-in.
  const custom = items.filter((item) => !BUILTIN_IDS.has(item.id));
  return [...TWITCH_BONK_DEFAULT_ITEMS.map((item) => ({ ...item })), ...custom];
}

/** Built-in items that were changed or are missing (so "Restore" would do something). */
export function bonkBuiltinsChanged(items: readonly TwitchBonkItem[]): boolean {
  return TWITCH_BONK_DEFAULT_ITEMS.some((builtin) => {
    const item = items.find((i) => i.id === builtin.id);
    return (
      !item ||
      item.image !== builtin.image ||
      item.name !== builtin.name ||
      item.enabled !== builtin.enabled ||
      item.weight !== builtin.weight ||
      item.scale !== builtin.scale ||
      item.sound !== builtin.sound
    );
  });
}

/** Why an image can't be used for an item, or null when it can. */
export function bonkImageProblem(image: string): string | null {
  if (!image.trim()) return 'Upload an image for this item.';
  return bonkImagePath(image) === null
    ? 'Use the Upload button: the overlay can only show images uploaded to this dashboard (PNG, JPG, GIF or WebP).'
    : null;
}

/**
 * Item list changes, written as updaters of the latest list so a change that
 * lands late (an image upload finishing) never overwrites edits made meanwhile.
 */
export type BonkItemsUpdate = (prev: TwitchBonkItem[]) => TwitchBonkItem[];

export const patchBonkItem =
  (id: string, change: Partial<TwitchBonkItem>): BonkItemsUpdate =>
  (prev) =>
    prev.map((item) => (item.id === id ? { ...item, ...change } : item));

export const removeBonkItem =
  (id: string): BonkItemsUpdate =>
  (prev) =>
    prev.filter((item) => item.id !== id);

/** Adds `item` (built by the caller, so its id stays the same if this runs twice). */
export const addBonkItem =
  (item: TwitchBonkItem): BonkItemsUpdate =>
  (prev) =>
    prev.length >= TWITCH_BONK_MAX_ITEMS || prev.some((i) => i.id === item.id)
      ? prev
      : [...prev, item];

// ── Hit sounds ──────────────────────────────────────────────────────────────

/**
 * Changes to the whole section, written as updaters of the latest value (a
 * sound upload finishing late never undoes edits made while it ran).
 */
export type BonkUpdate = (prev: TwitchBonkConfig) => TwitchBonkConfig;

export const bonkCustomSoundRef = (id: string): TwitchBonkSoundRef => `custom:${id}`;

/** A sound's name from its file name: no extension, at most 40 characters. */
export function bonkSoundName(fileName: string): string {
  const base = fileName
    .replace(/\.[^./\\]{1,5}$/, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return base.slice(0, 40).trim() || 'Sound';
}

/** Why a picked file can't be uploaded as a sound (checked before sending it), or null. */
export function bonkSoundFileProblem(file: { size: number }): string | null {
  if (file.size <= 0) return 'That file is empty.';
  if (file.size > MEDIA_AUDIO_MAX_BYTES) {
    return `That sound is ${formatBytesOver(file.size, MEDIA_AUDIO_MAX_BYTES)}. The limit is ${formatBytes(MEDIA_AUDIO_MAX_BYTES)}. Trim it, or save it as an MP3.`;
  }
  return null;
}

/** Adds an uploaded sound (built by the caller, so running this twice adds it once). */
export const addBonkSound =
  (sound: TwitchBonkSoundFile): BonkUpdate =>
  (prev) =>
    prev.sounds.length >= TWITCH_BONK_MAX_SOUNDS || prev.sounds.some((s) => s.id === sound.id)
      ? prev
      : { ...prev, sounds: [...prev.sounds, sound] };

export const patchBonkSound =
  (id: string, change: Partial<Omit<TwitchBonkSoundFile, 'id'>>): BonkUpdate =>
  (prev) => ({
    ...prev,
    sounds: prev.sounds.map((sound) => (sound.id === id ? { ...sound, ...change } : sound)),
  });

/**
 * Deletes a sound and, in the same change, points everything that used it
 * somewhere that still exists: items go back to the default hit sound and the
 * default hit sound goes back to Bonk.
 */
export const removeBonkSound =
  (id: string): BonkUpdate =>
  (prev) => {
    const ref = bonkCustomSoundRef(id);
    return {
      ...prev,
      sounds: prev.sounds.filter((sound) => sound.id !== id),
      items: prev.items.map((item) => (item.sound === ref ? { ...item, sound: 'default' } : item)),
      defaultSound: prev.defaultSound === ref ? 'bonk' : prev.defaultSound,
    };
  };

/** What plays an uploaded sound: how many items, and whether it's the default hit sound. */
export function bonkSoundUses(
  bonk: Pick<TwitchBonkConfig, 'items' | 'defaultSound'>,
  id: string,
): { items: number; isDefault: boolean } {
  const ref = bonkCustomSoundRef(id);
  return {
    items: bonk.items.filter((item) => item.sound === ref).length,
    isDefault: bonk.defaultSound === ref,
  };
}

const itemCount = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`;

/** "Not used yet", "Used by 2 items", "Default hit sound · 1 item". */
export function bonkSoundUsesText({ items, isDefault }: { items: number; isDefault: boolean }) {
  if (isDefault) return items > 0 ? `Default hit sound · ${itemCount(items)}` : 'Default hit sound';
  return items > 0 ? `Used by ${itemCount(items)}` : 'Not used yet';
}

/** What deleting a sound in use changes, for the confirm box. */
export function bonkSoundDeleteNote({ items, isDefault }: { items: number; isDefault: boolean }) {
  const parts: string[] = [];
  if (items > 0) parts.push(`${itemCount(items)} will use the default hit sound`);
  if (isDefault) parts.push('the default hit sound goes back to Bonk');
  const text = parts.join(' and ');
  return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}.` : '';
}

/** Every item plays the default hit sound. */
export const setAllItemsToDefaultSound: BonkUpdate = (prev) => ({
  ...prev,
  items: prev.items.map((item) =>
    item.sound === 'default' ? item : { ...item, sound: 'default' },
  ),
});

export interface BonkSoundOption {
  value: TwitchBonkSoundRef;
  label: string;
}
export interface BonkSoundGroup {
  label: string;
  options: BonkSoundOption[];
}

const BUILTIN_SOUND_OPTIONS: BonkSoundOption[] = TWITCH_BONK_SOUNDS.map((sound) => ({
  value: sound,
  label: TWITCH_BONK_SOUND_LABELS[sound],
}));

/**
 * The choices in a sound select, grouped. Item selects (`forItem`) start with
 * "Default hit sound"; the default hit sound's own select can't pick itself.
 * A choice pointing at a sound that's gone is kept (as "Deleted sound") so the
 * select shows what's really saved.
 */
export function bonkSoundGroups(
  sounds: readonly Pick<TwitchBonkSoundFile, 'id' | 'name'>[],
  { forItem, current }: { forItem: boolean; current?: string },
): BonkSoundGroup[] {
  const groups: BonkSoundGroup[] = [];
  if (forItem) {
    groups.push({ label: 'Default', options: [{ value: 'default', label: 'Default hit sound' }] });
  }
  groups.push({ label: 'Built-in', options: BUILTIN_SOUND_OPTIONS });
  const yours: BonkSoundOption[] = [
    {
      value: 'random',
      label: sounds.length > 0 ? 'Random from your sounds' : 'Random from your sounds (none yet)',
    },
    ...sounds.map((sound) => ({
      value: bonkCustomSoundRef(sound.id),
      label: sound.name.trim() || 'Untitled sound',
    })),
  ];
  const missing = current ? bonkCustomSoundId(current) : null;
  if (missing !== null && !sounds.some((sound) => sound.id === missing)) {
    yours.push({ value: bonkCustomSoundRef(missing), label: 'Deleted sound' });
  }
  groups.push({ label: 'Your sounds', options: yours });
  return groups;
}

/** A short name for a sound choice ("Bonk", "Default hit sound", "Airhorn"…). */
export function bonkSoundLabel(
  ref: string,
  sounds: readonly Pick<TwitchBonkSoundFile, 'id' | 'name'>[],
): string {
  if (ref === 'default') return 'Default hit sound';
  if (ref === 'random') return 'Random from your sounds';
  const id = bonkCustomSoundId(ref);
  if (id !== null) {
    return sounds.find((sound) => sound.id === id)?.name.trim() || 'Deleted sound';
  }
  return TWITCH_BONK_SOUND_LABELS[ref as TwitchBonkSound] ?? ref;
}

/** Whether a sound choice is silent, so its ▶ preview button can be turned off. */
export const bonkSoundSilent = (ref: string, defaultSound: string): boolean =>
  ref === 'none' || (ref === 'default' && defaultSound === 'none');

/** Why a sound choice can't be saved, or null. */
function soundRefProblem(
  ref: unknown,
  ids: ReadonlySet<string>,
  allowDefault: boolean,
): 'invalid' | 'deleted' | null {
  if (!isBonkSoundRef(ref) || (!allowDefault && ref === 'default')) return 'invalid';
  const id = bonkCustomSoundId(ref);
  return id !== null && !ids.has(id) ? 'deleted' : null;
}

/**
 * Where a click on the fallback aim preview points, in % of the screen, or
 * null for a click with no position (Space or Enter on the focused button, or
 * assistive tech, which report 0, 0).
 */
export function bonkAimFromClick(
  click: { clientX: number; clientY: number; detail: number },
  box: { left: number; top: number; width: number; height: number },
): { x: number; y: number } | null {
  if (click.detail === 0 || box.width <= 0 || box.height <= 0) return null;
  const round = (value: number) => Math.round(Math.min(100, Math.max(0, value)));
  return {
    x: round(((click.clientX - box.left) / box.width) * 100),
    y: round(((click.clientY - box.top) / box.height) * 100),
  };
}

/**
 * A string that changes whenever the overlay handles a calibration step: its
 * step and message, plus its handled-step counter (and which copy of the
 * overlay it is, since a reloaded overlay counts from 0 again). The counter
 * tells a repeated identical answer from no answer at all.
 */
export function bonkCalibrationPosition(
  status: Pick<TwitchBonkOverlayStatus, 'calibration' | 'instance'> | null | undefined,
): string {
  if (!status) return 'none';
  const { step, message, rev } = status.calibration;
  return [step, message ?? '', rev ?? '', status.instance ?? ''].join('|');
}

/** Default barrage size, put back when a hidden count is left invalid. */
const DEFAULT_BARRAGE_COUNT = 10;
const okCount = (n: number) => Number.isInteger(n) && n >= 1 && n <= TWITCH_BONK_MAX_COUNT;
/**
 * A "One item" trigger keeps its barrage count for when it's switched back,
 * but that field is hidden, so an emptied or out-of-range count is reset
 * rather than blocking Save through a field nobody can see.
 */
const tidyKind = <T extends { kind: TwitchBonkKind; count: number }>(trigger: T): T =>
  trigger.kind === 'single' && !okCount(trigger.count)
    ? { ...trigger, count: DEFAULT_BARRAGE_COUNT }
    : trigger;

/** Tidy the section before it's checked and saved. */
export function prepareBonk(bonk: TwitchBonkConfig): TwitchBonkConfig {
  return {
    ...bonk,
    subs: tidyKind(bonk.subs),
    follows: tidyKind(bonk.follows),
    items: bonk.items.map((item) => ({
      ...item,
      name: item.name.trim(),
      image: item.image.trim(),
    })),
    sounds: bonk.sounds.map((sound) => ({
      ...sound,
      name: sound.name.trim(),
      url: sound.url.trim(),
    })),
    rewards: bonk.rewards.map((reward) => tidyKind({ ...reward, title: reward.title.trim() })),
  };
}

type Check = [label: string, value: number, min: number, max: number, decimal?: boolean];

/** A readable problem before the schema's generic ones. */
export function bonkProblem(b: TwitchBonkConfig): string | null {
  const max = TWITCH_BONK_MAX_COUNT;
  const checks: Check[] = [
    ['!bonk cost', b.command.cost, 0, TWITCH_POINTS_MAX],
    ['!bonk per-viewer cooldown', b.command.userCooldown, 0, 3600],
    ['!barrage cost', b.barrageCommand.cost, 0, TWITCH_POINTS_MAX],
    ['!barrage items', b.barrageCommand.count, 2, max],
    ['!barrage per-viewer cooldown', b.barrageCommand.userCooldown, 0, 3600],
    ['Channel cooldown', b.globalCooldown, 0, 600],
    ['Minimum bits', b.bits.min, 1, 1_000_000],
    ['Bits per item', b.bits.perItem, 1, 100_000],
    ['Most gems per cheer', b.bits.max, 1, max],
    ['Sub barrage items', b.subs.count, 1, max],
    ['Most items per gift bomb', b.giftSubs.max, 1, max],
    ['Follow barrage items', b.follows.count, 1, max],
    ['Raid minimum viewers', b.raids.minViewers, 1, 100_000],
    ['Most items per raid', b.raids.max, 1, max],
    ['Emote weight', b.emotes.weight, 1, 10],
    ['Item size', b.itemSize, 20, 400],
    ['Throw time', b.throwMs, 200, 3000],
    ['Arc', b.arc, 0, 100],
    ['Barrage gap', b.barrageGapMs, 30, 2000],
    ['Most on screen', b.maxOnScreen, 1, 100],
    ['Flinch strength', b.flinch, 0, 100],
    ['Recover time', b.recoverMs, 100, 5000],
    ['Volume', b.volume, 0, 100],
    ['Aim across', b.aim.x, 0, 100, true],
    ['Aim down', b.aim.y, 0, 100, true],
    ['VTube Studio port', b.vtsPort, 1024, 65535],
  ];
  for (const reward of b.rewards) {
    checks.push([`“${reward.title.trim() || 'Untitled'}” reward items`, reward.count, 1, max]);
  }
  for (const item of b.items) {
    checks.push(
      [`${item.name.trim() || 'Item'} weight`, item.weight, 1, 10],
      [`${item.name.trim() || 'Item'} size`, item.scale, 0.25, 4, true],
    );
  }
  for (const sound of b.sounds) {
    checks.push([`${sound.name.trim() || 'Sound'} volume`, sound.volume, 0, 100]);
  }
  for (const [label, value, min, top, decimal] of checks) {
    if (!Number.isFinite(value) || (!decimal && !Number.isInteger(value))) {
      return `${label}: enter a ${decimal ? 'number' : 'whole number'}.`;
    }
    if (value < min || value > top) {
      return `${label}: use ${min.toLocaleString('en-US')} to ${top.toLocaleString('en-US')}.`;
    }
  }
  if (b.items.length > TWITCH_BONK_MAX_ITEMS) return `Up to ${TWITCH_BONK_MAX_ITEMS} items.`;
  for (const item of b.items) {
    const name = item.name.trim();
    if (!name) return 'Give every item a name.';
    if (name.length > 40) return `“${name.slice(0, 20)}…”: names can be up to 40 characters.`;
    const image = bonkImageProblem(item.image);
    if (image) return `${name}: ${image}`;
  }
  if (b.sounds.length > TWITCH_BONK_MAX_SOUNDS) return `Up to ${TWITCH_BONK_MAX_SOUNDS} sounds.`;
  const soundIds = new Set<string>();
  for (const sound of b.sounds) {
    const name = sound.name.trim();
    if (!name) return 'Give every sound a name.';
    if (name.length > 40) return `“${name.slice(0, 20)}…”: names can be up to 40 characters.`;
    if (bonkSoundPath(sound.url) === null) return `${name}: upload the sound again on this page.`;
    if (soundIds.has(sound.id)) return `“${name}” is listed twice. Delete one.`;
    soundIds.add(sound.id);
  }
  for (const item of b.items) {
    const problem = soundRefProblem(item.sound, soundIds, true);
    if (problem === 'deleted') return `${item.name.trim()}: its sound was deleted. Pick another.`;
    if (problem) return `${item.name.trim()}: pick a sound.`;
  }
  const defaultProblem = soundRefProblem(b.defaultSound, soundIds, false);
  if (defaultProblem === 'deleted') return 'The default hit sound was deleted. Pick another.';
  if (defaultProblem) return 'Pick a default hit sound.';
  if (b.enabled && !b.items.some((item) => item.enabled) && !b.emotes.enabled) {
    return 'Turn on at least one item (or the channel’s emotes), or there’s nothing to throw.';
  }
  if (b.rewards.length > TWITCH_BONK_MAX_REWARDS) {
    return `Up to ${TWITCH_BONK_MAX_REWARDS} channel point rewards.`;
  }
  const titles = new Set<string>();
  for (const reward of b.rewards) {
    const title = reward.title.trim();
    if (!title) return 'Enter the name of every channel point reward.';
    if (title.length > 45)
      return `“${title.slice(0, 20)}…”: reward names can be up to 45 characters.`;
    if (titles.has(title.toLowerCase())) return `The “${title}” reward is listed twice.`;
    titles.add(title.toLowerCase());
  }
  return null;
}
