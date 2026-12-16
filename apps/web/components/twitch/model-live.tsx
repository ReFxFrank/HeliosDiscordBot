'use client';

import { useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Check, Loader2, Play, Plus, Search, Sparkles } from 'lucide-react';
import type { TwitchBonkModelHotkey, TwitchBonkOverlayStatus } from '@refx/shared';
import { GlassCard } from '../ui/glass-card';
import { inputClass } from '../ui/form';
import { Badge } from './ui';
import { bonkAgo, bonkVtsInfo, type BonkTone } from './bonk-form';
import { modelHotkeyTypeLabel, type ModelSuggestionRow } from './model-form';

/**
 * The live part of the Model page: whether the Bonk overlay and VTube Studio
 * are connected, which model is loaded and its hotkeys (as the overlay last
 * reported them), each with "Add as action" and "Play".
 */

export const TONE_TEXT: Record<BonkTone, string> = {
  good: 'text-[var(--color-success)]',
  warn: 'text-[var(--color-warning)]',
  bad: 'text-[var(--color-danger)]',
};

export const buttonClass =
  'inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-sm text-white/75 hover:text-white disabled:opacity-50';

function StatusLine({
  tone,
  title,
  children,
}: {
  tone: BonkTone | 'muted';
  title: string;
  children?: ReactNode;
}) {
  const dot =
    tone === 'good'
      ? 'bg-[var(--color-success)]'
      : tone === 'bad'
        ? 'bg-[var(--color-danger)]'
        : tone === 'warn'
          ? 'bg-[var(--color-warning)]'
          : 'bg-white/25';
  return (
    <div className="flex min-w-0 items-start gap-2.5">
      <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${dot}`} />
      <div className="min-w-0">
        <p className="truncate text-sm text-white/85">{title}</p>
        {children && (
          <p className="text-xs text-white/45" suppressHydrationWarning>
            {children}
          </p>
        )}
      </div>
    </div>
  );
}

export function CardTitle({ title, hint }: { title: string; hint?: ReactNode }) {
  return (
    <div>
      <h3 className="text-sm font-semibold text-white/90">{title}</h3>
      {hint && <p className="text-xs text-white/50">{hint}</p>}
    </div>
  );
}

/** The overlay, VTube Studio and the loaded model, in three lines. */
export function ModelStatusCard({
  status,
  now,
  vtsPort,
  bonkHref,
}: {
  status: TwitchBonkOverlayStatus | null;
  now: number;
  vtsPort: number;
  /** The Bonk page, where the overlay link is. */
  bonkHref: string;
}) {
  const vts = status ? bonkVtsInfo(status.vts, vtsPort) : null;
  const model = status?.vts === 'connected' ? status.model : null;
  return (
    <GlassCard className="grid gap-3 p-4 sm:grid-cols-3">
      {status ? (
        <StatusLine tone="good" title="Overlay connected">
          OBS checked in {bonkAgo(status.at, now)}.
        </StatusLine>
      ) : (
        <StatusLine tone="warn" title="Overlay not connected">
          Add the Bonk overlay to OBS (the link is on the{' '}
          <Link href={bonkHref} className="underline">
            Bonk page
          </Link>
          ) and keep OBS open.
        </StatusLine>
      )}
      {vts ? (
        <StatusLine tone={vts.tone} title={vts.title}>
          {vts.tone === 'good' ? 'The overlay can press your model’s hotkeys.' : vts.hint}
        </StatusLine>
      ) : (
        <StatusLine tone="muted" title="VTube Studio unknown">
          The overlay checks VTube Studio once it’s open in OBS.
        </StatusLine>
      )}
      {model ? (
        <StatusLine tone="good" title={`${model.name} loaded`}>
          {status?.hotkeys
            ? `${status.hotkeysTruncated ? 'At least ' : ''}${status.hotkeys.length} hotkey${status.hotkeys.length === 1 && !status.hotkeysTruncated ? '' : 's'} on this model.`
            : 'Reading its hotkeys…'}
        </StatusLine>
      ) : (
        <StatusLine tone="muted" title="No model loaded">
          {status?.vts === 'connected'
            ? 'Load a model in VTube Studio.'
            : 'Shown once VTube Studio is connected.'}
        </StatusLine>
      )}
    </GlassCard>
  );
}

/** The five Type-H4 actions, with what the loaded model has of them. */
export function ModelSuggestions({
  rows,
  modelName,
  full,
  onAdd,
}: {
  rows: ModelSuggestionRow[];
  /** The loaded model, when the overlay lists its hotkeys. */
  modelName: string | null;
  /** No room for more actions. */
  full: boolean;
  onAdd: () => void;
}) {
  const missing = rows.filter((row) => !row.added).length;
  return (
    <GlassCard className="flex flex-col gap-3 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <CardTitle
          title="Suggested for Type-H4"
          hint="Gift for gift subs, Shake and Head pat as chat commands, Bit drop for cheers of 100 bits or more, and Hair off for mods (switches back after 30 seconds). Change anything below before saving."
        />
        <button
          type="button"
          disabled={missing === 0 || full}
          onClick={onAdd}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--color-brand-strong)] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[var(--color-brand-strong)]/85 disabled:opacity-50"
        >
          <Sparkles className="h-4 w-4" aria-hidden />
          {missing === 0
            ? 'All added'
            : `Add ${missing === rows.length ? 'all five' : `the other ${missing}`}`}
        </button>
      </div>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {rows.map(({ suggestion, added, live }) => (
          <div
            key={suggestion.hotkey.id}
            className="flex flex-col gap-1 rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2"
          >
            <p className="flex items-center gap-1.5 text-sm text-white/85">
              {suggestion.label}
              {added && <Badge tone="purple">added</Badge>}
            </p>
            <p
              className="truncate font-mono text-[11px] text-white/40"
              title={suggestion.hotkey.name}
            >
              {suggestion.hotkey.name}
            </p>
            {live === undefined ? null : live ? (
              <p className="flex items-center gap-1 text-[11px] text-[var(--color-success)]">
                <Check className="h-3 w-3" aria-hidden /> On {modelName ?? 'the loaded model'}
              </p>
            ) : (
              <p className="text-[11px] text-[var(--color-warning)]">
                Not on {modelName ?? 'the loaded model'}
              </p>
            )}
          </div>
        ))}
      </div>
    </GlassCard>
  );
}

/** A row's Play result. */
export interface PlayResult {
  tone: BonkTone;
  message: string;
}

/** The loaded model's hotkeys, searchable, each with "Add as action" and "Play". */
export function ModelHotkeyList({
  status,
  isAdded,
  full,
  playing,
  result,
  onAdd,
  onPlay,
}: {
  status: TwitchBonkOverlayStatus | null;
  isAdded: (hotkey: TwitchBonkModelHotkey) => boolean;
  full: boolean;
  /** The hotkey id being played. */
  playing: string | null;
  result: { id: string; result: PlayResult } | null;
  onAdd: (hotkey: TwitchBonkModelHotkey) => void;
  onPlay: (hotkey: TwitchBonkModelHotkey) => void;
}) {
  const [query, setQuery] = useState('');
  const hotkeys = useMemo(
    () => (status?.vts === 'connected' && status.model ? (status.hotkeys ?? null) : null),
    [status],
  );
  const shown = useMemo(() => {
    const wanted = query.trim().toLowerCase();
    if (!hotkeys) return [];
    return wanted
      ? hotkeys.filter(
          (hotkey) =>
            hotkey.name.toLowerCase().includes(wanted) ||
            hotkey.file.toLowerCase().includes(wanted),
        )
      : hotkeys;
  }, [hotkeys, query]);

  return (
    <GlassCard className="flex flex-col gap-3 p-5">
      <CardTitle
        title="Hotkeys on the loaded model"
        hint="Straight from VTube Studio through the overlay. Play presses one on stream now (expressions toggle); Add as action makes it something chat or channel events can set off."
      />
      {!hotkeys ? (
        <p className="text-sm text-white/45">
          {status?.vts === 'connected' && status.model
            ? 'Waiting for the overlay to list the hotkeys. If this stays, refresh the Bonk browser source in OBS.'
            : 'Shown once the overlay is open and connected to VTube Studio with a model loaded.'}
        </p>
      ) : hotkeys.length === 0 ? (
        <p className="text-sm text-white/45">This model has no hotkeys in VTube Studio.</p>
      ) : (
        <>
          <div className="relative max-w-sm">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/35"
              aria-hidden
            />
            <input
              className={`${inputClass} pl-8`}
              value={query}
              placeholder="Search hotkeys"
              aria-label="Search hotkeys"
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="flex max-h-[26rem] flex-col gap-1.5 overflow-y-auto pr-1">
            {shown.length === 0 && <p className="text-sm text-white/45">No hotkey matches.</p>}
            {shown.map((hotkey) => {
              const added = isAdded(hotkey);
              const own = result?.id === hotkey.id ? result.result : null;
              return (
                <div
                  key={hotkey.id}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-1.5 text-sm text-white/85">
                      <span className="truncate">{hotkey.name || hotkey.id}</span>
                      <Badge>{modelHotkeyTypeLabel(hotkey.type)}</Badge>
                      {added && <Badge tone="purple">action</Badge>}
                    </p>
                    {own && (
                      <p role="status" className={`text-xs ${TONE_TEXT[own.tone]}`}>
                        {own.message}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={playing !== null}
                    onClick={() => onPlay(hotkey)}
                    className={buttonClass}
                    aria-label={`Play ${hotkey.name || hotkey.id} now`}
                  >
                    {playing === hotkey.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Play className="h-4 w-4" aria-hidden />
                    )}
                    Play
                  </button>
                  <button
                    type="button"
                    disabled={full}
                    onClick={() => onAdd(hotkey)}
                    className={buttonClass}
                  >
                    <Plus className="h-4 w-4" aria-hidden />
                    Add as action
                  </button>
                </div>
              );
            })}
          </div>
        </>
      )}
    </GlassCard>
  );
}
