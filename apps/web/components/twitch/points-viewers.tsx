'use client';

import { useState, useTransition } from 'react';
import { TWITCH_POINTS_MAX } from '@refx/shared';
import { adjustViewerPoints, resetViewerPoints } from '../../lib/twitch-points-actions';
import { inputClass } from '../ui/form';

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
          className={`${inputClass} w-auto px-2 py-1 text-xs`}
          value={mode}
          onChange={(e) => setMode(e.target.value as 'add' | 'set')}
        >
          <option value="add">Add</option>
          <option value="set">Set to</option>
        </select>
        <input
          type="number"
          aria-label="Amount"
          className={`${inputClass} w-24 px-2 py-1 text-xs`}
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
          className="rounded-lg border border-white/10 px-2.5 py-1 text-xs text-white/75 hover:text-white disabled:opacity-50"
        >
          {pending ? '…' : 'Apply'}
        </button>
      </div>
      {error && <span className="text-[11px] text-[var(--color-danger)]">{error}</span>}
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

  const button =
    'rounded-lg border border-[var(--color-danger)]/40 px-3 py-1.5 text-sm text-[var(--color-danger)] hover:bg-[var(--color-danger)]/10 disabled:opacity-50';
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
