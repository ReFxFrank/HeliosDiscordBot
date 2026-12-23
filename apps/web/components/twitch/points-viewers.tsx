'use client';

import { useState, useTransition } from 'react';
import { TWITCH_POINTS_MAX } from '@refx/shared';
import { removeMinecraftLink } from '../../lib/twitch-minecraft-actions';
import { adjustViewerPoints, resetViewerPoints } from '../../lib/twitch-points-actions';
import { inputClass } from '../ui/form';
import { buttonClass } from '../ui/button';

/** Inline "add / set points" control for one viewer row. */
export function ViewerAdjust({ guildId, userId }: { guildId: string; userId: string }) {
  const [mode, setMode] = useState<'add' | 'set'>('add');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const apply = () => {
    const value = Number(amount);
    if (amount.trim() === '' || !Number.isInteger(value)) {
      setError('Whole number');
      return;
    }
    if (Math.abs(value) > TWITCH_POINTS_MAX) {
      setError('Too big');
      return;
    }
    startTransition(async () => {
      const result = await adjustViewerPoints(guildId, userId, mode, value);
      setError(result.ok ? null : (result.error ?? 'Could not save.'));
      if (result.ok) setAmount('');
    });
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1.5">
        <select
          aria-label="Change"
          className={`${inputClass} w-auto py-1 pl-2 pr-8 text-xs max-sm:min-h-11`}
          value={mode}
          onChange={(e) => setMode(e.target.value as 'add' | 'set')}
        >
          <option value="add">Add</option>
          <option value="set">Set to</option>
        </select>
        <input
          type="number"
          aria-label="Amount"
          className={`${inputClass} w-24 px-2 py-1 text-xs max-sm:min-h-11`}
          value={amount}
          placeholder={mode === 'add' ? '±0' : '0'}
          min={mode === 'add' ? -TWITCH_POINTS_MAX : 0}
          max={TWITCH_POINTS_MAX}
          onChange={(e) => {
            setAmount(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') apply();
          }}
        />
        <button
          type="button"
          disabled={pending}
          onClick={apply}
          className={buttonClass('secondary', 'sm', 'max-sm:min-h-11')}
        >
          {pending ? '…' : 'Apply'}
        </button>
      </div>
      {error && <span className="text-2xs text-[var(--color-danger)]">{error}</span>}
    </div>
  );
}

/** The Minecraft player a viewer linked for watch rewards, with a way to undo it. */
export function MinecraftLinkRow({
  guildId,
  userId,
  viewer,
  player,
}: {
  guildId: string;
  userId: string;
  viewer: string;
  player: { uuid: string; name: string };
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const remove = () => {
    if (
      !window.confirm(
        `Remove the link between ${viewer} and the Minecraft player ${player.name}? Their extras in the game switch off. They can link again.`,
      )
    )
      return;
    startTransition(async () => {
      const result = await removeMinecraftLink(guildId, userId, player.uuid).catch(() => null);
      setError(result?.ok ? null : (result?.error ?? 'Could not remove it.'));
    });
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <span className="font-mono text-xs text-[var(--color-fg)]">{player.name}</span>
        <button
          type="button"
          disabled={pending}
          onClick={remove}
          aria-label={`Remove the Minecraft link of ${viewer}`}
          className={buttonClass('ghost', 'sm', 'max-sm:min-h-11')}
        >
          {pending ? '…' : 'Remove'}
        </button>
      </div>
      {error && <span className="text-2xs text-[var(--color-danger)]">{error}</span>}
    </div>
  );
}

/** "Reset everyone" buttons, each behind a confirm prompt. */
export function ResetPointsButtons({ guildId, currency }: { guildId: string; currency: string }) {
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const reset = (what: 'points' | 'watch') => {
    const label = what === 'points' ? currency : 'watch time';
    if (!window.confirm(`Reset everyone’s ${label} to 0? This can’t be undone.`)) return;
    startTransition(async () => {
      const result = await resetViewerPoints(guildId, what);
      setError(result.ok ? null : (result.error ?? 'Could not reset.'));
      setDone(result.ok ? `Everyone’s ${label} is back to 0.` : null);
    });
  };

  const button = buttonClass('danger', 'sm');
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={pending} onClick={() => reset('points')} className={button}>
          Reset everyone’s {currency}
        </button>
        <button type="button" disabled={pending} onClick={() => reset('watch')} className={button}>
          Reset watch time
        </button>
      </div>
      {error && <p className="text-sm text-[var(--color-danger)]">{error}</p>}
      {done && <p className="text-sm text-[var(--color-success)]">{done}</p>}
    </div>
  );
}
