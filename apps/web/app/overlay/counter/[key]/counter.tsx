'use client';

import { useEffect, useState } from 'react';
import { COUNTER_OVERLAY_POLL_MS } from '../../../../lib/counter-overlay';

/** Shows "Deaths: 5" and keeps the number current from the counter API. */
export function CounterDisplay({
  apiKey,
  name,
  label,
  size,
  color,
  outline,
  align,
}: {
  apiKey: string;
  name: string;
  label: string;
  size: number;
  color: string;
  outline: string;
  align: 'left' | 'center' | 'right';
}) {
  const [value, setValue] = useState<number | null>(null);
  const [bump, setBump] = useState(0);

  useEffect(() => {
    let stopped = false;
    let last: number | null = null;
    const load = async () => {
      try {
        const res = await fetch(`/api/counters/${apiKey}?name=${encodeURIComponent(name)}`, {
          cache: 'no-store',
        });
        if (!res.ok) return;
        const data = (await res.json()) as { value: number };
        if (stopped) return;
        if (last !== null && data.value !== last) setBump((n) => n + 1);
        last = data.value;
        setValue(data.value);
      } catch {
        // Keep showing the last value; the next poll tries again.
      }
    };
    void load();
    const timer = setInterval(load, COUNTER_OVERLAY_POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [apiKey, name]);

  if (value === null) return null;
  const stroke = Math.max(1, Math.round(size / 16));
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center',
        padding: stroke * 2,
        fontFamily: 'system-ui, "Segoe UI", sans-serif',
        fontWeight: 800,
        fontSize: size,
        lineHeight: 1.1,
        color,
        WebkitTextStroke: `${stroke}px ${outline}`,
        paintOrder: 'stroke fill',
        textShadow: `0 ${stroke}px ${stroke * 3}px rgba(0,0,0,0.45)`,
        whiteSpace: 'nowrap',
      }}
    >
      {label && <span style={{ marginRight: '0.3em' }}>{label}</span>}
      <span
        key={bump}
        style={{
          display: 'inline-block',
          animation: bump ? 'counter-pop 450ms ease-out' : undefined,
        }}
      >
        {value}
      </span>
      <style>
        {'@keyframes counter-pop{0%{transform:scale(1)}30%{transform:scale(1.35)}100%{transform:scale(1)}}' +
          '@media (prefers-reduced-motion: reduce){@keyframes counter-pop{0%,100%{transform:none}}}'}
      </style>
    </div>
  );
}
