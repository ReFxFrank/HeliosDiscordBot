import { describe, expect, it } from 'vitest';
import { rewardRefundLabel, twitchRewardSchema, twitchRewardPricingSchema } from '@refx/shared';
import {
  HISTORY_EMPTY_TEXT,
  VIEWER_STATE_BACKOFF_MS,
  VIEWER_STATE_POLL_MS,
  countdownSeconds,
  formatSeconds,
  historyStatus,
  loginIgnored,
  nextPollDelay,
  recentStatus,
  redeemMessage,
  rewardCards,
  rewardStateEntries,
  signInNotice,
  standingNote,
  viewerLoginHref,
  viewerStateHref,
  viewerStateKey,
  type RewardUsageView,
  type ViewerRewardsState,
} from './viewer-rewards';

const NOW = Date.parse('2026-12-16T20:00:00Z');
const reward = (extra: Record<string, unknown> = {}) =>
  twitchRewardSchema.parse({ id: 'hug', title: 'Hug', command: 'hug', cost: 250, allowWeb: true, ...extra });
const pricing = twitchRewardPricingSchema.parse({ vipDiscount: 20, modsFree: true });
const NOBODY = { broadcaster: false, moderator: false, vip: false };
const usage = (extra: Partial<RewardUsageView> = {}) =>
  new Map([['hug', { lastAt: null, userLastAt: null, streamCount: 0, userStreamCount: 0, ...extra }]]);

function card(
  options: {
    reward?: Record<string, unknown>;
    viewer?: { balance: number; roles?: typeof NOBODY; ignored?: boolean } | null;
    live?: boolean;
    usage?: Partial<RewardUsageView>;
  } = {},
) {
  const viewer =
    options.viewer === undefined
      ? { balance: 1000, roles: NOBODY }
      : options.viewer && {
          balance: options.viewer.balance,
          roles: options.viewer.roles ?? NOBODY,
          ignored: options.viewer.ignored,
        };
  const [only] = rewardCards({
    rewards: [reward(options.reward)],
    pricing,
    viewer,
    live: options.live ?? true,
    usage: usage(options.usage),
    now: NOW,
  });
  return only!;
}

describe('the catalogue cards', () => {
  it('lets a signed-in viewer with enough points redeem at the base price', () => {
    expect(card()).toMatchObject({ price: 250, cost: 250, button: { kind: 'redeem' } });
  });

  it('asks anyone browsing to sign in, at the base price', () => {
    expect(card({ viewer: null })).toMatchObject({ price: 250, button: { kind: 'signin' } });
  });

  it('shows each viewer their own price: VIPs pay less, mods nothing', () => {
    expect(card({ viewer: { balance: 1000, roles: { ...NOBODY, vip: true } } }).price).toBe(200);
    expect(card({ viewer: { balance: 0, roles: { ...NOBODY, moderator: true } } })).toMatchObject({
      price: 0,
      button: { kind: 'redeem' },
    });
    // Role discounts switched off for this reward: everyone pays the cost.
    expect(
      card({ reward: { discounts: false }, viewer: { balance: 1000, roles: { ...NOBODY, vip: true } } }).price,
    ).toBe(250);
  });

  it('never offers Redeem to an ignored login (a bot account)', () => {
    expect(card({ viewer: { balance: 1000, ignored: true } }).button).toEqual({ kind: 'ignored' });
    // What the stream itself decides still shows first.
    expect(card({ viewer: { balance: 1000, ignored: true }, live: false }).button).toEqual({ kind: 'live_only' });
    expect(loginIgnored(['nightbot'], 'NightBot')).toBe(true);
    expect(loginIgnored(['nightbot'], 'frogfan')).toBe(false);
  });

  it('says how many points are missing', () => {
    expect(card({ viewer: { balance: 100 } }).button).toEqual({ kind: 'short', need: 150 });
  });

  it('shows live-only rewards as unavailable while offline, and the other way round', () => {
    expect(card({ live: false }).button).toEqual({ kind: 'live_only' });
    expect(card({ reward: { whenLive: false, whenOffline: true } }).button).toEqual({ kind: 'offline_only' });
    expect(card().badges.map((b) => b.label)).toContain('Live only');
  });

  it('counts the cooldowns down from the last redemption, to the millisecond', () => {
    const last = new Date(NOW - 60_000);
    expect(card({ reward: { cooldown: 300 }, usage: { lastAt: last } }).button).toEqual({
      kind: 'cooldown',
      until: NOW + 240_000,
      mine: false,
    });
    expect(card({ reward: { cooldown: 60 }, usage: { lastAt: last } }).button.kind).toBe('redeem');
    expect(card({ reward: { userCooldown: 120 }, usage: { userLastAt: last } }).button).toEqual({
      kind: 'cooldown',
      until: NOW + 60_000,
      mine: true,
    });
  });

  it('lets mods skip the per-viewer cooldown, as in chat', () => {
    const mod = { balance: 0, roles: { ...NOBODY, moderator: true } };
    const c = card({ reward: { userCooldown: 120 }, usage: { userLastAt: new Date(NOW - 1000) }, viewer: mod });
    expect(c.button.kind).toBe('redeem');
  });

  it('shows what is left this stream and sells out', () => {
    const limited = { perStream: 3, perUserPerStream: 1 };
    expect(card({ reward: limited, usage: { streamCount: 1 } }).badges.map((b) => b.label)).toEqual([
      'Live only',
      '2 left this stream',
      'You: 1 of 1 left this stream',
    ]);
    expect(card({ reward: limited, usage: { streamCount: 3 } }).button).toEqual({ kind: 'sold_out', mine: false });
    expect(card({ reward: limited, usage: { userStreamCount: 1 } }).button).toEqual({
      kind: 'sold_out',
      mine: true,
    });
    // Offline, the limits run until the next stream.
    const offline = card({ reward: { ...limited, whenOffline: true }, live: false, viewer: null });
    expect(offline.badges.map((b) => b.label)).toContain('3 left until the next stream');
  });

  it('marks rewards that skip the queue and lists the text box limits', () => {
    const c = card({ reward: { skipQueue: true, input: 'required', inputHint: 'a name' } });
    expect(c.badges).toContainEqual({ label: 'Skips the queue', tone: 'accent' });
    expect(c).toMatchObject({ input: 'required', inputHint: 'a name', inputMax: 200 });
  });

  it('checks in the same order as a redeem: live, cooldown, limits, then points', () => {
    const c = card({
      reward: { cooldown: 300, perStream: 1 },
      usage: { lastAt: new Date(NOW - 1000), streamCount: 1 },
      viewer: { balance: 0 },
    });
    expect(c.button.kind).toBe('cooldown');
  });
});

describe('messages', () => {
  it('counts a cooldown down from each render’s own server clock, not the first one', () => {
    const until = NOW + 300_000;
    // Shown at device time 1,000; 60 s later 240 s are left.
    expect(countdownSeconds(until, NOW, 1_000, 61_000)).toBe(240);
    // A refresh 60 s in brings serverNow 60 s later, shown at device time 61,000:
    // still 240 s left then, not 180 (which counting from the first mount gave).
    expect(countdownSeconds(until, NOW + 60_000, 61_000, 61_000)).toBe(240);
    expect(countdownSeconds(until, NOW + 60_000, 61_000, 121_000)).toBe(180);
    expect(countdownSeconds(until, NOW, 0, 10_000_000)).toBe(0);
    expect(countdownSeconds(null, NOW, 0, 0)).toBe(0);
  });

  it('formats cooldowns like a clock', () => {
    expect(formatSeconds(45)).toBe('45s');
    expect(formatSeconds(252)).toBe('4:12');
    expect(formatSeconds(3900)).toBe('1:05:00');
  });

  it('tells the viewer what happened without internals', () => {
    expect(
      redeemMessage({ ok: true, title: 'Hug', price: 250, currency: 'Ribbits', balance: 1120, done: false }),
    ).toBe('You redeemed Hug for 250 Ribbits. It’s in the streamer’s queue. You have 1,120 Ribbits left.');
    // A web redeem still waits for the bot's check: say a refused one comes back.
    expect(
      redeemMessage({
        ok: true,
        title: 'Hug',
        price: 250,
        currency: 'Ribbits',
        balance: 750,
        done: false,
        checking: true,
      }),
    ).toBe(
      'You redeemed Hug for 250 Ribbits. It’s in the streamer’s queue. You have 750 Ribbits left. The bot checks it before it’s announced in chat. If it’s refused, you get your Ribbits back.',
    );
    expect(
      redeemMessage({ ok: true, title: 'Hug', price: 0, currency: 'Ribbits', balance: null, done: true, checking: true }),
    ).toBe('You redeemed Hug for free. The bot checks it before it’s announced in chat.');
    expect(redeemMessage({ ok: true, title: 'Hug', price: 0, currency: 'Ribbits', balance: null, done: true })).toBe(
      'You redeemed Hug for free.',
    );
    expect(
      redeemMessage({ ok: false, reason: 'cooldown', title: 'Hug', currency: 'Ribbits', retryAfterMs: 61_000 }),
    ).toBe('Hug is on cooldown. Try again in 1:01.');
    expect(redeemMessage({ ok: false, reason: 'ignored', title: 'Hug', currency: 'Ribbits' })).toBe(
      'Hug can’t be redeemed here right now.',
    );
    expect(redeemMessage({ ok: false, reason: 'error', title: 'Hug', currency: 'Ribbits' })).toContain(
      'Nothing was charged',
    );
  });

  it('labels each history row, with "Being checked" for unscreened web rows', () => {
    const row = { status: 'PENDING' as const, source: 'WEB' as const, screenedAt: null, refundReason: null };
    expect(historyStatus(row, rewardRefundLabel).label).toBe('Being checked');
    expect(historyStatus({ ...row, status: 'DONE' }, rewardRefundLabel).label).toBe('Being checked');
    expect(historyStatus({ ...row, screenedAt: new Date() }, rewardRefundLabel).label).toBe('Pending');
    expect(historyStatus({ ...row, source: 'CHAT', status: 'DONE' }, rewardRefundLabel).label).toBe('Done');
    expect(
      historyStatus({ ...row, status: 'REFUNDED', refundReason: 'banned' }, rewardRefundLabel),
    ).toEqual({ label: 'Refunded', tone: 'warning', note: 'can’t redeem right now' });
    expect(historyStatus({ ...row, status: 'REFUNDED', refundReason: 'mod' }, rewardRefundLabel).note).toBe(
      'refunded by a mod',
    );
    // Chat was in a mode the viewer couldn't talk in (the bot's Twitch check of web text).
    expect(
      historyStatus({ ...row, status: 'REFUNDED', refundReason: 'followers_only' }, rewardRefundLabel).note,
    ).toBe('chat is followers-only right now');
  });

  it('greets a new viewer with how to earn, and says when nothing was redeemed yet', () => {
    expect(standingNote(0, 'Ribbits')).toBe('0 Ribbits: chat during a stream to start earning.');
    expect(standingNote(12, 'Ribbits')).toBeNull();
    expect(HISTORY_EMPTY_TEXT).toContain('Nothing redeemed yet');
  });

  it('only shows sign-in notes it knows', () => {
    expect(signInNotice('expired')).toContain('took too long');
    expect(signInNotice('cancelled')).toBe('Sign-in was cancelled on Twitch.');
    expect(signInNotice('failed')).toContain('didn’t work');
    expect(signInNotice('<script>')).toBeNull();
    expect(signInNotice(undefined)).toBeNull();
  });

  it('links sign-in to the server and the page to come back to', () => {
    expect(viewerLoginHref('1569957462147080303', 'me')).toBe(
      '/api/viewer/login?guild=1569957462147080303&to=me',
    );
    expect(viewerLoginHref('1569957462147080303', 'frogs')).toMatch(/&to=frogs$/);
  });
});

describe('the polling state', () => {
  const entries = (
    options: {
      reward?: Record<string, unknown>;
      viewer?: { balance: number; roles?: typeof NOBODY } | null;
      usage?: Partial<RewardUsageView>;
    } = {},
  ) =>
    rewardStateEntries({
      rewards: [reward(options.reward)],
      pricing,
      viewer:
        options.viewer === undefined
          ? { balance: 1000, roles: NOBODY }
          : options.viewer && { balance: options.viewer.balance, roles: options.viewer.roles ?? NOBODY },
      live: true,
      usage: usage(options.usage),
      now: NOW,
    })[0]!;

  it('reports cooldown ends, what is left and whether Redeem is offered, like the card', () => {
    const last = new Date(NOW - 60_000);
    expect(
      entries({
        reward: { cooldown: 300, userCooldown: 600, perStream: 5, perUserPerStream: 2 },
        usage: { lastAt: last, userLastAt: last, streamCount: 3, userStreamCount: 1 },
      }),
    ).toEqual({
      id: 'hug',
      price: 250,
      cooldownEndsAt: NOW + 240_000,
      userCooldownEndsAt: NOW + 540_000,
      streamLeft: 2,
      userStreamLeft: 1,
      available: false,
    });
    expect(entries()).toMatchObject({
      cooldownEndsAt: null,
      userCooldownEndsAt: null,
      streamLeft: null,
      userStreamLeft: null,
      available: true,
    });
  });

  it('leaves out the viewer’s own numbers signed out, and mods’ own cooldown', () => {
    const last = new Date(NOW - 1000);
    const fields = { reward: { userCooldown: 600, perUserPerStream: 2 }, usage: { userLastAt: last } };
    expect(entries({ ...fields, viewer: null })).toMatchObject({
      userCooldownEndsAt: null,
      userStreamLeft: null,
      available: false,
    });
    expect(entries({ ...fields, viewer: { balance: 0, roles: { ...NOBODY, moderator: true } } })).toMatchObject({
      price: 0,
      userCooldownEndsAt: null,
      userStreamLeft: 2,
      available: true,
    });
  });

  it('calls an unchecked web redemption CHECKING, and a refund REFUNDED whatever it was', () => {
    expect(recentStatus({ status: 'PENDING', source: 'WEB', screenedAt: null })).toBe('CHECKING');
    expect(recentStatus({ status: 'DONE', source: 'WEB', screenedAt: null })).toBe('CHECKING');
    expect(recentStatus({ status: 'PENDING', source: 'WEB', screenedAt: new Date(NOW) })).toBe('PENDING');
    expect(recentStatus({ status: 'PENDING', source: 'CHAT', screenedAt: null })).toBe('PENDING');
    expect(recentStatus({ status: 'REFUNDED', source: 'WEB', screenedAt: null })).toBe('REFUNDED');
  });

  const state = (extra: Partial<ViewerRewardsState> = {}): ViewerRewardsState => ({
    now: NOW,
    live: true,
    signedIn: true,
    balance: 1000,
    rewards: [entries()],
    recent: [{ id: 'r1', status: 'CHECKING' }],
    ...extra,
  });

  it('changes the key when something happened, not when time passed', () => {
    const key = viewerStateKey(state(), 'rewards');
    // The clock and "available" (a cooldown running out) don't count.
    expect(viewerStateKey(state({ now: NOW + 60_000 }), 'rewards')).toBe(key);
    expect(viewerStateKey(state({ rewards: [{ ...entries(), available: false }] }), 'rewards')).toBe(key);
    // A redeem, a new balance or the stream going offline do.
    expect(viewerStateKey(state({ balance: 750 }), 'rewards')).not.toBe(key);
    expect(viewerStateKey(state({ live: false }), 'rewards')).not.toBe(key);
    expect(
      viewerStateKey(state({ rewards: [{ ...entries(), cooldownEndsAt: NOW + 1 }] }), 'rewards'),
    ).not.toBe(key);
    // The catalogue doesn't watch the history.
    expect(viewerStateKey(state({ recent: [] }), 'rewards')).toBe(key);
  });

  it('watches the history and balance on the viewer’s page, and survives a JSON round trip', () => {
    const key = viewerStateKey(state(), 'me');
    expect(viewerStateKey(state({ recent: [{ id: 'r1', status: 'PENDING' }] }), 'me')).not.toBe(key);
    expect(viewerStateKey(state({ balance: 0 }), 'me')).not.toBe(key);
    expect(viewerStateKey(state({ live: false, rewards: [] }), 'me')).toBe(key);
    const wire = JSON.parse(JSON.stringify(state())) as ViewerRewardsState;
    expect(viewerStateKey(wire, 'me')).toBe(key);
    expect(viewerStateKey(wire, 'rewards')).toBe(viewerStateKey(state(), 'rewards'));
    // Signed out: no balance in the key either way.
    expect(viewerStateKey({ now: NOW, live: true, signedIn: false, rewards: [] }, 'rewards')).toBe(
      viewerStateKey({ now: NOW, live: true, signedIn: false, balance: 0, rewards: [] }, 'rewards'),
    );
  });

  it('polls every 15 s, and backs off to 60 s after a failure', () => {
    expect(nextPollDelay(false)).toBe(VIEWER_STATE_POLL_MS);
    expect(VIEWER_STATE_POLL_MS).toBe(15_000);
    expect(nextPollDelay(true)).toBe(VIEWER_STATE_BACKOFF_MS);
    expect(VIEWER_STATE_BACKOFF_MS).toBe(60_000);
    expect(viewerStateHref('1569957462147080303', 'me')).toBe(
      '/api/viewer/rewards/1569957462147080303/state?view=me',
    );
  });
});
