import { TWITCH_AD_WARNING_MIN_SECONDS, twitchChatConfigSchema } from '@refx/shared';
import { describe, expect, it } from 'vitest';
import {
  AD_BREAK_END_STALE_MS,
  AD_WARNING_MIN_LEFT_MS,
  AD_WARNING_TICK_MS,
  adBreakEnd,
  adBreakEndPlan,
  adWarningPlan,
  formatAdTimeLeft,
  parseAdBreakEnd,
  parseAdSchedule,
} from './ads';

describe('parseAdSchedule', () => {
  it('reads the next ad from Twitch’s reply', () => {
    expect(
      parseAdSchedule([
        {
          next_ad_at: 1_800_000_000,
          last_ad_at: 1_799_990_000,
          duration: 90,
          preroll_free_time: 0,
          snooze_count: 3,
          snooze_refresh_at: 0,
        },
      ]),
    ).toEqual({ nextAdAt: 1_800_000_000_000, duration: 90 });
  });

  it('accepts numeric strings', () => {
    expect(parseAdSchedule([{ next_ad_at: '1800000000', duration: '60' }])).toEqual({
      nextAdAt: 1_800_000_000_000,
      duration: 60,
    });
  });

  it('is null when nothing is scheduled or the reply is odd', () => {
    expect(parseAdSchedule([{ next_ad_at: 0, duration: 0 }])).toBeNull();
    expect(parseAdSchedule([])).toBeNull();
    expect(parseAdSchedule(null)).toBeNull();
    expect(parseAdSchedule([{ next_ad_at: 'soon' }])).toBeNull();
  });
});

describe('adWarningPlan', () => {
  const now = 1_000_000;
  const ad = (inMs: number) => ({ nextAdAt: now + inMs, duration: 90 });

  it('waits until (half a tick before) the lead time before the ad', () => {
    expect(adWarningPlan(ad(5 * 60_000), 60_000, now, null)).toEqual({
      action: 'wait',
      at: now + 4 * 60_000 - AD_WARNING_TICK_MS / 2,
    });
    expect(adWarningPlan(ad(60_000 + AD_WARNING_TICK_MS), 60_000, now, null).action).toBe('wait');
  });

  it('warns with the real time left once inside the lead time', () => {
    expect(adWarningPlan(ad(60_000), 60_000, now, null)).toEqual({
      action: 'warn',
      secondsLeft: 60,
    });
    expect(adWarningPlan(ad(25_000), 60_000, now, null)).toEqual({
      action: 'warn',
      secondsLeft: 25,
    });
  });

  it('reads the lead time itself when the tick lands a moment early', () => {
    // Up to half a tick early, so chat says "1 minute", not "55 seconds".
    const plan = adWarningPlan(ad(62_000), 60_000, now, null);
    expect(plan).toEqual({ action: 'warn', secondsLeft: 60 });
    expect(formatAdTimeLeft(60)).toBe('1 minute');
  });

  it('tells the lead time in chat whichever tick lands first in the window', () => {
    for (const leadSeconds of [15, 60, 90, 600]) {
      const leadMs = leadSeconds * 1000;
      // The first tick in the window lands anywhere within one tick of it.
      for (let late = 0; late < AD_WARNING_TICK_MS; late += 250) {
        const left = leadMs + AD_WARNING_TICK_MS / 2 - late;
        const plan = adWarningPlan(ad(left), leadMs, now, null);
        expect(plan.action).toBe('warn');
        if (plan.action !== 'warn') continue;
        expect(formatAdTimeLeft(plan.secondsLeft)).toBe(formatAdTimeLeft(leadSeconds));
      }
    }
  });

  it('leaves the shortest lead a window several ticks wide', () => {
    const leadMs = TWITCH_AD_WARNING_MIN_SECONDS * 1000;
    const warnTicks = [0, 1, 2, 3, 4].filter(
      (i) =>
        adWarningPlan(ad(leadMs - i * AD_WARNING_TICK_MS), leadMs, now, null).action === 'warn',
    );
    // A slow or skipped tick still leaves another one to post the warning.
    expect(warnTicks.length).toBeGreaterThanOrEqual(2);
  });

  it('warns once per scheduled ad', () => {
    const schedule = ad(30_000);
    expect(adWarningPlan(schedule, 60_000, now, schedule.nextAdAt)).toEqual({ action: 'none' });
    // A snooze moves the ad: that's a new one to warn about.
    expect(adWarningPlan(ad(30_000), 60_000, now, schedule.nextAdAt - 300_000).action).toBe('warn');
  });

  it('stays quiet when the ad is about to start or nothing is scheduled', () => {
    expect(adWarningPlan(ad(AD_WARNING_MIN_LEFT_MS - 1), 60_000, now, null)).toEqual({
      action: 'none',
    });
    expect(adWarningPlan(ad(-1_000), 60_000, now, null)).toEqual({ action: 'none' });
    expect(adWarningPlan(null, 60_000, now, null)).toEqual({ action: 'none' });
  });
});

describe('formatAdTimeLeft', () => {
  it('words the time left for chat', () => {
    expect(formatAdTimeLeft(45)).toBe('45 seconds');
    expect(formatAdTimeLeft(59)).toBe('1 minute');
    expect(formatAdTimeLeft(60)).toBe('1 minute');
    expect(formatAdTimeLeft(90)).toBe('1 minute 30 seconds');
    expect(formatAdTimeLeft(300)).toBe('5 minutes');
    expect(formatAdTimeLeft(12)).toBe('10 seconds');
    expect(formatAdTimeLeft(1)).toBe('5 seconds');
  });
});

describe('ad warning config', () => {
  it('is off by default with a one-minute lead', () => {
    const config = twitchChatConfigSchema.parse({});
    expect(config.alerts.adWarning.enabled).toBe(false);
    expect(config.alerts.adWarning.message).toContain('$(timeleft)');
    expect(config.alertOptions.adWarningSeconds).toBe(60);
  });

  it('keeps the lead time within 15 seconds and 10 minutes', () => {
    expect(
      twitchChatConfigSchema.safeParse({ alertOptions: { adWarningSeconds: 5 } }).success,
    ).toBe(false);
    expect(
      twitchChatConfigSchema.safeParse({ alertOptions: { adWarningSeconds: 601 } }).success,
    ).toBe(false);
    expect(
      twitchChatConfigSchema.safeParse({ alertOptions: { adWarningSeconds: 120 } }).success,
    ).toBe(true);
  });
});

describe('adBreakEnd', () => {
  const now = Date.parse('2026-11-24T03:00:00Z');

  it('ends the break its length after Twitch’s start time', () => {
    expect(adBreakEnd('2026-11-24T02:59:58Z', 90, now)).toEqual({
      endsAt: now - 2_000 + 90_000,
      duration: 90,
    });
    expect(adBreakEnd('2026-11-24T02:59:58Z', '180', now)?.duration).toBe(180);
  });

  it('times from now when Twitch’s start is missing or implausible', () => {
    expect(adBreakEnd(undefined, 60, now)?.endsAt).toBe(now + 60_000);
    expect(adBreakEnd('soon', 60, now)?.endsAt).toBe(now + 60_000);
    // Far in the future or long ago: a clock or delivery problem.
    expect(adBreakEnd('2026-11-24T03:05:00Z', 60, now)?.endsAt).toBe(now + 60_000);
    expect(adBreakEnd('2026-11-23T20:00:00Z', 60, now)?.endsAt).toBe(now + 60_000);
  });

  it('is null without a length', () => {
    expect(adBreakEnd('2026-11-24T03:00:00Z', 0, now)).toBeNull();
    expect(adBreakEnd('2026-11-24T03:00:00Z', undefined, now)).toBeNull();
  });
});

describe('parseAdBreakEnd', () => {
  it('reads what was saved and rejects junk', () => {
    expect(parseAdBreakEnd(JSON.stringify({ endsAt: 5_000, duration: 90 }))).toEqual({
      endsAt: 5_000,
      duration: 90,
    });
    expect(parseAdBreakEnd(null)).toBeNull();
    expect(parseAdBreakEnd('{nope')).toBeNull();
    expect(parseAdBreakEnd(JSON.stringify({ duration: 90 }))).toBeNull();
  });
});

describe('adBreakEndPlan', () => {
  it('waits for the end, posts at it, and drops one long past', () => {
    expect(adBreakEndPlan(10_000, 9_999)).toBe('wait');
    expect(adBreakEndPlan(10_000, 10_000)).toBe('post');
    expect(adBreakEndPlan(10_000, 10_000 + AD_BREAK_END_STALE_MS)).toBe('post');
    expect(adBreakEndPlan(10_000, 10_001 + AD_BREAK_END_STALE_MS)).toBe('stale');
  });

  it('is off by default', () => {
    expect(twitchChatConfigSchema.parse({}).alerts.adBreakEnd.enabled).toBe(false);
  });
});
