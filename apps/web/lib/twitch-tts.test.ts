import { describe, expect, it } from 'vitest';
import { TTS_POLLY_USAGE_TTL_SECONDS } from '@refx/shared';
import {
  isTtsMessageId,
  pollyGuildMonthlyCharLimit,
  pollyPreviewMonthlyCharLimit,
  releasePollyBudgets,
  releasePollyChars,
  reservePollyBudgets,
  reservePollyChars,
  ttsPollyGuildUsageKey,
  ttsPollyPreviewUsageKey,
  TTS_POLLY_TURNED_OFF,
  ttsFallbackNote,
  ttsPollyInfo,
  ttsPollyUsageText,
  type PollyUsageStore,
  parseTtsPreviewRequest,
  ttsByteRange,
  ttsPreviewLengthScale,
  ttsPreviewText,
  ttsPreviewUrl,
  parseTtsEngineStatus,
  parseTtsOverlayOptions,
  parseTtsOverlayRequest,
  ttsAgo,
  ttsHardStopMs,
  ttsOverlayColour,
  ttsSourceLabel,
  ttsStatusLabel,
} from './twitch-tts';

const ID = 'clx1b2c3d4e5f6g7h8i9j0k1l';

describe('parseTtsOverlayOptions', () => {
  it('uses the defaults for an empty link', () => {
    expect(parseTtsOverlayOptions({})).toEqual({
      caption: true,
      size: 32,
      color: '#ffffff',
      position: 'bottom',
      align: 'center',
    });
  });

  it('reads every option', () => {
    expect(
      parseTtsOverlayOptions({
        caption: '0',
        size: '48',
        color: 'ff0000',
        position: 'top',
        align: 'left',
      }),
    ).toEqual({ caption: false, size: 48, color: '#ff0000', position: 'top', align: 'left' });
  });

  it('clamps the size and ignores junk', () => {
    expect(parseTtsOverlayOptions({ size: '4' }).size).toBe(12);
    expect(parseTtsOverlayOptions({ size: '500' }).size).toBe(96);
    expect(parseTtsOverlayOptions({ size: 'big' }).size).toBe(32);
    expect(parseTtsOverlayOptions({ size: '' }).size).toBe(32);
    expect(parseTtsOverlayOptions({ size: '-20' }).size).toBe(32);
    expect(parseTtsOverlayOptions({ size: '40.6' }).size).toBe(41);
  });

  it('only accepts known positions and alignments', () => {
    expect(parseTtsOverlayOptions({ position: 'middle', align: 'justify' })).toMatchObject({
      position: 'bottom',
      align: 'center',
    });
    expect(parseTtsOverlayOptions({ align: 'right' }).align).toBe('right');
  });

  it('takes the first value of a repeated option', () => {
    expect(parseTtsOverlayOptions({ size: ['20', '90'], caption: ['off', '1'] })).toMatchObject({
      size: 20,
      caption: false,
    });
  });

  it('keeps the caption for anything but an off value', () => {
    for (const off of ['0', 'false', 'OFF', 'no', 'hide']) {
      expect(parseTtsOverlayOptions({ caption: off }).caption).toBe(false);
    }
    expect(parseTtsOverlayOptions({ caption: '1' }).caption).toBe(true);
  });
});

describe('ttsOverlayColour', () => {
  it('accepts hex with or without # and colour names', () => {
    expect(ttsOverlayColour('fff', '#000')).toBe('#fff');
    expect(ttsOverlayColour('#A1B2C3', '#000')).toBe('#A1B2C3');
    expect(ttsOverlayColour('gold', '#000')).toBe('gold');
  });

  it('falls back for anything that could break out of the style', () => {
    expect(ttsOverlayColour('red;background:url(x)', '#000')).toBe('#000');
    expect(ttsOverlayColour('rgb(1,2,3)', '#000')).toBe('#000');
    expect(ttsOverlayColour('#12345', '#000')).toBe('#000');
    expect(ttsOverlayColour(undefined, '#000')).toBe('#000');
  });
});

describe('isTtsMessageId', () => {
  it('accepts the bot’s UUIDs and cuids only', () => {
    expect(isTtsMessageId(ID)).toBe(true);
    expect(isTtsMessageId('3f2b8c1e-9d4a-4f6b-8e2c-1a7d5b9c0e34')).toBe(true);
    expect(isTtsMessageId('-3f2b8c1e-9d4a-4f6b-8e2c-1a7d5b9c0e3')).toBe(false);
    expect(isTtsMessageId('3F2B8C1E-9D4A-4F6B-8E2C-1A7D5B9C0E34')).toBe(false);
    expect(isTtsMessageId('short')).toBe(false);
    expect(isTtsMessageId(`${ID}/../x`)).toBe(false);
    expect(isTtsMessageId(ID.toUpperCase())).toBe(false);
    expect(isTtsMessageId(42)).toBe(false);
    expect(isTtsMessageId(null)).toBe(false);
  });
});

describe('parseTtsOverlayRequest', () => {
  it('parses a release', () => {
    expect(parseTtsOverlayRequest({ action: 'release', id: ID })).toEqual({
      action: 'release',
      id: ID,
    });
    expect(parseTtsOverlayRequest({ action: 'release' })).toBeNull();
  });

  it('parses the three calls', () => {
    expect(parseTtsOverlayRequest({ action: 'next' })).toEqual({ action: 'next' });
    expect(parseTtsOverlayRequest({ action: 'state', id: ID })).toEqual({
      action: 'state',
      id: ID,
    });
    expect(parseTtsOverlayRequest({ action: 'done', id: ID, result: 'played' })).toEqual({
      action: 'done',
      id: ID,
      result: 'played',
    });
    expect(parseTtsOverlayRequest({ action: 'done', id: ID, result: 'error' })).toMatchObject({
      result: 'error',
    });
  });

  it('drops extra fields', () => {
    expect(parseTtsOverlayRequest({ action: 'next', guildId: '123' })).toEqual({ action: 'next' });
  });

  it('refuses bad bodies', () => {
    expect(parseTtsOverlayRequest(null)).toBeNull();
    expect(parseTtsOverlayRequest('next')).toBeNull();
    expect(parseTtsOverlayRequest([{ action: 'next' }])).toBeNull();
    expect(parseTtsOverlayRequest({ action: 'skip', id: ID })).toBeNull();
    expect(parseTtsOverlayRequest({ action: 'state' })).toBeNull();
    expect(parseTtsOverlayRequest({ action: 'state', id: 'bad id' })).toBeNull();
    expect(parseTtsOverlayRequest({ action: 'done', id: ID })).toBeNull();
    expect(parseTtsOverlayRequest({ action: 'done', id: ID, result: 'skipped' })).toBeNull();
  });
});

describe('ttsHardStopMs', () => {
  it('stops a little after the clip, never past the limit', () => {
    expect(ttsHardStopMs(5000, 30)).toBe(7000);
    expect(ttsHardStopMs(29_000, 30)).toBe(30_000);
    expect(ttsHardStopMs(60_000, 30)).toBe(30_000);
  });

  it('uses the limit when the length is unknown', () => {
    expect(ttsHardStopMs(0, 20)).toBe(20_000);
    expect(ttsHardStopMs(Number.NaN, 20)).toBe(20_000);
    expect(ttsHardStopMs(1000, Number.NaN)).toBe(3000);
  });
});

describe('labels', () => {
  it('names statuses and sources, passing unknown ones through', () => {
    expect(ttsStatusLabel('pending')).toBe('Needs approval');
    expect(ttsStatusLabel('mystery')).toBe('mystery');
    expect(ttsSourceLabel('reward')).toBe('Channel points');
    expect(ttsSourceLabel('other')).toBe('other');
  });
});

describe('ttsAgo', () => {
  const now = new Date('2026-11-17T12:00:00Z');
  const before = (seconds: number) => new Date(now.getTime() - seconds * 1000);
  it('rounds to the biggest unit', () => {
    expect(ttsAgo(before(2), now)).toBe('just now');
    expect(ttsAgo(before(42), now)).toBe('42s ago');
    expect(ttsAgo(before(5 * 60 + 10), now)).toBe('5m ago');
    expect(ttsAgo(before(3 * 3600), now)).toBe('3h ago');
    expect(ttsAgo(before(2 * 86_400), now)).toBe('2d ago');
    expect(ttsAgo(new Date(now.getTime() + 5000), now)).toBe('just now');
  });
});

describe('parseTtsEngineStatus', () => {
  it('reads what the bot stores', () => {
    expect(
      parseTtsEngineStatus(
        JSON.stringify({ ok: true, voices: ['en_US-joe-medium', 3], checkedAt: 1 }),
      ),
    ).toEqual({ ok: true, voices: ['en_US-joe-medium'], checkedAt: 1 });
    expect(parseTtsEngineStatus(JSON.stringify({ ok: false, error: 'down' }))).toEqual({
      ok: false,
      voices: [],
      checkedAt: 0,
      error: 'down',
    });
  });

  it('keeps the Amazon Polly part', () => {
    const polly = {
      configured: true,
      ok: false,
      monthChars: 12_345,
      limit: 1_000_000,
      error: 'AWS rejected the key',
      checkedAt: 5,
    };
    expect(
      parseTtsEngineStatus(JSON.stringify({ ok: true, voices: [], checkedAt: 1, polly })),
    ).toEqual({ ok: true, voices: [], checkedAt: 1, polly });
  });

  it('cleans or drops a broken Polly part', () => {
    expect(
      parseTtsEngineStatus(
        JSON.stringify({
          ok: true,
          polly: { configured: true, ok: true, monthChars: -4, limit: 'lots', error: 7 },
        }),
      )?.polly,
    ).toEqual({ configured: true, ok: true, monthChars: 0, limit: 0, checkedAt: 0 });
    expect(
      parseTtsEngineStatus(JSON.stringify({ ok: true, polly: { ok: true } })),
    ).not.toHaveProperty('polly');
    expect(parseTtsEngineStatus(JSON.stringify({ ok: true, polly: [1] }))).not.toHaveProperty(
      'polly',
    );
  });

  it('treats missing or broken values as no report', () => {
    expect(parseTtsEngineStatus(null)).toBeNull();
    expect(parseTtsEngineStatus('')).toBeNull();
    expect(parseTtsEngineStatus('{nope')).toBeNull();
    expect(parseTtsEngineStatus('null')).toBeNull();
    expect(parseTtsEngineStatus(JSON.stringify({ voices: [] }))).toBeNull();
  });
});

describe('voice preview', () => {
  it('accepts known voices and clamps the speed', () => {
    expect(
      parseTtsPreviewRequest(new URLSearchParams('voice=en_US-joe-medium&speed=1.25&name=1')),
    ).toEqual({
      voice: 'en_US-joe-medium',
      speed: 1.25,
      announceName: true,
    });
    expect(
      parseTtsPreviewRequest(new URLSearchParams('voice=en_GB-cori-medium&speed=9'))?.speed,
    ).toBe(1.5);
    expect(
      parseTtsPreviewRequest(new URLSearchParams('voice=en_GB-cori-medium&speed=1.13'))?.speed,
    ).toBe(1.15);
    expect(
      parseTtsPreviewRequest(new URLSearchParams('voice=en_GB-cori-medium&speed=abc'))?.speed,
    ).toBe(1);
    expect(
      parseTtsPreviewRequest(new URLSearchParams('voice=en_GB-cori-medium'))?.announceName,
    ).toBe(false);
  });

  it('accepts Amazon Polly voices', () => {
    expect(parseTtsPreviewRequest(new URLSearchParams('voice=polly-brian&speed=0.8'))).toEqual({
      voice: 'polly-brian',
      speed: 0.8,
      announceName: false,
    });
  });

  it('refuses voices that are not offered', () => {
    expect(parseTtsPreviewRequest(new URLSearchParams('voice=en_US-lessac-medium'))).toBeNull();
    expect(parseTtsPreviewRequest(new URLSearchParams('voice=polly-Brian'))).toBeNull();
    expect(parseTtsPreviewRequest(new URLSearchParams('voice=Brian'))).toBeNull();
    expect(parseTtsPreviewRequest(new URLSearchParams(''))).toBeNull();
  });

  it('uses fixed text and the bot length scale', () => {
    expect(ttsPreviewText(true)).toMatch(/^A viewer says: /);
    expect(ttsPreviewText(false)).not.toMatch(/says/);
    expect(ttsPreviewLengthScale(1)).toBe(1);
    expect(ttsPreviewLengthScale(1.5)).toBe(0.667);
    expect(ttsPreviewLengthScale(0.7)).toBe(1.429);
  });

  it('builds the preview URL', () => {
    expect(ttsPreviewUrl('123', 'en_US-joe-medium', 1.1, true)).toBe(
      '/api/servers/123/tts-preview?voice=en_US-joe-medium&speed=1.1&name=1',
    );
  });
});

describe('Amazon Polly', () => {
  /** An in-memory stand-in for the Redis counter. */
  function store(start = 0) {
    const calls: string[] = [];
    let value = start;
    const fake: PollyUsageStore & { calls: string[]; value: () => number } = {
      calls,
      value: () => value,
      incrby: async (_key, n) => {
        calls.push(`incrby ${n}`);
        value += n;
        return value;
      },
      decrby: async (_key, n) => {
        calls.push(`decrby ${n}`);
        value -= n;
        return value;
      },
      expire: async (_key, seconds) => {
        calls.push(`expire ${seconds}`);
        return 1;
      },
    };
    return fake;
  }

  it('reserves characters and sets the expiry on the first one', async () => {
    const counter = store();
    await expect(reservePollyChars(counter, 'k', 60, 1000)).resolves.toBe(true);
    expect(counter.calls).toEqual(['incrby 60', `expire ${TTS_POLLY_USAGE_TTL_SECONDS}`]);
    await expect(reservePollyChars(counter, 'k', 40, 1000)).resolves.toBe(true);
    expect(counter.calls).toEqual([
      'incrby 60',
      `expire ${TTS_POLLY_USAGE_TTL_SECONDS}`,
      'incrby 40',
    ]);
    expect(counter.value()).toBe(100);
  });

  it('gives the characters back when over the limit', async () => {
    const counter = store(990);
    await expect(reservePollyChars(counter, 'k', 11, 1000)).resolves.toBe(false);
    expect(counter.value()).toBe(990);
    await expect(reservePollyChars(counter, 'k', 10, 1000)).resolves.toBe(true);
    expect(counter.value()).toBe(1000);
  });

  it('releases a failed call and ignores empty text', async () => {
    const counter = store(50);
    await releasePollyChars(counter, 'k', 20);
    expect(counter.value()).toBe(30);
    await expect(reservePollyChars(counter, 'k', 0, 10)).resolves.toBe(true);
    await releasePollyChars(counter, 'k', 0);
    expect(counter.calls).toEqual(['decrby 20']);
  });

  it('passes Redis errors on', async () => {
    const counter = store();
    counter.incrby = () => Promise.reject(new Error('down'));
    await expect(reservePollyChars(counter, 'k', 5, 10)).rejects.toThrow('down');
  });

  it('still reports the reservation when EXPIRE or DECRBY fails after INCRBY', async () => {
    const counter = store();
    counter.expire = () => Promise.reject(new Error('down'));
    await expect(reservePollyChars(counter, 'k', 5, 10)).resolves.toBe(true);
    expect(counter.value()).toBe(5);
    counter.decrby = () => Promise.reject(new Error('down'));
    // Over the limit: refused, and the failed give-back leaves it over-counted.
    await expect(reservePollyChars(counter, 'k', 6, 10)).resolves.toBe(false);
    expect(counter.value()).toBe(11);
  });

  it('shows the month’s usage and cost', () => {
    expect(ttsPollyUsageText(12_345, 1_000_000)).toBe(
      '12,345 of 1,000,000 characters this month (about $0.05)',
    );
    expect(ttsPollyUsageText(0, 500_000)).toBe('0 of 500,000 characters this month (about $0.00)');
    expect(ttsPollyUsageText(2_500_000, 3_000_000)).toMatch(/about \$10\.00\)$/);
  });

  it('explains a fallback preview', () => {
    expect(ttsFallbackNote('polly-brian', 'AWS rejected the key')).toBe(
      'Brian isn’t available (AWS rejected the key), you heard the built-in voice instead.',
    );
    expect(ttsFallbackNote('polly-amy', 'No AWS key is set')).toBe(
      'Amy isn’t available (no AWS key is set), you heard the built-in voice instead.',
    );
    expect(ttsFallbackNote('polly-brian', null)).toBe(
      'Brian isn’t available, you heard the built-in voice instead.',
    );
    expect(ttsFallbackNote('polly-brian', 'Amazon Polly took too long')).toBe(
      'Brian isn’t available (Amazon Polly took too long), you heard the built-in voice instead.',
    );
  });

  it('prefers the bot’s Polly report and the live counter', () => {
    const local = { configured: false, limit: 1_000_000 };
    expect(ttsPollyInfo(null, local, null)).toEqual({
      configured: false,
      ok: null,
      monthChars: 0,
      limit: 1_000_000,
    });
    const engine = {
      ok: true,
      voices: [],
      checkedAt: 1,
      polly: {
        configured: true,
        ok: false,
        monthChars: 100,
        limit: 2000,
        error: 'AWS rejected the key',
        checkedAt: 1,
      },
    };
    expect(ttsPollyInfo(engine, local, 150)).toEqual({
      configured: true,
      ok: false,
      monthChars: 150,
      limit: 2000,
      error: 'AWS rejected the key',
    });
    expect(ttsPollyInfo(engine, local, null).monthChars).toBe(100);
    expect(
      ttsPollyInfo(
        { ...engine, polly: { ...engine.polly, configured: false, error: 'No AWS key is set' } },
        { configured: true, limit: 5 },
        0,
      ),
    ).toEqual({ configured: false, ok: null, monthChars: 0, limit: 2000 });
  });

  it('says Polly is turned off rather than missing a key', () => {
    const off = 'Turned off (AWS_POLLY_MONTHLY_CHAR_LIMIT is 0)';
    const engine = {
      ok: true,
      voices: [],
      checkedAt: 1,
      polly: { configured: false, ok: false, monthChars: 0, limit: 0, error: off, checkedAt: 1 },
    };
    expect(ttsPollyInfo(engine, { configured: true, limit: 5 }, 0)).toEqual({
      configured: false,
      ok: null,
      monthChars: 0,
      limit: 5,
      error: off,
    });
    expect(ttsPollyInfo(null, { configured: false, limit: 0 }, null)).toEqual({
      configured: false,
      ok: null,
      monthChars: 0,
      limit: 0,
      error: TTS_POLLY_TURNED_OFF,
    });
  });
});

describe('ttsByteRange', () => {
  it('reads single byte ranges', () => {
    expect(ttsByteRange('bytes=0-1', 100)).toEqual({ start: 0, end: 1 });
    expect(ttsByteRange('bytes=10-', 100)).toEqual({ start: 10, end: 99 });
    expect(ttsByteRange('bytes=90-500', 100)).toEqual({ start: 90, end: 99 });
    expect(ttsByteRange('bytes=-20', 100)).toEqual({ start: 80, end: 99 });
    expect(ttsByteRange('bytes=-500', 100)).toEqual({ start: 0, end: 99 });
  });

  it('sends everything without a usable range', () => {
    expect(ttsByteRange(null, 100)).toBeNull();
    expect(ttsByteRange('bytes=-', 100)).toBeNull();
    expect(ttsByteRange('bytes=0-1,5-6', 100)).toBeNull();
    expect(ttsByteRange('items=0-1', 100)).toBeNull();
  });

  it('refuses ranges past the end', () => {
    expect(ttsByteRange('bytes=100-', 100)).toBe('invalid');
    expect(ttsByteRange('bytes=50-10', 100)).toBe('invalid');
    expect(ttsByteRange('bytes=-0', 100)).toBe('invalid');
  });
});

describe('Polly budgets per server', () => {
  function multiCounter(start: Record<string, number> = {}) {
    const values = new Map(Object.entries(start));
    const store: PollyUsageStore = {
      incrby: async (key, n) => {
        values.set(key, (values.get(key) ?? 0) + n);
        return values.get(key) ?? 0;
      },
      decrby: async (key, n) => {
        values.set(key, (values.get(key) ?? 0) - n);
        return values.get(key) ?? 0;
      },
      expire: async () => 1,
    };
    return { store, values };
  }
  const MONTH = 'twitchtts:polly:chars:2026-11';
  const GUILD = '123456789012345678';

  it('names each server’s counters next to the month', () => {
    expect(ttsPollyGuildUsageKey(MONTH, GUILD)).toBe(`${MONTH}:guild:${GUILD}`);
    expect(ttsPollyPreviewUsageKey(MONTH, GUILD)).toBe(`${MONTH}:preview:${GUILD}`);
  });

  it('reserves on every budget, or on none', async () => {
    const { store, values } = multiCounter({ preview: 95 });
    const budgets = [
      { key: 'month', limit: 1000 },
      { key: 'guild', limit: 500 },
      { key: 'preview', limit: 100 },
    ];
    await expect(reservePollyBudgets(store, budgets, 4)).resolves.toBeNull();
    expect(Object.fromEntries(values)).toEqual({ month: 4, guild: 4, preview: 99 });
    await expect(reservePollyBudgets(store, budgets, 4)).resolves.toBe(2);
    expect(Object.fromEntries(values)).toEqual({ month: 4, guild: 4, preview: 99 });
    await releasePollyBudgets(store, budgets, 4);
    expect(Object.fromEntries(values)).toEqual({ month: 0, guild: 0, preview: 95 });
  });

  it('gives back what it took when Redis fails part way', async () => {
    const { store, values } = multiCounter();
    let calls = 0;
    const flaky: PollyUsageStore = {
      ...store,
      incrby: async (key, n) => {
        if (++calls === 2) throw new Error('down');
        return store.incrby(key, n);
      },
    };
    await expect(
      reservePollyBudgets(
        flaky,
        [
          { key: 'month', limit: 1000 },
          { key: 'guild', limit: 1000 },
        ],
        10,
      ),
    ).rejects.toThrow('down');
    expect(values.get('month')).toBe(0);
  });

  it('keeps a server’s share within the month, unset meaning all of it', () => {
    expect(pollyGuildMonthlyCharLimit(1_000_000, {})).toBe(1_000_000);
    expect(
      pollyGuildMonthlyCharLimit(1_000_000, { AWS_POLLY_GUILD_MONTHLY_CHAR_LIMIT: '200000' }),
    ).toBe(200_000);
    expect(pollyGuildMonthlyCharLimit(100, { AWS_POLLY_GUILD_MONTHLY_CHAR_LIMIT: '200000' })).toBe(
      100,
    );
  });

  it('gives previews a small budget of their own', () => {
    expect(pollyPreviewMonthlyCharLimit({})).toBe(20_000);
    expect(pollyPreviewMonthlyCharLimit({ AWS_POLLY_PREVIEW_MONTHLY_CHAR_LIMIT: '0' })).toBe(0);
  });
});
