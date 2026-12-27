import {
  clearFrogEvents,
  frogTag,
  pushFrogEvent,
  readFrogProgress,
  FROG_COPIES_PER_SHINY,
  FROG_RARITY_LABELS,
  type FrogChanged,
  type FrogEventBody,
  type FrogRedis,
} from '@refx/shared';
import { redis } from '../services/redis';
import type { ChannelState, ChatRuntime } from './twitchChatRuntime';

/**
 * Frog box: keeping the reveal a surprise. A box is saved first, then played
 * on the overlay, and only then does chat say which frog was in it. This
 * holds the replies until the overlay has shown them (it reports "played up to
 * number N"), plus the stream's delay, and posts the ones that come due
 * together as one message.
 *
 * A held reply is always posted in the end: when the overlay closes, stops
 * getting anywhere or Redis goes away, and when the bot shuts down. Losing
 * one (a crash) loses a chat message, never a frog.
 */

/** How often held boxes are checked against the overlay. */
export const FROG_TICK_MS = 1_000;
/** Replies due within this long of each other share one message. */
export const FROG_BATCH_MS = 5_000;
/** The overlay is open but shows nothing new for this long: stop waiting for it. */
export const FROG_STALL_MS = 45_000;
/** Redis misses for this long count as a closed overlay. */
export const FROG_MISS_MS = 20_000;
/** No reply is held longer than this, whatever the overlay says. */
export const FROG_HOLD_MAX_MS = 5 * 60_000;
/** With the send budget used up, a due reply is tried again this often, for FROG_HOLD_MAX_MS. */
const RETRY_MS = 5_000;
/** Boxes ahead of a new one before chat hears there is a line. */
export const FROG_LINE_NOTE_AT = 3;
const LINE_NOTE_DELAY_MS = 3_000;
const LINE_NOTE_GAP_MS = 60_000;
/** Longest combined message (Twitch allows 500 characters). */
const MESSAGE_MAX = 450;
/** How long a shutdown waits for boxes that are being saved. */
const CLOSING_WAIT_MS = 5_000;

interface Held {
  change: FrogChanged;
  /** The box's number on the overlay; null when it isn't played there. */
  seq: number | null;
  /** When it was opened. */
  since: number;
  /** When to post it; null while the overlay hasn't shown it. */
  dueAt: number | null;
}

interface Line {
  /** The channel as it was when the last box came in (used once the channel is gone). */
  state: ChannelState;
  held: Held[];
  played: number;
  progressAt: number;
  /** Redis hasn't answered since. */
  missingSince: number | null;
  /** No message before this (batching, and retries while the budget is used up). */
  nextPostAt: number;
  noteAt: number | null;
  notedAt: number;
}

export class TwitchFrogs {
  private readonly lines = new Map<string, Line>();
  /** Boxes being saved right now, per viewer. */
  private readonly saving = new Map<string, number>();
  private readonly work = new Set<Promise<unknown>>();
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private closed = false;

  constructor(
    private readonly rt: Pick<ChatRuntime, 'ctx' | 'send' | 'channelState'>,
    private readonly store: FrogRedis = redis,
  ) {}

  /** The bot is shutting down: no new boxes. */
  get closing(): boolean {
    return this.closed;
  }

  /** Whether a viewer has a box chat hasn't named yet, so nothing may give it away. */
  isWaiting(broadcasterId: string, userId: string): boolean {
    return (
      this.saving.has(`${broadcasterId}:${userId}`) ||
      (this.lines.get(broadcasterId)?.held.some((held) => held.change.viewer.userId === userId) ??
        false)
    );
  }

  /** Run a box's saving: the viewer counts as waiting, and a shutdown waits for it. */
  async whileSaving<T>(broadcasterId: string, userId: string, run: () => Promise<T>): Promise<T> {
    const key = `${broadcasterId}:${userId}`;
    this.saving.set(key, (this.saving.get(key) ?? 0) + 1);
    const work = run();
    this.work.add(work);
    try {
      return await work;
    } finally {
      this.work.delete(work);
      const left = (this.saving.get(key) ?? 1) - 1;
      if (left > 0) this.saving.set(key, left);
      else this.saving.delete(key);
    }
  }

  /** Put something on the overlay. False when it isn't open or Redis doesn't answer. */
  async show(state: ChannelState, event: FrogEventBody): Promise<boolean> {
    return (await this.play(state, event)) !== null;
  }

  private async play(state: ChannelState, event: FrogEventBody): Promise<number | null> {
    try {
      const { open } = await readFrogProgress(this.store, state.guildId);
      return open ? await pushFrogEvent(this.store, state.guildId, event) : null;
    } catch (err) {
      this.rt.ctx.logger.warn({ err, channel: state.login }, 'Twitch frog overlay push failed');
      return null;
    }
  }

  /** Clear the screen and the line. Chat names the frogs that were waiting. Throws when Redis fails. */
  clear(state: ChannelState): Promise<number | null> {
    return clearFrogEvents(this.store, state.guildId);
  }

  /** A box was opened and saved: play it, and hold its reply until it has been seen. */
  async opened(state: ChannelState, change: FrogChanged): Promise<void> {
    const seq = await this.play(state, {
      type: 'box',
      id: change.id,
      source: 'chat',
      viewer: change.viewer.displayName,
      frog: { id: change.frog.id, name: change.frog.name, rarity: change.frog.rarity },
      isNew: change.isNew,
      copies: change.copies,
      shinies: change.shinies,
      merged: change.merged,
      owned: change.owned,
      total: change.total,
    });
    const now = Date.now();
    let line = this.lines.get(state.broadcasterId);
    if (!line) {
      line = {
        state,
        held: [],
        played: 0,
        progressAt: now,
        missingSince: null,
        nextPostAt: 0,
        noteAt: null,
        notedAt: 0,
      };
      this.lines.set(state.broadcasterId, line);
    }
    line.state = state;
    const ahead = line.held.filter((held) => held.dueAt === null).length;
    // Nothing was waiting for the overlay, so what it did until now means nothing.
    if (ahead === 0) {
      line.played = 0;
      line.progressAt = now;
      line.missingSince = null;
    }
    if (
      seq !== null &&
      ahead >= FROG_LINE_NOTE_AT &&
      line.noteAt === null &&
      now - line.notedAt >= LINE_NOTE_GAP_MS
    ) {
      line.noteAt = now + LINE_NOTE_DELAY_MS;
    }
    line.held.push({ change, seq, since: now, dueAt: seq === null ? now : null });
    this.wake();
    if (seq === null) await this.tick();
  }

  private wake(): void {
    if (this.timer || this.closed) return;
    this.timer = setInterval(() => void this.tick(), FROG_TICK_MS);
    // Held replies never keep the bot from exiting: shutdown() posts them.
    this.timer.unref?.();
  }

  private sleep(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Look at every line once. Never throws, and never runs twice at a time. */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      await Promise.all([...this.lines].map(([id, line]) => this.check(id, line)));
      if (this.lines.size === 0) this.sleep();
    } finally {
      this.ticking = false;
    }
  }

  private async check(id: string, line: Line): Promise<void> {
    try {
      const current = this.rt.channelState(id);
      // Another server may have taken the channel over: this line isn't theirs.
      const mine = current?.guildId === line.state.guildId ? current : undefined;
      if (mine) line.state = mine;
      if (this.closed || !mine?.config.frogBox.enabled) this.release(line, () => true, 0);
      else await this.follow(line);
      await this.post(line);
      await this.note(line);
    } catch (err) {
      this.rt.ctx.logger.warn({ err, channel: line.state.login }, 'Twitch frog replies failed');
    }
    // A box may have come in meanwhile, so only an empty line goes. It stays
    // until its limits have passed, or every box in a rush with the overlay
    // closed would get a message of its own.
    const now = Date.now();
    const quiet = now >= line.nextPostAt && now - line.notedAt >= LINE_NOTE_GAP_MS;
    if (line.held.length === 0 && (quiet || this.closed)) this.lines.delete(id);
  }

  /** Release what the overlay has shown, or everything it is never going to. */
  private async follow(line: Line): Promise<void> {
    if (line.held.every((held) => held.dueAt !== null)) return;
    let progress: { open: boolean; played: number } | null = null;
    try {
      progress = await readFrogProgress(this.store, line.state.guildId);
      line.missingSince = null;
    } catch {
      // One missed check says nothing about the overlay: try again next second.
      line.missingSince ??= Date.now();
    }
    const now = Date.now();
    if (progress && progress.played > line.played) {
      line.played = progress.played;
      line.progressAt = now;
    }
    // Shown: chat waits for the stream's delay.
    const delay = line.state.config.frogBox.chatDelay * 1_000;
    this.release(line, (held) => (held.seq ?? 0) <= line.played, delay);
    // Not going to be shown: chat is all there is.
    const gone =
      progress?.open === false ||
      (line.missingSince !== null && now - line.missingSince >= FROG_MISS_MS);
    const stalled = now - line.progressAt >= FROG_STALL_MS;
    this.release(
      line,
      (held) =>
        gone ||
        now - held.since >= FROG_HOLD_MAX_MS ||
        (stalled && now - held.since >= FROG_STALL_MS),
      0,
    );
  }

  private release(line: Line, which: (held: Held) => boolean, delay: number): void {
    const now = Date.now();
    for (const held of line.held) {
      if (this.closed) held.dueAt = now;
      else if (held.dueAt === null && which(held)) held.dueAt = now + delay;
    }
  }

  /** Post what is due. While the send budget is used up it waits, for a while. */
  private async post(line: Line): Promise<void> {
    for (;;) {
      const now = Date.now();
      if (now < line.nextPostAt && !this.closed) return;
      const due = line.held.filter((held) => held.dueAt !== null && held.dueAt <= now);
      if (due.length === 0) return;
      const { text, count } = frogBoxMessage(due.map((held) => held.change));
      const sent = await this.rt.send(line.state, text);
      if (sent === 'budget' && !this.closed) {
        line.nextPostAt = Date.now() + RETRY_MS;
        line.held = line.held.filter(
          (held) => held.dueAt === null || now - held.dueAt < FROG_HOLD_MAX_MS,
        );
        return;
      }
      // Sent, or refused by Twitch. Never tried again after a refusal or a
      // timeout: Twitch may have taken it, and chat would hear it twice.
      const done = new Set(due.slice(0, count));
      line.held = line.held.filter((held) => !done.has(held));
      if (count === due.length) {
        line.nextPostAt = Date.now() + FROG_BATCH_MS;
        return;
      }
    }
  }

  /** "4 boxes in line", so nobody thinks theirs was lost. Once a minute at most. */
  private async note(line: Line): Promise<void> {
    if (line.noteAt === null || Date.now() < line.noteAt) return;
    line.noteAt = null;
    const waiting = line.held.filter((held) => held.dueAt === null).length;
    if (waiting <= FROG_LINE_NOTE_AT || this.closed) return;
    line.notedAt = Date.now();
    await this.rt.send(line.state, `${waiting} boxes in line. They open one after the other.`);
  }

  /** Refuse new boxes, let the ones being saved finish, then post everything. */
  async shutdown(): Promise<void> {
    this.closed = true;
    this.sleep();
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.allSettled([...this.work]),
      new Promise((resolve) => {
        timer = setTimeout(resolve, CLOSING_WAIT_MS);
      }),
    ]);
    clearTimeout(timer);
    // A tick that was already running holds the turn: it posts too, then this one.
    for (let i = 0; this.ticking && i < 50; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await this.tick();
  }
}

// ── What chat says ──────────────────────────────────────────────────────────

/** "Stargazer #18". */
export const frogLabel = (frog: { id: number; name: string }): string =>
  `${frog.name} ${frogTag(frog.id)}`;

/** "3 copies", "1 copy and 2 Shiny", "no copies". */
export function heldText({ copies, shinies }: { copies: number; shinies: number }): string {
  const parts = [
    ...(copies > 0 ? [`${copies} ${copies === 1 ? 'copy' : 'copies'}`] : []),
    ...(shinies > 0 ? [`${shinies} Shiny`] : []),
  ];
  return parts.join(' and ') || 'no copies';
}

const rarityText = (change: FrogChanged) =>
  change.frog.rarity === 'legendary' ? 'LEGENDARY' : FROG_RARITY_LABELS[change.frog.rarity];

/** One box on its own. */
export function frogBoxReply(change: FrogChanged): string {
  const who = `@${change.viewer.displayName}`;
  if (change.merged) {
    const more = change.shinies > 1 ? ` That’s ${change.shinies} Shiny ones.` : '';
    return `${who}’s ${ORDINAL} ${frogLabel(change.frog)} made a Shiny ${change.frog.name}!${more}`;
  }
  const count = change.isNew ? 'NEW!' : `${heldText(change)}.`;
  return `${who} opened a box: ${frogLabel(change.frog)}, ${rarityText(change)}, ${count} ${change.owned} of ${change.total}.`;
}
const ORDINAL = FROG_COPIES_PER_SHINY === 5 ? 'fifth' : 'last';

/**
 * One message for the boxes due now, oldest first, and how many of them fit.
 * The rest go in the next message: everybody hears what they got.
 */
export function frogBoxMessage(
  changes: readonly FrogChanged[],
  max = MESSAGE_MAX,
): { text: string; count: number } {
  const [first] = changes;
  if (!first) return { text: '', count: 0 };
  if (changes.length === 1) return { text: frogBoxReply(first), count: 1 };
  const items: string[] = [];
  for (const change of changes) {
    const note = change.merged ? 'now a Shiny!' : change.isNew ? 'new' : heldText(change);
    const item = `@${change.viewer.displayName} ${frogLabel(change.frog)} (${rarityText(change)}, ${note})`;
    if (items.length > 0 && `Boxes: ${[...items, item].join(' · ')}`.length > max) break;
    items.push(item);
  }
  return { text: `Boxes: ${items.join(' · ')}`, count: items.length };
}
