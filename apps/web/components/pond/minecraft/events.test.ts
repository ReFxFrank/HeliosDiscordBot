import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as React from 'react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MINECRAFT_BOSSES,
  MINECRAFT_EVENT_GROUPS,
  type PublicEvents,
  type PublicRunningEvent,
} from '../../../lib/minecraft-events';
import type * as Clock from '../home/clock';

/** The events section, as the server first draws it. */

(globalThis as { React?: typeof React }).React = React;
/** The server doesn't know where a visitor is; a browser does, right after the first picture. */
let zone: string | undefined;
vi.mock('../home/clock', async (real) => ({
  ...(await real<typeof Clock>()),
  useVisitorClock: (now: number) => ({ now, zone }),
}));
afterEach(() => {
  zone = undefined;
});
const { Events } = await import('./events');
const { BOSS_PICTURES } = await import('./boss-art');

// 5:10 PM Eastern.
const NOW = Date.parse('2026-12-30T22:10:00Z');
const MINUTE = 60_000;
const show = (events: PublicEvents | null, offline = false) =>
  renderToStaticMarkup(createElement(Events, { events, serverNow: NOW, offline }));
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/ ([.,!])/g, '$1');
const run = (over: Partial<PublicRunningEvent> = {}): PublicRunningEvent => ({
  id: 'frost',
  name: 'Frost Giant',
  about: 'Brr.',
  fight: true,
  on: true,
  startsAt: NOW - MINUTE,
  endsAt: NOW + 4 * MINUTE,
  ...over,
});

describe('the events section', () => {
  it('shows every boss, every event, and how to join, with no report at all', () => {
    const html = show(null);
    for (const boss of MINECRAFT_BOSSES) expect(html).toContain(`<h4>${boss.name}</h4>`);
    for (const event of MINECRAFT_EVENT_GROUPS.flatMap((group) => group.events)) {
      expect(html).toContain(`<dt>${event.name}</dt>`);
    }
    expect(html).toContain('/event join');
    const words = text(html);
    expect(words).toContain('Next up Small boss in 50 min');
    expect(words).toContain('Every day at 7:00 AM and 7:00 PM ET.');
    expect(words).toContain('Every day at 9:00 PM ET.');
    expect(words).toContain('Medium boss 7:00 PM in 1 h 50 min');
    expect(words).not.toContain('Happening now');
  });

  it('puts what runs on the board, without inviting to a fight that began', () => {
    const words = text(show({ auto: true, running: [run()] }));
    expect(words).toContain('Happening now Frost Giant Brr. About 4 min left.');
    expect(words).not.toContain('Next up');
    expect(words).not.toContain('/event join now!');
  });

  it('calls people to a fight that is about to start', () => {
    const soon = run({ on: false, startsAt: NOW + 40_000 });
    const words = text(show({ auto: true, running: [soon] }));
    expect(words).toContain('Starting any moment Frost Giant');
    expect(words).toContain('/event join now!');
  });

  it('promises no times while events are switched off or the server is offline', () => {
    const off = text(show({ auto: false, running: [] }));
    expect(off).toContain('No schedule right now');
    expect(off).not.toContain('Next bosses');
    const down = text(show(null, true));
    expect(down).toContain('The server is offline');
    expect(down).not.toContain('Next bosses');
    // The report is newer than the page's own idea of the server.
    expect(text(show({ auto: true, running: [] }, true))).toContain('Next up');
  });

  it('uses the visitor’s own time once it is known', () => {
    zone = 'Asia/Kolkata';
    const words = text(show(null));
    expect(words).toContain('Next bosses, in your time zone');
    expect(words).toContain('Small boss 4:30 AM in 50 min');
    expect(words).toContain('Every day at 5:30 PM and 5:30 AM your time.');
    zone = 'America/Toronto';
    expect(text(show(null))).toContain('Every day at 7:00 AM and 7:00 PM ET.');
  });

  it('has a picture of every boss', () => {
    const folder = new URL('../../../public/minecraft/bosses/', import.meta.url);
    const html = show(null);
    for (const boss of MINECRAFT_BOSSES) {
      const file = `${BOSS_PICTURES[boss.id]?.file}.webp`;
      expect(existsSync(fileURLToPath(new URL(file, folder))), boss.id).toBe(true);
      expect(html).toContain(`src="/minecraft/bosses/${file}"`);
    }
  });

  it('writes names from the game as text', () => {
    expect(show({ auto: true, running: [run({ name: '<b>x</b>' })] })).toContain('&lt;b&gt;x');
  });
});
