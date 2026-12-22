import * as React from 'react';
import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { modsHubView } from '../../../lib/mods-hub';

/**
 * The froggo mods' hub must give tool links and the waiting count to the
 * broadcaster and mods only (the other channels' hub is tested beside its page).
 */

// The sign-out button's server action and router, which need a running Next app.
vi.mock('../../../lib/viewer-actions', () => ({ signOutViewer: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('next/link', () => ({
  default: ({ prefetch: _prefetch, ...props }: Record<string, unknown>) =>
    createElement('a', props),
}));

// The tests compile JSX the classic way (tsconfig's "preserve" is Next's to handle).
(globalThis as { React?: typeof React }).React = React;

const { ModsHub } = await import('./mods-hub');

type View = ComponentProps<typeof ModsHub>['view'];
const TOOLS = ['deck', 'ttsqueue'] as const;
const CHANNEL = 'thesleepyfroggo';

const render = (view: View, waiting: number | null) =>
  renderToStaticMarkup(
    createElement(ModsHub, {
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
  reconnect: modsHubView({ kind: 'no-mod-check', check: 'reconnect' }, TOOLS, CHANNEL),
  missing: modsHubView({ kind: 'no-mod-check', check: 'missing' }, TOOLS, CHANNEL),
};

describe('the froggo mods’ hub', () => {
  for (const [name, view] of Object.entries(OUTSIDERS)) {
    it(`${name}: no tool links and no count, only the dashboard`, () => {
      const html = render(view, 3);
      expect(html).not.toContain('href="/deck"');
      expect(html).not.toContain('href="/tts/queue"');
      expect(html).not.toContain('class="flag"');
      expect(html).not.toMatch(/\d (waiting|messages)/);
      expect(html).toContain('href="/servers/1/twitch"');
    });
  }

  it('gives a mod each tool that is on, with the real count', () => {
    const html = render(modsHubView({ kind: 'staff', role: 'moderator' }, TOOLS, CHANNEL), 3);
    expect(html).toContain('href="/deck"');
    expect(html).toContain('href="/tts/queue"');
    expect(html).toContain('3 messages are waiting for a mod.');
    expect(html).toContain('a mod here');
  });

  it('shows the deck on its own without a flag', () => {
    const html = render(
      modsHubView({ kind: 'staff', role: 'broadcaster' }, ['deck'], CHANNEL),
      null,
    );
    expect(html).toContain('href="/deck"');
    expect(html).not.toContain('href="/tts/queue"');
    expect(html).not.toContain('class="flag"');
  });

  it('says so when no tool is on', () => {
    const html = render(modsHubView({ kind: 'staff', role: 'moderator' }, [], CHANNEL), null);
    expect(html).toContain('No mod tools yet');
    expect(html).not.toContain('href="/deck"');
  });
});
