'use client';

import type { KeyboardEvent, ReactNode } from 'react';

export interface PageTab<T extends string> {
  id: T;
  label: string;
  badge?: ReactNode;
}

/**
 * The tab strip on the Points and Rewards pages. The panels stay mounted and
 * are only hidden, so what was typed (and the queue's refreshing) carries on.
 */
export function PageTabs<T extends string>({
  label,
  idBase,
  tabs,
  value,
  onChange,
}: {
  label: string;
  idBase: string;
  tabs: PageTab<T>[];
  value: T;
  onChange: (next: T) => void;
}) {
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    // The page's motion layer also moves tabs with the arrows: don't step a second time.
    if (event.defaultPrevented) return;
    const at = tabs.findIndex((tab) => tab.id === value);
    const to =
      event.key === 'ArrowRight'
        ? at + 1
        : event.key === 'ArrowLeft'
          ? at - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? tabs.length - 1
              : null;
    if (to === null) return;
    event.preventDefault();
    const next = tabs[(to + tabs.length) % tabs.length];
    if (!next) return;
    onChange(next.id);
    document.getElementById(`${idBase}-tab-${next.id}`)?.focus();
  };

  return (
    <div className="n-tabs" role="tablist" aria-label={label} onKeyDown={move}>
      {tabs.map((tab) => (
        <button
          key={tab.id}
          id={`${idBase}-tab-${tab.id}`}
          type="button"
          role="tab"
          className="n-tab"
          aria-selected={tab.id === value}
          aria-controls={`${idBase}-panel-${tab.id}`}
          tabIndex={tab.id === value ? 0 : -1}
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
          {tab.badge}
        </button>
      ))}
    </div>
  );
}

/** The panel that goes with a tab of {@link PageTabs}. */
export function tabPanel(idBase: string, id: string, current: string) {
  return {
    id: `${idBase}-panel-${id}`,
    role: 'tabpanel',
    'aria-labelledby': `${idBase}-tab-${id}`,
    hidden: id !== current,
  } as const;
}
