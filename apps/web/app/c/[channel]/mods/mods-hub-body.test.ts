import * as React from 'react';
import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

/**
 * The mods' hub page's access decisions (mods-hub-page.tsx with
 * mods-hub-body.tsx): the tool links and the TTS waiting count only ever
 * reach the broadcaster and mods, and the count isn't even asked for
 * otherwise.
 */

vi.mock('@refx/database', () => ({ prisma: {}, TWITCH_BROADCASTER_ID_PREFIX: 'broadcaster:' }));
// The sign-out button's server action and router, which need a running Next app.
vi.mock('../../../../lib/viewer-actions', () => ({ signOutViewer: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('next/link', () => ({
  default: ({ prefetch: _prefetch, ...props }: Record<string, unknown>) => createElement('a', props),
}));

// The tests compile JSX the classic way (tsconfig's "preserve" is Next's to handle).
(globalThis as { React?: typeof React }).React = React;

const { ModsHubBody } = await import('./mods-hub-body');
const { modsHubView, modsHubWaitingCount } = await import('../../../../lib/mods-hub');

type View = ComponentProps<typeof ModsHubBody>['view'];
const TOOLS = ['deck', 'ttsqueue'] as const;
const CHANNEL = 'thesleepyfroggo';

const render = (view: View, waiting: number | null) =>
  renderToStaticMarkup(
    createElement(ModsHubBody, {
      channel: CHANNEL,
      view,
      viewer: view.kind === 'signin' ? null : { name: 'Froggo Fan', login: 'froggofan' },
      notice: null,
      loginHref: '/api/viewer/login?guild=1&to=mods',
      toolHrefs: { deck: '/deck', ttsqueue: '/tts/queue' },
      waiting,
      dashboardHref: '/servers/1/twitch',
      demo: true,
    }),
  );

const OUTSIDERS = {
  signin: modsHubView({ kind: 'signin' }, TOOLS, CHANNEL),
  denied: modsHubView({ kind: 'denied' }, TOOLS, CHANNEL),
  unchecked: modsHubView({ kind: 'unchecked' }, TOOLS, CHANNEL),
  'no-mod-check (reconnect)': modsHubView({ kind: 'no-mod-check', check: 'reconnect' }, TOOLS, CHANNEL),
  'no-mod-check (missing)': modsHubView({ kind: 'no-mod-check', check: 'missing' }, TOOLS, CHANNEL),
};

describe('the mods’ hub for anyone who isn’t a mod', () => {
  for (const [name, view] of Object.entries(OUTSIDERS)) {
    it(`${name}: no tool links and no waiting count, even with tools on and messages waiting`, async () => {
      const html = render(view, 3);
      expect(html).not.toContain('href="/deck"');
      expect(html).not.toContain('href="/tts/queue"');
      expect(html).not.toMatch(/waiting/i);
      // Everyone still gets the streamer's dashboard link.
      expect(html).toContain('href="/servers/1/twitch"');

      const count = vi.fn(async () => 3);
      await expect(modsHubWaitingCount(view, count)).resolves.toBeNull();
      expect(count).not.toHaveBeenCalled();
    });
  }
});

describe('the mods’ hub for the broadcaster and mods', () => {
  it('links each tool that is on and shows the waiting count', async () => {
    const view = modsHubView({ kind: 'staff', role: 'moderator' }, TOOLS, CHANNEL);
    const count = vi.fn(async () => 3);
    const waiting = await modsHubWaitingCount(view, count);
    expect(count).toHaveBeenCalledTimes(1);
    expect(waiting).toBe(3);

    const html = render(view, waiting);
    expect(html).toContain('href="/deck"');
    expect(html).toContain('href="/tts/queue"');
    expect(html).toContain('3 waiting');
  });

  it('doesn’t count the queue when TTS approval is off, or when no tool is on', async () => {
    const count = vi.fn(async () => 3);
    const deckOnly = modsHubView({ kind: 'staff', role: 'broadcaster' }, ['deck'], CHANNEL);
    await expect(modsHubWaitingCount(deckOnly, count)).resolves.toBeNull();
    const none = modsHubView({ kind: 'staff', role: 'broadcaster' }, [], CHANNEL);
    await expect(modsHubWaitingCount(none, count)).resolves.toBeNull();
    expect(count).not.toHaveBeenCalled();

    const html = render(none, null);
    expect(html).not.toContain('href="/deck"');
    expect(html).not.toContain('href="/tts/queue"');
    expect(html).toContain('No mod tools yet');
  });
});
