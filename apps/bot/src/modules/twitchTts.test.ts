import { pcmToWav, PollyError } from '@refx/database';
import { TTS_ENGINE_KEY, TTS_POLLY_USAGE_TTL_SECONDS, twitchChatConfigSchema } from '@refx/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ttsCommandText } from './twitchChatTts';
import { ttsTextLanguage, wavDurationMs } from '../lib/twitchChat/tts';
import type { ChatEvent } from './twitchChatRuntime';
import type { ChatRuntime } from './twitchChatRuntime';
import {
  estimateWavMs,
  pollyFallbackFor,
  pollyGuildMonthlyCharLimit,
  reservePollyChars,
  reservePollyShare,
  reserveTtsCooldown,
  ttsPollyGuildUsageKey,
  ttsPollyCheckDue,
  ttsPollyOffReason,
  ttsVoicePlan,
  TtsSlots,
  TTS_POLLY_CHECK_EVERY_MS,
  TTS_POLLY_MAX_IN_FLIGHT,
  TTS_POLLY_NO_KEY,
  TTS_POLLY_OVER_LIMIT,
  ttsControlWord,
  ttsCooldownKey,
  ttsEngineTimeoutMs,
  ttsLeaseOutcome,
  ttsRedemptionOutcome,
  ttsRedemptionRetryMs,
  ttsRewardBody,
  ttsRewardMatches,
  ttsRewardProblem,
  ttsRewardSwitch,
  ttsRewardSwitchedOff,
  ttsSettlement,
  ttsVoice,
  TtsBusy,
  TtsUnavailable,
  TTS_MAX_ATTEMPTS,
  TwitchTts,
} from './twitchTts';

const defaults = () => twitchChatConfigSchema.parse({}).tts;

describe('ttsControlWord', () => {
  it('takes a single control word, any case', () => {
    expect(ttsControlWord(['skip'])).toBe('skip');
    expect(ttsControlWord(['PAUSE'])).toBe('pause');
    expect(ttsControlWord(['resume'])).toBe('resume');
    expect(ttsControlWord(['clear'])).toBe('clear');
  });
  it('treats anything else as a message', () => {
    expect(ttsControlWord([])).toBeNull();
    expect(ttsControlWord(['skip', 'this'])).toBeNull();
    expect(ttsControlWord(['hello'])).toBeNull();
  });
});

describe('ttsSettlement', () => {
  const row = { cost: 500, redemptionId: null, rewardId: null };
  it('refunds points for everything that never played', () => {
    for (const status of ['skipped', 'rejected', 'expired', 'failed']) {
      expect(ttsSettlement({ ...row, status })).toEqual({ refund: 500, redemption: null });
    }
  });
  it('keeps the points when it played', () => {
    expect(ttsSettlement({ ...row, status: 'played' })).toEqual({ refund: 0, redemption: null });
  });
  it('fulfils or cancels a redemption', () => {
    const reward = { cost: 0, redemptionId: 'r1', rewardId: 'w1' };
    expect(ttsSettlement({ ...reward, status: 'played' })?.redemption).toBe('FULFILLED');
    expect(ttsSettlement({ ...reward, status: 'expired' })?.redemption).toBe('CANCELED');
    expect(
      ttsSettlement({ ...reward, redemptionId: 'r1', rewardId: null, status: 'skipped' }),
    ).toEqual({ refund: 0, redemption: null });
  });
  it('leaves active rows alone', () => {
    for (const status of ['pending', 'queued', 'playing', 'weird']) {
      expect(ttsSettlement({ ...row, status })).toBeNull();
    }
  });
  it('never refunds a negative cost', () => {
    expect(ttsSettlement({ ...row, cost: -5, status: 'failed' })?.refund).toBe(0);
  });
});

describe('ttsLeaseOutcome', () => {
  it('requeues until the attempts run out', () => {
    expect(ttsLeaseOutcome(0)).toBe('queued');
    expect(ttsLeaseOutcome(TTS_MAX_ATTEMPTS - 1)).toBe('queued');
    expect(ttsLeaseOutcome(TTS_MAX_ATTEMPTS)).toBe('failed');
  });
});

describe('ttsRewardMatches', () => {
  const on = () => {
    const config = defaults();
    config.enabled = true;
    config.reward.enabled = true;
    return config;
  };
  it('matches the bot-made reward by id only', () => {
    const config = on();
    config.reward.rewardId = 'abc';
    expect(ttsRewardMatches(config, { id: 'abc', title: 'Other' })).toBe(true);
    expect(ttsRewardMatches(config, { id: 'xyz', title: 'Text to speech' })).toBe(false);
  });
  it('falls back to the title, ignoring case', () => {
    expect(ttsRewardMatches(on(), { id: 'x', title: '  text TO speech ' })).toBe(true);
    expect(ttsRewardMatches(on(), { id: 'x', title: 'Hydrate' })).toBe(false);
    expect(ttsRewardMatches(on(), { id: 'x' })).toBe(false);
  });
  it('needs TTS and the reward switched on', () => {
    const config = on();
    config.reward.enabled = false;
    expect(ttsRewardMatches(config, { title: 'Text to speech' })).toBe(false);
    const off = on();
    off.enabled = false;
    expect(ttsRewardMatches(off, { title: 'Text to speech' })).toBe(false);
    expect(ttsRewardMatches(on(), undefined)).toBe(false);
  });
});

describe('ttsRewardSwitchedOff', () => {
  const made = () => {
    const config = defaults();
    config.enabled = true;
    config.reward.enabled = true;
    config.reward.rewardId = 'abc';
    return config;
  };
  it('flags the bot-made reward redeemed while TTS or the reward trigger is off', () => {
    const off = made();
    off.enabled = false;
    expect(ttsRewardSwitchedOff(off, { id: 'abc' })).toBe(true);
    const triggerOff = made();
    triggerOff.reward.enabled = false;
    expect(ttsRewardSwitchedOff(triggerOff, { id: 'abc' })).toBe(true);
  });
  it('leaves other rewards, manual rewards and a live reward alone', () => {
    const off = made();
    off.enabled = false;
    expect(ttsRewardSwitchedOff(off, { id: 'other' })).toBe(false);
    expect(ttsRewardSwitchedOff(off, undefined)).toBe(false);
    expect(ttsRewardSwitchedOff(made(), { id: 'abc' })).toBe(false);
    expect(ttsRewardSwitchedOff(defaults(), { id: 'abc' })).toBe(false);
  });
});

describe('ttsRewardSwitch', () => {
  const made = (enabled: boolean, rewardEnabled = true, rewardId: string | null = 'abc') => {
    const config = defaults();
    config.enabled = enabled;
    config.reward.enabled = rewardEnabled;
    config.reward.rewardId = rewardId;
    return config;
  };
  it('turns the reward off and back on with TTS or its trigger', () => {
    expect(ttsRewardSwitch(made(true), made(false))).toBe(false);
    expect(ttsRewardSwitch(made(true), made(true, false))).toBe(false);
    expect(ttsRewardSwitch(made(false), made(true))).toBe(true);
  });
  it('does nothing without a change, without a reward or when the reward changed', () => {
    expect(ttsRewardSwitch(made(true), made(true))).toBeNull();
    expect(ttsRewardSwitch(made(true, true, null), made(false, true, null))).toBeNull();
    expect(ttsRewardSwitch(made(true, true, null), made(false))).toBeNull();
  });
});

describe('ttsRedemptionOutcome', () => {
  it('retries passing failures and gives up on refusals', () => {
    expect(ttsRedemptionOutcome(200)).toBe('done');
    expect(ttsRedemptionOutcome(204)).toBe('done');
    for (const status of [0, 401, 429, 500, 503])
      expect(ttsRedemptionOutcome(status)).toBe('retry');
    for (const status of [400, 403, 404]) expect(ttsRedemptionOutcome(status)).toBe('final');
  });
  it('backs off from 10 s to at most 5 minutes', () => {
    expect(ttsRedemptionRetryMs(1)).toBe(10_000);
    expect(ttsRedemptionRetryMs(2)).toBe(20_000);
    expect(ttsRedemptionRetryMs(9)).toBe(300_000);
  });
});

describe('ttsEngineTimeoutMs', () => {
  it('gives long texts more time, up to 45 s', () => {
    expect(ttsEngineTimeoutMs(0)).toBe(15_000);
    expect(ttsEngineTimeoutMs(200)).toBe(27_000);
    expect(ttsEngineTimeoutMs(520)).toBe(45_000);
  });
});

describe('TwitchTts engine', () => {
  const runtime = {
    ctx: { logger: { warn: () => undefined, info: () => undefined } },
  } as unknown as ChatRuntime;
  const make = () => {
    const tts = new TwitchTts(runtime);
    (tts as unknown as { url: string }).url = 'http://tts.test';
    return tts;
  };
  /** A fetch that only ends when its signal aborts. */
  const hanging = vi.fn(
    (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      }),
  );
  beforeEach(() => {
    hanging.mockClear();
    vi.stubGlobal('fetch', hanging);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('refuses running and waiting syntheses as soon as shutdown starts', async () => {
    const tts = make();
    const failure = (job: Promise<unknown>) =>
      job.then(
        () => null,
        (err: unknown) => err,
      );
    const running = failure(tts.synthesize('one', 'en_US-joe-medium', 1, 'g1'));
    const waiting = failure(tts.synthesize('two', 'en_US-joe-medium', 1, 'g1'));
    await vi.waitFor(() => expect(hanging).toHaveBeenCalledTimes(1));
    const started = Date.now();
    await tts.shutdown(5_000);
    const [first, second] = await Promise.all([running, waiting]);
    expect(first).toBeInstanceOf(TtsUnavailable);
    expect(String(first)).toMatch(/restarting/);
    expect(second).toBeInstanceOf(TtsUnavailable);
    expect(String(second)).toMatch(/restarting/);
    expect(hanging).toHaveBeenCalledTimes(1);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('caps how many syntheses one channel may have waiting', async () => {
    const tts = make();
    const jobs = Array.from({ length: 5 }, (_, i) =>
      tts.synthesize(`m${i}`, 'en_US-joe-medium', 1, 'g1').catch(() => undefined),
    );
    await expect(tts.synthesize('six', 'en_US-joe-medium', 1, 'g1')).rejects.toThrow(TtsBusy);
    const other = tts.synthesize('other', 'en_US-joe-medium', 1, 'g2').then(
      () => null,
      (err: unknown) => err,
    );
    await tts.shutdown(1_000);
    await Promise.all(jobs);
    expect(String(await other)).toMatch(/restarting/);
  });
});

describe('reserveTtsCooldown', () => {
  it('reserves, refuses while running, and can be given back', () => {
    const cooldowns = new Map<string, number>();
    const first = reserveTtsCooldown(cooldowns, 'u1', 60, 1_000);
    expect('release' in first).toBe(true);
    expect(cooldowns.get(ttsCooldownKey('u1'))).toBe(61_000);
    expect(reserveTtsCooldown(cooldowns, 'u1', 60, 31_000)).toEqual({ wait: 30 });
    if ('release' in first) first.release();
    expect(cooldowns.has(ttsCooldownKey('u1'))).toBe(false);
    expect('release' in reserveTtsCooldown(cooldowns, 'u1', 60, 2_000)).toBe(true);
  });
  it('lets forced (paid) messages through but still starts the cooldown', () => {
    const cooldowns = new Map([[ttsCooldownKey('u1'), 50_000]]);
    const forced = reserveTtsCooldown(cooldowns, 'u1', 60, 10_000, true);
    expect('release' in forced).toBe(true);
    expect(cooldowns.get(ttsCooldownKey('u1'))).toBe(70_000);
    if ('release' in forced) forced.release();
    expect(cooldowns.get(ttsCooldownKey('u1'))).toBe(50_000);
  });
  it('does nothing without a cooldown or a user id', () => {
    const cooldowns = new Map<string, number>();
    reserveTtsCooldown(cooldowns, 'u1', 0, 1_000);
    reserveTtsCooldown(cooldowns, '', 60, 1_000);
    expect(cooldowns.size).toBe(0);
  });
  it('a stale release does not undo a newer reservation', () => {
    const cooldowns = new Map<string, number>();
    const first = reserveTtsCooldown(cooldowns, 'u1', 60, 1_000);
    reserveTtsCooldown(cooldowns, 'u1', 60, 1_000, true);
    cooldowns.set(ttsCooldownKey('u1'), 99_000);
    if ('release' in first) first.release();
    expect(cooldowns.get(ttsCooldownKey('u1'))).toBe(99_000);
  });
});

describe('ttsRewardBody', () => {
  it('requires input, keeps the request queue and sets the cooldown', () => {
    const config = defaults();
    config.enabled = true;
    config.reward.enabled = true;
    expect(ttsRewardBody(config)).toMatchObject({
      title: 'Text to speech',
      cost: 1000,
      is_user_input_required: true,
      should_redemptions_skip_request_queue: false,
      is_global_cooldown_enabled: true,
      global_cooldown_seconds: 60,
      is_enabled: true,
    });
  });
  it('leaves the cooldown out at 0 and disables the reward while TTS is off', () => {
    const config = defaults();
    config.reward.enabled = true;
    config.reward.cooldown = 0;
    const body = ttsRewardBody(config);
    expect(body.is_global_cooldown_enabled).toBe(false);
    expect('global_cooldown_seconds' in body).toBe(false);
    expect(body.is_enabled).toBe(false);
  });
});

describe('ttsRewardProblem', () => {
  it('explains the usual refusals', () => {
    expect(ttsRewardProblem(403, 'The broadcaster must have partner or affiliate status.')).toBe(
      'Channel points need Twitch Affiliate or Partner.',
    );
    expect(ttsRewardProblem(403, 'Missing scope')).toMatch(/Reconnect the broadcaster/);
    expect(ttsRewardProblem(400, 'CREATE_CUSTOM_REWARD_DUPLICATE_REWARD')).toMatch(/title/);
    expect(ttsRewardProblem(0, 'fetch failed')).toMatch(/didn’t answer/);
  });
});

describe('small helpers', () => {
  it('estimates clip length from 22050 Hz mono 16-bit bytes', () => {
    expect(estimateWavMs(44 + 44_100)).toBe(1000);
    expect(estimateWavMs(10)).toBe(0);
  });
  it('only sends known voices', () => {
    expect(ttsVoice('en_GB-cori-medium')).toBe('en_GB-cori-medium');
    expect(ttsVoice('en_US-lessac-medium')).toBe('en_US-joe-medium');
  });
  it('never hands Piper a Polly voice', () => {
    expect(ttsVoice('polly-brian')).toBe('en_US-joe-medium');
  });
});

// ── Amazon Polly ────────────────────────────────────────────────────────────

/** AWS's published documentation example key (not a real credential). */
const EXAMPLE_KEY_ID = 'AKIDEXAMPLE';
const EXAMPLE_SECRET = 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY';
const NOV = new Date(Date.UTC(2026, 10, 17, 12));
const NOV_KEY = 'twitchtts:polly:chars:2026-11';

/** Just enough of ioredis for the TTS engine: counters, strings and buffers. */
function fakeRedis(initial: Record<string, number> = {}) {
  const values = new Map<string, string | Buffer>(
    Object.entries(initial).map(([key, value]) => [key, String(value)]),
  );
  const ttls = new Map<string, number>();
  const add = (key: string, by: number) => {
    const next = (Number(values.get(key) ?? 0) || 0) + by;
    values.set(key, String(next));
    return next;
  };
  const store = {
    values,
    ttls,
    incrby: vi.fn(async (key: string, by: number) => add(key, by)),
    decrby: vi.fn(async (key: string, by: number) => add(key, -by)),
    expire: vi.fn(async (key: string, seconds: number) => {
      ttls.set(key, seconds);
      return 1;
    }),
    get: vi.fn(async (key: string) => {
      const value = values.get(key);
      return value === undefined ? null : String(value);
    }),
    set: vi.fn(async (key: string, value: string | Buffer) => {
      values.set(key, value);
      return 'OK';
    }),
    del: vi.fn(async (key: string) => (values.delete(key) ? 1 : 0)),
  };
  return store;
}

describe('ttsVoicePlan', () => {
  const creds = { monthlyCharLimit: 1_000_000 };
  it('sends Polly voices to Polly when a key is set', () => {
    expect(ttsVoicePlan('polly-brian', creds)).toEqual({
      provider: 'polly',
      voice: 'polly-brian',
      pollyId: 'Brian',
      limit: 1_000_000,
    });
  });
  it('falls back to the built-in voice without a key or with Polly turned off', () => {
    const fallback = { provider: 'piper', voice: 'en_US-joe-medium', fallback: TTS_POLLY_NO_KEY };
    expect(ttsVoicePlan('polly-amy', null)).toEqual(fallback);
    expect(ttsVoicePlan('polly-amy', { monthlyCharLimit: 0 })).toEqual(fallback);
  });
  it('leaves Piper voices alone and maps unknown ids without a fallback reason', () => {
    expect(ttsVoicePlan('en_GB-cori-medium', creds)).toEqual({
      provider: 'piper',
      voice: 'en_GB-cori-medium',
    });
    expect(ttsVoicePlan('polly-nobody', creds)).toEqual({
      provider: 'piper',
      voice: 'en_US-joe-medium',
    });
  });
});

describe('reservePollyChars', () => {
  it('counts the characters and sets the TTL on the first increment only', async () => {
    const redis = fakeRedis();
    const first = await reservePollyChars(redis, 40, 1_000, NOV);
    expect(first?.chars).toBe(40);
    expect(redis.incrby).toHaveBeenCalledWith(NOV_KEY, 40);
    expect(redis.expire).toHaveBeenCalledWith(NOV_KEY, TTS_POLLY_USAGE_TTL_SECONDS);
    await reservePollyChars(redis, 10, 1_000, NOV);
    expect(redis.expire).toHaveBeenCalledTimes(1);
    expect(redis.values.get(NOV_KEY)).toBe('50');
  });
  it('gives the characters straight back when over the limit', async () => {
    const redis = fakeRedis({ [NOV_KEY]: 990 });
    expect(await reservePollyChars(redis, 11, 1_000, NOV)).toBeNull();
    expect(redis.decrby).toHaveBeenCalledWith(NOV_KEY, 11);
    expect(redis.values.get(NOV_KEY)).toBe('990');
    // Exactly at the limit is still fine.
    expect(await reservePollyChars(redis, 10, 1_000, NOV)).not.toBeNull();
    expect(redis.values.get(NOV_KEY)).toBe('1000');
  });
  it('releases once, to the month it was taken from', async () => {
    const redis = fakeRedis();
    const held = await reservePollyChars(redis, 25, 1_000, NOV);
    await held?.release();
    await held?.release();
    expect(redis.decrby).toHaveBeenCalledTimes(1);
    expect(redis.decrby).toHaveBeenCalledWith(NOV_KEY, 25);
    expect(redis.values.get(NOV_KEY)).toBe('0');
  });
  it('still works when EXPIRE or DECRBY fail, and throws when INCRBY does', async () => {
    const redis = fakeRedis();
    redis.expire.mockRejectedValueOnce(new Error('down'));
    const held = await reservePollyChars(redis, 5, 1_000, NOV);
    expect(held).not.toBeNull();
    redis.decrby.mockRejectedValueOnce(new Error('down'));
    await expect(held?.release()).resolves.toBeUndefined();
    redis.incrby.mockRejectedValueOnce(new Error('down'));
    await expect(reservePollyChars(redis, 5, 1_000, NOV)).rejects.toThrow('down');
  });
});

describe('a channel’s share of Polly', () => {
  const GUILD = '123456789012345678';
  const GUILD_KEY = `${NOV_KEY}:guild:${GUILD}`;

  it('counts the channel next to the month', async () => {
    expect(ttsPollyGuildUsageKey(GUILD, NOV)).toBe(GUILD_KEY);
    const redis = fakeRedis();
    const held = await reservePollyShare(redis, 30, 1_000, NOV, { guildId: GUILD, limit: 100 });
    expect(held.reservation?.chars).toBe(30);
    expect(redis.values.get(NOV_KEY)).toBe('30');
    expect(redis.values.get(GUILD_KEY)).toBe('30');
    await held.reservation?.release();
    expect(redis.values.get(NOV_KEY)).toBe('0');
    expect(redis.values.get(GUILD_KEY)).toBe('0');
  });
  it('refuses once the channel’s share is used up, taking nothing from the month', async () => {
    const redis = fakeRedis({ [GUILD_KEY]: 95 });
    const held = await reservePollyShare(redis, 10, 1_000, NOV, { guildId: GUILD, limit: 100 });
    expect(held).toEqual({ reservation: null, refused: 'guild' });
    expect(redis.values.get(NOV_KEY)).toBe('0');
    expect(redis.values.get(GUILD_KEY)).toBe('95');
  });
  it('says the month is used up when that refuses first', async () => {
    const redis = fakeRedis({ [NOV_KEY]: 1_000 });
    const held = await reservePollyShare(redis, 1, 1_000, NOV, { guildId: GUILD, limit: 100 });
    expect(held.refused).toBe('month');
    expect(redis.values.get(GUILD_KEY)).toBeUndefined();
  });
  it('another channel keeps its own share', async () => {
    const redis = fakeRedis({ [GUILD_KEY]: 100 });
    const other = await reservePollyShare(redis, 10, 1_000, NOV, {
      guildId: '876543210987654321',
      limit: 100,
    });
    expect(other.reservation).not.toBeNull();
  });
  it('defaults the share to the whole month and never goes past it', () => {
    expect(pollyGuildMonthlyCharLimit(1_000_000, {})).toBe(1_000_000);
    expect(
      pollyGuildMonthlyCharLimit(1_000_000, { AWS_POLLY_GUILD_MONTHLY_CHAR_LIMIT: '250,000' }),
    ).toBe(250_000);
    expect(pollyGuildMonthlyCharLimit(1_000, { AWS_POLLY_GUILD_MONTHLY_CHAR_LIMIT: '5000' })).toBe(
      1_000,
    );
    expect(pollyGuildMonthlyCharLimit(1_000, { AWS_POLLY_GUILD_MONTHLY_CHAR_LIMIT: 'lots' })).toBe(
      1_000,
    );
  });
});

describe('Polly helpers', () => {
  it('checks the key at most every 10 minutes', () => {
    expect(ttsPollyCheckDue(null, 0)).toBe(true);
    expect(ttsPollyCheckDue({ checkedAt: 1_000 }, 1_000 + TTS_POLLY_CHECK_EVERY_MS - 1)).toBe(
      false,
    );
    expect(ttsPollyCheckDue({ checkedAt: 1_000 }, 1_000 + TTS_POLLY_CHECK_EVERY_MS)).toBe(true);
    // The clock went back: check again rather than trust a future time.
    expect(ttsPollyCheckDue({ checkedAt: 5_000 }, 1_000)).toBe(true);
  });
  it('explains why Polly is off', () => {
    expect(ttsPollyOffReason(0)).toMatch(/Turned off/);
    expect(ttsPollyOffReason(1_000_000)).toBe(TTS_POLLY_NO_KEY);
  });
  it('describes failures without the key', () => {
    const fallback = pollyFallbackFor(new PollyError(403, 'UnrecognizedClientException', 'bad'));
    expect(fallback).toEqual({
      reason: 'AWS rejected the key',
      code: 'UnrecognizedClientException',
      status: 403,
    });
    expect(pollyFallbackFor(new TypeError('fetch failed'))).toEqual({
      reason: "AWS isn't reachable",
    });
  });
});

describe('TtsSlots', () => {
  it('lets `max` in at once and the rest in order as slots free', async () => {
    const slots = new TtsSlots(2);
    const order: number[] = [];
    const frees = await Promise.all([slots.acquire(), slots.acquire()]);
    const later = [3, 4].map((n) => slots.acquire().then((free) => (order.push(n), free)));
    await Promise.resolve();
    expect(slots.active).toBe(2);
    expect(slots.waiting).toBe(2);
    frees[0]?.();
    frees[0]?.(); // a second call changes nothing
    const third = await later[0];
    expect(order).toEqual([3]);
    expect(slots.active).toBe(2);
    frees[1]?.();
    const fourth = await later[1];
    expect(order).toEqual([3, 4]);
    third?.();
    fourth?.();
    expect(slots.active).toBe(0);
  });
});

describe('TwitchTts with Amazon Polly', () => {
  const warn = vi.fn();
  let redis: ReturnType<typeof fakeRedis>;
  const make = (url: string | null = 'http://tts.test') => {
    const runtime = {
      ctx: { logger: { warn, info: () => undefined }, redis },
    } as unknown as ChatRuntime;
    const tts = new TwitchTts(runtime);
    (tts as unknown as { url: string | null }).url = url;
    return tts;
  };
  const piperWav = pcmToWav(new Uint8Array(22_050 * 2), 22_050);
  const pollyPcm = new Uint8Array(16_000 * 2 + 1); // one second plus a stray byte
  type Handler = (url: string, init?: RequestInit) => Promise<Response>;
  let polly: Handler;
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url.startsWith('https://polly.')) return polly(url, init);
    if (url === 'http://tts.test/synthesize')
      return Promise.resolve(new Response(new Uint8Array(piperWav)));
    if (url === 'http://tts.test/voices')
      return Promise.resolve(Response.json({ 'en_US-joe-medium': {} }));
    return Promise.reject(new TypeError('fetch failed'));
  });
  const callsTo = (prefix: string) =>
    fetchMock.mock.calls.filter(([url]) => String(url).startsWith(prefix));
  const piperBody = (n = 0) =>
    JSON.parse(String(callsTo('http://tts.test/synthesize')[n]?.[1]?.body)) as {
      voice: string;
      text: string;
    };
  const setKey = () => {
    vi.stubEnv('AWS_POLLY_ACCESS_KEY_ID', EXAMPLE_KEY_ID);
    vi.stubEnv('AWS_POLLY_SECRET_ACCESS_KEY', EXAMPLE_SECRET);
    vi.stubEnv('AWS_POLLY_REGION', 'us-east-1');
    vi.stubEnv('AWS_POLLY_MONTHLY_CHAR_LIMIT', '1000000');
  };
  const usageKey = () => {
    const now = new Date();
    return `twitchtts:polly:chars:${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  };
  const rejected = (status: number, type: string) => () =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          __type: `com.amazonaws.polly#${type}`,
          message: `Token ${EXAMPLE_KEY_ID} with ${EXAMPLE_SECRET} is invalid`,
        }),
        { status, headers: { 'x-amzn-ErrorType': `${type}:http://internal.amazon.com/` } },
      ),
    );

  beforeEach(() => {
    redis = fakeRedis();
    warn.mockClear();
    fetchMock.mockClear();
    polly = () => Promise.resolve(new Response(pollyPcm));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('AWS_POLLY_ACCESS_KEY_ID', '');
    vi.stubEnv('AWS_POLLY_SECRET_ACCESS_KEY', '');
    vi.stubEnv('AWS_POLLY_MONTHLY_CHAR_LIMIT', '');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('reads a Polly voice with Polly and counts the characters', async () => {
    setKey();
    const speech = await make().synthesize('Hello chat', 'polly-brian', 1.2, 'g1');
    expect(speech.voice).toBe('polly-brian');
    expect(speech.fallback).toBeUndefined();
    expect(speech.audio.toString('ascii', 0, 4)).toBe('RIFF');
    expect(speech.audio.readUInt32LE(24)).toBe(16_000);
    expect(speech.audio.length).toBe(44 + 16_000 * 2);
    const [url, init] = callsTo('https://polly.')[0] ?? [];
    expect(url).toBe('https://polly.us-east-1.amazonaws.com/v1/speech');
    expect(JSON.parse(String(init?.body))).toMatchObject({
      Engine: 'standard',
      OutputFormat: 'pcm',
      SampleRate: '16000',
      VoiceId: 'Brian',
      TextType: 'ssml',
      Text: '<speak><prosody rate="120%">Hello chat</prosody></speak>',
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(callsTo('http://tts.test')).toHaveLength(0);
    expect(redis.values.get(usageKey())).toBe('10');
    expect(redis.expire).toHaveBeenCalledWith(usageKey(), TTS_POLLY_USAGE_TTL_SECONDS);
  });

  it('works with Piper down or unset', async () => {
    setKey();
    const speech = await make(null).synthesize('Hi', 'polly-amy', 1, 'g1');
    expect(speech.voice).toBe('polly-amy');
  });

  it('falls back to the built-in voice when AWS refuses, gives the characters back and logs once a minute without the key', async () => {
    setKey();
    polly = rejected(403, 'UnrecognizedClientException');
    const tts = make();
    const first = await tts.synthesize('Hello chat', 'polly-brian', 1.1, 'g1');
    expect(first.voice).toBe('en_US-joe-medium');
    expect(first.fallback).toBe('AWS rejected the key');
    expect(first.audio.equals(piperWav)).toBe(true);
    expect(piperBody()).toMatchObject({ voice: 'en_US-joe-medium', text: 'Hello chat' });
    expect(redis.values.get(usageKey())).toBe('0');

    await tts.synthesize('Again', 'polly-brian', 1, 'g1');
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain(EXAMPLE_KEY_ID);
    expect(logged).not.toContain(EXAMPLE_SECRET);
    expect(warn.mock.calls[0]?.[0]).toMatchObject({
      voice: 'polly-brian',
      reason: 'AWS rejected the key',
      code: 'UnrecognizedClientException',
      status: 403,
    });

    await tts.checkEngine();
    const status = JSON.parse(String(redis.values.get(TTS_ENGINE_KEY))) as {
      polly: { ok: boolean; error: string };
    };
    // The refused key shows without another call to AWS.
    expect(status.polly).toMatchObject({ ok: false, error: 'AWS rejected the key' });
    expect(callsTo('https://polly.us-east-1.amazonaws.com/v1/voices')).toHaveLength(0);
    expect(JSON.stringify(status)).not.toContain(EXAMPLE_KEY_ID);
  });

  it('falls back when AWS is unreachable or throttling', async () => {
    setKey();
    const tts = make();
    polly = () => Promise.reject(new TypeError('fetch failed'));
    expect((await tts.synthesize('One', 'polly-joey', 1, 'g1')).fallback).toBe(
      "AWS isn't reachable",
    );
    polly = rejected(400, 'ThrottlingException');
    expect((await tts.synthesize('Two', 'polly-joey', 1, 'g1')).fallback).toBe(
      'AWS is busy (too many requests)',
    );
    // AWS may have read "One" before the connection broke, so it stays counted;
    // the refused "Two" goes back.
    expect(redis.values.get(usageKey())).toBe('3');
  });

  it('keeps the characters counted when the audio breaks off after AWS answered', async () => {
    setKey();
    const tts = make();
    polly = () => Promise.resolve(new Response(new Uint8Array(0)));
    const empty = await tts.synthesize('Hello', 'polly-brian', 1, 'g1');
    expect(empty.voice).toBe('en_US-joe-medium');
    expect(redis.values.get(usageKey())).toBe('5');
    polly = () =>
      Promise.resolve(
        new Response(
          new ReadableStream({
            pull(controller) {
              controller.error(new TypeError('terminated'));
            },
          }),
        ),
      );
    const cut = await tts.synthesize('Hi', 'polly-brian', 1, 'g1');
    expect(cut.voice).toBe('en_US-joe-medium');
    expect(redis.values.get(usageKey())).toBe('7');
  });

  it('uses the built-in voice past the monthly limit without calling AWS', async () => {
    setKey();
    vi.stubEnv('AWS_POLLY_MONTHLY_CHAR_LIMIT', '100');
    redis.values.set(usageKey(), '95');
    const speech = await make().synthesize('Ten chars!', 'polly-brian', 1, 'g1');
    expect(speech).toMatchObject({ voice: 'en_US-joe-medium', fallback: TTS_POLLY_OVER_LIMIT });
    expect(callsTo('https://polly.')).toHaveLength(0);
    expect(redis.values.get(usageKey())).toBe('95');
  });

  it('uses the built-in voice without a key, and needs Piper for that', async () => {
    const speech = await make().synthesize('Hi', 'polly-brian', 1, 'g1');
    expect(speech).toMatchObject({ voice: 'en_US-joe-medium', fallback: TTS_POLLY_NO_KEY });
    expect(redis.incrby).not.toHaveBeenCalled();
    expect(callsTo('https://polly.')).toHaveLength(0);
    await expect(make(null).synthesize('Hi', 'polly-brian', 1, 'g1')).rejects.toThrow(
      TtsUnavailable,
    );
  });

  it('falls back when the usage counter is down', async () => {
    setKey();
    redis.incrby.mockRejectedValueOnce(new Error('redis down'));
    const speech = await make().synthesize('Hi', 'polly-brian', 1, 'g1');
    expect(speech.voice).toBe('en_US-joe-medium');
    expect(callsTo('https://polly.')).toHaveLength(0);
  });

  it('keeps Piper voices on Piper even with a key', async () => {
    setKey();
    const speech = await make().synthesize('Hi', 'en_GB-cori-medium', 1, 'g1');
    expect(speech).toEqual({ audio: piperWav, voice: 'en_GB-cori-medium' });
    expect(piperBody().voice).toBe('en_GB-cori-medium');
    expect(callsTo('https://polly.')).toHaveLength(0);
    expect(redis.incrby).not.toHaveBeenCalled();
  });

  it(`runs at most ${TTS_POLLY_MAX_IN_FLIGHT} Polly calls at once and shutdown aborts them`, async () => {
    setKey();
    polly = (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
        );
      });
    const tts = make();
    const jobs = ['g1', 'g1', 'g2', 'g2', 'g3'].map((guild, i) =>
      tts.synthesize(`message ${i}`, 'polly-brian', 1, guild).then(
        () => null,
        (err: unknown) => err,
      ),
    );
    await vi.waitFor(() => expect(callsTo('https://polly.')).toHaveLength(TTS_POLLY_MAX_IN_FLIGHT));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(callsTo('https://polly.')).toHaveLength(TTS_POLLY_MAX_IN_FLIGHT);
    const started = Date.now();
    await tts.shutdown(5_000);
    const results = await Promise.all(jobs);
    expect(Date.now() - started).toBeLessThan(1_000);
    for (const err of results) {
      expect(err).toBeInstanceOf(TtsUnavailable);
      expect(String(err)).toMatch(/restarting/);
    }
    // No fallback to Piper while shutting down. The aborted calls may already
    // have been billed, so their characters stay counted ("message N" is 9).
    expect(callsTo('http://tts.test')).toHaveLength(0);
    expect(callsTo('https://polly.')).toHaveLength(TTS_POLLY_MAX_IN_FLIGHT);
    expect(redis.values.get(usageKey())).toBe(String(9 * TTS_POLLY_MAX_IN_FLIGHT));
  });

  it('reports Polly in the engine status and checks the key at most every 10 minutes', async () => {
    setKey();
    polly = (url) =>
      Promise.resolve(
        url.includes('/v1/voices') ? Response.json({ Voices: [] }) : new Response(pollyPcm),
      );
    redis.values.set(usageKey(), '12345');
    const tts = make();
    await tts.checkEngine();
    await tts.checkEngine();
    const status = JSON.parse(String(redis.values.get(TTS_ENGINE_KEY))) as Record<string, unknown>;
    expect(status).toMatchObject({
      ok: true,
      voices: ['en_US-joe-medium'],
      polly: { configured: true, ok: true, monthChars: 12_345, limit: 1_000_000 },
    });
    expect((status.polly as Record<string, unknown>).error).toBeUndefined();
    const checks = callsTo('https://polly.us-east-1.amazonaws.com/v1/voices?Engine=standard');
    expect(checks).toHaveLength(1);
    expect(new Headers(checks[0]?.[1]?.headers).get('authorization')).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\//,
    );
    expect(JSON.stringify(status)).not.toContain(EXAMPLE_SECRET);
    expect(JSON.stringify(status)).not.toContain(EXAMPLE_KEY_ID);
  });

  it('reports a failed key check in plain words', async () => {
    setKey();
    polly = rejected(403, 'UnrecognizedClientException');
    await make(null).checkEngine();
    const status = JSON.parse(String(redis.values.get(TTS_ENGINE_KEY))) as Record<string, unknown>;
    expect(status).toMatchObject({
      ok: false,
      error: 'TTS_URL is not set.',
      polly: { configured: true, ok: false, error: 'AWS rejected the key' },
    });
    expect(JSON.stringify(status)).not.toContain(EXAMPLE_SECRET);
  });

  it('reports Polly as not configured without a key or with the limit at 0', async () => {
    await make().checkEngine();
    let status = JSON.parse(String(redis.values.get(TTS_ENGINE_KEY))) as Record<string, unknown>;
    expect(status.polly).toMatchObject({
      configured: false,
      ok: false,
      monthChars: 0,
      limit: 1_000_000,
      error: TTS_POLLY_NO_KEY,
    });
    setKey();
    vi.stubEnv('AWS_POLLY_MONTHLY_CHAR_LIMIT', '0');
    await make().checkEngine();
    status = JSON.parse(String(redis.values.get(TTS_ENGINE_KEY))) as Record<string, unknown>;
    expect(status.polly).toMatchObject({
      configured: false,
      limit: 0,
      error: expect.stringMatching(/Turned off/),
    });
    expect(callsTo('https://polly.')).toHaveLength(0);
  });

  describe('other languages', () => {
    const message = (text: string, extra: Record<string, unknown> = {}) => ({
      name: 'Frog_Fan',
      login: 'frog_fan',
      text,
      voice: 'polly-brian',
      speed: 1,
      announceName: true,
      language: ttsTextLanguage(text),
      guildId: 'g1',
      ...extra,
    });
    const pollyCall = (n: number) =>
      JSON.parse(String(callsTo('https://polly.')[n]?.[1]?.body)) as {
        VoiceId: string;
        Text: string;
      };
    const CHINESE = '明朝萬歲 我們才能安心地吃起司漢堡';

    it('reads Chinese with a Chinese voice after the settings’ voice says the name', async () => {
      setKey();
      const speech = await make().speakMessage(message(CHINESE));
      expect(callsTo('https://polly.')).toHaveLength(2);
      // The name first, so a refused message never spends the language voice's characters.
      expect(pollyCall(0)).toMatchObject({ VoiceId: 'Brian', Text: 'Frog Fan says:' });
      expect(pollyCall(1)).toMatchObject({ VoiceId: 'Zhiyu', Text: CHINESE });
      expect(speech).toMatchObject({
        voice: 'polly-brian',
        language: 'zh',
        languageVoice: 'Zhiyu',
      });
      // Name (1 s) + a short gap + message (1 s), as one 16 kHz WAV.
      expect(speech.audio.readUInt32LE(24)).toBe(16_000);
      expect(wavDurationMs(speech.audio)).toBe(2150);
      expect(redis.values.get(usageKey())).toBe(String('Frog Fan says:'.length + CHINESE.length));
    });

    it('picks a voice like the settings’ one, and skips the name when names are off', async () => {
      setKey();
      const speech = await make().speakMessage(
        message('こんにちは、みなさん', { voice: 'polly-amy', announceName: false }),
      );
      expect(callsTo('https://polly.')).toHaveLength(1);
      expect(pollyCall(0).VoiceId).toBe('Mizuki');
      expect(speech).toMatchObject({ voice: 'polly-amy', language: 'ja' });
      expect(wavDurationMs(speech.audio)).toBe(1000);

      fetchMock.mockClear();
      await make().speakMessage(message('Привет всем, как дела?', { voice: 'polly-joey' }));
      expect(pollyCall(1).VoiceId).toBe('Maxim');
    });

    it('joins a Piper name to a Polly message at Piper’s sample rate', async () => {
      setKey();
      const speech = await make().speakMessage(
        message('안녕하세요 여러분', { voice: 'en_US-joe-medium' }),
      );
      expect(pollyCall(0).VoiceId).toBe('Seoyeon');
      expect(piperBody().text).toBe('Frog Fan says:');
      expect(speech).toMatchObject({ voice: 'en_US-joe-medium', language: 'ko' });
      expect(speech.audio.readUInt32LE(24)).toBe(22_050);
      expect(wavDurationMs(speech.audio)).toBe(2150);
    });

    it('reads English (and everything when it’s off or there’s no key) the usual way', async () => {
      setKey();
      await make().speakMessage(message('hello 你好'));
      expect(callsTo('https://polly.')).toHaveLength(1);
      expect(pollyCall(0)).toMatchObject({ VoiceId: 'Brian', Text: 'Frog Fan says: hello 你好' });

      fetchMock.mockClear();
      await make().speakMessage(message(CHINESE, { language: null }));
      expect(pollyCall(0)).toMatchObject({ VoiceId: 'Brian', Text: `Frog Fan says: ${CHINESE}` });

      fetchMock.mockClear();
      vi.stubEnv('AWS_POLLY_ACCESS_KEY_ID', '');
      const speech = await make().speakMessage(message(CHINESE, { voice: 'en_US-joe-medium' }));
      expect(callsTo('https://polly.')).toHaveLength(0);
      expect(piperBody().text).toBe(`Frog Fan says: ${CHINESE}`);
      expect(speech.language).toBeUndefined();
    });

    it('falls back to the settings’ voice reading it all when the language voice fails', async () => {
      setKey();
      polly = (_url, init) =>
        String(init?.body).includes('"Zhiyu"')
          ? rejected(500, 'ServiceFailureException')()
          : Promise.resolve(new Response(pollyPcm));
      const speech = await make().speakMessage(message(CHINESE));
      expect(callsTo('https://polly.')).toHaveLength(3);
      expect(pollyCall(2)).toMatchObject({ VoiceId: 'Brian', Text: `Frog Fan says: ${CHINESE}` });
      expect(speech.language).toBeUndefined();
      expect(speech.fallback).toBe('Amazon Polly is having problems');
      expect(warn).toHaveBeenCalled();
    });

    it('spends nothing on the language voice when the engine turns the name away', async () => {
      setKey();
      const tts = make();
      const internals = tts as unknown as { engineWaitingByGuild: Map<string, number> };
      internals.engineWaitingByGuild.set('g1', 99);
      await expect(tts.speakMessage(message(CHINESE))).rejects.toBeInstanceOf(TtsBusy);
      expect(callsTo('https://polly.')).toHaveLength(0);
      // Without a name to read, the language call itself waits its turn in the same line.
      await expect(
        tts.speakMessage(message(CHINESE, { announceName: false })),
      ).rejects.toBeInstanceOf(TtsBusy);
      expect(callsTo('https://polly.')).toHaveLength(0);
      internals.engineWaitingByGuild.delete('g1');
      await tts.speakMessage(message(CHINESE, { announceName: false }));
      expect(internals.engineWaitingByGuild.size).toBe(0);
    });
  });
});

describe('ttsCommandText', () => {
  const event = (text: string, extra: Partial<ChatEvent> = {}): ChatEvent => ({
    broadcaster_user_id: '1',
    broadcaster_user_login: 'chan',
    chatter_user_id: '2',
    chatter_user_login: 'viewer',
    chatter_user_name: 'Viewer',
    message_id: 'm',
    message: { text },
    ...extra,
  });
  it('drops the command and emotes', () => {
    expect(
      ttsCommandText(
        event('!tts hello Kappa world', {
          message: {
            text: '!tts hello Kappa world',
            fragments: [
              { type: 'text', text: '!tts hello ' },
              { type: 'emote', text: 'Kappa' },
              { type: 'text', text: ' world' },
            ],
          },
        }),
      ),
    ).toBe('hello world');
  });
  it('drops the reply prefix', () => {
    expect(
      ttsCommandText(
        event('@someone !tts hi there', {
          reply: { parent_user_login: 'someone' },
          message: {
            text: '@someone !tts hi there',
            fragments: [
              { type: 'mention', text: '@someone' },
              { type: 'text', text: ' !tts hi there' },
            ],
          },
        }),
      ),
    ).toBe('hi there');
    expect(
      ttsCommandText(event('@someone !tts hi', { reply: { parent_user_login: 'someone' } })),
    ).toBe('hi');
  });
  it('is empty without a message', () => {
    expect(ttsCommandText(event('!tts'))).toBe('');
  });
});
