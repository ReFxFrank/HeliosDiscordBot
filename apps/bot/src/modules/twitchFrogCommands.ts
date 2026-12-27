import { randomInt, randomUUID } from 'node:crypto';
import { frogHoldings, frogOwnersByLogin, frogStore } from '@refx/database';
import {
  FROG_RARITY_LABELS,
  checkFrogOpen,
  editFrogs,
  frogById,
  frogCollection,
  frogOddsText,
  frogTag,
  openFrogBox,
  ownsFrog,
  parseFrogId,
  publicPagePath,
  twitchPermissionRank,
  type FrogCollection,
  type FrogCommand,
  type FrogOpenResult,
  type FrogViewer,
} from '@refx/shared';
import { formatPoints } from '../lib/twitchChat/points';
import { stripAt } from '../lib/twitchChat/variables';
import type { ChannelState, Chatter, ChatRuntime } from './twitchChatRuntime';
import { frogLabel, heldText } from './twitchFrogs';
import { formatWait } from './twitchRewards';

/**
 * The frog box's chat commands: open a box, show a collection or one frog,
 * and the mods' words under the box command (clear, give, remove). The rules
 * are openFrogBox and editFrogs in @refx/shared; when chat says what was in a
 * box is twitchFrogs.ts.
 */

/** One error reply per person this often, so spam can't drain the send budget. */
const COMPLAINT_GAP_MS = 10_000;
/** A viewer's next try this soon is ignored (each try reads the database). */
const ATTEMPT_GAP_MS = 2_000;
/** Gap between "!frogbox odds" answers, for the whole channel. */
const ODDS_GAP_MS = 5_000;

const MOD_WORDS = ['clear', 'give', 'remove'] as const;
type ModWord = (typeof MOD_WORDS)[number];

/** Take a turn with something: false (and no change) while the last one still counts. */
function mayDo(state: ChannelState, key: string, ms: number): boolean {
  const now = Date.now();
  if ((state.cooldowns.get(key) ?? 0) > now) return false;
  state.cooldowns.set(key, now + ms);
  return true;
}

/** Someone typed one of the frog commands. Never throws. */
export async function handleFrogCommand(
  rt: ChatRuntime,
  state: ChannelState,
  chatter: Chatter,
  command: FrogCommand,
  args: readonly string[],
): Promise<void> {
  if (!chatter.id || rt.frogs.closing) return;
  const chat = {
    say: (message: string) => rt.respond(state, chatter, message, 'mention'),
    fail: async (message: string) => {
      if (mayDo(state, `froge:${chatter.id}`, COMPLAINT_GAP_MS)) {
        await rt.respond(state, chatter, message, 'mention');
      }
    },
  };
  const run = { rt, state, chatter, chat };
  try {
    if (command === 'collection') return await showCollection(run);
    if (command === 'show') return await showFrog(run, args[0]);
    const word = args[0]?.toLowerCase();
    if (word === 'odds') return await sayOdds(run);
    const mod = MOD_WORDS.find((entry) => entry === word);
    if (!mod) return await openBox(run);
    // From anyone else these are ignored, rather than charged as a box.
    if (twitchPermissionRank(chatter.level) < twitchPermissionRank('moderator')) return;
    if (mod === 'clear') return await clearScreen(run);
    return await editCollection(run, mod, args.slice(1));
  } catch (err) {
    rt.ctx.logger.warn(
      { err, channel: state.login, command, user: chatter.login },
      'Twitch frog command failed',
    );
  }
}

interface Run {
  rt: ChatRuntime;
  state: ChannelState;
  chatter: Chatter;
  chat: {
    say(message: string): Promise<void>;
    /** An error reply, to one person at most once every few seconds. */
    fail(message: string): Promise<void>;
  };
}

// ── Opening ─────────────────────────────────────────────────────────────────

async function openBox({ rt, state, chatter, chat }: Run): Promise<void> {
  const { frogBox, points } = state.config;
  if (rt.points.ignored(state, chatter.login)) return;
  const viewer = viewerOf(chatter);
  const request = { config: state.config, viewer, level: chatter.level, live: state.live };
  // What needs no database first; the stream's id is looked up after that.
  const early = checkFrogOpen({ ...request, streamId: 'unknown' });
  if (early) return refuse(chat, state, { ok: false, reason: early });
  if (!mayDo(state, `froga:${chatter.id}`, ATTEMPT_GAP_MS)) return;

  const result = await rt.frogs.whileSaving(state.broadcasterId, chatter.id, async () => {
    const streamId = state.live
      ? (state.liveStream?.id ?? (await rt.stream(state))?.id ?? null)
      : null;
    const opened = await openFrogBox(frogStore(), {
      ...request,
      guildId: state.guildId,
      streamId,
      requestKey: `chat:${chatter.messageId ?? randomUUID()}`,
      random: (max) => randomInt(max),
    });
    // Inside, so a shutdown also waits until its reply is held.
    if (opened.ok) await rt.frogs.opened(state, opened.change);
    return opened;
  });
  if (result.ok) return;
  if (result.reason === 'failed' || result.reason === 'unsure') {
    rt.ctx.logger.warn(
      { err: result.error, channel: state.login, user: chatter.login, reason: result.reason },
      'Twitch frog box failed',
    );
  }
  await refuse(chat, state, result);

  async function refuse(
    to: Run['chat'],
    where: ChannelState,
    refused: Exclude<FrogOpenResult, { ok: true }>,
  ): Promise<void> {
    const price = `${formatPoints(frogBox.cost)} ${points.name}`;
    switch (refused.reason) {
      case 'offline':
        return to.fail('boxes can be opened while the stream is live.');
      case 'points_off':
        return to.fail('boxes are closed right now.');
      case 'no_stream':
        return to.fail('I can’t see the stream yet, try again in a minute.');
      case 'cooldown':
        return to.fail(
          `you can open another box in ${formatWait((refused.retryAfterMs ?? 0) / 1_000)}.`,
        );
      case 'stream_limit':
        return to.fail(
          where.live
            ? `you’ve opened all ${frogBox.perStream} of your boxes this stream.`
            : `you’ve opened all ${frogBox.perStream} of your boxes until after the next stream.`,
        );
      case 'short':
        return to.fail(`a box costs ${price}, and you have ${formatPoints(refused.balance ?? 0)}.`);
      case 'failed':
        return to.fail('that box didn’t open. Nothing was charged.');
      case 'unsure':
        return to.fail(
          `I couldn’t confirm that box. Check !${frogBox.collection.command} to see if it’s yours.`,
        );
      default:
        // Off, ignored, not their role, or the same message again: quiet.
        return;
    }
  }
}

async function sayOdds({ rt, state }: Run): Promise<void> {
  if (!mayDo(state, 'frogodds', ODDS_GAP_MS)) return;
  const { cost, odds } = state.config.frogBox;
  const price = cost > 0 ? `${formatPoints(cost)} ${state.config.points.name}` : 'nothing';
  await rt.say(state, `Frog box odds: ${frogOddsText(odds)}. A box costs ${price}.`);
}

// ── Showing ─────────────────────────────────────────────────────────────────

/**
 * What the chatter owns, or null when they were told why not: their box is
 * still opening (which this would give away), or they asked a moment ago.
 */
async function theirFrogs({ rt, state, chatter, chat }: Run): Promise<{
  collection: FrogCollection;
  /** Undo the wait: they didn't get an answer. */
  free(): void;
} | null> {
  const waiting = () => rt.frogs.isWaiting(state.broadcasterId, chatter.id);
  const opening = 'your box is still opening. Ask again when it’s done.';
  if (waiting()) {
    await chat.fail(opening);
    return null;
  }
  const key = `frogcard:${chatter.id}`;
  const left = (state.cooldowns.get(key) ?? 0) - Date.now();
  if (left > 0) {
    await chat.fail(`you can show your frogs again in ${formatWait(left / 1_000)}.`);
    return null;
  }
  mayDo(state, key, state.config.frogBox.cardCooldown * 1_000);
  const free = () => void state.cooldowns.delete(key);
  try {
    const collection = frogCollection(await frogHoldings(state.guildId, chatter.id));
    // Opened while this was being read: it may be in there already.
    if (!waiting()) return { collection, free };
    free();
    await chat.fail(opening);
    return null;
  } catch (err) {
    free();
    throw err;
  }
}

async function showCollection(run: Run): Promise<void> {
  const { rt, state, chatter, chat } = run;
  const theirs = await theirFrogs(run);
  if (!theirs) return;
  const { frogs, owned, total, shinies } = theirs.collection;
  if (owned === 0) {
    theirs.free();
    return chat.fail(
      `you don’t have any frogs yet. !${state.config.frogBox.open.command} opens a box.`,
    );
  }
  await rt.frogs.show(state, {
    type: 'collection',
    id: randomUUID(),
    viewer: chatter.name,
    frogs: frogs.map(({ id, rarity, copies, shinies: shiny }) => ({
      id,
      rarity,
      copies,
      shinies: shiny,
    })),
  });
  const url = rt.dashboardUrl(
    publicPagePath('frogs', state.guildId, state.login, state.publicHome),
  );
  await chat.say(
    `you have ${owned} of ${total} frogs${shinies > 0 ? `, and ${shinies} Shiny` : ''}.${url ? ` See them all: ${url}` : ''}`,
  );
}

async function showFrog(run: Run, text: string | undefined): Promise<void> {
  const { rt, state, chatter, chat } = run;
  const command = `!${state.config.frogBox.show.command}`;
  const id = parseFrogId(text ?? '');
  if (id === null) return chat.fail(`which frog? Give its number, like ${command} 7.`);
  if (!frogById(id)) return chat.fail(`there’s no frog ${frogTag(id)}.`);
  const theirs = await theirFrogs(run);
  if (!theirs) return;
  const frog = theirs.collection.frogs.find((entry) => entry.id === id);
  if (!frog || !ownsFrog(frog)) {
    theirs.free();
    return chat.fail(`you don’t have frog ${frogTag(id)} yet.`);
  }
  const shown = await rt.frogs.show(state, {
    type: 'show',
    id: randomUUID(),
    viewer: chatter.name,
    frog: { id, name: frog.name, rarity: frog.rarity },
    copies: frog.copies,
    shinies: frog.shinies,
  });
  if (!shown) {
    theirs.free();
    return chat.fail('I can’t show frogs right now: the frog overlay isn’t open.');
  }
  await rt.say(
    state,
    `@${chatter.name} shows ${frogLabel(frog)}, ${FROG_RARITY_LABELS[frog.rarity]}: ${heldText(frog)}.`,
  );
}

// ── Mods ────────────────────────────────────────────────────────────────────

async function clearScreen({ rt, state, chatter, chat }: Run): Promise<void> {
  try {
    await rt.frogs.clear(state);
  } catch (err) {
    rt.ctx.logger.warn({ err, channel: state.login }, 'Twitch frog overlay clear failed');
    return chat.say('I couldn’t reach the overlay. Try again in a moment.');
  }
  await chat.say('frog screen cleared. Everyone keeps their frogs.');
  await rt.log(state, {
    kind: 'frog',
    action: 'clear',
    detail: 'Cleared the frog box overlay',
    actor: chatter.login,
  });
}

async function editCollection(
  { rt, state, chatter, chat }: Run,
  kind: Exclude<ModWord, 'clear'>,
  [who = '', number = '']: readonly string[],
): Promise<void> {
  const login = stripAt(who).toLowerCase();
  const id = parseFrogId(number);
  if (!/^[a-z0-9_]{1,25}$/.test(login) || id === null) {
    return chat.say(`usage: !${state.config.frogBox.open.command} ${kind} <user> <frog number>`);
  }
  if (!frogById(id)) return chat.say(`there’s no frog ${frogTag(id)}.`);

  // Twitch first: an old login may belong to somebody else by now.
  const user = await rt.helix.findUser(login);
  if (user === undefined) {
    return chat.say('Twitch didn’t answer, so nothing changed. Try again in a moment.');
  }
  let viewer: FrogViewer | null = user && {
    userId: user.id,
    login: user.login,
    displayName: user.display_name || user.login,
  };
  if (!viewer && kind === 'remove') {
    // The account is gone: our own records, if only one viewer fits.
    const owners = await frogOwnersByLogin(state.guildId, login);
    if (owners.length > 1) {
      return chat.say(`more than one viewer was called ${login}. Use the dashboard’s Frogs page.`);
    }
    viewer = owners[0] ?? null;
  }
  if (!viewer) return chat.say(`there’s no one called ${login} on Twitch.`);

  const result = await editFrogs(frogStore(), {
    guildId: state.guildId,
    kind,
    viewer,
    frogId: id,
    by: `twitch:${chatter.id}:${chatter.login}`,
    requestKey: `chat:${chatter.messageId ?? randomUUID()}`,
  });
  if (!result.ok) {
    if (result.reason === 'failed' || result.reason === 'unsure') {
      rt.ctx.logger.warn(
        { err: result.error, channel: state.login, kind, reason: result.reason },
        'Twitch frog edit failed',
      );
      return chat.say(
        result.reason === 'failed'
          ? 'that didn’t work. Nothing changed.'
          : 'I couldn’t confirm that. Check the Frogs page on the dashboard.',
      );
    }
    if (result.reason === 'not_owned') {
      return chat.say(`${viewer.displayName} doesn’t have frog ${frogTag(id)}.`);
    }
    return;
  }
  if (result.repeat) return;
  const { change } = result;
  const label = frogLabel(change.frog);
  const now = change.merged
    ? `Five copies became a Shiny! They have ${heldText(change)} now.`
    : `They have ${heldText(change)} now.`;
  await chat.say(
    kind === 'give'
      ? `gave ${viewer.displayName} one ${label}. ${now}`
      : `took one ${label} from ${viewer.displayName}. ${now}`,
  );
  await rt.log(state, {
    kind: 'frog',
    action: kind,
    detail: `${kind === 'give' ? 'Gave' : 'Removed'} ${label}. Now: ${heldText(change)}`,
    userLogin: viewer.login,
    userId: viewer.userId,
    actor: chatter.login,
    data: { frogId: id, changeId: change.id },
  });
}

const viewerOf = (chatter: Chatter): FrogViewer => ({
  userId: chatter.id,
  login: chatter.login,
  displayName: chatter.name,
});
