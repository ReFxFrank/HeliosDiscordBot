import { describe, expect, it } from 'vitest';
import {
  type FrogBoxEvent,
  type FrogEvent,
  type FrogEventBody,
  type FrogRarity,
} from '@refx/shared';
import { frogBoxTiming } from './frog-box';
import {
  EMPTY_FROG_LINE,
  FROG_BOXES_WAITING_MAX,
  FROG_GAP_MS,
  FROG_SEEN_MAX,
  advanceFrogLine,
  frogLineWakeAt,
  frogPlayed,
  parseFrogPoll,
  receiveFrogReply,
  skipFrogPlaying,
} from './frog-overlay';

const NORMAL = frogBoxTiming({ quick: false, merged: false, rarity: 'common' });
const QUICK = frogBoxTiming({ quick: true, merged: false, rarity: 'common' });

function box(id: string, extra: Partial<FrogBoxEvent> = {}): FrogBoxEvent {
  return {
    type: 'box',
    id,
    source: 'chat',
    viewer: 'Lily',
    frog: { id: 1, name: 'Puddle', rarity: 'common' as FrogRarity },
    isNew: true,
    copies: 1,
    shinies: 0,
    merged: false,
    owned: 1,
    total: 24,
    ...extra,
  };
}
const show = (id: string): FrogEventBody => ({
  type: 'show',
  id,
  viewer: 'Tad',
  frog: { id: 1, name: 'Puddle', rarity: 'common' },
  copies: 1,
  shinies: 0,
});
const card = (id: string): FrogEventBody => ({
  type: 'collection',
  id,
  viewer: 'Fern',
  frogs: [{ id: 1, rarity: 'common', copies: 1, shinies: 0 }],
});

/**
 * An overlay and its server, on a clock moved by hand. Its timer is only
 * `frogLineWakeAt`, as in the player. A poll is instant unless a test makes it
 * slow or loses it.
 */
class Stage {
  now = 1_000;
  line = EMPTY_FROG_LINE;
  /** The server's side. */
  seq: number | null = null;
  cleared: number | null = null;
  events: FrogEvent[] = [];
  /** What the overlay has shown, with when. */
  started: { id: string; at: number; quick: boolean }[] = [];
  /** The highest played number the server was told. */
  reported = 0;

  push(...events: FrogEventBody[]): this {
    for (const event of events) {
      this.seq = (this.seq ?? 100) + 1;
      this.events.push({ ...event, seq: this.seq, at: Date.now() } as FrogEvent);
    }
    return this;
  }
  clear(): this {
    this.cleared = this.seq;
    return this;
  }
  answer(): unknown {
    const after = this.line.after;
    return JSON.parse(
      JSON.stringify({
        seq: this.seq,
        cleared: this.cleared,
        events: after === null ? [] : this.events.filter((event) => event.seq > after),
        settings: { volume: 60, position: 'right', size: 70 },
      }),
    ) as unknown;
  }
  private take(line: typeof this.line): void {
    if (line.playing && line.playing.event.id !== this.line.playing?.event.id) {
      this.started.push({ id: line.playing.event.id, at: this.now, quick: line.playing.quick });
    }
    this.line = line;
  }
  receive(reply: unknown = this.answer()): this {
    this.take(receiveFrogReply(this.line, reply, this.now));
    return this;
  }
  /** One poll: report, then take in the answer. */
  poll(): this {
    this.reported = Math.max(this.reported, this.played());
    return this.receive();
  }
  crash(): this {
    this.take(skipFrogPlaying(this.line, this.line.playing?.event.id ?? '', this.now));
    return this;
  }
  /** Let time pass, waking the line exactly when it asks for it. */
  wait(ms: number): this {
    const end = this.now + ms;
    for (;;) {
      const at = frogLineWakeAt(this.line);
      if (at === null || at > end) break;
      this.now = Math.max(this.now, at);
      this.take(advanceFrogLine(this.line, this.now));
    }
    this.now = end;
    return this;
  }
  played(): number {
    return frogPlayed(this.line, this.now);
  }
  get on(): string | null {
    return this.line.playing?.event.id ?? null;
  }
  get order(): string[] {
    return this.started.map((scene) => scene.id);
  }
}
/** An overlay that has had its first answer. */
const opened = () => new Stage().poll();
const boxes = (count: number, from = 1) =>
  Array.from({ length: count }, (_, i) => box(`b${from + i}`));

describe('one at a time', () => {
  it('plays everything in order, with a pause in between', () => {
    const stage = opened().push(box('b1'), show('s1'), box('b2')).poll();
    expect(stage.on).toBe('b1');
    stage.wait(60_000);
    expect(stage.order).toEqual(['b1', 's1', 'b2']);
    expect(stage.started[1]!.at - stage.started[0]!.at).toBe(NORMAL.endAt + FROG_GAP_MS);
    expect(stage.on).toBeNull();
    expect(frogLineWakeAt(stage.line)).toBeNull();
  });

  it('plays an event that comes again once, on screen, waiting or done', () => {
    const stage = opened().push(box('b1'), box('b2')).poll();
    // The bot pushed both again, under new numbers.
    stage.push(box('b1'), box('b2')).poll().wait(60_000);
    stage.push(box('b1')).poll().wait(60_000);
    expect(stage.order).toEqual(['b1', 'b2']);
    expect(stage.played()).toBe(stage.seq);
  });

  it('remembers the last 200 ids', () => {
    const stage = opened();
    for (let i = 0; i < 30; i++) stage.push(...boxes(10, i * 10 + 1)).poll();
    expect(stage.line.seen).toHaveLength(FROG_SEEN_MAX);
    expect(stage.line.seen.at(-1)).toBe('b300');
  });

  it('gives a test its own settings for that one box', () => {
    const own = { volume: 5, position: 'left', size: 90 } as const;
    const stage = opened()
      .push(box('t1', { source: 'test', settings: own }), box('b1'))
      .poll();
    expect(stage.line.playing?.settings).toEqual(own);
    stage.wait(NORMAL.endAt + FROG_GAP_MS);
    expect(stage.on).toBe('b1');
    expect(stage.line.playing?.settings).toEqual({ volume: 60, position: 'right', size: 70 });
  });
});

describe('played', () => {
  it('only moves when a box is revealed', () => {
    const stage = opened()
      .push(...boxes(2))
      .poll();
    const [first, second] = [stage.seq! - 1, stage.seq!];
    expect(stage.played()).toBe(first - 1);
    expect(stage.wait(NORMAL.revealAt - 1).played()).toBe(first - 1);
    expect(stage.wait(1).played()).toBe(first);
    // Still the first while the second is waiting, and building up.
    expect(stage.wait(NORMAL.endAt - NORMAL.revealAt + FROG_GAP_MS).on).toBe('b2');
    expect(stage.wait(NORMAL.revealAt - 1).played()).toBe(first);
    expect(stage.wait(1).played()).toBe(second);
  });

  it('waits until the Shiny has formed', () => {
    const merge = frogBoxTiming({ quick: false, merged: true, rarity: 'common' });
    const stage = opened()
      .push(box('b1', { merged: true, copies: 0, shinies: 1 }))
      .poll();
    expect(merge.revealAt).toBeGreaterThan(merge.popAt + 2_000);
    expect(stage.wait(merge.revealAt - 1).played()).toBe(stage.seq! - 1);
    expect(stage.wait(1).played()).toBe(stage.seq);
  });

  it('never passes a box that has not been revealed, whatever comes in', () => {
    const stage = opened();
    let step = 7;
    const random = (max: number) => (step = (step * 16_807) % 2_147_483_647) % max;
    let last = 0;
    let made = 0;
    for (let i = 0; i < 2_000; i++) {
      const what = random(12);
      if (what < 3) stage.push(box(`b${++made}`, { merged: random(5) === 0 }));
      else if (what === 3) stage.push(random(2) ? show(`s${++made}`) : card(`c${++made}`));
      else if (what === 4 && random(20) === 0) stage.clear();
      else if (what === 5 && random(10) === 0) stage.crash();
      else if (what < 9) stage.poll();
      stage.wait(random(1_500));
      const played = stage.played();
      const { playing, waiting } = stage.line;
      expect(played).toBeGreaterThanOrEqual(last);
      if (stage.seq !== null) expect(played).toBeLessThanOrEqual(stage.seq);
      for (const event of waiting) expect(event.seq).toBeGreaterThan(played);
      if (playing && stage.now < playing.revealAt) {
        expect(playing.event.seq).toBeGreaterThan(played);
      }
      last = played;
    }
    expect(stage.order.length).toBeGreaterThan(100);
    expect(stage.poll().wait(600_000).played()).toBe(stage.seq);
  });
});

describe('a rush', () => {
  it('plays quickly while more than two are waiting', () => {
    const stage = opened()
      .push(...boxes(5))
      .poll()
      .wait(60_000);
    expect(stage.started.map((scene) => scene.quick)).toEqual([true, true, false, false, false]);
    expect(stage.started[1]!.at - stage.started[0]!.at).toBe(QUICK.endAt + FROG_GAP_MS);
  });

  it('skips the oldest waiting box past 40, and says so when the next one plays', () => {
    const stage = opened()
      .push(...boxes(FROG_BOXES_WAITING_MAX + 1))
      .poll();
    const first = stage.seq! - FROG_BOXES_WAITING_MAX;
    // One on screen and 40 waiting: all fit.
    expect(stage.line.waiting).toHaveLength(FROG_BOXES_WAITING_MAX);
    stage.push(box('b42'), box('b43')).poll();
    expect(stage.on).toBe('b1');
    expect(stage.line.waiting.map((event) => event.id).slice(0, 2)).toEqual(['b4', 'b5']);
    expect(stage.line.waiting).toHaveLength(FROG_BOXES_WAITING_MAX);
    // b2 and b3 are let go together with b1, never before it.
    expect(stage.played()).toBe(first - 1);
    expect(stage.wait(QUICK.revealAt).played()).toBe(first + 2);
    stage.wait(600_000);
    expect(stage.order).toHaveLength(41);
    expect(stage.order.at(-1)).toBe('b43');
  });

  it('lets three cards wait and drops the rest, never a box', () => {
    const stage = opened()
      .push(box('b1'), show('s1'), card('c1'), show('s2'), card('c2'), box('b2'), show('s3'))
      .poll();
    stage.wait(120_000);
    expect(stage.order).toEqual(['b1', 's1', 'c1', 's2', 'b2']);
    expect(stage.played()).toBe(stage.seq);
  });
});

describe('clearing the screen', () => {
  it('removes 40 boxes, on screen and waiting, and counts them as played', () => {
    const stage = opened()
      .push(...boxes(40))
      .poll()
      .wait(500);
    expect(stage.on).toBe('b1');
    stage.clear().poll();
    expect(stage.on).toBeNull();
    expect(stage.line.waiting).toEqual([]);
    expect(stage.played()).toBe(stage.seq);
    expect(stage.wait(60_000).order).toEqual(['b1']);
  });

  it('still works after a dropped connection, and spares what came later', () => {
    const stage = opened()
      .push(...boxes(3))
      .poll()
      .wait(500);
    // Offline: more boxes, a clear, and one box after it.
    stage
      .push(...boxes(3, 4))
      .clear()
      .push(box('b7'));
    stage.poll();
    expect(stage.on).toBe('b7');
    expect(stage.wait(60_000).order).toEqual(['b1', 'b7']);
  });

  it('is not repeated by the old number in every later answer', () => {
    const stage = opened().push(box('b1')).poll().clear().poll();
    stage.push(...boxes(3, 2)).poll();
    for (let i = 0; i < 30; i++) stage.poll().wait(1_000);
    expect(stage.order).toEqual(['b1', 'b2', 'b3', 'b4']);
  });
});

describe('things going wrong', () => {
  it('keeps its place when the counter expired', () => {
    const stage = opened()
      .push(...boxes(2))
      .poll()
      .wait(60_000);
    const place = stage.seq!;
    // A quiet week: no counter, no list.
    Object.assign(stage, { seq: null, cleared: null, events: [] });
    for (let i = 0; i < 3; i++) stage.poll().wait(1_000);
    expect(stage.line.after).toBe(place);
    expect(stage.played()).toBe(place);
    // It starts again from the time in ms, far above every number before.
    stage.seq = 1_800_000_000_000;
    stage.push(box('b3')).poll();
    expect(stage.on).toBe('b3');
    expect(stage.played()).toBe(1_800_000_000_000);
    expect(stage.wait(NORMAL.revealAt).played()).toBe(1_800_000_000_001);
  });

  it('plays the first box ever pushed to an overlay opened before it', () => {
    const stage = opened();
    expect(stage.line.after).toBe(0);
    expect(stage.push(box('b1')).poll().on).toBe('b1');
  });

  it('follows a counter that lost its last numbers, so new boxes are not given away', () => {
    const stage = opened()
      .push(...boxes(3))
      .poll()
      .wait(60_000);
    const place = stage.seq!;
    stage.seq = place - 2;
    stage.events = stage.events.slice(0, 1);
    stage.poll();
    stage.push(box('n1')).poll();
    expect(stage.on).toBe('n1');
    expect(stage.played()).toBe(place - 2);
  });

  it('plays on through a slow poll and loses nothing', () => {
    const stage = opened()
      .push(...boxes(4))
      .poll();
    // The answer to this poll takes three seconds and is given up on.
    stage.push(box('b5')).wait(3_000 + FROG_GAP_MS);
    expect(stage.on).toBe('b2');
    expect(stage.poll().wait(60_000).order).toEqual(['b1', 'b2', 'b3', 'b4', 'b5']);
    expect(stage.poll().reported).toBe(stage.seq);
  });

  it('changes nothing on an answer that is not one', () => {
    const stage = opened()
      .push(...boxes(2))
      .poll();
    const before = stage.line;
    for (const reply of [null, 'nope', 7, []]) stage.receive(reply);
    expect(stage.line).toBe(before);
    stage.receive({ error: 'odd', events: [{ type: 'party' }, null], seq: 'x', cleared: -4 });
    expect(stage.on).toBe('b1');
    expect(stage.line.after).toBe(before.after);
  });

  it('replays nothing after a refresh with 10 waiting, and lets chat have them at once', () => {
    const before = opened()
      .push(...boxes(11))
      .poll()
      .wait(1_000);
    expect(before.line.waiting).toHaveLength(10);
    const stage = new Stage();
    Object.assign(stage, { seq: before.seq, events: before.events });
    stage.poll();
    expect(stage.on).toBeNull();
    // The next poll already says they need not be waited for.
    expect(stage.poll().reported).toBe(before.seq);
    // And it plays what comes next.
    expect(stage.push(box('b12')).poll().on).toBe('b12');
    expect(stage.played()).toBe(stage.seq! - 1);
  });

  it('goes on after a drawing that crashes', () => {
    const stage = opened()
      .push(...boxes(2))
      .poll()
      .wait(200)
      .crash();
    expect(stage.on).toBe('b2');
    expect(stage.played()).toBe(stage.seq! - 1);
    // A late crash report from the one before changes nothing.
    stage.line = skipFrogPlaying(stage.line, 'b1', stage.now);
    expect(stage.on).toBe('b2');
  });

  it('moves on by the clock when a drawing hangs, and catches up after a sleep', () => {
    const stage = opened()
      .push(...boxes(2))
      .poll();
    // Nothing ever tells the line that a scene has ended; time alone does it.
    stage.now += 3_600_000;
    expect(advanceFrogLine(stage.line, stage.now).playing?.event.id).toBe('b2');
  });
});

describe('parseFrogPoll', () => {
  const good = { played: 3, instance: 'a1-B_2', obs: true, after: 4 };
  it('takes a poll, and null for a page that just opened', () => {
    expect(parseFrogPoll({ ...good, extra: 1 })).toEqual(good);
    expect(parseFrogPoll({ ...good, after: null })).toEqual({ ...good, after: null });
  });
  it('refuses anything else', () => {
    for (const bad of [
      null,
      [],
      'x',
      {},
      { ...good, played: -1 },
      { ...good, played: 1.5 },
      { ...good, played: '3' },
      { ...good, played: 2 ** 53 },
      { ...good, after: Number.NaN },
      { ...good, after: undefined },
      { ...good, instance: '' },
      { ...good, instance: 'a:b' },
      { ...good, instance: 'a b' },
      { ...good, instance: 'a\n' },
      { ...good, instance: 'x'.repeat(41) },
      { ...good, instance: 5 },
      { ...good, obs: 1 },
    ]) {
      expect(parseFrogPoll(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});
