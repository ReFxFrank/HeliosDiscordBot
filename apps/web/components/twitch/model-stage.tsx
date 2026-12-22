'use client';

import { useState, type CSSProperties } from 'react';
import { Clapperboard } from 'lucide-react';
import { Art } from '../pond/art';
import { buttonClass } from '../ui/button';
import { modelActionSummary, type ModelAction } from './model-form';

/** The nearest face the frog has to what an action is called. */
function moodFor(text: string): string {
  if (/cry|tear|sad/i.test(text)) return 'cry';
  if (/love|heart|pat/i.test(text)) return 'love';
  if (/angry|mad|rage/i.test(text)) return 'angry';
  if (/sleep|eepy|nap/i.test(text)) return 'sleep';
  if (/wow|shock|drop|gift/i.test(text)) return 'wow';
  return 'happy';
}

/**
 * A little theatre where a frog stands in for her model and acts out the picked
 * action. It only rehearses here: "Play now" is what reaches the stream.
 */
export function ModelStage({
  action,
  currency,
  take,
}: {
  action: ModelAction | null;
  currency: string;
  /** Goes up each time the action is sent to the stream, so the frog plays along. */
  take: number;
}) {
  const [rehearsal, setRehearsal] = useState(0);
  const turn = take + rehearsal;
  const timed = action?.kind === 'expression' && action.expression.mode === 'timed';
  const wanted = action && (timed ? action.expression.seconds : action.length);
  const seconds = Number.isFinite(wanted) && wanted ? Math.min(Math.max(wanted, 1), 12) : 2;
  const mood = action && turn > 0 ? moodFor(`${action.label} ${action.hotkey.name}`) : 'awake';

  return (
    <div className="theatre">
      <div className="house" data-shut={!action} aria-hidden="true">
        <div className="beam" />
        <div className="floor" />
        {/* A new key starts the act again. */}
        <div
          key={`${action?.id}-${turn}`}
          className="actor"
          data-act={turn > 0 ? (action?.kind === 'expression' ? 'face' : 'move') : undefined}
          style={{ '--len': `${seconds}s` } as CSSProperties}
        >
          <Art n="frog" faces="all" mood={mood} />
        </div>
        <div className="curtain left" />
        <div className="curtain right" />
        <div className="valance" />
      </div>
      <div className="now">
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-[var(--color-fg)]">
            {action ? action.label || 'New action' : 'Nothing on the list yet'}
          </p>
          <p className="truncate text-xs text-[var(--color-fg-muted)]">
            {action ? modelActionSummary(action, currency) : 'Add an action to open the curtains.'}
          </p>
          {turn > 0 && action && (
            <span
              key={`${action.id}-${turn}`}
              className="clock"
              style={{ '--len': `${seconds}s` } as CSSProperties}
              aria-hidden="true"
            />
          )}
        </div>
        <button
          type="button"
          disabled={!action}
          onClick={() => setRehearsal((n) => n + 1)}
          className={buttonClass('secondary')}
        >
          <Clapperboard className="h-4 w-4" aria-hidden />
          Rehearse here
        </button>
      </div>
    </div>
  );
}
