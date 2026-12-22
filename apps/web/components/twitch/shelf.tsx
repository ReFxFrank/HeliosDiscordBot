'use client';

import { useRef, type ReactNode } from 'react';
import { Trash2 } from 'lucide-react';
import { Switch } from '../ui/switch';
import './shelf.css';

/** A list of things on the left, the chosen one's settings on the right. */

export interface ShelfItem {
  id: string;
  title: string;
  subtitle?: string;
  enabled: boolean;
  badge?: ReactNode;
}

export function Shelf({
  items,
  selected,
  onSelect,
  onEnabled,
  onRemove,
  heading,
  top,
  foot,
  empty,
  children,
}: {
  items: ShelfItem[];
  /** The one being edited; it may be filtered out of `items` by a search. */
  selected: ShelfItem | undefined;
  onSelect: (id: string) => void;
  onEnabled: (id: string, next: boolean) => void;
  onRemove: (id: string) => void;
  heading?: ReactNode;
  top: ReactNode;
  foot?: ReactNode;
  empty: ReactNode;
  children: ReactNode;
}) {
  const page = useRef<HTMLDivElement>(null);
  /** On a phone the settings sit below the list: bring them into view. */
  const show = () => {
    if (window.matchMedia('(max-width: 820px)').matches) {
      requestAnimationFrame(() => page.current?.scrollIntoView({ block: 'start' }));
    }
  };
  return (
    <div className={`n-card pg-shelf ${selected ? '' : 'is-bare'}`}>
      <div className="shelf">
        {/* The button in here adds a new one, which opens. */}
        <div
          className="shelf-top"
          onClick={(e) => {
            if (e.target instanceof Element && e.target.closest('button')) show();
          }}
        >
          {top}
        </div>
        <ul className="shelf-list">
          {items.map((item) => (
            <li key={item.id} className={item.id === selected?.id ? 'is-picked' : undefined}>
              <button
                type="button"
                className="shelf-go"
                aria-pressed={item.id === selected?.id}
                onClick={() => {
                  onSelect(item.id);
                  show();
                }}
              >
                <b className={item.enabled ? undefined : 'is-off'}>{item.title}</b>
                {item.badge}
                {item.subtitle && <small>{item.subtitle}</small>}
              </button>
              <Switch
                checked={item.enabled}
                onChange={(next) => onEnabled(item.id, next)}
                label={`Enable ${item.title}`}
              />
            </li>
          ))}
        </ul>
        {foot && <div className="shelf-foot n-hint">{foot}</div>}
      </div>
      {/* Working in the editor picks it, so a search or rename can't swap it away mid-edit. */}
      {selected ? (
        <div
          key={selected.id}
          ref={page}
          className="shelf-page"
          data-in="fade"
          onFocus={() => onSelect(selected.id)}
        >
          <div className="shelf-page-h">
            <h2>{heading ?? selected.title}</h2>
            <button
              type="button"
              onClick={() => onRemove(selected.id)}
              aria-label={`Remove ${selected.title}`}
              className="n-btn n-btn-ghost n-btn-icon"
            >
              <Trash2 className="i h-4 w-4" aria-hidden />
            </button>
          </div>
          {children}
        </div>
      ) : (
        <div className="shelf-page">{empty}</div>
      )}
    </div>
  );
}

/** A row of choices where one is pressed. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  hint,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (next: T) => void;
  hint?: string;
}) {
  return (
    <div className="n-field">
      <span className="n-label">{label}</span>
      <div className="n-seg" role="group" aria-label={label}>
        <span className="marker" data-marker="on" aria-hidden />
        {options.map(([key, text]) => (
          <button
            key={key}
            type="button"
            aria-pressed={value === key}
            onClick={() => onChange(key)}
          >
            {text}
          </button>
        ))}
      </div>
      {hint && <span className="n-hint">{hint}</span>}
    </div>
  );
}
