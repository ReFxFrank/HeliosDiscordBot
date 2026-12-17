import { describe, expect, it } from 'vitest';
import {
  dashboardHref,
  dashboardPath,
  dashboardRoutePath,
  homeGuildId,
  longDashboardPath,
  parseHomeGuildId,
  safeDashboardReturnPath,
  shortDashboardPath,
  signInPath,
} from './dashboard-paths';

const HOME = '1569957462147080303';
const OTHER = '1400000000000000000';

describe('HOMEPAGE_GUILD_ID', () => {
  it('takes a Discord server id and nothing else', () => {
    expect(parseHomeGuildId(HOME)).toBe(HOME);
    expect(parseHomeGuildId(`  ${HOME} `)).toBe(HOME);
    for (const bad of [
      undefined,
      null,
      '',
      'thesleepyfroggo',
      '123',
      `${HOME}/x`,
      '../1569957462147080303',
    ]) {
      expect(parseHomeGuildId(bad), String(bad)).toBeNull();
    }
    expect(homeGuildId({ HOMEPAGE_GUILD_ID: HOME })).toBe(HOME);
    expect(homeGuildId({})).toBeNull();
  });
});

describe('dashboardPath', () => {
  it('gives the homepage server the short address', () => {
    expect(dashboardPath(HOME, '', HOME)).toBe('/dashboard');
    expect(dashboardPath(HOME, '/twitch/deck', HOME)).toBe('/dashboard/twitch/deck');
    expect(dashboardPath(HOME, '/twitch/deck/screen', HOME)).toBe('/dashboard/twitch/deck/screen');
    expect(dashboardPath(HOME, 'settings', HOME)).toBe('/dashboard/settings');
    expect(dashboardPath(HOME, '/twitch/analytics?range=7', HOME)).toBe(
      '/dashboard/twitch/analytics?range=7',
    );
    expect(dashboardPath(HOME, '?x=1', HOME)).toBe('/dashboard?x=1');
  });

  it('keeps the long address for every other server, and for all with the feature off', () => {
    expect(dashboardPath(OTHER, '', HOME)).toBe(`/servers/${OTHER}`);
    expect(dashboardPath(OTHER, '/twitch/deck', HOME)).toBe(`/servers/${OTHER}/twitch/deck`);
    expect(dashboardPath(HOME, '/twitch/tts', null)).toBe(`/servers/${HOME}/twitch/tts`);
  });

  it('reads the environment in dashboardHref', () => {
    const saved = process.env.HOMEPAGE_GUILD_ID;
    try {
      process.env.HOMEPAGE_GUILD_ID = HOME;
      expect(dashboardHref(HOME, '/twitch/deck')).toBe('/dashboard/twitch/deck');
      expect(dashboardHref(OTHER)).toBe(`/servers/${OTHER}`);
      delete process.env.HOMEPAGE_GUILD_ID;
      expect(dashboardHref(HOME, '/twitch/deck')).toBe(`/servers/${HOME}/twitch/deck`);
    } finally {
      if (saved === undefined) delete process.env.HOMEPAGE_GUILD_ID;
      else process.env.HOMEPAGE_GUILD_ID = saved;
    }
  });
});

describe('short ↔ long', () => {
  it('maps the short address to the real route', () => {
    expect(longDashboardPath('/dashboard', HOME)).toBe(`/servers/${HOME}`);
    expect(longDashboardPath('/dashboard/twitch/deck', HOME)).toBe(`/servers/${HOME}/twitch/deck`);
    expect(longDashboardPath('/dashboards', HOME)).toBeNull();
    expect(longDashboardPath('/servers/1/x', HOME)).toBeNull();
    expect(longDashboardPath('/dashboard', null)).toBeNull();
  });

  it('maps only the homepage server’s long address to the short one', () => {
    expect(shortDashboardPath(`/servers/${HOME}`, HOME)).toBe('/dashboard');
    expect(shortDashboardPath(`/servers/${HOME}/twitch/tts`, HOME)).toBe('/dashboard/twitch/tts');
    expect(shortDashboardPath(`/servers/${HOME}0`, HOME)).toBeNull();
    expect(shortDashboardPath(`/servers/${OTHER}/twitch`, HOME)).toBeNull();
    expect(shortDashboardPath('/servers', HOME)).toBeNull();
    expect(shortDashboardPath(`/servers/${HOME}`, null)).toBeNull();
  });

  it('reads either form as the same route', () => {
    expect(dashboardRoutePath('/dashboard/twitch', HOME)).toBe(`/servers/${HOME}/twitch`);
    expect(dashboardRoutePath(`/servers/${HOME}/twitch`, HOME)).toBe(`/servers/${HOME}/twitch`);
    expect(dashboardRoutePath('/dashboard/twitch', null)).toBe('/dashboard/twitch');
  });
});

describe('coming back after sign-in', () => {
  it('only accepts plain dashboard paths', () => {
    for (const ok of [
      '/dashboard',
      '/dashboard/twitch/deck',
      `/servers/${HOME}`,
      `/servers/${OTHER}/twitch/deck/screen`,
    ]) {
      expect(safeDashboardReturnPath(ok), ok).toBe(ok);
    }
    for (const bad of [
      null,
      undefined,
      '',
      '/',
      '/servers',
      '/servers/abc',
      '//evil.example',
      '/dashboard//evil.example',
      'https://evil.example/dashboard',
      '/dashboard/../api/x',
      '/dashboard?x=1',
      '/dashboardx',
      '/overlay/tts/secret',
      '/\\evil.example',
    ]) {
      expect(safeDashboardReturnPath(bad), String(bad)).toBeNull();
    }
  });

  it('builds the sign-in address', () => {
    expect(signInPath('/dashboard/twitch/deck')).toBe('/servers?next=%2Fdashboard%2Ftwitch%2Fdeck');
    expect(signInPath(null)).toBe('/servers');
    expect(signInPath('//evil.example')).toBe('/servers');
  });
});
