'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, useTransition, type CSSProperties } from 'react';
import { useRouter } from 'next/navigation';
import { List, ToggleLeft, ToggleRight } from 'lucide-react';
import { MODULE_META, groupedModuleMeta, type ModuleCategory } from '../lib/modules';
import { setAllModulesEnabled } from '../lib/config-actions';
import { ModuleCard } from './module-card';
import { ModuleToggle } from './module-toggle';
import { useDashboardPath } from './dashboard-links';
import { buttonClass } from './ui/button';
import { EmptyState } from './ui/empty-state';
import { Art } from './pond/art';
import { BrandIcon } from './pond/brand-icon';

type Filter = 'all' | ModuleCategory;
/** Null until picked: the stylesheet then shows the pond on wide screens, the list on narrow. */
type Way = 'pond' | 'list' | null;

const TABS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'core', label: 'Core' },
  { key: 'utility', label: 'Utility' },
];

function countFor(key: Filter): number {
  return key === 'all' ? MODULE_META.length : MODULE_META.filter((m) => m.category === key).length;
}

/** A steady, made-up-looking offset so the leaves don't sit in a ruler's line. */
const wobble = (i: number, seed: number, by: number): number =>
  Math.round(((((i * 7919 + seed * 104729) % 97) / 97) * 2 - 1) * by);

export function ModuleGrid({
  guildId,
  enabled,
  disabledModules = [],
}: {
  guildId: string;
  /** module key -> enabled. Plain object so it serializes across the server boundary. */
  enabled: Record<string, boolean>;
  /** Modules the owner has globally disabled — hidden from the grid entirely. */
  disabledModules?: string[];
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const [way, setWay] = useState<Way>(null);
  const [bulkPending, startBulk] = useTransition();
  const router = useRouter();
  const dash = useDashboardPath();

  // Once mounted, mark which of the two the stylesheet is showing.
  useEffect(() => {
    setWay((now) => now ?? (window.matchMedia('(max-width: 1080px)').matches ? 'list' : 'pond'));
  }, []);

  // Hopps rests beside the last leaf pointed at or tabbed to.
  const water = useRef<HTMLDivElement>(null);
  const [seat, setSeat] = useState<{ x: number; y: number } | null>(null);
  function sit(leaf: Element): void {
    const box = water.current?.getBoundingClientRect();
    const pad = leaf.querySelector('.lf-pad')?.getBoundingClientRect();
    // Its note opens inwards at either side of the pond.
    if (box && pad) {
      const middle = pad.left + pad.width / 2;
      leaf.setAttribute(
        'data-edge',
        middle - box.left < 130 ? 'left' : box.right - middle < 130 ? 'right' : 'no',
      );
    }
    if (box && pad) setSeat({ x: pad.right - box.left - 26, y: pad.top - box.top - 12 });
  }
  useEffect(() => {
    const first = water.current?.querySelector('.lf[data-on="true"]');
    if (first) sit(first);
    const lost = (): void => setSeat(null);
    window.addEventListener('resize', lost);
    return () => window.removeEventListener('resize', lost);
  }, [filter, way]);

  function bulkToggle(nextEnabled: boolean): void {
    if (
      !nextEnabled &&
      !window.confirm('Turn off ALL modules for this server? Their settings are kept.')
    ) {
      return;
    }
    startBulk(async () => {
      // Idempotent server-side: already-matching modules are skipped and
      // globally-disabled modules are untouched.
      await setAllModulesEnabled(guildId, nextEnabled).catch(() => undefined);
      router.refresh(); // reflect every card's new state without a manual refresh
    });
  }

  // For each group, its modules under a heading. The active filter narrows each
  // group; empty groups drop out. Modules the owner globally disabled are
  // hidden, so users never see or reach them.
  const groups = useMemo(() => {
    const off = new Set(disabledModules);
    return (
      groupedModuleMeta()
        // The Twitch bot is switched on from its own Overview page.
        .filter((entry) => entry.group !== 'Twitch')
        .map((entry) => ({
          ...entry,
          modules: entry.modules.filter(
            (m) => !off.has(m.module) && (filter === 'all' || m.category === filter),
          ),
        }))
        .filter((entry) => entry.modules.length > 0)
    );
  }, [filter, disabledModules]);

  let n = 0;

  return (
    <section className="modules flex flex-col gap-4" aria-label="Modules" data-way={way ?? 'auto'}>
      <div className="bar">
        <div className="n-seg" role="group" aria-label="Filter modules">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setFilter(t.key)}
              aria-pressed={filter === t.key}
            >
              {t.label}
              <b className="num">{countFor(t.key)}</b>
            </button>
          ))}
        </div>
        <div className="n-seg ways" role="group" aria-label="Show as">
          <button type="button" aria-pressed={way === 'pond'} onClick={() => setWay('pond')}>
            <BrandIcon n="lily" size={15} />
            Pond
          </button>
          <button type="button" aria-pressed={way === 'list'} onClick={() => setWay('list')}>
            <List aria-hidden className="h-4 w-4" />
            List
          </button>
        </div>
        <button
          type="button"
          onClick={() => bulkToggle(true)}
          disabled={bulkPending}
          className={buttonClass('secondary', 'sm', 'push')}
        >
          <ToggleRight aria-hidden className="h-4 w-4" /> Enable all
        </button>
        <button
          type="button"
          onClick={() => bulkToggle(false)}
          disabled={bulkPending}
          className={buttonClass('ghost', 'sm')}
        >
          <ToggleLeft aria-hidden className="h-4 w-4" /> Disable all
        </button>
      </div>

      {groups.length === 0 ? (
        <EmptyState
          bordered
          title="No modules in this view"
          description="Try another filter to see the rest."
        />
      ) : (
        <>
          <div className="water" ref={water}>
            {groups.map(({ group, modules }) => (
              <div
                key={group}
                className="bed"
                style={{ '--n': Math.min(modules.length, 9) } as CSSProperties}
              >
                <h2>
                  {group}
                  <small>
                    {modules.filter((m) => enabled[m.module]).length} of {modules.length} on
                  </small>
                </h2>
                <ul className="leaves">
                  {modules.map((meta) => {
                    const i = n++;
                    const on = enabled[meta.module] ?? false;
                    const Icon = meta.icon;
                    return (
                      <li
                        key={meta.module}
                        className="lf"
                        data-on={on}
                        onPointerEnter={(e) => sit(e.currentTarget)}
                        onFocus={(e) => sit(e.currentTarget)}
                        style={
                          {
                            '--dx': `${wobble(i, 1, 6)}px`,
                            '--dy': `${wobble(i, 2, 7)}px`,
                            '--r': `${wobble(i, 3, 60)}deg`,
                            '--i': Math.min(i, 14),
                          } as CSSProperties
                        }
                      >
                        <Link
                          className="lf-go"
                          prefetch={false}
                          href={dash(guildId, `/${meta.configSlug}`)}
                        >
                          <span className="lf-pad">
                            <Leaf />
                            <Icon aria-hidden className="lf-icon" />
                          </span>
                          <span className="lf-name">{meta.name}</span>
                          <span className="sr-only">{on ? ', on' : ', off'}</span>
                        </Link>
                        <div className="tip">
                          <p>
                            <b>{meta.name}</b>
                            {meta.description}
                          </p>
                          <div className="tip-do">
                            <ModuleToggle
                              guildId={guildId}
                              module={meta.module}
                              initialEnabled={on}
                              label={meta.name}
                            />
                            {on ? 'On' : 'Off'}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
            {seat && (
              <span
                className="hopps"
                aria-hidden="true"
                style={{ transform: `translate(${seat.x}px, ${seat.y}px)` }}
              >
                <Art n="frog" w={42} />
              </span>
            )}
          </div>

          <div className="plain flex-col gap-6">
            {groups.map(({ group, modules }) => (
              <div key={group} className="flex flex-col gap-3">
                <h2 className="n-h3">
                  {group} <span className="n-hint">{modules.length}</span>
                </h2>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                  {modules.map((meta) => (
                    <ModuleCard
                      key={meta.module}
                      guildId={guildId}
                      meta={meta}
                      enabled={enabled[meta.module] ?? false}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

/** A lily leaf seen from above: flat when the module is on, folded when it is off. */
function Leaf() {
  return (
    <svg className="leaf" viewBox="0 0 100 100" aria-hidden="true">
      <g className="shut">
        <path
          d="M50 7 C73 24 73 76 50 93 C27 76 27 24 50 7 Z"
          fill="#2c4638"
          stroke="#182a20"
          strokeWidth="5"
          strokeLinejoin="round"
        />
        <path
          d="M50 9 C38 30 38 70 50 91 M50 9 C62 30 62 70 50 91"
          fill="none"
          stroke="#3d5e4b"
          strokeWidth="3"
          strokeLinecap="round"
        />
      </g>
      <g className="flat">
        <path
          d="M58 27 L59 9.6 A41.4 41.4 0 1 0 77.5 18.9 Z"
          fill="#8dbb73"
          stroke="#4a2c24"
          strokeWidth="5.5"
          strokeLinejoin="round"
        />
        <path
          d="M70 46 L83 43 M59 62 L71 76 M45 64 L39 81 M36 54 L18 58 M41 37 L28 24"
          fill="none"
          stroke="#6f9e5d"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
}
