import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MODULE_META } from '../../lib/modules';
import { dashGroups, dashRest, findList, findPages, itemFor, sideOf } from './nav';

const NONE = new Set<string>();
const PAGES = join(__dirname, '../../app/servers/[id]');

describe('the dashboard’s links', () => {
  it('open pages that exist', () => {
    for (const hit of findList(NONE, true, true)) {
      expect(existsSync(join(PAGES, hit.path, 'page.tsx')), hit.path || 'overview').toBe(true);
    }
  });

  it('reach every module’s own page', () => {
    const paths = findList(NONE).map((hit) => hit.path);
    for (const meta of MODULE_META)
      if (meta.configSlug) expect(paths).toContain(`/${meta.configSlug}`);
  });

  it('leave out what the owner switched off everywhere', () => {
    const paths = findList(new Set(['TICKETS'])).map((hit) => hit.path);
    expect(paths).not.toContain('/tickets');
    expect(paths).toContain('/welcome');
  });

  it('have the Minecraft server only on the homepage’s own server, on the Discord side', () => {
    const links = (home?: boolean) =>
      findList(NONE, home).filter((hit) => hit.path === '/minecraft');
    expect(links()).toEqual([]);
    expect(links(false)).toEqual([]);
    expect(links(true)).toMatchObject([{ label: 'Minecraft server', side: 'discord' }]);
    expect(itemFor(dashGroups('discord', NONE, true), '/minecraft')?.label).toBe(
      'Minecraft server',
    );
    expect(itemFor(dashGroups('twitch', NONE, true), '/minecraft')).toBeNull();
    expect(findPages(findList(NONE, true), 'restart', 'discord')[0]?.path).toBe('/minecraft');
  });

  it('show the video editor only to the people it is for', () => {
    const has = (editor?: boolean) =>
      findList(NONE, true, editor).some((hit) => hit.path === '/twitch/editor');
    expect(has()).toBe(false);
    expect(has(false)).toBe(false);
    expect(has(true)).toBe(true);
    expect(itemFor(dashGroups('twitch', NONE), '/twitch/editor')).toBeNull();
    expect(itemFor(dashGroups('twitch', NONE, false, true), '/twitch/editor')?.label).toBe(
      'Video editor',
    );
  });

  it('light the link a page belongs to, tabs and inner pages included', () => {
    const twitch = dashGroups('twitch', NONE);
    expect(itemFor(twitch, '/twitch/timers')?.label).toBe('Commands');
    expect(itemFor(twitch, '/twitch/points/viewers')?.label).toBe('Points');
    expect(itemFor(twitch, '/twitch/deck/device')?.label).toBe('Frog Deck');
    expect(itemFor(twitch, '/twitch')?.label).toBe('Overview');
    expect(itemFor(dashGroups('discord', NONE), '')?.label).toBe('Overview');
    expect(itemFor(twitch, '/twitch/nothing')).toBeNull();
  });
});

describe('the search', () => {
  it('looks on this side first, by name before other words', () => {
    const list = findList(NONE);
    expect(findPages(list, 'overview', 'twitch')[0]?.path).toBe('/twitch');
    expect(findPages(list, 'overview', 'discord')[0]?.path).toBe('');
    expect(findPages(list, 'timers', 'discord')[0]?.path).toBe('/twitch/timers');
    expect(findPages(list, 'xp rank', 'twitch')[0]?.path).toBe('/leveling');
    expect(findPages(list, 'zzzz', 'twitch')).toEqual([]);
  });

  it('shows only this side before anything is typed', () => {
    expect(findPages(findList(NONE), ' ', 'twitch').every((hit) => hit.side === 'twitch')).toBe(
      true,
    );
  });
});

it('reads the side and the rest of an address', () => {
  expect(dashRest('/servers/123/twitch/deck')).toBe('/twitch/deck');
  expect(dashRest('/servers/123')).toBe('');
  expect(sideOf('/twitch-chat')).toBe('discord');
  expect(sideOf('/twitch/deck')).toBe('twitch');
});
