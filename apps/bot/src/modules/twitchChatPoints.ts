import {
  TWITCH_POINTS_MAX,
  twitchCanUse,
  twitchPermissionRank,
  type TwitchPermission,
} from '@refx/shared';
import { parseDuration } from '../lib/twitchChat/nuke';
import {
  betProblem,
  formatPoints,
  formatWatchTime,
  joinNames,
  parseAmount,
  pickOne,
  runHeist,
  spinSlots,
} from '../lib/twitchChat/points';
import { stripAt } from '../lib/twitchChat/variables';
import type { ChannelState, Chatter, ChatRuntime } from './twitchChatRuntime';
import {
  awardMany,
  balanceOf,
  findViewerByLogin,
  getViewer,
  grantPoints,
  pointsRank,
  setPoints,
  spendBoth,
  spendPoints,
  topViewers,
  type ViewerRef,
} from './twitchPointsData';

/**
 * Loyalty point chat commands: !points, !watchtime, !top, !give and the
 * mini-games (!gamble, !slots, !duel/!accept/!deny, !heist) plus raffles
 * (!raffle, !join). Only reached while points are switched on.
 *
 * Every balance change is atomic in SQL; anything that spends first and
 * pays later re-checks the game after the spend and refunds when it can't
 * go ahead, so racing commands never lose or mint points.
 */

export type PointsCommandKey =
  | 'points'
  | 'watchtime'
  | 'top'
  | 'give'
  | 'gamble'
  | 'slots'
  | 'duel'
  | 'duelaccept'
  | 'dueldeny'
  | 'heist'
  | 'raffle'
  | 'join';

/** One error/cooldown reply per person this often, so spam can't drain the send budget. */
const COMPLAINT_GAP_MS = 10_000;

const isStaff = (level: TwitchPermission) =>
  twitchPermissionRank(level) >= twitchPermissionRank('moderator');

/** Per-person cooldown for a game; mods skip it. Returns seconds left (0 = go). */
function cooldownLeft(
  state: ChannelState,
  chatter: Chatter,
  game: string,
  seconds: number,
): number {
  if (seconds <= 0 || isStaff(chatter.level)) return 0;
  const key = `p:${game}:${chatter.id}`;
  const now = Date.now();
  const until = state.cooldowns.get(key) ?? 0;
  if (until > now) return Math.ceil((until - now) / 1000);
  state.cooldowns.set(key, now + seconds * 1000);
  return 0;
}

/** True when this person hasn't had an error reply in the last few seconds. */
function mayComplain(state: ChannelState, chatter: Chatter): boolean {
  const key = `pe:${chatter.id}`;
  const now = Date.now();
  if ((state.cooldowns.get(key) ?? 0) > now) return false;
  state.cooldowns.set(key, now + COMPLAINT_GAP_MS);
  return true;
}

const self = (chatter: Chatter): ViewerRef => ({
  id: chatter.id,
  login: chatter.login,
  name: chatter.name,
});

/** A viewer by name: themselves, someone we know, or anyone on Twitch. */
async function resolveViewer(
  rt: ChatRuntime,
  state: ChannelState,
  chatter: Chatter,
  raw: string | undefined,
): Promise<ViewerRef | null> {
  const login = stripAt(raw ?? '').toLowerCase();
  if (!/^[a-z0-9_]{1,25}$/.test(login)) return null;
  if (login === chatter.login.toLowerCase()) return self(chatter);
  const known = await findViewerByLogin(state.guildId, login);
  if (known) return { id: known.userId, login: known.login, name: known.displayName };
  const [user] = await rt.helix.usersByLogin([login]);
  return user ? { id: user.id, login: user.login, name: user.display_name } : null;
}

/** Logins left out of rankings: the configured bots and the bot itself. */
const rankExclusions = (rt: ChatRuntime, state: ChannelState) => [
  ...state.config.points.ignored,
  rt.bot.login.toLowerCase(),
];

export function handlePointsCommand(
  rt: ChatRuntime,
  state: ChannelState,
  chatter: Chatter,
  key: PointsCommandKey,
  args: string[],
): Promise<void> {
  // Tracked so shutdown waits for half-finished games before refunding.
  return rt.points.guard(() => runPointsCommand(rt, state, chatter, key, args));
}

async function runPointsCommand(
  rt: ChatRuntime,
  state: ChannelState,
  chatter: Chatter,
  key: PointsCommandKey,
  args: string[],
): Promise<void> {
  const config = state.config.points;
  const name = config.name;
  const say = (message: string) => rt.say(state, message);
  const mention = (message: string) => rt.respond(state, chatter, message, 'mention');
  const fail = async (message: string) => {
    if (mayComplain(state, chatter)) await mention(message);
  };

  switch (key) {
    case 'points': {
      const sub = (args[0] ?? '').toLowerCase();
      if (['add', 'remove', 'take', 'set', 'addall'].includes(sub)) {
        if (!twitchCanUse(chatter.level, 'moderator')) return;
        await managePoints(rt, state, chatter, sub, args.slice(1));
        return;
      }
      if (cooldownLeft(state, chatter, 'points', 5) > 0) return;
      const target = args[0] ? await resolveViewer(rt, state, chatter, args[0]) : self(chatter);
      if (!target)
        return void (await fail(`there’s no Twitch user called ${stripAt(args[0] ?? '')}.`));
      const row = await getViewer(state.guildId, target.id);
      const points = row?.points ?? 0;
      const rank =
        points > 0 && !rt.points.ignored(state, target.login)
          ? ` (#${formatPoints(await pointsRank(state.guildId, points, rankExclusions(rt, state)))})`
          : '';
      const who = target.id === chatter.id ? 'you have' : `${target.name} has`;
      await mention(`${who} ${formatPoints(points)} ${name}${rank}.`);
      return;
    }

    case 'watchtime': {
      if (cooldownLeft(state, chatter, 'watchtime', 5) > 0) return;
      const target = args[0] ? await resolveViewer(rt, state, chatter, args[0]) : self(chatter);
      if (!target)
        return void (await fail(`there’s no Twitch user called ${stripAt(args[0] ?? '')}.`));
      const row = await getViewer(state.guildId, target.id);
      const who = target.id === chatter.id ? 'you have' : `${target.name} has`;
      await mention(`${who} watched ${formatWatchTime(row?.watchSeconds ?? 0)} live.`);
      return;
    }

    case 'top': {
      const by = /^(watch|watchtime|time|hours)$/i.test(args[0] ?? '') ? 'watch' : 'points';
      const rows = await topViewers(state.guildId, by, 5, rankExclusions(rt, state));
      if (rows.length === 0) {
        return void (await say(
          by === 'watch' ? 'Nobody has watch time yet.' : `Nobody has any ${name} yet.`,
        ));
      }
      const list = rows
        .map(
          (r, i) =>
            `${i + 1}. ${r.displayName} (${by === 'watch' ? formatWatchTime(r.watchSeconds) : formatPoints(r.points)})`,
        )
        .join(' · ');
      const link = config.publicLeaderboard
        ? rt.dashboardUrl(
            `/leaderboard/${state.guildId}/twitch${by === 'watch' ? '?sort=watch' : ''}`,
          )
        : null;
      await say(`Top ${by === 'watch' ? 'watch time' : name}: ${list}${link ? ` · ${link}` : ''}`);
      return;
    }

    case 'give': {
      const target = await resolveViewer(rt, state, chatter, args[0]);
      if (!target) return void (await fail(`Usage: !give <user> <amount>`));
      if (target.id === chatter.id) return void (await fail(`you can’t give ${name} to yourself.`));
      if (target.id === rt.bot.id || rt.points.ignored(state, target.login)) {
        return void (await fail(`${target.name} can’t hold ${name}.`));
      }
      const balance = await balanceOf(state.guildId, chatter.id);
      const amount = parseAmount(args[1], balance);
      if (amount === null || amount <= 0) return void (await fail(`Usage: !give <user> <amount>`));
      if (amount > balance)
        return void (await fail(`you only have ${formatPoints(balance)} ${name}.`));
      const theirs = await balanceOf(state.guildId, target.id);
      if (theirs + amount > TWITCH_POINTS_MAX) {
        return void (await fail(`${target.name} can’t hold that many more ${name}.`));
      }
      if ((await spendPoints(state.guildId, chatter.id, amount)) === null) {
        return void (await fail(`you don’t have that many ${name}.`));
      }
      try {
        await grantPoints(state.guildId, target, amount);
      } catch (err) {
        await grantPoints(state.guildId, self(chatter), amount).catch(() => undefined);
        throw err;
      }
      await say(`${chatter.name} gave ${formatPoints(amount)} ${name} to ${target.name}.`);
      return;
    }

    case 'gamble': {
      const game = config.gamble;
      if (!game.enabled) return;
      const balance = await balanceOf(state.guildId, chatter.id);
      const bet = parseAmount(args[0], balance);
      if (bet === null) return void (await fail(`Usage: !gamble <amount|all|50%>`));
      const problem = betProblem(bet, balance, game, name, bet * 2);
      if (problem) return void (await fail(problem));
      const wait = cooldownLeft(state, chatter, 'gamble', game.cooldown);
      if (wait > 0) return void (await fail(`you can gamble again in ${wait}s.`));
      if ((await spendPoints(state.guildId, chatter.id, bet)) === null) {
        return void (await fail(`you don’t have that many ${name}.`));
      }
      const roll = Math.floor(Math.random() * 100) + 1;
      const won = roll > 100 - game.winChance;
      const now = won
        ? await grantPoints(state.guildId, self(chatter), bet * 2)
        : await balanceOf(state.guildId, chatter.id);
      await mention(
        won
          ? `rolled ${roll} and won ${formatPoints(bet)} ${name}! You now have ${formatPoints(now)}. 🎉`
          : `rolled ${roll} and lost ${formatPoints(bet)} ${name}. You now have ${formatPoints(now)}.`,
      );
      return;
    }

    case 'slots': {
      const game = config.slots;
      if (!game.enabled) return;
      const balance = await balanceOf(state.guildId, chatter.id);
      const bet = parseAmount(args[0], balance);
      if (bet === null) return void (await fail(`Usage: !slots <amount>`));
      const problem = betProblem(bet, balance, game, name, Math.floor(bet * game.threeMultiplier));
      if (problem) return void (await fail(problem));
      const wait = cooldownLeft(state, chatter, 'slots', game.cooldown);
      if (wait > 0) return void (await fail(`you can spin again in ${wait}s.`));
      if ((await spendPoints(state.guildId, chatter.id, bet)) === null) {
        return void (await fail(`you don’t have that many ${name}.`));
      }
      const spin = spinSlots(bet, game);
      const now =
        spin.payout > 0
          ? await grantPoints(state.guildId, self(chatter), spin.payout)
          : await balanceOf(state.guildId, chatter.id);
      const reels = spin.reels.join(' | ');
      const outcome =
        spin.match === 3
          ? `JACKPOT! You win ${formatPoints(spin.payout)} ${name}`
          : spin.payout > 0
            ? `two of a kind, you get ${formatPoints(spin.payout)} ${name} back`
            : `no luck, you lose ${formatPoints(bet)} ${name}`;
      await mention(`${reels} — ${outcome} (now ${formatPoints(now)}).`);
      return;
    }

    case 'duel':
      await challenge(rt, state, chatter, args, fail);
      return;

    case 'duelaccept':
    case 'dueldeny': {
      if (!config.duel.enabled) return;
      const games = rt.points.games(state);
      const duel = games.duels.get(chatter.id);
      if (!duel || duel.until < Date.now()) {
        games.duels.delete(chatter.id);
        return void (await fail(`nobody has challenged you to a duel.`));
      }
      games.duels.delete(chatter.id);
      if (key === 'dueldeny') {
        await say(`${chatter.name} turned down ${duel.from.name}’s duel.`);
        return;
      }
      if (!(await spendBoth(state.guildId, duel.from.id, duel.to.id, duel.amount))) {
        await say(
          `The duel is off: one of you no longer has ${formatPoints(duel.amount)} ${name}.`,
        );
        return;
      }
      const winner = Math.random() < 0.5 ? duel.from : duel.to;
      const loser = winner === duel.from ? duel.to : duel.from;
      await grantPoints(state.guildId, winner, duel.amount * 2);
      await say(
        `⚔️ ${winner.name} beat ${loser.name} in a duel and takes ${formatPoints(duel.amount * 2)} ${name}!`,
      );
      return;
    }

    case 'heist':
      await heist(rt, state, chatter, args, fail);
      return;

    case 'raffle':
      await raffle(rt, state, chatter, args, fail);
      return;

    case 'join': {
      const open = rt.points.games(state).raffle;
      if (!open || rt.points.ignored(state, chatter.login)) return;
      open.entrants.set(chatter.id, self(chatter));
      return;
    }
  }
}

// ── Mod point changes ───────────────────────────────────────────────────────

async function managePoints(
  rt: ChatRuntime,
  state: ChannelState,
  chatter: Chatter,
  sub: string,
  args: string[],
): Promise<void> {
  const name = state.config.points.name;
  const mention = (message: string) => rt.respond(state, chatter, message, 'mention');
  const log = (action: string, detail: string, target?: ViewerRef, data?: object) =>
    rt.log(state, {
      kind: 'points',
      action,
      detail,
      userLogin: target?.login ?? null,
      userId: target?.id ?? null,
      actor: chatter.login,
      data: data as never,
    });

  if (sub === 'addall') {
    const amount = parseAmount(args[0], 0);
    if (!amount) return void (await mention(`Usage: !points addall <amount>`));
    const chatters = await rt.helix.allChatters(state.broadcasterId, rt.bot.id);
    if (!chatters) return void (await mention(`I couldn’t get the chatter list from Twitch.`));
    const awards = chatters
      .filter((c) => !rt.points.ignored(state, c.user_login))
      .map((c) => ({
        id: c.user_id,
        login: c.user_login,
        name: c.user_name,
        points: amount,
        watchSeconds: 0,
      }));
    await awardMany(state.guildId, awards);
    await log(
      'addall',
      `Gave ${formatPoints(amount)} ${name} to ${awards.length} chatters`,
      undefined,
      {
        amount,
        count: awards.length,
      },
    );
    await rt.say(
      state,
      `Everyone in chat (${formatPoints(awards.length)}) got ${formatPoints(amount)} ${name}!`,
    );
    return;
  }

  const usage = `Usage: !points ${sub} <user> <amount|all|50%>`;
  const target = await resolveViewer(rt, state, chatter, args[0]);
  if (!target) return void (await mention(usage));
  // "all" and percentages are of the target's balance (!points remove x all).
  const before = await balanceOf(state.guildId, target.id);
  const amount = parseAmount(args[1], before);
  if (amount === null || (amount === 0 && sub !== 'set')) return void (await mention(usage));
  const now =
    sub === 'set'
      ? await setPoints(state.guildId, target, amount)
      : await grantPoints(state.guildId, target, sub === 'add' ? amount : -amount);
  const verb = sub === 'set' ? 'set' : sub === 'add' ? 'add' : 'remove';
  await log(
    verb,
    `${verb} ${formatPoints(amount)} ${name}: ${formatPoints(before)} → ${formatPoints(now)}`,
    target,
    {
      amount,
      before,
      after: now,
    },
  );
  await mention(`${target.name} now has ${formatPoints(now)} ${name}.`);
}

// ── Duels ───────────────────────────────────────────────────────────────────

async function challenge(
  rt: ChatRuntime,
  state: ChannelState,
  chatter: Chatter,
  args: string[],
  fail: (message: string) => Promise<void>,
): Promise<void> {
  const game = state.config.points.duel;
  const name = state.config.points.name;
  if (!game.enabled) return;
  const target = await resolveViewer(rt, state, chatter, args[0]);
  if (!target) return void (await fail(`Usage: !duel <user> <amount>`));
  if (target.id === chatter.id) return void (await fail(`you can’t duel yourself.`));
  if (target.id === rt.bot.id || rt.points.ignored(state, target.login)) return;
  const games = rt.points.games(state);
  const now = Date.now();
  for (const [id, duel] of games.duels) if (duel.until < now) games.duels.delete(id);
  if (games.duels.has(target.id))
    return void (await fail(`${target.name} already has a duel waiting.`));
  if ([...games.duels.values()].some((d) => d.from.id === chatter.id)) {
    return void (await fail(`you already have a duel waiting for an answer.`));
  }
  const balance = await balanceOf(state.guildId, chatter.id);
  const amount = parseAmount(args[1], balance);
  if (amount === null) return void (await fail(`Usage: !duel <user> <amount>`));
  const problem = betProblem(amount, balance, game, name, amount * 2);
  if (problem) return void (await fail(problem));
  const theirs = await balanceOf(state.guildId, target.id);
  if (theirs < amount)
    return void (await fail(`${target.name} only has ${formatPoints(theirs)} ${name}.`));
  if (theirs + amount > TWITCH_POINTS_MAX) {
    return void (await fail(`${target.name} can’t hold that many more ${name}.`));
  }
  const wait = cooldownLeft(state, chatter, 'duel', game.cooldown);
  if (wait > 0) return void (await fail(`you can duel again in ${wait}s.`));
  // Re-check: someone else may have challenged them while we read balances.
  if (games.duels.has(target.id))
    return void (await fail(`${target.name} already has a duel waiting.`));
  games.duels.set(target.id, {
    from: self(chatter),
    to: target,
    amount,
    until: now + game.timeout * 1000,
  });
  await rt.say(
    state,
    `@${target.name}, ${chatter.name} challenges you to a duel for ${formatPoints(amount)} ${name}! Type !accept or !deny within ${game.timeout}s.`,
  );
}

// ── Heists ──────────────────────────────────────────────────────────────────

async function heist(
  rt: ChatRuntime,
  state: ChannelState,
  chatter: Chatter,
  args: string[],
  fail: (message: string) => Promise<void>,
): Promise<void> {
  const game = state.config.points.heist;
  const name = state.config.points.name;
  const mention = (message: string) => rt.respond(state, chatter, message, 'mention');
  if (!game.enabled || rt.points.isStopping) return;
  const games = rt.points.games(state);
  const open = games.heist;
  if (open?.crew.has(chatter.id)) return void (await fail(`you’re already in the crew.`));
  const coolingDown = () => games.heistReadyAt > Date.now();
  const alert = () =>
    `the cops are still on alert. Next heist in ${Math.ceil((games.heistReadyAt - Date.now()) / 60_000)}m.`;
  if (!open && coolingDown()) return void (await fail(alert()));
  const balance = await balanceOf(state.guildId, chatter.id);
  const bet = parseAmount(args[0], balance);
  if (bet === null) return void (await fail(`Usage: !heist <amount|all|50%>`));
  const problem = betProblem(bet, balance, game, name, Math.floor(bet * game.payout));
  if (problem) return void (await fail(problem));
  if ((await spendPoints(state.guildId, chatter.id, bet)) === null) {
    return void (await fail(`you don’t have that many ${name}.`));
  }
  const member = { ...self(chatter), bet };
  const refund = async (message: string) => {
    await grantPoints(state.guildId, member, bet);
    await fail(message);
  };

  // The world may have moved on while we were spending.
  if (rt.points.isStopping)
    return void (await refund(`the bot is restarting; your ${name} are back.`));
  const current = games.heist;
  if (current) {
    if (current.crew.has(chatter.id)) return void (await refund(`you’re already in the crew.`));
    current.crew.set(chatter.id, member);
    await mention(`you’re in with ${formatPoints(bet)} ${name}.`);
    return;
  }
  // The heist we were joining left without us, or the cops are on alert.
  if (open) return void (await refund(`too late, the crew already left. Your ${name} are back.`));
  if (coolingDown()) return void (await refund(alert()));

  games.heist = {
    startedBy: chatter.login,
    crew: new Map([[chatter.id, member]]),
    closesAt: Date.now() + game.joinSeconds * 1000,
    timer: setTimeout(() => {
      void rt.points
        .guard(() => settleHeist(rt, state))
        .catch((err: unknown) =>
          rt.ctx.logger.warn({ err, channel: state.login }, 'Twitch heist failed'),
        );
    }, game.joinSeconds * 1000),
  };
  await rt.say(
    state,
    `🚨 ${chatter.name} is planning a heist with ${formatPoints(bet)} ${name}! Type !heist <amount> in the next ${game.joinSeconds}s to join the crew.`,
  );
}

async function settleHeist(rt: ChatRuntime, started: ChannelState): Promise<void> {
  const games = rt.points.games(started);
  const open = games.heist;
  if (!open || rt.points.isStopping) return;
  games.heist = null;
  // Settings may have changed since the heist was planned.
  const state = rt.channelState(started.broadcasterId) ?? started;
  const game = state.config.points.heist;
  const name = state.config.points.name;
  games.heistReadyAt = Date.now() + game.cooldown * 1000;
  const crew = [...open.crew.values()];
  const { winners, caught } = runHeist(crew, game);
  for (const winner of winners) await grantPoints(started.guildId, winner, winner.payout);
  if (crew.length === 1) {
    const [only] = crew;
    if (!only) return;
    await rt.say(
      state,
      winners.length
        ? `💰 ${only.name} pulled off the heist and got away with ${formatPoints(winners[0]?.payout ?? 0)} ${name}!`
        : `🚓 ${only.name} got caught and lost ${formatPoints(only.bet)} ${name}.`,
    );
    return;
  }
  const away = winners.map((w) => `${w.name} (+${formatPoints(w.payout)})`);
  const parts = [
    `💰 Heist over (${crew.length} in the crew).`,
    away.length ? `Got away: ${joinNames(away, 260)}.` : 'Nobody got away.',
    caught.length
      ? `Caught: ${joinNames(
          caught.map((c) => c.name),
          140,
        )}.`
      : 'Nobody got caught!',
  ];
  await rt.say(state, parts.join(' '));
}

// ── Raffles ─────────────────────────────────────────────────────────────────

async function raffle(
  rt: ChatRuntime,
  state: ChannelState,
  chatter: Chatter,
  args: string[],
  fail: (message: string) => Promise<void>,
): Promise<void> {
  // Raffles create points, so they stay mod-only whatever the command's permission says.
  if (!twitchCanUse(chatter.level, 'moderator')) return;
  const name = state.config.points.name;
  const games = rt.points.games(state);
  const sub = (args[0] ?? '').toLowerCase();

  if (sub === 'end' || sub === 'draw') {
    if (!games.raffle) return void (await fail(`there’s no raffle running.`));
    clearTimeout(games.raffle.timer);
    await drawRaffle(rt, state, chatter.login);
    return;
  }
  if (sub === 'cancel' || sub === 'stop') {
    if (!games.raffle) return void (await fail(`there’s no raffle running.`));
    clearTimeout(games.raffle.timer);
    games.raffle = null;
    await rt.say(state, `The raffle was cancelled.`);
    return;
  }
  if (games.raffle)
    return void (await fail(`a raffle is already running. !raffle end draws it now.`));
  const amount = parseAmount(args[0], 0);
  if (!amount)
    return void (await fail(
      `Usage: !raffle <amount> [time, e.g. 90 or 5m] · !raffle end · !raffle cancel`,
    ));
  const requested = args[1] ? parseDuration(args[1]) : null;
  const seconds =
    requested !== null
      ? Math.min(Math.max(requested, 10), 1800)
      : state.config.points.raffle.seconds;
  games.raffle = {
    amount,
    startedBy: chatter.login,
    entrants: new Map(),
    closesAt: Date.now() + seconds * 1000,
    timer: setTimeout(() => {
      void rt.points
        .guard(() => drawRaffle(rt, state, chatter.login))
        .catch((err: unknown) =>
          rt.ctx.logger.warn({ err, channel: state.login }, 'Twitch raffle failed'),
        );
    }, seconds * 1000),
  };
  const length = seconds >= 120 && seconds % 60 === 0 ? `${seconds / 60} minutes` : `${seconds}s`;
  await rt.say(
    state,
    `🎟️ Raffle for ${formatPoints(amount)} ${name}! Type !join in the next ${length} to enter.`,
  );
}

async function drawRaffle(rt: ChatRuntime, started: ChannelState, actor: string): Promise<void> {
  const games = rt.points.games(started);
  const open = games.raffle;
  if (!open || rt.points.isStopping) return;
  games.raffle = null;
  const state = rt.channelState(started.broadcasterId) ?? started;
  const name = state.config.points.name;
  const entrants = [...open.entrants.values()].filter((e) => !rt.points.ignored(state, e.login));
  const winner = pickOne(entrants);
  if (!winner) {
    await rt.say(state, `Nobody joined the raffle.`);
    return;
  }
  const now = await grantPoints(started.guildId, winner, open.amount);
  await rt.log(state, {
    kind: 'points',
    action: 'raffle',
    detail: `Won a raffle for ${formatPoints(open.amount)} ${name} (${entrants.length} entered)`,
    userLogin: winner.login,
    userId: winner.id,
    actor,
    data: { amount: open.amount, entrants: entrants.length, balance: now },
  });
  await rt.say(
    state,
    `🎉 ${winner.name} won the raffle and ${formatPoints(open.amount)} ${name}! (${formatPoints(entrants.length)} entered)`,
  );
}
