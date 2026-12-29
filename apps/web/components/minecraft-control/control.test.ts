import * as React from 'react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { McConsoleAnswer } from '../../lib/minecraft-console';
import {
  MC_ACTIONS,
  type McEvents,
  type McServerState,
  type McView,
} from '../../lib/minecraft-control';

/** What the Minecraft page shows of the events and the console, to whom and when. */

(globalThis as { React?: typeof React }).React = React;
vi.mock('../../lib/minecraft-control-actions', () => ({ minecraftAction: vi.fn() }));
const { MinecraftControl } = await import('./control');
const { OpenConsole } = await import('./console');

const NOW = 1_798_000_000_000;
const events: McEvents = {
  auto: true,
  nextInMs: null,
  minPlayers: 2,
  running: [{ id: 'xp', name: 'Double XP', on: true, startsInMs: 0, leftMs: 240_000, by: 'Ann' }],
  list: [
    { id: 'xp', name: 'Double XP', kind: 'bonus', minutes: 8, about: 'Twice!' },
    { id: 'boss', name: '<b>King</b>', kind: 'fight', minutes: 5, about: '' },
  ],
};
const show = (
  admin: boolean,
  state: McServerState = 'running',
  part: McEvents | null = events,
  capabilities: readonly string[] = MC_ACTIONS,
) =>
  renderToStaticMarkup(
    createElement(MinecraftControl, {
      guildId: '1',
      admin,
      demo: true,
      view: {
        now: NOW,
        link: 'live',
        lastSeenAt: NOW,
        publicStatus: null,
        history: [],
        snapshot: {
          at: NOW,
          capabilities: MC_ACTIONS.filter((action) => capabilities.includes(action)),
          job: null,
          events: part,
          server: {
            state,
            stateSince: 1,
            tps: 20,
            mspt: 1,
            maxPlayers: 20,
            players: [],
            memoryGb: null,
            diskFreeGb: null,
            lastBackup: null,
          },
        },
      } satisfies McView,
    }),
  );
const eventsCard = (html: string) => /<section[^>]*mc-events.*?<\/section>/s.exec(html)?.[0] ?? '';

describe('events', () => {
  it('an admin can press everything but what runs already', () => {
    const card = eventsCard(show(true));
    expect(card).toContain('4:00 left, started by Ann');
    expect(card).toContain('Next automatic event: after this one');
    expect(card).toContain('&lt;b&gt;King&lt;/b&gt;');
    expect(card.match(/<button[^>]*disabled=""/g)).toHaveLength(1);
  });

  it('a manager sees how they are doing, with every button off and the reason', () => {
    const card = eventsCard(show(false));
    expect(card).toContain('4:00 left, started by Ann');
    expect(card).toContain('Only the owner and the people they chose can do this.');
    const buttons = card.match(/<button[^>]*>/g) ?? [];
    expect(buttons.length).toBeGreaterThan(4);
    expect(buttons.filter((button) => !button.includes('disabled=""'))).toEqual([]);
  });

  it('come back when the server runs, and are left out when the game has none', () => {
    for (const state of ['stopped', 'starting', 'stopping', 'unknown'] as const) {
      expect(eventsCard(show(true, state, null))).toContain('Events are back when the server runs');
    }
    expect(eventsCard(show(true, 'running', null))).toBe('');
  });
});

describe('the console', () => {
  const answer: McConsoleAnswer = {
    lines: [
      { n: 1, t: NOW, k: 'chat', s: '<A> <script>alert(1)</script>' },
      { n: 2, t: NOW, k: 'chat', s: '<A> <img src=x onerror=alert(1)>', gap: true },
      { n: 3, t: NOW, k: 'chat', s: 'javascript:alert(1) https://example.com' },
    ],
    last: 3,
    gap: false,
    commands: [],
  };
  const open = (state: McServerState | null, reachable = true) =>
    renderToStaticMarkup(
      createElement(OpenConsole, {
        guildId: '1',
        state,
        reachable,
        post: vi.fn(),
        demo: answer,
      }),
    );

  it('is there for admins only, closed at first, and only when the game server has one', () => {
    expect(show(true)).toContain('id="mc-console"');
    expect(show(true)).toContain('aria-expanded="false"');
    expect(show(true)).not.toContain('role="log"');
    expect(show(false).toLowerCase()).not.toContain('console');
    const old = MC_ACTIONS.filter((action) => action !== 'console');
    expect(show(true, 'running', null, old)).not.toContain('id="mc-console"');
  });

  it('shows what players write as text, and links nothing', () => {
    const html = open('running');
    expect(html).toContain('&lt;A&gt; &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toMatch(/<script|<img|<a |href/);
    expect(html.match(/Some lines are missing here/g)).toHaveLength(1);
  });

  it('keeps the lines while nothing can be typed, and says why', () => {
    for (const [html, why] of [
      [open('stopped'), 'The server is not running'],
      [open('starting'), 'The server is not running'],
      [open('stopping'), 'The server is not running'],
      [open(null), 'No connection to the game server'],
      [open('running', false), 'The dashboard isn’t answering'],
    ] as const) {
      expect(html).toMatch(/<input[^>]*disabled=""/);
      expect(html).toContain(why);
      expect(html).toContain('https://example.com');
    }
    expect(open('running')).not.toMatch(/<input[^>]*disabled=""/);
    expect(open('unknown')).not.toMatch(/<input[^>]*disabled=""/);
  });
});
