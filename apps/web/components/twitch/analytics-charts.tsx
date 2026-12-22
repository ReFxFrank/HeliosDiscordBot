'use client';

import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';

/**
 * Small SVG charts for Twitch analytics. Single-series charts are pond green;
 * the moderation stack is green, gold and cream (far apart in lightness too).
 */

export const SERIES = '#3fa566';
export const CATEGORICAL = ['#2f8f5b', '#e8b84a', '#f4ddd2'] as const;
const GRID = 'rgba(255,255,255,0.06)';
const AXIS_TEXT = 'rgba(255,255,255,0.45)';

const fmt = (value: number) => value.toLocaleString('en-US');

/** Track the rendered width so SVG text stays crisp at any size. */
function useWidth<T extends HTMLElement>(): [(el: T | null) => void, number] {
  // State, not a ref: a chart that starts out empty gets its box only later.
  const [el, ref] = useState<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0));
    observer.observe(el);
    setWidth(el.getBoundingClientRect().width);
    return () => observer.disconnect();
  }, [el]);
  return [ref, width];
}

/**
 * 1, 2, 5 × 10ⁿ ticks from zero to at least `max`. Every series here is a
 * count, so steps are whole numbers (no "0.5 messages" gridlines).
 */
function niceTicks(max: number, count = 4): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw);
  const ticks: number[] = [];
  for (let v = 0; v <= max + step * 0.001; v += step) ticks.push(Math.round(v * 1000) / 1000);
  if ((ticks[ticks.length - 1] ?? 0) < max) ticks.push((ticks[ticks.length - 1] ?? 0) + step);
  return ticks;
}

const compact = (value: number) =>
  value >= 10_000
    ? `${Math.round(value / 1000)}k`
    : value >= 1000
      ? `${(value / 1000).toFixed(1)}k`
      : String(value);

function Tooltip({
  x,
  y,
  width,
  children,
}: {
  x: number;
  y: number;
  width: number;
  children: ReactNode;
}) {
  const left = Math.min(Math.max(x, 70), Math.max(width - 70, 70));
  return (
    <div
      className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-lg border border-[var(--color-line)] bg-[var(--color-base-elevated)] px-2.5 py-1.5 text-xs text-[var(--color-fg)]"
      style={{ left, top: y - 8 }}
    >
      {children}
    </div>
  );
}

function Empty({ height, children }: { height: number; children: ReactNode }) {
  return (
    <div
      className="flex items-center justify-center text-sm text-[var(--color-fg-muted)]"
      style={{ height }}
    >
      {children}
    </div>
  );
}

const PAD = { top: 12, right: 8, bottom: 24, left: 40 };
const MAX_BAR = 40;

export interface BarDatum {
  key: string;
  /** Short axis label (may be empty to skip). */
  label: string;
  value: number;
  tip: ReactNode;
}

/** One series of bars, rounded at the data end, 2px gaps. */
export function BarChart({
  data,
  height = 200,
  empty = 'Nothing yet.',
}: {
  data: BarDatum[];
  height?: number;
  empty?: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  if (data.length === 0 || data.every((d) => d.value === 0))
    return <Empty height={height}>{empty}</Empty>;
  const ticks = niceTicks(Math.max(...data.map((d) => d.value)));
  const top = ticks[ticks.length - 1] ?? 1;
  const plotW = Math.max(width - PAD.left - PAD.right, 0);
  const plotH = height - PAD.top - PAD.bottom;
  const slot = plotW / data.length;
  const gap = Math.min(2, slot * 0.2);
  // Thin marks: a lone bar shouldn't fill the whole chart.
  const barW = Math.min(Math.max(slot - gap, 1), MAX_BAR);
  const y = (v: number) => PAD.top + plotH - (v / top) * plotH;
  const labelEvery = Math.max(1, Math.ceil(data.length / Math.max(plotW / 56, 1)));
  const active = hover !== null ? data[hover] : null;

  return (
    <div ref={ref} className="relative w-full" onMouseLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label="Bar chart">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke={GRID} />
              <text x={PAD.left - 6} y={y(t) + 3} textAnchor="end" fontSize={10} fill={AXIS_TEXT}>
                {compact(t)}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const x = PAD.left + i * slot + (slot - barW) / 2;
            const h = Math.max(y(0) - y(d.value), d.value > 0 ? 2 : 0);
            const r = Math.min(4, barW / 2, h);
            return (
              <g key={d.key}>
                <path
                  d={`M${x},${y(0)} v${-(h - r)} q0,${-r} ${r},${-r} h${barW - 2 * r} q${r},0 ${r},${r} v${h - r} z`}
                  fill={SERIES}
                  opacity={hover === null || hover === i ? 1 : 0.45}
                />
                {i % labelEvery === 0 && d.label && (
                  <text
                    x={x + barW / 2}
                    y={height - 8}
                    textAnchor="middle"
                    fontSize={10}
                    fill={AXIS_TEXT}
                  >
                    {d.label}
                  </text>
                )}
                <rect
                  x={PAD.left + i * slot}
                  y={PAD.top}
                  width={slot}
                  height={plotH}
                  fill="transparent"
                  onMouseEnter={() => setHover(i)}
                />
              </g>
            );
          })}
        </svg>
      )}
      {active && hover !== null && (
        <Tooltip x={PAD.left + hover * slot + slot / 2} y={y(active.value)} width={width}>
          {active.tip}
        </Tooltip>
      )}
    </div>
  );
}

export interface LinePoint {
  t: number;
  v: number;
}

/** One series line (2px) with a hover crosshair. `t` is epoch ms. */
export function LineChart({
  points,
  height = 200,
  empty = 'Nothing yet.',
  unit,
  timeFormat = 'datetime',
  zeroBased = true,
}: {
  points: LinePoint[];
  height?: number;
  empty?: string;
  unit: string;
  timeFormat?: 'datetime' | 'date' | 'time';
  zeroBased?: boolean;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  if (points.length < 2) return <Empty height={height}>{empty}</Empty>;
  const values = points.map((p) => p.v);
  const minV = zeroBased ? 0 : Math.min(...values);
  const ticks = zeroBased
    ? niceTicks(Math.max(...values))
    : (() => {
        const span = Math.max(Math.max(...values) - minV, 1);
        return niceTicks(span).map((t) => Math.floor(minV) + t);
      })();
  const lo = zeroBased ? 0 : (ticks[0] ?? minV);
  const hi = ticks[ticks.length - 1] ?? 1;
  const t0 = points[0]!.t;
  const t1 = points[points.length - 1]!.t;
  const plotW = Math.max(width - PAD.left - PAD.right, 0);
  const plotH = height - PAD.top - PAD.bottom;
  const x = (t: number) => PAD.left + ((t - t0) / Math.max(t1 - t0, 1)) * plotW;
  const y = (v: number) => PAD.top + plotH - ((v - lo) / Math.max(hi - lo, 1)) * plotH;
  const label = (t: number) => {
    const d = new Date(t);
    if (timeFormat === 'time')
      return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    // 'date' points are UTC day buckets: label the bucket, not the viewer's local date.
    if (timeFormat === 'date')
      return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    return d.toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  };
  const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.t)},${y(p.v)}`).join(' ');
  const xTicks = [t0, t0 + (t1 - t0) / 2, t1];
  const active = hover !== null ? points[hover] : null;

  const onMove = (event: React.MouseEvent<SVGRectElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const t = t0 + ((event.clientX - box.left) / Math.max(box.width, 1)) * (t1 - t0);
    let best = 0;
    for (let i = 1; i < points.length; i++)
      if (Math.abs(points[i]!.t - t) < Math.abs(points[best]!.t - t)) best = i;
    setHover(best);
  };

  return (
    <div ref={ref} className="relative w-full" onMouseLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={`${unit} over time`}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke={GRID} />
              <text x={PAD.left - 6} y={y(t) + 3} textAnchor="end" fontSize={10} fill={AXIS_TEXT}>
                {/* Off-zero axes have small steps on big numbers: compact would repeat labels. */}
                {zeroBased ? compact(t) : fmt(t)}
              </text>
            </g>
          ))}
          {xTicks.map((t, i) => (
            <text
              key={i}
              x={x(t)}
              y={height - 8}
              textAnchor={i === 0 ? 'start' : i === 2 ? 'end' : 'middle'}
              fontSize={10}
              fill={AXIS_TEXT}
            >
              {label(t)}
            </text>
          ))}
          <path d={path} fill="none" stroke={SERIES} strokeWidth={2} strokeLinejoin="round" />
          {active && (
            <>
              <line
                x1={x(active.t)}
                x2={x(active.t)}
                y1={PAD.top}
                y2={PAD.top + plotH}
                stroke="rgba(255,255,255,0.25)"
              />
              <circle
                cx={x(active.t)}
                cy={y(active.v)}
                r={4}
                fill={SERIES}
                stroke="#17181b"
                strokeWidth={2}
              />
            </>
          )}
          <rect
            x={PAD.left}
            y={PAD.top}
            width={plotW}
            height={plotH}
            fill="transparent"
            onMouseMove={onMove}
          />
        </svg>
      )}
      {active && (
        <Tooltip x={x(active.t)} y={y(active.v)} width={width}>
          <span className="text-[var(--color-fg-muted)]">{label(active.t)}</span> ·{' '}
          <b>{fmt(active.v)}</b> {unit}
        </Tooltip>
      )}
    </div>
  );
}

export interface StackDatum {
  key: string;
  label: string;
  title: string;
  values: number[];
}

/** Stacked bars with a legend (moderation by source). Up to three series. */
export function StackedBarChart({
  data,
  series,
  height = 200,
  empty = 'Nothing yet.',
}: {
  data: StackDatum[];
  series: string[];
  height?: number;
  empty?: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const totals = data.map((d) => d.values.reduce((a, b) => a + b, 0));
  const legend = (
    <div className="mb-2 flex flex-wrap gap-3 text-xs text-[var(--color-fg-muted)]">
      {series.map((name, i) => (
        <span key={name} className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: CATEGORICAL[i] }} />
          {name}
        </span>
      ))}
    </div>
  );
  if (data.length === 0 || totals.every((t) => t === 0))
    return <Empty height={height}>{empty}</Empty>;
  const ticks = niceTicks(Math.max(...totals));
  const top = ticks[ticks.length - 1] ?? 1;
  const plotW = Math.max(width - PAD.left - PAD.right, 0);
  const plotH = height - PAD.top - PAD.bottom;
  const slot = plotW / data.length;
  const gap = Math.min(2, slot * 0.2);
  // Thin marks: a lone bar shouldn't fill the whole chart.
  const barW = Math.min(Math.max(slot - gap, 1), MAX_BAR);
  const scale = (v: number) => (v / top) * plotH;
  const y0 = PAD.top + plotH;
  const labelEvery = Math.max(1, Math.ceil(data.length / Math.max(plotW / 56, 1)));
  const active = hover !== null ? data[hover] : null;

  return (
    <div>
      {legend}
      <div ref={ref} className="relative w-full" onMouseLeave={() => setHover(null)}>
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label="Moderation actions per day">
            {ticks.map((t) => (
              <g key={t}>
                <line
                  x1={PAD.left}
                  x2={width - PAD.right}
                  y1={y0 - scale(t)}
                  y2={y0 - scale(t)}
                  stroke={GRID}
                />
                <text
                  x={PAD.left - 6}
                  y={y0 - scale(t) + 3}
                  textAnchor="end"
                  fontSize={10}
                  fill={AXIS_TEXT}
                >
                  {compact(t)}
                </text>
              </g>
            ))}
            {data.map((d, i) => {
              const x = PAD.left + i * slot + (slot - barW) / 2;
              let base = y0;
              return (
                <g key={d.key} opacity={hover === null || hover === i ? 1 : 0.45}>
                  {d.values.map((v, s) => {
                    if (v <= 0) return null;
                    const h = Math.max(scale(v) - 1, 1);
                    base -= scale(v);
                    return (
                      <rect
                        key={s}
                        x={x}
                        y={base + 1}
                        width={barW}
                        height={h}
                        rx={1.5}
                        fill={CATEGORICAL[s]}
                      />
                    );
                  })}
                  {i % labelEvery === 0 && (
                    <text
                      x={x + barW / 2}
                      y={height - 8}
                      textAnchor="middle"
                      fontSize={10}
                      fill={AXIS_TEXT}
                    >
                      {d.label}
                    </text>
                  )}
                  <rect
                    x={PAD.left + i * slot}
                    y={PAD.top}
                    width={slot}
                    height={plotH}
                    fill="transparent"
                    onMouseEnter={() => setHover(i)}
                  />
                </g>
              );
            })}
          </svg>
        )}
        {active && hover !== null && (
          <Tooltip
            x={PAD.left + hover * slot + slot / 2}
            y={y0 - scale(totals[hover] ?? 0)}
            width={width}
          >
            <div className="mb-0.5 text-[var(--color-fg-muted)]">{active.title}</div>
            {series.map((name, s) => (
              <div key={name} className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm" style={{ background: CATEGORICAL[s] }} />
                {name}: <b>{fmt(active.values[s] ?? 0)}</b>
              </div>
            ))}
          </Tooltip>
        )}
      </div>
    </div>
  );
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const clock = (hour: number) => `${hour % 12 || 12} ${hour % 24 < 12 ? 'AM' : 'PM'}`;

/**
 * Chat messages by weekday × hour in the viewer's own time zone. `hours` are
 * [epochMs of the hour, messages]; bucketing happens here so it's local time.
 */
export function HourHeatmap({ hours }: { hours: [number, number][] }) {
  const [hover, setHover] = useState<{ day: number; hour: number } | null>(null);
  const [grid, setGrid] = useState<number[][] | null>(null);
  useEffect(() => {
    const next = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
    for (const [at, messages] of hours) {
      const d = new Date(at);
      next[d.getDay()]![d.getHours()]! += messages;
    }
    setGrid(next);
  }, [hours]);
  if (!grid) return <Empty height={190}>Loading…</Empty>;
  const max = Math.max(...grid.flat());
  if (max === 0) return <Empty height={190}>No chat yet.</Empty>;
  const flat = grid.flat().indexOf(max);
  const busiest = `Busiest on ${DAY_NAMES[Math.floor(flat / 24)]}s from ${clock(flat % 24)} to ${clock((flat % 24) + 1)}.`;
  return (
    <div className="flex flex-col gap-3">
      <div className="heat" role="img" aria-label={`Chat by weekday and hour. ${busiest}`}>
        {grid.map((row, day) => (
          <div key={day} className="contents">
            <span>{DAYS[day]}</span>
            {row.map((v, hour) => (
              <span
                key={hour}
                className="hc"
                data-on={v > 0}
                style={
                  {
                    '--z': 0.35 + 0.65 * Math.sqrt(v / max),
                    '--o': 0.35 + 0.65 * (v / max),
                    '--t': `${(day * 67 + hour * 41) % 360}deg`,
                  } as CSSProperties
                }
                onMouseEnter={() => setHover({ day, hour })}
                onMouseLeave={() => setHover(null)}
              />
            ))}
            <span className="tot">{fmt(row.reduce((a, b) => a + b, 0))}</span>
          </div>
        ))}
        <span />
        {Array.from({ length: 24 }, (_, hour) => (
          <span key={hour} className={`hr${hour % 6 ? ' alt' : ''}`}>
            {hour % 3 === 0 ? clock(hour) : ''}
          </span>
        ))}
        <span className="tot hr">in all</span>
      </div>
      <p className="text-sm text-[var(--color-fg-secondary)]">
        {hover
          ? `${DAY_NAMES[hover.day]}, ${clock(hover.hour)}: ${fmt(grid[hover.day]![hover.hour]!)} messages`
          : `${busiest} Bigger and brighter pads mean more chat. Your local time.`}
      </p>
    </div>
  );
}
