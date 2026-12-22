'use client';

import { useEffect, useRef, type MouseEvent } from 'react';
import Link from 'next/link';

export interface BoardTab {
  key: string;
  label: string;
  href: string;
  current: boolean;
}

/**
 * The Discord board is its own page, so going there (or back) replaces the
 * tabs. Set on the way out; the new row then takes the focus back.
 */
let followed = false;

/** Which board, and in what order: plain links, each board and order has its own address. */
export function BoardTabs({ tabs }: { tabs: BoardTab[] }) {
  const nav = useRef<HTMLElement>(null);

  const current = tabs.find((tab) => tab.current)?.key;

  // On arriving, or when only the order changed (the link then kept the focus itself).
  useEffect(() => {
    if (!followed) return;
    followed = false;
    if (document.activeElement === document.body) {
      nav.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus({
        preventScroll: true,
      });
    }
  }, [current]);

  const follow = (event: MouseEvent, tab: BoardTab) => {
    // A click that opens another browser tab leaves this page as it is.
    const plain = !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
    followed = plain && !tab.current;
  };

  return (
    <nav className="d-tabs" aria-label="Rank by" ref={nav}>
      <span className="marker d-marker" data-marker="on" aria-hidden />
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          className="d-tab"
          href={tab.href}
          prefetch={false}
          scroll={false}
          aria-current={tab.current ? 'page' : undefined}
          onClick={(event) => follow(event, tab)}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
