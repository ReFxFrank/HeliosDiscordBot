'use client';

import { useState, type ReactNode } from 'react';
import { ImageOff, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { TWITCH_BONK_MAX_ITEMS, bonkImagePath, type TwitchBonkItem } from '@refx/shared';
import { ImageUrlField } from '../ui/image-url-field';
import { inputClass } from '../ui/form';
import { Switch } from '../ui/switch';
import { Badge, NumberInput, newId } from './ui';
import { BonkSoundPicker, type BonkSoundContext } from './bonk-sounds-editor';
import {
  addBonkItem,
  bonkBuiltinsChanged,
  bonkImageProblem,
  isBuiltinBonkItem,
  patchBonkItem,
  removeBonkItem,
  restoreBuiltinBonkItems,
  type BonkItemsUpdate,
} from './bonk-form';

const smallInput = `${inputClass} px-2 py-1.5`;

function SmallField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-[11px] font-medium text-white/50">{label}</span>
      {children}
    </label>
  );
}

/** The item's picture as the overlay shows it, or a placeholder when it can't. */
function ItemImage({ item }: { item: TwitchBonkItem }) {
  const src = bonkImagePath(item.image);
  const [broken, setBroken] = useState<string | null>(null);
  const ok = src !== null && broken !== src;
  return (
    <div className="grid h-16 w-16 shrink-0 place-items-center rounded-lg border border-white/10 bg-black/20">
      {ok ? (
        <img
          src={src}
          alt=""
          onError={() => setBroken(src)}
          className={`h-12 w-12 object-contain ${item.enabled ? '' : 'opacity-40 grayscale'}`}
        />
      ) : (
        <ImageOff className="h-5 w-5 text-white/30" aria-hidden />
      )}
    </div>
  );
}

function ItemTile({
  guildId,
  item,
  sound,
  onChange,
  onRemove,
}: {
  guildId: string;
  item: TwitchBonkItem;
  /** The channel's sounds and volume, for the sound select and its preview. */
  sound: BonkSoundContext;
  onChange: (change: Partial<TwitchBonkItem>) => void;
  onRemove: () => void;
}) {
  const builtin = isBuiltinBonkItem(item);
  const imageProblem = builtin ? null : bonkImageProblem(item.image);
  return (
    <div
      className={`flex flex-col gap-3 rounded-lg border bg-white/[0.02] p-3 ${
        imageProblem ? 'border-[var(--color-warning)]/40' : 'border-white/10'
      }`}
    >
      <div className="flex gap-3">
        <ItemImage item={item} />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex items-center gap-2">
            <input
              className={`${smallInput} min-w-0 flex-1`}
              value={item.name}
              maxLength={40}
              aria-label="Item name"
              onChange={(e) => onChange({ name: e.target.value })}
            />
            <Switch
              checked={item.enabled}
              onChange={(enabled) => onChange({ enabled })}
              label={`Throw ${item.name || 'this item'}`}
            />
            {!builtin && (
              <button
                type="button"
                onClick={onRemove}
                aria-label={`Delete ${item.name || 'this item'}`}
                className="rounded-md p-1 text-white/40 hover:text-[var(--color-danger)]"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone={builtin ? 'muted' : 'purple'}>{builtin ? 'built-in' : 'custom'}</Badge>
          </div>
        </div>
      </div>
      <div className="grid grid-cols-[1fr_1fr_1.6fr] gap-2">
        <SmallField label="Weight">
          <NumberInput
            value={item.weight}
            min={1}
            max={10}
            onChange={(weight) => onChange({ weight })}
          />
        </SmallField>
        <SmallField label="Size ×">
          <input
            type="number"
            className={inputClass}
            value={Number.isFinite(item.scale) ? item.scale : ''}
            min={0.25}
            max={4}
            step={0.05}
            onChange={(e) =>
              onChange({ scale: e.target.value === '' ? Number.NaN : Number(e.target.value) })
            }
          />
        </SmallField>
        <SmallField label="Sound">
          <BonkSoundPicker
            label={`${item.name || 'Item'} sound`}
            value={item.sound}
            forItem
            context={sound}
            className={`${inputClass} px-2`}
            onChange={(next) => onChange({ sound: next })}
          />
        </SmallField>
      </div>
      {!builtin && (
        <div className="flex flex-col gap-1">
          <ImageUrlField
            guildId={guildId}
            value={item.image}
            onChange={(image) => onChange({ image })}
            placeholder="Upload an image"
            previewClassName="hidden"
          />
          {imageProblem && <p className="text-xs text-[var(--color-warning)]">{imageProblem}</p>}
        </div>
      )}
    </div>
  );
}

/**
 * The things viewers throw: the built-in ones (which can be turned off) and
 * the channel's own uploads.
 */
export function BonkItems({
  guildId,
  items,
  sound,
  onChange,
}: {
  guildId: string;
  items: TwitchBonkItem[];
  /** The channel's sounds and volume, for each item's sound select. */
  sound: BonkSoundContext;
  /**
   * Applies a change to the latest list (not the one this render saw), so an
   * image upload that finishes later can't undo edits made while it ran.
   */
  onChange: (update: BonkItemsUpdate) => void;
}) {
  const full = items.length >= TWITCH_BONK_MAX_ITEMS;

  const add = () => {
    if (full) return;
    onChange(
      addBonkItem({
        id: newId('item'),
        name: 'New item',
        image: '',
        enabled: true,
        weight: 1,
        scale: 1,
        sound: 'default',
      }),
    );
  };

  const restore = () => {
    if (
      !window.confirm(
        'Put the built-in items back the way they ship (all on, default sizes and sounds)? Your own items stay.',
      )
    ) {
      return;
    }
    onChange((prev) => restoreBuiltinBonkItems(prev));
  };

  const on = items.filter((item) => item.enabled).length;
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {items.map((item) => (
          <ItemTile
            key={item.id}
            guildId={guildId}
            item={item}
            sound={sound}
            onChange={(change) => onChange(patchBonkItem(item.id, change))}
            onRemove={() => onChange(removeBonkItem(item.id))}
          />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={add}
          disabled={full}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-sm text-white/75 hover:text-white disabled:opacity-50"
        >
          <Plus className="h-4 w-4" /> Add your own item
        </button>
        <button
          type="button"
          onClick={restore}
          disabled={!bonkBuiltinsChanged(items)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-sm text-white/75 hover:text-white disabled:opacity-50"
        >
          <RotateCcw className="h-4 w-4" /> Restore built-in items
        </button>
        <span className="text-xs text-white/40">
          {on} of {items.length} on
          {full ? ` · ${TWITCH_BONK_MAX_ITEMS} items at most` : ''}
        </span>
      </div>
    </div>
  );
}
